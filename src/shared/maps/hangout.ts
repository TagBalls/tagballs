/* Hangout maps (shared/modes.ts): no score, just toys. A normal custom map: copy it in the editor and make your own.
 Original layout. */
import type { MapDef } from '../map';
import type { Contraption } from '../simData/contraptions';
import { SEESAW_TIP_LIVE } from '../seesawTipLive';
import { hangRink } from '../minis/groupM';
import { HANG_MORE } from './hangoutMore';
import { lazyList } from './lazy';

/* Playground: a ball pit, a sandbox, an ice rink, a pool and a conveyor loop round the plaza, with crates to shove,
   trampolines, a turnstile, bands to bounce off, bumpers and a cannon. */
const playground: MapDef = {
  id: 'hangout',
  name: 'Playground',
  author: 'TagBalls',
  mode: 'hang',
  description: 'Hangout. No score, no clock. A ball pit, sand, ice, a pool, crates, trampolines and more to play with.',
  tiles: [
    "##################################################",
    "#................................................#",
    "#.############....................##############.#",
    "#.#..........#....................#iiiiiiiiiiii#.#",
    "#.#.°°°°°°°°.#....................#iiiiiiiiiiii#.#",
    "#.#.°°°°°°°°.#...o..............o..iiiiiiiiiiii#.#",
    "#.#.°°°°°°°°.#.....................iiiiiiiiiiii#.#",
    "#.#.°°°°°°°°.#.....................iiiiiiiiiiii#.#",
    "#.#..........#....................#iiiiiiiiiiii#.#",
    "#.#####..#####....................#iiiiiiiiiiii#.#",
    "#.....................O....O......##############.#",
    "#................................................#",
    "#.................r............b.................#",
    "#...V...................O........................#",
    "#................................................#",
    "#.................r............b.................#",
    "#.....................O....O.....................#",
    "#................................................#",
    "#...................r........b...................#",
    "#......................r..b.................w....#",
    "#................o..............o................#",
    "#................................................#",
    "#................................................#",
    "#.#####..#####...................................#",
    "#.#§§§§§§§§§§#.....666666666662..................#",
    "#.#§§§§§§§§§§#.....8.########.2.....??????????...#",
    "#.#§§§§§§§§§§#.....8.########.2.....??????????...#",
    "#.#§§§§§§§§§§#.....8.########.2.....??????????...#",
    "#.#§§§§§§§§§§#.....8.########.2.....??????????...#",
    "#.#§§§§§§§§§§#.....844444444444.....??????????...#",
    "#.#§§§§§§§§§§#...................................#",
    "#.############...................................#",
    "#................................................#",
    "##################################################",
  ],
  signs: { '25,11': 'Hangout. No score, no clock. Play with the toys.' },
  contraptions: [
    { id: 'c1', kind: 'crate', x: 9.5, y: 15.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
    { id: 'c2', kind: 'crate', x: 11.5, y: 17.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
    { id: 'c3', kind: 'crate', x: 9.5, y: 19.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
    { id: 'c4', kind: 'crate', x: 13, y: 21, angle: 0, body: { k: 'bar', w: 2, h: 2 }, mass: 4 },
    { id: 't1', kind: 'tramp', x: 40.5, y: 14.5, angle: 0, k: 7 },
    { id: 't2', kind: 'tramp', x: 45.5, y: 14.5, angle: 0, k: 7 },
    { id: 'turn', kind: 'turnstile', x: 25, y: 7, angle: 0, body: { k: 'cross', w: 4.2, h: 0.35 } },
    { id: 'spin', kind: 'spinner', x: 8, y: 27.5, angle: 0, body: { k: 'bar', w: 3, h: 0.35, ox: 1.5 }, speed: 45 },
  ],
  objects: [
    { id: 'band1', kind: 'band', x: 37, y: 17, angle: 0, params: { path: [['M', 0, 0], ['C', 2.5, 1.4, 5.5, 1.4, 8, 0]] } },
    { id: 'band2', kind: 'band', x: 17, y: 31.6, angle: 0, w: 6, params: { side: 1, k: 1.5 } },
  ],
};

/* Treetop: the Hangout button's map, side view (gravity). Ground floor: red's plaza, a spring, a ball pit, a trampoline,
   an updraft of stacked fans, a pool, a sand pit, a booster loop, a spring and blue's plaza. Over it two balconies
   (springs up), a treehouse deck with crates and a see-saw, a rail from it down to a landing on the right, a gravity flip corner
   top left, a high ledge with a cannon aimed at the pool, and a low-gravity moon deck across the top with floating
   platforms and bumpers. No hazards. */
export const HANGOUT_MAP_ID = 'hangout-park';
function buildTreetop(): MapDef {
  const W = 76, H = 38, FY = 33;
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y > FY || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  const fill = (x0: number, x1: number, y0: number, y1: number, c: string) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };
  const pieceOpts: NonNullable<MapDef['pieceOpts']> = {};
  /* the moon deck (low gravity) across the top, and the flip corner top left */
  fill(12, 63, 1, 12, ':');
  fill(1, 9, 1, 10, '|');
  /* moon deck platforms and bumpers */
  fill(16, 19, 10, 10, '#');
  fill(25, 28, 7, 7, '#');
  fill(35, 39, 4, 4, '#');
  fill(46, 49, 8, 8, '#');
  fill(55, 58, 5, 5, '#');
  set(32, 10, 'O'); set(43, 6, 'O'); set(52, 10, 'O'); set(21, 4, 'O');
  /* balconies, the treehouse deck, the high ledge (cannon) and the rail's landing */
  fill(1, 10, 25, 25, '#');
  fill(64, 74, 25, 25, '#');
  fill(27, 48, 17, 17, '#');
  fill(66, 74, 12, 12, '#');
  fill(57, 61, 25, 25, '#');
  /* (a post at the landing's far end: since gravity rule set 9, room-14c's slope-roll, a ball rolls down the rail at
     speed and, holding right, crossed the landing onto the right balcony's spring, which threw it up to the cannon) */
  set(61, 24, '#');
  /* a stepping stone off the left balcony toward the updraft, and two bumpers over the pool */
  fill(14, 17, 21, 21, '#');
  set(36, 24, 'O'); set(41, 22, 'O');
  set(70, 11, 'V'); pieceOpts['70,11'] = { dir: 3 };
  /* the rail: from the deck's right end down to the landing */
  set(49, 17, '/'); pieceOpts['49,17'] = { dir: 1, len: 8 };
  /* springs: ground (left and right of the plazas), balconies (to the flip corner and the high ledge), the deck */
  set(11, FY, '5'); set(63, FY, '5'); set(1, 24, '5'); set(64, 24, '5'); set(30, 16, '5');
  /* the updraft: a fan every 4 tiles from the ground to over the deck */
  for (const y of [FY, 29, 25, 21, 17]) set(25, y, '0');
  /* spawns: red's plaza on the left, blue's on the right */
  fill(2, 9, FY, FY, 'r');
  fill(65, 72, FY, FY, 'b');
  /* sunk into the ground: the ball pit (sparse), the trampoline's slot, the pool and the sand pit */
  fill(13, 18, FY + 1, FY + 3, '°');
  for (let x = 13; x <= 18; x++) for (let y = FY + 1; y <= FY + 3; y++) pieceOpts[`${x},${y}`] = { k: 0.5 };
  fill(20, 23, FY + 1, FY + 1, '.');
  fill(32, 44, FY + 1, FY + 3, '?');
  fill(46, 51, FY + 1, FY + 2, '§');
  /* the booster loop (its 7×7 stays clear) */
  set(56, FY, 'q');
  const contraptions: Contraption[] = [
    { id: 'tramp', kind: 'tramp', x: 22, y: FY + 1.175, angle: 0, body: { k: 'bar', w: 4, h: 0.35 }, k: 8, travel: 0.7 },
    /* (SEESAW_TIP_LIVE: no limits of its own, so it tips until an end meets the floor) */
    { id: 'saw', kind: 'seesaw', x: 39, y: 15.4, angle: 0, body: { k: 'bar', w: 7, h: 0.4 }, ...(SEESAW_TIP_LIVE ? {} : { lim: [-18, 18] as [number, number] }) },
    { id: 'c1', kind: 'crate', x: 33.5, y: 16.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
    { id: 'c2', kind: 'crate', x: 34.5, y: 16.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
    { id: 'c3', kind: 'crate', x: 34, y: 15.5, angle: 0, body: { k: 'bar', w: 1, h: 1 } },
    { id: 'c4', kind: 'crate', x: 45, y: 16, angle: 0, body: { k: 'bar', w: 2, h: 2 }, mass: 4 },
  ];
  const signs: Record<string, string> = {
    [`10,${FY}`]: 'Treetop. No score, no clock. Springs take you up.',
    [`26,${FY}`]: 'Updraft: ride the fans up to the treehouse.',
    [`61,${FY}`]: 'Booster loop. Springs to the balcony and the cannon.',
    '29,16': 'Jump up to the moon deck. Low gravity up there.',
  };
  return {
    id: HANGOUT_MAP_ID,
    name: 'Treetop',
    author: 'TagBalls',
    mode: 'hang',
    gravity: 11,
    description: 'Hangout, side view. Springs, an updraft, a pool, a ball pit, a loop, a cannon and a low gravity moon deck.',
    tiles: g.map((r) => r.join('')),
    pieceOpts,
    signs,
    contraptions,
  };
}

/* (the Skate rink, shared/minis/groupM.ts: the same rink as the mini-game, as a Hangout pick; Cave, Park and Arena,
   shared/maps/hangoutMore.ts, for a Hangout's map vote, shared/hangMaps.ts) */
export const HANG_MAPS: MapDef[] = lazyList(() => [playground, buildTreetop(), hangRink(), ...HANG_MORE]);
