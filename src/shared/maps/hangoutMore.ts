/* More Hangout maps (shared/hangMaps.ts HANG_PICKS: the maps a Hangout can vote to): Cave, Park and Arena. Original
 layouts. No score, no hazards; spawns for 8 a side. scripts/hang-maps-test.ts checks that a ball reaches every part of
 each and can get back from it. */
import type { MapDef } from '../map';
import type { Contraption } from '../simData/contraptions';
import { lazyList } from './lazy';

type Grid = string[][];
const gridOf = (W: number, H: number, inside: string) => Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : inside)));
const filler = (g: Grid) => (x0: number, x1: number, y0: number, y1: number, c: string) => {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c;
};

/* Cave: side view (gravity). Red's camp on the left, blue's on the right, each with a spring and a stack of rocks up
   to a shelf; from the shelves rocks lead up to a long gallery across the middle, split by an updraft, and on up to a
   crystal grotto at the top with low gravity, floating rocks and bumpers. On the floor: a pool under the gallery and a
   booster loop. Stalactites hang from the roof. */
function buildCave(): MapDef {
  const W = 66, H = 34, FY = 30;
  const g = gridOf(W, H, '.');
  for (let y = FY + 1; y < H; y++) for (let x = 0; x < W; x++) g[y][x] = '#';
  const fill = filler(g);
  /* the low-gravity grotto across the top */
  fill(8, 57, 1, 13, ':');
  /* each side, mirrored: x on the left is W - 1 - x on the right */
  const both = (x0: number, x1: number, y0: number, y1: number, c: string) => {
    fill(x0, x1, y0, y1, c);
    fill(W - 1 - x1, W - 1 - x0, y0, y1, c);
  };
  /* the camps' rocks, two tiles a step: up from the camp, and down again to the middle floor */
  both(12, 14, FY - 1, FY, '#');
  both(15, 17, FY - 3, FY, '#');
  both(18, 18, FY - 1, FY, '#');
  /* a rock over the first step, the shelf, a rock over the shelf's end, then the gallery (split in the middle) */
  both(12, 13, 25, 25, '#');
  both(1, 10, 23, 23, '#');
  both(13, 16, 21, 21, '#');
  both(18, 31, 19, 19, '#');
  /* up to the grotto beside the gallery's ends */
  both(13, 15, 17, 17, '#');
  both(8, 10, 15, 15, '#');
  both(12, 14, 11, 11, '#');
  /* the grotto: a rock high on each side, two more toward the middle, one in the middle, bumpers */
  both(17, 22, 9, 9, '#');
  both(25, 28, 7, 7, '#');
  fill(30, 35, 9, 9, '#');
  for (const [x, y] of [[23, 4], [32, 4], [42, 4]] as const) g[y][x] = 'O';
  /* stalactites over the camps and over the grotto's sides */
  for (const sx of [5, 18]) {
    for (const x0 of [sx, W - 4 - sx]) {
      fill(x0, x0 + 3, 1, 1, '#');
      g[1][x0] = '9';
      g[1][x0 + 3] = '7';
      g[2][x0 + 1] = '9';
      g[2][x0 + 2] = '7';
    }
  }
  /* springs by the camps */
  g[FY][11] = '5';
  g[FY][W - 1 - 11] = '5';
  /* spawns */
  fill(2, 9, FY, FY, 'r');
  fill(W - 1 - 9, W - 1 - 2, FY, FY, 'b');
  /* the pool, sunk into the floor under the left gallery */
  fill(20, 26, FY + 1, FY + 2, '?');
  /* the updraft through the gallery's gap, from the floor to the gallery and into the low gravity */
  for (const y of [FY, 26, 22, 18]) g[y][32] = '0';
  /* the booster loop on the right (its 7×7 stays clear) */
  g[FY][41] = 'q';
  const signs: Record<string, string> = {
    [`10,${FY}`]: 'Cave. Springs and rocks up to the shelves.',
    [`31,${FY}`]: 'Updraft: ride the fans up to the gallery.',
    '16,12': 'The grotto. Low gravity up here.',
  };
  return {
    id: 'hang-cave',
    name: 'Cave',
    author: 'TagBalls',
    mode: 'hang',
    gravity: 11,
    description: 'Hangout, side view. Rocks to climb, springs, a pool, an updraft, a booster loop and a low gravity grotto.',
    tiles: g.map((r) => r.join('')),
    signs,
  };
}

/* Park: top-down and big. A pond with an island in the middle, a conveyor loop round it, ramps on each side to jump
   it, trees, a sand pit, a ball pit, an ice pond, mud, trampolines, a turnstile, bumpers and boosts. Red's gate on the
   left, blue's on the right. */
function buildPark(): MapDef {
  const W = 64, H = 40;
  const g = gridOf(W, H, '.');
  const fill = filler(g);
  /* tree clumps round the lawn: 4×4 with the corners cut */
  const clump = (x: number, y: number) => {
    fill(x, x + 3, y, y + 3, '#');
    /* (each corner piece's wall half faces the clump) */
    g[y][x] = '3';
    g[y][x + 3] = '1';
    g[y + 3][x] = '9';
    g[y + 3][x + 3] = '7';
  };
  for (const [x, y] of [[10, 4], [50, 4], [10, 32], [50, 32], [21, 3], [39, 3], [21, 33], [39, 33]] as const) clump(x, y);
  /* a conveyor loop round the pond, clockwise, to ride */
  fill(21, 41, 12, 12, '6');
  fill(42, 42, 12, 26, '2');
  fill(22, 42, 27, 27, '4');
  fill(21, 21, 13, 27, '8');
  /* the pond in the middle with its island */
  fill(26, 37, 15, 24, '?');
  fill(30, 33, 18, 21, '.');
  /* ramps: a pair on each side of the pond, and one at the top and bottom */
  fill(18, 18, 17, 22, '>');
  fill(45, 45, 17, 22, '<');
  fill(29, 34, 10, 10, 'v');
  fill(29, 34, 29, 29, '^');
  /* the sand pit (top left), the ball pit (bottom right), the ice pond (top right), mud (bottom left) */
  fill(3, 8, 3, 8, '§');
  fill(55, 60, 31, 36, '°');
  fill(55, 60, 3, 8, 'i');
  fill(3, 8, 31, 36, 'u');
  /* boosts on the path */
  for (const [x, y] of [[14, 12], [49, 12], [14, 27], [49, 27], [31, 2], [32, 37]] as const) g[y][x] = 'o';
  /* bumpers round the pond */
  for (const [x, y] of [[24, 13], [39, 13], [24, 26], [39, 26]] as const) g[y][x] = 'O';
  /* spawns: red's gate on the left, blue's on the right */
  for (let i = 0; i < 8; i++) {
    g[16 + i][3 + (i % 2)] = 'r';
    g[16 + i][W - 4 - (i % 2)] = 'b';
  }
  const contraptions: Contraption[] = [
    { id: 't1', kind: 'tramp', x: 12, y: 19.5, angle: 0, k: 7 },
    { id: 't2', kind: 'tramp', x: 51, y: 19.5, angle: 0, k: 7 },
    { id: 'turn', kind: 'turnstile', x: 32, y: 6.5, angle: 0, body: { k: 'cross', w: 4.2, h: 0.35 } },
    { id: 'c1', kind: 'crate', x: 20.5, y: 28.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
    { id: 'c2', kind: 'crate', x: 43.5, y: 11.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
  ];
  return {
    id: 'hang-park',
    name: 'Park',
    author: 'TagBalls',
    mode: 'hang',
    description: 'Hangout. A big park: a pond with an island, a conveyor loop, ramps to jump, sand, ice, mud, a ball pit and trampolines.',
    tiles: g.map((r) => r.join('')),
    signs: { '31,19': 'Park. You made it to the island.', '31,28': 'Park. Jump the ramps over the pond.' },
    contraptions,
  };
}

/* Arena: top-down and small. A round floor with rubber walls, a spinner in the middle, bumpers in a ring and a boost
   at each side. For a few people. */
function buildArena(): MapDef {
  const W = 34, H = 30, cx = W / 2, cy = H / 2, R = 13.2;
  const g = gridOf(W, H, '.');
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const d = Math.hypot(x + 0.5 - cx, (y + 0.5 - cy) * 1.08);
    if (d > R + 0.8) g[y][x] = '#';
    else if (d > R) g[y][x] = '=';
  }
  /* cut corners where the round wall steps, so it reads as a circle */
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (g[y][x] !== '.') continue;
    const wall = (c: string) => c === '#' || c === '=';
    const up = wall(g[y - 1][x]), dn = wall(g[y + 1][x]), lf = wall(g[y][x - 1]), rt = wall(g[y][x + 1]);
    if (up && lf && !dn && !rt) g[y][x] = '7';
    else if (up && rt && !dn && !lf) g[y][x] = '9';
    else if (dn && lf && !up && !rt) g[y][x] = '1';
    else if (dn && rt && !up && !lf) g[y][x] = '3';
  }
  /* a ring of bumpers */
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    g[Math.round(cy - 0.5 + Math.sin(a) * 6.5)][Math.round(cx - 0.5 + Math.cos(a) * 7)] = 'O';
  }
  /* boosts, top and bottom */
  g[4][16] = 'o';
  g[25][17] = 'o';
  /* spawns: red left, blue right */
  for (let i = 0; i < 8; i++) {
    g[11 + i][4 + (i % 2)] = 'r';
    g[11 + i][W - 5 - (i % 2)] = 'b';
  }
  const contraptions: Contraption[] = [
    { id: 'spin', kind: 'spinner', x: cx, y: cy, angle: 0, body: { k: 'bar', w: 6, h: 0.35, ox: 0 }, speed: 40 },
  ];
  return {
    id: 'hang-arena',
    name: 'Arena',
    author: 'TagBalls',
    mode: 'hang',
    description: 'Hangout for a few. A round floor with rubber walls, a spinner in the middle and a ring of bumpers.',
    tiles: g.map((r) => r.join('')),
    contraptions,
  };
}

export const HANG_MORE: MapDef[] = lazyList(() => [buildCave(), buildPark(), buildArena()]);
