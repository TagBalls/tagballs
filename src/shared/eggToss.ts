import { PHYS } from './constants';
import { isDiagChar, isSolidChar } from './map';

export { EGG_EMOTE, EGG_TOSS_ON } from './eggTossLive';
const EGG_TOSS = {
  /* flight: tiles per second and the longest flight (tiles from the ball's edge) */
  speed: 12,
  ms: 400,
  /* how high the arc goes at its top, in tiles (drawn only) */
  lift: 0.45,
  /* a wall this close to the ball's edge (tiles) takes the egg at once, bigger */
  close: 0.45,
};
const EGG_RANGE = (EGG_TOSS.speed * EGG_TOSS.ms) / 1000;
export const EGG_GAP_MS = 250;
export const EGG_BURST = { n: 4, ms: 1000 };

interface Grid {
  w: number;
  h: number;
  grid: string[][];
}
/* what a point is for an egg: 0 open floor, 1 a wall (square or a corner piece's solid half), 2 off the map or void */
function eggCell(m: Grid, x: number, y: number): 0 | 1 | 2 {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= m.w || cy >= m.h) return 2;
  const c = m.grid[cy]?.[cx];
  if (c === undefined || c === ' ') return 2;
  if (isSolidChar(c)) return 1;
  if (!isDiagChar(c)) return 0;
  const fx = x - cx, fy = y - cy;
  /* the solid half of a corner piece (map.ts tileOutline): 7 top-left, 9 top-right, 1 bottom-left, 3 bottom-right */
  switch (c) {
    case '7': return fx + fy < 1 ? 1 : 0;
    case '9': return fy < fx ? 1 : 0;
    case '1': return fy > fx ? 1 : 0;
    case '3': return fx + fy > 1 ? 1 : 0;
  }
  return 0;
}
const DIAG_N: Record<string, [number, number]> = { '7': [Math.SQRT1_2, Math.SQRT1_2], '9': [-Math.SQRT1_2, Math.SQRT1_2], '1': [Math.SQRT1_2, -Math.SQRT1_2], '3': [-Math.SQRT1_2, -Math.SQRT1_2] };

export interface TossPath {
  /* the egg leaves the ball's edge here (tiles from the middle) and travels `d` tiles from the middle in all */
  r0: number;
  d: number;
  /* how it ends: on a wall (where, the wall's outward normal, the wall cell), on the floor, or gone (off the map) */
  end: 'wall' | 'floor' | 'gone';
  x: number;
  y: number;
  nx: number;
  ny: number;
  cx: number;
  cy: number;
  /* thrown from right beside the wall: it splats at once and bigger */
  close: boolean;
}

/* The flight from a ball at (x, y) (radius r) thrown at angle `a`: marched along the line to the first wall or void,
   the hit refined to a hundredth of a tile. The same on every client for the same event. */
export function tossPath(m: Grid, x: number, y: number, a: number, r: number = PHYS.ballRadius): TossPath {
  const ux = Math.cos(a), uy = Math.sin(a);
  const r0 = r + 0.05, max = r0 + EGG_RANGE;
  const step = 0.05;
  let prev = 0;
  for (let s = step; s <= max + 1e-9; s += step) {
    const k = eggCell(m, x + ux * s, y + uy * s);
    if (!k) {
      prev = s;
      continue;
    }
    /* refine between the last open point and this one */
    let lo = prev, hi = s;
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2;
      if (eggCell(m, x + ux * mid, y + uy * mid)) hi = mid;
      else lo = mid;
    }
    const hx = x + ux * hi, hy = y + uy * hi;
    const cx = Math.floor(hx), cy = Math.floor(hy);
    if (k === 2) return { r0, d: hi, end: 'gone', x: hx, y: hy, nx: -ux, ny: -uy, cx, cy, close: false };
    const c = m.grid[cy]?.[cx];
    const ox = x + ux * lo, oy = y + uy * lo;
    const fx = Math.floor(ox) !== cx, fy = Math.floor(oy) !== cy;
    let nx: number, ny: number;
    /* a corner piece met on its slant (from inside its own cell); otherwise the square face crossed */
    if (c && DIAG_N[c] && !fx && !fy) [nx, ny] = DIAG_N[c];
    else {
      /* the face crossed, the one whose edge the hit sits on */
      const edgeX = Math.min(hx - cx, cx + 1 - hx), edgeY = Math.min(hy - cy, cy + 1 - hy);
      if (fx && (!fy || edgeX <= edgeY)) (nx = -Math.sign(ux)), (ny = 0);
      else (nx = 0), (ny = -Math.sign(uy));
    }
    return { r0, d: hi, end: 'wall', x: hx, y: hy, nx, ny, cx, cy, close: hi - r <= EGG_TOSS.close };
  }
  return { r0, d: max, end: 'floor', x: x + ux * max, y: y + uy * max, nx: 0, ny: 0, cx: Math.floor(x + ux * max), cy: Math.floor(y + uy * max), close: false };
}

/* where the egg is `ms` after the throw: on the floor below it (x, y), how high it is (tiles, for the drawing), and
   whether it has arrived (the path's end) */
export function tossAt(p: TossPath, ox: number, oy: number, a: number, ms: number) {
  const s = Math.min(p.d, p.r0 + (Math.max(0, ms) / 1000) * EGG_TOSS.speed);
  const k = Math.max(0, Math.min(1, (s - p.r0) / Math.max(0.01, p.d - p.r0)));
  return { x: ox + Math.cos(a) * s, y: oy + Math.sin(a) * s, h: 4 * EGG_TOSS.lift * k * (1 - k) * Math.min(1, (p.d - p.r0) / EGG_RANGE + 0.3), done: p.close || s >= p.d };
}

/* the direction a throw goes without a pointer: the way the ball rolls, else up the screen */
export const tossFacing = (vx: number, vy: number) => (Math.hypot(vx, vy) > 0.5 ? Math.atan2(vy, vx) : -Math.PI / 2);
