/* Ranked seasons (shared/rankedSeason.ts has the rules): one season rating per player, queue and season, beside the
   queue rating that never resets. records.ts calls seasonResult after each rated game; the profile, the end screen and
   the Rating board read seasonRank and seasonBoard. */
import type { Db, Sql } from './db';
import { IN_JSON, jsonList } from './sqlChunks';
import { seasonAt, type SeasonExtends } from '../shared/seasons';
import { SEASON_PLACEMENT, seasonSeed, seasonTierOf, type SeasonRank } from '../shared/rankedSeason';
import type { RatedQueue } from '../shared/ranks';
import { TOP50, limitSql, type At } from './boardPages';

export function rankedSeasonSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS season_ratings (user_id INTEGER NOT NULL, queue TEXT NOT NULL, season INTEGER NOT NULL, rating REAL NOT NULL, rated INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, peak REAL NOT NULL, PRIMARY KEY (user_id, queue, season))');
  sql.exec('CREATE INDEX IF NOT EXISTS season_ratings_board ON season_ratings(queue, season, rated, rating)');
}

const extKept = new WeakMap<Sql, SeasonExtends>();
export function seasonExtCached(sql: Sql): SeasonExtends {
  let e = extKept.get(sql);
  if (!e) extKept.set(sql, (e = Object.fromEntries(sql.all<{ season: number; days: number }>('SELECT season, days FROM season_extends WHERE days > 0').map((r) => [r.season, r.days]))));
  return { ...e };
}

function ext(db: Db): SeasonExtends {
  try {
    return seasonExtCached(db.sql);
  } catch {
    return {};
  }
}
/* the season running now (0: the preseason, before season 1) */
export const rankedSeasonNow = (db: Db, now = Date.now()) => seasonAt(now, ext(db));

type Row = { rating: number; rated: number; wins: number; peak: number };
type SeasonRows = { season: number; queue: RatedQueue; rows: Map<number, Row | null> };
/* a game's accounts' rows this season in its queue (null: none yet), in one read (records.ts) */
export function seasonRowsFor(db: Db, userIds: readonly number[], queue: RatedQueue, now = Date.now()): SeasonRows {
  const season = rankedSeasonNow(db, now);
  const rows = new Map<number, Row | null>(userIds.map((u) => [u, null]));
  for (const r of db.sql.all<Row & { user_id: number }>(`SELECT user_id, rating, rated, wins, peak FROM season_ratings WHERE queue = ? AND season = ? AND user_id IN ${IN_JSON}`, queue, season, jsonList([...new Set(userIds)])))
    rows.set(r.user_id, { rating: r.rating, rated: r.rated, wins: r.wins, peak: r.peak });
  return { season, queue, rows };
}

/* After a rated game: the season rating moves by the same change as the queue rating. queueBefore: the queue rating
   before this game (the season starts from it when this is the season's first game). */
/* `pre`: the season's rows of a game's accounts, read at once (seasonRowsFor); kept current here */
export function seasonResult(db: Db, userId: number, queue: RatedQueue, queueBefore: number, delta: number, won: boolean, now = Date.now(), pre?: SeasonRows) {
  const season = rankedSeasonNow(db, now);
  const row = pre && pre.season === season && pre.queue === queue && pre.rows.has(userId)
    ? pre.rows.get(userId) ?? undefined
    : db.sql.get<Row>('SELECT rating, rated, wins, peak FROM season_ratings WHERE user_id = ? AND queue = ? AND season = ?', userId, queue, season);
  const before = row?.rating ?? seasonSeed(queueBefore);
  const after = before + delta;
  const rated = (row?.rated ?? 0) + 1;
  /* the peak counts once placed */
  const peak = rated >= SEASON_PLACEMENT ? Math.max(row && row.rated >= SEASON_PLACEMENT ? row.peak : -Infinity, after) : after;
  db.sql.run(
    'INSERT INTO season_ratings (user_id, queue, season, rating, rated, wins, peak) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, queue, season) DO UPDATE SET rating = excluded.rating, rated = excluded.rated, wins = excluded.wins, peak = excluded.peak',
    userId, queue, season, after, rated, (row?.wins ?? 0) + (won ? 1 : 0), peak,
  );
  if (pre && pre.season === season && pre.queue === queue) pre.rows.set(userId, { rating: after, rated, wins: (row?.wins ?? 0) + (won ? 1 : 0), peak });
  moveOnSeasonBoard(db.sql, queue, season, row, { rating: after, rated });
  return { season, before, after, rated, placed: rated >= SEASON_PLACEMENT, justPlaced: rated === SEASON_PLACEMENT };
}

/* Season board places from memory, as ranks.ts keeps the queue boards: each (queue, season)'s placed ratings sorted,
   so a place is a binary search instead of a count over the whole placed board (8 a game end, and one per queue on
   every profile and /api/me). Only with World's memory cache on (`mem`; tests read SQL), built on first use, moved by
   seasonResult and dropped by deleteSeasonRatingsOf, the only writers of season_ratings; rebuilt every 10 minutes. */
const SEASON_BOARD_MS = 10 * 60_000;
const seasonBoards = new WeakMap<Sql, Map<string, { at: number; r: number[] }>>();
/* first index whose rating is greater than v (ascending) */
const above = (a: number[], v: number) => {
  let lo = 0, hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] > v) hi = m;
    else lo = m + 1;
  }
  return lo;
};
function seasonBoardOf(sql: Sql, queue: RatedQueue, season: number, now = Date.now()) {
  let m = seasonBoards.get(sql);
  if (!m) seasonBoards.set(sql, (m = new Map()));
  const key = `${queue}:${season}`;
  let b = m.get(key);
  if (!b || now - b.at > SEASON_BOARD_MS) {
    const r = sql.all<{ rating: number }>('SELECT rating FROM season_ratings WHERE queue = ? AND season = ? AND rated >= ? ORDER BY rating', queue, season, SEASON_PLACEMENT).map((x) => x.rating);
    m.set(key, (b = { at: now, r }));
  }
  return b;
}
/* a placed season rating left the board (was) and/or joined it (now) */
function moveOnSeasonBoard(sql: Sql, queue: RatedQueue, season: number, was: { rating: number; rated: number } | undefined, now: { rating: number; rated: number }) {
  const m = seasonBoards.get(sql), key = `${queue}:${season}`;
  const b = m?.get(key);
  if (!b) return;
  if (was && was.rated >= SEASON_PLACEMENT) {
    const i = above(b.r, was.rating) - 1;
    if (i >= 0 && b.r[i] === was.rating) b.r.splice(i, 1);
    else return void m!.delete(key);
  }
  if (now.rated >= SEASON_PLACEMENT) b.r.splice(above(b.r, now.rating), 0, now.rating);
}

/* place on a season's board (placed players, highest first); null before placement. `mem`: from World's copy */
export function seasonBoardRank(sql: Sql, queue: RatedQueue, season: number, rating: number, rated: number, mem = false): number | null {
  if (rated < SEASON_PLACEMENT) return null;
  if (mem) {
    const r = seasonBoardOf(sql, queue, season).r;
    return r.length - above(r, rating) + 1;
  }
  const n = sql.get<{ n: number }>('SELECT COUNT(*) n FROM season_ratings WHERE queue = ? AND season = ? AND rated >= ? AND rating > ?', queue, season, SEASON_PLACEMENT, rating)?.n ?? 0;
  return n + 1;
}

/* a player's rows of one season, every queue (ranks.ts queueRanks) */
export const seasonRowsOf = (db: Db, userId: number, season: number) =>
  new Map(db.sql.all<Row & { queue: string }>('SELECT queue, rating, rated, wins, peak FROM season_ratings WHERE user_id = ? AND season = ?', userId, season).map((r) => [r.queue, r]));
/* seasonRank from its row */
export function seasonRankFrom(db: Db, queue: RatedQueue, season: number, row: Row | undefined): SeasonRank | null {
  if (!row) return null;
  return {
    season, rating: Math.round(row.rating), rated: row.rated, wins: row.wins, peak: Math.round(row.peak),
    tier: seasonTierOf(row.rating, row.rated)?.id ?? null, rank: seasonBoardRank(db.sql, queue, season, row.rating, row.rated, !!db.hot),
  };
}

/* a season's board: its placed players a page at a time (`at`, the top 50 by default) */
export function seasonBoard(sql: Sql, queue: RatedQueue, season: number, at: At = TOP50) {
  return sql.all(
    `SELECT u.name, u.display_name AS displayName, u.flair, u.xp, u.prestige, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus, ROUND(r.rating) value, r.rated games, r.rating raw, r.wins wins, COUNT(*) OVER () total_n
     FROM season_ratings r JOIN users u ON u.id = r.user_id WHERE r.queue = ? AND r.season = ? AND r.rated >= ? ORDER BY r.rating DESC, r.user_id ASC ${limitSql(at)}`,
    queue, season, SEASON_PLACEMENT,
  );
}

export const deleteSeasonRatingsOf = (sql: Sql, userId: number) => {
  sql.run('DELETE FROM season_ratings WHERE user_id = ?', userId);
  seasonBoards.delete(sql);
};
