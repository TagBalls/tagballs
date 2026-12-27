import type { Sql } from './db';

const LOG_KEEP_MS = 180 * 86_400_000;
export const LOG_PER = 50;
const PRUNE_STEP = 20;
const DETAIL_MAX = 300;

type OfficerLogAction = 'post delete' | 'reply delete' | 'post pin' | 'post unpin' | 'post news' | 'chat remove' | 'chat mute' | 'chat unmute';

/* additive, safe to run again */
export function communityLogSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS community_log (id INTEGER PRIMARY KEY AUTOINCREMENT, community_id INTEGER NOT NULL, by_id INTEGER, target_id INTEGER, action TEXT NOT NULL, ref INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT \'\', at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_log_c ON community_log(community_id, id)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_log_by ON community_log(by_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_log_target ON community_log(target_id)');
}

export function officerLog(sql: Sql, cid: number, byId: number, action: OfficerLogAction, o: { target?: number | null; ref?: number; detail?: string }, now: number) {
  try {
    sql.run('INSERT INTO community_log (community_id, by_id, target_id, action, ref, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)', cid, byId, o.target ?? null, action, o.ref ?? 0, String(o.detail ?? '').slice(0, DETAIL_MAX), now);
    sql.run('DELETE FROM community_log WHERE id IN (SELECT id FROM community_log WHERE community_id = ? AND at < ? ORDER BY id LIMIT ?)', cid, now - LOG_KEEP_MS, PRUNE_STEP);
  } catch (e) {
    /* (a log that can't be written never stops the action itself) */
    console.error('community_log', String(e).slice(0, 200));
  }
}

/* account deleted */
export function deleteLogOf(sql: Sql, userId: number) {
  /* (an announcement's text is the officer's own words: rows from before 'post news' carried a target) */
  sql.run("UPDATE community_log SET detail = '' WHERE by_id = ? AND action = 'post news'", userId);
  sql.run('UPDATE community_log SET by_id = NULL WHERE by_id = ?', userId);
  sql.run("UPDATE community_log SET target_id = NULL, detail = '' WHERE target_id = ?", userId);
}

interface OfficerLogRow { id: number; by_id: number | null; target_id: number | null; action: string; ref: number; detail: string; at: number }
/* a page, newest first, before an id */
export const logPage = (sql: Sql, cid: number, before: number) =>
  sql.all<OfficerLogRow>('SELECT id, by_id, target_id, action, ref, detail, at FROM community_log WHERE community_id = ? AND id < ? ORDER BY id DESC LIMIT ?', cid, before, LOG_PER + 1);
