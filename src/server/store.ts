import type { Db, UserRow } from './db';
import type { Sql } from './db';

/* The store of the running game (its items, prices and payments) is not part of this copy. What the rest of the website
   asks about an account's things is answered here: a simple coin count, the looks it was given, and membership. */
export function storeSchema(sql: Sql) {
  for (const col of ['credits INTEGER NOT NULL DEFAULT 0', 'gems INTEGER NOT NULL DEFAULT 0', 'plus_until INTEGER NOT NULL DEFAULT 0', 'plus_since INTEGER NOT NULL DEFAULT 0', 'plus_status TEXT', 'stripe_customer TEXT']) {
    try {
      sql.exec(`ALTER TABLE users ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE TABLE IF NOT EXISTS owned_items (user_id INTEGER NOT NULL, item_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, item_id))');
  /* every change to a balance; one row for each (reason, ref) */
  sql.exec('CREATE TABLE IF NOT EXISTS credit_ledger (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL, ref TEXT, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS credit_ledger_user ON credit_ledger(user_id, at)');
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_ref ON credit_ledger(reason, ref) WHERE ref IS NOT NULL');
  /* one point for each rated game that changed the rating, for the profile's line */
  sql.exec('CREATE TABLE IF NOT EXISTS rating_history (user_id INTEGER NOT NULL, at INTEGER NOT NULL, rating REAL NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS rating_history_user ON rating_history(user_id, at)');
}

export const isPlus = (u: Pick<UserRow, 'plus_until'> | null | undefined, now = Date.now()) => !!u && (u.plus_until ?? 0) > now;

export const ownedIds = (db: Db, userId: number): string[] => db.sql.all<{ item_id: string }>('SELECT item_id FROM owned_items WHERE user_id = ?', userId).map((r) => r.item_id);

/* Adds delta (never below 0) and writes it down. Returns what was applied, or null when this (reason, ref) was already. */
export function changeCredits(db: Db, userId: number, delta: number, reason: string, ref: string | null, now = Date.now()): number | null {
  if (ref && db.sql.get('SELECT 1 FROM credit_ledger WHERE reason = ? AND ref = ?', reason, ref)) return null;
  const has = db.sql.get<{ credits: number }>('SELECT credits FROM users WHERE id = ?', userId);
  if (!has) return null;
  const actual = delta < 0 ? -Math.min(has.credits, -delta) : delta;
  if (actual) db.sql.run('UPDATE users SET credits = credits + ? WHERE id = ?', actual, userId);
  db.sql.run('INSERT INTO credit_ledger (user_id, delta, reason, ref, at) VALUES (?, ?, ?, ?, ?)', userId, actual, reason, ref, now);
  return actual;
}
export function wallet(db: Db, u: Pick<UserRow, 'id'>) {
  return { credits: db.sql.get<{ credits: number }>('SELECT credits FROM users WHERE id = ?', u.id)?.credits ?? 0, gems: 0 };
}
