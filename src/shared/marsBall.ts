/* Mars balls (constants.ts MARS_ID0): where one starts. On its own tile, the map's position for it: a classic map puts
   one in a corner nook it doesn't quite fit (Lockhart's corners: the nook's largest clear circle is 0.875 tiles, the
   ball 0.975), and the physics wedges it there, at rest, inside the nook, as the classic game does (a ball started on
   (4, 1) settles at about (5.03, 1.77) in 10 ticks). A ball is moved only when its tile can't hold it at all: walls
   closer to the tile's middle than the radius less SETTLE (a ball that overlaps a wall that deep could be pushed through
   it). Then it goes to the nearest spot clear of walls (corner pieces as their triangles, empty space as wall), searched
   in 1/16 tile steps out to 3 tiles, among cells reachable from its tile without crossing a wall, so it never leaves the
   region its tile is in; among spots within NEAR of that nearest one, the nearest that covers no piece (a boost pad,
   portal, spawn, flag, bomb, powerup or button) wins. Nothing fits: the tile's middle. The room uses it; the client
   only ever sees where the ball is. */
import { charAt, isDiagChar, isSolidChar, type MapDef, type ParsedMap } from './map';

/* the solid triangle of each corner piece: 7 top-left, 9 top-right, 1 bottom-left, 3 bottom-right */
const TRI: Record<string, [number, number][]> = {
  '7': [[0, 0], [1, 0], [0, 1]],
  '9': [[0, 0], [1, 0], [1, 1]],
  '1': [[0, 0], [0, 1], [1, 1]],
  '3': [[1, 0], [1, 1], [0, 1]],
};

function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
}

/* does a circle of radius r at (x, y) touch a wall? */
function circleHitsWall(m: Pick<ParsedMap, 'grid' | 'w' | 'h'>, x: number, y: number, r: number): boolean {
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
    const c = charAt(m, cx, cy);
    const tri = isDiagChar(c) ? TRI[c] : undefined;
    if (tri) {
      const [a, b, d] = tri.map(([u, v]) => [cx + u, cy + v] as const);
      const s = (p: readonly [number, number], q: readonly [number, number]) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
      const s1 = s(a, b), s2 = s(b, d), s3 = s(d, a);
      if ((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)) return true;
      if (Math.min(segDist2(x, y, a[0], a[1], b[0], b[1]), segDist2(x, y, b[0], b[1], d[0], d[1]), segDist2(x, y, d[0], d[1], a[0], a[1])) < r * r) return true;
      continue;
    }
    if (!isSolidChar(c) && c !== ' ' && !isDiagChar(c)) continue;
    const nx = Math.max(cx, Math.min(x, cx + 1)), ny = Math.max(cy, Math.min(y, cy + 1));
    if ((x - nx) ** 2 + (y - ny) ** 2 < r * r) return true;
  }
  return false;
}

/* pieces a mars ball would rather not start on */
const PIECES = new Set(['o', 'm', 'n', 'p', 'r', 'b', 'R', 'B', 'Y', '@', '%', 'x']);
/* does a circle of radius r at (x, y) cover a piece (a tile, or a spawn zone's middle tile)? */
function circleCoversPiece(m: Pick<ParsedMap, 'grid' | 'w' | 'h'> & { def?: Pick<MapDef, 'spawnZones'> }, x: number, y: number, r: number): boolean {
  const touches = (cx: number, cy: number) => {
    const nx = Math.max(cx, Math.min(x, cx + 1)), ny = Math.max(cy, Math.min(y, cy + 1));
    return (x - nx) ** 2 + (y - ny) ** 2 < r * r;
  };
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
    if (PIECES.has(charAt(m, cx, cy)) && touches(cx, cy)) return true;
  }
  for (const z of m.def?.spawnZones ?? []) if (touches(Math.floor(z.x), Math.floor(z.y))) return true;
  return false;
}

/* a spot this much farther (tiles) than the nearest still counts as a tie when it covers no piece */
const NEAR = 0.25;
const STEP = 1 / 16, REACH = 3;
/* the offsets searched, nearest first (ties in a fixed order, so the server and any port agree) */
let OFFS: [number, number][] | null = null;
const offsets = () => {
  if (OFFS) return OFFS;
  const n = Math.round(REACH / STEP), out: [number, number, number][] = [];
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if (i * i + j * j <= n * n) out.push([i, j, i * i + j * j]);
  out.sort((a, b) => a[2] - b[2] || a[1] - b[1] || a[0] - b[0]);
  return (OFFS = out.map(([i, j]) => [i * STEP, j * STEP]));
};

/* how deep (tiles) a ball on its own tile may overlap the walls and still start there (the physics settles it) */
const SETTLE = 0.5;

/* the cells reachable from (tx, ty) without crossing a wall (corner pieces count as open: half of one is), out to REACH
   tiles each way (a cell's key: y * w + x) */
function regionOf(m: Pick<ParsedMap, 'grid' | 'w' | 'h'>, tx: number, ty: number): Set<number> {
  const out = new Set<number>([ty * m.w + tx]);
  const q: [number, number][] = [[tx, ty]];
  const span = Math.ceil(REACH) + 1;
  while (q.length) {
    const [x, y] = q.pop()!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = ny * m.w + nx;
      if (Math.abs(nx - tx) > span || Math.abs(ny - ty) > span || out.has(k)) continue;
      const c = charAt(m, nx, ny);
      if (c === ' ' || (isSolidChar(c) && !isDiagChar(c))) continue;
      out.add(k);
      q.push([nx, ny]);
    }
  }
  return out;
}

/* where a mars ball of radius r on the tile (tx, ty) starts */
export function marsSpot(m: Pick<ParsedMap, 'grid' | 'w' | 'h'> & { def?: Pick<MapDef, 'spawnZones'> }, tx: number, ty: number, r: number): { x: number; y: number } {
  const x0 = tx + 0.5, y0 = ty + 0.5;
  if (!circleHitsWall(m, x0, y0, Math.max(0, r - SETTLE))) return { x: x0, y: y0 };
  const region = regionOf(m, tx, ty);
  /* (a hair of room, so it starts clear of the wall's skin) */
  const rr = r + 0.01;
  let first: { x: number; y: number } | null = null, d0 = 0;
  for (const [dx, dy] of offsets()) {
    const d = Math.hypot(dx, dy);
    if (first && d > d0 + NEAR) break;
    const x = x0 + dx, y = y0 + dy;
    if (!region.has(Math.floor(y) * m.w + Math.floor(x)) || circleHitsWall(m, x, y, rr)) continue;
    if (!circleCoversPiece(m, x, y, r)) return { x, y };
    if (!first) (first = { x, y }), (d0 = d);
  }
  return first ?? { x: x0, y: y0 };
}
