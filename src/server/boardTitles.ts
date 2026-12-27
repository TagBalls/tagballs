/* Board titles (shared/boardTitles.ts): who topped last week's offense and defense boards, worked out once per week.

   The boards are the Leaders page's weekly ones (db.ts leaders): a sum per player over ranked games that ended in the
   week, ties to whoever reached it first (earlier last game), then the lower user id, as leaderAwards.ts finalBoard.
   The answer is kept per database for the week it was read for, so the week rolling over (Monday 00:00 UTC) is
   the first read that works it out again, and for 10 minutes at most (a game that ended just before midnight and
   was saved after the first read still counts); nothing is stored. */
import { BOARD_TITLE_MIN, boardTitle, DEFENSE_BOARDS, OFFENSE_BOARDS, type BoardTitle } from '../shared/boardTitles';
import { periodBefore, periodStart } from '../shared/leaderAwards';
import type { Sql } from './db';

const KEEP_MS = 10 * 60_000;
const cache = new WeakMap<Sql, { week: number; at: number; titles: Map<number, BoardTitle> }>();

/* #1 of one board over [start, end), when the board had at least BOARD_TITLE_MIN players (n: how many it had) */
function topOf(sql: Sql, stat: string, start: number, end: number): number | null {
  const r = sql.get<{ user_id: number; n: number }>(
    `SELECT gp.user_id, COUNT(*) OVER () n FROM game_players gp INDEXED BY gp_ended
     WHERE gp.ended >= ? AND gp.ended < ? AND gp.ranked = 1 GROUP BY gp.user_id HAVING SUM(gp.${stat}) > 0
     ORDER BY SUM(gp.${stat}) DESC, MAX(gp.ended) ASC, gp.user_id ASC LIMIT 1`,
    start, end,
  );
  return r && r.n >= BOARD_TITLE_MIN ? r.user_id : null;
}

/* every title of the last closed week (user id to title) */
function boardTitles(sql: Sql, now = Date.now()): Map<number, BoardTitle> {
  const end = periodStart('week', now);
  const had = cache.get(sql);
  if (had && had.week === end && now - had.at < KEEP_MS && now >= had.at) return had.titles;
  const start = periodBefore('week', end);
  const off = new Set(OFFENSE_BOARDS.map((s) => topOf(sql, s, start, end)).filter((x): x is number => x !== null));
  const def = new Set(DEFENSE_BOARDS.map((s) => topOf(sql, s, start, end)).filter((x): x is number => x !== null));
  const titles = new Map<number, BoardTitle>();
  for (const id of new Set([...off, ...def])) titles.set(id, boardTitle(off.has(id), def.has(id))!);
  cache.set(sql, { week: end, at: now, titles });
  return titles;
}

export const boardTitleOf = (sql: Sql, userId: number, now = Date.now()): BoardTitle | undefined => boardTitles(sql, now).get(userId);
