/* A room's write saved once (rooms on a server or a Rust process, through the Worker's /api/__host/<path>; rooms on
   Cloudflare straight to World): a room that names its write with HOST_ONCE_HEADER may send it again after a timeout or
   a lost answer, and World saves it once. The first answer World gave (a 2xx without `refused`) is kept ONCE_KEEP_MS
   under its path and name; a repeat gets that answer back without running the write again, after a World restart too.
   A refused write (nothing saved) is not kept, so its retry is checked again. Two copies at once (a retry while the
   first is still being saved) share the first's answer. A write without the header runs as it always did.

   Rules for the room:
   - the value names this one write, not the game: a game's record and each player's golden find are different writes.
     Letters, digits and . _ : - only, 8 to 100 long (e.g. "<room id>.<game number>.<end tick>" for a record).
   - every retry of that write sends the same value and the same body.
   - retry only within ONCE_KEEP_MS of the first try (World keeps the name 48 hours).
   The table holds no account ids (its body is World's answer, keyed by path and name): not in ids.ts. */
import type { Sql } from './db';

export const HOST_ONCE_HEADER = 'x-tb-once';
const ONCE_KEEP_MS = 48 * 3_600_000;
/* the host paths it applies to: writes a retry would otherwise save twice (a game's record, finds, claps, uses, staff
   actions, reports, skips, runs, clears) */
export const ONCE_PATHS: ReadonlySet<string> = new Set(['record', 'golden', 'thumb', 'clap', 'fun-use', 'taunt-pay', 'taunt-refund', 'wait-seat', 'staff-action', 'mod-call', 'test-skip', 'run', 'endless', 'clear', 'scrim-noshow', 'challenge']);
const NAME = /^[A-Za-z0-9._:-]{8,100}$/;
/* an answer bigger than this isn't kept (a record's answer is a few KB) */
const BODY_MAX = 256 * 1024;
/* old names taken out per save, so the table never needs a sweep of its own */
const PRUNE = 50;

export const onceName = (v: string | null): string | null => (v && NAME.test(v) ? v : null);

export function hostOnceSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS host_once (key TEXT PRIMARY KEY, at INTEGER NOT NULL, status INTEGER NOT NULL, body TEXT NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS host_once_at ON host_once(at)');
}

export function onceGet(sql: Sql, key: string, now = Date.now()): { status: number; body: string } | null {
  const r = sql.get<{ at: number; status: number; body: string }>('SELECT at, status, body FROM host_once WHERE key = ?', key);
  return r && now - r.at < ONCE_KEEP_MS ? { status: r.status, body: r.body } : null;
}

export function oncePut(sql: Sql, key: string, status: number, body: string, now = Date.now()) {
  sql.run('DELETE FROM host_once WHERE key IN (SELECT key FROM host_once WHERE at < ? ORDER BY at LIMIT ?)', now - ONCE_KEEP_MS, PRUNE);
  if (body.length > BODY_MAX) return;
  sql.run('INSERT OR REPLACE INTO host_once (key, at, status, body) VALUES (?, ?, ?, ?)', key, now, status, body);
}

/* kept: a 2xx that isn't a refusal (a refused write saved nothing, so its retry must be checked again) */
export function onceKeeps(status: number, body: string): boolean {
  if (status < 200 || status >= 300) return false;
  try {
    const o = JSON.parse(body) as Record<string, unknown> | null;
    return !(o && typeof o === 'object' && 'refused' in o);
  } catch {
    return true;
  }
}
