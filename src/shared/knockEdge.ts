import { isVoidChar } from './map';

type Grid = { grid: string[][]; w: number; h: number };

const EDGE = {
  /* blur passes ([1, 2, 1] / 4 along the outline's points; about half a tile apart) */
  passes: 14,
  /* the most a point moves from the traced outline (tiles), then a light blur over the kinks that leaves */
  keep: 0.45,
  after: 3,
  /* loops smaller than this (tiles²) after smoothing are dropped (a lone tile of floor or void) */
  minArea: 0.3,
} as const;

interface KnockEdge {
  /* the loops, each x0, y0, x1, y1, ... (closed) */
  loops: Float64Array[];
  /* per tile: 1 when the outline passes through it (ask the loops), else 0 (its char says) */
  edge: Uint8Array;
  /* per tile row: the outline's segments crossing that row, x0, y0, x1, y1 each */
  rows: Float64Array[];
}

const cache = new WeakMap<object, KnockEdge>();

/* floor at tile (x, y): anything but empty space (posts count, they stand on the platform); off the map is void */
const solid = (m: Grid, x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && !isVoidChar(m.grid[y][x]);

/* the outline through the tile centres: segments between the midpoints of each cell's sides (in half tiles, so the
   keys are whole numbers); a cell with floor on two opposite corners keeps them apart */
function trace(m: Grid): number[][] {
  const segs: [number, number, number, number][] = [];
  for (let j = -1; j < m.h; j++) for (let i = -1; i < m.w; i++) {
    const tl = solid(m, i, j), tr = solid(m, i + 1, j), br = solid(m, i + 1, j + 1), bl = solid(m, i, j + 1);
    /* the sides' midpoints, in half tiles: tile centres sit at odd half-tile coordinates */
    const T: [number, number] = [2 * i + 2, 2 * j + 1], R: [number, number] = [2 * i + 3, 2 * j + 2];
    const B: [number, number] = [2 * i + 2, 2 * j + 3], L: [number, number] = [2 * i + 1, 2 * j + 2];
    if (tl && br && !tr && !bl) {
      segs.push([...T, ...L], [...R, ...B]);
      continue;
    }
    if (tr && bl && !tl && !br) {
      segs.push([...T, ...R], [...L, ...B]);
      continue;
    }
    const cut: [number, number][] = [];
    if (tl !== tr) cut.push(T);
    if (tr !== br) cut.push(R);
    if (br !== bl) cut.push(B);
    if (bl !== tl) cut.push(L);
    if (cut.length === 2) segs.push([...cut[0], ...cut[1]]);
  }
  /* chain them into loops: every midpoint is the end of exactly two segments */
  const key = (x: number, y: number) => (y + 4) * 65536 + (x + 4);
  const at = new Map<number, number[]>();
  segs.forEach((s, n) => {
    for (const k of [key(s[0], s[1]), key(s[2], s[3])]) {
      const l = at.get(k);
      if (l) l.push(n);
      else at.set(k, [n]);
    }
  });
  const used = new Uint8Array(segs.length);
  const loops: number[][] = [];
  for (let n0 = 0; n0 < segs.length; n0++) {
    if (used[n0]) continue;
    const pts: number[] = [];
    let n = n0, x = segs[n0][0], y = segs[n0][1];
    for (;;) {
      used[n] = 1;
      pts.push(x / 2, y / 2);
      const s = segs[n];
      const [nx, ny] = s[0] === x && s[1] === y ? [s[2], s[3]] : [s[0], s[1]];
      const next = (at.get(key(nx, ny)) ?? []).find((k) => !used[k]);
      x = nx;
      y = ny;
      if (next === undefined) break;
      n = next;
    }
    if (pts.length >= 6) loops.push(pts);
  }
  return loops;
}

/* one blur of a closed loop: each point to (prev + 2 · it + next) / 4 */
function blur(p: Float64Array): Float64Array {
  const n = p.length / 2, out = new Float64Array(p.length);
  for (let i = 0; i < n; i++) {
    const a = ((i + n - 1) % n) * 2, b = i * 2, c = ((i + 1) % n) * 2;
    out[b] = (p[a] + 2 * p[b] + p[c]) / 4;
    out[b + 1] = (p[a + 1] + 2 * p[b + 1] + p[c + 1]) / 4;
  }
  return out;
}
const blurN = (p: Float64Array, k: number) => {
  let q = p;
  for (let i = 0; i < k; i++) q = blur(q);
  return q;
};
function area(p: Float64Array) {
  let s = 0;
  const n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
  }
  return Math.abs(s) / 2;
}

/* a traced loop smoothed: S = blur^k, then 2S - S(S) (keeps a round platform its size), each point within EDGE.keep
   of the trace, then a light blur */
function smooth(src: number[]): Float64Array {
  const p = Float64Array.from(src);
  const s = blurN(p, EDGE.passes), ss = blurN(s, EDGE.passes);
  const out = new Float64Array(p.length);
  for (let i = 0; i < p.length; i += 2) {
    let dx = 2 * s[i] - ss[i] - p[i], dy = 2 * s[i + 1] - ss[i + 1] - p[i + 1];
    const d2 = dx * dx + dy * dy;
    if (d2 > EDGE.keep * EDGE.keep) {
      const k = EDGE.keep / Math.sqrt(d2);
      dx *= k;
      dy *= k;
    }
    out[i] = p[i] + dx;
    out[i + 1] = p[i + 1] + dy;
  }
  return blurN(out, EDGE.after);
}

/* the map's smooth edge (per map) */
export function knockEdge(m: Grid): KnockEdge {
  const had = cache.get(m);
  if (had) return had;
  const W = m.w, H = m.h;
  const edge = new Uint8Array(W * H);
  const rowSegs: number[][] = Array.from({ length: H }, () => []);
  const loops: Float64Array[] = [];
  const mark = (ax: number, ay: number, bx: number, by: number) => {
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx))), x1 = Math.min(W - 1, Math.floor(Math.max(ax, bx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by))), y1 = Math.min(H - 1, Math.floor(Math.max(ay, by)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) edge[y * W + x] = 1;
  };
  for (const raw of trace(m)) {
    const q = smooth(raw);
    const n = q.length / 2;
    /* (the tiles the trace and the smoothed loop both pass through ask the loops, a dropped loop's too) */
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      mark(raw[i * 2], raw[i * 2 + 1], raw[j * 2], raw[j * 2 + 1]);
      mark(q[i * 2], q[i * 2 + 1], q[j * 2], q[j * 2 + 1]);
    }
    if (area(q) < EDGE.minArea) continue;
    loops.push(q);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = q[i * 2], ay = q[i * 2 + 1], bx = q[j * 2], by = q[j * 2 + 1];
      const y0 = Math.max(0, Math.floor(Math.min(ay, by))), y1 = Math.min(H - 1, Math.floor(Math.max(ay, by)));
      for (let y = y0; y <= y1; y++) rowSegs[y].push(ax, ay, bx, by);
    }
  }
  const e: KnockEdge = { loops, edge, rows: rowSegs.map((r) => Float64Array.from(r)) };
  cache.set(m, e);
  return e;
}

/* over the void here, by the smooth edge: off the map, or outside the loops */
export function knockOffEdge(m: Grid, x: number, y: number): boolean {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= m.w || cy >= m.h) return true;
  const e = knockEdge(m);
  if (!e.edge[cy * m.w + cx]) return isVoidChar(m.grid[cy][cx]);
  /* even-odd: crossings of a ray from here to the right */
  const r = e.rows[cy];
  let inside = false;
  for (let i = 0; i < r.length; i += 4) {
    const ay = r[i + 1], by = r[i + 3];
    if (ay > y === by > y) continue;
    const ax = r[i], bx = r[i + 2];
    if (ax + ((y - ay) * (bx - ax)) / (by - ay) > x) inside = !inside;
  }
  return !inside;
}
