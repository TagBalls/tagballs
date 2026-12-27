import type { Sql } from './db';
import { TOP50, type At } from './boardPages';
import { BOARD_MIN, gamesToPlace } from '../shared/boardMin';
import { KID_BAND } from '../shared/age';
import { KID_LIMITS_LIVE } from '../shared/privacyLive';
import { LAST300, type Last300Line } from '../shared/last300';
import { IN_JSON } from './sqlChunks';
import { boardTotalsReady } from './boardTotals';

interface Last300Entry { id: number; games: number; wins: number; last: number }
interface Last300You { games: number; need: number; rank?: number; value?: number }

/* kept this long while World's memory cache is on (the board answer itself is kept as long, api.ts) */
const LAST300_KEEP_MS = 5 * 60_000;

/* listed: not waiting to be deleted, not under 13 (while the under-13 rules are on) */
const shownSql = (u: string) => `COALESCE(${u}.delete_at, 0) = 0 AND (${u}.age_band IS NULL OR ${u}.age_band != '${KID_BAND}' OR ${KID_LIMITS_LIVE ? 0 : 1})`;

/* one player's newest LAST300 counted games of a line, newest first; `who` the SQL for their id */
function windowSql(line: Last300Line, who: string): string {
  if (line === 'casual') return `SELECT result, ended FROM game_players INDEXED BY gp_rated_cover WHERE ranked = 1 AND user_id = ${who} ORDER BY ended DESC LIMIT ${LAST300}`;
  /* (CROSS JOIN keeps the player's ranked rows outermost, newest first by ranked_mp_user, so the LIMIT stops the walk) */
  return `SELECT rmp.result, rmp.ended FROM ranked_match_players rmp INDEXED BY ranked_mp_user CROSS JOIN ranked_matches rm
    WHERE rmp.user_id = ${who} AND rm.id = rmp.match_id AND rm.game_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM game_players gp WHERE gp.user_id = rmp.user_id AND gp.game_id = rm.game_id)
    ORDER BY rmp.ended DESC LIMIT ${LAST300}`;
}

const hasTable = (sql: Sql, name: string) => !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", name);

/* who may be on a line's board: listed accounts with at least the floor's games of that kind in all (a superset) */
function candidatesSql(sql: Sql, line: Last300Line): string | null {
  const min = BOARD_MIN.winrate | 0;
  if (line === 'ranked') {
    if (!hasTable(sql, 'ranked_ratings') || !hasTable(sql, 'ranked_match_players')) return null;
    return `SELECT r.user_id id FROM ranked_ratings r JOIN users u ON u.id = r.user_id WHERE ${shownSql('u')} GROUP BY r.user_id HAVING SUM(r.games) >= ${min}`;
  }
  /* (the floor written into the statement, as `games > 0`, so SQLite may use that partial index: db.ts leaders) */
  if (boardTotalsReady(sql)) return `SELECT t.user_id id FROM board_totals t INDEXED BY board_totals_games JOIN users u ON u.id = t.user_id WHERE t.games > 0 AND t.games >= ${min} AND ${shownSql('u')}`;
  return `SELECT g.user_id id FROM (SELECT user_id FROM game_players INDEXED BY gp_rated_cover WHERE ranked = 1 GROUP BY user_id HAVING COUNT(*) >= ${min}) g JOIN users u ON u.id = g.user_id WHERE ${shownSql('u')}`;
}

/* the board's statement: each candidate with [games, wins, newest end] over their window */
function boardSql(sql: Sql, line: Last300Line): string | null {
  const cand = candidatesSql(sql, line);
  if (!cand) return null;
  return `SELECT c.id, (SELECT json_array(COUNT(*), COALESCE(SUM(w.result = 1), 0), COALESCE(MAX(w.ended), 0)) FROM (${windowSql(line, 'c.id')}) w) w FROM (${cand}) c`;
}

/* the board order (exact rates: a.wins / a.games against b's, crosswise) */
const last300Cmp = (a: Last300Entry, b: Last300Entry) => b.wins * a.games - a.wins * b.games || b.games - a.games || a.last - b.last || a.id - b.id;

const kept = new WeakMap<Sql, Map<Last300Line, { at: number; list: Last300Entry[] }>>();

/* every listed player of a line's board, in order; from memory for LAST300_KEEP_MS when `mem` */
function last300Order(sql: Sql, line: Last300Line, mem = false, now = Date.now()): Last300Entry[] {
  let m = kept.get(sql);
  const hit = mem ? m?.get(line) : undefined;
  if (hit && now - hit.at < LAST300_KEEP_MS) return hit.list;
  const q = boardSql(sql, line);
  const min = BOARD_MIN.winrate;
  const list: Last300Entry[] = [];
  if (q) {
    for (const r of sql.all<{ id: number; w: string }>(q)) {
      const [games, wins, last] = JSON.parse(r.w) as [number, number, number];
      if (games >= min) list.push({ id: r.id, games, wins, last });
    }
    list.sort(last300Cmp);
  }
  if (mem) {
    if (!m) kept.set(sql, (m = new Map()));
    m.set(line, { at: now, list });
  }
  return list;
}

/* the rate as shown: a percentage to one place */
const last300Value = (e: { games: number; wins: number }) => (e.games ? Math.round((1000 * e.wins) / e.games) / 10 : 0);

/* one page of a line's board (`at`), rows as db.ts leaders answers them, the board's size in total_n */
export function last300Board(sql: Sql, line: Last300Line, at: At = TOP50, mem = false) {
  const list = last300Order(sql, line, mem);
  const slice = list.slice(Math.max(0, at.offset | 0), Math.max(0, at.offset | 0) + Math.max(1, at.limit | 0));
  if (!slice.length) return [];
  const users = new Map(
    sql
      .all<{ id: number; name: string; displayName: string | null; flair: string | null; flag: string | null; xp: number; prestige: number; plus: number }>(
        `SELECT u.id, u.name, u.display_name AS displayName, u.flair, CASE WHEN u.age_band = '${KID_BAND}' THEN NULL ELSE u.flag END flag, u.xp, u.prestige,
           (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus
         FROM users u WHERE u.id IN ${IN_JSON} AND ${shownSql('u')}`,
        JSON.stringify(slice.map((e) => e.id)),
      )
      .map((u) => [u.id, u] as const),
  );
  const out = [];
  for (const e of slice) {
    const u = users.get(e.id);
    /* (an account hidden or deleted since the board was kept: left out of this page until the next) */
    if (!u) continue;
    const { id: _id, ...shown } = u;
    out.push({ ...shown, value: last300Value(e), games: e.games, wins: e.wins, total_n: list.length });
  }
  return out;
}

/* one player's window of a line */
function last300Of(sql: Sql, userId: number, line: Last300Line): { games: number; wins: number; last: number } {
  if (line === 'ranked' && !hasTable(sql, 'ranked_match_players')) return { games: 0, wins: 0, last: 0 };
  const r = sql.get<{ games: number; wins: number; last: number }>(
    `SELECT COUNT(*) games, COALESCE(SUM(w.result = 1), 0) wins, COALESCE(MAX(w.ended), 0) last FROM (${windowSql(line, '?')}) w`,
    userId,
  );
  return { games: r?.games ?? 0, wins: r?.wins ?? 0, last: r?.last ?? 0 };
}

/* the signed-in player's own line under the board: counted games (to LAST300) and how many more to be listed; once
   listed, their place and rate. One window read per request; the place from the kept board. */
export function last300You(sql: Sql, user: { id: number } | null | undefined, line: Last300Line, mem = false): { you?: Last300You } {
  if (!user) return {};
  const w = last300Of(sql, user.id, line);
  const need = gamesToPlace(w.games, BOARD_MIN.winrate);
  if (need > 0) return { you: { games: w.games, need } };
  const i = last300Order(sql, line, mem).findIndex((e) => e.id === user.id);
  return { you: { games: w.games, need, ...(i >= 0 ? { rank: i + 1, value: last300Value(w) } : {}) } };
}

