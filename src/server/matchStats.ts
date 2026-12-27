import { TEAM_SPEC, TICK_RATE } from '../shared/constants';
import { EV, MATCH_COLS, PER_MIN_MIN, isBoardStat, type MatchDetail, type MatchEvent, type MatchPlayer } from '../shared/matchStats';
import type { PlayerStats } from '../shared/protocol';
import { periodStart, type AwardPeriod } from '../shared/leaderAwards';
import { BOARD_MIN, gamesToPlace } from '../shared/boardMin';
import { seasonAt, seasonStart } from '../shared/seasons';
import { BUILTIN_BY_ID } from '../shared/maps';
import type { Db, Sql, UserRow } from './db';
import { chunkedAll } from './sqlChunks';
import type { RecordPayload } from './records';

import { daysShown, hiddenRows } from './profileDays';
import { asOfDay } from '../shared/profileDays';
import { TOP50, askedPage, boardPage, limitSql, pagedJson, type At } from './boardPages';
import { rankedBlockOf, rankedMine } from './rankedMatchup';
import { decodeParam } from './decodeParam';

/* (takeaways, turnovers, team_hold: Eggball's, server egg.rs; NULL for every other game and a game from an older room) */
const DEEP_COLS = ['assists', 'handoffs', 'good_handoffs', 'flaccids', 'kept', 'support', 'blocks', 'off', 'def', 'sup', 'takeaways', 'turnovers', 'team_hold'] as const;

const json = (status: number, body: unknown, maxAge = 0) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store' } });

export function matchSchema(sql: Sql) {
  for (const col of DEEP_COLS) {
    try {
      sql.exec(`ALTER TABLE game_players ADD COLUMN ${col} INTEGER`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE TABLE IF NOT EXISTS game_detail (game_id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS cap_times (map_id TEXT NOT NULL, game_id INTEGER NOT NULL, user_id INTEGER, name TEXT NOT NULL, ticks INTEGER NOT NULL, ended INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS cap_times_map ON cap_times(map_id, ticks)');
}

/* a deleted account: its fastest caps lose the name, as its games do (history.ts) */
export function deleteMatchStatsOf(sql: Sql, userId: number) {
  sql.run("UPDATE cap_times SET user_id = NULL, name = 'Deleted player' WHERE user_id = ?", userId);
}

const secs = (ticks: number) => Math.round(ticks / TICK_RATE);
/* one player's MATCH_COLS row */
function statRow(s: PlayerStats): number[] {
  const v: Record<(typeof MATCH_COLS)[number], number> = {
    score: s.score, off: s.off ?? 0, def: s.def ?? 0, sup: s.sup ?? 0, captures: s.captures, assists: s.assists ?? 0, grabs: s.grabs,
    flaccids: s.flaccids ?? 0, drops: s.drops, hold: secs(s.holdTicks), handoffs: s.handoffs ?? 0, goodHandoffs: s.goodHandoffs ?? 0,
    tags: s.tags, pops: s.pops, returns: s.returns, prevent: secs(s.preventTicks), blocks: s.blocks ?? 0, support: secs(s.supportTicks ?? 0),
    kept: s.kept ?? 0, powerups: s.powerups, play: secs(s.playTicks),
  };
  return MATCH_COLS.map((k) => v[k]);
}

/* game_detail's cap. 500 MB is about 125,000 games at 4 KB; a game is at
   most about 50 KB (2,000 timeline events). Checked every PRUNE_EVERY saved games and on the first after a start;
   oldest games first, down to 95% of the cap, at most PRUNE_ROWS rows a check so one game's save stays quick. */
const GAME_DETAIL_BYTES = 500_000_000;
const PRUNE_EVERY = 200, PRUNE_ROWS = 20_000;
const saved = new WeakMap<Sql, number>();
/* the rows it removed */
function pruneGameDetail(sql: Sql, cap = GAME_DETAIL_BYTES): number {
  /* (octet_length reads each row's size from its header: mapRoom.ts) */
  let over = (sql.get<{ n: number | null }>('SELECT SUM(octet_length(data)) n FROM game_detail')?.n ?? 0) - Math.floor(cap * 0.95);
  if (over <= Math.floor(cap * 0.05)) return 0;
  let gone = 0;
  while (over > 0 && gone < PRUNE_ROWS) {
    const rows = sql.all<{ game_id: number; n: number }>('SELECT game_id, octet_length(data) n FROM game_detail ORDER BY game_id LIMIT 1000');
    if (!rows.length) break;
    let last = rows[0].game_id;
    for (const r of rows) {
      over -= r.n;
      last = r.game_id;
      gone++;
      if (over <= 0 || gone >= PRUNE_ROWS) break;
    }
    sql.run('DELETE FROM game_detail WHERE game_id <= ?', last);
  }
  if (gone) cache.clear();
  return gone;
}

/* recordGame, once the game row exists: everyone's stats, the timeline and the map's cap times */
export function saveMatch(db: Db, gameId: number, g: RecordPayload, now: number) {
  const k = saved.get(db.sql) ?? 0;
  saved.set(db.sql, k + 1);
  if (k % PRUNE_EVERY === 0) pruneGameDetail(db.sql);
  const players: (Omit<MatchPlayer, 'user'> & { uid?: number })[] = [];
  for (const p of g.result.players) {
    if (p.team === TEAM_SPEC) continue;
    const pl = g.players.find((x) => x.id === p.id);
    const uid = !p.bot && pl?.userId && !pl.statsOff ? pl.userId : undefined;
    const st = pl?.stats ?? p.stats;
    /* (Eggball's: takeaways, turnovers, hold and the side's hold in ticks; missing in other games) */
    const x = st.turnovers === undefined ? null : [st.takeaways ?? 0, st.turnovers, st.holdTicks, st.teamHoldTicks ?? 0];
    players.push({ id: p.id, name: String(p.name ?? '').slice(0, 40), team: p.team, ...(p.bot ? { bot: 1 as const } : {}), ...(uid ? { uid } : {}), s: statRow(st), ...(x ? { x } : {}) });
  }
  const events = Array.isArray(g.timeline?.events) ? g.timeline!.events.slice(0, 2000) : [];
  const gone: Record<number, [string, number]> = {};
  for (const [id, w] of Object.entries(g.timeline?.who ?? {})) if (!players.some((p) => p.id === Number(id))) gone[Number(id)] = [String(w[0]).slice(0, 40), Number(w[1]) || 0];
  db.sql.run('INSERT OR REPLACE INTO game_detail (game_id, data) VALUES (?, ?)', gameId, JSON.stringify({ p: players, e: events, g: gone }));
  /* fastest caps: grab to cap, people only, games with 2 or more people and the normal rules */
  const humans = g.result.players.filter((p) => !p.bot && p.team !== TEAM_SPEC).length;
  if (g.custom || humans < 2 || !events.length) return;
  const grabAt = new Map<number, number>();
  for (const [t, k, a, o] of events) {
    if (k === EV.GRAB) grabAt.set(a, t);
    else if (k === EV.DROP) grabAt.delete(a);
    else if (k === EV.RET) grabAt.delete(o);
    else if (k === EV.CAP && grabAt.has(a)) {
      const ticks = t - grabAt.get(a)!;
      grabAt.delete(a);
      const p = players.find((x) => x.id === a);
      if (!p || p.bot || ticks <= 0) continue;
      db.sql.run('INSERT INTO cap_times (map_id, game_id, user_id, name, ticks, ended) VALUES (?, ?, ?, ?, ?, ?)', g.mapId, gameId, p.uid ?? null, p.name, ticks, now);
    }
  }
}

/* the same values in game_players' column order (db.ts DEEP_COLS), for writing them with the row (db.insertGPDeep) */
export const deepCols = (s: PlayerStats) =>
  [s.assists ?? 0, s.handoffs ?? 0, s.goodHandoffs ?? 0, s.flaccids ?? 0, s.kept ?? 0, s.supportTicks ?? 0, s.blocks ?? 0, s.off ?? null, s.def ?? null, s.sup ?? null,
    ...eggCols(s)] as const;
/* Eggball's three (missing: not an Eggball game, or a room that didn't count them) */
const eggCols = (s: PlayerStats) => (s.turnovers === undefined ? [null, null, null] : [s.takeaways ?? 0, s.turnovers, s.teamHoldTicks ?? 0]) as [number | null, number | null, number | null];

/* ---------- a small cache: key → value until `until` ---------- */
const cache = new Map<string, { until: number; v: unknown }>();
function cached<T>(key: string, ms: number, make: () => T): T {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.v as T;
  const v = make();
  if (cache.size > 400) {
    for (const [k, e] of cache) if (e.until <= now) cache.delete(k);
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
  }
  cache.set(key, { until: now + ms, v });
  return v;
}

/* ---------- the match page ---------- */

function matchDetail(sql: Sql, id: number): MatchDetail | null {
  return cached(`m:${id}`, 10 * 60_000, () => {
    const g = sql.get<{ id: number; ended: number; map_id: string; map_name: string; mode: string; red: number; blue: number; winner: number; ticks: number; private: number }>(
      'SELECT id, ended, map_id, map_name, mode, red, blue, winner, ticks, private FROM games WHERE id = ?', id,
    );
    if (!g) return null;
    const row = sql.get<{ data: string }>('SELECT data FROM game_detail WHERE game_id = ?', id);
    let d: { p: (MatchPlayer & { uid?: number })[]; e: MatchEvent[]; g?: Record<number, [string, number]> } | null = null;
    try {
      d = row ? JSON.parse(row.data) : null;
    } catch {
      d = null;
    }
    let players: MatchPlayer[];
    if (d) {
      const uids = [...new Set(d.p.map((p) => p.uid).filter((u): u is number => !!u))];
      const names = new Map(uids.length ? chunkedAll<{ id: number; name: string; display_name: string | null }>(sql, uids, (q) => `SELECT id, name, display_name FROM users WHERE id IN ${q}`).map((u) => [u.id, u]) : []);
      players = d.p.map(({ uid, ...p }) => {
        if (!uid) return p;
        const u = names.get(uid);
        return u ? { ...p, user: u.name } : { ...p, name: 'Deleted player' };
      });
    } else {
      /* saved before the match page: the accounts' rows and everyone's names */
      const people = sql.all<{ user_id: number | null; team: number; bot: number; name: string; account: string | null }>(
        'SELECT gpp.user_id, gpp.team, gpp.bot, gpp.name, u.name account FROM game_people gpp LEFT JOIN users u ON u.id = gpp.user_id WHERE gpp.game_id = ?', id,
      );
      const rows = new Map(sql.all<Record<string, number>>('SELECT * FROM game_players WHERE game_id = ?', id).map((r) => [r.user_id, r]));
      players = people.map((p, i) => {
        const r = p.user_id ? rows.get(p.user_id) : undefined;
        const s = r ? statRow({ score: r.score, tags: r.tags, pops: r.pops, grabs: r.grabs, drops: r.drops, holdTicks: r.hold, captures: r.captures, returns: r.returns, preventTicks: r.prevent, powerups: r.powerups, bombs: r.bombs, playTicks: r.play }) : MATCH_COLS.map(() => 0);
        return { id: -1 - i, name: p.name || (p.bot ? 'Bot' : 'Guest'), team: p.team, ...(p.bot ? { bot: 1 as const } : {}), ...(p.account ? { user: p.account } : {}), s };
      });
    }
    return {
      id: g.id, ended: g.ended, map: g.map_name, mapId: g.map_id, mode: g.mode, red: g.red, blue: g.blue, winner: g.winner, secs: secs(g.ticks), private: !!g.private,
      players, events: d?.e ?? [], ...(d?.g && Object.keys(d.g).length ? { gone: d.g } : {}),
    };
  });
}

/* ---------- a player's deeper stats ---------- */

const SUMS = `COUNT(*) games, COALESCE(SUM(gp.result = 1), 0) wins, COALESCE(SUM(gp.result = -1), 0) losses, COALESCE(SUM(gp.result = 0), 0) ties,
  COALESCE(SUM(gp.captures), 0) captures, COALESCE(SUM(gp.grabs), 0) grabs, COALESCE(SUM(gp.drops), 0) drops, COALESCE(SUM(gp.tags), 0) tags,
  COALESCE(SUM(gp.pops), 0) pops, COALESCE(SUM(gp.returns), 0) returns, COALESCE(SUM(gp.hold), 0) hold, COALESCE(SUM(gp.prevent), 0) prevent,
  COALESCE(SUM(gp.powerups), 0) powerups, COALESCE(SUM(gp.play), 0) play, COALESCE(AVG(gp.score), 0) score,
  COALESCE(SUM(gp.assists), 0) assists, COALESCE(SUM(gp.handoffs), 0) handoffs, COALESCE(SUM(gp.good_handoffs), 0) good_handoffs,
  COALESCE(SUM(gp.flaccids), 0) flaccids, COALESCE(SUM(gp.kept), 0) kept, COALESCE(SUM(gp.support), 0) support, COALESCE(SUM(gp.blocks), 0) blocks,
  COALESCE(SUM(CASE WHEN gp.assists IS NOT NULL THEN gp.play END), 0) tplay,
  AVG(gp.off) off, AVG(gp.def) def, AVG(gp.sup) sup,
  SUM(gp.team_hold IS NOT NULL) egames, SUM(CASE WHEN gp.team_hold IS NOT NULL THEN gp.assists END) eassists, SUM(gp.takeaways) takeaways,
  SUM(gp.turnovers) turnovers, SUM(CASE WHEN gp.team_hold IS NOT NULL THEN gp.hold END) ehold, SUM(gp.team_hold) team_hold`;
type StatSums = Record<string, number | null>;
/* how many games each per-mode, per-map and recent list shows */
const MAPS_MAX = 30;
const RECENT_MAX = 15;

/* `before`: only games that ended before it (others' view of a player who keeps their activity, profileDays.ts) */
function playerStats(db: Db, userId: number, now = Date.now(), before?: number) {
  return cached(`p:${userId}${before === undefined ? '' : `:h${before}`}`, 60_000, () => {
    const sql = db.sql;
    /* (the cut, and its value after the user id) */
    const cut = before === undefined ? '' : ' AND gp.ended < ?';
    const u = before === undefined ? [userId] : [userId, before];
    const career = sql.get<StatSums>(`SELECT ${SUMS} FROM game_players gp WHERE gp.user_id = ?${cut}`, ...u)!;
    const modes = sql.all<StatSums & { mode: string }>(`SELECT g.mode, ${SUMS} FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ?${cut} GROUP BY g.mode ORDER BY games DESC`, ...u);
    const maps = sql.all<StatSums & { map_id: string; map_name: string }>(
      `SELECT g.map_id, MAX(g.map_name) map_name, ${SUMS} FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ?${cut} GROUP BY g.map_id ORDER BY games DESC LIMIT ${MAPS_MAX}`, ...u,
    );
    const ext = {};
    const cur = seasonAt(now, ext);
    let seasons: (StatSums & { season: number })[] = [];
    if (cur > 0) {
      const cases = Array.from({ length: cur }, (_, i) => `WHEN gp.ended < ${seasonStart(i + 1, ext)} THEN ${i}`).join(' ');
      seasons = sql.all<StatSums & { season: number }>(`SELECT CASE ${cases} ELSE ${cur} END season, ${SUMS} FROM game_players gp WHERE gp.user_id = ?${cut} GROUP BY season ORDER BY season DESC`, ...u);
    }
    const recent = sql.all<{ id: number; ended: number; map_id: string; map_name: string; mode: string; red: number; blue: number; team: number; result: number; score: number; captures: number; assists: number | null; tags: number; returns: number; off: number | null; def: number | null; sup: number | null; play: number }>(
      `SELECT g.id, g.ended, g.map_id, g.map_name, g.mode, g.red, g.blue, gp.team, gp.result, gp.score, gp.captures, gp.assists, gp.tags, gp.returns, gp.off, gp.def, gp.sup, gp.play,
              gp.takeaways, gp.turnovers, gp.hold, gp.team_hold
       FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ?${cut} ORDER BY gp.game_id DESC LIMIT ${RECENT_MAX}`, ...u,
    );
    return { career, modes, maps, seasons, season: cur, recent };
  });
}

/* ---------- a map's stats ---------- */

function mapStats(sql: Sql, mapId: string) {
  return cached(`map:${mapId}`, 5 * 60_000, () => {
    const g = sql.get<{ games: number; red: number | null; blue: number | null; ties: number | null; rcaps: number | null; bcaps: number | null; ticks: number | null; shut: number | null }>(
      `SELECT COUNT(*) games, SUM(winner = 1) red, SUM(winner = 2) blue, SUM(winner = 0) ties, AVG(red) rcaps, AVG(blue) bcaps, AVG(ticks) ticks,
         SUM(red = 0 OR blue = 0) shut FROM games WHERE map_id = ?`, mapId,
    )!;
    const fastest = sql.all<{ game: number; name: string; user: string | null; ticks: number; ended: number }>(
      `SELECT c.game_id game, COALESCE(u.display_name, u.name, c.name) name, u.name user, c.ticks, c.ended FROM cap_times c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.map_id = ? ORDER BY c.ticks ASC, c.ended ASC LIMIT 10`, mapId,
    );
    const best = (expr: string, min = 3) =>
      sql.all<{ name: string; displayName: string | null; flair: string | null; games: number; value: number }>(
        `SELECT u.name, u.display_name displayName, u.flair, COUNT(*) games, ${expr} value
         FROM game_players gp JOIN games g ON g.id = gp.game_id JOIN users u ON u.id = gp.user_id
         WHERE g.map_id = ? GROUP BY gp.user_id HAVING games >= ${min} AND value > 0 ORDER BY value DESC, games DESC LIMIT 5`, mapId,
      );
    /* per game, so playing more doesn't win it alone */
    const leaders = {
      captures: best('ROUND(1.0 * SUM(gp.captures) / COUNT(*), 2)'),
      assists: best('ROUND(1.0 * SUM(gp.assists) / COUNT(gp.assists), 2)'),
      returns: best('ROUND(1.0 * SUM(gp.returns) / COUNT(*), 2)'),
      wins: best('ROUND(100.0 * SUM(gp.result = 1) / COUNT(*), 0)', 5),
    };
    const recent = sql.all<{ id: number; ended: number; red: number; blue: number; ticks: number; mode: string }>(
      'SELECT id, ended, red, blue, ticks, mode FROM games WHERE map_id = ? ORDER BY id DESC LIMIT 10', mapId,
    ).map((r) => ({ id: r.id, ended: r.ended, red: r.red, blue: r.blue, secs: secs(r.ticks), mode: r.mode }));
    return {
      games: g.games, redWins: g.red ?? 0, blueWins: g.blue ?? 0, ties: g.ties ?? 0,
      redCaps: Math.round((g.rcaps ?? 0) * 10) / 10, blueCaps: Math.round((g.bcaps ?? 0) * 10) / 10, avgSecs: secs(g.ticks ?? 0), shutouts: g.shut ?? 0,
      fastest: fastest.map((f) => ({ ...f, secs: Math.round((f.ticks / TICK_RATE) * 100) / 100 })), leaders, recent,
    };
  });
}

/* ---------- a leaderboard per stat ---------- */

function statLeaders(sql: Sql, stat: string, period: string, perMin: boolean, now = Date.now(), at: At = TOP50) {
  if (!isBoardStat(stat)) return null;
  const since = period === 'all' ? 0 : periodStart(period as AwardPeriod, now);
  return cached(`lb:${stat}:${period}:${perMin ? 1 : 0}:${at.limit}:${at.offset}`, period === 'all' ? 5 * 60_000 : 60_000, () => {
    const col = `gp.${stat}`;
    /* the deeper stats divide by time in games that counted them */
    const play = ['assists', 'handoffs', 'good_handoffs', 'blocks', 'support', 'kept'].includes(stat) ? `SUM(CASE WHEN ${col} IS NOT NULL THEN gp.play END)` : 'SUM(gp.play)';
    const value = perMin ? `ROUND(1.0 * SUM(${col}) / (${play} / ${TICK_RATE * 60}.0), 3)` : `SUM(${col})`;
    /* all time: BOARD_MIN.allTime rated games, as the other all-time boards (shared/boardMin.ts); a period's board has none */
    const floor = period === 'all' ? BOARD_MIN.allTime : 0;
    /* (by end time, gp_ended: SQLite's own pick reads every rated game for any period; a day's board 10.6 -> 1.2 ms) */
    return sql.all<{ name: string; displayName: string | null; flair: string | null; xp: number; prestige: number; plus: number; value: number; total: number; games: number; wins: number; play: number; total_n?: number }>(
      `SELECT u.name, u.display_name displayName, u.flair, u.xp, u.prestige, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus,
         ${value} value, SUM(${col}) total, COUNT(*) games, SUM(gp.result = 1) wins, ${play} play, COUNT(*) OVER () total_n
       FROM game_players gp INDEXED BY gp_ended JOIN users u ON u.id = gp.user_id
       WHERE gp.ended >= ? AND gp.ranked = 1 GROUP BY gp.user_id
       HAVING total > 0 AND games >= ?${perMin ? ` AND play >= ${PER_MIN_MIN * 60 * TICK_RATE}` : ''} ORDER BY value DESC, MAX(gp.ended) ASC, gp.user_id ASC ${limitSql(at)}`,
      since, floor,
    );
  });
}

const ratedGamesUpTo = (sql: Sql, userId: number, cap: number) =>
  sql.get<{ n: number }>('SELECT COUNT(*) n FROM (SELECT 1 FROM game_players WHERE ranked = 1 AND user_id = ? LIMIT ?)', userId, Math.max(0, Math.floor(cap)))?.n ?? 0;

/* the signed-in player's own line under a board with a floor (shared/boardMin.ts): their rated games, counted up to
   the floor, and how many more it takes. Nothing for a guest or a board with none. One read of at most `min` index
   entries (ratedGamesUpTo), per request, never cached with the board. */
export function boardYou(sql: Sql, user: { id: number } | null | undefined, min: number): { you?: { games: number; need: number } } {
  if (!user || min <= 0) return {};
  const games = ratedGamesUpTo(sql, user.id, min);
  return { you: { games, need: gamesToPlace(games, min) } };
}

/* ---------- routes ---------- */

export function matchStatsRoute(ctx: { db: Db; user: UserRow | null; mayOpen?: (mapId: string) => boolean }, req: Request, path: string, url: URL): Response | null {
  if (req.method !== 'GET') return null;
  const may = ctx.mayOpen ?? (() => true);
  const db = ctx.db;
  const m = /^\/api\/match\/(\d{1,12})$/.exec(path);
  if (m) {
    const d = matchDetail(db.sql, Number(m[1]));
    if (!d) return json(404, { error: 'No game by that number.' });
    /* a ranked match's block (rankedMatchup.ts), kept as long as the page; the signed-in player's own line per request */
    const rk = d.private ? cached(`rk:${d.id}`, 10 * 60_000, () => rankedBlockOf(db.sql, { id: d.id, map_id: d.mapId, ended: d.ended, winner: d.winner, private: 1 })) : null;
    const mine = rk && ctx.user ? rankedMine(rk.block, rk.own.get(ctx.user.id)) : undefined;
    const body = rk ? { ...d, ranked: rk.block, ...(mine ? { rankedMine: mine } : {}) } : d;
    return json(200, may(d.mapId) ? body : { ...body, map: 'Private map', mapId: '' });
  }
  const p = /^\/api\/stats\/player\/([^/]+)$/.exec(path);
  if (p) {
    const name = decodeParam(p[1]);
    if (name === null) return json(400, { error: 'Bad name.' });
    const u = db.userByName(name);
    if (!u) return json(404, { error: 'No player by that name.' });
    /* a viewer the player keeps their activity from (profileDays.ts daysShown): as of the start of the UTC day, and
       the recent games without game numbers or times */
    const upTo = daysShown(db.sql, u, ctx.user) ? undefined : asOfDay();
    const s = playerStats(db, u.id, Date.now(), upTo);
    const mask = <T extends { map_id: string; map_name: string }>(r: T) => (may(r.map_id) ? r : { ...r, map_id: '', map_name: 'Private map' });
    const recent = s.recent.map(mask);
    return json(200, { ...s, maps: s.maps.filter((r) => may(r.map_id)), recent: upTo === undefined ? recent : hiddenRows(recent) });
  }
  const mp = /^\/api\/stats\/map\/([^/]+)$/.exec(path);
  if (mp) {
    const id = decodeParam(mp[1]);
    if (id === null) return json(400, { error: 'Bad map.' });
    if (!may(id)) return json(403, { error: 'This map is private.', private: true });
    const name = BUILTIN_BY_ID[id]?.name ?? db.sql.get<{ name: string }>('SELECT name FROM maps WHERE id = ?', id)?.name ?? db.sql.get<{ map_name: string }>('SELECT map_name FROM games WHERE map_id = ? ORDER BY id DESC LIMIT 1', id)?.map_name;
    if (!name) return json(404, { error: 'No such map.' });
    return json(200, { id, name, ...mapStats(db.sql, id) });
  }
  if (path === '/api/stats/leaders') {
    const period = url.searchParams.get('period') ?? 'week';
    if (!['day', 'week', 'month', 'all'].includes(period)) return json(400, { error: 'Bad query.' });
    const stat = url.searchParams.get('stat') ?? '', perMin = url.searchParams.get('per') === 'min';
    /* ?page=: one page of the board with its size (boardPages.ts); without it, the top 50 as before */
    const page = askedPage(url.searchParams);
    if (page !== null) {
      if (!isBoardStat(stat)) return json(400, { error: 'Bad query.' });
      return json(200, { ...pagedJson(boardPage((at) => statLeaders(db.sql, stat, period, perMin, Date.now(), at) ?? [], page)), min: PER_MIN_MIN, ...boardYou(db.sql, ctx.user, period === 'all' ? BOARD_MIN.allTime : 0) });
    }
    const rows = statLeaders(db.sql, stat, period, perMin);
    if (!rows) return json(400, { error: 'Bad query.' });
    return json(200, { rows: rows.map(({ total_n: _t, ...r }) => r), min: PER_MIN_MIN });
  }
  return null;
}
