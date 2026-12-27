
import { CAD_MAP_PTS, CAD_MAX_NODES, cadCells, cleanCad, isCad, nodeCount, resolveNode, wallPts, wallsProblem, type CadNode, type FlatWall } from './cad';

export type Pt = [number, number];

const Q = 65536;
const snap = (v: number) => Math.round(v * Q) / Q;

/* segments per quarter turn of an arc of radius r: smooth to roll along, still cheap (9 at r = 1, 13 at r = 2, 17 at
   r = 3). Always odd, so the middle of a quarter arc is the middle of a segment: a ball hitting a corner head on comes
   straight back (a hit right on a joint glances off a little, by up to about a segment's turn). */
const arcSteps = (r: number) => Math.max(5, 2 * Math.round(1.5 + 2 * r) + 1);

/* Points on an arc around (cx, cy) of radius r, from angle a0 to a1 in radians (y down, so a growing angle turns
   clockwise on screen), both ends included. n segments; by default arcSteps(r) per quarter turn. */
function arcPts(cx: number, cy: number, r: number, a0: number, a1: number, n?: number): Pt[] {
  const k = n ?? Math.max(2, Math.ceil((Math.abs(a1 - a0) / (Math.PI / 2)) * arcSteps(r) - 1e-9));
  const out: Pt[] = [];
  for (let i = 0; i <= k; i++) {
    const a = a0 + ((a1 - a0) * i) / k;
    out.push([snap(cx + r * Math.cos(a)), snap(cy + r * Math.sin(a))]);
  }
  return out;
}

/* twice the signed area: positive when a polygon winds clockwise on screen */
export function area2(poly: Pt[]) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}

/* drops repeated points (an arc's end is often the next straight's start) and winds it clockwise */
function tidyPoly(poly: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p);
  }
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return area2(out) < 0 ? out.reverse() : out;
}

const D = Math.PI / 180;

/* ---------- Preset pieces ---------- */

interface PieceDef {
  id: string;
  name: string;
  tip: string;
  /* size before turning */
  w: number;
  h: number;
  /* how many different turns it has */
  rots: 1 | 2 | 4;
  /* its solid parts as polygons, unturned, inside [0, w] x [0, h] */
  build: () => Pt[][];
}

/* A quarter disk in the top-left corner: the outside of a wall corner, rounded. */
const vex = (s: number): Pt[][] => [[[0, 0], ...arcPts(0, 0, s, 0, 90 * D), [0, 0]]];
/* The square minus a quarter disk around its bottom-right corner: an inside corner, scooped round. */
const cave = (s: number): Pt[][] => [[[0, 0], ...arcPts(s, s, s, -90 * D, -180 * D)]];
/* A wall end: square along the top, a half disk below. */
const roundEnd = (): Pt[][] => [[[0, 0], [1, 0], ...arcPts(0.5, 0.5, 0.5, 0, 180 * D)]];
/* A wall with both ends round, l long, lying across. */
const capsule = (l: number): Pt[][] => [[...arcPts(l - 0.5, 0.5, 0.5, -90 * D, 90 * D), ...arcPts(0.5, 0.5, 0.5, 90 * D, 270 * D)]];
/* A half disk standing on its flat side, 2 wide. */
const bump = (): Pt[][] => [[...arcPts(1, 1, 1, 180 * D, 360 * D)]];
/* A U: a 3 x 3 block with a channel 2 wide down its middle, round at the bottom (open at the top). */
const pipe = (): Pt[][] => [[[0, 0], [0.5, 0], [0.5, 1.5], ...arcPts(1.5, 1.5, 1, 180 * D, 0), [2.5, 0], [3, 0], [3, 3], [0, 3]]];
/* A round post s across. */
const pillar = (s: number): Pt[][] => [arcPts(s / 2, s / 2, s / 2, 0, 360 * D).slice(0, -1)];
/* A round room 5 across: a band you roll around inside, open to the left and right. */
const RING_R = 2.5, RING_IN = 1.8, RING_GAP = Math.asin(0.75 / RING_IN);
const ringBand = (a0: number, a1: number): Pt[] => [...arcPts(2.5, 2.5, RING_R, a0, a1), ...arcPts(2.5, 2.5, RING_IN, a1, a0)];
const ring = (): Pt[][] => [ringBand(-Math.PI + RING_GAP, -RING_GAP), ringBand(RING_GAP, Math.PI - RING_GAP)];
/* one side of the round room: its top band alone (5 × 2) */
const ringHalf = (): Pt[][] => [ringBand(-Math.PI + RING_GAP, -RING_GAP)];
/* a single curved lane edge: a thin quarter band round the box's bottom right corner (3 × 3) */
const lane = (): Pt[][] => [[...arcPts(3, 3, 3, Math.PI, 1.5 * Math.PI), ...arcPts(3, 3, 2.6, 1.5 * Math.PI, Math.PI)]];

const P = (id: string, name: string, tip: string, w: number, h: number, rots: 1 | 2 | 4, build: () => Pt[][]): PieceDef => ({ id, name, tip, w, h, rots, build });
export const PIECE_LIST: PieceDef[] = [
  P('vex1', 'Round corner', 'A wall corner rounded on the outside. You roll around it.', 1, 1, 4, () => vex(1)),
  P('vex2', 'Round corner 2×2', 'A big rounded outside corner. You roll around it.', 2, 2, 4, () => vex(2)),
  P('vex3', 'Round corner 3×3', 'A wide rounded outside corner. You roll around it.', 3, 3, 4, () => vex(3)),
  P('cave1', 'Scooped corner', 'An inside corner scooped round. You roll along the curve.', 1, 1, 4, () => cave(1)),
  P('cave2', 'Scooped corner 2×2', 'A big scooped inside corner. You roll along the curve.', 2, 2, 4, () => cave(2)),
  P('cave3', 'Scooped corner 3×3', 'A wide scooped inside corner. You roll along the curve.', 3, 3, 4, () => cave(3)),
  P('end', 'Round wall end', 'Finishes a wall with a round end.', 1, 1, 4, roundEnd),
  P('cap2', 'Round wall 2×1', 'A short wall with round ends.', 2, 1, 2, () => capsule(2)),
  P('cap3', 'Round wall 3×1', 'A wall with round ends.', 3, 1, 2, () => capsule(3)),
  P('bump', 'Round bump', 'A half-round bump on a wall.', 2, 1, 4, bump),
  P('pipe', 'Half-pipe', 'A round-bottomed channel to roll in.', 3, 3, 4, pipe),
  P('pillar2', 'Round pillar 2×2', 'A round post. You glance off it.', 2, 2, 1, () => pillar(2)),
  P('pillar3', 'Round pillar 3×3', 'A big round post. You glance off it.', 3, 3, 1, () => pillar(3)),
  P('ring', 'Round room', 'A round room with two ways in. Roll around inside it.', 5, 5, 2, ring),
  P('ring1', 'Half round room', 'One side of the round room: a curved wall to roll round.', 5, 2, 4, ringHalf),
  P('lane3', 'Curved lane edge', 'A thin curved wall, a quarter turn. Line a lane with it.', 3, 3, 4, lane),
];
export const PIECES: Record<string, PieceDef> = Object.fromEntries(PIECE_LIST.map((p) => [p.id, p]));

/* a piece's size after `rot` quarter turns clockwise */
export function pieceSize(id: string, rot: number): { w: number; h: number } {
  const d = PIECES[id];
  if (!d) return { w: 1, h: 1 };
  return rot % 2 ? { w: d.h, h: d.w } : { w: d.w, h: d.h };
}
/* a turn as the piece has it (0 to rots - 1) */
export const normRot = (id: string, rot: number) => {
  const n = PIECES[id]?.rots ?? 1;
  return ((Math.round(rot) % n) + n) % n;
};

const geomCache = new Map<string, Pt[][]>();
/* A piece's solid polygons, turned `rot` quarter turns clockwise, inside [0, w] x [0, h] of its turned size. */
export function pieceGeom(id: string, rot: number): Pt[][] {
  const r = normRot(id, rot);
  const k = `${id}:${r}`;
  const hit = geomCache.get(k);
  if (hit) return hit;
  const d = PIECES[id];
  if (!d) return [];
  let polys = d.build().map(tidyPoly);
  let H = d.h, W = d.w;
  for (let i = 0; i < r; i++) {
    /* a quarter turn clockwise: (x, y) to (H - y, x); exact, since H is whole and the points are snapped */
    polys = polys.map((poly) => poly.map(([x, y]) => [H - y, x] as Pt));
    [W, H] = [H, W];
  }
  polys = polys.map(tidyPoly);
  geomCache.set(k, polys);
  return polys;
}

/* ---------- Areas and cells ---------- */

/* The area of a polygon inside the box [x0, x1] x [y0, y1] (Sutherland-Hodgman against each side; signed area, so
   a concave polygon's stray edges along the box cancel). */
function boxArea(poly: Pt[], x0: number, y0: number, x1: number, y1: number) {
  let pts = poly;
  const cut = (inside: (p: Pt) => boolean, cross: (a: Pt, b: Pt) => Pt) => {
    const out: Pt[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(cross(a, b));
    }
    pts = out;
  };
  const atX = (x: number) => (a: Pt, b: Pt): Pt => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atY = (y: number) => (a: Pt, b: Pt): Pt => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  cut((p) => p[0] >= x0, atX(x0));
  if (pts.length) cut((p) => p[0] <= x1, atX(x1));
  if (pts.length) cut((p) => p[1] >= y0, atY(y0));
  if (pts.length) cut((p) => p[1] <= y1, atY(y1));
  return pts.length < 3 ? 0 : Math.abs(area2(pts)) / 2;
}

const coverCache = new Map<string, Uint8Array>();
/* Each cell a turned piece covers (row by row over its turned size): 0 open, 1 part wall, 2 all wall. */
export function pieceCover(id: string, rot: number): Uint8Array {
  const r = normRot(id, rot);
  const k = `${id}:${r}`;
  const hit = coverCache.get(k);
  if (hit) return hit;
  const { w, h } = pieceSize(id, r);
  const out = new Uint8Array(w * h);
  const polys = pieceGeom(id, r);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = polys.reduce((s, poly) => s + boxArea(poly, x, y, x + 1, y + 1), 0);
    out[y * w + x] = a > 1 - 1e-4 ? 2 : a > 1e-4 ? 1 : 0;
  }
  coverCache.set(k, out);
  return out;
}

const sigCache = new Map<string, string>();
/* a turned piece's fingerprint: how much of each quarter-cell is wall (to find the turn a mirrored piece matches) */
function signature(id: string, rot: number, flip: 'x' | 'y' | null) {
  const k = `${id}:${normRot(id, rot)}:${flip}`;
  const hit = sigCache.get(k);
  if (hit) return hit;
  const { w, h } = pieceSize(id, rot);
  const polys = pieceGeom(id, rot);
  const n = 4, cols = w * n, rows = h * n, cells: number[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const si = flip === 'x' ? cols - 1 - i : i, sj = flip === 'y' ? rows - 1 - j : j;
    cells.push(Math.round(polys.reduce((s, poly) => s + boxArea(poly, si / n, sj / n, (si + 1) / n, (sj + 1) / n), 0) * n * n * 100));
  }
  const s = `${w}x${h}:${cells.join(',')}`;
  sigCache.set(k, s);
  return s;
}
/* The turn of a piece that matches it mirrored left-right ('x') or top-bottom ('y'). */
export function flipRot(id: string, rot: number, axis: 'x' | 'y'): number {
  const want = signature(id, rot, axis);
  const n = PIECES[id]?.rots ?? 1;
  for (let r = 0; r < n; r++) if (signature(id, r, null) === want) return r;
  return normRot(id, rot);
}

/* ---------- MapDef.shapes: pieces by their top-left cell, "x,y" → "id:rot" or "id:rot:material" ---------- */

const MATS = ['rubber', 'cushion', 'sticky', 'slick', 'metal', 'bouncy'];
interface ShapeVal { id: string; rot: number; mat?: string }
export function parseShapeVal(v: unknown): ShapeVal | null {
  if (typeof v !== 'string') return null;
  const [id, r, mat] = v.split(':');
  if (!PIECES[id] || !/^\d$/.test(r ?? '')) return null;
  return { id, rot: normRot(id, Number(r)), mat: mat && MATS.includes(mat) ? mat : undefined };
}
export const shapeVal = (s: ShapeVal) => `${s.id}:${normRot(s.id, s.rot)}${s.mat ? `:${s.mat}` : ''}`;
/* MapDef.shapes as saved: known pieces by valid keys, at most 2000 */
export function cleanShapes(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, s] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{1,4},\d{1,4}$/.test(k)) continue;
    const p = parseShapeVal(s);
    if (!p || ++n > 2000) continue;
    out[k] = shapeVal(p);
  }
  return Object.keys(out).length ? out : undefined;
}

/* A piece placed on a map: where, its size, its solid polygons on the map and the cells it covers. */
export interface PlacedPiece { x: number; y: number; w: number; h: number; id: string; rot: number; mat?: string; polys: Pt[][]; cover: Uint8Array }
/* The pieces of MapDef.shapes that fit the map, in order; one that overlaps an earlier one's wall is left out. */
export function placePieces(shapes: Record<string, string> | undefined, mw: number, mh: number): PlacedPiece[] {
  if (!shapes) return [];
  const taken = new Uint8Array(mw * mh);
  const out: PlacedPiece[] = [];
  for (const [k, v] of Object.entries(shapes)) {
    const s = parseShapeVal(v);
    const [x, y] = k.split(',').map(Number);
    if (!s || !(x >= 0 && y >= 0)) continue;
    const { w, h } = pieceSize(s.id, s.rot);
    if (x + w > mw || y + h > mh) continue;
    const cover = pieceCover(s.id, s.rot);
    let clash = false;
    for (let j = 0; j < h && !clash; j++) for (let i = 0; i < w; i++) if (cover[j * w + i] && taken[(y + j) * mw + x + i]) { clash = true; break; }
    if (clash) continue;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (cover[j * w + i]) taken[(y + j) * mw + x + i] = 1;
    out.push({ x, y, w, h, id: s.id, rot: s.rot, mat: s.mat, cover, polys: pieceGeom(s.id, s.rot).map((poly) => poly.map(([px, py]) => [px + x, py + y] as Pt)) });
  }
  return out;
}

/* ---------- Drawn walls (MapDef.drawn) ---------- */

/* An entry of MapDef.drawn. The first ones were polylines ({ pts, closed }: a closed shape is solid, an open one a line
   you bounce off either side) and stay exactly so; the CAD tools add paths, primitives, groups and modifiers (cad.ts). */
export type DrawnWall = CadNode;
const DRAWN_MAX_PTS = 64;
export const DRAWN_MAX = 100;
const DRAWN_MIN_SEG = 0.1;
/* drawn points are kept to 1/256 of a tile (coarser, and a smoothed curve gets kinks a ball would catch on) */
const snapDrawn = (v: number) => Math.round(v * 256) / 256;

/* do segments ab and cd touch or cross? */
function segsMeet(a: Pt, b: Pt, c: Pt, d: Pt) {
  const o = (p: Pt, q: Pt, r: Pt) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const on = (p: Pt, q: Pt, r: Pt) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && on(a, b, c)) || (o2 === 0 && on(a, b, d)) || (o3 === 0 && on(c, d, a)) || (o4 === 0 && on(c, d, b));
}

/* does segment ab touch the box [x0, x1] x [y0, y1]? (Liang-Barsky) */
function segTouchesBox(a: Pt, b: Pt, x0: number, y0: number, x1: number, y1: number) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return clip(-dx, a[0] - x0) && clip(dx, x1 - a[0]) && clip(-dy, a[1] - y0) && clip(dy, y1 - a[1]);
}

/* The cells a drawn wall covers (y * w + x): every cell its line touches and, for a closed shape, every cell inside.
   Bots, map checks and quality treat them as wall, so nothing paths through a drawn wall. */
export function drawnCells(d: { pts?: Pt[]; closed?: boolean; holes?: Pt[][]; cad?: boolean }, w: number, h: number): number[] {
  if (d.cad) return cadCells(d as FlatWall, w, h);
  if (!Array.isArray(d.pts)) return [];
  const n = d.pts.length;
  if (n < 2) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of d.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const out: number[] = [];
  const segs = d.closed ? n : n - 1;
  const pts = d.pts;
  for (let y = Math.max(0, Math.floor(y0) - 1); y <= Math.min(h - 1, Math.floor(y1)); y++) {
    for (let x = Math.max(0, Math.floor(x0) - 1); x <= Math.min(w - 1, Math.floor(x1)); x++) {
      let hit = d.closed && boxArea(pts, x, y, x + 1, y + 1) > 1e-6;
      for (let i = 0; i < segs && !hit; i++) hit = segTouchesBox(pts[i], pts[(i + 1) % n], x, y, x + 1, y + 1);
      if (hit) out.push(y * w + x);
    }
  }
  return out;
}

/* Why a drawn wall can't go on this map, or null when it can. `tiles` checks it covers no flag, spawn or end zone. */
export function drawnProblem(d: DrawnWall, w: number, h: number, tiles?: string[]): string | null {
  if (d && typeof d === 'object' && isCad(d)) return cadProblem(d, w, h, tiles);
  return polyProblem(d, w, h, tiles);
}
/* an old-style drawn wall: a polyline of at most DRAWN_MAX_PTS points */
function polyProblem(d: DrawnWall, w: number, h: number, tiles?: string[]): string | null {
  if (!d || !Array.isArray(d.pts)) return 'Not a shape.';
  const n = d.pts.length;
  if (n < (d.closed ? 3 : 2)) return d.closed ? 'A shape needs at least 3 points.' : 'A line needs at least 2 points.';
  if (n > DRAWN_MAX_PTS) return `Too many points (${DRAWN_MAX_PTS} at most).`;
  const pts = d.pts;
  for (const p of pts) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return 'Not a shape.';
    if (p[0] < 0 || p[1] < 0 || p[0] > w || p[1] > h) return 'It goes past the edge of the map.';
  }
  const segs = d.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < DRAWN_MIN_SEG) return 'Two points are too close together.';
  }
  for (let i = 0; i < segs; i++) for (let j = i + 1; j < segs; j++) {
    /* neighbours share a point; the first and last do too on a closed shape */
    if (j === i + 1 || (d.closed && i === 0 && j === segs - 1)) continue;
    if (segsMeet(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return 'It crosses itself.';
  }
  if (d.closed && Math.abs(area2(pts)) / 2 < 0.05) return 'The shape is too thin.';
  if (tiles) {
    for (const k of drawnCells(d, w, h)) {
      const c = tiles[(k / w) | 0]?.[k % w];
      if (c && 'RBYrb[]'.includes(c)) return 'It covers a flag, spawn or end zone.';
    }
  }
  return null;
}

/* MapDef.drawn as saved: valid shapes only (snapped, at most DRAWN_MAX), each checked against the map. */
export function cleanDrawn(v: unknown, tiles?: string[]): DrawnWall[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const h = tiles?.length ?? 1000, w = tiles ? Math.max(0, ...tiles.map((r) => r.length)) : 1000;
  const out: DrawnWall[] = [];
  /* CAD shapes share a budget of nodes and of flattened points per map (old drawn walls keep their own limits) */
  const nodes = { n: 0 };
  let flat = 0;
  for (const raw of v.slice(0, DRAWN_MAX)) {
    if (!raw || typeof raw !== 'object') continue;
    if (isCad(raw as DrawnWall)) {
      const c = cleanCad(raw, cleanStyle, nodes);
      if (!c || cadProblem(c, w, h, tiles)) continue;
      const n = wallPts(resolveNode(c, { w, h }));
      if (flat + n > CAD_MAP_PTS) continue;
      flat += n;
      out.push(c);
      continue;
    }
    if (!Array.isArray((raw as DrawnWall).pts)) continue;
    const r = raw as DrawnWall & { pts: Pt[] };
    const d: DrawnWall = { pts: r.pts.slice(0, DRAWN_MAX_PTS + 1).map((p) => [snapDrawn(Number(p?.[0])), snapDrawn(Number(p?.[1]))] as Pt) };
    if (r.closed) d.closed = true;
    if (r.mat && MATS.includes(r.mat)) d.mat = r.mat;
    const st = cleanStyle(r.style);
    if (st) d.style = st;
    /* the editor's own notes on it (outliner name, lock, hide) */
    const nm = cleanCad({ pts: [], name: r.name }, cleanStyle)?.name;
    if (nm) d.name = nm;
    if (r.lock) d.lock = 1;
    if (r.hide) d.hide = 1;
    if (!drawnProblem(d, w, h, tiles)) out.push(d);
  }
  return out.length ? out : undefined;
}

/* Why a CAD shape can't go on this map, or null: its structure, then what it resolves to (cad.ts wallsProblem). */
function cadProblem(d: DrawnWall, w: number, h: number, tiles?: string[]): string | null {
  const c = cleanCad(d, cleanStyle);
  if (!c) return 'Not a shape.';
  if (nodeCount(c) > CAD_MAX_NODES) return `Too many parts (${CAD_MAX_NODES} at most).`;
  if (Array.isArray(c.pts)) {
    const why = polyProblem({ pts: c.pts, closed: c.closed }, w, h);
    if (why) return why;
  }
  return wallsProblem(resolveNode(c, { w, h }), w, h, tiles);
}
/* The walls MapDef.drawn resolves to, for one map or layer of w × h: valid entries only, in order, at most DRAWN_MAX,
   CAD shapes within the map's point budget. An old drawn wall is a wall with the very points it had. */
export function resolveDrawn(list: DrawnWall[] | undefined, w: number, h: number): FlatWall[] {
  if (!Array.isArray(list)) return [];
  const out: FlatWall[] = [];
  let flat = 0;
  list.slice(0, DRAWN_MAX).forEach((d, i) => {
    if (!d || typeof d !== 'object' || drawnProblem(d, w, h)) return;
    const ws = resolveNode(d, { w, h }, i);
    if (isCad(d)) {
      const n = wallPts(ws);
      if (flat + n > CAD_MAP_PTS) return;
      flat += n;
    }
    out.push(...ws);
  });
  return out;
}
/* flattened points of the map's CAD shapes, against CAD_MAP_PTS */
export function cadBudget(list: DrawnWall[] | undefined, w: number, h: number): number {
  return (list ?? []).reduce((s, d) => s + (d && typeof d === 'object' && isCad(d) ? wallPts(resolveNode(d, { w, h })) : 0), 0);
}


/* big: the pattern spans several tiles, so a block of styled wall reads as one surface */
export const WALL_TEXTURES = [
  { id: 'brick', name: 'Brick' },
  { id: 'stone', name: 'Stone blocks' },
  { id: 'metal', name: 'Metal panels' },
  { id: 'hedge', name: 'Hedge' },
  { id: 'ice', name: 'Ice' },
  { id: 'wood', name: 'Wood' },
  { id: 'slab', name: 'Big slabs', big: true },
  { id: 'marble', name: 'Marble', big: true },
] as const;
/* w: the trim's width into the wall (tiles), as drawn unless a trim sets its own; c: its colour unless set */
export const WALL_TRIMS = [
  { id: 'bevel', name: 'Bevel', w: 0.2, c: '' },
  { id: 'rivets', name: 'Rivets', w: 0.25, c: '#c9ced6' },
  { id: 'stripe', name: 'Stripe', w: 0.19, c: '#e2b347' },
  { id: 'neon', name: 'Neon strip', w: 0.1, c: '#5ef2ff' },
  { id: 'rail', name: 'Metal rail', w: 0.16, c: '#aab4c3' },
  { id: 'hazard', name: 'Hazard stripes', w: 0.2, c: '#f5c518' },
  { id: 'moss', name: 'Grass edge', w: 0.18, c: '#5fae3e' },
  { id: 'brickcap', name: 'Brick cap', w: 0.22, c: '#a8553a' },
  { id: 'glow', name: 'Glow line', w: 0.08, c: '#fff1a8' },
  { id: 'rope', name: 'Rope', w: 0.12, c: '#c49a5a' },
  { id: 'studs', name: 'Studs', w: 0.2, c: '#d9dee6' },
  { id: 'pipe', name: 'Pipe', w: 0.16, c: '#7d8a99' },
  { id: 'gold', name: 'Gold trim', w: 0.12, c: '#e6b84a' },
] as const;
export type WallTex = (typeof WALL_TEXTURES)[number]['id'];
export type WallTrim = (typeof WALL_TRIMS)[number]['id'];
const TEX_IDS: readonly string[] = WALL_TEXTURES.map((t) => t.id);
const TRIM_IDS: readonly string[] = WALL_TRIMS.map((t) => t.id);

/* A trim as a style writes it: "id", "id:width", "id:width:colour", "id::colour" or "id:::sides" (colour "#rrggbb",
   or "t": tinted by the team whose half it's on; sides: which edges get it, by TRIM_SIDES, all of them when left out). */
export type TrimSides = 'o' | 'i' | 'n' | 's' | 'e' | 'w';
/* o: a shape's outside only, i: its holes only; n s e w: edges facing up, down, right or left (within 45°) */
export const TRIM_SIDES: [TrimSides | 'all', string][] = [['all', 'All around'], ['o', 'Outer only'], ['i', 'Inner only (holes)'], ['n', 'Top'], ['s', 'Bottom'], ['w', 'Left'], ['e', 'Right']];
export interface TrimSpec { id: WallTrim; w?: number; c?: string; on?: TrimSides }
export function parseTrim(v: unknown): TrimSpec | null {
  if (typeof v !== 'string') return null;
  const [id, w, c, on] = v.split(':');
  if (!TRIM_IDS.includes(id)) return null;
  const o: TrimSpec = { id: id as WallTrim };
  const n = Number(w);
  if (w && Number.isFinite(n) && n >= 0.02 && n <= 0.6) o.w = Math.round(n * 100) / 100;
  if (c && (/^#[0-9a-f]{6}$/i.test(c) || c === 't')) o.c = c.toLowerCase();
  if (on && 'oinsew'.includes(on) && on.length === 1) o.on = on as TrimSides;
  return o;
}
export const trimStr = (t: TrimSpec | null | undefined): string | undefined => {
  if (!t || !TRIM_IDS.includes(t.id)) return undefined;
  const parts = [t.id, t.w !== undefined ? String(t.w) : '', t.c ?? '', t.on ?? ''];
  while (parts.length > 1 && !parts[parts.length - 1]) parts.pop();
  return parts.join(':');
};
/* does an edge from a to b (the wall on its right) get a trim with these sides? (hole: it's on a hole's ring) */
export function trimOnEdge(on: TrimSides | undefined, a: Pt, b: Pt, hole: boolean): boolean {
  if (!on) return true;
  if (on === 'o') return !hole;
  if (on === 'i') return hole;
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, ox = dy / l, oy = -dx / l;
  return on === 'n' ? oy <= -Math.SQRT1_2 + 1e-9 : on === 's' ? oy >= Math.SQRT1_2 - 1e-9 : on === 'e' ? ox >= Math.SQRT1_2 - 1e-9 : ox <= -Math.SQRT1_2 + 1e-9;
}
/* a tile wall's sides, for trims of their own: n e s w, and d its slope (a corner tile's, a piece's curve) */
export type WallSide = 'n' | 'e' | 's' | 'w' | 'd';
const WALL_SIDES: readonly WallSide[] = ['n', 'e', 's', 'w', 'd'];
/* A style: texture, trim (with its width and colour), and trims of the cell's own sides (null: no trim on that side).
   Written "texture+trim|n=trim|s=-": old styles ("brick", "slab+rivets", "+bevel") read as before. */
export function parseStyle(v: unknown): { tex?: WallTex; trim?: WallTrim; spec?: TrimSpec; edges?: Partial<Record<WallSide, TrimSpec | null>> } {
  if (typeof v !== 'string') return {};
  const [main, ...sides] = v.split('|');
  const [a, b] = main.split('+');
  const spec = parseTrim(b ?? '');
  const out: ReturnType<typeof parseStyle> = { tex: TEX_IDS.includes(a) ? (a as WallTex) : undefined, trim: spec?.id };
  if (spec) out.spec = spec;
  for (const sd of sides) {
    const m = /^([neswd])=(.*)$/.exec(sd);
    if (!m) continue;
    const t = m[2] === '-' ? null : parseTrim(m[2]);
    if (t === null && m[2] !== '-') continue;
    (out.edges ??= {})[m[1] as WallSide] = t;
  }
  return out;
}
/* a style as saved (undefined: nothing); trim is an id or a whole trim ("neon:0.1:#ff4fa0") */
export const styleStr = (tex?: string, trim?: string, edges?: Partial<Record<WallSide, TrimSpec | string | null>>): string | undefined => {
  const t = trimStr(parseTrim(trim ?? ''));
  let e = '';
  for (const sd of WALL_SIDES) {
    const x = edges?.[sd];
    if (x === undefined) continue;
    const ts = x === null ? '-' : trimStr(typeof x === 'string' ? parseTrim(x) : x);
    if (ts) e += `|${sd}=${ts}`;
  }
  const head = tex || t ? `${tex && TEX_IDS.includes(tex) ? tex : ''}${t ? `+${t}` : ''}` : '';
  return head || e ? head + e : undefined;
};
export const cleanStyle = (v: unknown) => {
  const s = parseStyle(v);
  return styleStr(s.tex, trimStr(s.spec), s.edges);
};
/* a style with its sides turned or mirrored along with its cell (a clip turned, a symmetric paint) */
export function turnStyle(v: string, t: 'cw' | 'ccw' | 'fx' | 'fy'): string {
  const s = parseStyle(v);
  if (!s.edges) return v;
  const map: Record<string, Record<WallSide, WallSide>> = {
    cw: { n: 'e', e: 's', s: 'w', w: 'n', d: 'd' }, ccw: { n: 'w', w: 's', s: 'e', e: 'n', d: 'd' },
    fx: { n: 'n', s: 's', e: 'w', w: 'e', d: 'd' }, fy: { n: 's', s: 'n', e: 'e', w: 'w', d: 'd' },
  };
  const edges: Partial<Record<WallSide, TrimSpec | null>> = {};
  for (const [k, x] of Object.entries(s.edges)) edges[map[t][k as WallSide]] = x;
  return styleStr(s.tex, trimStr(s.spec), edges) ?? v;
}
/* MapDef.wallStyle as saved: known styles by valid keys */
export function cleanWallStyle(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, s] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{1,4},\d{1,4}$/.test(k)) continue;
    const c = cleanStyle(s);
    if (c) out[k] = c;
  }
  return Object.keys(out).length ? out : undefined;
}
