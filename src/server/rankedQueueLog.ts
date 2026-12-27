/* The ranked queue's measurement table (shared/rankedQueueLog.ts): one row a ranked ready check, written by World's
   ranked line when the check ends (rankedLine.ts logEnd) in the same synchronous step as the check row's delete and,
   for a started game, the group row's save (a Durable Object commits one step's writes together). One INSERT a check,
   nothing on a poll. Counts and numbers only: no account id, name or network. Kept RQ_LOG.keepMs and at most
   RQ_LOG.keepRows, pruned by World's 5-minute alarm beside the ranked sweeps (worker.ts runAlarm, sweepRqLog), at most
   RQ_LOG.sweepMax rows each time, oldest first by id (ids grow with time). One index, on `at`: the route's 7-day read
   walks only that week's rows, newest first (without it, a quiet week read the whole table, up to keepRows rows). */
import type { Sql } from './db';
import { RQ_LOG, type RqLogRow } from '../shared/rankedQueueLog';

const RQ_LOG_SQL = 'CREATE TABLE IF NOT EXISTS ranked_queue_log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, region TEXT NOT NULL, game TEXT NOT NULL, side INTEGER NOT NULL, bots INTEGER NOT NULL, line INTEGER, n INTEGER NOT NULL, spread INTEGER, gap INTEGER, waits TEXT NOT NULL, hold INTEGER NOT NULL, rep INTEGER NOT NULL, declined INTEGER NOT NULL, missed INTEGER NOT NULL, how TEXT NOT NULL, next INTEGER NOT NULL, q INTEGER NOT NULL)';

export function rqLogEnsure(sql: Sql) {
  sql.exec(RQ_LOG_SQL);
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_queue_log_at ON ranked_queue_log (at)');
}

export function rqLogWrite(sql: Sql, r: RqLogRow) {
  sql.run('INSERT INTO ranked_queue_log (at, region, game, side, bots, line, n, spread, gap, waits, hold, rep, declined, missed, how, next, q) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    r.at, r.region, r.game, r.side, r.bots, r.line, r.n, r.spread, r.gap, JSON.stringify(r.waits), r.hold, r.rep, r.declined, r.missed, r.how, r.next, r.q);
}

/* rows older than RQ_LOG.keepMs, then rows past the newest RQ_LOG.keepRows: at most RQ_LOG.sweepMax deleted, the
   oldest first (by id: a range read, never the whole table). Back: rows deleted */
export function sweepRqLog(sql: Sql, now: number, max = RQ_LOG.sweepMax): number {
  rqLogEnsure(sql);
  let gone = sql.run('DELETE FROM ranked_queue_log WHERE id IN (SELECT id FROM ranked_queue_log ORDER BY id LIMIT ?) AND at < ?', max, now - RQ_LOG.keepMs).changes;
  const top = sql.get<{ id: number | null }>('SELECT MAX(id) id FROM ranked_queue_log')?.id ?? 0;
  if (gone < max && top > RQ_LOG.keepRows) gone += sql.run('DELETE FROM ranked_queue_log WHERE id IN (SELECT id FROM ranked_queue_log WHERE id <= ? ORDER BY id LIMIT ?)', top - RQ_LOG.keepRows, max - gone).changes;
  return gone;
}

