
export type Pt = { x: number; y: number };
export type SpawnPan = { from: Pt; start: number; dur: number };

/* how long the pan takes when there's time for it */
export const SPAWN_PAN_MS = 350;
/* the camera settles this long before the ball shows */
const SPAWN_PAN_LEAD_MS = 80;
/* never shorter than this (a pan shorter is a cut in all but name) */
const SPAWN_PAN_MIN_MS = 150;

/* cubic ease-in-out: slow start, fast middle, soft landing (frame-rate independent: a function of time alone) */
export const easeInOut = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
};

/* how long the camera holds still after the pop (ms from the drawn pop or the spawnAt, whichever is later) before the pan
   starts so that it lands SPAWN_PAN_LEAD_MS before the ball shows; 0 when the wait is no longer than the pan (and for a
   still camera: no hold, it cuts at the spawnAt as before). If the ball is back before the hold ends the page starts the
   pan at once: the camera then lags the live ball by at most one pan (SPAWN_PAN_MS). */
export const spawnHoldMs = (waitMs: number, dur: number) => Math.max(0, waitMs - SPAWN_PAN_LEAD_MS - dur);

/* the pan's length for a ball back in waitMs: SPAWN_PAN_MS, less if it would land after the ball shows; 0 (a cut) when
   still (reduced motion, or the setting off) */
export function spawnPanMs(waitMs: number, still: boolean): number {
  if (still) return 0;
  return Math.max(SPAWN_PAN_MIN_MS, Math.min(SPAWN_PAN_MS, waitMs - SPAWN_PAN_LEAD_MS));
}

/* where the camera is at `now` on a pan toward `to` (the spawn spot, or the ball once it's back) */
export function spawnPanAt(p: SpawnPan, to: Pt, now: number): Pt {
  const e = p.dur <= 0 ? 1 : easeInOut((now - p.start) / p.dur);
  return { x: p.from.x + (to.x - p.from.x) * e, y: p.from.y + (to.y - p.from.y) * e };
}

/* the pan is over */
export const spawnPanDone = (p: SpawnPan, now: number) => now - p.start >= p.dur;

/* the system asks for less motion */
export const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/* When the ball shows again, in ms from `nowMs`, for a spawnAt that gave no tick. The room sends it either at the pop
   (the spot is picked then: the ball is a whole respawn delay out) or warnMs before the ball returns; told apart by how
   long ago the pop was: a spawnAt well before the delay's last warnMs is the first kind. */
export function spawnWaitMs(nowMs: number, popMs: number, delayMs: number, warnMs: number): number {
  const since = nowMs - popMs;
  if (popMs > 0 && since >= 0 && since < delayMs - warnMs - 150) return Math.max(0, delayMs - since);
  return warnMs;
}
