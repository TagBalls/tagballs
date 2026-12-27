import ClipperLib from 'clipper-lib';
import { charAt, diagHalfOutside, isDiagChar, isSolidChar, isVoidChar, tileOutline, type ParsedMap } from '../../shared/map';

const BAND = { thick: 0.65, rConvex: 0.12, rConcave: 0.06 };
/* live switch: off draws the walls tile by tile as before (the map editor, which shows every wall cell) */
export const WALL_BAND_LIVE = { on: true };

type Pt = [number, number];
export interface WallBand {
  /* closed rings in tiles, the wall on the left of travel (outer rings one way, holes the other: nonzero fill) */
  rings: Pt[][];
  /* each ring's box: x0, y0, x1, y1 */
  boxes: number[][];
  /* the floor drawn under the walls next to it, so an eased convex corner shows floor: F grown a little past the radius */
  under: Pt[][];
}
/* Clipper's integer grid: units per tile */
const S = 4096;
type IP = { X: number; Y: number };
const toI = (r: Pt[]): IP[] => r.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
const sq = (x: number, y: number): Pt[] => [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
const CL = () => ClipperLib;

function union(rings: Pt[][] | IP[][], already = false): IP[][] {
  const c = new (CL().Clipper)();
  c.AddPaths(already ? (rings as IP[][]) : (rings as Pt[][]).map(toI), CL().PolyType.ptSubject, true);
  const out: IP[][] = [];
  c.Execute(CL().ClipType.ctUnion, out, CL().PolyFillType.pftNonZero, CL().PolyFillType.pftNonZero);
  return out;
}
function bool(op: 'and' | 'or', a: IP[][], b: IP[][]): IP[][] {
  const c = new (CL().Clipper)();
  c.AddPaths(a, CL().PolyType.ptSubject, true);
  c.AddPaths(b, CL().PolyType.ptClip, true);
  const out: IP[][] = [];
  c.Execute(op === 'and' ? CL().ClipType.ctIntersection : CL().ClipType.ctUnion, out, CL().PolyFillType.pftNonZero, CL().PolyFillType.pftNonZero);
  return out;
}
function grow(p: IP[][], d: number, mitre: boolean): IP[][] {
  if (!p.length || Math.abs(d) < 1e-9) return p;
  const co = new (CL().ClipperOffset)(4, 0.0015 * S);
  co.AddPaths(p, mitre ? CL().JoinType.jtMiter : CL().JoinType.jtRound, CL().EndType.etClosedPolygon);
  const out: IP[][] = [];
  co.Execute(out, d * S);
  return out;
}

/* the cells of the outer mass (1) and of the wall drawn whole (2); 0 not a wall */
function wallKinds(m: ParsedMap): Uint8Array {
  const { w, h, grid } = m, kind = new Uint8Array(w * h), seen = new Int32Array(w * h).fill(-1);
  const wall = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !isVoidChar(grid[y][x]) && (isSolidChar(grid[y][x]) || isDiagChar(grid[y][x]));
  for (let y0 = 0; y0 < h; y0++) for (let x0 = 0; x0 < w; x0++) {
    if (seen[y0 * w + x0] >= 0 || !wall(x0, y0)) continue;
    const cells: number[] = [y0 * w + x0];
    seen[y0 * w + x0] = y0 * w + x0;
    let outer = false;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k], x = i % w, y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) outer = true;
      if (isDiagChar(grid[y][x]) && diagHalfOutside(m, x, y)) outer = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (!dx || !dy) if (isVoidChar(charAt(m, nx, ny))) outer = true;
        if (!wall(nx, ny) || seen[ny * w + nx] >= 0) continue;
        seen[ny * w + nx] = i;
        cells.push(ny * w + nx);
      }
    }
    for (const i of cells) {
      const x = i % w, y = (i - x) / w, c = grid[y][x];
      const plain = (c === '#' || isDiagChar(c)) && !m.mat[i];
      kind[i] = outer && plain ? 1 : 2;
    }
  }
  return kind;
}

const CACHE = new WeakMap<object, { key: string; band: WallBand }>();
export function wallBand(m: ParsedMap): WallBand {
  const key = `${BAND.thick}|${BAND.rConvex}|${BAND.rConcave}`;
  const had = CACHE.get(m);
  if (had && had.key === key) return had.band;
  const { w, h, grid } = m, kind = wallKinds(m);
  const floor: Pt[][] = [], trim: Pt[][] = [], whole: Pt[][] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = grid[y][x], k = kind[y * w + x];
    if (isVoidChar(c)) continue;
    if (isDiagChar(c)) {
      const poly = tileOutline(c, x, y)!;
      (k === 1 ? trim : whole).push(poly);
      if (!diagHalfOutside(m, x, y)) {
        /* the open half: the square's corner the wall triangle leaves out, with its two neighbours */
        const q = sq(x, y), i = q.findIndex((p) => !poly.some((v) => v[0] === p[0] && v[1] === p[1]));
        floor.push([q[(i + 3) % 4], q[i], q[(i + 1) % 4]]);
      }
      continue;
    }
    if (k === 1) trim.push(sq(x, y));
    else if (k === 2) whole.push(sq(x, y));
    else floor.push(sq(x, y));
  }
  const F = union(floor);
  const reach = grow(F, BAND.thick, true);
  let B = bool('or', bool('and', reach, union(trim)), union(whole));
  /* eased corners: an opening rounds the convex ones, a closing the concave ones */
  B = grow(grow(B, -BAND.rConvex, false), BAND.rConvex, false);
  B = grow(grow(B, BAND.rConcave, false), -BAND.rConcave, false);
  B = union(B, true);
  const rings: Pt[][] = [], boxes: number[][] = [];
  for (const r of B) {
    if (r.length < 3) continue;
    const ring = r.map((p) => [p.X / S, p.Y / S] as Pt);
    rings.push(ring);
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
  }
  const ringsOf = (p: IP[][]) => p.filter((r) => r.length >= 3).map((r) => r.map((q) => [q.X / S, q.Y / S] as Pt));
  const band = { rings, boxes, under: ringsOf(grow(F, BAND.rConvex + 0.04, false)) };
  CACHE.set(m, { key, band });
  return band;
}
