/* Light trails without camping (shared/trails.ts, server/modes/trails.ts, client/game/modes/trails.ts). Three rules, all
 behind TRAILS_FIX_LIVE (the room puts `fix` in TrailsState, and prediction follows the state, so a browser and its room
 always agree):
 1. Always moving: from go, a ball never goes slower than TFIX.minShare of the game's top speed. Below it, its speed is
    put back up in the way it's going (from a standstill: the way its keys point, else toward the middle of the floor).
    Keys steer and speed up; pressing back or Brakes only slows you to the minimum.
 2. Closing walls: TFIX.closeAt into a round, walls of light close in from the floor's edges to its middle over
    TFIX.closeFor. Touch one and you pop, so every round ends by then.
 3. Safety net: a ball that stays within TFIX.stillR of one spot for TFIX.stillWarn gets a warning, and pops at
    TFIX.stillPop (a ball pinned against a wall).
 Everything here is plain f64 arithmetic (no Math.hypot), so the room and the browser get the very same numbers. */
import { KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, TICK_RATE } from './constants';
import { isDiagChar, isSolidChar } from './map';

import { TRAILS_FIX_LIVE } from './trailsFixFlag';
export { TRAILS_FIX_LIVE };

export const TFIX = {
  /* the minimum speed, as a share of top speed (classic: 6.25 tiles/s, so 3.1) */
  minShare: 0.5,
  /* the walls start closing this long after go, and meet in the middle this long after that */
  closeAt: 20 * TICK_RATE,
  closeFor: 25 * TICK_RATE,
  /* the HUD's count before the walls move */
  warnAhead: 5 * TICK_RATE,
  /* nearly still: within this many tiles of one spot, for this long a warning, and this long a pop */
  stillR: 0.6,
  stillWarn: 2 * TICK_RATE,
  stillPop: 3 * TICK_RATE,
} as const;

export interface Box { x0: number; y0: number; x1: number; y1: number }

/* the floor's bounds: every cell that isn't wall (tiles) */
export function floorBox(m: { grid: string[][]; w: number; h: number }): Box {
  let x0 = m.w, y0 = m.h, x1 = 0, y1 = 0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const c = m.grid[y]?.[x];
    if (c === undefined || isSolidChar(c) || isDiagChar(c)) continue;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x + 1 > x1) x1 = x + 1;
    if (y + 1 > y1) y1 = y + 1;
  }
  return x1 > x0 ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: m.w, y1: m.h };
}

/* how far the walls have closed at tick t of a round that went at `start`: 0 (not yet) to 1 (met) */
function closedAt(start: number, t: number) {
  const k = (t - start - TFIX.closeAt) / TFIX.closeFor;
  return k <= 0 ? 0 : k >= 1 ? 1 : k;
}

/* the open floor at tick t (null: the walls haven't moved yet) */
export function safeBox(b: Box, start: number, t: number): Box | null {
  if (t - start < TFIX.closeAt) return null;
  const k = 1 - closedAt(start, t);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const hw = ((b.x1 - b.x0) / 2) * k, hh = ((b.y1 - b.y0) / 2) * k;
  return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
}

/* a ball of radius r at (x, y) touches a wall of light */
export const outOfBox = (b: Box, x: number, y: number, r: number) => x - r < b.x0 || x + r > b.x1 || y - r < b.y0 || y + r > b.y1;

/* the minimum speed for this game's top speed */
export const minSpeedOf = (maxSpeed: number) => maxSpeed * TFIX.minShare;

/* Rule 1: the velocity a ball goes at after its keys (null: as it is). `v` is after the input; (x, y) where it is;
   (cx, cy) the middle of the floor. */
export function keepMoving(vx: number, vy: number, min: number, keys: number, x: number, y: number, cx: number, cy: number): [number, number] | null {
  const sp = Math.sqrt(vx * vx + vy * vy);
  if (sp >= min) return null;
  let dx = vx, dy = vy, d = sp;
  if (sp < 1e-3) {
    dx = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0);
    dy = (keys & KEY_DOWN ? 1 : 0) - (keys & KEY_UP ? 1 : 0);
    if (!dx && !dy) {
      dx = cx - x;
      dy = cy - y;
    }
    d = Math.sqrt(dx * dx + dy * dy);
    if (d < 1e-6) {
      dx = 1;
      dy = 0;
      d = 1;
    }
  }
  return [(dx / d) * min, (dy / d) * min];
}
