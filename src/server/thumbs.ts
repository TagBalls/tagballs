import type { Sql } from './db';

const THUMB_RULES = {
  /* the game, and the giver's own play, must be at least this long */
  minGameSec: 60,
  minPlaySec: 30,
  /* the same giver to the same account, at most this many in 24 hours */
  pairPerDay: 3,
  /* the end screen's window: after the next game starts, the last one is closed */
};

export function thumbsSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS thumbs (ref TEXT NOT NULL, giver INTEGER NOT NULL, target INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (ref, giver))');
  sql.exec('CREATE INDEX IF NOT EXISTS thumbs_target ON thumbs(target)');
  sql.exec('CREATE INDEX IF NOT EXISTS thumbs_pair ON thumbs(giver, target, at)');
}

export const thumbsOf = (sql: Sql, userId: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM thumbs WHERE target = ?', userId)?.n ?? 0;

/* A deleted account's received thumbs go; the ones it gave stay counted for the people who got them. */
export const deleteThumbsOf = (sql: Sql, userId: number) => sql.run('DELETE FROM thumbs WHERE target = ?', userId);

export interface ThumbGive { ref: string; from: number; to: number }

/* Saves one. An error for the giver, or null (also null for a repeat of the same game, which changes nothing). */
export function giveThumb(sql: Sql, t: ThumbGive, now = Date.now()): string | null {
  if (!Number.isInteger(t.from) || !Number.isInteger(t.to) || typeof t.ref !== 'string' || !t.ref) return 'Couldn’t give that.';
  if (t.from === t.to) return 'Not to yourself.';
  if (!sql.get('SELECT 1 FROM users WHERE id = ?', t.to) || !sql.get('SELECT 1 FROM users WHERE id = ?', t.from)) return 'Couldn’t give that.';
  const ref = t.ref.slice(0, 120);
  const had = sql.get<{ target: number }>('SELECT target FROM thumbs WHERE ref = ? AND giver = ?', ref, t.from);
  if (had) return had.target === t.to ? null : 'One 👍 a game.';
  const pair = sql.get<{ n: number }>('SELECT COUNT(*) n FROM thumbs WHERE giver = ? AND target = ? AND at > ?', t.from, t.to, now - 864e5)?.n ?? 0;
  if (pair >= THUMB_RULES.pairPerDay) return `That’s ${THUMB_RULES.pairPerDay} for them today.`;
  sql.run('INSERT INTO thumbs (ref, giver, target, at) VALUES (?, ?, ?, ?)', ref, t.from, t.to, now);
  return null;
}

/* ---------- the room's side ---------- */

