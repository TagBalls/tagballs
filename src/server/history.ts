import { daysShown, maskWindows, hiddenRows } from './profileDays';
import { asOfDay } from '../shared/profileDays';
import { TEAM_SPEC } from '../shared/constants';
import type { Db, Sql, UserRow } from './db';
import { userTag } from './hotCache';
import { chunkedAll, insertRows } from './sqlChunks';
import type { RecordPayload } from './records';
import { PER, pageOf, parsePage } from '../shared/paging';
import { STATS_ON_SQL, keptJson, shownPartners } from './pairStats';
import { PAIR_STATS_LIVE } from '../shared/pairStatsLive';
import { decodeParam } from './decodeParam';

const HISTORY_PAGE = 20;
/* games a numbered page (?page=) */
const HISTORY_PER = PER.rows;
/* games together before someone shows as a teammate or opponent, and how far back that looks */
const MATES_MIN = 5;
const MATES_SCAN = 2000;
/* rows a /mates list keeps before the per-viewer filter (PAIR_STATS_LIVE), of which 8 show */
const MATES_KEEP = 24;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function historySchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS game_people (game_id INTEGER NOT NULL, user_id INTEGER, team INTEGER NOT NULL, bot INTEGER NOT NULL, name TEXT NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS game_people_game ON game_people(game_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS game_people_user ON game_people(user_id) WHERE user_id IS NOT NULL');
  /* a player's games newest first, and the page cursor */
  sql.exec('CREATE INDEX IF NOT EXISTS gp_user_game ON game_players(user_id, game_id)');
  /* a game's players (a map's leaders, db.ts mapLeaders: from the map's games). One more billed row per saved
     player; it took the map stats page from a walk of every record to a few lookups */
  sql.exec('CREATE INDEX IF NOT EXISTS gp_game ON game_players(game_id)');
  for (const col of ['humans', 'bots']) {
    try {
      sql.exec(`ALTER TABLE games ADD COLUMN ${col} INTEGER`);
    } catch {
      /* already there */
    }
  }  /* ranked leaves (shared/rated.ts): role 'left' (left, not back in time), 'for:<name>' (a bot or person who took
     <name>'s seat); the account's rating change in that game and what scaled it ("played 40%") */
  for (const [col, type] of [['role', 'TEXT'], ['delta', 'REAL'], ['note', 'TEXT']]) {
    try {
      sql.exec(`ALTER TABLE game_people ADD COLUMN ${col} ${type}`);
    } catch {
      /* already there */
    }
  }
}

/* A deleted account leaves other people's games as a nameless player. */
export function deleteHistoryOf(sql: Sql, userId: number) {
  sql.run("UPDATE game_people SET user_id = NULL, name = 'Deleted player' WHERE user_id = ?", userId);
}

/* Called by recordGame once the game row exists. */
/* people and bots in a game (spectators left out), as saveParticipants counts them: records.ts saves them with the
   game's row */
export function peopleCounts(g: RecordPayload) {
  let humans = 0, bots = 0;
  for (const p of g.result.players) if (p.team !== TEAM_SPEC) (p.bot ? bots++ : humans++);
  return { humans, bots };
}

/* `ratings`: each account's rating change (noteRating's values), written with its row instead of after it.
   `counted`: the game's row already has its people and bots (insertGame was given peopleCounts). */
export function saveParticipants(db: Db, gameId: number, g: RecordPayload, ratings?: ReadonlyMap<number, { delta: number; note?: string }>, counted = false) {
  /* (every row in one statement, sqlChunks.ts insertRows: one a person before) */
  const rows: unknown[][] = [];
  for (const p of g.result.players) {
    if (p.team === TEAM_SPEC) continue;
    const pl = g.players.find((x) => x.id === p.id);
    /* stats off: they're in the game as a name only, never tied to their account */
    const uid = !p.bot && pl?.userId && !pl.statsOff ? pl.userId : null;
    const role = p.left ? 'left' : p.standFor || p.forName ? `for:${String(p.standFor || p.forName).slice(0, 40)}` : null;
    const r = uid !== null ? ratings?.get(uid) : undefined;
    rows.push([gameId, uid, p.team, p.bot ? 1 : 0, String(p.name ?? '').slice(0, 40), role, r ? r.delta : null, r ? r.note ?? null : null]);
  }
  insertRows(db.sql, 'INSERT INTO game_people', ['game_id', 'user_id', 'team', 'bot', 'name', 'role', 'delta', 'note'], rows);
  if (!counted) {
    const { humans, bots } = peopleCounts(g);
    db.sql.run('UPDATE games SET humans = ?, bots = ? WHERE id = ?', humans, bots, gameId);
  }
}

type GameType = 'real' | 'bots' | 'all';
const TYPE_SQL: Record<GameType, string> = { real: 'g.humans > g.bots', bots: 'g.humans <= g.bots', all: '1' };
const gameType = (s: string | null): GameType => (s === 'real' || s === 'bots' ? s : 'all');

/* the WHERE clause for the filters, on game_players gp joined to games g */
function filters(q: URLSearchParams) {
  const where: string[] = [TYPE_SQL[gameType(q.get('type'))]];
  const args: unknown[] = [];
  const result = q.get('result');
  if (result === 'win') where.push('gp.result = 1');
  else if (result === 'loss') where.push('gp.result = -1');
  const mode = q.get('mode');
  if (mode === 'ctf' || mode === 'nf' || mode === 'rally') where.push('g.mode = ?'), args.push(mode);
  const map = q.get('map');
  if (map) where.push('g.map_id = ?'), args.push(map.slice(0, 80));
  const vis = q.get('vis');
  if (vis === 'public') where.push('g.private = 0');
  else if (vis === 'private') where.push('g.private = 1');
  return { where: where.join(' AND '), args };
}

/* games of each kind: more people than bots, half or more bots, and saved before this was kept */
function typeCounts(sql: Sql, userId: number, before?: number) {
  return sql.get<{ real: number; bots: number; unknown: number }>(
    `SELECT COALESCE(SUM(g.humans > g.bots), 0) "real", COALESCE(SUM(g.humans <= g.bots), 0) bots, COALESCE(SUM(g.humans IS NULL), 0) unknown
     FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ?${before !== undefined ? ' AND gp.ended < ?' : ''}`,
    userId, ...(before !== undefined ? [before] : []),
  )!;
}

interface GameRow {
  id: number; ended: number; map_id: string; map_name: string; mode: string; red: number; blue: number; ticks: number; private: number;
  humans: number | null; bots: number | null; team: number; result: number; captures: number; tags: number; returns: number; score: number;
}
/* someone in a game: shown name, account name (a profile link) when it's an account, bot; l: left (not back in
   time); f: took the seat of this name */
interface Person { n: string; u?: string; b?: 1; l?: 1; f?: string }

/* `may`: whether the viewer may open a map; games on a private map they can't open don't name it (mapVisibility.ts).
   `upTo` (a viewer the player keeps their activity from, profileDays.ts): only games that ended before it (the start
   of the UTC day), in numbered pages, each without its game number, time or length (hiddenRows), and no cursor */
function historyPage(sql: Sql, userId: number, q: URLSearchParams, may: (mapId: string) => boolean = () => true, upTo?: number) {
  const f = filters(q);
  if (upTo !== undefined) f.where += ' AND gp.ended < ?', f.args.push(upTo);
  /* ?page=: numbered pages of HISTORY_PER with { total, page, pages, per }; else the `before` cursor (older clients) */
  const numbered = q.has('page') || upTo !== undefined;
  const before = numbered ? 0 : Number(q.get('before')) || 0;
  const pg = numbered
    ? pageOf(sql.get<{ n: number }>(`SELECT COUNT(*) n FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ? AND ${f.where}`, userId, ...f.args)?.n ?? 0, parsePage(q.get('page')), HISTORY_PER)
    : null;
  const rows = sql.all<GameRow>(
    `SELECT g.id, g.ended, g.map_id, g.map_name, g.mode, g.red, g.blue, g.ticks, g.private, g.humans, g.bots,
       gp.team, gp.result, gp.captures, gp.tags, gp.returns, gp.score
     FROM game_players gp JOIN games g ON g.id = gp.game_id
     WHERE gp.user_id = ?${before ? ' AND gp.game_id < ?' : ''} AND ${f.where}
     ORDER BY gp.game_id DESC LIMIT ${pg ? `${pg.per} OFFSET ${pg.from}` : HISTORY_PAGE + 1}`,
    userId, ...(before ? [before] : []), ...f.args,
  );
  const more = pg ? pg.page < pg.pages : rows.length > HISTORY_PAGE;
  const page = pg ? rows : rows.slice(0, HISTORY_PAGE);
  const people = new Map<number, { team: number; p: Person }[]>();
  const mine = new Map<number, { delta?: number; note?: string; left?: true; for?: string }>();
  if (page.length) {
    const found = chunkedAll<{ game_id: number; user_id: number | null; team: number; bot: number; name: string; account: string | null; display: string | null; role: string | null; delta: number | null; note: string | null }>(
      sql, page.map((r) => r.id), (q) =>
      `SELECT gpp.game_id, gpp.user_id, gpp.team, gpp.bot, gpp.name, u.name account, u.display_name display, gpp.role, gpp.delta, gpp.note
       FROM game_people gpp LEFT JOIN users u ON u.id = gpp.user_id WHERE gpp.game_id IN ${q}`,
    );
    for (const r of found) {
      if (r.user_id === userId) {
        /* your own row: your rating change and how you played it (left, or in someone's seat) */
        mine.set(r.game_id, { delta: r.delta ?? undefined, note: r.note ?? undefined, left: r.role === 'left' || undefined, for: r.role?.startsWith('for:') ? r.role.slice(4) : undefined });
        continue;
      }
      const p: Person = r.account ? { n: r.display || r.account, u: r.account } : { n: r.name || (r.bot ? 'Bot' : 'Guest') };
      if (r.bot) p.b = 1;
      if (r.role === 'left') p.l = 1;
      else if (r.role?.startsWith('for:')) p.f = r.role.slice(4);
      people.set(r.game_id, [...(people.get(r.game_id) ?? []), { team: r.team, p }]);
    }
  }
  const games = page.map((r) => {
    const all = people.get(r.id) ?? [];
    return {
      id: r.id, ended: r.ended, map: may(r.map_id) ? r.map_name : 'Private map', mapId: may(r.map_id) ? r.map_id : '', mode: r.mode, red: r.red, blue: r.blue, team: r.team, result: r.result,
      secs: Math.round(r.ticks / 60), private: !!r.private,
      humans: r.humans, bots: r.bots, type: r.humans === null ? null : r.humans! > r.bots! ? 'real' : 'bots',
      caps: r.captures, tags: r.tags, returns: r.returns, score: r.score,
      /* ranked: your rating change, rounded, and what scaled it; you left; you took someone's seat */
      ...(mine.get(r.id)?.delta !== undefined ? { delta: Math.round(mine.get(r.id)!.delta!), note: mine.get(r.id)!.note } : {}),
      ...(mine.get(r.id)?.left ? { left: true } : {}),
      ...(mine.get(r.id)?.for ? { for: mine.get(r.id)!.for } : {}),
      /* people first, then bots */
      mates: all.filter((x) => x.team === r.team).map((x) => x.p).sort((a, b) => (a.b ?? 0) - (b.b ?? 0)),
      foes: all.filter((x) => x.team !== r.team).map((x) => x.p).sort((a, b) => (a.b ?? 0) - (b.b ?? 0)),
    };
  });
  const hide = upTo !== undefined;
  const out: Record<string, unknown> = { games: hide ? hiddenRows(games) : games, next: !hide && more && page.length ? page[page.length - 1].id : null, ...(pg ? { total: pg.total, page: pg.page, pages: pg.pages, per: pg.per } : {}) };
  if (q.get('maps') === '1') {
    out.maps = sql.all<{ id: string; name: string; n: number }>(
      `SELECT g.map_id id, g.map_name name, COUNT(*) n FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ?${hide ? ' AND gp.ended < ?' : ''} GROUP BY g.map_id ORDER BY n DESC, name LIMIT 200`,
      userId, ...(hide ? [upTo] : []),
    ).filter((m) => may(m.id));
    out.counts = typeCounts(sql, userId, upTo);
  }
  return out;
}

/* The accounts you've played the most games with on your team, and the ones you lose to most. Only accounts that
   keep their stats on (settings that are not valid JSON read as off, for that row only); bots and guests never show.
   `keep`: rows a list (8; with PAIR_STATS_LIVE MATES_KEEP, so the route fills 8 after its per-viewer filter). */
function mates(sql: Sql, userId: number, before?: number, keep = 8) {
  const q = (same: boolean, order: string) =>
    sql.all<{ name: string; displayName: string | null; flair: string | null; games: number; wins: number; losses: number; id: number }>(
      `SELECT u.name, u.display_name displayName, u.flair, COUNT(*) games, SUM(me.result = 1) wins, SUM(me.result = -1) losses, o.user_id id
       FROM (SELECT game_id, team, result FROM game_players WHERE user_id = ?${before !== undefined ? ' AND ended < ?' : ''} ORDER BY game_id DESC LIMIT ${MATES_SCAN}) me
       JOIN game_people o ON o.game_id = me.game_id AND o.team ${same ? '=' : '!='} me.team
       JOIN users u ON u.id = o.user_id
       WHERE o.user_id IS NOT NULL AND o.user_id != ? AND o.bot = 0 AND ${STATS_ON_SQL}
       GROUP BY o.user_id HAVING games >= ${MATES_MIN} ORDER BY ${order} LIMIT ${keep}`,
      userId, ...(before !== undefined ? [before] : []), userId,
    );
  return { teammates: q(true, 'games DESC, wins DESC'), opponents: q(false, 'losses DESC, games DESC'), min: MATES_MIN };
}

const STAT_COLS = `COUNT(*) games, COALESCE(SUM(result = 1), 0) wins, COALESCE(SUM(result = -1), 0) losses, COALESCE(SUM(result = 0), 0) ties,
  COALESCE(SUM(captures), 0) captures, COALESCE(SUM(grabs), 0) grabs, COALESCE(SUM(drops), 0) drops, COALESCE(SUM(tags), 0) tags,
  COALESCE(SUM(pops), 0) pops, COALESCE(SUM(returns), 0) returns, COALESCE(SUM(hold), 0) hold, COALESCE(SUM(prevent), 0) prevent,
  COALESCE(SUM(powerups), 0) powerups, COALESCE(SUM(play), 0) play, COALESCE(AVG(score), 0) score`;

/* SQL for one window (a player with more than R300_SCAN games of the kind, whose window reaches past those) */
const sqlWindow = (sql: Sql, userId: number, type: GameType, since: number, last = -1, before = Infinity) =>
  sql.get<Record<string, number>>(
    `SELECT ${STAT_COLS} FROM (SELECT gp.* FROM game_players gp JOIN games g ON g.id = gp.game_id
     WHERE gp.user_id = ? AND gp.ended >= ?${before < Infinity ? ' AND gp.ended < ?' : ''} AND ${TYPE_SQL[type]} ORDER BY gp.ended DESC LIMIT ?)`,
    userId, since, ...(before < Infinity ? [before] : []), last,
  )!;

/* STAT_COLS over rows, in its order and with its values (AVG(score) over whole numbers is their sum / count) */
function sumRows(rows: readonly StatRow[]): Record<string, number> {
  let wins = 0, losses = 0, ties = 0, captures = 0, grabs = 0, drops = 0, tags = 0, pops = 0, returns = 0, hold = 0, prevent = 0, powerups = 0, play = 0, score = 0;
  for (const r of rows) {
    if (r.result === 1) wins++;
    else if (r.result === -1) losses++;
    else if (r.result === 0) ties++;
    captures += r.captures, (grabs += r.grabs), (drops += r.drops), (tags += r.tags), (pops += r.pops), (returns += r.returns);
    hold += r.hold, (prevent += r.prevent), (powerups += r.powerups), (play += r.play), (score += r.score);
  }
  return { games: rows.length, wins, losses, ties, captures, grabs, drops, tags, pops, returns, hold, prevent, powerups, play, score: rows.length ? score / rows.length : 0 };
}

/* The profile's and the History tab's stats from ONE read of the player's newest R300_SCAN games of a kind (newest
   first), instead of a statement per window, Best R300 and the kind counts (each walked the same games again: 7 reads
   of up to 20,000 rows for a busy player). Windows are newest-first prefixes of those rows; one that reaches past them
   (more than R300_SCAN games of the kind) is read by SQL as before. `counts` (type 'all' only): typeCounts' answer. */
/* `before`: only games that ended before it (others' view of a player who keeps their activity: profileDays.ts) */
export function statTables(sql: Sql, userId: number, type: GameType, now = Date.now(), before = Infinity) {
  const cut = before < Infinity;
  const rows = sql.all<StatRow & { humans: number | null; bots: number | null }>(
    `SELECT gp.ended, gp.result, gp.captures, gp.grabs, gp.drops, gp.tags, gp.pops, gp.returns, gp.hold, gp.prevent, gp.powerups, gp.play, gp.score, g.humans, g.bots
     FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ?${cut ? ' AND gp.ended < ?' : ''} AND ${TYPE_SQL[type]} ORDER BY gp.ended DESC, gp.game_id DESC LIMIT ${R300_SCAN}`,
    userId, ...(cut ? [before] : []),
  );
  const complete = rows.length < R300_SCAN;
  const w = (since: number, last = -1) => {
    let k = 0;
    while (k < rows.length && rows[k].ended >= since) k++;
    const n = last >= 0 ? Math.min(k, last) : k;
    /* the rows read hold the whole window unless it runs to their end with more games past it */
    if (!complete && n === rows.length) return sqlWindow(sql, userId, type, since, last, before);
    return sumRows(rows.length === n ? rows : rows.slice(0, n));
  };
  const day = 86_400_000;
  const windows = { today: w(Math.floor(now / day) * day), week: w(now - 7 * day), month: w(now - 30 * day), all: w(0), rolling: w(0, 300), best: windowStats(rows.slice().reverse()) };
  let counts: { real: number; bots: number; unknown: number } | null = null;
  if (type === 'all' && complete) {
    counts = { real: 0, bots: 0, unknown: 0 };
    for (const r of rows) {
      if (r.humans === null) counts.unknown++;
      else if (r.bots !== null) r.humans > r.bots ? counts.real++ : counts.bots++;
    }
  }
  return { windows, counts };
}

/* ---------- Best R300: the best rolling 300-game win rate ----------
   Over every saved game of the kind, oldest first, the run of R300_SIZE games in a row with the highest win rate
   (ties count half, as in the table's Win %), and the stats over that run. Fewer games than that: all of them. When
   two runs tie, the latest wins. Looks at the newest R300_SCAN games at most. */
const R300_SIZE = 300;
const R300_SCAN = 20_000;

/* points per game: a win 2, a tie 1, a loss 0 (whole numbers, so sums compare exactly). The start of the best run of
   `size` (all of them when there are fewer), and its points. */
function bestWindow(results: number[], size = R300_SIZE): { start: number; len: number; points: number } {
  const n = results.length, len = Math.min(size, n);
  if (!len) return { start: 0, len: 0, points: 0 };
  const pts = (r: number) => (r > 0 ? 2 : r === 0 ? 1 : 0);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += pts(results[i]);
  let best = sum, start = 0;
  for (let i = len; i < n; i++) {
    sum += pts(results[i]) - pts(results[i - len]);
    if (sum >= best) (best = sum), (start = i - len + 1);
  }
  return { start, len, points: best };
}

interface StatRow { ended: number; result: number; captures: number; grabs: number; drops: number; tags: number; pops: number; returns: number; hold: number; prevent: number; powerups: number; play: number; score: number }
function windowStats(rows: StatRow[], size = R300_SIZE) {
  const w = bestWindow(rows.map((r) => r.result), size);
  const run = rows.slice(w.start, w.start + w.len);
  const sum = (k: keyof StatRow) => run.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  return {
    games: run.length, wins: run.filter((r) => r.result === 1).length, losses: run.filter((r) => r.result === -1).length, ties: run.filter((r) => r.result === 0).length,
    captures: sum('captures'), grabs: sum('grabs'), drops: sum('drops'), tags: sum('tags'), pops: sum('pops'), returns: sum('returns'),
    hold: sum('hold'), prevent: sum('prevent'), powerups: sum('powerups'), play: sum('play'), score: run.length ? sum('score') / run.length : 0,
    /* when the run started and ended (ms; 0 with no games) */
    from: run[0]?.ended ?? 0, to: run[run.length - 1]?.ended ?? 0,
  };
}

/* ---------- ranked on the profile ---------- */

/* the last `n` ranked games in a queue, newest first: result (1, 0, -1), when, the rating change and the game */
export function rankedRecent(sql: Sql, userId: number, queue: string, n = 20) {
  return sql.all<{ game: number; result: number; at: number; delta: number | null }>(
    `SELECT gp.game_id game, gp.result, gp.ended at, gpp.delta FROM game_players gp
     LEFT JOIN game_people gpp ON gpp.game_id = gp.game_id AND gpp.user_id = gp.user_id
     WHERE gp.user_id = ? AND gp.ranked = 1 AND gp.queue = ? ORDER BY gp.ended DESC, gp.game_id DESC LIMIT ?`,
    userId, queue, n,
  ).map((r) => ({ game: r.game, result: r.result, at: r.at, ...(r.delta !== null ? { d: Math.round(r.delta) } : {}) }));
}

/* the rating after each of the last `n` rated games in a queue, oldest first, for the graph */
export const ratingSeries = (sql: Sql, userId: number, queue: string, n = 200) =>
  sql.all<{ at: number; rating: number }>('SELECT at, rating FROM (SELECT at, rating FROM rating_history WHERE user_id = ? AND queue = ? ORDER BY at DESC LIMIT ?) ORDER BY at', userId, queue, n);

export async function historyRoute(ctx: { db: Db; user: UserRow | null; mayOpen?: (mapId: string) => boolean }, req: Request, path: string, url: URL): Promise<Response | null> {
  const m = /^\/api\/history\/([^/]+)(?:\/(stats|mates))?$/.exec(path);
  if (!m || req.method !== 'GET') return null;
  const name = decodeParam(m[1]);
  if (name === null) return json(400, { error: 'Bad name.' });
  const u = ctx.db.userByName(name);
  if (!u) return json(404, { error: 'No player by that name.' });
  const sql = ctx.db.sql;
  /* the stats table and the mates are the same whoever asks: World keeps them a minute, dropped when the player's next
     game is saved (records.ts bumps userTag), like the profile's stats half (up to ~250 ms for a busy player) */
  const kept = <T,>(key: string, make: () => T): T => (ctx.db.hot ? ctx.db.hot.get(`hist:${u.id}:${key}`, 60_000, make, [userTag(u.id)]) : make());
  /* a viewer the player keeps their activity from (profileDays.ts daysShown): everything as of the start of the UTC
     day, without times; kept apart from the full answers, one copy a day */
  const upTo = daysShown(sql, u, ctx.user) ? undefined : asOfDay();
  const tag = upTo === undefined ? '' : `:h${upTo}`;
  if (m[2] === 'stats') {
    const type = gameType(url.searchParams.get('type'));
    const st = kept(`stats:${type}${tag}`, () => {
      const t = statTables(sql, u.id, type, Date.now(), upTo);
      return { type, windows: t.windows, counts: t.counts ?? typeCounts(sql, u.id, upTo) };
    });
    /* today, the week and the month only where the player lets this viewer see them (profileDays.ts) */
    return json(200, { ...st, windows: maskWindows(st.windows, upTo === undefined) });
  }
  if (m[2] === 'mates') {
    if (!PAIR_STATS_LIVE) {
      const all = kept(`mates${tag}`, () => mates(sql, u.id, upTo));
      const out = (rows: typeof all.teammates) => rows.map(({ id: _id, ...r }) => r);
      return json(200, { teammates: out(all.teammates), opponents: out(all.opponents), min: all.min });
    }
    /* (with PAIR_STATS_LIVE, as pair stats: MATES_KEEP rows a list kept as JSON text so the cache counts their bytes;
       the account ids stay in World; pairStats.ts shownPartners drops hidden players, stats off and the viewer's own
       blocks, then each list fills to 8) */
    const all = keptJson(ctx.db, `hist:${u.id}:mates${tag}:k`, 60_000, () => mates(sql, u.id, upTo, MATES_KEEP), [userTag(u.id)]);
    const ok = shownPartners(sql, ctx.user?.id ?? null, [...all.teammates, ...all.opponents].map((r) => r.id));
    const out = (rows: typeof all.teammates) => rows.filter((r) => ok.has(r.id)).slice(0, 8).map(({ id: _id, ...r }) => r);
    return json(200, { teammates: out(all.teammates), opponents: out(all.opponents), min: all.min });
  }
  return json(200, historyPage(sql, u.id, url.searchParams, ctx.mayOpen, upTo));
}
