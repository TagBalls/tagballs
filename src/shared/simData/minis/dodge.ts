/* The data in minis/dodge.ts that both sides work out a ball's flight with (the numbers, the balls on the wire and the
   pure sums), moved here unchanged (delete-patch-a2). It imports no sim code (no Box2D, no physics step, no room);
   minis/dodge.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { DT, TICK_RATE } from '../../constants';

export const DODGE = {
  /* how many balls, and their size (tiles) */
  count: 5,
  radius: 0.24,
  /* a throw: speed (tiles/s), drag (per second), out of play below this speed */
  speed: 17,
  damping: 0.7,
  stopSpeed: 4,
  /* it leaves just clear of the thrower */
  offset: 0.475 + 0.24 + 0.05,
  /* roll this close (centers) to a free ball and it's yours */
  grab: 0.475 + 0.24,
  /* a flying ball hits a ball this close (centers) */
  hit: 0.475 + 0.24,
  /* the thrower can't be hit by their own throw, and nobody picks a ball up for a moment after it lands */
  settle: Math.round(0.25 * TICK_RATE),
  lives: 3,
  shield: Math.round(1.5 * TICK_RATE),
} as const;

/* a ball: s 0 free (lying at x, y), 1 held by h, 2 flying (thrown by t at tick `at` from x, y along dx, dy; it can go
   `max` tiles before the wall). team: the thrower's team while it flies; free since tick `at` */
export interface DodgeBall { s: 0 | 1 | 2; x: number; y: number; h?: number; t?: number; team?: number; at: number; dx?: number; dy?: number; max?: number }
/* MiniState.data: the balls; lives left by player id (missing: all of them); the tick each player's shield after a
   hit lasts until (missing: none) */
export interface DodgeData { balls: DodgeBall[]; hp?: Record<number, number>; safe?: Record<number, number> }

const f = 1 / (1 + DT * DODGE.damping);
/* how far a throw has gone n ticks in, and how fast it's going then */
function flight(n: number): { d: number; v: number } {
  if (n <= 0) return { d: 0, v: DODGE.speed };
  /* v_k = speed * f^k; d = DT * sum_{k=1..n} v_k (the same per-step drag as the physics) */
  const v = DODGE.speed * Math.pow(f, n);
  const d = DT * DODGE.speed * f * (1 - Math.pow(f, n)) / (1 - f);
  return { d, v };
}
/* the tick count after which a throw stops by itself (too slow) */
const FLIGHT_TICKS = Math.ceil(Math.log(DODGE.stopSpeed / DODGE.speed) / Math.log(f));

/* where a flying ball is on tick `tick`, and whether it has come to rest (the wall, or too slow) by then */
export function dodgeAt(b: DodgeBall, tick: number): { x: number; y: number; done: boolean } {
  if (b.s !== 2) return { x: b.x, y: b.y, done: b.s === 0 };
  const n = Math.max(0, tick - b.at);
  const { d } = flight(Math.min(n, FLIGHT_TICKS));
  const lim = b.max ?? Infinity;
  const go = Math.min(d, lim);
  return { x: b.x + (b.dx ?? 0) * go, y: b.y + (b.dy ?? 0) * go, done: n >= FLIGHT_TICKS || d >= lim };
}
