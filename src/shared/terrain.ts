
export const TERRAIN = {
  /* tiles per level */
  step: 0.25,
  maxLevel: 35,
  /* the slope the physics never goes past: tan 72° (a quarter pipe's top rides like a wall, stays stable at 60 Hz) */
  maxSlope: 3.08,
  /* a rolling ball's share of gravity along a slope (a solid sphere rolling without slipping: 5/7) */
  roll: 5 / 7,
  /* drag on a slope, per second (the floor's is 0.5): the skate feel, a bowl keeps you swinging */
  damping: 0.12,
  /* the drag eases from the floor's to the slope's over this much slope (about 8.5°), so a flat floor keeps its feel */
  easeSlope: 0.15,
  /* no ball goes faster than this along the ground on terrain (tiles/s; a boost is 17.5) */
  maxSpeed: 26,
  /* leave the ground when the ballistic path after one step would sit at least this far (tiles) over the surface */
  lift: 0.001,
} as const;

const LEVEL_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const LEVEL_OF: Record<string, number> = Object.fromEntries([...LEVEL_CHARS].map((c, i) => [c, i]));
const levelChar = (l: number) => LEVEL_CHARS[Math.max(0, Math.min(TERRAIN.maxLevel, Math.round(l)))];
const levelOf = (c: string | undefined) => (c === undefined ? 0 : LEVEL_OF[c] ?? 0);

/* A map's terrain, ready to sample: corner heights in tiles, (W + 1) × (H + 1), row by row. */
export interface Terrain {
  /* corners across and down (the map's width and height plus one) */
  cw: number;
  ch: number;
  c: Float64Array;
  /* the highest corner, in tiles */
  top: number;
}

const cache = new WeakMap<readonly string[], Terrain | null>();
/* The terrain of a map (by its def), or null (none, all flat, a gravity map or a multi-layer map). Cached by the rows. */
export function terrainOf(def: { terrain?: string[]; tiles: string[]; gravity?: number; layers?: unknown[] } | null | undefined): Terrain | null {
  const rows = def?.terrain;
  if (!rows || !Array.isArray(rows) || !rows.length || def.gravity || def.layers?.length) return null;
  const hit = cache.get(rows);
  if (hit !== undefined) return hit;
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const cw = w + 1, ch = h + 1;
  const c = new Float64Array(cw * ch);
  let top = 0, any = false;
  for (let y = 0; y < ch; y++) {
    const r = rows[y] ?? '';
    for (let x = 0; x < cw; x++) {
      const v = levelOf(r[x]) * TERRAIN.step;
      c[y * cw + x] = v;
      if (v > top) top = v;
      if (v !== c[0]) any = true;
    }
  }
  const t = any ? { cw, ch, c, top } : null;
  cache.set(rows, t);
  return t;
}

/* height, slope and curvature at a point */
export interface TerrainSample { h: number; hx: number; hy: number; hxx: number; hxy: number; hyy: number }
export const newSample = (): TerrainSample => ({ h: 0, hx: 0, hy: 0, hxx: 0, hxy: 0, hyy: 0 });

/* B-spline weights for a fractional position t in a cell: values (b), first differences (q, on P[i+1] - P[i]) and
   second differences (l, on P[i+1] - 2P[i] + P[i-1]) */
function weights(t: number, b: number[], q: number[], l: number[]) {
  const s = 1 - t, t2 = t * t, t3 = t2 * t;
  b[0] = (s * s * s) / 6;
  b[1] = (3 * t3 - 6 * t2 + 4) / 6;
  b[2] = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6;
  b[3] = t3 / 6;
  q[0] = (s * s) / 2;
  q[1] = (-2 * t2 + 2 * t + 1) / 2;
  q[2] = t2 / 2;
  l[0] = s;
  l[1] = t;
}
const BX = [0, 0, 0, 0], QX = [0, 0, 0], LX = [0, 0], BY = [0, 0, 0, 0], QY = [0, 0, 0], LY = [0, 0];
const IX = [0, 0, 0, 0, 0], IY = [0, 0, 0, 0, 0];

export function sampleTerrain(T: Terrain, x: number, y: number, out: TerrainSample): TerrainSample {
  const W = T.cw - 1, H = T.ch - 1;
  const xi = Math.floor(x), yi = Math.floor(y);
  weights(x - xi, BX, QX, LX);
  weights(y - yi, BY, QY, LY);
  /* control indices i-1 .. i+3 (one past for the differences), clamped to the corners */
  for (let k = 0; k < 5; k++) {
    const a = xi - 1 + k, b = yi - 1 + k;
    IX[k] = a < 0 ? 0 : a > W ? W : a;
    IY[k] = b < 0 ? 0 : b > H ? H : b;
  }
  const c = T.c, cw = T.cw;
  let h = 0, hx = 0, hy = 0, hxx = 0, hxy = 0, hyy = 0;
  for (let j = 0; j < 4; j++) {
    const r = IY[j] * cw;
    const p0 = c[r + IX[0]], p1 = c[r + IX[1]], p2 = c[r + IX[2]], p3 = c[r + IX[3]];
    const d0 = p1 - p0, d1 = p2 - p1, d2 = p3 - p2;
    /* along x on this row: value, slope, curvature */
    const v = BX[0] * p0 + BX[1] * p1 + BX[2] * p2 + BX[3] * p3;
    const vx = QX[0] * d0 + QX[1] * d1 + QX[2] * d2;
    const vxx = LX[0] * (d1 - d0) + LX[1] * (d2 - d1);
    h += BY[j] * v;
    hx += BY[j] * vx;
    hxx += BY[j] * vxx;
    if (j < 3) {
      /* across rows: differences of row j + 1 and row j */
      const r2 = IY[j + 1] * cw;
      const e0 = c[r2 + IX[0]] - p0, e1 = c[r2 + IX[1]] - p1, e2 = c[r2 + IX[2]] - p2, e3 = c[r2 + IX[3]] - p3;
      hy += QY[j] * (BX[0] * e0 + BX[1] * e1 + BX[2] * e2 + BX[3] * e3);
      hxy += QY[j] * (QX[0] * (e1 - e0) + QX[1] * (e2 - e1) + QX[2] * (e3 - e2));
    }
  }
  /* curvature across rows: second differences of the rows' values */
  for (let j = 0; j < 2; j++) {
    const ra = IY[j] * cw, rb = IY[j + 1] * cw, rc = IY[j + 2] * cw;
    let s = 0;
    for (let i = 0; i < 4; i++) s += BX[i] * (c[rc + IX[i]] - 2 * c[rb + IX[i]] + c[ra + IX[i]]);
    hyy += LY[j] * s;
  }
  out.h = h;
  out.hx = hx;
  out.hy = hy;
  out.hxx = hxx;
  out.hxy = hxy;
  out.hyy = hyy;
  return out;
}

const S0 = newSample();
/* the ground's height at (x, y), in tiles (0 with no terrain) */
export function heightAt(T: Terrain | null, x: number, y: number) {
  return T ? sampleTerrain(T, x, y, S0).h : 0;
}
/* the slope at (x, y): [dh/dx, dh/dy] */
export function gradAt(T: Terrain | null, x: number, y: number, out: [number, number] = [0, 0]): [number, number] {
  if (!T) {
    out[0] = out[1] = 0;
    return out;
  }
  sampleTerrain(T, x, y, S0);
  out[0] = S0.hx;
  out[1] = S0.hy;
  return out;
}

/* ---------- saving, checking, resizing ---------- */

/* the terrain as saved: rows the map's size plus one, only level characters, dropped when it's all one level */
export function cleanTerrain(v: unknown, tiles: unknown): string[] | undefined {
  if (!Array.isArray(v) || !Array.isArray(tiles) || !tiles.length) return undefined;
  const h = tiles.length, w = Math.max(0, ...tiles.map((r) => (typeof r === 'string' ? r.length : 0)));
  const rows = fitTerrain(v.map((r) => (typeof r === 'string' ? r : '')), w, h).map((r) => [...r].map((ch) => (ch in LEVEL_OF ? ch : '0')).join(''));
  const first = rows[0]?.[0];
  return rows.some((r) => [...r].some((ch) => ch !== first)) ? rows : undefined;
}
export function terrainErrors(def: { terrain?: unknown; tiles: string[]; gravity?: number; layers?: unknown[] }): string[] {
  const t = def.terrain;
  if (t === undefined) return [];
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  if (!Array.isArray(t) || t.length !== h + 1 || t.some((r) => typeof r !== 'string' || r.length !== w + 1)) return ['Terrain must have a height for every tile corner.'];
  if (t.some((r: string) => [...r].some((ch) => !(ch in LEVEL_OF)))) return ['Terrain heights must be 0 to z.'];
  if (def.gravity) return ['Terrain is for top-down maps only.'];
  if (def.layers?.length) return ['Terrain can’t go on a map with layers.'];
  return [];
}
/* rows fitted to a w × h map (corners w + 1 × h + 1): cut or padded with the nearest edge's level */
export function fitTerrain(rows: readonly string[], w: number, h: number): string[] {
  const out: string[] = [];
  for (let y = 0; y <= h; y++) {
    const src = rows[Math.min(y, rows.length - 1)] ?? '';
    let r = src.slice(0, w + 1);
    const pad = src.length ? src[src.length - 1] : '0';
    while (r.length < w + 1) r += pad;
    out.push(r);
  }
  return out;
}

/* rows for a map resized from w × h to nw × nh with the old content moved (dx, dy) tiles: each corner takes the old one
   it lands on, new ones the nearest old edge's */
export function shiftTerrain(rows: readonly string[], w: number, h: number, nw: number, nh: number, dx: number, dy: number): string[] | undefined {
  const out: string[] = [];
  for (let y = 0; y <= nh; y++) {
    const sy = Math.max(0, Math.min(h, y - dy));
    let r = '';
    for (let x = 0; x <= nw; x++) r += rows[sy]?.[Math.max(0, Math.min(w, x - dx))] ?? '0';
    out.push(r);
  }
  return out.some((r) => /[^0]/.test(r)) ? out : undefined;
}

/* ---------- editing (the editor's Height tool and the built-in maps' makers share these) ---------- */

/* corner levels as numbers, (w + 1) × (h + 1) */
export interface Levels { cw: number; ch: number; v: Float32Array }
export function levelsOf(rows: readonly string[] | undefined, w: number, h: number): Levels {
  const cw = w + 1, ch = h + 1, v = new Float32Array(cw * ch);
  if (rows) for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) v[y * cw + x] = levelOf(rows[y]?.[x]);
  return { cw, ch, v };
}
/* back to rows (rounded and clamped); undefined when it's all flat at 0 */
export function rowsOf(L: Levels): string[] | undefined {
  const out: string[] = [];
  let any = false;
  for (let y = 0; y < L.ch; y++) {
    let r = '';
    for (let x = 0; x < L.cw; x++) {
      const c = levelChar(L.v[y * L.cw + x]);
      if (c !== '0') any = true;
      r += c;
    }
    out.push(r);
  }
  return any ? out : undefined;
}
/* fill every corner from a height function of the corner (tiles in, tiles out) */
export function levelsFrom(w: number, h: number, f: (x: number, y: number) => number): Levels {
  const L = levelsOf(undefined, w, h);
  for (let y = 0; y < L.ch; y++) for (let x = 0; x < L.cw; x++) L.v[y * L.cw + x] = f(x, y) / TERRAIN.step;
  return L;
}

export type Brush = 'raise' | 'lower' | 'smooth' | 'flatten';
/* One dab of a brush at (x, y) (tiles), radius r tiles: raise or lower by up to `amt` levels with a soft edge,
   smooth toward the neighbours' mean, or flatten toward level `to`. Returns whether anything changed. */
export function brush(L: Levels, kind: Brush, x: number, y: number, r: number, amt = 1, to = 0): boolean {
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(L.cw - 1, Math.ceil(x + r));
  const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(L.ch - 1, Math.ceil(y + r));
  const src = kind === 'smooth' ? L.v.slice() : L.v;
  let changed = false;
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    const d = Math.hypot(cx - x, cy - y);
    if (d > r + 0.001) continue;
    /* soft edge: full strength in the middle half */
    const k = r <= 0.5 ? 1 : Math.min(1, 2 * (1 - d / (r + 0.001)));
    const i = cy * L.cw + cx, was = L.v[i];
    let v = was;
    if (kind === 'raise') v = was + amt * k;
    else if (kind === 'lower') v = was - amt * k;
    else if (kind === 'flatten') v = was + (to - was) * Math.min(1, k * 0.6 + 0.4);
    else {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const ax = cx + dx, ay = cy + dy;
        if (ax < 0 || ay < 0 || ax >= L.cw || ay >= L.ch) continue;
        s += src[ay * L.cw + ax];
        n++;
      }
      v = was + (s / n - was) * k;
    }
    v = Math.max(0, Math.min(TERRAIN.maxLevel, v));
    if (Math.round(v) !== Math.round(was)) changed = true;
    L.v[i] = v;
  }
  return changed;
}

export type TerrainPreset = 'hill' | 'bowl' | 'halfpipe' | 'bank';
export const PRESET_NAMES: Record<TerrainPreset, string> = { hill: 'Hill', bowl: 'Bowl', halfpipe: 'Halfpipe', bank: 'Bank around' };
/* a quarter pipe's rise over its run, 0 to 1 (u 0 at the bottom, 1 at the lip): a circle's arc, steepening to about
   75° at the lip (the physics caps it at 72°) */
export function quarterPipe(u: number) {
  if (u <= 0) return 0;
  const a = 0.96 * Math.min(1, u);
  return (1 - Math.sqrt(1 - a * a)) / (1 - Math.sqrt(1 - 0.96 * 0.96));
}
/* A preset over a box of tiles [x0, y0]-[x1, y1] (inclusive tiles), height in levels:
   hill: a round hill rising `height` in the middle;
   bowl: a round bowl with a rim `height` up, back down to where it was at its middle and just outside the rim;
   halfpipe: two quarter pipes facing each other across the box's short side, a flat bottom between;
   bank: the box's edge curves up as a quarter pipe all round (rounded corners), like a rink, inside the box. */
export function preset(L: Levels, kind: TerrainPreset, x0: number, y0: number, x1: number, y1: number, height: number) {
  const ax = Math.max(0, Math.min(x0, x1)), bx = Math.min(L.cw - 1, Math.max(x0, x1) + 1);
  const ay = Math.max(0, Math.min(y0, y1)), by = Math.min(L.ch - 1, Math.max(y0, y1) + 1);
  const cx = (ax + bx) / 2, cy = (ay + by) / 2, rx = Math.max(0.5, (bx - ax) / 2), ry = Math.max(0.5, (by - ay) / 2);
  const wide = bx - ax >= by - ay;
  /* banks and halfpipes: a third of the short side each way, at least 2 tiles, at most 5 */
  const run = Math.max(2, Math.min(5, Math.min(bx - ax, by - ay) / 3));
  const corner = Math.min(run * 1.6, Math.min(rx, ry));
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
    const i = y * L.cw + x, was = L.v[i];
    let v = was;
    if (kind === 'hill') {
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
      if (d < 1) v = was + height * (0.5 + 0.5 * Math.cos(Math.PI * d));
    } else if (kind === 'bowl') {
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
      /* flat bottom inside 40%, a quarter pipe up to the rim, then a short fall back to the ground outside it */
      v = was + height * (d >= 1 ? Math.max(0, 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (d - 1) / 0.3))) : quarterPipe((d - 0.4) / 0.6));
    } else if (kind === 'halfpipe') {
      const across = wide ? Math.abs(y - cy) : Math.abs(x - cx), half = wide ? ry : rx;
      v = was + height * quarterPipe((across - (half - run)) / run);
    } else {
      /* distance in from the box's rounded edge */
      const qx = Math.max(0, Math.abs(x - cx) - (rx - corner)), qy = Math.max(0, Math.abs(y - cy) - (ry - corner));
      const out = qx > 0 && qy > 0 ? Math.hypot(qx, qy) - corner : Math.max(qx, qy) - corner;
      const din = -out;
      v = was + height * (din <= 0 ? 1 : quarterPipe(1 - din / run));
    }
    L.v[i] = Math.max(0, Math.min(TERRAIN.maxLevel, v));
  }
}

/* ---------- stamps (the Height tool's shapes placed with a click: size, height, turn) ---------- */

export type TerrainStamp = 'st-hill' | 'st-ridge' | 'st-crater' | 'st-wedge' | 'st-quarter' | 'st-mesa' | 'st-channel';
export const STAMPS: TerrainStamp[] = ['st-hill', 'st-ridge', 'st-crater', 'st-wedge', 'st-quarter', 'st-mesa', 'st-channel'];
export const STAMP_NAMES: Record<TerrainStamp, string> = { 'st-hill': 'Hill', 'st-ridge': 'Ridge', 'st-crater': 'Crater', 'st-wedge': 'Wedge', 'st-quarter': 'Quarter pipe', 'st-mesa': 'Mesa', 'st-channel': 'Half-pipe' };
/* the stamps that have a width of their own (the rest are round, as wide as they are long) */
export const STAMP_WIDE = new Set<TerrainStamp>(['st-ridge', 'st-wedge', 'st-quarter', 'st-channel']);
/* the most levels between neighbouring corners a stamp leaves: the surface is never steeper than its steepest step, so
   with the rounding to whole levels its slope stays inside TERRAIN.maxSlope even on the diagonal */
const STAMP_STEP = 8;
export interface StampOpts {
  kind: TerrainStamp;
  /* its middle, in tiles */
  x: number;
  y: number;
  /* length along its turn and width across it, in tiles */
  size: number;
  width: number;
  /* levels; below 0 digs (the ground can't go below level 0) */
  height: number;
  /* degrees clockwise from pointing right (a wedge and a quarter pipe rise that way) */
  turn: number;
  /* set: the ground under it becomes the shape on top of the level at its middle; otherwise the shape is added */
  set?: boolean;
}
/* The shape's share of its height at (u, v) tiles from its middle, along and across its turn: 0 to 1, or null outside it. */
function stampProfile(kind: TerrainStamp, u: number, v: number, size: number, width: number): number | null {
  const A = Math.max(0.5, size / 2), B = Math.max(0.5, (STAMP_WIDE.has(kind) ? width : size) / 2);
  const bell = (d: number) => 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, d));
  switch (kind) {
    case 'st-hill': {
      const r = Math.hypot(u, v) / A;
      return r < 1 ? bell(r) : null;
    }
    case 'st-mesa': {
      const r = Math.hypot(u, v) / A;
      return r < 1 ? (r < 0.6 ? 1 : bell((r - 0.6) / 0.4)) : null;
    }
    case 'st-crater': {
      /* a flat floor inside 55%, a quarter pipe up to the rim at 85%, a short fall back outside it */
      const r = Math.hypot(u, v) / A;
      return r < 1 ? (r < 0.85 ? quarterPipe((r - 0.55) / 0.3) : bell((r - 0.85) / 0.15)) : null;
    }
    case 'st-ridge': {
      /* a long hill with rounded ends */
      const d = Math.hypot(Math.max(0, Math.abs(u) - Math.max(0, A - B)), v) / B;
      return d < 1 ? bell(d) : null;
    }
    case 'st-wedge':
      return Math.abs(u) <= A && Math.abs(v) <= B ? (u + A) / (2 * A) : null;
    case 'st-quarter':
      /* curving up to near vertical, a short flat deck at the top (put its back to a wall) */
      return Math.abs(u) <= A && Math.abs(v) <= B ? quarterPipe((u + A) / (2 * A) / 0.85) : null;
    case 'st-channel': {
      /* two quarter pipes facing in across its width: a flat bottom down the middle, a deck along each top, the outside
         falling back to the ground */
      if (Math.abs(u) > A || Math.abs(v) > B) return null;
      const t = Math.abs(v) / B;
      return t < 0.75 ? quarterPipe((t - 0.2) / 0.55) : t < 0.85 ? 1 : bell((t - 0.85) / 0.15);
    }
  }
}
/* the shape's levels to add at each corner it covers (corner index → levels), before the slope cap */
export function stampDeltas(L: Levels, o: StampOpts): Map<number, number> {
  const out = new Map<number, number>();
  const a = (o.turn * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
  const R = Math.hypot(o.size, STAMP_WIDE.has(o.kind) ? o.width : o.size) / 2 + 1;
  const x0 = Math.max(0, Math.floor(o.x - R)), x1 = Math.min(L.cw - 1, Math.ceil(o.x + R));
  const y0 = Math.max(0, Math.floor(o.y - R)), y1 = Math.min(L.ch - 1, Math.ceil(o.y + R));
  const cx = Math.max(0, Math.min(L.cw - 1, Math.round(o.x))), cy = Math.max(0, Math.min(L.ch - 1, Math.round(o.y)));
  const base = L.v[cy * L.cw + cx];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x - o.x, dy = y - o.y;
    const f = stampProfile(o.kind, dx * ux + dy * uy, -dx * uy + dy * ux, o.size, o.width);
    if (f === null) continue;
    const i = y * L.cw + x;
    out.set(i, (o.set ? base : L.v[i]) + o.height * f - L.v[i]);
  }
  return out;
}
/* Stamp a shape (or several) into the levels. The corners it covers then ease off until no two neighbours differ by more than
   STAMP_STEP (so it never makes ground steeper than the physics allows). Returns whether anything changed. */
export function stamp(L: Levels, o: StampOpts | StampOpts[]): boolean {
  /* (several at once, a stamp and its mirror: where they overlap the bigger change wins, so a stamp on the mirror line
     isn't doubled) */
  const d = new Map<number, number>();
  for (const one of Array.isArray(o) ? o : [o]) for (const [i, dv] of stampDeltas(L, one)) if (!d.has(i) || Math.abs(dv) > Math.abs(d.get(i)!)) d.set(i, dv);
  if (!d.size) return false;
  const was = L.v.slice();
  for (const [i, dv] of d) L.v[i] = Math.max(0, Math.min(TERRAIN.maxLevel, L.v[i] + dv));
  capSlopes(L, [...d.keys()]);
  for (let i = 0; i < L.v.length; i++) if (Math.round(L.v[i]) !== Math.round(was[i])) return true;
  return false;
}
/* eases the given corners until each is within STAMP_STEP of its four neighbours (neighbours not in the list stay put) */
function capSlopes(L: Levels, corners: number[]) {
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (const i of corners) {
      const x = i % L.cw, y = (i - x) / L.cw;
      let lo = -Infinity, hi = Infinity;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ax = x + dx, ay = y + dy;
        if (ax < 0 || ay < 0 || ax >= L.cw || ay >= L.ch) continue;
        const n = L.v[ay * L.cw + ax];
        lo = Math.max(lo, n - STAMP_STEP);
        hi = Math.min(hi, n + STAMP_STEP);
      }
      const v = L.v[i], t = lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
      if (Math.abs(t - v) > 1e-4) {
        L.v[i] = t;
        moved = true;
      }
    }
    if (!moved) break;
  }
}
/* the shape's outline on the map (tiles), for the editor's preview */
export function stampOutline(o: Pick<StampOpts, 'kind' | 'x' | 'y' | 'size' | 'width' | 'turn'>): [number, number][] {
  const a = (o.turn * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
  const A = Math.max(0.5, o.size / 2), B = Math.max(0.5, (STAMP_WIDE.has(o.kind) ? o.width : o.size) / 2);
  const at = (u: number, v: number): [number, number] => [o.x + u * ux - v * uy, o.y + u * uy + v * ux];
  if (o.kind === 'st-wedge' || o.kind === 'st-quarter' || o.kind === 'st-channel') return [at(-A, -B), at(A, -B), at(A, B), at(-A, B)];
  const out: [number, number][] = [];
  if (o.kind === 'st-ridge') {
    const s = Math.max(0, A - B);
    for (let k = 0; k <= 16; k++) out.push(at(s + B * Math.cos(-Math.PI / 2 + (Math.PI * k) / 16), B * Math.sin(-Math.PI / 2 + (Math.PI * k) / 16)));
    for (let k = 0; k <= 16; k++) out.push(at(-s + B * Math.cos(Math.PI / 2 + (Math.PI * k) / 16), B * Math.sin(Math.PI / 2 + (Math.PI * k) / 16)));
    return out;
  }
  for (let k = 0; k < 40; k++) out.push(at(A * Math.cos((Math.PI * 2 * k) / 40), A * Math.sin((Math.PI * 2 * k) / 40)));
  return out;
}
