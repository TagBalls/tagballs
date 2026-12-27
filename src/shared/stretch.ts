import type { FlatWall } from './cad';
import { MAT_CODE, isDiagChar, isSolidChar, type ParsedMap } from './map';
import { BAND_STIFF, objCorners, objsNear, railPoints, type ObjIndex, type RObj } from './objects';

/* Tests only (scripts/sticky-elastic-test.ts): with this off, no map has a sticky index or a band near anything, so a
   run can be compared with one the stretchy walls can't have touched. */
let off = false;

/* ---------- sticky walls ---------- */

/* a sticky tile's own strength (MapDef.pieceOpts k): Light, Normal, Strong */
export const STICKY_GRIPS = [0.6, 1, 1.3] as const;
export const STICKY_GRIP_NAMES = ['Light', 'Normal', 'Strong'] as const;

/* the sticky surfaces of one view of a map, as segments: hold (& sticky) or slick ($), and their own strength */
interface StickyIx {
  w: number;
  h: number;
  /* ax, ay, bx, by per segment */
  seg: Float64Array;
  hold: Uint8Array;
  k: Float32Array;
  /* the segments within reach of each cell, by y * w + x */
  cells: Map<number, number[]>;
}
/* how far from a segment its cells are listed: a grown ball plus the zone and a margin */
const STICKY_REACH = 1.3;
const stickyCache = new WeakMap<ParsedMap, StickyIx | null>();

const snapK = (v: unknown) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 1;
  return STICKY_GRIPS.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), STICKY_GRIPS[0] as number);
};

/* The sticky surfaces of a map view (one layer of a multi-layer map), found once: the edges of its traced walls
   (split at tile seams, each piece taking the material of the wall tile it borders) and its drawn walls' edges. Null
   when it has none, so a map without sticky walls never looks. */
export function stickyIndex(m: ParsedMap): StickyIx | null {
  if (off) return null;
  const hit = stickyCache.get(m);
  if (hit !== undefined) return hit;
  const segs: number[] = [], hold: number[] = [], ks: number[] = [];
  let any = false;
  for (let i = 0; i < m.mat.length; i++) if (m.mat[i] === 3 || m.mat[i] === 4) { any = true; break; }
  const drawnSticky = (d: FlatWall) => d.mat === 'sticky' || d.mat === 'slick' || !!d.em?.some((e) => e === 'sticky' || e === 'slick');
  /* fixed wall blocks of a sticky material (shared/objects.ts 'block'; movable ones hold you from contraptions.ts) */
  const blocks = (m.objIx?.block ?? []).filter((r) => !r.l && (r.o.params?.mat === 'sticky' || r.o.params?.mat === 'slick'));
  if (!any && !(m.drawn ?? []).some(drawnSticky) && !blocks.length) {
    stickyCache.set(m, null);
    return null;
  }
  /* the material of the wall tile at (x, y), 0 when it's floor */
  const cell = (x: number, y: number) => {
    const cx = Math.floor(x), cy = Math.floor(y);
    const c = m.grid[cy]?.[cx];
    return c !== undefined && (isSolidChar(c) || isDiagChar(c)) ? m.mat[cy * m.w + cx] : 0;
  };
  const kAt = (x: number, y: number) => snapK(m.def.pieceOpts?.[`${Math.floor(x)},${Math.floor(y)}`]?.k);
  const push = (ax: number, ay: number, bx: number, by: number, mt: number, k: number) => {
    if (mt !== 3 && mt !== 4) return;
    segs.push(ax, ay, bx, by);
    hold.push(mt === 3 ? 1 : 0);
    ks.push(k);
  };
  /* the traced walls: each edge cut where it crosses a tile seam, each piece the material of the tile it borders */
  for (const loop of m.loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      if (L < 1e-9) continue;
      const ts = [0, 1];
      for (const [p0, d] of [[a.x, dx], [a.y, dy]] as const) {
        if (Math.abs(d) < 1e-9) continue;
        const lo = Math.min(p0, p0 + d), hi = Math.max(p0, p0 + d);
        for (let v = Math.ceil(lo + 1e-9); v < hi - 1e-9; v++) ts.push((v - p0) / d);
      }
      ts.sort((p, q) => p - q);
      const nx = -dy / L, ny = dx / L;
      for (let j = 0; j + 1 < ts.length; j++) {
        if (ts[j + 1] - ts[j] < 1e-9) continue;
        const mx = a.x + dx * (ts[j] + ts[j + 1]) / 2, my = a.y + dy * (ts[j] + ts[j + 1]) / 2;
        const mt = cell(mx + nx * 0.02, my + ny * 0.02) || cell(mx - nx * 0.02, my - ny * 0.02);
        if (mt !== 3 && mt !== 4) continue;
        /* (its strength: the wall tile's own, whichever side of the edge it is) */
        const kx = cell(mx + nx * 0.02, my + ny * 0.02) ? mx + nx * 0.02 : mx - nx * 0.02, ky = cell(mx + nx * 0.02, my + ny * 0.02) ? my + ny * 0.02 : my - ny * 0.02;
        push(a.x + dx * ts[j], a.y + dy * ts[j], a.x + dx * ts[j + 1], a.y + dy * ts[j + 1], mt, kAt(kx, ky));
      }
    }
  }
  /* drawn walls: each edge its own material (a path's per-edge ones), else the wall's */
  for (const d of m.drawn ?? []) {
    if (d.ghost || (d.ow && !d.closed) || !drawnSticky(d)) continue;
    const base = d.mat ? MAT_CODE[d.mat] : 0;
    const edges = (pts: readonly (readonly [number, number])[], closed: boolean, em?: FlatWall['em']) => {
      const n = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const mt = em?.[i] ? MAT_CODE[em[i] as keyof typeof MAT_CODE] : base;
        push(a[0], a[1], b[0], b[1], mt, 1);
      }
    };
    edges(d.pts, !!d.closed, d.em);
    for (const hole of d.holes ?? []) edges(hole, true);
  }
  for (const r of blocks) {
    const c = objCorners(r), mt = r.o.params?.mat === 'sticky' ? 3 : 4;
    for (let i = 0; i < 4; i++) push(c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1], mt, 1);
  }
  if (!segs.length) {
    stickyCache.set(m, null);
    return null;
  }
  const cells = new Map<number, number[]>();
  for (let s = 0; s < hold.length; s++) {
    const ax = segs[s * 4], ay = segs[s * 4 + 1], bx = segs[s * 4 + 2], by = segs[s * 4 + 3];
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - STICKY_REACH)); y <= Math.min(m.h - 1, Math.floor(Math.max(ay, by) + STICKY_REACH)); y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - STICKY_REACH)); x <= Math.min(m.w - 1, Math.floor(Math.max(ax, bx) + STICKY_REACH)); x++) {
        const k = y * m.w + x;
        const list = cells.get(k);
        if (list) list.push(s);
        else cells.set(k, [s]);
      }
  }
  const ix: StickyIx = { w: m.w, h: m.h, seg: Float64Array.from(segs), hold: Uint8Array.from(hold), k: Float32Array.from(ks), cells };
  stickyCache.set(m, ix);
  return ix;
}

interface StickyNear {
  /* from the ball's surface to the wall (below 0: pressed a hair into it) */
  gap: number;
  /* unit vector from the ball's center toward the nearest point */
  nx: number;
  ny: number;
  /* the nearest point on the surface */
  qx: number;
  qy: number;
  hold: boolean;
  k: number;
}
/* The nearest sticky surface to a ball at (x, y) of radius rad, when its surface is within `zone` of it; else null. */
export function stickyNear(ix: StickyIx, x: number, y: number, rad: number, zone: number): StickyNear | null {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= ix.w || cy >= ix.h) return null;
  const list = ix.cells.get(cy * ix.w + cx);
  if (!list) return null;
  let best = rad + zone, bs = -1, bqx = 0, bqy = 0;
  for (const s of list) {
    const ax = ix.seg[s * 4], ay = ix.seg[s * 4 + 1], dx = ix.seg[s * 4 + 2] - ax, dy = ix.seg[s * 4 + 3] - ay;
    const L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    const qx = ax + dx * t, qy = ay + dy * t;
    const d = Math.sqrt((qx - x) * (qx - x) + (qy - y) * (qy - y));
    if (d < best && d > 1e-6) {
      best = d;
      bs = s;
      bqx = qx;
      bqy = qy;
    }
  }
  if (bs < 0) return null;
  return { gap: best - rad, nx: (bqx - x) / best, ny: (bqy - y) / best, qx: bqx, qy: bqy, hold: ix.hold[bs] === 1, k: ix.k[bs] };
}

/* How much a sticky surface holds a ball whose surface is `gap` from it: 1 at contact, falling off with the square of
   the gap to 0 at the zone's edge */
export const stickyHold = (gap: number, zone: number) => (gap >= zone ? 0 : (1 - Math.max(0, gap) / zone) ** 2);

/* ---------- elastic bands ---------- */

const BAND = {
  /* a one-sided band stretches this deep into its pocket, where its frame stops you */
  depth: 1.5,
  /* a two-sided band stops a ball's center this far short of its line */
  core: 0.075,
  /* the speed that stretches a Normal band all the way (BAND_STIFF scales it) */
  speed: 10,
  /* damping ratio: a little, so a hit keeps most of its speed (about 90%) */
  zeta: 0.035,
  /* and more for slow wobbles (below settle tiles/s, up to zetaSlow), so a ball leaned on the band sits in it instead
     of bouncing on it forever */
  zetaSlow: 0.3,
  settle: 2.5,
};
export const BAND_STIFF_NAMES = ['Soft', 'Normal', 'Tight', 'Super'] as const;
export { BAND_STIFF };

/* a band's line and its segments' normals (left of the way it was drawn), found once per band */
interface BandGeo {
  r: RObj;
  pts: [number, number][];
  /* unit normal per segment: (dy, -dx) / L */
  n: [number, number][];
  /* 1 or -1: one-sided, the side that stretches (its normal times this points out of it); 0: both sides */
  side: number;
  /* the deepest it stretches, and its spring (tiles/s² per tile) */
  depth: number;
  K: number;
  c: number;
}
const geoCache = new WeakMap<RObj, BandGeo>();
export function bandGeo(r: RObj, rad = 0.475): BandGeo {
  const hit = geoCache.get(r);
  if (hit) return hit;
  const pts = railPoints(r);
  const n: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], L = Math.hypot(dx, dy) || 1;
    n.push([dy / L, -dx / L]);
  }
  const side = r.o.params?.side === 1 || r.o.params?.side === -1 ? (r.o.params.side as number) : 0;
  const depth = side ? BAND.depth : rad - BAND.core;
  const k = typeof r.o.params?.k === 'number' ? (r.o.params.k as number) : 1;
  const K = ((BAND.speed * k) / depth) ** 2;
  const g: BandGeo = { r, pts, n, side, depth, K, c: 2 * BAND.zeta * Math.sqrt(K) };
  geoCache.set(r, g);
  return g;
}
/* the corners of a one-sided band's frame: its line, then back along it BAND.depth behind (mitred at each bend), so the
   chain [start, ...back, end] closes the pocket */
export function bandFrame(g: BandGeo): [number, number][] {
  const out: [number, number][] = [g.pts[0]];
  const D = BAND.depth;
  for (let i = 0; i < g.pts.length; i++) {
    const a = g.n[Math.max(0, i - 1)], b = g.n[Math.min(g.n.length - 1, i)];
    let mx = a[0] + b[0], my = a[1] + b[1];
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml;
    my /= ml;
    /* the mitre: D along each segment's normal, at most 2D out */
    const cos = Math.max(0.5, mx * b[0] + my * b[1]);
    const s = (D / cos) * g.side;
    out.push([g.pts[i][0] - mx * s, g.pts[i][1] - my * s]);
  }
  out.push(g.pts[g.pts.length - 1]);
  return out;
}

export interface BandTouch {
  /* how deep the ball's surface is in the band (0 to depth) */
  p: number;
  /* unit direction it pushes the ball (out of the band) */
  ox: number;
  oy: number;
  /* the nearest point on the line, along the line from its start (tiles), and the line's length */
  qx: number;
  qy: number;
  s: number;
  len: number;
  /* the ball's radius */
  rad: number;
}
/* Where a ball at (x, y) of radius rad is in band g: null when it isn't pushing into it. */
export function bandTouch(g: BandGeo, x: number, y: number, rad: number): BandTouch | null {
  const { pts } = g;
  let best = Infinity, bi = 0, bt = 0, bqx = 0, bqy = 0, along = 0, at = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = pts[i][0], ay = pts[i][1], dx = pts[i + 1][0] - ax, dy = pts[i + 1][1] - ay;
    const L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    const qx = ax + dx * t, qy = ay + dy * t;
    const d = (qx - x) * (qx - x) + (qy - y) * (qy - y);
    if (d < best) {
      best = d;
      bi = i;
      bt = t;
      bqx = qx;
      bqy = qy;
      at = along + L * t;
    }
    along += L;
  }
  const dist = Math.sqrt(best);
  const last = bi === pts.length - 2;
  let ox: number, oy: number, p: number;
  if (g.side) {
    /* one-sided: its own normal (mitred at a bend), signed by the side; the ends are the frame's corners */
    if ((bi === 0 && bt <= 0) || (last && bt >= 1)) return null;
    let nx = g.n[bi][0], ny = g.n[bi][1];
    if (bt >= 1 && bi + 1 < g.n.length) { nx += g.n[bi + 1][0]; ny += g.n[bi + 1][1]; }
    else if (bt <= 0 && bi > 0) { nx += g.n[bi - 1][0]; ny += g.n[bi - 1][1]; }
    const nl = Math.hypot(nx, ny) || 1;
    ox = (nx / nl) * g.side;
    oy = (ny / nl) * g.side;
    const d = (x - bqx) * ox + (y - bqy) * oy;
    p = rad - d;
    /* (deeper than its pocket: behind the frame, out of reach) */
    if (p <= 0 || p > g.depth + rad) return null;
  } else {
    p = rad - dist;
    if (p <= 0) return null;
    if (dist > 1e-6) {
      ox = (x - bqx) / dist;
      oy = (y - bqy) / dist;
    } else {
      ox = g.n[bi][0];
      oy = g.n[bi][1];
    }
  }
  return { p, ox, oy, qx: bqx, qy: bqy, s: at, len: along, rad };
}

/* The bands near (x, y) on layer l (each once) */
export function bandsNear(ix: ObjIndex, x: number, y: number, l: number, out: RObj[]) {
  out.length = 0;
  if (off || !ix.band.length) return out;
  const near = objsNear(ix, x, y, l);
  if (!near) return out;
  for (const i of near) {
    const r = ix.list[i];
    if (r.kind === 'band' && !out.includes(r)) out.push(r);
  }
  return out;
}

