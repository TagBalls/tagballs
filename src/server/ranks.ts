/* Ratings per ranked queue (CTF, Neutral flag, Duels, OFM: shared/ranks.ts), their tiers and board places, for the player
   card, the profile, the Rating boards and the end screen.

   queue_ratings holds one row per player and queue they've played rated: Elo, and how many rated games it rests on.
   It took over users.rating and users.rated (the one rating from before queues), which moved to CTF once when the
   table was made; CTF is still copied onto the users row for what reads it there (cup seeding). game_players.queue
   says which queue each saved game counted for (older rated games: CTF), for the rolling record and win streaks, and
   rating_history.queue does the same for the profile sparkline. */
import type { Db, Sql } from './db';
import { rankedSeasonSchema, seasonRankFrom, seasonRowsOf, deleteSeasonRatingsOf, rankedSeasonNow } from './rankedSeasons';
import { PLACEMENT_GAMES, RATED_QUEUES, START_RATING, tierOf, type QueueRank, type RankInfo, type RatedQueue } from '../shared/ranks';
import { TOP50, limitSql, type At } from './boardPages';
import { deleteRankedOf, rankedPendingSchema, rankedSchema } from './rankedStore';
import { IN_JSON, jsonList } from './sqlChunks';

export function ratingsSchema(sql: Sql) {
  const had = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'queue_ratings'");
  sql.exec('CREATE TABLE IF NOT EXISTS queue_ratings (user_id INTEGER NOT NULL, queue TEXT NOT NULL, rating REAL NOT NULL DEFAULT 1000, rated INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, queue))');
  sql.exec('CREATE INDEX IF NOT EXISTS queue_ratings_board ON queue_ratings(queue, rated, rating)');
  /* the one rating everyone had becomes their CTF rating, once */
  if (!had) sql.run("INSERT OR IGNORE INTO queue_ratings (user_id, queue, rating, rated) SELECT id, 'ctf', rating, rated FROM users WHERE rated > 0 OR rating <> 1000");
  /* which queue a saved game counted for; the rated games from before are CTF's */
  try {
    sql.exec('ALTER TABLE game_players ADD COLUMN queue TEXT');
    sql.run("UPDATE game_players SET queue = 'ctf' WHERE ranked = 1");
  } catch {
    /* already there */
  }
  sql.exec('CREATE INDEX IF NOT EXISTS gp_user_queue ON game_players(user_id, queue, ranked, ended)');
  try {
    sql.exec("ALTER TABLE rating_history ADD COLUMN queue TEXT NOT NULL DEFAULT 'ctf'");
  } catch {
    /* already there */
  }
  /* ranked seasons beside these ratings (rankedSeasons.ts) */
  rankedSeasonSchema(sql);
  /* the ranked queue's Glicko-2 ratings and matches */
  rankedSchema(sql);
  rankedPendingSchema(sql);
}

export interface QueueRating { rating: number; rated: number }

/* a player's rating in a queue; START_RATING and no games before their first rated one */
export const queueRating = (sql: Sql, userId: number, queue: RatedQueue): QueueRating =>
  sql.get<QueueRating>('SELECT rating, rated FROM queue_ratings WHERE user_id = ? AND queue = ?', userId, queue) ?? { rating: START_RATING, rated: 0 };
/* queueRating's rating for many accounts in one statement (no row: START_RATING); matchmaking's room likeness */
export function queueRatingsOf(sql: Sql, userIds: readonly number[], queue: RatedQueue): Map<number, number> {
  const out = new Map<number, number>(userIds.map((id) => [id, START_RATING]));
  if (userIds.length) for (const r of sql.all<{ user_id: number; rating: number }>(`SELECT user_id, rating FROM queue_ratings WHERE queue = ? AND user_id IN ${IN_JSON}`, queue, jsonList(userIds))) out.set(r.user_id, r.rating);
  return out;
}

/* Board places from memory: each queue's placed ratings (rated >= PLACEMENT_GAMES), sorted, so a place is a binary
   search instead of counting every placed player's row (54,000 counts an hour on db-bench --mix, each reading the
   whole placed board). Only with World's memory cache on (db.hot: World and the Node server; tests read SQL), built
   on first use per queue, moved by setQueueRating and dropped by deleteRatingsOf, the only writers of queue_ratings.
   A safety rebuild every BOARD_KEEP_MS catches anything else. */
const BOARD_KEEP_MS = 10 * 60_000;
interface Board { at: number; r: number[] }
const boards = new WeakMap<Sql, Map<RatedQueue, Board>>();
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
function boardOf(sql: Sql, queue: RatedQueue, now = Date.now()): Board {
  let m = boards.get(sql);
  if (!m) boards.set(sql, (m = new Map()));
  let b = m.get(queue);
  if (!b || now - b.at > BOARD_KEEP_MS) {
    const r = sql.all<{ rating: number }>('SELECT rating FROM queue_ratings WHERE queue = ? AND rated >= ? ORDER BY rating', queue, PLACEMENT_GAMES).map((x) => x.rating);
    m.set(queue, (b = { at: now, r }));
  }
  return b;
}
/* a placed rating left the board (was) and/or joined it (now) */
function moveOnBoard(sql: Sql, queue: RatedQueue, was: QueueRating | undefined, now: QueueRating) {
  const b = boards.get(sql)?.get(queue);
  if (!b) return;
  if (was && was.rated >= PLACEMENT_GAMES) {
    const i = above(b.r, was.rating) - 1;
    if (i >= 0 && b.r[i] === was.rating) b.r.splice(i, 1);
    else return void boards.get(sql)!.delete(queue);
  }
  if (now.rated >= PLACEMENT_GAMES) b.r.splice(above(b.r, now.rating), 0, now.rating);
}

/* after a rated game: the new rating, one more rated game. withUser false: the caller copies CTF's onto the users row
   in its own write (records.ts, with the game's XP: one row written instead of two) */
/* `before`: the row as the caller just read it (records.ts), so it isn't read again for the board */
export function setQueueRating(sql: Sql, userId: number, queue: RatedQueue, rating: number, withUser = true, before?: QueueRating | null) {
  /* (the old row, for the board in memory: only while one is kept) */
  const was = boards.get(sql)?.has(queue) ? (before !== undefined ? before ?? undefined : sql.get<QueueRating>('SELECT rating, rated FROM queue_ratings WHERE user_id = ? AND queue = ?', userId, queue)) : undefined;
  sql.run(
    'INSERT INTO queue_ratings (user_id, queue, rating, rated) VALUES (?, ?, ?, 1) ON CONFLICT(user_id, queue) DO UPDATE SET rating = excluded.rating, rated = rated + 1',
    userId, queue, rating,
  );
  if (withUser && queue === 'ctf') sql.run('UPDATE users SET rating = ?, rated = rated + 1 WHERE id = ?', rating, userId);
  if (boards.get(sql)?.has(queue)) moveOnBoard(sql, queue, was, { rating, rated: (was?.rated ?? 0) + 1 });
}

export const deleteRatingsOf = (sql: Sql, userId: number) => {
  sql.run('DELETE FROM queue_ratings WHERE user_id = ?', userId);
  boards.delete(sql);
  deleteSeasonRatingsOf(sql, userId);
  deleteRankedOf(sql, userId);
};

/* place on the queue's Rating board (placed players, highest rating first); null before placement */
export function boardRank(db: Db, queue: RatedQueue, rating: number, rated: number): number | null {
  if (rated < PLACEMENT_GAMES) return null;
  if (db.hot) {
    const r = boardOf(db.sql, queue).r;
    return r.length - above(r, rating) + 1;
  }
  const n = db.sql.get<{ n: number }>('SELECT COUNT(*) n FROM queue_ratings WHERE queue = ? AND rated >= ? AND rating > ?', queue, PLACEMENT_GAMES, rating)?.n ?? 0;
  return n + 1;
}

export function rankInfo(db: Db, userId: number, queue: RatedQueue = 'ctf'): RankInfo {
  return rankOf(db, queue, queueRating(db.sql, userId, queue));
}
const rankOf = (db: Db, queue: RatedQueue, { rating, rated }: QueueRating): RankInfo =>
  ({ rating: Math.round(rating), rated, tier: tierOf(rating, rated)?.id ?? null, rank: boardRank(db, queue, rating, rated), queue });

/* the profile: every queue, with its rolling record. Every queue's rating and this season's row in one read each (a
   read per queue each before: 10 of /api/me's and a profile's statements) */
export const queueRanks = (db: Db, userId: number): QueueRank[] => {
  const season = rankedSeasonNow(db);
  const ratings = new Map(db.sql.all<QueueRating & { queue: string }>('SELECT queue, rating, rated FROM queue_ratings WHERE user_id = ?', userId).map((r) => [r.queue, r]));
  const seasons = seasonRowsOf(db, userId, season);
  return RATED_QUEUES.map((queue) => ({ ...rankOf(db, queue, ratings.get(queue) ?? { rating: START_RATING, rated: 0 }), queue, rolling: db.rolling(userId, queue), seasonNow: season, season: seasonRankFrom(db, queue, season, seasons.get(queue)) ?? undefined }));
};

/* the queue's Rating board: its placed players a page at a time (`at`, the top 50 by default), with their rated wins in it */
export function ratingBoard(sql: Sql, queue: RatedQueue, at: At = TOP50) {
  return sql.all(
    `SELECT u.name, u.display_name AS displayName, u.flair, CASE WHEN u.age_band = 'u13' THEN NULL ELSE u.flag END flag, u.xp, u.prestige, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus, ROUND(r.rating) value, r.rated games, r.rating raw,
       (SELECT COUNT(*) FROM game_players gp WHERE gp.user_id = r.user_id AND gp.queue = r.queue AND gp.ranked = 1 AND gp.result = 1) wins, COUNT(*) OVER () total_n
     FROM queue_ratings r JOIN users u ON u.id = r.user_id WHERE r.queue = ? AND r.rated >= ? ORDER BY r.rating DESC, r.user_id ASC ${limitSql(at)}`,
    queue, PLACEMENT_GAMES,
  );
}
