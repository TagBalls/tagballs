/* The data in minis/volley.ts (the numbers and a ball as the hit reads it), moved here unchanged (delete-patch-a2). It
   imports no sim code (no Box2D, no physics step, no room); minis/volley.ts re-exports all of it, so its imports keep
   working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { TICK_RATE } from '../../constants';

export const VOLLEY = {
  /* tiles */
  r: 0.42,
  density: 0.6,
  restitution: 0.72,
  /* a share of the map's gravity: it falls like the players (server-rs volley.rs GRAVITY; 0.3 before volleyball-fast) */
  gravity: 1.0,
  damping: 0.05,
  /* a hit: this fast away from the hitter, plus some of the hitter's own speed, plus netPush toward the other court
     (sideways at most maxX), and always this much up and enough to rise clear tiles over the net's top (volley.rs
     hit_of) */
  hitSpeed: 6,
  carry: 0.6,
  netPush: 2,
  maxX: 9,
  minUp: 7,
  clear: 1,
  /* a player can't hit it again this soon (ticks) */
  rest: Math.round(0.2 * TICK_RATE),
  /* first to this many points */
  target: 5,
} as const;
export const VOLLEY_KINDS: Readonly<Record<string, { gravity: number; court: '' | 'sand' | 'water' }>> = {
  volley: { gravity: VOLLEY.gravity, court: '' },
  sandvolley: { gravity: 0.85, court: 'sand' },
  watervolley: { gravity: 0.9, court: 'water' },
};
