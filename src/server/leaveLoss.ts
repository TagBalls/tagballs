/* Leaving counts as a loss (shared/leaveLoss.ts has the rules, shared/leaveLossLive.ts the switch).

 The room lists who left its game and wasn't back (RecordPayload.leaveLoss); here, when the game is saved, each one
 either spends one of today's free leaves or gets a loss (records.ts saves the row). Every leave is kept in `leaves`
 (free or not), so the free ones are counted from records, never from what a browser says.
   GET /api/leaves   { left, max }: free leaves left today for the signed-in account (the leave question)
 "Today" is the last 24 hours, counted from each leave's time. `day` is still written. */
import type { Db, Sql, UserRow } from './db';
import type { RecordPayload } from './records';
import { noteStreak } from './streaks';
import { FREE_LEAVES, LEAVE_MIN_SECS, leaveDay } from '../shared/leaveLoss';
import { LEAVE_LOSS_ON } from '../shared/leaveLossLive';
import { TICK_RATE } from '../shared/constants';
import { PAGING_LIVE } from '../shared/pagingLive';

const made = new WeakSet<Sql>();
export function leaveLossSchema(sql: Sql) {
  if (made.has(sql)) return;
  made.add(sql);
  sql.exec('CREATE TABLE IF NOT EXISTS leaves (user_id INTEGER NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL, free INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS leaves_user_day ON leaves(user_id, day)');
  sql.exec('CREATE INDEX IF NOT EXISTS leaves_user_at ON leaves(user_id, at)');
}

/* the account's saved time zone (Settings: the site saves it, reminders use it), or null */
function tzOf(u: Pick<UserRow, 'settings'> | undefined): unknown {
  try {
    return (JSON.parse(u?.settings || '{}') as { tz?: unknown }).tz ?? null;
  } catch {
    return null;
  }
}

const LEAVE_WINDOW_MS = 24 * 3600_000;

/* free leaves left at `now`: FREE_LEAVES less the free ones in the last 24 hours */
function freeLeavesLeft(db: Db, userId: number, now = Date.now()): number {
  leaveLossSchema(db.sql);
  const used = db.sql.get<{ n: number }>('SELECT COUNT(*) n FROM leaves WHERE user_id = ? AND at > ? AND at <= ? AND free = 1', userId, now - LEAVE_WINDOW_MS, now)?.n ?? 0;
  return Math.max(0, FREE_LEAVES - used);
}

/* One leave, saved: true when it was free (one of today's), false when it counts as a loss */
function spendLeave(db: Db, userId: number, now = Date.now()): boolean {
  const free = freeLeavesLeft(db, userId, now) > 0;
  db.sql.run('INSERT INTO leaves (user_id, at, day, free) VALUES (?, ?, ?, ?)', userId, now, leaveDay(now, tzOf(db.userById(userId))), free ? 1 : 0);
  return free;
}

export function deleteLeavesOf(sql: Sql, userId: number) {
  leaveLossSchema(sql);
  sql.run('DELETE FROM leaves WHERE user_id = ?', userId);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function leavesRoute(db: Db, user: UserRow | null, req: Request, path: string): Response | null {
  if (path !== '/api/leaves' || req.method !== 'GET') return null;
  return json(200, { left: user ? freeLeavesLeft(db, user.id) : FREE_LEAVES, max: FREE_LEAVES });
}

/* ---------- at the game's save (records.ts recordGame) ---------- */

type LeaveLoss = NonNullable<RecordPayload['leaveLoss']>[number];

/* The room's leavers, settled: each account once, not one saved with this game anyway (back, a ranked leaver, a duel's
   forfeit), and still there. Free ones are spent here; what's left are the losses to save. */
export function settleLeaves(db: Db, g: Pick<RecordPayload, 'leaveLoss' | 'isPrivate' | 'custom'>, saved: Set<number>, now: number): LeaveLoss[] {
  if (!LEAVE_LOSS_ON || g.isPrivate || g.custom || !Array.isArray(g.leaveLoss)) return [];
  const out: LeaveLoss[] = [];
  const seen = new Set<number>();
  for (const l of g.leaveLoss) {
    if (!l || !Number.isInteger(l.userId) || seen.has(l.userId) || saved.has(l.userId)) continue;
    seen.add(l.userId);
    if (!db.userById(l.userId) || (l.stats?.playTicks ?? 0) < LEAVE_MIN_SECS * TICK_RATE) continue;
    if (!spendLeave(db, l.userId, now)) out.push(l);
  }
  return out;
}

/* the losses, saved with the game: result -1, their stats up to the leave, not ranked, no XP; their win streak ends */
export function saveLeaveLosses(db: Db, gameId: number, losses: LeaveLoss[], queue: string | null, now: number, quit?: number[]) {
  for (const l of losses) {
    const s = l.stats;
    db.insertGP(gameId, l.userId, now, l.team, -1, s.score, s.tags, s.pops, s.grabs, s.drops, s.holdTicks, s.captures, s.returns, s.preventTicks, s.powerups, s.bombs, s.playTicks, 0, 0, 0, queue);
    if (PAGING_LIVE && !quit?.includes(l.userId)) noteStreak(db.sql, l.userId, 'left', now);
  }
}
