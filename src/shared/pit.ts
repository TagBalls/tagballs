import { PIT_TILE } from './constants';
import type { MapDef, ParsedMap } from './map';

export { PIT_TILE };
/* r: a pit ball's radius (tiles); density (a player's ball is 1: a pit ball weighs about a tenth of one); friction and
   bounce; drag top-down and on a gravity map; max: pit balls per map (measured: scripts/sand-pit-test.ts, a full pit
   with 8 Expert bots keeps the room's tick p99 under 4 ms, and its share of the snapshots is in that test's output);
   escape: ticks out of the pit before a ball comes back; keyframe: how often a pit ball at rest is sent anyway; every:
   a moving one is sent every this many ticks (or at once when it's hit); settle: slower than this (tiles/s) it stops */
export const PIT = { r: 0.2, density: 0.5, friction: 0.3, restitution: 0.2, dampTop: 4.5, dampSide: 0.15, max: 120, escape: 180, keyframe: 180, every: 3, settle: 0.25, densitySide: 0.3, frictionSide: 0.3, partReach: 0.3, partAccel: 45, maxSide: 90 } as const;
/* the most pit balls a map can have: a gravity map's settle into a pile, every ball touching six, which costs more to
   run (measured, scripts/sand-pit-test.ts), so fewer there */
export const pitCap = (def: Pick<MapDef, 'gravity'>) => (def.gravity ? PIT.maxSide : PIT.max);
/* how full a tile is (Sparse 2, Normal 3, Packed 4 pit balls a tile on average) */
/* (saved as the share of 4 a tile, pieceOpts k: 0.5, 0.75, 1) */
export const PIT_FILLS = [0.5, 0.75, 1] as const;
const PIT_PER_TILE = 4;
export const PIT_FILL_NAMES = ['Sparse', 'Normal', 'Packed'] as const;
/* the cheerful palette pit balls are drawn in (by ball, at random but the same for everyone) */
export const PIT_COLORS = ['#ff4f6d', '#ffa630', '#ffe14d', '#3ddc84', '#38b6ff', '#a26bff', '#ff7ac6'] as const;

const snapTo = (list: readonly number[], v: number) => list.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), list[0]);
type DefLike = Pick<MapDef, 'tiles' | 'pieceOpts' | 'gravity'>;

/* a pit tile's fill (balls a tile) and whether it has its rim */
export function pitFillAt(def: Pick<MapDef, 'pieceOpts'>, x: number, y: number): number {
  const k = def.pieceOpts?.[`${x},${y}`]?.k;
  return typeof k === 'number' && Number.isFinite(k) ? snapTo(PIT_FILLS, k) : PIT_FILLS[1];
}
/* pit balls a tile wants on average */
const pitBallsAt = (def: Pick<MapDef, 'pieceOpts'>, x: number, y: number) => pitFillAt(def, x, y) * PIT_PER_TILE;
export const pitRimAt = (def: Pick<MapDef, 'pieceOpts'>, x: number, y: number) => def.pieceOpts?.[`${x},${y}`]?.rim !== 0;

/* does the map have a pit (on the ground)? */
export const defHasPit = (def: Pick<MapDef, 'tiles'>) => def.tiles.some((r) => r.includes(PIT_TILE));
const has = new WeakMap<object, boolean>();
export function hasPit(m: ParsedMap | null | undefined): boolean {
  if (!m) return false;
  let v = has.get(m.def);
  if (v === undefined) has.set(m.def, (v = defHasPit(m.def)));
  return v;
}
/* is (x, y) over a pit tile (the ground's) */
export const inPit = (m: ParsedMap, x: number, y: number) => m.grid[Math.floor(y)]?.[Math.floor(x)] === PIT_TILE;

/* the pit tiles, in map order */
export function pitCells(def: Pick<MapDef, 'tiles'>): [number, number][] {
  const out: [number, number][] = [];
  def.tiles.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === PIT_TILE) out.push([x, y]);
  });
  return out;
}
/* how many pit balls the map's pits ask for (before the cap) */
export function pitWanted(def: DefLike): number {
  let n = 0;
  for (const [x, y] of pitCells(def)) n += pitBallsAt(def, x, y);
  return Math.round(n);
}

/* small whole-number hash */
const hash = (a: number, b: number, c = 0) => {
  let h = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

/* Where each pit ball starts, and its color (an index into PIT_COLORS): each tile's share of its fill (scaled down so
   the map has at most PIT.max), at the four quarter points of the tile in an order of its own, nudged a little so a
   pit doesn't read as a grid. The same on every machine. */
interface PitBall { x: number; y: number; c: number }
const layouts = new WeakMap<object, PitBall[]>();
export function pitLayout(def: DefLike): PitBall[] {
  const hit = layouts.get(def);
  if (hit) return hit;
  const cells = pitCells(def);
  const want = pitWanted(def);
  if (def.gravity) {
    const out = stacked(def, Math.min(pitCap(def), want));
    layouts.set(def, out);
    return out;
  }
  const scale = want > pitCap(def) ? pitCap(def) / want : 1;
  const out: PitBall[] = [];
  let acc = 0;
  for (const [x, y] of cells) {
    acc += pitBallsAt(def, x, y) * scale;
    let n = Math.min(4, Math.floor(acc + 1e-9));
    acc -= n;
    if (out.length + n > pitCap(def)) n = pitCap(def) - out.length;
    const h = hash(x, y);
    /* (a rotation of the four quarter points, so tiles with fewer balls don't all fill the same corner) */
    for (let i = 0; i < n; i++) {
      const q = (i + h) % 4;
      const jx = ((hash(x, y, i + 1) % 61) - 30) / 1000, jy = ((hash(y, x, i + 7) % 61) - 30) / 1000;
      out.push({ x: x + (q & 1 ? 0.75 : 0.25) + jx, y: y + (q & 2 ? 0.75 : 0.25) + jy, c: hash(x, y, i + 31) % PIT_COLORS.length });
    }
  }
  layouts.set(def, out);
  return out;
}

/* A gravity map's pit balls start settled: hex-packed rows from each pit's floor up (spacing a ball's width, rows
   r·√3 apart, every other row half a ball over), lowest rows first across every pit, only where a whole ball fits in
   pit tiles, until there are n. So the first frame already shows a resting pile, the same on every machine. */
function stacked(def: DefLike, n: number): PitBall[] {
  const r = PIT.r, rowH = r * Math.sqrt(3), h = def.tiles.length;
  const isP = (x: number, y: number) => y >= 0 && y < h && def.tiles[y][x] === PIT_TILE;
  /* each run of pit tiles down a column: its top and its floor (the tile under its lowest pit tile) */
  const pts: { k: number; x: number; y: number }[] = [];
  const W = Math.max(0, ...def.tiles.map((row) => row.length));
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < h; y++) {
      if (!isP(x, y) || isP(x, y - 1)) continue;
      let yb = y;
      while (isP(x, yb + 1)) yb++;
      const floor = yb + 1;
      for (let k = 0; ; k++) {
        const cy = floor - r - k * rowH;
        if (cy - r < y - 1e-9) break;
        /* the global lattice: x = 0.2 + 0.4 i, odd rows shifted half a ball */
        const off = k & 1 ? r : 0;
        for (let cx = x + r + off; cx < x + 1 + 1e-9; cx += 2 * r) {
          /* a whole ball in pit tiles (a side tile that isn't pit is a wall or the rim) */
          if (cx - r < x - 1e-9 && !isP(x - 1, Math.floor(cy))) continue;
          if (cx + r > x + 1 + 1e-9 && !isP(x + 1, Math.floor(cy))) continue;
          /* (a point on a tile's right edge belongs to the next column) */
          if (cx >= x + 1 - 1e-9) continue;
          pts.push({ k, x: Math.round(cx * 1e6) / 1e6, y: Math.round(cy * 1e6) / 1e6 });
        }
      }
    }
  }
  pts.sort((a, b) => a.k - b.k || a.x - b.x || b.y - a.y);
  return pts.slice(0, n).map((p, i) => ({ x: p.x, y: p.y, c: hash(Math.round(p.x * 5), Math.round(p.y * 3), i) % PIT_COLORS.length }));
}

/* The rim: segments [x0, y0, x1, y1] along the edges of rimmed pit tiles that open onto floor (not onto more pit or a
   wall), joined into runs. On a gravity map the tops stay open. */
export function pitRim(def: DefLike): number[][] {
  const h = def.tiles.length;
  const at = (x: number, y: number) => (y >= 0 && y < h ? def.tiles[y][x] : undefined);
  const open = (x: number, y: number) => {
    const c = at(x, y);
    return c !== undefined && c !== PIT_TILE && c !== '#' && c !== '=' && c !== '~' && c !== '&' && c !== '$' && c !== '+';
  };
  const rim = (x: number, y: number) => at(x, y) === PIT_TILE && pitRimAt(def, x, y);
  const out: number[][] = [];
  const W = Math.max(0, ...def.tiles.map((r) => r.length));
  /* horizontal edges: the line y between rows y - 1 and y */
  for (let y = 0; y <= h; y++) {
    let run = -1;
    for (let x = 0; x <= W; x++) {
      /* (a pit tile below the line with floor above: its top; a pit tile above with floor below: its bottom) */
      const top = rim(x, y) && open(x, y - 1) && !def.gravity;
      const bot = rim(x, y - 1) && open(x, y);
      const on = x < W && (top || bot);
      if (on && run < 0) run = x;
      if (!on && run >= 0) {
        out.push([run, y, x, y]);
        run = -1;
      }
    }
  }
  /* vertical edges: the line x between columns x - 1 and x */
  for (let x = 0; x <= W; x++) {
    let run = -1;
    for (let y = 0; y <= h; y++) {
      const on = y < h && ((rim(x, y) && open(x - 1, y)) || (rim(x - 1, y) && open(x, y)));
      if (on && run < 0) run = y;
      if (!on && run >= 0) {
        out.push([x, run, x, y]);
        run = -1;
      }
    }
  }
  return out;
}

