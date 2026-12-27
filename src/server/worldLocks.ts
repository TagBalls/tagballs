/* World's room locks: a custom game's lock as its room reports it,
   kept in room_configs, and the gate a locked room's join goes through. Plain functions over the World state they
   name (LockHost); World keeps that state. */
import { ROOM_STALE_MS } from './reportPace';
import { lockHolds, lockValue, lockWrite, ROOM_LOCK_FEAT, ROOM_LOCK_MSG } from './roomLock';
import { isRoomCode } from './rustCustom';
import { rustProcBase, rustProcOpsId } from './rustRooms';
import type { World } from './worker';

type LockHost = Pick<World, 'boxUrl' | 'dir' | 'lockKept' | 'rustHealthFor' | 'rustNote' | 'rustProcFor' | 'rustProcHosts' | 'sql'>;
function lockRow(world: LockHost, code: string): { lock: string | null; lock_at: number | null } | null {
  return world.sql.get<{ lock: string | null; lock_at: number | null }>('SELECT lock, lock_at FROM room_configs WHERE code = ?', code) ?? null;
}
/* a room for the code is open now: its process reported it within ROOM_STALE_MS */
export function roomOpen(world: LockHost, code: string): boolean {
  const e = world.dir.get(code);
  return !!e?.heard && Date.now() - e.at <= ROOM_STALE_MS;
}
export function lockOn(world: LockHost, code: string, row = lockRow(world, code)): boolean {
  return lockHolds(row, roomOpen(world, code), Date.now());
}
/* one report's lock (reportOne, W2): from the process World holds the code on, or a set when it holds none yet */
export function takeLock(world: LockHost, code: string, raw: unknown, host: unknown, port: unknown, humans: number) {
  const lock = lockValue(raw);
  if (lock === null) return;
  const held = world.dir.get(code);
  const from = !held || held.host === 'new' ? 'unplaced' : held.host === host && held.port === port ? 'holder' : 'other';
  if (from === 'other') return;
  let cur = world.lockKept.get(code);
  if (cur === undefined) {
    const row = lockRow(world, code);
    cur = row ? { lock: row.lock ?? '', at: Number(row.lock_at ?? 0) } : null;
    if (world.lockKept.size >= 4000) world.lockKept.delete(world.lockKept.keys().next().value!);
    world.lockKept.set(code, cur);
  }
  const w = lockWrite(cur, lock, from, humans, Date.now());
  if (!w) return;
  world.sql.run('UPDATE room_configs SET lock = ?, lock_at = ? WHERE code = ?', w.lock, w.at, code);
  world.lockKept.set(code, w);
}
/* why a join by this code may not go where World answered while its lock holds (W4), or null: only to a Rust process
   whose /healthz feats name room-lock (it opens the room locked from config/<code>); feats not known count as not */
async function lockGateWhy(world: LockHost, code: string, o: Record<string, unknown>): Promise<string | null> {
  const e = world.dir.get(code);
  if (typeof o.host !== 'string' || !e?.rust) return 'it is not on a server that keeps locks';
  const p = world.rustProcFor(e);
  if (!p || world.boxUrl(e) !== o.host) return 'its process is not known';
  const h = await world.rustHealthFor(p, p.region).catch(() => undefined);
  const feats = (h?.ok ? h : world.rustProcHosts.lastGood(rustProcBase(p)))?.feats;
  return feats?.includes(ROOM_LOCK_FEAT) ? null : `${rustProcOpsId(p)} does not name ${ROOM_LOCK_FEAT}`;
}
/* a match answer for a code whose lock holds: refused unless its process keeps locks (W4); inert without a lock */
export async function lockGate(world: LockHost, o: Record<string, unknown>): Promise<Record<string, unknown>> {
  const room = typeof o.room === 'string' ? o.room : null;
  if (!room || o.refused || o.full || !isRoomCode(room) || !lockOn(world, room)) return o;
  const why = await lockGateWhy(world, room, o);
  if (!why) return o;
  world.rustNote(`lock:${room}`, `${room} has a password and a join was refused: ${why}`);
  return { refused: ROOM_LOCK_MSG };
}
