/* CAD walls: the shapes a map maker builds in the Draw wall tool (MapDef.drawn, each entry a CadNode). Paths of lines,
   cubic Béziers and circular arcs; parametric primitives (rectangles, circles, stars, spirals...); boolean groups
   (union, subtract, intersect, exclude) kept live; modifiers (offset, outline, fillet, chamfer, smooth, simplify,
   mirror, linear and radial arrays); and per-shape play: material, one-way, deadly, ghost.

   Everything resolves to flat walls (FlatWall: a polygon with holes, or an open line) that physics, the grid, bots,
   the renderer and the editor share. The server and every client resolve the same JSON to the same points, bit for
   bit: this file only uses + - * / and sqrt (exactly rounded by IEEE 754 in every engine), its own sine, cosine and
   arctangent (dsin, dcos, datan2 below, never Math.sin), and Clipper's integer booleans. Points land on a 1/1024 tile
   grid.

   Old drawn walls ({ pts, closed }) are left exactly as they were: they resolve to themselves. */
import ClipperLib from 'clipper-lib';

export type Pt = [number, number];
/* (ice: next to no grip along it, shared/contraptions.ts ICE_FRICTION; drawn walls and contraptions only, no tile has it) */
export type Mat = 'rubber' | 'cushion' | 'sticky' | 'slick' | 'ice' | 'metal' | 'bouncy';
export const CAD_MATS: readonly Mat[] = ['rubber', 'cushion', 'sticky', 'slick', 'ice', 'metal', 'bouncy'];

/* ---------- the data format ----------
   A path is a list of commands, SVG-like but absolute and with circular arcs by bulge (as CAD files keep them):
     ['M', x, y]                      start a subpath
     ['L', x, y]                      straight to (x, y)
     ['C', x1, y1, x2, y2, x, y]      cubic Bézier to (x, y) with handles (x1, y1) and (x2, y2)
     ['A', x, y, b]                   circular arc to (x, y); b = tan(sweep / 4), > 0 turns clockwise on screen
     ['Z']                            close the subpath (a closed subpath is solid; an open one is a line)
   Several closed subpaths fill even-odd: a subpath inside another is a hole. */
export type PathCmd = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['A', number, number, number] | ['Z'];

export type PrimKind = 'rect' | 'circle' | 'ellipse' | 'ngon' | 'star' | 'ring' | 'capsule' | 'arcband' | 'tri' | 'spiral'
  | 'arc' | 'scurve' | 'wave' | 'zigzag' | 'qpipe' | 'funnel' | 'chevron' | 'cross' | 'lwall' | 'twall' | 'tear' | 'heart' | 'bolt' | 'hexes' | 'gear' | 'arrow' | 'gapring';
/* A primitive, centred on (x, y) and turned rot degrees clockwise:
     rect      w × h, corner radius cr          circle    radius r            ellipse   w × h
     ngon      n sides, radius r, corners cr    star      n points, radius r, inner radius ir × r, corners cr
     ring      radius r, wall t thick           capsule   w long, h thick (round ends)
     arcband   radius r (middle of the band), t thick, a degrees of arc (centred on rot; 0° points right)
     tri       radius r, corners cr (a rounded triangle)
     spiral    n turns from radius ir × r out to r, t thick (0: a line)
   CAD round 2 (wall pieces, all parametric; t is a wall's thickness, e 1 flat ends instead of round ones):
     arc       an open arc wall round (x, y): middle radius r, t thick, from s degrees (0° points right, clockwise
               on screen) through a degrees (360: a full ring)
     scurve    an S of two arcs, w long, h across          wave      n half waves along w, h from crest to trough
     zigzag    n straight legs along w, h high, round joints
     qpipe     a w × h block with a scoop of radius r out of its top right, a floor t thick under the scoop
     funnel    two walls closing from w wide to a gap g, h long        chevron   a V w wide, h high
     cross     two walls crossing, w by h                  lwall, twall   an L and a T, w by h, round joints
     tear      a teardrop: a round end of radius r, h long, its point up
     heart     w × h                                       bolt      a lightning bolt w × h, corners cr
     hexes     hexagons of radius r in n rings round one, g apart, corners cr
     gear      n teeth from the root (ir × r) out to r, a hole of radius g (0: none)
     arrow     w long, its head h wide, its shaft t thick, corners cr
     gapring   a ring of radius r, t thick, cut by n gaps g wide
   cc: each corner's own radius (rect, ngon, tri, star; the corner's index in order), over cr */
export interface Prim {
  k: PrimKind; x: number; y: number; w?: number; h?: number; r?: number; n?: number; ir?: number; t?: number; a?: number; cr?: number; rot?: number;
  s?: number; e?: number; g?: number; cc?: number[];
}

/* Modifiers, applied in order:
     offset d     grow (d > 0) or shrink by d tiles, round corners; a line grows into a round-ended wall
     outline t    a solid shape becomes a wall ring t thick (inside its edge); a line becomes a wall t thick
     fillet r     round every sharp corner by r; per: [corner, radius] pairs override single corners (0: keep sharp)
     chamfer d    cut every sharp corner d back along each side
     smooth n     n rounds of corner cutting (Chaikin)
     simplify e   drop points within e tiles of the shape
     mirror ax    copies across the map's middle: 'x' left-right, 'y' top-bottom, 'xy' both (four), 'r' turned 180°
     array n      n copies, each (dx, dy) from the last
     radial n     n copies turned about (cx, cy), spread over a degrees (360: all the way round)
   fillet fit 1: each corner exactly radius r, a true arc tangent to both edges, shrunk only as far as the edges need
   (the corner radius tool writes these); sq 1: a smooth (squircle) corner instead of an arc. */
export type Mod =
  | { k: 'offset'; d: number }
  | { k: 'outline'; t: number }
  | { k: 'fillet'; r: number; per?: [number, number][]; fit?: 1; sq?: 1 }
  | { k: 'chamfer'; d: number }
  | { k: 'smooth'; n: number }
  | { k: 'simplify'; e: number }
  | { k: 'mirror'; ax: 'x' | 'y' | 'xy' | 'r' }
  | { k: 'array'; n: number; dx: number; dy: number }
  | { k: 'radial'; n: number; cx: number; cy: number; a?: number };
export type BoolOp = 'union' | 'sub' | 'and' | 'xor' | 'clip';

/* One entry of MapDef.drawn (or a child of a group). Its shape comes from exactly one of pts (an old drawn wall: a
   polyline, kept as it was), path, prim or kids (a group: a boolean group with op, a plain group without). */
export interface CadNode {
  pts?: Pt[];
  closed?: boolean;
  path?: PathCmd[];
  /* path node kinds, one letter per anchor (editing only): c corner, s smooth, y symmetric */
  nt?: string;
  /* per-segment material along a path: one entry per command (0 or missing: the shape's own) */
  em?: (Mat | 0)[];
  /* per-segment trim along a path (looks only): one entry per command, a trim as wall styles write one ("neon:0.2:#ff4fa0",
     "-" none; 0 or missing: the shape's own) */
  et?: (string | 0)[];
  /* closed subpaths fill nonzero (overlapping parts join) instead of even-odd (a part inside another is a hole) */
  nz?: 1;
  prim?: Prim;
  kids?: CadNode[];
  op?: BoolOp;
  mods?: Mod[];
  mat?: Mat;
  style?: string;
  /* one-way line: you may cross toward its right (1) or left (-1), walking along it from its start */
  ow?: 1 | -1;
  /* touching it pops you, like a spike */
  deadly?: 1;
  /* looks only: no collision, nothing on the grid */
  ghost?: 1;
  /* editor only */
  name?: string;
  /* text as walls (the editor's Text sheet): what was typed and in which font, so it can be rebuilt. The walls are the
     node's own path; this never changes them.
     m: the turn, stretch, skew or flip given to it since it was built (a, b, c, d: x' = a x + c y, y' = b x + d y), so a
     rebuild after changing the words or font keeps it */
  text?: { s: string; f: string; z: number; ls?: number; lh?: number; al?: 'l' | 'c' | 'r'; t?: number; o?: 1; b?: number; m?: [number, number, number, number] };
  lock?: 1;
  hide?: 1;
  /* movable (shared/movable.ts; top-level ground shapes only): not a wall but a prop balls push, by weight (1 light,
     2 normal, 3 heavy). Missing: fixed, a wall as before. */
  mov?: 1 | 2 | 3;
}

/* What a node resolves to, for everyone else: a closed wall (pts its outside, holes inside it, each a closed ring:
   the outside clockwise and holes the other way when it has holes) or an open line. */
export interface FlatWall {
  pts: Pt[];
  closed?: boolean;
  holes?: Pt[][];
  mat?: Mat;
  style?: string;
  /* per-edge material along pts (edge i runs from pts[i]), when a path set some */
  em?: (Mat | 0)[];
  /* per-edge trims along pts, when a path set some (looks only) */
  et?: (string | 0)[];
  ow?: 1 | -1;
  deadly?: boolean;
  ghost?: boolean;
  /* from a CAD node (not an old drawn wall), and which top-level entry */
  cad?: boolean;
  src?: number;
}

/* ---------- limits ---------- */
const CAD_GRID = 1024;
/* flattened points per shape, and per map (each layer has its own) */
export const CAD_MAX_PTS = 512;
export const CAD_MAP_PTS = 4000;
export const CAD_MAX_NODES = 400;
export const CAD_MAX_DEPTH = 6;
export const CAD_MAX_CMDS = 600;
/* past this many points along the way, work stops early (the shape is refused for its size anyway): keeps a hostile
   map from costing the server much */
const WORK_PTS = CAD_MAX_PTS * 6;
/* how far a flattened curve may stray from the true one, in tiles */
const CAD_TOL = 0.004;
/* the most a flattened curve turns at one joint (radians, about 4.6°): tight curves get more points, so a ball rolling
   round them doesn't lose speed at the joints */
const CAD_MAX_TURN = 0.08;
/* flattened points closer than this merge (Box2D wants chain points well apart) */
const CAD_MIN_STEP = 0.02;
/* boolean slivers smaller than this go: area in tiles², width (2 × area / perimeter) in tiles */
const CAD_MIN_AREA = 0.02;
const CAD_MIN_WIDTH = 0.03;
/* a ball's diameter: gaps narrower than this between walls are flagged (editor check) */
const CAD_GAP = 0.95;

export const snapCad = (v: number) => Math.round(v * CAD_GRID) / CAD_GRID;
const snapB = (v: number) => Math.round(v * 65536) / 65536;
const snapDeg = (v: number) => Math.round(v * 100) / 100;

/* ---------- deterministic trigonometry (Taylor series after range reduction; only + - * /) ---------- */
const PI = 3.141592653589793;
const HALF_PI = 1.5707963267948966;
/* π/2 in two parts, so x - k·π/2 stays exact for the angles maps use */
const HP1 = 1.5707963267341256, HP2 = 6.077100506506192e-11;
function sinPoly(r: number) {
  const r2 = r * r;
  return r * (1 + r2 * (-1 / 6 + r2 * (1 / 120 + r2 * (-1 / 5040 + r2 * (1 / 362880 + r2 * (-1 / 39916800 + r2 * (1 / 6227020800 + r2 * (-1 / 1307674368000))))))));
}
function cosPoly(r: number) {
  const r2 = r * r;
  return 1 + r2 * (-1 / 2 + r2 * (1 / 24 + r2 * (-1 / 720 + r2 * (1 / 40320 + r2 * (-1 / 3628800 + r2 * (1 / 479001600 + r2 * (-1 / 87178291200 + r2 / 20922789888000)))))));
}
export function dsin(x: number) {
  const k = Math.round(x / HALF_PI), r = x - k * HP1 - k * HP2, q = ((k % 4) + 4) % 4;
  return q === 0 ? sinPoly(r) : q === 1 ? cosPoly(r) : q === 2 ? -sinPoly(r) : -cosPoly(r);
}
export function dcos(x: number) {
  const k = Math.round(x / HALF_PI), r = x - k * HP1 - k * HP2, q = ((k % 4) + 4) % 4;
  return q === 0 ? cosPoly(r) : q === 1 ? -sinPoly(r) : q === 2 ? -cosPoly(r) : sinPoly(r);
}
const TAN_PI_12 = 0.2679491924311227, SQRT3 = 1.7320508075688772;
function atanSmall(x: number) {
  /* |x| <= tan(π/12): the series converges fast */
  const x2 = x * x;
  let s = 0, p = x;
  for (let n = 0; n < 16; n++) {
    s += (n % 2 ? -p : p) / (2 * n + 1);
    p *= x2;
  }
  return s;
}
function datan(x: number): number {
  if (x !== x) return x;
  if (x < 0) return -datan(-x);
  if (x > 1) return HALF_PI - datan(1 / x);
  if (x > TAN_PI_12) return PI / 6 + atanSmall((x * SQRT3 - 1) / (x + SQRT3));
  return atanSmall(x);
}
export function datan2(y: number, x: number): number {
  if (x > 0) return datan(y / x);
  if (x < 0) return y >= 0 ? datan(y / x) + PI : datan(y / x) - PI;
  return y > 0 ? HALF_PI : y < 0 ? -HALF_PI : 0;
}
const dacos = (x: number) => datan2(Math.sqrt(Math.max(0, 1 - x * x)), x);
const dasin = (x: number) => datan2(x, Math.sqrt(Math.max(0, 1 - x * x)));
const dtan = (x: number) => dsin(x) / dcos(x);
const RAD = PI / 180;

/* Clipper's offsetting calls Math's trigonometry; for the length of one call it gets ours, so it rounds the same
   everywhere. (JavaScript runs one thing at a time, so nothing else sees the swap.) */
function detMath<T>(fn: () => T): T {
  const M = Math as unknown as Record<string, unknown>;
  const keep = { sin: M.sin, cos: M.cos, tan: M.tan, atan2: M.atan2, acos: M.acos, asin: M.asin };
  M.sin = dsin; M.cos = dcos; M.tan = dtan; M.atan2 = datan2; M.acos = dacos; M.asin = dasin;
  try { return fn(); } finally { Object.assign(M, keep); }
}

/* ---------- small geometry ---------- */
/* twice the signed area: positive when a ring winds clockwise on screen */
function ringArea2(r: Pt[]) {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}
const perimeter = (r: Pt[], closed = true) => {
  let s = 0;
  for (let i = 0; i < (closed ? r.length : r.length - 1); i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    s += Math.sqrt((b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]));
  }
  return s;
};
const sq = (a: Pt, b: Pt) => (b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]);
const qp = (x: number, y: number): Pt => [snapCad(x), snapCad(y)];
/* adds p unless it's within CAD_MIN_STEP of the last point */
function push(out: Pt[], p: Pt) {
  const l = out[out.length - 1];
  if (!l || sq(l, p) >= CAD_MIN_STEP * CAD_MIN_STEP) out.push(p);
}
/* a closed ring without its repeated end, or points too close to the first */
function closeRing(r: Pt[]) {
  while (r.length > 2 && sq(r[0], r[r.length - 1]) < CAD_MIN_STEP * CAD_MIN_STEP) r.pop();
  return r;
}

/* do segments ab and cd touch or cross? */
function segsMeet(a: Pt, b: Pt, c: Pt, d: Pt) {
  const o = (p: Pt, q: Pt, r: Pt) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const on = (p: Pt, q: Pt, r: Pt) => Math.min(p[0], q[0]) <= r[0] && r[0] <= Math.max(p[0], q[0]) && Math.min(p[1], q[1]) <= r[1] && r[1] <= Math.max(p[1], q[1]);
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && on(a, b, c)) || (o2 === 0 && on(a, b, d)) || (o3 === 0 && on(c, d, a)) || (o4 === 0 && on(c, d, b));
}
/* does a ring (closed) or line cross itself? Segments are bucketed on a coarse grid, so long shapes stay quick. */
export function selfCrosses(pts: Pt[], closed: boolean): boolean {
  const n = pts.length, segs = closed ? n : n - 1;
  if (segs < 3) return false;
  const B = 2;
  const cells = new Map<number, number[]>();
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const x0 = Math.floor(Math.min(a[0], b[0]) / B), x1 = Math.floor(Math.max(a[0], b[0]) / B);
    const y0 = Math.floor(Math.min(a[1], b[1]) / B), y1 = Math.floor(Math.max(a[1], b[1]) / B);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = (y + 1000) * 4096 + x + 1000;
      const list = cells.get(k);
      if (list) {
        for (const j of list) {
          if (j === i - 1 || (closed && j === 0 && i === segs - 1)) continue;
          if (segsMeet(pts[j], pts[(j + 1) % n], a, b)) return true;
        }
        list.push(i);
      } else cells.set(k, [i]);
    }
  }
  return false;
}

/* ---------- flattening paths ---------- */

/* the points of a circular arc from p to q with bulge b, p left out, q included (exactly) */
export function arcPoints(p: Pt, q: Pt, b: number): Pt[] {
  const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.sqrt(dx * dx + dy * dy);
  if (Math.abs(b) < 1e-6 || d < 1e-9) return [q];
  const th = 4 * datan(b);
  const c = d / 2, s = c * b, off = (s * s - c * c) / (2 * s);
  /* the unit normal toward a clockwise arc's middle, then the centre */
  const nx = dy / d, ny = -dx / d;
  const cx = (p[0] + q[0]) / 2 + nx * off, cy = (p[1] + q[1]) / 2 + ny * off;
  const r = Math.abs((c * c + s * s) / (2 * s));
  const step = Math.min(CAD_MAX_TURN, Math.sqrt((8 * CAD_TOL) / Math.max(r, 0.05)));
  const n = Math.max(Math.abs(th) > 0.3 ? 2 : 1, Math.min(128, Math.ceil(Math.abs(th) / step - 1e-9)));
  const vx = p[0] - cx, vy = p[1] - cy;
  const out: Pt[] = [];
  for (let k = 1; k < n; k++) {
    const a = (th * k) / n, co = dcos(a), si = dsin(a);
    out.push(qp(cx + vx * co - vy * si, cy + vx * si + vy * co));
  }
  out.push(qp(q[0], q[1]));
  return out;
}
/* the points of a cubic Bézier from p, p left out */
function bezierPoints(p: Pt, c1: Pt, c2: Pt, q: Pt): Pt[] {
  const ax = p[0] - 2 * c1[0] + c2[0], ay = p[1] - 2 * c1[1] + c2[1];
  const bx = c1[0] - 2 * c2[0] + q[0], by = c1[1] - 2 * c2[1] + q[1];
  const L = Math.sqrt(Math.max(ax * ax + ay * ay, bx * bx + by * by));
  /* how far it turns: the angles between its control legs (zero-length legs skipped) */
  const legs: Pt[] = [];
  for (const [u, v] of [[p, c1], [c1, c2], [c2, q]] as [Pt, Pt][]) if (sq(u, v) > 1e-12) legs.push([v[0] - u[0], v[1] - u[1]]);
  let turn = 0;
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = legs[i], b = legs[i + 1];
    turn += Math.abs(datan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]));
  }
  const n = Math.max(1, Math.min(96, Math.ceil(Math.max(Math.sqrt((3 * L) / (4 * CAD_TOL)), turn / CAD_MAX_TURN) - 1e-9)));
  const out: Pt[] = [];
  for (let k = 1; k < n; k++) {
    const t = k / n, u = 1 - t;
    const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
    out.push(qp(w0 * p[0] + w1 * c1[0] + w2 * c2[0] + w3 * q[0], w0 * p[1] + w1 * c1[1] + w2 * c2[1] + w3 * q[1]));
  }
  out.push(qp(q[0], q[1]));
  return out;
}

interface Sub { pts: Pt[]; closed: boolean; em?: (Mat | 0)[]; et?: (string | 0)[] }
/* A path's subpaths as points. em: the path's per-command materials, carried to each flattened edge (et: the same for
   trims). */
export function flattenPath(cmds: PathCmd[], em?: (Mat | 0)[], et?: (string | 0)[]): Sub[] {
  const out: Sub[] = [];
  let cur: Sub | null = null;
  let at: Pt = [0, 0];
  const edgeMat = (ci: number) => (em ? em[ci] || 0 : 0);
  const edgeTrim = (ci: number) => (et ? et[ci] || 0 : 0);
  const fresh = (p: Pt): Sub => ({ pts: [p], closed: false, em: em ? [] : undefined, ...(et ? { et: [] } : {}) });
  const end = () => {
    if (cur && cur.pts.length > 1) out.push(cur);
    cur = null;
  };
  let total = 0;
  const add = (pts: Pt[], ci: number) => {
    if ((total += pts.length) > WORK_PTS) return;
    if (!cur) cur = fresh(qp(at[0], at[1]));
    for (const p of pts) {
      const n = cur.pts.length;
      push(cur.pts, p);
      if (cur.em && cur.pts.length > n) cur.em.push(edgeMat(ci));
      if (cur.et && cur.pts.length > n) cur.et.push(edgeTrim(ci));
    }
  };
  cmds.forEach((c, ci) => {
    switch (c[0]) {
      case 'M':
        end();
        at = [c[1], c[2]];
        cur = fresh(qp(c[1], c[2]));
        break;
      case 'L': add([qp(c[1], c[2])], ci); at = [c[1], c[2]]; break;
      case 'C': add(bezierPoints(at, [c[1], c[2]], [c[3], c[4]], [c[5], c[6]]), ci); at = [c[5], c[6]]; break;
      case 'A': add(arcPoints(at, [c[1], c[2]], c[3]), ci); at = [c[1], c[2]]; break;
      case 'Z':
        if (cur) {
          const s = cur as Sub;
          /* the closing edge's material is the Z's; a point back on the start is dropped */
          if (s.pts.length > 1 && sq(s.pts[0], s.pts[s.pts.length - 1]) < CAD_MIN_STEP * CAD_MIN_STEP) {
            s.pts.pop();
            if (s.em) s.em.pop();
            if (s.et) s.et.pop();
          }
          if (s.em) s.em.push(edgeMat(ci));
          if (s.et) s.et.push(edgeTrim(ci));
          s.closed = s.pts.length >= 3;
          at = s.pts[0];
          end();
        }
        break;
    }
  });
  end();
  return out;
}

/* ---------- primitives as paths ---------- */

const rotAbout = (x: number, y: number, deg: number) => {
  if (!deg) return (p: Pt): Pt => p;
  const co = dcos(deg * RAD), si = dsin(deg * RAD);
  return (p: Pt): Pt => [x + (p[0] - x) * co - (p[1] - y) * si, y + (p[0] - x) * si + (p[1] - y) * co];
};
/* the path of a closed polygon with round corners (radius per corner, 0 sharp), as lines and arcs */
function roundedPoly(pts: Pt[], radius: (i: number) => number): PathCmd[] {
  const n = pts.length;
  const cmds: PathCmd[] = [];
  const corners = pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const r = radius(i);
    if (!(r > 0)) return null;
    const lin = Math.sqrt(sq(a, p)), lout = Math.sqrt(sq(p, b));
    const ux = (p[0] - a[0]) / lin, uy = (p[1] - a[1]) / lin, vx = (b[0] - p[0]) / lout, vy = (b[1] - p[1]) / lout;
    const cr = ux * vy - uy * vx, dt = ux * vx + uy * vy;
    if (Math.abs(cr) < 1e-9) return null;
    const t2 = Math.abs(cr) / (1 + dt);
    const t = Math.min(r * t2, 0.5 * Math.min(lin, lout) - 1e-6);
    const bulge = (t2 / (1 + Math.sqrt(1 + t2 * t2))) * Math.sign(cr);
    return { a: [p[0] - ux * t, p[1] - uy * t] as Pt, b: [p[0] + vx * t, p[1] + vy * t] as Pt, bulge };
  });
  for (let i = 0; i < n; i++) {
    const c = corners[i];
    const s: Pt = c ? c.a : pts[i];
    cmds.push(i === 0 ? ['M', snapCad(s[0]), snapCad(s[1])] : ['L', snapCad(s[0]), snapCad(s[1])]);
    if (c) cmds.push(['A', snapCad(c.b[0]), snapCad(c.b[1]), snapB(c.bulge)]);
  }
  cmds.push(['Z']);
  return cmds;
}
const polyPath = (pts: Pt[]): PathCmd[] => [...pts.map((p, i): PathCmd => [i ? 'L' : 'M', snapCad(p[0]), snapCad(p[1])]), ['Z']];
/* a full circle as two half arcs (bulge 1), starting at angle a0 */
const circlePath = (x: number, y: number, r: number, reverse = false): PathCmd[] => {
  const b = reverse ? -1 : 1;
  return [['M', snapCad(x + r), snapCad(y)], ['A', snapCad(x - r), snapCad(y), b], ['A', snapCad(x + r), snapCad(y), b], ['Z']];
};
const KAPPA = 0.5522847498307936;
function ellipsePath(x: number, y: number, rx: number, ry: number): PathCmd[] {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  const s = snapCad;
  return [
    ['M', s(x + rx), s(y)],
    ['C', s(x + rx), s(y + ky), s(x + kx), s(y + ry), s(x), s(y + ry)],
    ['C', s(x - kx), s(y + ry), s(x - rx), s(y + ky), s(x - rx), s(y)],
    ['C', s(x - rx), s(y - ky), s(x - kx), s(y - ry), s(x), s(y - ry)],
    ['C', s(x + kx), s(y - ry), s(x + rx), s(y - ky), s(x + rx), s(y)],
    ['Z'],
  ];
}
/* a smooth curve through points (Catmull-Rom, as cubic Béziers), open or closed */
export function curveThrough(pts: Pt[], closed: boolean): PathCmd[] {
  const n = pts.length;
  if (n < 2) return [];
  const at = (i: number) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const s = snapCad;
  const cmds: PathCmd[] = [['M', s(pts[0][0]), s(pts[0][1])]];
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    cmds.push(['C', s(p1[0] + (p2[0] - p0[0]) / 6), s(p1[1] + (p2[1] - p0[1]) / 6), s(p2[0] - (p3[0] - p1[0]) / 6), s(p2[1] - (p3[1] - p1[1]) / 6), s(p2[0]), s(p2[1])]);
  }
  if (closed) cmds.push(['Z']);
  return cmds;
}

/* ---------- thick walls along lines and arcs (the round 2 wall pieces) ---------- */

/* the heading at the start and at the end of a segment from p to q with bulge b (unit vectors) */
function segHeads(p: Pt, q: Pt, b: number): [Pt, Pt] {
  const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / d, uy = dy / d;
  if (!b) return [[ux, uy], [ux, uy]];
  /* half the sweep: cos and sin from the bulge (tan of a quarter of it) */
  const b2 = b * b, c = (1 - b2) / (1 + b2), s = (2 * b) / (1 + b2);
  return [[ux * c + uy * s, -ux * s + uy * c], [ux * c - uy * s, ux * s + uy * c]];
}
/* A wall t thick along a chain of lines and arcs through pts (bulges[i] from pts[i] to pts[i + 1], 0 a line; the chain
   turns smoothly at its joints), with round ends or flat ones. Each side is the chain moved t/2 along its normals: the
   same arcs, so it is exact. The outline runs clockwise. */
function strokePath(pts: Pt[], bulges: number[], t: number, flat: boolean): PathCmd[] {
  const h = t / 2, s = snapCad, n = bulges.length;
  if (n < 1) return [];
  const L: [Pt, Pt][] = [], R: [Pt, Pt][] = [];
  for (let i = 0; i < n; i++) {
    const [a, b] = segHeads(pts[i], pts[i + 1], bulges[i]);
    L.push([[pts[i][0] + a[1] * h, pts[i][1] - a[0] * h], [pts[i + 1][0] + b[1] * h, pts[i + 1][1] - b[0] * h]]);
    R.push([[pts[i][0] - a[1] * h, pts[i][1] + a[0] * h], [pts[i + 1][0] - b[1] * h, pts[i + 1][1] + b[0] * h]]);
  }
  const seg = (to: Pt, b: number): PathCmd => (b ? ['A', s(to[0]), s(to[1]), snapB(b)] : ['L', s(to[0]), s(to[1])]);
  const cmds: PathCmd[] = [['M', s(L[0][0][0]), s(L[0][0][1])]];
  for (let i = 0; i < n; i++) {
    if (i && sq(L[i][0], L[i - 1][1]) > 1e-12) cmds.push(seg(L[i][0], 0));
    cmds.push(seg(L[i][1], bulges[i]));
  }
  cmds.push(seg(R[n - 1][1], flat ? 0 : 1));
  for (let i = n - 1; i >= 0; i--) {
    if (i < n - 1 && sq(R[i][1], R[i + 1][0]) > 1e-12) cmds.push(seg(R[i][1], 0));
    cmds.push(seg(R[i][0], -bulges[i]));
  }
  if (!flat) cmds.push(seg(L[0][0], 1));
  cmds.push(['Z']);
  return cmds;
}
/* an arc wall round (x, y): middle radius r, t thick, from a0 through sweep (degrees), in pieces of 90° at most */
function arcWallPath(x: number, y: number, r: number, t: number, a0: number, sweep: number, flat: boolean): PathCmd[] {
  const k = Math.max(1, Math.ceil(sweep / 90 - 1e-9)), step = (sweep / k) * RAD;
  const pts: Pt[] = [];
  for (let j = 0; j <= k; j++) { const a = a0 * RAD + step * j; pts.push([x + r * dcos(a), y + r * dsin(a)]); }
  return strokePath(pts, [...Array(k)].map(() => dtan(step / 4)), t, flat);
}
/* a ring round (x, y): middle radius r, t thick */
const ringPath = (x: number, y: number, r: number, t: number): PathCmd[] => [...circlePath(x, y, r + t / 2), ...circlePath(x, y, Math.max(0.02, r - t / 2), true)];
/* straight walls with round ends through each run of points (overlaps join: these fill nonzero) */
const legsPath = (runs: Pt[][], t: number): PathCmd[] => runs.flatMap((run) => run.slice(1).flatMap((q, i) => strokePath([run[i], q], [0], t, false)));
/* kinds whose parts overlap and join (their closed subpaths fill nonzero) */
const NZ_KINDS: ReadonlySet<PrimKind> = new Set<PrimKind>(['zigzag', 'chevron', 'cross', 'lwall', 'twall', 'hexes']);
/* the heart's outline in a unit box (y down), clockwise */
const HEART: number[][] = [
  [0, -0.25],
  [0.05, -0.45, 0.25, -0.5, 0.38, -0.45], [0.55, -0.38, 0.55, -0.12, 0.45, 0.02], [0.35, 0.17, 0.1, 0.33, 0, 0.5],
  [-0.1, 0.33, -0.35, 0.17, -0.45, 0.02], [-0.55, -0.12, -0.55, -0.38, -0.38, -0.45], [-0.25, -0.5, -0.05, -0.45, 0, -0.25],
];
/* a lightning bolt in a unit box, clockwise */
const BOLT: Pt[] = [[0.08, -0.5], [0.42, -0.5], [0.12, -0.07], [0.38, -0.07], [-0.32, 0.5], [-0.06, 0.07], [-0.34, 0.07]];
/* The corners a primitive rounds (cr, cc), in its own order and turned as it is: a rectangle's from the top left
   clockwise, a polygon's and a star's from the top. Empty for kinds without corners to round. */
export function primCorners(p: Prim): Pt[] {
  const v = (k: keyof Prim) => primVal(p, k);
  const x = p.x, y = p.y;
  let pts: Pt[] = [];
  if (p.k === 'rect') {
    const w = Math.max(0.1, v('w')), h = Math.max(0.1, v('h'));
    pts = [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
  } else if (p.k === 'ngon' || p.k === 'tri' || p.k === 'star') {
    const star = p.k === 'star';
    const n = p.k === 'tri' ? 3 : Math.max(3, Math.min(64, Math.round(v('n'))));
    const r = Math.max(0.05, v('r')), ir = Math.max(0.05, Math.min(0.95, v('ir'))) * r;
    const k = star ? 2 * n : n;
    for (let i = 0; i < k; i++) {
      const a = -HALF_PI + (2 * PI * i) / k, rr = star && i % 2 ? ir : r;
      pts.push([x + rr * dcos(a), y + rr * dsin(a)]);
    }
  } else if (p.k === 'bolt' || p.k === 'arrow') {
    pts = polyOf(p);
  }
  const rot = v('rot');
  if (!rot) return pts;
  const f = rotAbout(x, y, rot);
  return pts.map(f);
}
/* the polygon of a bolt or an arrow, unturned */
function polyOf(p: Prim): Pt[] {
  const v = (k: keyof Prim) => primVal(p, k);
  if (p.k === 'bolt') { const w = Math.max(0.3, v('w')), h = Math.max(0.3, v('h')); return BOLT.map(([u, q]) => [p.x + u * w, p.y + q * h]); }
  const w = Math.max(0.6, v('w')), hh = Math.max(0.3, v('h')), t = Math.max(0.1, Math.min(hh - 0.05, v('t'))), L = Math.min(w * 0.45, hh * 0.9);
  const x = p.x, y = p.y;
  return [[x - w / 2, y - t / 2], [x + w / 2 - L, y - t / 2], [x + w / 2 - L, y - hh / 2], [x + w / 2, y], [x + w / 2 - L, y + hh / 2], [x + w / 2 - L, y + t / 2], [x - w / 2, y + t / 2]];
}

/* defaults per kind, for the editor and for missing numbers */
const PRIM_DEFAULTS: Record<PrimKind, Partial<Prim>> = {
  rect: { w: 4, h: 2, cr: 0 },
  circle: { r: 1.5 },
  ellipse: { w: 4, h: 2.5 },
  ngon: { n: 6, r: 1.5, cr: 0 },
  star: { n: 5, r: 2, ir: 0.45, cr: 0 },
  ring: { r: 2.5, t: 0.6 },
  capsule: { w: 4, h: 1 },
  arcband: { r: 3, t: 0.6, a: 120 },
  tri: { r: 1.6, cr: 0.35 },
  spiral: { r: 4, ir: 0.15, n: 2, t: 0.5 },
  arc: { r: 2.5, t: 0.5, s: 180, a: 180, e: 0 },
  scurve: { w: 6, h: 3, t: 0.5, e: 0 },
  wave: { w: 8, h: 1.5, n: 4, t: 0.4, e: 0 },
  zigzag: { w: 8, h: 2, n: 4, t: 0.4 },
  qpipe: { w: 1.5, h: 3, r: 1, t: 0.5 },
  funnel: { w: 6, h: 4, g: 1.5, t: 0.4 },
  chevron: { w: 4, h: 2.5, t: 0.5 },
  cross: { w: 4, h: 4, t: 0.6 },
  lwall: { w: 4, h: 4, t: 0.6 },
  twall: { w: 5, h: 3, t: 0.6 },
  tear: { r: 1.2, h: 4 },
  heart: { w: 4, h: 3.6 },
  bolt: { w: 3, h: 5, cr: 0 },
  hexes: { r: 1, n: 1, g: 0.3, cr: 0 },
  gear: { r: 2.5, n: 10, ir: 0.75, g: 0 },
  arrow: { w: 5, h: 2.5, t: 1, cr: 0 },
  gapring: { r: 3, t: 0.5, n: 4, g: 1.5, e: 1 },
};
export const PRIM_NAMES: Record<PrimKind, string> = {
  rect: 'Rectangle', circle: 'Circle', ellipse: 'Ellipse', ngon: 'Polygon', star: 'Star', ring: 'Ring', capsule: 'Capsule', arcband: 'Arc band', tri: 'Rounded triangle', spiral: 'Spiral',
  arc: 'Arc wall', scurve: 'S-curve', wave: 'Wave', zigzag: 'Zigzag', qpipe: 'Quarter pipe', funnel: 'Funnel', chevron: 'Chevron', cross: 'Cross', lwall: 'L wall', twall: 'T wall',
  tear: 'Teardrop', heart: 'Heart', bolt: 'Lightning bolt', hexes: 'Hex tiles', gear: 'Gear', arrow: 'Arrow', gapring: 'Ring with gaps',
};
const num = (v: number | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
export function primVal(p: Prim, key: keyof Prim): number {
  return num(p[key] as number | undefined, (PRIM_DEFAULTS[p.k][key] as number | undefined) ?? 0);
}

/* A primitive as a path (the same commands it flattens from, so converting it to a path changes nothing). */
export function primPath(p: Prim): PathCmd[] {
  const v = (k: keyof Prim) => primVal(p, k);
  const x = p.x, y = p.y, rot = v('rot');
  let cmds: PathCmd[];
  switch (p.k) {
    case 'rect': {
      const w = Math.max(0.1, v('w')), h = Math.max(0.1, v('h')), cr = Math.min(v('cr'), w / 2, h / 2);
      const cc = p.cc;
      cmds = roundedPoly([[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]], cc ? (i) => Math.min(cc[i] ?? cr, w / 2, h / 2) : () => cr);
      break;
    }
    case 'circle': cmds = circlePath(x, y, Math.max(0.05, v('r'))); break;
    case 'ellipse': cmds = ellipsePath(x, y, Math.max(0.05, v('w') / 2), Math.max(0.05, v('h') / 2)); break;
    case 'ngon':
    case 'tri':
    case 'star': {
      const star = p.k === 'star';
      const n = p.k === 'tri' ? 3 : Math.max(3, Math.min(64, Math.round(v('n'))));
      const r = Math.max(0.05, v('r')), ir = Math.max(0.05, Math.min(0.95, v('ir'))) * r;
      const pts: Pt[] = [];
      const k = star ? 2 * n : n;
      for (let i = 0; i < k; i++) {
        const a = -HALF_PI + (2 * PI * i) / k, rr = star && i % 2 ? ir : r;
        pts.push([x + rr * dcos(a), y + rr * dsin(a)]);
      }
      const cr = v('cr'), cc = p.cc;
      cmds = cc ? roundedPoly(pts, (i) => cc[i] ?? cr) : cr > 0 ? roundedPoly(pts, () => cr) : polyPath(pts);
      break;
    }
    case 'ring': {
      const r = Math.max(0.1, v('r')), t = Math.max(0.05, Math.min(r - 0.05, v('t')));
      cmds = [...circlePath(x, y, r), ...circlePath(x, y, r - t, true)];
      break;
    }
    case 'capsule': {
      const w = Math.max(0.2, v('w')), h = Math.max(0.1, Math.min(w, v('h'))), r = h / 2, s = snapCad;
      cmds = [['M', s(x - w / 2 + r), s(y - r)], ['L', s(x + w / 2 - r), s(y - r)], ['A', s(x + w / 2 - r), s(y + r), 1], ['L', s(x - w / 2 + r), s(y + r)], ['A', s(x - w / 2 + r), s(y - r), 1], ['Z']];
      break;
    }
    case 'arcband': {
      const r = Math.max(0.2, v('r')), t = Math.max(0.05, Math.min(2 * r - 0.1, v('t'))), a = Math.max(1, Math.min(359, v('a'))) * RAD;
      const ro = r + t / 2, ri = r - t / 2, a0 = -a / 2, a1 = a / 2, b = snapB(dtan(a / 4)), s = snapCad;
      cmds = [
        ['M', s(x + ro * dcos(a0)), s(y + ro * dsin(a0))],
        ['A', s(x + ro * dcos(a1)), s(y + ro * dsin(a1)), b],
        ['L', s(x + ri * dcos(a1)), s(y + ri * dsin(a1))],
        ['A', s(x + ri * dcos(a0)), s(y + ri * dsin(a0)), -b],
        ['Z'],
      ];
      break;
    }
    case 'spiral': {
      const r = Math.max(0.3, v('r')), r0 = Math.max(0, Math.min(0.9, v('ir'))) * r, turns = Math.max(0.25, Math.min(8, v('n'))), t = Math.max(0, v('t'));
      const per = 12, k = Math.max(3, Math.ceil(turns * per));
      const rad = (i: number) => r0 + ((r - r0) * i) / k;
      const ang = (i: number) => (2 * PI * turns * i) / k;
      if (t <= 0) {
        cmds = curveThrough([...Array(k + 1)].map((_, i) => [x + rad(i) * dcos(ang(i)), y + rad(i) * dsin(ang(i))] as Pt), false);
      } else {
        const side = (o: number) => [...Array(k + 1)].map((_, i) => [x + (rad(i) + o) * dcos(ang(i)), y + (rad(i) + o) * dsin(ang(i))] as Pt);
        const outer = curveThrough(side(t / 2), false), inner = curveThrough(side(-t / 2).reverse(), false);
        /* outer side out, a round cap, the inner side back in, a round cap */
        const ie = inner[0] as ['M', number, number];
        cmds = [...outer, ['A', ie[1], ie[2], 1], ...inner.slice(1), ['A', (outer[0] as ['M', number, number])[1], (outer[0] as ['M', number, number])[2], 1], ['Z']];
      }
      break;
    }
    case 'arc': {
      const r = Math.max(0.2, v('r')), t = Math.max(0.05, Math.min(2 * r - 0.1, v('t'))), flat = v('e') >= 1;
      /* round ends that would meet are kept apart */
      const most = flat ? 359.5 : 360 - (2 * datan(t / 2 / r)) / RAD - 1;
      const a = Math.max(1, Math.min(360, v('a')));
      cmds = a >= 359.99 ? ringPath(x, y, r, t) : arcWallPath(x, y, r, t, v('s'), Math.min(a, most), flat);
      break;
    }
    case 'scurve': {
      const w = Math.max(0.5, v('w')), h = Math.max(-4 * w, Math.min(4 * w, v('h'))), q = h / w;
      const b = q / (1 + Math.sqrt(1 + q * q));
      const R = Math.abs(b) < 1e-9 ? Infinity : (Math.sqrt(w * w + h * h) / 4) * (1 + b * b) / (2 * Math.abs(b));
      const t = Math.max(0.05, Math.min(1.8 * R, v('t')));
      cmds = strokePath([[x - w / 2, y - h / 2], [x, y], [x + w / 2, y + h / 2]], [b, -b], t, v('e') >= 1);
      break;
    }
    case 'wave': {
      const n = Math.max(1, Math.min(32, Math.round(v('n')))), w = Math.max(0.5, v('w')), c = w / n;
      const b = Math.max(-1, Math.min(1, v('h') / c));
      const R = Math.abs(b) < 1e-9 ? Infinity : (c / 2) * (1 + b * b) / (2 * Math.abs(b));
      const t = Math.max(0.05, Math.min(1.8 * R, v('t')));
      cmds = strokePath([...Array(n + 1)].map((_, i) => [x - w / 2 + c * i, y] as Pt), [...Array(n)].map((_, i) => (i % 2 ? -b : b)), t, v('e') >= 1);
      break;
    }
    case 'zigzag': {
      const n = Math.max(1, Math.min(32, Math.round(v('n')))), w = Math.max(0.5, v('w')), h = v('h'), t = Math.max(0.05, v('t'));
      cmds = legsPath([[...Array(n + 1)].map((_, i) => [x - w / 2 + (w * i) / n, y + (i % 2 ? h / 2 : -h / 2)] as Pt)], t);
      break;
    }
    case 'chevron': {
      const w = Math.max(0.3, v('w')), h = v('h'), t = Math.max(0.05, v('t'));
      cmds = legsPath([[[x - w / 2, y + h / 2], [x, y - h / 2], [x + w / 2, y + h / 2]]], t);
      break;
    }
    case 'cross': {
      const w = Math.max(0.3, v('w')), h = Math.max(0.3, v('h')), t = Math.max(0.05, v('t'));
      cmds = legsPath([[[x - w / 2, y], [x + w / 2, y]], [[x, y - h / 2], [x, y + h / 2]]], t);
      break;
    }
    case 'lwall': {
      const w = Math.max(0.3, v('w')), h = Math.max(0.3, v('h')), t = Math.max(0.05, v('t'));
      cmds = legsPath([[[x - w / 2, y - h / 2], [x - w / 2, y + h / 2], [x + w / 2, y + h / 2]]], t);
      break;
    }
    case 'twall': {
      const w = Math.max(0.3, v('w')), h = Math.max(0.3, v('h')), t = Math.max(0.05, v('t'));
      cmds = legsPath([[[x - w / 2, y - h / 2], [x + w / 2, y - h / 2]], [[x, y - h / 2], [x, y + h / 2]]], t);
      break;
    }
    case 'funnel': {
      const w = Math.max(0.5, v('w')), h = Math.max(0.3, v('h')), t = Math.max(0.05, v('t')), g = Math.max(0, Math.min(w - t, v('g')));
      const nx = g / 2 + t / 2;
      cmds = [...strokePath([[x - w / 2, y - h / 2], [x - nx, y + h / 2]], [0], t, false), ...strokePath([[x + nx, y + h / 2], [x + w / 2, y - h / 2]], [0], t, false)];
      break;
    }
    case 'qpipe': {
      const w = Math.max(0.2, v('w')), h = Math.max(0.2, v('h')), t = Math.max(0, Math.min(h - 0.1, v('t'))), r = Math.max(0.1, Math.min(w, h - t, v('r')));
      const X = x - w / 2, Y = y - h / 2, s = snapCad, top = h - t - r;
      cmds = [['M', s(X), s(Y)]];
      if (w - r > 0.02) cmds.push(['L', s(X + w - r), s(Y)]);
      if (top > 0.02) cmds.push(['L', s(X + w - r), s(Y + top)]);
      cmds.push(['A', s(X + w), s(Y + h - t), -snapB(dtan(HALF_PI / 4))]);
      if (t > 0.02) cmds.push(['L', s(X + w), s(Y + h)]);
      cmds.push(['L', s(X), s(Y + h)], ['Z']);
      break;
    }
    case 'tear': {
      const r = Math.max(0.1, v('r')), len = Math.max(2 * r + 0.1, v('h'));
      const C: Pt = [x, y + len / 2 - r], d = len - r, co = r / d, si = Math.sqrt(1 - co * co), s = snapCad;
      const al = datan2(si, co), b = snapB(dtan((PI - al) / 4));
      cmds = [['M', s(x), s(y - len / 2)], ['L', s(C[0] + r * si), s(C[1] - r * co)], ['A', s(x), s(C[1] + r), b], ['A', s(C[0] - r * si), s(C[1] - r * co), b], ['Z']];
      break;
    }
    case 'heart': {
      const w = Math.max(0.3, v('w')), h = Math.max(0.3, v('h')), s = snapCad;
      const X = (u: number) => s(x + u * w), Y = (u: number) => s(y + u * h);
      cmds = [['M', X(HEART[0][0]), Y(HEART[0][1])], ...HEART.slice(1).map((c): PathCmd => ['C', X(c[0]), Y(c[1]), X(c[2]), Y(c[3]), X(c[4]), Y(c[5])]), ['Z']];
      break;
    }
    case 'bolt':
    case 'arrow': {
      const pts = polyOf(p), cr = v('cr'), cc = p.cc;
      cmds = cc ? roundedPoly(pts, (i) => cc[i] ?? cr) : cr > 0 ? roundedPoly(pts, () => cr) : polyPath(pts);
      break;
    }
    case 'hexes': {
      const r = Math.max(0.1, v('r')), rings = Math.max(0, Math.min(3, Math.round(v('n')))), g = Math.max(0, v('g')), cr = v('cr');
      const D = SQRT3 * r + g;
      cmds = [];
      for (let q = -rings; q <= rings; q++) for (let rr = Math.max(-rings, -q - rings); rr <= Math.min(rings, -q + rings); rr++) {
        const cx = x + D * (q + rr / 2), cy = y + D * (SQRT3 / 2) * rr;
        const hex = [...Array(6)].map((_, i) => [cx + r * dcos(-HALF_PI + (PI * i) / 3), cy + r * dsin(-HALF_PI + (PI * i) / 3)] as Pt);
        cmds.push(...(cr > 0 ? roundedPoly(hex, () => cr) : polyPath(hex)));
      }
      break;
    }
    case 'gear': {
      const n = Math.max(4, Math.min(48, Math.round(v('n')))), r = Math.max(0.3, v('r')), rr = Math.max(0.1, Math.min(0.95, v('ir'))) * r;
      const pitch = (2 * PI) / n, s = snapCad, at = (rad: number, a: number): [number, number] => [s(x + rad * dcos(a)), s(y + rad * dsin(a))];
      cmds = [];
      for (let i = 0; i < n; i++) {
        const c = -HALF_PI + pitch * i;
        cmds.push([i ? 'L' : 'M', ...at(rr, c - pitch * 0.25)] as PathCmd, ['L', ...at(r, c - pitch * 0.17)], ['A', ...at(r, c + pitch * 0.17), snapB(dtan((pitch * 0.34) / 4))], ['L', ...at(rr, c + pitch * 0.25)],
          ['A', ...at(rr, c + pitch * 0.75), snapB(dtan((pitch * 0.5) / 4))]);
      }
      cmds.push(['Z']);
      const hole = Math.min(rr - 0.2, v('g'));
      if (hole > 0.05) cmds.push(...circlePath(x, y, hole, true));
      break;
    }
    case 'gapring': {
      const r = Math.max(0.3, v('r')), t = Math.max(0.05, Math.min(2 * r - 0.1, v('t'))), n = Math.max(1, Math.min(16, Math.round(v('n')))), flat = v('e') >= 1;
      const gap = (Math.max(0, v('g')) / r) / RAD + (flat ? 0 : (t / r) / RAD), each = 360 / n - gap;
      if (gap <= 0.01) cmds = ringPath(x, y, r, t);
      else {
        cmds = [];
        for (let i = 0; i < n; i++) cmds.push(...arcWallPath(x, y, r, t, -90 + (360 / n) * i + gap / 2, Math.max(1, each), flat));
      }
      break;
    }
  }
  if (!rot) return cmds;
  const f = rotAbout(x, y, rot);
  return mapCmds(cmds, (q) => { const r = f(q); return [snapCad(r[0]), snapCad(r[1])]; });
}

/* every point of a path through f (bulges kept: f must keep angles, as moves, turns and even scales do) */
export function mapCmds(cmds: PathCmd[], f: (p: Pt) => Pt, flip = false): PathCmd[] {
  return cmds.map((c): PathCmd => {
    switch (c[0]) {
      case 'M': case 'L': { const p = f([c[1], c[2]]); return [c[0], p[0], p[1]]; }
      case 'C': { const a = f([c[1], c[2]]), b = f([c[3], c[4]]), p = f([c[5], c[6]]); return ['C', a[0], a[1], b[0], b[1], p[0], p[1]]; }
      case 'A': { const p = f([c[1], c[2]]); return ['A', p[0], p[1], flip ? -c[3] : c[3]]; }
      default: return ['Z'];
    }
  });
}

/* ---------- Clipper ---------- */
type IP = { X: number; Y: number };
const toI = (r: Pt[]): IP[] => r.map((p) => ({ X: Math.round(p[0] * CAD_GRID), Y: Math.round(p[1] * CAD_GRID) }));
const fromI = (r: IP[]): Pt[] => r.map((p) => [p.X / CAD_GRID, p.Y / CAD_GRID]);

interface Poly { rings: Pt[][]; em?: (Mat | 0)[]; et?: (string | 0)[] }
interface Line { pts: Pt[]; em?: (Mat | 0)[]; et?: (string | 0)[] }
interface Geo { polys: Poly[]; lines: Line[] }
const EMPTY: Geo = { polys: [], lines: [] };

/* a polygon tree from Clipper as polygons with holes: outsides clockwise, holes the other way, slivers dropped */
function treePolys(tree: { Childs(): unknown[] }): Poly[] {
  const out: Poly[] = [];
  const tidy = (c: IP[], hole: boolean): Pt[] | null => {
    const cleaned = ClipperLib.Clipper.CleanPolygon(c, 1.5) as IP[];
    if (cleaned.length < 3) return null;
    const r: Pt[] = [];
    for (const p of fromI(cleaned)) push(r, p);
    closeRing(r);
    if (r.length < 3) return null;
    const a = Math.abs(ringArea2(r)) / 2;
    if (a < CAD_MIN_AREA || (2 * a) / perimeter(r) < CAD_MIN_WIDTH) return null;
    return (ringArea2(r) > 0) === hole ? r.reverse() : r;
  };
  type Node = { Childs(): Node[]; Contour(): IP[]; IsHole(): boolean; IsOpen?: boolean };
  const walk = (node: Node) => {
    for (const ch of node.Childs()) {
      if (ch.IsOpen) continue;
      const outer = tidy(ch.Contour(), false);
      const holes: Pt[][] = [];
      for (const h of ch.Childs()) {
        const hr = tidy(h.Contour(), true);
        if (hr) holes.push(hr);
        walk(h);
      }
      if (outer) out.push({ rings: [outer, ...holes] });
    }
  };
  walk(tree as unknown as Node);
  return out;
}
const ringsOf = (polys: Poly[]) => polys.flatMap((p) => p.rings);
const CT = () => ClipperLib.ClipType, PFT = () => ClipperLib.PolyFillType, PT = () => ClipperLib.PolyType;

/* a boolean between two sets of rings (each set nonzero: holes wind against their outsides) */
function clip(op: 'union' | 'sub' | 'and' | 'xor', subj: Pt[][], clipRings: Pt[][], fill: 'nz' | 'eo' = 'nz'): Poly[] {
  if (!subj.length && op !== 'union' && op !== 'xor') return [];
  /* far too big to keep: skip the work (it fails the size check as it is) */
  if (subj.reduce((n, r) => n + r.length, 0) + clipRings.reduce((n, r) => n + r.length, 0) > WORK_PTS * 2) return subj.map((r) => ({ rings: [r] }));
  const c = new ClipperLib.Clipper(ClipperLib.Clipper.ioStrictlySimple);
  for (const r of subj) if (r.length >= 3) c.AddPath(toI(r), PT().ptSubject, true);
  for (const r of clipRings) if (r.length >= 3) c.AddPath(toI(r), PT().ptClip, true);
  const tree = new ClipperLib.PolyTree();
  const type = op === 'union' ? CT().ctUnion : op === 'sub' ? CT().ctDifference : op === 'and' ? CT().ctIntersection : CT().ctXor;
  const f = fill === 'eo' ? PFT().pftEvenOdd : PFT().pftNonZero;
  c.Execute(type, tree, f, f);
  return treePolys(tree);
}
/* open lines cut by rings: what's outside them (sub) or inside them (and) */
function clipLines(op: 'sub' | 'and', lines: Line[], rings: Pt[][]): Line[] {
  if (!lines.length) return [];
  if (!rings.length) return op === 'sub' ? lines.map((l) => ({ pts: l.pts })) : [];
  const c = new ClipperLib.Clipper();
  for (const l of lines) c.AddPath(toI(l.pts), PT().ptSubject, false);
  for (const r of rings) c.AddPath(toI(r), PT().ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(op === 'sub' ? CT().ctDifference : CT().ctIntersection, tree, PFT().pftNonZero, PFT().pftNonZero);
  const out: Line[] = [];
  for (const p of ClipperLib.Clipper.OpenPathsFromPolyTree(tree) as IP[][]) {
    const pts: Pt[] = [];
    for (const q of fromI(p)) push(pts, q);
    if (pts.length > 1 && perimeter(pts, false) >= 0.1) out.push({ pts });
  }
  return out;
}
/* rings grown by d (shrunk below 0); lines too when growing (round ends) */
function offsetGeo(g: Geo, d: number, withLines = true): Poly[] {
  if (Math.abs(d) < 1e-6) return clip('union', ringsOf(g.polys), []);
  const co = new ClipperLib.ClipperOffset(2, CAD_TOL * CAD_GRID);
  const rings = ringsOf(g.polys);
  if (rings.length) co.AddPaths(rings.map(toI), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  if (withLines && d > 0) for (const l of g.lines) co.AddPath(toI(l.pts), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
  const tree = new ClipperLib.PolyTree();
  detMath(() => co.Execute(tree, d * CAD_GRID));
  return treePolys(tree);
}

/* ---------- modifiers ---------- */

type Xf = (p: Pt) => Pt;
function mapGeo(g: Geo, f: Xf, flips: boolean): Geo {
  const ring = (r: Pt[]) => {
    const m = r.map((p) => { const q = f(p); return [snapCad(q[0]), snapCad(q[1])] as Pt; });
    return flips ? m.reverse() : m;
  };
  return { polys: g.polys.map((p) => ({ rings: p.rings.map(ring) })), lines: g.lines.map((l) => ({ pts: l.pts.map((p) => { const q = f(p); return [snapCad(q[0]), snapCad(q[1])] as Pt; }) })) };
}
/* copies of a shape: closed ones merged (so copies that overlap join up), lines as they are */
function copies(g: Geo, xs: { f: Xf; flips: boolean }[]): Geo {
  if (geoPts(g) * xs.length > WORK_PTS) return { polys: [...g.polys, ...g.polys], lines: [...g.lines, ...g.lines] };
  const all = xs.map((x) => mapGeo(g, x.f, x.flips));
  return { polys: clip('union', all.flatMap((a) => ringsOf(a.polys)), []), lines: all.flatMap((a) => a.lines) };
}
const MIN_TURN_COS = 0.9396926207859084; /* cos 20°: joints flatter than this are a curve, not a corner */
/* each sharp corner of each ring and line, in order (rings of every polygon, then lines; a line's ends aren't corners) */
function eachCorner(g: Geo, fn: (pts: Pt[], i: number, closed: boolean, k: number) => Pt[] | null): Geo {
  let k = 0;
  const one = (pts: Pt[], closed: boolean): Pt[] => {
    const n = pts.length;
    const out: Pt[] = [];
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) { push(out, pts[i]); continue; }
      const a = pts[(i + n - 1) % n], p = pts[i], b = pts[(i + 1) % n];
      const lin = Math.sqrt(sq(a, p)), lout = Math.sqrt(sq(p, b));
      const dt = lin && lout ? ((p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])) / (lin * lout) : 1;
      const rep = dt <= MIN_TURN_COS ? fn(pts, i, closed, k++) : null;
      if (rep) for (const q of rep) push(out, q);
      else push(out, p);
    }
    return closed ? closeRing(out) : out;
  };
  return { polys: g.polys.map((p) => ({ rings: p.rings.map((r) => one(r, true)) })), lines: g.lines.map((l) => ({ pts: one(l.pts, false) })) };
}
/* a shape's sharp corners in the order fillet's `per` counts them (for picking one to round) */
export function cornerPoints(g: Geo): Pt[] {
  const out: Pt[] = [];
  eachCorner(g, (pts, i) => { out.push(pts[i]); return null; });
  return out;
}
function cornerPts(pts: Pt[], i: number, closed: boolean, r: number, chamfer: boolean): Pt[] | null {
  const n = pts.length;
  const a = pts[(i + n - 1) % n], p = pts[i], b = pts[(i + 1) % n];
  void closed;
  const lin = Math.sqrt(sq(a, p)), lout = Math.sqrt(sq(p, b));
  const ux = (p[0] - a[0]) / lin, uy = (p[1] - a[1]) / lin, vx = (b[0] - p[0]) / lout, vy = (b[1] - p[1]) / lout;
  const cr = ux * vy - uy * vx, dt = ux * vx + uy * vy;
  const t2 = Math.abs(cr) / (1 + dt);
  const lim = 0.45 * Math.min(lin, lout);
  const t = Math.min(chamfer ? r : r * t2, lim);
  if (!(t > 0.01)) return null;
  const A: Pt = qp(p[0] - ux * t, p[1] - uy * t), B: Pt = qp(p[0] + vx * t, p[1] + vy * t);
  if (chamfer) return [A, B];
  const bulge = (t2 / (1 + Math.sqrt(1 + t2 * t2))) * Math.sign(cr);
  return [A, ...arcPoints(A, B, bulge)];
}
function chaikin(pts: Pt[], closed: boolean): Pt[] {
  const n = pts.length, out: Pt[] = [];
  if (!closed) push(out, pts[0]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    push(out, qp(0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]));
    push(out, qp(0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]));
  }
  if (!closed) push(out, pts[n - 1]);
  return closed ? closeRing(out) : out;
}
function dp(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = pts[i], b = pts[j];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy);
    let best = -1, far = eps;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k];
      const dist = L < 1e-9 ? Math.sqrt(sq(a, p)) : Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / L;
      if (dist > far) { far = dist; best = k; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function simplifyRing(r: Pt[], e: number): Pt[] {
  let far = 0, fi = 0;
  for (let i = 1; i < r.length; i++) { const d = sq(r[0], r[i]); if (d > far) { far = d; fi = i; } }
  const a = dp(r.slice(0, fi + 1), e), b = dp([...r.slice(fi), r[0]], e);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/* ---------- precise corner rounding (fillet fit, the corner radius tool) ---------- */
type Fillet = Extract<Mod, { k: 'fillet' }>;
interface CornerPlan { i: number; k: number; u: Pt; v: Pt; t2: number; want: number; t: number; sgn: number }
/* Each sharp corner of a ring or line (as eachCorner counts them) with the tangent length it gets: radius × tan(half
   its turn), shrunk where two corners would want more of one edge than it has (then both share it). */
function planCorners(pts: Pt[], closed: boolean, rOf: (k: number) => number, k0: number, sqr: boolean): { plan: CornerPlan[]; next: number } {
  const n = pts.length, plan: CornerPlan[] = [], T = new Float64Array(n), at = new Int32Array(n).fill(-1);
  let k = k0;
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue;
    const a = pts[(i + n - 1) % n], p = pts[i], b = pts[(i + 1) % n];
    const lin = Math.sqrt(sq(a, p)), lout = Math.sqrt(sq(p, b));
    if (!lin || !lout) continue;
    const ux = (p[0] - a[0]) / lin, uy = (p[1] - a[1]) / lin, vx = (b[0] - p[0]) / lout, vy = (b[1] - p[1]) / lout;
    const dt = ux * vx + uy * vy;
    if (dt > MIN_TURN_COS) continue;
    const cr = ux * vy - uy * vx, t2 = Math.abs(cr) / (1 + dt);
    const want = Math.max(0, rOf(k));
    T[i] = want * t2 * (sqr ? 1.5 : 1);
    at[i] = plan.length;
    plan.push({ i, k: k++, u: [ux, uy], v: [vx, vy], t2, want, t: T[i], sgn: Math.sign(cr) });
  }
  const segs = closed ? n : n - 1;
  for (let e = 0; e < segs; e++) {
    const a = e, b = (e + 1) % n, need = T[a] + T[b];
    if (!need) continue;
    const len = Math.sqrt(sq(pts[a], pts[b])) * 0.999;
    if (need <= len) continue;
    const f = len / need;
    if (at[a] >= 0) plan[at[a]].t = Math.min(plan[at[a]].t, T[a] * f);
    if (at[b] >= 0) plan[at[b]].t = Math.min(plan[at[b]].t, T[b] * f);
  }
  return { plan, next: k };
}
function filletRing(pts: Pt[], closed: boolean, plan: CornerPlan[], sqr: boolean): Pt[] {
  const by = new Map(plan.map((c) => [c.i, c]));
  const out: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const c = by.get(i), p = pts[i];
    if (!c || c.t < 0.005) { push(out, p); continue; }
    const A: Pt = qp(p[0] - c.u[0] * c.t, p[1] - c.u[1] * c.t), B: Pt = qp(p[0] + c.v[0] * c.t, p[1] + c.v[1] * c.t);
    push(out, A);
    if (sqr) for (const q of bezierPoints(A, [A[0] + (p[0] - A[0]) * 0.72, A[1] + (p[1] - A[1]) * 0.72], [B[0] + (p[0] - B[0]) * 0.72, B[1] + (p[1] - B[1]) * 0.72], B)) push(out, q);
    else for (const q of arcPoints(A, B, (c.t2 / (1 + Math.sqrt(1 + c.t2 * c.t2))) * c.sgn)) push(out, q);
  }
  return closed ? closeRing(out) : out;
}
function filletFit(g: Geo, m: Fillet): Geo {
  const per = new Map((m.per ?? []).map(([i, r]) => [i, r]));
  const rOf = (k: number) => per.get(k) ?? m.r;
  let k = 0;
  const one = (pts: Pt[], closed: boolean) => {
    const pl = planCorners(pts, closed, rOf, k, !!m.sq);
    k = pl.next;
    return filletRing(pts, closed, pl.plan, !!m.sq);
  };
  return { polys: g.polys.map((p) => ({ rings: p.rings.map((r) => one(r, true)) })), lines: g.lines.map((l) => ({ pts: one(l.pts, false) })) };
}
/* Corners as a precise fillet sees them: where each is, the way into its round (the bisector, unit), the sine of half
   its angle, and the radius it asked for and got (less when its edges are too short). */
export interface CornerInfo { p: Pt; bis: Pt; sinHalf: number; want: number; got: number }
export function cornerInfo(g: Geo, m?: Fillet): CornerInfo[] {
  const per = new Map((m?.per ?? []).map(([i, r]) => [i, r]));
  const rOf = (k: number) => (m ? per.get(k) ?? m.r : 0);
  const out: CornerInfo[] = [];
  let k = 0;
  const one = (pts: Pt[], closed: boolean) => {
    const pl = planCorners(pts, closed, rOf, k, !!m?.sq);
    k = pl.next;
    for (const c of pl.plan) out.push(frame(pts[c.i], c.u, c.v, c.want, c.t2 > 0 ? c.t / c.t2 / (m?.sq ? 1.5 : 1) : 0));
  };
  for (const p of g.polys) for (const r of p.rings) one(r, true);
  for (const l of g.lines) one(l.pts, false);
  return out;
}
function frame(p: Pt, u: Pt, v: Pt, want: number, got: number): CornerInfo {
  /* the bisector points between the edge back (-u) and the edge on (v): where the round's centre lies */
  let bx = v[0] - u[0], by = v[1] - u[1];
  const bl = Math.sqrt(bx * bx + by * by) || 1;
  bx /= bl; by /= bl;
  const cosA = -(u[0] * v[0] + u[1] * v[1]);
  return { p, bis: [bx, by], sinHalf: Math.sqrt(Math.max(0, (1 - cosA) / 2)), want, got };
}
/* A polygon's corners as frames (a primitive's own corners, primCorners), radii from rOf, the largest that fit as
   roundedPoly gives them. */
export function polyCornerInfo(pts: Pt[], rOf: (i: number) => number): CornerInfo[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const lin = Math.sqrt(sq(a, p)) || 1, lout = Math.sqrt(sq(p, b)) || 1;
    const u: Pt = [(p[0] - a[0]) / lin, (p[1] - a[1]) / lin], v: Pt = [(b[0] - p[0]) / lout, (b[1] - p[1]) / lout];
    const cr = u[0] * v[1] - u[1] * v[0], dt = u[0] * v[0] + u[1] * v[1], t2 = Math.abs(cr) / (1 + dt);
    const want = rOf(i), t = Math.min(want * t2, 0.5 * Math.min(lin, lout) - 1e-6);
    return frame(p, u, v, want, t2 > 0 ? Math.max(0, t) / t2 : 0);
  });
}

export interface Ctx { w: number; h: number }
function applyMod(g: Geo, m: Mod, ctx: Ctx): Geo {
  switch (m.k) {
    case 'offset': return { polys: offsetGeo(g, m.d), lines: m.d > 0 ? [] : g.lines };
    case 'outline': {
      const inner = offsetGeo({ polys: g.polys, lines: [] }, -m.t, false);
      const band = g.polys.length ? clip('sub', ringsOf(g.polys), ringsOf(inner)) : [];
      const thick = g.lines.length ? offsetGeo({ polys: [], lines: g.lines }, m.t / 2) : [];
      return { polys: thick.length ? clip('union', [...ringsOf(band), ...ringsOf(thick)], []) : band, lines: [] };
    }
    case 'fillet': {
      if (m.fit || m.sq) return filletFit(g, m);
      const per = new Map((m.per ?? []).map(([i, r]) => [i, r]));
      return eachCorner(g, (pts, i, closed, k) => { const r = per.get(k) ?? m.r; return r > 0 ? cornerPts(pts, i, closed, r, false) : null; });
    }
    case 'chamfer': return eachCorner(g, (pts, i, closed) => cornerPts(pts, i, closed, m.d, true));
    case 'smooth': {
      let out = g;
      for (let i = 0; i < m.n; i++) {
        const next = { polys: out.polys.map((p) => ({ rings: p.rings.map((r) => chaikin(r, true)) })), lines: out.lines.map((l) => ({ pts: chaikin(l.pts, false) })) };
        if (geoPts(next) > CAD_MAX_PTS) break;
        out = next;
      }
      return out;
    }
    case 'simplify': return { polys: g.polys.map((p) => ({ rings: p.rings.map((r) => simplifyRing(r, m.e)).filter((r) => r.length >= 3) })).filter((p) => p.rings.length), lines: g.lines.map((l) => ({ pts: dp(l.pts, m.e) })) };
    case 'mirror': {
      const fx: Xf = (p) => [ctx.w - p[0], p[1]], fy: Xf = (p) => [p[0], ctx.h - p[1]], fr: Xf = (p) => [ctx.w - p[0], ctx.h - p[1]];
      const id = { f: (p: Pt) => p, flips: false };
      const xs = m.ax === 'x' ? [id, { f: fx, flips: true }] : m.ax === 'y' ? [id, { f: fy, flips: true }] : m.ax === 'r' ? [id, { f: fr, flips: false }] : [id, { f: fx, flips: true }, { f: fy, flips: true }, { f: fr, flips: false }];
      return copies(g, xs);
    }
    case 'array': return copies(g, [...Array(Math.max(1, m.n))].map((_, i) => ({ f: (p: Pt): Pt => [p[0] + m.dx * i, p[1] + m.dy * i], flips: false })));
    case 'radial': {
      const a = num(m.a, 360), step = a >= 360 ? 360 / m.n : a / Math.max(1, m.n - 1);
      return copies(g, [...Array(Math.max(1, m.n))].map((_, i) => ({ f: rotAbout(m.cx, m.cy, step * i), flips: false })));
    }
  }
}
const geoPts = (g: Geo) => g.polys.reduce((s, p) => s + p.rings.reduce((t, r) => t + r.length, 0), 0) + g.lines.reduce((s, l) => s + l.pts.length, 0);

/* ---------- resolving ---------- */

/* a node's own geometry, before its modifiers: subpaths, primitive or children */
function baseGeo(n: CadNode, ctx: Ctx): Geo {
  if (Array.isArray(n.pts)) return n.closed ? { polys: [{ rings: [n.pts] }], lines: [] } : { polys: [], lines: [{ pts: n.pts }] };
  if (n.path || n.prim) {
    const subs = flattenPath(n.path ?? primPath(n.prim!), n.path ? n.em : undefined, n.path ? n.et : undefined);
    const closed = subs.filter((s) => s.closed), lines = subs.filter((s) => !s.closed).map((s): Line => (s.et ? { pts: s.pts, em: s.em, et: s.et } : { pts: s.pts, em: s.em }));
    /* one closed subpath: kept just as drawn; several fill even-odd (holes), or nonzero (overlaps join) */
    const nz = !!n.nz || (!!n.prim && NZ_KINDS.has(n.prim.k));
    const polys: Poly[] = closed.length === 1 ? [closed[0].et ? { rings: [closed[0].pts], em: closed[0].em, et: closed[0].et } : { rings: [closed[0].pts], em: closed[0].em }] : closed.length ? clip('union', closed.map((s) => s.pts), [], nz ? 'nz' : 'eo') : [];
    return { polys, lines };
  }
  if (n.kids && n.op === 'clip') {
    /* a clip group as one shape: what of its shapes lies inside its first (the mask) */
    const mask = ringsOf(nodeGeo(n.kids[0], ctx).polys);
    const gs = n.kids.slice(1).map((k) => nodeGeo(k, ctx));
    return { polys: clip('and', ringsOf(clip('union', gs.flatMap((g) => ringsOf(g.polys)), [])), mask), lines: clipLines('and', gs.flatMap((g) => g.lines), mask) };
  }
  if (n.kids) {
    const gs = n.kids.map((k) => nodeGeo(k, ctx));
    if (!n.op) return { polys: gs.length > 1 ? clip('union', gs.flatMap((g) => ringsOf(g.polys)), []) : gs[0]?.polys ?? [], lines: gs.flatMap((g) => g.lines) };
    if (n.op === 'union') return { polys: clip('union', gs.flatMap((g) => ringsOf(g.polys)), []), lines: gs.flatMap((g) => g.lines) };
    if (n.op === 'sub') {
      const cut = gs.slice(1).flatMap((g) => ringsOf(g.polys));
      const cutU = ringsOf(clip('union', cut, []));
      return { polys: clip('sub', ringsOf(gs[0]?.polys ?? []), cutU), lines: clipLines('sub', gs[0]?.lines ?? [], cutU) };
    }
    if (n.op === 'and') {
      let acc = gs[0]?.polys ?? [];
      for (const g of gs.slice(1)) acc = clip('and', ringsOf(acc), ringsOf(g.polys));
      const lines = gs.length > 1 ? clipLines('and', gs[0].lines, ringsOf(acc)) : gs[0]?.lines ?? [];
      return { polys: acc, lines };
    }
    let acc = gs[0]?.polys ?? [];
    for (const g of gs.slice(1)) acc = clip('xor', ringsOf(acc), ringsOf(g.polys));
    return { polys: acc, lines: [] };
  }
  return EMPTY;
}
/* a node's geometry with its modifiers */
export function nodeGeo(n: CadNode, ctx: Ctx): Geo {
  let g = baseGeo(n, ctx);
  for (const m of n.mods ?? []) {
    if (geoPts(g) > WORK_PTS) break;
    g = applyMod(g, m, ctx);
  }
  return g;
}

const isLegacy = (n: CadNode) => Array.isArray(n.pts) && !n.mods?.length && !n.ow && !n.deadly && !n.ghost;
export const isCad = (n: CadNode) => !isLegacy(n);
interface Attrs { mat?: Mat; style?: string; ow?: 1 | -1; deadly?: boolean; ghost?: boolean }
function wallsOf(g: Geo, a: Attrs, src: number): FlatWall[] {
  const out: FlatWall[] = [];
  const base = (): Partial<FlatWall> => ({ ...(a.mat ? { mat: a.mat } : {}), ...(a.style ? { style: a.style } : {}), ...(a.deadly ? { deadly: true } : {}), ...(a.ghost ? { ghost: true } : {}), cad: true, src });
  for (const p of g.polys) {
    const w: FlatWall = { pts: p.rings[0], closed: true, ...base() };
    if (p.rings.length > 1) w.holes = p.rings.slice(1);
    if (p.em?.some((m) => m)) w.em = p.em;
    if (p.et?.some((m) => m)) w.et = p.et;
    out.push(w);
  }
  for (const l of g.lines) {
    if (l.pts.length < 2) continue;
    const w: FlatWall = { pts: l.pts, ...base() };
    if (a.ow) w.ow = a.ow;
    if (l.em?.some((m) => m)) w.em = l.em;
    if (l.et?.some((m) => m)) w.et = l.et;
    out.push(w);
  }
  return out;
}
function nodeWalls(n: CadNode, inh: Attrs, ctx: Ctx, src: number): FlatWall[] {
  const a: Attrs = { mat: n.mat ?? inh.mat, style: n.style ?? inh.style, ow: n.ow ?? inh.ow, deadly: !!n.deadly || inh.deadly, ghost: !!n.ghost || inh.ghost };
  if (n.kids && n.op === 'clip') {
    /* a clip group (the crop tool): each shape after the first is cut to the first, keeping its own material and
       look; the first is only the mask */
    const mask = ringsOf(nodeGeo(n.kids[0], ctx).polys);
    const out: FlatWall[] = [];
    for (const k of n.kids.slice(1)) {
      for (const w of nodeWalls(k, a, ctx, src)) {
        const g: Geo = w.closed ? { polys: clip('and', [w.pts, ...(w.holes ?? [])], mask), lines: [] } : { polys: [], lines: clipLines('and', [{ pts: w.pts }], mask) };
        let gg = g;
        for (const m of n.mods ?? []) gg = applyMod(gg, m, ctx);
        out.push(...wallsOf(gg, { mat: w.mat, style: w.style, ow: w.ow, deadly: w.deadly, ghost: w.ghost }, src));
      }
    }
    return out;
  }
  if (n.kids && !n.op) {
    /* a plain group: each child is its own wall (its own material), the group's modifiers on each */
    const out: FlatWall[] = [];
    for (const k of n.kids) {
      for (const w of nodeWalls(k, a, ctx, src)) {
        if (!n.mods?.length) { out.push(w); continue; }
        let g: Geo = w.closed ? { polys: [{ rings: [w.pts, ...(w.holes ?? [])] }], lines: [] } : { polys: [], lines: [{ pts: w.pts }] };
        for (const m of n.mods) g = applyMod(g, m, ctx);
        out.push(...wallsOf(g, { mat: w.mat, style: w.style, ow: w.ow, deadly: w.deadly, ghost: w.ghost }, src));
      }
    }
    return out;
  }
  return wallsOf(nodeGeo(n, ctx), a, src);
}

/* resolved walls, cached by what they're made of (parseMap runs often in the editor) */
const cache = new Map<string, FlatWall[]>();
/* One top-level entry of MapDef.drawn as walls. An old drawn wall comes back as itself. */
export function resolveNode(n: CadNode, ctx: Ctx, src = 0): FlatWall[] {
  if (isLegacy(n)) {
    const w: FlatWall = { pts: n.pts!, ...(n.closed ? { closed: true } : {}), ...(n.mat ? { mat: n.mat } : {}), ...(n.style ? { style: n.style } : {}) };
    return [w];
  }
  const key = `${ctx.w},${ctx.h},${src}:${JSON.stringify(n, (k, v) => (k === 'name' || k === 'lock' || k === 'hide' || k === 'nt' || k === 'text' ? undefined : v))}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let out: FlatWall[];
  try {
    out = nodeWalls(n, {}, ctx, src);
  } catch {
    out = [];
  }
  if (cache.size > 600) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
export const wallPts = (ws: FlatWall[]) => ws.reduce((s, w) => s + w.pts.length + (w.holes ?? []).reduce((t, h) => t + h.length, 0), 0);

/* ---------- cells under a wall ---------- */

/* does segment ab touch the box [x0, x1] x [y0, y1]? (Liang-Barsky) */
function segBox(a: Pt, b: Pt, x0: number, y0: number, x1: number, y1: number) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const c = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return c(-dx, a[0] - x0) && c(dx, x1 - a[0]) && c(-dy, a[1] - y0) && c(dy, y1 - a[1]);
}
/* inside a closed wall (even-odd over its outside and holes) */
function insideWall(w: FlatWall, x: number, y: number) {
  let inside = false;
  for (const r of [w.pts, ...(w.holes ?? [])]) {
    for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
      const pa = r[a], pb = r[b];
      if (pa[1] > y !== pb[1] > y && x < ((pb[0] - pa[0]) * (y - pa[1])) / (pb[1] - pa[1]) + pa[0]) inside = !inside;
    }
  }
  return inside;
}
/* The cells (y * w + x) a CAD wall covers: every cell its edges touch, and every cell inside it (holes stay open). */
export function cadCells(f: FlatWall, w: number, h: number): number[] {
  const hit = new Uint8Array(w * h);
  const rings = f.closed ? [f.pts, ...(f.holes ?? [])] : [f.pts];
  for (const r of rings) {
    const n = r.length, segs = f.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = r[i], b = r[(i + 1) % n];
      for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1])) - 1); y <= Math.min(h - 1, Math.floor(Math.max(a[1], b[1]))); y++) {
        for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0])) - 1); x <= Math.min(w - 1, Math.floor(Math.max(a[0], b[0]))); x++) {
          if (!hit[y * w + x] && segBox(a, b, x, y, x + 1, y + 1)) hit[y * w + x] = 1;
        }
      }
    }
  }
  if (f.closed) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of f.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(h - 1, Math.floor(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(w - 1, Math.floor(x1)); x++) {
      if (!hit[y * w + x] && insideWall(f, x + 0.5, y + 0.5)) hit[y * w + x] = 1;
    }
  }
  const out: number[] = [];
  for (let k = 0; k < hit.length; k++) if (hit[k]) out.push(k);
  return out;
}

/* ---------- checking ---------- */

/* Why the walls a node resolves to can't go on this map, or null when they can. */
export function wallsProblem(ws: FlatWall[], w: number, h: number, tiles?: string[], cells?: (f: FlatWall) => number[]): string | null {
  if (!ws.length) return 'Nothing is left of it.';
  const n = wallPts(ws);
  if (n > CAD_MAX_PTS) return `Too many points once curves are flattened (${n}, ${CAD_MAX_PTS} at most). Simplify it.`;
  for (const f of ws) {
    for (const r of [f.pts, ...(f.holes ?? [])]) {
      for (const p of r) if (!(p[0] >= 0 && p[1] >= 0 && p[0] <= w && p[1] <= h)) return 'It goes past the edge of the map.';
      if (selfCrosses(r, !!f.closed)) return 'It crosses itself.';
    }
    if (f.closed) {
      const a = Math.abs(ringArea2(f.pts)) / 2 - (f.holes ?? []).reduce((s, r) => s + Math.abs(ringArea2(r)) / 2, 0);
      if (a < 0.05) return 'The shape is too thin.';
    } else if (perimeter(f.pts, false) < 0.1) return 'The line is too short.';
  }
  if (tiles) {
    for (const f of ws) {
      if (f.ghost) continue;
      for (const k of (cells ?? ((g) => cadCells(g, w, h)))(f)) {
        const c = tiles[(k / w) | 0]?.[k % w];
        if (c && 'RBYrb[]'.includes(c)) return 'It covers a flag, spawn or end zone.';
      }
    }
  }
  return null;
}

/* ---------- cleaning (what the server keeps) ---------- */

const fin = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined);
const C = (v: unknown) => fin(v, -100, 1100);
function cleanCmd(c: unknown): PathCmd | null {
  if (!Array.isArray(c)) return null;
  const n = (i: number) => C(c[i]);
  switch (c[0]) {
    case 'M': case 'L': { const x = n(1), y = n(2); return x === undefined || y === undefined ? null : [c[0], snapCad(x), snapCad(y)]; }
    case 'C': { const v = [1, 2, 3, 4, 5, 6].map(n); return v.some((x) => x === undefined) ? null : ['C', ...(v.map((x) => snapCad(x!)) as [number, number, number, number, number, number])]; }
    case 'A': { const x = n(1), y = n(2), b = fin(c[3], -64, 64); return x === undefined || y === undefined || b === undefined ? null : ['A', snapCad(x), snapCad(y), snapB(b)]; }
    case 'Z': return ['Z'];
  }
  return null;
}
export function cleanPath(v: unknown): PathCmd[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PathCmd[] = [];
  for (const raw of v.slice(0, CAD_MAX_CMDS)) {
    const c = cleanCmd(raw);
    if (!c) return undefined;
    /* every subpath starts with M; nothing but M after a Z */
    if (!out.length && c[0] !== 'M') return undefined;
    if (out.length && out[out.length - 1][0] === 'Z' && c[0] !== 'M') return undefined;
    if (c[0] === 'M' && out.length && out[out.length - 1][0] === 'M') out.pop();
    out.push(c);
  }
  while (out.length && out[out.length - 1][0] === 'M') out.pop();
  return out.length >= 2 ? out : undefined;
}
const KINDS: readonly PrimKind[] = ['rect', 'circle', 'ellipse', 'ngon', 'star', 'ring', 'capsule', 'arcband', 'tri', 'spiral', ...(Object.keys(PRIM_DEFAULTS) as PrimKind[]).slice(10)];
/* the range of n per kind (counts are whole; a spiral's turns aren't) */
const N_RANGE: Partial<Record<PrimKind, [number, number]>> = { spiral: [0.25, 8], wave: [1, 32], zigzag: [1, 32], hexes: [0, 3], gapring: [1, 16], gear: [4, 48] };
function cleanPrim(v: unknown): Prim | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  const k = r.k as PrimKind;
  if (!KINDS.includes(k)) return undefined;
  const x = C(r.x), y = C(r.y);
  if (x === undefined || y === undefined) return undefined;
  const p: Prim = { k, x: snapCad(x), y: snapCad(y) };
  const set = (key: 'w' | 'h' | 'r' | 't' | 'cr' | 'ir' | 'n' | 'a' | 'rot' | 's' | 'g' | 'e', lo: number, hi: number, snap: (n: number) => number) => {
    const n = fin(r[key], lo, hi);
    if (n !== undefined) p[key] = snap(n);
  };
  set('w', 0.1, 500, snapCad); set('h', 0.1, 500, snapCad); set('r', 0.05, 250, snapCad); set('t', 0, 50, snapCad); set('cr', 0, 100, snapCad);
  set('ir', 0.05, 0.95, snapB); set('a', 1, k === 'arc' ? 360 : 359, snapDeg); set('rot', -360, 360, snapDeg);
  const [nlo, nhi] = N_RANGE[k] ?? [3, 64];
  set('n', nlo, nhi, k === 'spiral' ? (n) => Math.round(n * 100) / 100 : Math.round);
  /* round 2 fields */
  set('s', -360, 360, snapDeg); set('g', 0, 100, snapCad); set('e', 0, 1, Math.round);
  if (p.e === 0) delete p.e;
  if (Array.isArray(r.cc)) {
    const cc = (r.cc as unknown[]).slice(0, 128).map((v) => fin(v, 0, 100) ?? 0).map(snapCad);
    if (cc.length) p.cc = cc;
  }
  return p;
}
function cleanMod(v: unknown): Mod | null {
  if (!v || typeof v !== 'object') return null;
  const m = v as Record<string, unknown>;
  const d = (key: string, lo: number, hi: number) => { const n = fin(m[key], lo, hi); return n === undefined ? undefined : snapCad(n); };
  switch (m.k) {
    case 'offset': { const x = d('d', -20, 20); return x === undefined ? null : { k: 'offset', d: x }; }
    case 'outline': { const x = d('t', 0.05, 20); return x === undefined ? null : { k: 'outline', t: x }; }
    case 'fillet': {
      const r = d('r', 0, 50);
      if (r === undefined) return null;
      const per = Array.isArray(m.per) ? (m.per as unknown[]).slice(0, 128).flatMap((q) => (Array.isArray(q) && Number.isInteger(q[0]) && q[0] >= 0 && q[0] < 4096 && fin(q[1], 0, 50) !== undefined ? [[q[0], snapCad(q[1] as number)] as [number, number]] : [])) : [];
      const f: Mod = per.length ? { k: 'fillet', r, per } : { k: 'fillet', r };
      if (m.fit) f.fit = 1;
      if (m.sq) f.sq = 1;
      return f;
    }
    case 'chamfer': { const x = d('d', 0.01, 50); return x === undefined ? null : { k: 'chamfer', d: x }; }
    case 'smooth': { const n = fin(m.n, 1, 4); return n === undefined ? null : { k: 'smooth', n: Math.round(n) }; }
    case 'simplify': { const e = d('e', 0.005, 2); return e === undefined ? null : { k: 'simplify', e }; }
    case 'mirror': return m.ax === 'x' || m.ax === 'y' || m.ax === 'xy' || m.ax === 'r' ? { k: 'mirror', ax: m.ax } : null;
    case 'array': {
      const n = fin(m.n, 1, 64), dx = d('dx', -500, 500), dy = d('dy', -500, 500);
      return n === undefined || dx === undefined || dy === undefined ? null : { k: 'array', n: Math.round(n), dx, dy };
    }
    case 'radial': {
      const n = fin(m.n, 1, 64), cx = C(m.cx), cy = C(m.cy), a = fin(m.a, 1, 360);
      if (n === undefined || cx === undefined || cy === undefined) return null;
      return { k: 'radial', n: Math.round(n), cx: snapCad(cx), cy: snapCad(cy), ...(a !== undefined && a < 360 ? { a: snapDeg(a) } : {}) };
    }
  }
  return null;
}
const cleanName = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '');
/* A CAD node as the server keeps it (structure checked, numbers snapped and kept in range), or null. */
export function cleanCad(raw: unknown, cleanStyle: (v: unknown) => string | undefined, budget = { n: 0 }, depth = 0): CadNode | null {
  if (!raw || typeof raw !== 'object' || depth > CAD_MAX_DEPTH || ++budget.n > CAD_MAX_NODES) return null;
  const r = raw as Record<string, unknown>;
  const o: CadNode = {};
  if (Array.isArray(r.pts)) {
    const pts = (r.pts as unknown[]).slice(0, 65).map((p) => (Array.isArray(p) ? [Math.round(Number(p[0]) * 256) / 256, Math.round(Number(p[1]) * 256) / 256] as Pt : null));
    if (pts.some((p) => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
    o.pts = pts as Pt[];
    if (r.closed) o.closed = true;
  } else if (r.path !== undefined) {
    const p = cleanPath(r.path);
    if (!p) return null;
    o.path = p;
    if (typeof r.nt === 'string') { const nt = r.nt.replace(/[^csy]/g, '').slice(0, CAD_MAX_CMDS); if (/[sy]/.test(nt)) o.nt = nt; }
    if (Array.isArray(r.em)) {
      const em = p.map((_, i) => ((CAD_MATS as readonly unknown[]).includes((r.em as unknown[])[i]) ? (r.em as Mat[])[i] : 0));
      if (em.some((m) => m)) o.em = em;
    }
    if (Array.isArray(r.et)) {
      /* trims as the wall style cleaner writes them ('-': none) */
      const et = p.map((_, i) => { const v = (r.et as unknown[])[i]; if (v === '-') return '-'; const c = typeof v === 'string' ? cleanStyle(`+${v}`) : undefined; return c?.startsWith('+') ? c.slice(1) : 0; });
      if (et.some((m) => m)) o.et = et;
    }
    if (r.nz) o.nz = 1;
  } else if (r.prim !== undefined) {
    const p = cleanPrim(r.prim);
    if (!p) return null;
    o.prim = p;
  } else if (Array.isArray(r.kids)) {
    const kids = (r.kids as unknown[]).slice(0, 64).map((k) => cleanCad(k, cleanStyle, budget, depth + 1)).filter((k): k is CadNode => !!k);
    if (!kids.length) return null;
    o.kids = kids;
    if (r.op === 'union' || r.op === 'sub' || r.op === 'and' || r.op === 'xor') o.op = r.op;
    /* a clip group needs its mask and something to clip */
    else if (r.op === 'clip' && kids.length >= 2) o.op = 'clip';
  } else return null;
  if (Array.isArray(r.mods)) {
    const mods = (r.mods as unknown[]).slice(0, 8).map(cleanMod).filter((m): m is Mod => !!m);
    if (mods.length) o.mods = mods;
  }
  if ((CAD_MATS as readonly unknown[]).includes(r.mat)) o.mat = r.mat as Mat;
  const st = cleanStyle(r.style);
  if (st) o.style = st;
  if (r.ow === 1 || r.ow === -1) o.ow = r.ow;
  if (r.deadly) o.deadly = 1;
  if (r.ghost) o.ghost = 1;
  const name = cleanName(r.name);
  if (name) o.name = name;
  if (r.text && typeof r.text === 'object' && o.path) {
    const t = r.text as Record<string, unknown>;
    const s = typeof t.s === 'string' ? t.s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').slice(0, 64) : '';
    const f = typeof t.f === 'string' && /^[a-z0-9]{1,16}$/.test(t.f) ? t.f : '';
    const z = fin(t.z, 0.5, 30);
    if (s && f && z !== undefined) {
      const tx: NonNullable<CadNode['text']> = { s, f, z: snapCad(z) };
      const ls = fin(t.ls, -5, 10), lh = fin(t.lh, 0.5, 4), tt = fin(t.t, 0.05, 4), b = fin(t.b, -300, 300);
      if (ls !== undefined && ls) tx.ls = snapCad(ls);
      if (lh !== undefined) tx.lh = Math.round(lh * 100) / 100;
      if (t.al === 'c' || t.al === 'r') tx.al = t.al;
      if (tt !== undefined) tx.t = snapCad(tt);
      if (t.o) tx.o = 1;
      if (b !== undefined && b) tx.b = snapDeg(b);
      if (Array.isArray(t.m) && t.m.length === 4) {
        const m = t.m.map((v) => fin(v, -50, 50));
        if (m.every((v) => v !== undefined)) {
          const q = (m as number[]).map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number, number];
          if (q[0] !== 1 || q[1] !== 0 || q[2] !== 0 || q[3] !== 1) tx.m = q;
        }
      }
      o.text = tx;
    }
  }
  if (r.lock) o.lock = 1;
  if (r.hide) o.hide = 1;
  if (depth === 0 && (r.mov === 1 || r.mov === 2 || r.mov === 3)) o.mov = r.mov;
  return o;
}
/* how many nodes a node is (itself and its children) */
export const nodeCount = (n: CadNode): number => 1 + (n.kids ?? []).reduce((s, k) => s + nodeCount(k), 0);

/* ---------- editing helpers (shared so tests and the editor agree) ---------- */

/* An old drawn wall as a path: its very points, as lines, so it resolves to the same walls. */
export function migrate(n: CadNode): CadNode {
  if (!Array.isArray(n.pts)) return n;
  const { pts, closed, ...rest } = n;
  const path: PathCmd[] = pts.map((p, i): PathCmd => [i ? 'L' : 'M', p[0], p[1]]);
  if (closed) path.push(['Z']);
  return { ...rest, path };
}
/* a primitive as an editable path */
export function primToPathNode(n: CadNode): CadNode {
  if (!n.prim) return n;
  const { prim, ...rest } = n;
  return { ...rest, path: primPath(prim), ...(NZ_KINDS.has(prim.k) ? { nz: 1 as const } : {}) };
}
/* A node baked: its resolved walls as plain paths (one node, or a plain group when it has walls of more than one kind). */
export function bake(n: CadNode, ctx: Ctx): CadNode {
  const ws = nodeWalls({ ...n, name: undefined }, {}, ctx, 0);
  const keep = (w: FlatWall): CadNode => {
    const ring = (r: Pt[], close: boolean): PathCmd[] => [...r.map((p, i): PathCmd => [i ? 'L' : 'M', p[0], p[1]]), ...(close ? [['Z'] as PathCmd] : [])];
    const o: CadNode = { path: [...ring(w.pts, !!w.closed), ...(w.holes ?? []).flatMap((h) => ring(h, true))] };
    if (w.mat) o.mat = w.mat;
    if (w.style) o.style = w.style;
    if (w.ow) o.ow = w.ow;
    if (w.deadly) o.deadly = 1;
    if (w.ghost) o.ghost = 1;
    return o;
  };
  const nodes = ws.map(keep);
  const one: CadNode = nodes.length === 1 ? nodes[0] : { kids: nodes };
  if (n.name) one.name = n.name;
  return one;
}

/* An affine map: p → [a·x + c·y + e, b·x + d·y + f]. */
export type Affine = [number, number, number, number, number, number];
const affineAt = (m: Affine) => (p: Pt): Pt => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
export const translate = (dx: number, dy: number): Affine => [1, 0, 0, 1, dx, dy];
export function rotateAbout(cx: number, cy: number, deg: number): Affine {
  const co = dcos(deg * RAD), si = dsin(deg * RAD);
  return [co, si, -si, co, cx - co * cx + si * cy, cy - si * cx - co * cy];
}
export const scaleAbout = (cx: number, cy: number, sx: number, sy: number): Affine => [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy];
/* a cubic Bézier in place of each arc (for maps that don't keep circles circles) */
function arcsToCubics(cmds: PathCmd[]): PathCmd[] {
  const out: PathCmd[] = [];
  let at: Pt = [0, 0], start: Pt = [0, 0];
  for (const c of cmds) {
    if (c[0] === 'A') {
      /* each quarter or less of the arc as one cubic: split the sweep evenly */
      const th = 4 * datan(c[3]), parts = Math.max(1, Math.ceil(Math.abs(th) / HALF_PI - 1e-9));
      const dx = c[1] - at[0], dy = c[2] - at[1], d = Math.sqrt(dx * dx + dy * dy);
      const half = d / 2, s = half * c[3], off = (s * s - half * half) / (2 * s);
      const cx = (at[0] + c[1]) / 2 + (dy / d) * off, cy = (at[1] + c[2]) / 2 + (-dx / d) * off;
      const k = (4 / 3) * dtan(th / parts / 4);
      let vx = at[0] - cx, vy = at[1] - cy;
      for (let i = 0; i < parts; i++) {
        const a = th / parts, co = dcos(a), si = dsin(a);
        const wx = vx * co - vy * si, wy = vx * si + vy * co;
        const end: Pt = i === parts - 1 ? [c[1], c[2]] : [cx + wx, cy + wy];
        out.push(['C', snapCad(cx + vx - vy * k), snapCad(cy + vy + vx * k), snapCad(cx + wx + wy * k), snapCad(cy + wy - wx * k), snapCad(end[0]), snapCad(end[1])]);
        vx = wx; vy = wy;
      }
      at = [c[1], c[2]];
      continue;
    }
    out.push(c);
    if (c[0] === 'M') { at = [c[1], c[2]]; start = at; } else if (c[0] === 'L') at = [c[1], c[2]];
    else if (c[0] === 'C') at = [c[5], c[6]];
    else if (c[0] === 'Z') at = start;
  }
  return out;
}
const isSimilar = (m: Affine) => Math.abs(m[0] * m[0] + m[1] * m[1] - (m[2] * m[2] + m[3] * m[3])) < 1e-9 && Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-9;
const detOf = (m: Affine) => m[0] * m[3] - m[1] * m[2];
/* how a kind is mirror-symmetric in its own frame: about both axes, its own x axis, its own y axis, or not at all */
const SYM_AX: Partial<Record<PrimKind, 'both' | 'x' | 'y'>> = {
  rect: 'both', circle: 'both', ellipse: 'both', ring: 'both', capsule: 'both', cross: 'both', hexes: 'both',
  ngon: 'y', tri: 'y', star: 'y', heart: 'y', chevron: 'y', funnel: 'y', tear: 'y', twall: 'y', gear: 'y', gapring: 'y',
  arcband: 'x', arrow: 'x',
};
/* kinds sized by w and h along their own axes: a stretch along them keeps the kind (walls keep their thickness,
   rectangles their corner radius) */
const WH_KINDS: ReadonlySet<PrimKind> = new Set<PrimKind>(['rect', 'ellipse', 'capsule', 'cross', 'lwall', 'twall', 'arrow', 'chevron', 'funnel', 'scurve', 'wave', 'zigzag', 'qpipe', 'bolt', 'heart']);
const normDeg = (d: number) => snapDeg((((d % 360) + 540) % 360) - 180);
/* the arcs of a path as cubics, with per-command lists (em, et) spread over the cubics an arc became */
function cubicsWith(n: CadNode): { path: PathCmd[]; em?: (Mat | 0)[]; et?: (string | 0)[] } {
  const path = arcsToCubics(n.path!);
  if (!n.em && !n.et) return { path };
  const spread = <T,>(arr: T[] | undefined): T[] | undefined => {
    if (!arr) return undefined;
    const out: T[] = [];
    n.path!.forEach((c, i) => {
      const parts = c[0] === 'A' ? Math.max(1, Math.ceil(Math.abs(4 * datan(c[3])) / HALF_PI - 1e-9)) : 1;
      for (let j = 0; j < parts; j++) out.push(arr[i]);
    });
    return out.length === path.length ? out : undefined;
  };
  return { path, em: spread(n.em), et: spread(n.et) };
}
/* A node moved, turned, scaled, stretched, sheared or mirrored. Primitives stay primitives when they can: a move, a
   turn, an even scale; a stretch along their own axes (kinds sized by width and height); circles and ellipses under
   anything (they stay ellipses); mirrors of symmetric kinds. Otherwise they become paths that look the same.
   Modifier positions go along. */
export function transformNode(n: CadNode, m: Affine): CadNode {
  const f = affineAt(m);
  const sim = isSimilar(m), flip = detOf(m) < 0;
  const scale = Math.sqrt(Math.abs(detOf(m)));
  const sn = (p: Pt): Pt => { const q = f(p); return [snapCad(q[0]), snapCad(q[1])]; };
  const out: CadNode = { ...n };
  if (n.pts) return transformNode(migrate(n), m);
  if (n.path) {
    if (sim) out.path = mapCmds(n.path, sn, flip);
    else {
      const c = cubicsWith(n);
      out.path = mapCmds(c.path, sn);
      if (n.em) { if (c.em) out.em = c.em; else delete out.em; }
      if (n.et) { if (c.et) out.et = c.et; else delete out.et; }
    }
  }
  if (n.prim) {
    const p = n.prim, k = p.k, ax = SYM_AX[k];
    const c = sn([p.x, p.y]);
    const turn = datan2(m[1], m[0]) / RAD;
    const rot = primVal(p, 'rot');
    const setRot = (np: Prim, d: number) => { const r = normDeg(d); if (r) np.rot = r; else delete np.rot; };
    const toPath = () => {
      delete out.prim;
      const cmds = primPath(p);
      out.path = sim ? mapCmds(cmds, sn, flip) : mapCmds(arcsToCubics(cmds), sn);
      if (NZ_KINDS.has(k)) out.nz = 1;
    };
    /* the kind's own axes after the map (columns of the map times its turn) */
    const th = rot * RAD, co = dcos(th), si = dsin(th);
    const c1: Pt = [m[0] * co + m[2] * si, m[1] * co + m[3] * si], c2: Pt = [-m[0] * si + m[2] * co, -m[1] * si + m[3] * co];
    const l1 = Math.sqrt(c1[0] * c1[0] + c1[1] * c1[1]), l2 = Math.sqrt(c2[0] * c2[0] + c2[1] * c2[1]);
    const orth = Math.abs(c1[0] * c2[0] + c1[1] * c2[1]) < 1e-9 * Math.max(1, l1 * l2);
    if (sim && (!flip || ax || k === 'arc') && !(flip && p.cc)) {
      const np: Prim = { ...p, x: c[0], y: c[1] };
      if (k === 'arc') {
        /* an arc keeps its turn in its start angle; mirrored, it runs back from its end */
        const s0 = primVal(p, 's') + rot, a = primVal(p, 'a');
        np.s = normDeg(flip ? turn - s0 - a : s0 + turn);
        delete np.rot;
      } else {
        /* mirrored: the turn runs the other way (these shapes are symmetric about their own axis) */
        /* (a mirror across a line at angle α: turn is 2α, and a shape's own axis at rot + c goes to 2α - rot - c) */
        setRot(np, flip ? (ax === 'x' ? turn - rot : turn - rot + 180) : rot + turn);
      }
      for (const key of ['w', 'h', 'r', 't', 'cr', 'g'] as const) if (p[key] !== undefined) np[key] = snapCad(p[key]! * scale);
      if (scale !== 1) for (const key of ['w', 'h', 'r', 't', 'cr', 'g'] as const) if (p[key] === undefined && PRIM_DEFAULTS[k][key] !== undefined) np[key] = snapCad((PRIM_DEFAULTS[k][key] as number) * scale);
      if (p.cc) np.cc = p.cc.map((r) => snapCad(r * scale));
      out.prim = np;
    } else if (!sim && (k === 'circle' || k === 'ellipse') && !(k === 'ellipse' && orth && (!flip || ax))) {
      /* an ellipse under any map is an ellipse: its axes from the map's singular values */
      const a = k === 'circle' ? Math.max(0.05, primVal(p, 'r')) : Math.max(0.05, primVal(p, 'w') / 2), b = k === 'circle' ? a : Math.max(0.05, primVal(p, 'h') / 2);
      const P = a * a * c1[0] * c1[0] + b * b * c2[0] * c2[0], Q = a * a * c1[0] * c1[1] + b * b * c2[0] * c2[1], S = a * a * c1[1] * c1[1] + b * b * c2[1] * c2[1];
      const D = Math.sqrt(((P - S) / 2) * ((P - S) / 2) + Q * Q);
      const s1 = Math.sqrt((P + S) / 2 + D), s2 = Math.sqrt(Math.max(0, (P + S) / 2 - D));
      const np: Prim = { k: 'ellipse', x: c[0], y: c[1], w: snapCad(2 * s1), h: snapCad(Math.max(0.1, 2 * s2)) };
      setRot(np, (0.5 * datan2(2 * Q, P - S)) / RAD);
      out.prim = np;
    } else if (!sim && WH_KINDS.has(k) && orth && (!flip || ax) && !(flip && p.cc)) {
      /* a stretch along its own axes: still one, wider or taller */
      const det = c1[0] * c2[1] - c1[1] * c2[0];
      const np: Prim = { ...p, x: c[0], y: c[1], w: snapCad(primVal(p, 'w') * l1), h: snapCad(primVal(p, 'h') * l2) };
      setRot(np, datan2(c1[1], c1[0]) / RAD + (det < 0 && ax === 'y' ? 180 : 0));
      out.prim = np;
    } else toPath();
  }
  if (n.kids) out.kids = n.kids.map((k) => transformNode(k, m));
  if (n.mods) out.mods = n.mods.map((md): Mod => {
    if (md.k === 'array') { const a = f([md.dx, md.dy]), o = f([0, 0]); return { ...md, dx: snapCad(a[0] - o[0]), dy: snapCad(a[1] - o[1]) }; }
    if (md.k === 'radial') { const c = sn([md.cx, md.cy]); return { ...md, cx: c[0], cy: c[1] }; }
    if (md.k === 'offset') return { ...md, d: snapCad(md.d * scale) };
    if (md.k === 'outline') return { ...md, t: snapCad(md.t * scale) };
    if (md.k === 'chamfer') return { ...md, d: snapCad(md.d * scale) };
    if (md.k === 'fillet') return { ...md, r: snapCad(md.r * scale), ...(md.per ? { per: md.per.map(([i, r]) => [i, snapCad(r * scale)] as [number, number]) } : {}) };
    return md;
  });
  /* a one-way line mirrored lets you through from the other side, unless it flips back */
  if (flip && n.ow) out.ow = (-n.ow) as 1 | -1;
  return out;
}

/* the box around a node's walls (null when it has none) */
export function nodeBox(n: CadNode, ctx: Ctx): { x0: number; y0: number; x1: number; y1: number } | null {
  const ws = resolveNode(n, ctx);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of ws) for (const p of w.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return x0 <= x1 ? { x0, y0, x1, y1 } : null;
}

/* ---------- unions for importing (the editor's SVG import; not bounded by WORK_PTS, it runs in the editor only) ---------- */
/* Each set of rings filled even-odd on its own (a shape with its holes), then all of them joined: polygons with holes,
   outsides clockwise. Slivers drop as in every boolean. */
export function unionShapes(sets: Pt[][][]): Pt[][][] {
  const one = (rings: Pt[][], f: 'eo' | 'nz'): Poly[] => {
    const c = new ClipperLib.Clipper(ClipperLib.Clipper.ioStrictlySimple);
    for (const r of rings) if (r.length >= 3) c.AddPath(toI(r), PT().ptSubject, true);
    const tree = new ClipperLib.PolyTree();
    const ft = f === 'eo' ? PFT().pftEvenOdd : PFT().pftNonZero;
    c.Execute(CT().ctUnion, tree, ft, ft);
    return treePolys(tree);
  };
  const each = sets.flatMap((s) => one(s, 'eo'));
  return one(ringsOf(each), 'nz').map((p) => p.rings);
}

/* ---------- the knife ---------- */
/* does segment ab cross any edge of these walls? */
function knifeHits(ws: FlatWall[], a: Pt, b: Pt) {
  for (const w of ws) for (const r of w.closed ? [w.pts, ...(w.holes ?? [])] : [w.pts]) {
    for (let i = 0; i < (w.closed ? r.length : r.length - 1); i++) if (segsMeet(a, b, r[i], r[(i + 1) % r.length])) return true;
  }
  return false;
}
/* walls as plain path nodes (one node; a plain group when there are closed walls and lines both) */
function wallsToNode(ws: FlatWall[], like: CadNode): CadNode | null {
  if (!ws.length) return null;
  const ring = (r: Pt[], close: boolean): PathCmd[] => [...r.map((p, i): PathCmd => [i ? 'L' : 'M', p[0], p[1]]), ...(close ? [['Z'] as PathCmd] : [])];
  const attrs = (o: CadNode) => {
    if (like.mat) o.mat = like.mat;
    if (like.style) o.style = like.style;
    if (like.deadly) o.deadly = 1;
    if (like.ghost) o.ghost = 1;
    return o;
  };
  const closed = ws.filter((w) => w.closed), open = ws.filter((w) => !w.closed);
  const solid = closed.length ? attrs({ path: closed.flatMap((w) => [...ring(w.pts, true), ...(w.holes ?? []).flatMap((h) => ring(h, true))]) }) : null;
  const lines = open.length ? attrs({ path: open.flatMap((w) => ring(w.pts, false)), ...(like.ow ? { ow: like.ow } : {}) }) : null;
  return solid && lines ? { kids: [solid, lines] } : solid ?? lines;
}
/* A node cut in two along the line through a and b (the knife), each side its own plain shape keeping the node's
   material and play. Null when the segment from a to b doesn't cross it, or one side would be empty. */
export function splitNode(n: CadNode, a: Pt, b: Pt, ctx: Ctx): [CadNode, CadNode] | null {
  const ws = nodeWalls({ ...n, name: undefined }, {}, ctx, 0);
  if (!knifeHits(ws, a, b)) return null;
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.sqrt(dx * dx + dy * dy);
  if (l < 1e-6) return null;
  const ux = dx / l, uy = dy / l, L = 4000;
  const half = (sgn: number): Pt[] => {
    const nx = -uy * sgn, ny = ux * sgn;
    const p0: Pt = [a[0] - ux * L, a[1] - uy * L], p1: Pt = [a[0] + ux * L, a[1] + uy * L];
    const r: Pt[] = [p0, p1, [p1[0] + nx * L, p1[1] + ny * L], [p0[0] + nx * L, p0[1] + ny * L]];
    return ringArea2(r) < 0 ? r.reverse() : r;
  };
  const side = (sgn: number): FlatWall[] => {
    const hp = [half(sgn)];
    const out: FlatWall[] = [];
    for (const w of ws) {
      const g: Geo = w.closed ? { polys: clip('and', [w.pts, ...(w.holes ?? [])], hp), lines: [] } : { polys: [], lines: clipLines('and', [{ pts: w.pts }], hp) };
      out.push(...wallsOf(g, { mat: w.mat, style: w.style, ow: w.ow, deadly: w.deadly, ghost: w.ghost }, 0));
    }
    return out;
  };
  const A = wallsToNode(side(1), n), B = wallsToNode(side(-1), n);
  if (!A || !B) return null;
  if (n.name) { A.name = `${n.name} 1`.slice(0, 40); B.name = `${n.name} 2`.slice(0, 40); }
  return [A, B];
}

/* ---------- narrow gaps (editor warning) ---------- */
/* Places where two walls (CAD walls, or a CAD wall and a solid cell) leave a gap narrower than a ball: a ball could
   wedge there. Returns up to `max` spots with the gap's width. */
export function narrowGaps(walls: FlatWall[], solidAt: (x: number, y: number) => boolean, max = 12): { x: number; y: number; gap: number }[] {
  const segs: { a: Pt; b: Pt; w: number }[] = [];
  walls.forEach((w, wi) => {
    if (w.ghost) return;
    for (const r of w.closed ? [w.pts, ...(w.holes ?? [])] : [w.pts]) for (let i = 0; i < (w.closed ? r.length : r.length - 1); i++) segs.push({ a: r[i], b: r[(i + 1) % r.length], w: wi });
  });
  const B = 2, grid = new Map<number, number[]>();
  segs.forEach((s, i) => {
    for (let y = Math.floor(Math.min(s.a[1], s.b[1]) / B); y <= Math.floor(Math.max(s.a[1], s.b[1]) / B); y++) for (let x = Math.floor(Math.min(s.a[0], s.b[0]) / B); x <= Math.floor(Math.max(s.a[0], s.b[0]) / B); x++) {
      const k = y * 4096 + x;
      const l = grid.get(k);
      if (l) l.push(i); else grid.set(k, [i]);
    }
  });
  const near = (p: Pt, s: { a: Pt; b: Pt }): [number, Pt] => {
    const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - s.a[0]) * dx + (p[1] - s.a[1]) * dy) / l2));
    const q: Pt = [s.a[0] + dx * t, s.a[1] + dy * t];
    return [Math.sqrt(sq(p, q)), q];
  };
  const inSolid = (x: number, y: number) => solidAt(Math.floor(x), Math.floor(y)) || walls.some((w) => w.closed && !w.ghost && insideWall(w, x, y));
  const out: { x: number; y: number; gap: number }[] = [];
  const seen = new Set<number>();
  for (const s of segs) {
    if (out.length >= max) break;
    const p: Pt = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
    let best = Infinity, bq: Pt | null = null;
    for (let y = Math.floor((p[1] - CAD_GAP) / B); y <= Math.floor((p[1] + CAD_GAP) / B); y++) for (let x = Math.floor((p[0] - CAD_GAP) / B); x <= Math.floor((p[0] + CAD_GAP) / B); x++) {
      for (const j of grid.get(y * 4096 + x) ?? []) {
        const o = segs[j];
        if (o.w === s.w) continue;
        const [d, q] = near(p, o);
        if (d < best) { best = d; bq = q; }
      }
    }
    /* a solid cell close by counts too */
    for (let y = Math.floor(p[1] - CAD_GAP); y <= Math.floor(p[1] + CAD_GAP); y++) for (let x = Math.floor(p[0] - CAD_GAP); x <= Math.floor(p[0] + CAD_GAP); x++) {
      if (!solidAt(x, y)) continue;
      const q: Pt = [Math.max(x, Math.min(x + 1, p[0])), Math.max(y, Math.min(y + 1, p[1]))];
      const d = Math.sqrt(sq(p, q));
      if (d > 0.02 && d < best) { best = d; bq = q; }
    }
    if (!bq || best >= CAD_GAP || best < 0.05) continue;
    /* only a gap with open floor in the middle (not two edges of one solid mass) */
    const mx = (p[0] + bq[0]) / 2, my = (p[1] + bq[1]) / 2;
    if (inSolid(mx, my)) continue;
    const key = Math.floor(mx) * 4096 + Math.floor(my);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ x: mx, y: my, gap: best });
  }
  return out;
}
