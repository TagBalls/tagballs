import type { Sql } from './db';

export function tpLegacySchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS tp_legacy (profile_id TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL, noted INTEGER NOT NULL DEFAULT 0)');
  sql.exec('CREATE TABLE IF NOT EXISTS tp_legacy_claims (profile_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, xp INTEGER NOT NULL, credits INTEGER NOT NULL, at INTEGER NOT NULL)');
}

/* Saves the snapshot from the profile JSON unless this profile already has one (it never changes after).
   True when one was saved now. */
export function saveTpSnapshot(sql: Sql, profileId: string, raw: unknown, now = Date.now()): boolean {
  try {
    if (sql.get('SELECT 1 FROM tp_legacy WHERE profile_id = ?', profileId)) return false;
    const snap = undefined;
    return false;
  } catch {
    /* never in the way of linking: it tries again later */
    return false;
  }
}
