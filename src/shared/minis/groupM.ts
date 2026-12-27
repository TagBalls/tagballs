import type { MapDef } from '../map';
import type { ShellDef } from '../simData/shell';
import { levelsFrom, quarterPipe, rowsOf } from '../terrain';
import type { MiniDef } from './types';
import { lazyList } from '../maps/lazy';

const SKATE_ID = 'skate';
const SKATE_MAP = 'mini-skaterink';

export const M_MINIS: MiniDef[] = [
  {
    id: SKATE_ID,
    name: 'Skate rink',
    rule: 'Free skate. Shift boosts and never runs out, Space jumps. Ride the ramps, the walls and the roof.',
    learn: 'A big closed arena with a skate park inside: a bank all round that curves up into the walls and over into the roof, a halfpipe down the middle, a bowl, a spine, rollers, and a kicker over a gap. Boost (Shift) never runs out. Space jumps, and pushes you off a wall or the roof. Drive into a wall fast to ride up it; you stick while you keep your speed or boost. In the air, Shift boosts the way you steer; hold Space with it to fly up. No flags and no score: skate, race your friends, find lines.',
    teams: false,
    secs: 180,
    map: SKATE_MAP,
    players: '1 to 12 players',
    /* (no score to rank a Party round by) */
    noParty: true,
  },
];

/* The rink: 84 × 52 tiles, middle (42, 26). The arena (shell): the field x 4 to 80, y 3 to 49 (76 × 46; Boostball's
   Skyvault is 56 × 34), corners rounded to 14, a bank 6 tiles round (the floor's quarter pipe: the big banked oval)
   up into walls 12 tall that curve over (4) into the ceiling. The park sits on the flat floor at least `band` tiles in
   from the bank, so the bank, walls and roof are the arena's own and the ramps are terrain (shellMove.ts shellAir
   runs both). Laid out round one counterclockwise loop (on screen): rollers along the bottom lane, through a bowl at
   the right end, back along the top lane over a kicker and a gap, down the left end over a spine; a halfpipe runs
   down the middle between the spine and the bowl. Spawns on the flat ring between the bank and the park. */
const RINK = { W: 84, H: 52, x0: 4, y0: 3, x1: 80, y1: 49, r: 14, h: 12, lo: 6, hi: 4, band: 2 } as const;
const RINK_MID = { x: (RINK.x0 + RINK.x1) / 2, y: (RINK.y0 + RINK.y1) / 2 };
const rinkShell = (): ShellDef => ({ x0: RINK.x0, y0: RINK.y0, x1: RINK.x1, y1: RINK.y1, r: RINK.r, h: RINK.h, lo: RINK.lo, hi: RINK.hi });

/* how far (x, y) is in from the field's rounded edge (negative outside), as shell.ts planAt */
function rinkInset(x: number, y: number) {
  const { x0, x1, y0, y1, r } = RINK;
  const hx = (x1 - x0) / 2 - r, hy = (y1 - y0) / 2 - r;
  const qx = Math.abs(x - RINK_MID.x) - hx, qy = Math.abs(y - RINK_MID.y) - hy;
  return r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
}

const smooth = (a: number, b: number, v: number) => {
  const u = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const bell = (d: number) => (d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * Math.max(0, d)));

/* The park's pieces (tiles): where each is and its size, for the map, the bots, the flow check and the docs. The floor
   inside the bank's BAND is x 12 to 72, y 11 to 41. */
const PARK = {
  /* the bottom lane, ridden left to right: rollers 0.6 high every 4.5 tiles */
  rollers: { x0: 24, x1: 58.5, y0: 35, y1: 39, h: 0.6, every: 4.5 },
  /* the right end: a bowl, a rim 2 up round a flat floor, the rim's top 6 out, falling back over 2 outside */
  bowl: { x: 63, y: 26, r: 6, h: 2, out: 2 },
  /* the top lane, ridden right to left: a kicker 1.5 up over 4.5 tiles (its lip at x 55), a gap to x 47, then a
     landing: a short face up and a long slope back down to the floor by x 37 */
  kicker: { x: 55, run: 4.5, h: 1.5, gapTo: 47, landTo: 37, y0: 13.5, y1: 17.5 },
  /* the left end: a spine across it, two quarter pipes back to back 2 up, along y 26 */
  spine: { y: 26, x0: 13.5, x1: 24, half: 3.5, h: 2 },
  /* the middle: a halfpipe along y 26, a flat bottom 3 wide, walls 2.5 up over 3 tiles, a deck 1 wide, falling back
     over 2.5 outside */
  pipe: { x0: 29, x1: 53, y: 26, flat: 1.5, run: 3, deck: 1, back: 2.5, h: 2.5 },
} as const;

/* the ground's height (tiles) at a corner */
function parkHeight(x: number, y: number) {
  /* (flat within the arena's bank and BAND tiles past it: the arena's own surface there) */
  const din = rinkInset(x, y);
  if (din < RINK.lo + RINK.band) return 0;
  const fade = smooth(RINK.lo + RINK.band, RINK.lo + RINK.band + 1.5, din);
  let h = 0;
  /* rollers */
  {
    const R = PARK.rollers;
    if (x > R.x0 - 1 && x < R.x1 + 1 && y > R.y0 - 1 && y < R.y1 + 1) h = Math.max(h, R.h * (0.5 - 0.5 * Math.cos((2 * Math.PI * (x - R.x0)) / R.every)) * smooth(R.x0 - 1, R.x0 + 1, x) * smooth(R.x1 + 1, R.x1 - 1, x) * smooth(R.y0 - 1, R.y0 + 1, y) * smooth(R.y1 + 1, R.y1 - 1, y));
  }
  /* bowl: a quarter pipe up to the rim, then a short fall outside it */
  {
    const B = PARK.bowl, d = Math.hypot(x - B.x, y - B.y), flat = B.r * 0.45;
    if (d < B.r + B.out) h = Math.max(h, B.h * (d <= B.r ? quarterPipe((d - flat) / (B.r - flat)) : bell((d - B.r) / B.out)));
  }
  /* kicker, gap and landing (going left along the top lane) */
  {
    const K = PARK.kicker;
    const across = smooth(K.y0 - 1, K.y0 + 0.5, y) * smooth(K.y1 + 1, K.y1 - 0.5, y);
    if (across > 0) {
      let k = 0;
      /* the kicker: up as a quarter pipe toward the left (u 0 at x + run, 1 at x), a lip, then a short drop */
      if (x > K.x - 1 && x < K.x + K.run) k = x >= K.x ? quarterPipe(((K.x + K.run - x) / K.run) * 0.8) / quarterPipe(0.8) : Math.max(0, 1 - (K.x - x) / 1);
      /* the landing: a short face up at the gap's end, then a long slope down to the floor */
      else if (x <= K.gapTo + 0.5 && x > K.landTo) k = x > K.gapTo - 1.5 ? smooth(K.gapTo + 0.5, K.gapTo - 1.5, x) : (x - K.landTo) / (K.gapTo - 1.5 - K.landTo);
      h = Math.max(h, K.h * k * across);
    }
  }
  /* spine */
  {
    const S = PARK.spine, sy = Math.abs(y - S.y);
    if (sy < S.half) h = Math.max(h, S.h * quarterPipe(1 - sy / S.half) * smooth(S.x0, S.x0 + 2, x) * smooth(S.x1, S.x1 - 2, x));
  }
  /* halfpipe: walls along both sides of a flat lane, a deck on top, falling back to the floor outside */
  {
    const P = PARK.pipe, ay = Math.abs(y - P.y);
    const out = P.flat + P.run + P.deck;
    if (ay < out + P.back && x > P.x0 - 1 && x < P.x1 + 1) {
      const p = ay < P.flat ? 0 : ay < P.flat + P.run ? quarterPipe((ay - P.flat) / P.run) : ay < out ? 1 : bell((ay - out) / P.back);
      h = Math.max(h, P.h * p * smooth(P.x0, P.x0 + 3, x) * smooth(P.x1, P.x1 - 3, x));
    }
  }
  return h * fade;
}

function rink(id: string, name: string, extra: Partial<MapDef>, description: string): MapDef {
  const { W, H } = RINK;
  /* tiles: wall outside the field (the arena's surface keeps balls in; these are for bots, the minimap and checks) */
  const g = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x): string => (rinkInset(x + 0.5, y + 0.5) > 0.3 ? '.' : '#')));
  /* spawns: on the flat floor along the top and bottom of the park, clear of every piece, red and blue in turn
     (colors only: everyone skates for themselves) */
  const spots: [number, number][] = [];
  for (const x of [20, 29, 38, 47, 56, 65]) spots.push([x, 42], [x, 9]);
  spots.forEach(([x, y], i) => (g[y][x] = i % 2 ? 'b' : 'r'));
  return {
    id,
    name,
    author: 'TagBalls',
    description,
    jump: true,
    boost: true,
    boostInf: true,
    tiles: g.map((r) => r.join('')),
    shell: rinkShell(),
    /* (best in Third person: the arena's walls and roof and the park are ridden in 3D) */
    view: 'chase',
    terrain: rowsOf(levelsFrom(W, H, parkHeight)),
    ...extra,
  } as MapDef;
}

const skateRink = (): MapDef => rink(SKATE_MAP, 'Skate rink', { mode: 'mini', mini: SKATE_ID }, 'Skate rink. A closed arena with a skate park inside: ride the ramps, the walls and the roof. Endless boost, jumps, no flags, no score.');
/* the Hangout pick: the same rink, no clock */
export const hangRink = (): MapDef => rink('hangout-rink', 'Skate rink', { mode: 'hang' }, 'Hangout. A closed arena with a skate park inside: ride the ramps, the walls and the roof. Endless boost and jumps.');

export const M_MAPS: MapDef[] = lazyList(() => [skateRink()]);
