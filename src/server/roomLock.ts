
/* the feature a tb-rooms build names in /healthz feats once it takes config/<code>'s lock and reports its own */
export const ROOM_LOCK_FEAT = 'room-lock';
/* a lock holds this long past its last refresh (the last report with people in it) with no room for the code: then it
   has lapsed, a game nobody came back to (today's rule for a game that empties) */
const ROOM_LOCK_MS = 15 * 60_000;
/* how often a held lock's time is written while its room has people (kept in memory between writes) */
const ROOM_LOCK_BEAT_MS = 60_000;
/* a lock as a room reports it: '' (no password) or the hash */
const ROOM_LOCK_RE = /^h1\.[A-Za-z0-9_-]{43}$/;
export const lockValue = (v: unknown): string | null => (v === '' || (typeof v === 'string' && ROOM_LOCK_RE.test(v)) ? v : null);
/* the one line a page hears when its game's lock holds and no server that keeps locks can take it */
export const ROOM_LOCK_MSG = 'This game has a password and its server is updating. Try again in a minute.';

/* does a code's lock hold now: set, and refreshed within ROOM_LOCK_MS or a room for the code is open now (`held`) */
export function lockHolds(row: { lock?: string | null; lock_at?: number | null } | null | undefined, held: boolean, now: number): boolean {
  if (!row?.lock) return false;
  return held || now - Number(row.lock_at ?? 0) <= ROOM_LOCK_MS;
}

/* What World does with one report's lock (reportOne): `from` the reporting process is the one World holds the code
   on ('holder'), or World holds no process for it yet ('unplaced': a first report, World just restarted), or another
   ('other': ignored). `cur` the code's stored lock (null: no such setup). The write to make, or null. A process World
   doesn't hold the code on may only set a lock, never clear one that hasn't lapsed. While the lock is unchanged, its
   time is refreshed at most every ROOM_LOCK_BEAT_MS while the room has people. */
export function lockWrite(cur: { lock: string; at: number } | null, lock: string, from: 'holder' | 'unplaced' | 'other', humans: number, now: number): { lock: string; at: number } | null {
  if (!cur || from === 'other') return null;
  if (lock !== cur.lock) {
    if (from === 'unplaced' && lock === '' && cur.lock && now - cur.at <= ROOM_LOCK_MS) return null;
    return { lock, at: now };
  }
  if (lock && humans > 0 && now - cur.at >= ROOM_LOCK_BEAT_MS) return { lock, at: now };
  return null;
}
