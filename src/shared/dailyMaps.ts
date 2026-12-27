/* The day's generated maps besides the gravity course (shared/course.ts): a top-down race track and a mini-game arena.
 Like the course they're built from their id and a seed step, so the server, the rooms and the pages all build the same
 map; the server picks the step at the day boundary (server/dailyGen.ts), after a bot laps the track or the arena passes
 its checks, trying the next step when one fails.

   track-YYYY-MM-DD   a race loop (Race mode): a road round a jagged ring, checkpoints across it, boosts, a ramp jump,
                      sand and ice patches, a starting grid behind the line; boards are the race boards (best lap, best
                      race, server/raceRecords.ts), per day since the id is the day
   arena-YYYY-MM-DD   a mini-game arena, a different game each day in turn: Spleef (a crumbling floor), Herding (pens
                      and a flock of crates) or Tilt maze (a fresh maze to a goal in the far corner) */
import type { MapDef } from './map';
import type { Contraption } from './simData/contraptions';
import { isDiagChar, isSolidChar } from './map';
import { smoothTiles } from './maps/builder';
import { dayKey } from './runs';
import { seeded, seedOf } from './course';

const TRACK_PREFIX = 'track-';
const ARENA_PREFIX = 'arena-';
export const trackId = (ms: number) => `${TRACK_PREFIX}${dayKey(ms)}`;
export const arenaId = (ms: number) => `${ARENA_PREFIX}${dayKey(ms)}`;
export const isTrackId = (id: string) => /^track-\d{4}-\d{2}-\d{2}$/.test(id);
export const isArenaId = (id: string) => /^arena-\d{4}-\d{2}-\d{2}$/.test(id);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (day: string) => {
  const [, m, d] = day.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
};

/* ---------- the race track ---------- */

/* the road's half width (tiles) */
const ROAD = 2.6;

export function buildTrack(id: string, r = 0): MapDef | null {
  if (!isTrackId(id)) return null;
  const day = id.slice(TRACK_PREFIX.length);
  const rand = seeded(seedOf(`${id}:${r}`));
  const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const W = int(58, 70), H = int(34, 42);
  const g: string[][] = Array.from({ length: H }, () => Array.from({ length: W }, () => '#'));
  const cx = W / 2, cy = H / 2, rx = W / 2 - ROAD - 3, ry = H / 2 - ROAD - 3;
  /* waypoints round a jagged ring, in angle order (counterclockwise on screen: angle grows, y down) */
  const n = int(8, 11);
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5 * (rand() - 0.5)) / n) * Math.PI * 2;
    const k = 0.62 + rand() * 0.38;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  /* the road: a disc brush along each leg */
  const carve = (x: number, y: number) => {
    for (let j = Math.floor(y - ROAD); j <= Math.ceil(y + ROAD); j++) for (let i = Math.floor(x - ROAD); i <= Math.ceil(x + ROAD); i++) {
      if (i < 1 || j < 1 || i > W - 2 || j > H - 2) continue;
      if ((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 <= ROAD * ROAD) g[j][i] = '.';
    }
  };
  const legs = pts.map((p, i) => [p, pts[(i + 1) % n]] as const);
  for (const [a, b] of legs) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let s = 0; s <= len; s += 0.25) carve(a[0] + ((b[0] - a[0]) * s) / len, a[1] + ((b[1] - a[1]) * s) / len);
  }
  const open = (x: number, y: number) => g[Math.floor(y)]?.[Math.floor(x)] === '.';
  const unit = (x: number, y: number): [number, number] => {
    const l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  /* the way the course runs at waypoint i (between the leg in and the leg out) */
  const way = (i: number) => {
    const p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const [ix, iy] = unit(p[0] - a[0], p[1] - a[1]), [ox, oy] = unit(b[0] - p[0], b[1] - p[1]);
    return unit(ix + ox, iy + oy);
  };
  /* lines across the road at each waypoint: 0 is the start and finish */
  const lines: [number, number, number, number][] = pts.map((p, i) => {
    const [fx, fy] = way(i);
    const nx = -fy, ny = fx, h = ROAD + 1.2;
    const q = (v: number) => Math.round(v * 10) / 10;
    return [q(p[0] - nx * h), q(p[1] - ny * h), q(p[0] + nx * h), q(p[1] + ny * h)];
  });
  /* surfaces at the middle of some legs (never on a line): a boost pair, a ramp across the road, sand, ice */
  const kinds = ['boost', 'ramp', 'sand', 'ice', 'boost', 'none'];
  legs.forEach(([a, b], i) => {
    if (i === n - 1) return;
    const kind = kinds[int(0, kinds.length - 1)];
    const [fx, fy] = unit(b[0] - a[0], b[1] - a[1]);
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, nx = -fy, ny = fx;
    const set = (x: number, y: number, c: string) => {
      if (open(x, y)) g[Math.floor(y)][Math.floor(x)] = c;
    };
    const straight = Math.min(Math.abs(fx), Math.abs(fy)) <= Math.tan(Math.PI / 8) * Math.max(Math.abs(fx), Math.abs(fy));
    if (kind === 'boost' || (kind === 'ramp' && !straight)) {
      set(mx + nx * 1.2, my + ny * 1.2, 'o');
      set(mx - nx * 1.2, my - ny * 1.2, 'o');
    } else if (kind === 'ramp') {
      /* rising the way the road runs: leave it fast and you fly a little. Two tiles deep along the axis, every column the
         same ramp (no steps inside it), across the road where it has room before and after, but two tiles short of one side: a lane round it, so a ball too
         slow to get up it (from the grid, or after rolling back) still goes on. A road too narrow for both gets the boosts */
      const horiz = Math.abs(fx) > Math.abs(fy);
      const arrow = horiz ? (fx > 0 ? '>' : '<') : fy > 0 ? 'v' : '^';
      const ax = horiz ? Math.sign(fx) : 0, ay = horiz ? 0 : Math.sign(fy), px = horiz ? 0 : 1, py = horiz ? 1 : 0;
      const bx = Math.floor(mx), by = Math.floor(my);
      const cell = (t: number, back: number): [number, number] => [bx + px * t - ax * back + 0.5, by + py * t - ay * back + 0.5];
      /* (a column takes the ramp only with open road a tile before it and two after its high edge: no lip against a wall) */
      const both = (t: number) => [-2, -1, 0, 1, 2].every((back) => open(...cell(t, back)));
      let lo = 0, hi = -1;
      if (both(0)) {
        for (hi = 0; both(hi + 1); hi++);
        for (lo = 0; both(lo - 1); lo--);
      }
      if (hi - lo + 1 >= 5) {
        for (let t = lo; t <= hi - 2; t++) for (const back of [0, 1]) set(...cell(t, back), arrow);
      } else {
        set(mx + nx * 1.2, my + ny * 1.2, 'o');
        set(mx - nx * 1.2, my - ny * 1.2, 'o');
      }
    } else if (kind === 'sand' || kind === 'ice') {
      const c = kind === 'sand' ? '§' : 'i';
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) set(mx + dx + fx, my + dy + fy, c);
    }
  });
  /* the grid behind the start line, back along the leg in: red and blue in turn on open road, four each */
  const [sx, sy] = pts[0], [bx, by] = unit(pts[n - 1][0] - sx, pts[n - 1][1] - sy), gnx = -by, gny = bx;
  let reds = 0, blues = 0;
  for (let k = 1.6; k < 14 && (reds < 4 || blues < 4); k += 1.2) {
    for (const side of [-1.1, 1.1, 0]) {
      const x = sx + bx * k + gnx * side, y = sy + by * k + gny * side;
      if (!open(x, y)) continue;
      const c = reds <= blues && reds < 4 ? 'r' : blues < 4 ? 'b' : '';
      if (!c) break;
      g[Math.floor(y)][Math.floor(x)] = c;
      if (c === 'r') reds++;
      else blues++;
    }
  }
  const tiles = smoothTiles(g.map((row) => row.join('')), { convex: true, concave: true });
  return {
    id,
    name: `Daily track ${dayLabel(day)}`,
    author: 'TagBalls',
    mode: 'race',
    description: 'Race. A new loop every day: boosts, a ramp, sand and ice. Laps go counterclockwise.',
    tiles,
    spawnAll: { r: 0 },
    race: { lines },
  };
}

/* ---------- the mini-game arena ---------- */

const ARENA_GAMES = ['spleef', 'herd', 'tilt'] as const;
type ArenaGame = (typeof ARENA_GAMES)[number];
export const ARENA_GAME_NAME: Record<ArenaGame, string> = { spleef: 'Spleef', herd: 'Herding', tilt: 'Tilt maze' };
/* the game an arena day plays: in turn, by the day */
export function arenaGame(id: string): ArenaGame {
  const d = Date.parse(`${id.slice(ARENA_PREFIX.length)}T00:00:00Z`) / 864e5;
  return ARENA_GAMES[((Math.round(d) % 3) + 3) % 3];
}

type Put = (x: number, y: number, c: string) => void;
function frame(w: number, h: number) {
  const g: string[][] = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (x === 0 || y === 0 || x === w - 1 || y === h - 1 ? '#' : '.')));
  const put: Put = (x, y, c) => {
    if (x > 0 && y > 0 && x < w - 1 && y < h - 1) g[y][x] = c;
  };
  const SWAP: Record<string, string> = { r: 'b', b: 'r', '[': ']', ']': '[' };
  /* the same on the mirror image, red and blue swapped */
  const both: Put = (x, y, c) => {
    put(x, y, c);
    put(w - 1 - x, y, SWAP[c] ?? c);
  };
  return { g, put, both, rows: () => g.map((r) => r.join('')) };
}

export function buildArena(id: string, r = 0): MapDef | null {
  if (!isArenaId(id)) return null;
  const day = id.slice(ARENA_PREFIX.length);
  const game = arenaGame(id);
  const rand = seeded(seedOf(`${id}:${r}`));
  const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
  const base = { id, name: `Daily arena ${dayLabel(day)}`, author: 'TagBalls', mode: 'mini' as const, mini: game };

  if (game === 'spleef') {
    const W = int(22, 32), H = int(16, 22);
    const f = frame(W, H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) f.put(x, y, '÷');
    /* a few posts to dodge round, the same on both sides */
    const qx = Math.round(W / 4), qy = Math.round(H / 4);
    for (let k = int(1, 3); k > 0; k--) {
      const x = int(4, Math.floor(W / 2) - 3), y = int(3, H - 5);
      /* (never on a spawn zone) */
      if (Math.hypot(x + 1 - qx, y + 1 - qy) < 4 || Math.hypot(x + 1 - qx, y + 1 - (H - qy)) < 4) continue;
      f.both(x, y, '#');
      f.both(x + 1, y, '#');
      f.both(x, y + 1, '#');
      f.both(x + 1, y + 1, '#');
    }
    const tiles = smoothTiles(f.rows(), { convex: true, concave: false });
    const traps: NonNullable<MapDef['traps']> = {};
    tiles.forEach((row, y) => [...row].forEach((c, x) => { if (c === '÷') traps[`${x},${y}`] = { single: true, off: -1, warn: 0.45 }; }));
    return {
      ...base, jump: true, tiles, traps,
      description: 'Spleef. The floor breaks behind you; last one standing wins. A new floor every day.',
      spawnZones: [
        { team: 1, x: qx, y: qy, r: 2 }, { team: 1, x: qx, y: H - qy, r: 2 },
        { team: 2, x: W - qx, y: qy, r: 2 }, { team: 2, x: W - qx, y: H - qy, r: 2 },
      ],
    };
  }

  if (game === 'herd') {
    const W = 2 * int(19, 23), H = int(22, 28);
    const f = frame(W, H);
    const penH = int(8, 12), top = Math.floor((H - penH) / 2);
    for (let y = top; y < top + penH; y++) for (const x of [1, 2, 3, 4]) f.both(x, y, '[');
    /* the pen's wings, a funnel in */
    for (let y = Math.max(1, top - int(3, 5)); y < top; y++) f.both(5, y, '#');
    for (let y = top + penH; y < Math.min(H - 1, top + penH + int(3, 5)); y++) f.both(5, y, '#');
    for (const y of [3, H - 4, Math.floor(H / 2) - 1, Math.floor(H / 2)]) f.both(8, y, 'r');
    /* posts in the field, and a boost each side */
    for (let k = int(2, 4); k > 0; k--) f.both(int(10, Math.floor(W / 2) - 4), int(3, H - 4), '#');
    f.both(int(9, 13), 2, 'o');
    f.both(int(9, 13), H - 3, 'o');
    const tiles = smoothTiles(f.rows(), { convex: true, concave: false });
    /* the flock: crates in the middle, spaced on a jittered grid */
    const flock: Contraption[] = [];
    const n = int(10, 16), cols = 3, mid = W / 2;
    for (let i = 0; i < n; i++) {
      const c = i % cols, row = Math.floor(i / cols);
      const x = mid - 2.5 + c * 2.5 + (rand() - 0.5) * 0.4, y = 4.5 + row * 2.2 + (rand() - 0.5) * 0.4;
      if (y > H - 3) break;
      if (isSolidChar(tiles[Math.floor(y)][Math.floor(x)])) continue;
      flock.push({ id: `sheep${i}`, kind: 'crate', x, y, angle: 0, body: { k: 'bar', w: 0.96, h: 0.96 }, mass: 0.4 });
    }
    return { ...base, tiles, contraptions: flock, description: 'Herding. Push the crates into your pen; a new field every day.' };
  }

  /* tilt: a maze of 2-wide corridors (cells 3 tiles apart), carved depth first, with a few extra openings so there's
     more than one way; spawns top left, the goal (an end zone) bottom right, spikes in some dead ends */
  const CW = int(7, 9), CH = int(6, 8);
  const W = CW * 3 + 1, H = CH * 3 + 1;
  const g: string[][] = Array.from({ length: H }, () => Array.from({ length: W }, () => '#'));
  const cellOpen = (cx: number, cy: number) => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) g[cy * 3 + 1 + y][cx * 3 + 1 + x] = '.';
  };
  const link = (ax: number, ay: number, bx: number, by: number) => {
    if (ax !== bx) {
      const x = Math.max(ax, bx) * 3;
      for (let y = 0; y < 2; y++) g[ay * 3 + 1 + y][x] = '.';
    } else {
      const y = Math.max(ay, by) * 3;
      for (let x = 0; x < 2; x++) g[y][ax * 3 + 1 + x] = '.';
    }
  };
  const seen = new Set<number>([0]);
  const stack: [number, number][] = [[0, 0]];
  cellOpen(0, 0);
  const degree = new Map<number, number>();
  const bump = (x: number, y: number) => degree.set(y * CW + x, (degree.get(y * CW + x) ?? 0) + 1);
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const next = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dy]) => [x + dx, y + dy] as [number, number]).filter(([a, b]) => a >= 0 && b >= 0 && a < CW && b < CH && !seen.has(b * CW + a));
    if (!next.length) {
      stack.pop();
      continue;
    }
    const [a, b] = next[Math.floor(rand() * next.length)];
    seen.add(b * CW + a);
    cellOpen(a, b);
    link(x, y, a, b);
    bump(x, y);
    bump(a, b);
    stack.push([a, b]);
  }
  for (let k = int(3, 6); k > 0; k--) {
    const x = int(0, CW - 2), y = int(0, CH - 2);
    if (rand() < 0.5) link(x, y, x + 1, y);
    else link(x, y, x, y + 1);
  }
  g[1][1] = 'r'; g[1][2] = 'b'; g[2][1] = 'b'; g[2][2] = 'r';
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) g[(CH - 1) * 3 + 1 + y][(CW - 1) * 3 + 1 + x] = ']';
  /* spikes in a few dead ends, never the start or goal */
  let spikes = int(2, 4);
  for (let cy = 0; cy < CH && spikes > 0; cy++) for (let cx = 0; cx < CW && spikes > 0; cx++) {
    if ((cx === 0 && cy === 0) || (cx === CW - 1 && cy === CH - 1) || degree.get(cy * CW + cx) !== 1 || rand() < 0.5) continue;
    g[cy * 3 + 1][cx * 3 + 1 + int(0, 1)] = '*';
    spikes--;
  }
  return { ...base, tilt: { every: 5 }, tiles: g.map((row) => row.join('')), description: 'Tilt maze. A new maze every day; the floor tilts every 5 seconds. First to the goal wins.' };
}

/* the arena's checks besides the game's own (dailyGen.ts runs MiniDef.needs too): Tilt maze's goal is reachable from
   the spawns; Spleef's spawn zones sit on floor; Herding's pens are both there and the flock is in the field */
export function arenaProblems(def: MapDef): string[] {
  const out: string[] = [];
  const at = (x: number, y: number) => def.tiles[y]?.[x];
  const solid = (c: string | undefined) => c === undefined || isSolidChar(c) || isDiagChar(c);
  if (def.mini === 'tilt') {
    const H = def.tiles.length, W = def.tiles[0].length;
    const start = def.tiles.flatMap((row, y) => [...row].map((c, x) => [c, x, y] as const)).find(([c]) => c === 'r');
    const seen = new Set<number>();
    const q: [number, number][] = start ? [[start[1], start[2]]] : [];
    let goal = false;
    while (q.length) {
      const [x, y] = q.pop()!;
      if (x < 0 || y < 0 || x >= W || y >= H || seen.has(y * W + x) || solid(at(x, y)) || at(x, y) === '*') continue;
      seen.add(y * W + x);
      if (at(x, y) === ']' || at(x, y) === '[') goal = true;
      q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    if (!goal) out.push('The goal can’t be reached.');
  } else if (def.mini === 'spleef') {
    for (const z of def.spawnZones ?? []) if (solid(at(Math.floor(z.x), Math.floor(z.y)))) out.push('A spawn zone is in a wall.');
  } else if (def.mini === 'herd') {
    if ((def.contraptions ?? []).length < 6) out.push('Too few crates.');
  }
  return out;
}

