/* All-time boards from running totals (the Leaders page, period "all"; db.ts leaders).

   An all-time board summed every rated game: a GROUP BY over game_players, 265 ms at 500,000 records, 10 to 14 s at
   5,000,000 (scripts/db-bench.ts at SCALE=10), kept 5 minutes in World's memory, so each board's refresh held World's
   one thread that long. board_totals keeps each account's sums over its rated games (the same columns the boards read:
   games, wins, score, captures, tags, returns, hold, prevent, and the last game's end for the tie-break), kept by
   triggers on game_players for every write path (a rated row saved, changed or removed), dropped with the account
   (deleteUser). An all-time board reads it: one
   row per account instead of one per game, the same rows in the same order as the sum over game_players
   (scripts/board-totals-test.ts compares them).

   Building it for the games already saved: per range of account ids (about STEP_ROWS rated games), the high-water mark in
   site_settings, from World's alarm (boardTotalsStep, as the player search's index is built); a small database is
   built at once when it opens. Until the last step the boards keep the sum over game_players. A game saved meanwhile
   for an account at or under the mark is added to its row; one above the mark is summed when its step comes. */
import type { Sql } from './db';

export const BOARD_COLS = ['games', 'wins', 'score', 'captures', 'tags', 'returns', 'hold', 'prevent'] as const;
export type BoardCol = (typeof BOARD_COLS)[number];
/* rated game rows a background step sums (by account id: a step ends at the account holding its STEP_ROWS-th row, so
   a step's work is bounded by games, not accounts: 2,000 accounts a step took up to 940 ms where the heaviest players
   were). Each row is read from the table at random (the sums need columns no index holds), so a step costs about one
   read per row: at 500,000 accounts with games spread over most of them, 20,000 rows took 105 ms at p50 and 408 ms at
   most, 1,000 rows 9.6 ms at p50 and 27 ms at p95, 2,390 steps in all (scripts/load/boards.ts REBUILD=1) */
const STEP_ROWS = 1_000;
/* a database with at most this many rated records is built when it opens */
const AT_ONCE = 100_000;
const AT_KEY = 'board-totals-at';

const settingOf = (sql: Sql, key: string) => sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', key)?.value ?? null;
const putSetting = (sql: Sql, key: string, value: string) =>
  sql.run('INSERT INTO site_settings (key, value, updated) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated', key, value, Date.now());

/* the sums of accounts with ids in (lo, hi] from their rated games */
const fill = (sql: Sql, lo: number, hi = Number.MAX_SAFE_INTEGER) =>
  sql.run(
    `INSERT OR REPLACE INTO board_totals (user_id, games, wins, score, captures, tags, returns, hold, prevent, last_ended)
     SELECT user_id, COUNT(*), SUM(result = 1), SUM(score), SUM(captures), SUM(tags), SUM(returns), SUM(hold), SUM(prevent), MAX(ended)
     FROM game_players WHERE ranked = 1 AND user_id > ? AND user_id <= ? GROUP BY user_id`,
    lo, hi,
  );

/* the high-water mark per database: null when complete, else the last account id summed */
const marks = new WeakMap<Sql, number | null>();
const markOf = (sql: Sql): number | null => {
  if (!marks.has(sql)) {
    const v = settingOf(sql, AT_KEY);
    marks.set(sql, v === null ? null : Number(v) || 0);
  }
  return marks.get(sql)!;
};

export function boardTotalsSchema(sql: Sql) {
  const had = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'board_totals'");
  sql.exec(`CREATE TABLE IF NOT EXISTS board_totals (user_id INTEGER PRIMARY KEY, games INTEGER NOT NULL, wins INTEGER NOT NULL,
    score INTEGER NOT NULL, captures INTEGER NOT NULL, tags INTEGER NOT NULL, returns INTEGER NOT NULL, hold INTEGER NOT NULL,
    prevent INTEGER NOT NULL, last_ended INTEGER NOT NULL)`);
  marks.delete(sql);
  /* (a row counts once its account's range is summed: at or under the high-water mark, or every account once built) */
  const under = (row: 'NEW' | 'OLD') => `${row}.user_id <= COALESCE((SELECT CAST(value AS INTEGER) FROM site_settings WHERE key = '${AT_KEY}'), ${Number.MAX_SAFE_INTEGER})`;
  const add = (row: 'NEW' | 'OLD', sign: 1 | -1) =>
    `INSERT INTO board_totals (user_id, games, wins, score, captures, tags, returns, hold, prevent, last_ended)
       VALUES (${row}.user_id, ${sign}, ${sign} * (${row}.result = 1), ${sign} * ${row}.score, ${sign} * ${row}.captures, ${sign} * ${row}.tags,
         ${sign} * ${row}.returns, ${sign} * ${row}.hold, ${sign} * ${row}.prevent, ${row}.ended)
     ON CONFLICT(user_id) DO UPDATE SET games = games + excluded.games, wins = wins + excluded.wins, score = score + excluded.score,
       captures = captures + excluded.captures, tags = tags + excluded.tags, returns = returns + excluded.returns, hold = hold + excluded.hold,
       prevent = prevent + excluded.prevent${sign > 0 ? ', last_ended = MAX(last_ended, excluded.last_ended)' : ''};`;
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_totals_ins AFTER INSERT ON game_players WHEN NEW.ranked = 1 AND ${under('NEW')} BEGIN ${add('NEW', 1)} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_totals_del AFTER DELETE ON game_players WHEN OLD.ranked = 1 AND ${under('OLD')} BEGIN ${add('OLD', -1)}
    DELETE FROM board_totals WHERE user_id = OLD.user_id AND games <= 0; END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_totals_upd_old AFTER UPDATE OF ranked, result, score, captures, tags, returns, hold, prevent, ended, user_id ON game_players
    WHEN OLD.ranked = 1 AND ${under('OLD')} BEGIN ${add('OLD', -1)} DELETE FROM board_totals WHERE user_id = OLD.user_id AND games <= 0; END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_totals_upd_new AFTER UPDATE OF ranked, result, score, captures, tags, returns, hold, prevent, ended, user_id ON game_players
    WHEN NEW.ranked = 1 AND ${under('NEW')} BEGIN ${add('NEW', 1)} END`);
  /* a page of a board straight from an index (its value, then the tie-break), and each board's size kept in board_counts
     by triggers, instead of sorting every account with a value on each read: at 460,000 accounts with rated games a
     board took 230 to 320 ms from the totals (the sort and COUNT(*) OVER over all of them) and takes 0.1 to 0.3 ms
     (scripts/load/boards.ts on db-bench's SCALE=10 seed). Each index is partial (value over 0), as the boards list.
     (Since the boards' floor, shared/boardMin.ts, db.ts leaders reads the range of board_totals_games at the floor and
     counts with the page; the other value indexes and board_counts are still kept, unread by the boards.) */
  for (const c of BOARD_COLS) sql.exec(`CREATE INDEX IF NOT EXISTS board_totals_${c} ON board_totals(${c} DESC, last_ended, user_id) WHERE ${c} > 0`);
  const hadCounts = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'board_counts'");
  sql.exec(`CREATE TABLE IF NOT EXISTS board_counts (id INTEGER PRIMARY KEY CHECK (id = 1), ${BOARD_COLS.map((c) => `${c} INTEGER NOT NULL DEFAULT 0`).join(', ')})`);
  /* (counted again when either is new: a board_totals made again starts empty) */
  if (!hadCounts || !had) sql.exec(`INSERT OR REPLACE INTO board_counts (id, ${BOARD_COLS.join(', ')}) SELECT 1, ${BOARD_COLS.map((c) => `COALESCE(SUM(${c} > 0), 0)`).join(', ')} FROM board_totals`);
  const moved = (sign: '+' | '-', row: 'NEW' | 'OLD') => BOARD_COLS.map((c) => `${c} = ${c} ${sign} (${row}.${c} > 0)`).join(', ');
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_counts_ins AFTER INSERT ON board_totals BEGIN UPDATE board_counts SET ${moved('+', 'NEW')} WHERE id = 1; END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_counts_del AFTER DELETE ON board_totals BEGIN UPDATE board_counts SET ${moved('-', 'OLD')} WHERE id = 1; END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_counts_upd AFTER UPDATE ON board_totals BEGIN UPDATE board_counts SET ${BOARD_COLS.map((c) => `${c} = ${c} + (NEW.${c} > 0) - (OLD.${c} > 0)`).join(', ')} WHERE id = 1; END`);
  if (had) return;
  /* new: built now if small, else from the alarm in steps */
  const rated = sql.get<{ n: number }>('SELECT COUNT(*) n FROM (SELECT 1 FROM game_players WHERE ranked = 1 LIMIT ?)', AT_ONCE + 1)?.n ?? 0;
  if (rated <= AT_ONCE) fill(sql, -1);
  else putSetting(sql, AT_KEY, '0');
}

/* built for every account: the boards may read it */
export const boardTotalsReady = (sql: Sql) => markOf(sql) === null;
/* still being built (World's alarm keeps stepping) */
export const boardTotalsPending = (sql: Sql) => markOf(sql) !== null;

/* One background step: the accounts holding the next STEP_ROWS rated games, by id; the last one marks it complete.
   true: more to do. */
export function boardTotalsStep(sql: Sql): boolean {
  const lo = markOf(sql);
  if (lo === null) return false;
  const hi = sql.get<{ id: number }>('SELECT user_id id FROM game_players WHERE ranked = 1 AND user_id > ? ORDER BY user_id LIMIT 1 OFFSET ?', lo, STEP_ROWS - 1)?.id ?? null;
  if (hi === null) {
    fill(sql, lo);
    sql.run('DELETE FROM site_settings WHERE key = ?', AT_KEY);
    marks.set(sql, null);
    return false;
  }
  fill(sql, lo, hi);
  putSetting(sql, AT_KEY, String(hi));
  marks.set(sql, hi);
  return true;
}

export const boardTotalsDrop = (sql: Sql, userId: number) => sql.run('DELETE FROM board_totals WHERE user_id = ?', userId);

/* ---------- the week's, today's and the month's boards (db.ts leaders with since > 0) ---------- */
/* A board for the current calendar period (UTC day, the week from Monday, the month: shared/leaderAwards.ts
   periodStart) summed that period's rated games on every refill: 0.26 to 1.18 s at p99 and up to 2.85 s at 10,000
   players on db-bench's SCALE=10 seed (scripts/world-load.ts), holding World's one thread. board_period keeps each
   account's sums per period, kept by triggers on game_players like board_totals (3 rows a rated player a game, no
   index but the key), so a board reads only that period's players, sorted: 56 ms for a week of 71,166 players, 136 ms
   for a month of 213,631 (scripts/load/boards.ts). A period that started before the table existed has games the
   triggers never saw: it keeps the sum over game_players until it rolls over (PERIOD_FROM_KEY), so nothing is built
   in the background and every board is exact. Old periods go a slice at a time (boardPeriodPrune). */
const PERIOD_FROM_KEY = 'board-period-from';
const BOARD_PERIODS = ['day', 'week', 'month'] as const;
type BoardPeriod = (typeof BOARD_PERIODS)[number];
/* (each period's start from a game's end, in SQL, the same as periodStart) */
const startSql = (row: 'NEW' | 'OLD'): Record<BoardPeriod, string> => ({
  day: `(${row}.ended / 86400000) * 86400000`,
  week: `((${row}.ended / 86400000) - (((${row}.ended / 86400000) + 3) % 7)) * 86400000`,
  month: `CAST(strftime('%s', ${row}.ended / 1000, 'unixepoch', 'start of month') AS INTEGER) * 1000`,
});
/* periods kept after they end (a board asks only for the current one; leaderAwards.ts sums game_players itself) */
const KEEP_MS: Record<BoardPeriod, number> = { day: 2 * 864e5, week: 14 * 864e5, month: 62 * 864e5 };
const fromOf = new WeakMap<Sql, number>();

export function boardPeriodSchema(sql: Sql) {
  const had = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'board_period'");
  sql.exec(`CREATE TABLE IF NOT EXISTS board_period (period TEXT NOT NULL, start INTEGER NOT NULL, user_id INTEGER NOT NULL, games INTEGER NOT NULL,
    wins INTEGER NOT NULL, score INTEGER NOT NULL, captures INTEGER NOT NULL, tags INTEGER NOT NULL, returns INTEGER NOT NULL, hold INTEGER NOT NULL,
    prevent INTEGER NOT NULL, last_ended INTEGER NOT NULL, PRIMARY KEY (period, start, user_id)) WITHOUT ROWID`);
  if (!had || settingOf(sql, PERIOD_FROM_KEY) === null) {
    /* (a table made again starts empty: its periods count from now) */
    sql.run('DELETE FROM board_period');
    putSetting(sql, PERIOD_FROM_KEY, String(Date.now()));
  }
  fromOf.delete(sql);
  const add = (row: 'NEW' | 'OLD', sign: 1 | -1) =>
    BOARD_PERIODS.map((p) => `INSERT INTO board_period (period, start, user_id, games, wins, score, captures, tags, returns, hold, prevent, last_ended)
       VALUES ('${p}', ${startSql(row)[p]}, ${row}.user_id, ${sign}, ${sign} * (${row}.result = 1), ${sign} * ${row}.score, ${sign} * ${row}.captures,
         ${sign} * ${row}.tags, ${sign} * ${row}.returns, ${sign} * ${row}.hold, ${sign} * ${row}.prevent, ${row}.ended)
     ON CONFLICT(period, start, user_id) DO UPDATE SET games = games + excluded.games, wins = wins + excluded.wins, score = score + excluded.score,
       captures = captures + excluded.captures, tags = tags + excluded.tags, returns = returns + excluded.returns, hold = hold + excluded.hold,
       prevent = prevent + excluded.prevent${sign > 0 ? ', last_ended = MAX(last_ended, excluded.last_ended)' : ''};`).join('\n');
  /* (a row a period, each by its whole key: no list in the statement, sql-params-test.ts) */
  const gone = (row: 'OLD') => BOARD_PERIODS.map((p) => `DELETE FROM board_period WHERE period = '${p}' AND start = ${startSql(row)[p]} AND user_id = ${row}.user_id AND games <= 0;`).join('\n');
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_period_ins AFTER INSERT ON game_players WHEN NEW.ranked = 1 AND NEW.user_id IS NOT NULL BEGIN ${add('NEW', 1)} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_period_del AFTER DELETE ON game_players WHEN OLD.ranked = 1 AND OLD.user_id IS NOT NULL BEGIN ${add('OLD', -1)} ${gone('OLD')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_period_upd_old AFTER UPDATE OF ranked, result, score, captures, tags, returns, hold, prevent, ended, user_id ON game_players
    WHEN OLD.ranked = 1 AND OLD.user_id IS NOT NULL BEGIN ${add('OLD', -1)} ${gone('OLD')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS board_period_upd_new AFTER UPDATE OF ranked, result, score, captures, tags, returns, hold, prevent, ended, user_id ON game_players
    WHEN NEW.ranked = 1 AND NEW.user_id IS NOT NULL BEGIN ${add('NEW', 1)} END`);
}

/* the period a board since `since` is, read from board_period: one whose current start is `since` and that began
   after the table did (else null: the board sums game_players). (On a Monday the day and the week start together:
   either holds the same games.) */
export function boardPeriodOf(sql: Sql, since: number, now = Date.now(), startOf: (p: BoardPeriod, t: number) => number): BoardPeriod | null {
  let from = fromOf.get(sql);
  if (from === undefined) fromOf.set(sql, (from = Number(settingOf(sql, PERIOD_FROM_KEY) ?? Infinity) || Infinity));
  if (since < from) return null;
  return BOARD_PERIODS.find((p) => startOf(p, now) === since) ?? null;
}

/* one step of taking out periods long over (from World's alarm): true when there may be more */
export function boardPeriodPrune(sql: Sql, now = Date.now(), n = 2000): boolean {
  let more = false;
  for (const p of BOARD_PERIODS) {
    const r = sql.run(`DELETE FROM board_period WHERE (period, start, user_id) IN (SELECT period, start, user_id FROM board_period WHERE period = ? AND start < ? LIMIT ?)`, p, now - KEEP_MS[p], n);
    if (r.changes >= n) more = true;
  }
  return more;
}

export const boardPeriodDrop = (sql: Sql, userId: number) => sql.run('DELETE FROM board_period WHERE user_id = ?', userId);
