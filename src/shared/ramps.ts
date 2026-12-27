import type { ParsedMap } from './map';
import { objIndexOf, objLocal, objsNear } from './objects';
import { PHYS } from './constants';

/* Ramp tiles rise toward their arrow (unit vectors; A F Z X are the diagonals ↖ ↗ ↙ ↘). */
const R2 = Math.SQRT1_2;
export const RAMP_DIR: Record<string, readonly [number, number]> = { '>': [1, 0], '<': [-1, 0], '^': [0, -1], v: [0, 1], A: [-R2, -R2], F: [R2, -R2], Z: [-R2, R2], X: [R2, R2] };

const RAMP = {
  /* tiles of height per tile of ramp (27°): the slope that throws a ball at top speed farthest off one tile (a rolling
     ball at 6.25 tiles/s can climb only 1.05 tiles in all, so a taller single tile would toss you less, not more) */
  rise: 0.5,
  /* the tallest step a rolling ball gets up (its radius): a ramp's side up to this you roll onto, paying the climb */
  step: PHYS.ballRadius,
  /* spikes beside a ramp don't reach a ball this high up it (the spike's own height, about) */
  clear: 0.3,
} as const;

/* A layer's ramp tiles: each cell's arrow (index into DIRS plus one, 0 none), how many of the same tile come before it
   along the arrow (so its foot is k × rise up) and whether it's the last (its high edge is a lip). */
interface RampGrid { w: number; h: number; d: Uint8Array; k: Uint16Array; last: Uint8Array; any: boolean }
const DIRS = Object.values(RAMP_DIR);
const CHARS = Object.keys(RAMP_DIR);
const grids = new WeakMap<ParsedMap, RampGrid>();
function rampGridOf(view: ParsedMap): RampGrid {
  let g = grids.get(view);
  if (g) return g;
  const w = view.w, h = view.h;
  g = { w, h, d: new Uint8Array(w * h), k: new Uint16Array(w * h), last: new Uint8Array(w * h), any: false };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = view.grid[y]?.[x];
    const i = c ? CHARS.indexOf(c) : -1;
    if (i < 0) continue;
    const d = DIRS[i], sx = Math.sign(d[0]), sy = Math.sign(d[1]);
    let k = 0;
    while (k < 60 && view.grid[y - sy * (k + 1)]?.[x - sx * (k + 1)] === c) k++;
    g.d[y * w + x] = i + 1;
    g.k[y * w + x] = k;
    g.last[y * w + x] = view.grid[y + sy]?.[x + sx] === c ? 0 : 1;
    g.any = true;
  }
  grids.set(view, g);
  return g;
}

/* does this map have any ramp ground (ramp tiles on any layer, or kickers on a top-down map)? */
const hasCache = new WeakMap<ParsedMap, boolean>();
export function hasRamps(map: ParsedMap): boolean {
  let v = hasCache.get(map);
  if (v !== undefined) return v;
  v = false;
  if (!map.gravity) {
    for (const view of map.layers?.length ? map.layers : [map]) if (rampGridOf(view).any) v = true;
    if (!v && objIndexOf(map)?.kick.length) v = true;
  }
  hasCache.set(map, v);
  return v;
}

interface RampSample { h: number; hx: number; hy: number }
export const newRampSample = (): RampSample => ({ h: 0, hx: 0, hy: 0 });
export function rampSample(view: ParsedMap, x: number, y: number, out: RampSample): number {
  out.h = out.hx = out.hy = 0;
  const g = rampGridOf(view);
  const cx = Math.floor(x), cy = Math.floor(y);
  if (g.any && cx >= 0 && cy >= 0 && cx < g.w && cy < g.h) {
    const i = cy * g.w + cx, di = g.d[i];
    if (di) tileSample(DIRS[di - 1], g.k[i], !!g.last[i], x - cx, y - cy, out);
  }
  if (!view.gravity) kickerSample(view, x, y, out);
  return out.h;
}
/* a ramp tile's surface at (fx, fy) in the tile (0 to 1), its foot k tiles of ramp up */
export function tileSample(d: readonly [number, number], k: number, last: boolean, fx: number, fy: number, out: RampSample) {
  const r = RAMP.rise;
  if (d[0] && d[1]) {
    const p = (fx - 0.5) * d[0] + (fy - 0.5) * d[1];
    if (p > 0.5) {
      /* past the crest: the floor after the last tile, the next tile's foot otherwise */
      out.h = last ? 0 : r * (k + 1);
      out.hx = out.hy = 0;
    } else if (p < -0.5) {
      out.h = r * k;
      out.hx = out.hy = 0;
    } else {
      out.h = r * (k + p + 0.5);
      out.hx = r * d[0];
      out.hy = r * d[1];
    }
    return;
  }
  const u = d[0] > 0 ? fx : d[0] < 0 ? 1 - fx : d[1] > 0 ? fy : 1 - fy;
  out.h = r * (k + u);
  out.hx = r * d[0];
  out.hy = r * d[1];
}
/* free kickers on a top-down map: a one-tile ramp at their angle (the higher one where two overlap) */
function kickerSample(view: ParsedMap, x: number, y: number, out: RampSample) {
  const ix = objIndexOf(view);
  if (!ix?.kick.length) return;
  const l = view.layers ? Math.max(0, view.layers.indexOf(view)) : 0;
  const near = objsNear(ix, x, y, l);
  if (!near) return;
  for (const i of near) {
    const r = ix.list[i];
    if (r.kind !== 'kicker') continue;
    const [a, b] = objLocal(r, x, y);
    if (a < -0.5 || a >= 0.5 || b < -0.5 || b > 0.5) continue;
    const h = RAMP.rise * (a + 0.5);
    if (h <= out.h) continue;
    out.h = h;
    out.hx = RAMP.rise * r.ux;
    out.hy = RAMP.rise * r.uy;
  }
}
const RS = newRampSample();
/* the ramp ground's height at (x, y) on a layer (0 off every ramp) */
export const rampHeightAt = (view: ParsedMap, x: number, y: number) => rampSample(view, x, y, RS);
/* is a ball at (x, y) up a ramp, over a floor thing at (f.cx, f.cy) beside it (a spike's reach, RAMP.clear)? */
export const rampAbove = (view: ParsedMap, x: number, y: number, f: { cx: number; cy: number }) =>
  rampGridOf(view).any || objIndexOf(view)?.kick.length ? rampHeightAt(view, x, y) - rampHeightAt(view, f.cx, f.cy) >= RAMP.clear : false;

/* ---------- drawing (the 3D view's ramp geometry and anything else that wants the surface as polygons) ---------- */

/* the ramp tile at (x, y) on a layer: its arrow, its foot's run count and whether it has the lip */
export function rampTile(view: ParsedMap, x: number, y: number): { d: readonly [number, number]; k: number; last: boolean; c: string } | null {
  const g = rampGridOf(view);
  if (x < 0 || y < 0 || x >= g.w || y >= g.h) return null;
  const i = y * g.w + x, di = g.d[i];
  return di ? { d: DIRS[di - 1], k: g.k[i], last: !!g.last[i], c: CHARS[di - 1] } : null;
}
/* a convex polygon cut to the side a·x + b·y + c ≥ 0 */
function clip(poly: [number, number][], a: number, b: number, c: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = a * p[0] + b * p[1] + c, fq = a * q[0] + b * q[1] + c;
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}
/* A ramp tile's surface as flat pieces in tile coordinates (0 to 1): each a convex polygon of [fx, fy, h] (h over the
   floor) and its slope. A straight tile is one piece; a diagonal one its low corner, its slope and (unless it's the last,
   whose far corner is floor) its far corner. Also the edges where the surface drops to the floor inside the tile (the
   diagonal lip), as [x0, y0, x1, y1, h]. */
export function rampTilePieces(d: readonly [number, number], k: number, last: boolean) {
  const sq: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const pieces: { pts: [number, number, number][]; hx: number; hy: number }[] = [];
  const drops: [number, number, number, number, number][] = [];
  if (!(d[0] && d[1])) {
    const u = (x: number, y: number) => (d[0] > 0 ? x : d[0] < 0 ? 1 - x : d[1] > 0 ? y : 1 - y);
    pieces.push({ pts: sq.map(([x, y]) => [x, y, RAMP.rise * (k + u(x, y))]), hx: RAMP.rise * d[0], hy: RAMP.rise * d[1] });
    return { pieces, drops };
  }
  /* p = (x - 0.5)·dx + (y - 0.5)·dy: the slope between p = -0.5 and 0.5 */
  const c0 = -0.5 * d[0] - 0.5 * d[1];
  const low = clip(sq, -d[0], -d[1], -c0 - 0.5);
  const band = clip(clip(sq, d[0], d[1], c0 + 0.5), -d[0], -d[1], -c0 + 0.5);
  const far = clip(sq, d[0], d[1], c0 - 0.5);
  const at = (x: number, y: number) => RAMP.rise * (k + Math.max(-0.5, Math.min(0.5, (x - 0.5) * d[0] + (y - 0.5) * d[1])) + 0.5);
  if (low.length >= 3) pieces.push({ pts: low.map(([x, y]) => [x, y, RAMP.rise * k]), hx: 0, hy: 0 });
  if (band.length >= 3) pieces.push({ pts: band.map(([x, y]) => [x, y, at(x, y)]), hx: RAMP.rise * d[0], hy: RAMP.rise * d[1] });
  if (far.length >= 3 && !last) pieces.push({ pts: far.map(([x, y]) => [x, y, RAMP.rise * (k + 1)]), hx: 0, hy: 0 });
  if (last) {
    /* the crest: where p = 0.5 crosses the tile */
    const ends = far.filter(([x, y]) => Math.abs((x - 0.5) * d[0] + (y - 0.5) * d[1] - 0.5) < 1e-6);
    if (ends.length >= 2) drops.push([ends[0][0], ends[0][1], ends[1][0], ends[1][1], RAMP.rise * (k + 1)]);
  }
  return { pieces, drops };
}
