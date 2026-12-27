import type { MapDef } from '../map';
import type { MiniDef } from './types';
import { marks, needsOf } from './needs';
import { lazyList } from '../maps/lazy';

export const BUILDER_ID = 'builder';
const BUILDER_GAPS = 'mini-builder-gaps';

export const N_MINIS: MiniDef[] = [
  {
    id: BUILDER_ID,
    name: 'Builder run',
    rule: 'One player builds. Everyone else grabs a prize and races back to the exit.',
    learn: 'Each run one player is the Builder: click to make planks and crates near your ball (1 to 4 pick one, Q adds a Bolt that fixes it to the ground or to another piece, Z and V or the wheel turn it, right click cancels). Everyone else grabs any prize and gets back to the exit: first home scores 10, then 8, 6, 5, 4, 3, 2, 1. The Builder scores 2 for each runner home. Everyone builds once, the leader first.',
    teams: false,
    secs: 600,
    map: BUILDER_GAPS,
    gravity: true,
    marks: ['prize', 'goal', 'nobuild'],
    needs: (def: MapDef) => needsOf(
      [!def.gravity, 'Builder run needs a gravity map'],
      [marks(def, 'goal') === 0, 'Needs an exit (Goal piece)'],
      [marks(def, 'prize') === 0, 'Needs at least one Prize spot'],
      [!def.tiles.some((r) => r.includes('b')), 'Needs blue spawns for runners'],
      [(def.tiles[0]?.length ?? 0) > 1000, 'Map wider than 1,000 tiles: too big for building'],
    ),
    players: '2 to 12 players',
    experimental: true,
    noParty: true,
    /* (off every list players see until builder-run-e2e's online part passes on a merged build: server update 13j) */
    hidden: true,
    exp: 'builder-run',
  },
];

/* Gaps: a cave course, side view, gravity 11. The start room (exit, spawns) at the left; a long low tunnel (two tiles
   high) with two pits 12 tiles wide; the prize room at the right. Under the tunnel's roof nobody jumps a pit (the
   widest jump under a two-tile roof is 11, scripts/builder-arena-test.ts measures it on the room); a long plank bolted
   at the lip (3.7 tiles out) makes it a jump, a few make a bridge. Fall in and you land in the corridor under the course,
   which runs back to stairs up into the start room: no spot without a way on. Walls straight, no corner pieces. */
const GAPS = { W: 70, H: 26, floor: 14, roof: 11, low: 23, gap1: [19, 30], gap2: [40, 51], tunnel: [15, 57] } as const;
function buildGaps(): MapDef {
  const { W, H, floor, roof, low } = GAPS;
  const g = Array.from({ length: H }, () => Array.from({ length: W }, () => '#'));
  const open = (x0: number, x1: number, y0: number, y1: number) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = '.'; };
  /* the start room and the prize room: tall air over the floor */
  open(1, GAPS.tunnel[0] - 1, 2, floor - 1);
  open(GAPS.tunnel[1] + 1, W - 2, 2, floor - 1);
  /* the tunnel: two tiles high, its roof row and the rock above it solid */
  open(GAPS.tunnel[0], GAPS.tunnel[1], roof + 1, floor - 1);
  /* the pits: open from the tunnel down into the corridor */
  for (const [a, b] of [GAPS.gap1, GAPS.gap2]) open(a, b, roof + 1, low - 1);
  /* the corridor under the course, two tiles high, back to the stair shaft at the left */
  open(1, GAPS.gap2[1], low - 2, low - 1);
  /* the stair shaft (x 1 to 5) from the corridor up into the start room: a ledge on the left, one on the right, three
     tiles apart, then the floor */
  open(1, 5, floor, low - 1);
  for (const [y, x0, x1] of [[20, 1, 2], [17, 4, 5]] as const) for (let x = x0; x <= x1; x++) g[y][x] = '#';
  /* spawns: the runners' (blue) and the Builder's (red) on the start room's floor */
  for (const [x, c] of [[10, 'b'], [11, 'b'], [12, 'b'], [13, 'r']] as const) g[floor - 1][x] = c;
  return {
    id: BUILDER_GAPS,
    name: 'Gaps',
    author: 'TagBalls',
    mode: 'mini',
    mini: BUILDER_ID,
    gravity: 11,
    description: 'Builder run. A low tunnel with two pits too wide to jump: bolt planks at the lip to get across.',
    tiles: g.map((r) => r.join('')),
    marks: [
      { k: 'goal', x: 7.5, y: floor - 1, w: 1, h: 2 },
      { k: 'prize', x: 63.5, y: floor - 0.5 },
    ],
  };
}

export const N_MAPS: MapDef[] = lazyList(() => [buildGaps()]);
