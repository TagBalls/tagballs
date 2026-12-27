/* The sandbox's sand and ball pit showcases (shared/sand.ts, shared/pit.ts), with signs.
   Sand and ball pit: a top-down room with three sand patches (beach, desert red and deep, black and light), a boost
   that runs into the beach, a bomb on it for craters, and a ball pit of 120 pit balls (the most a map can have) in the
   middle. Gravity sand and ball pit: a long floor with a sand bank and dune, a ball pit sunk into the floor with a spring
   beside it to dive in from, and a bomb by the pit. scripts/sand-pit-test.ts plays both. */
import type { MapDef } from '../map';

function room(W: number, H: number) {
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  const fill = (x0: number, x1: number, y0: number, y1: number, c: string) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };
  return { g, set, fill };
}
const opts = (cells: [number, number][], o: { k?: number; col?: number; rim?: number }) => Object.fromEntries(cells.map(([x, y]) => [`${x},${y}`, o]));
const box = (x0: number, x1: number, y0: number, y1: number) => {
  const out: [number, number][] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]);
  return out;
};

function build(): MapDef {
  const W = 46, H = 26;
  const { g, set, fill } = room(W, H);
  set(2, 13, 'R'); set(3, 12, 'r'); set(3, 14, 'r');
  set(W - 3, 13, 'B'); set(W - 4, 12, 'b'); set(W - 4, 14, 'b');
  /* the beach (left), with a boost running into it and a bomb on it */
  fill(7, 15, 3, 9, '§');
  set(5, 6, 'o');
  set(12, 6, '@');
  /* desert red, deep (bottom left) and black sand, light (top right) */
  fill(7, 15, 16, 22, '§');
  fill(30, 38, 3, 8, '§');
  /* the ball pit: 8 by 5 at Normal is 120 pit balls */
  fill(19, 26, 10, 14, '°');
  const signs: Record<string, string> = {
    '4,3': 'Sand drags you and sprays as you plough through. Roll off the boost into it.',
    '4,18': 'Desert red, deep: it drags more.',
    '28,4': 'Black sand, light.',
    '18,8': 'A ball pit. Push the balls around: everyone sees the same pit.',
    '11,11': 'Roll onto the bomb for a crater.',
  };
  return {
    id: 'sandbox-sandpit',
    name: 'Sand and ball pit',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'Sand in three colors and depths, and a ball pit full of balls to push around.',
    tiles: g.map((r) => r.join('')),
    signs,
    pieceOpts: { ...opts(box(7, 15, 16, 22), { k: 1.5, col: 1 }), ...opts(box(30, 38, 3, 8), { k: 0.6, col: 2 }) },
  };
}

function buildGravity(): MapDef {
  const W = 56, H = 28, FY = 21;
  const { g, set, fill } = room(W, H);
  fill(1, W - 2, FY + 1, H - 1, '#');
  set(2, FY, 'R'); set(3, FY, 'r'); set(4, FY, 'r');
  set(W - 3, FY, 'B'); set(W - 4, FY, 'b'); set(W - 5, FY, 'b');
  /* a sand bank on the floor, and a dune on it */
  fill(8, 22, FY - 1, FY, '§');
  fill(12, 17, FY - 2, FY - 2, '§');
  fill(13, 16, FY - 3, FY - 3, '§');
  /* the ball pit: dug 4 deep into the floor, 6 wide, open at the top (6 × 5 at Normal is 90 pit balls, the most a
     gravity map can have) */
  fill(30, 35, FY, FY + 4, '°');
  /* a spring to dive in from, and a bomb on the far side */
  set(27, FY, '5');
  set(44, FY, '@');
  const signs: Record<string, string> = {
    [`6,${FY}`]: 'Sand: a soft floor. You sink in a little and jump out a bit lower.',
    [`25,${FY}`]: 'Bounce off the spring into the ball pit. Burrow down, then jump or hold up to swim out.',
    [`46,${FY}`]: 'Roll onto the bomb to blast the pit balls.',
  };
  return {
    id: 'sandbox-sandpit-gravity',
    name: 'Gravity sand and ball pit',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    description: 'A sand bank and dune, and a ball pit dug into the floor with a spring to dive in from.',
    tiles: g.map((r) => r.join('')),
    signs,
  };
}

export const SANDPIT_MAP: MapDef = build();
export const SANDPIT_GRAVITY_MAP: MapDef = buildGravity();
