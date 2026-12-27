/* Mini-games, group I (shared/minis/types.ts): Wisp, a team chase after a darting spirit, and its arena. The spirit's
 motion and its snapshot block: shared/minis/wisp.ts; the rules and bots: server/minis/groupI.ts; drawing:
 game/minis/groupI.ts (2D) and game/view3d/glow3d.ts (3D). */
import type { MapDef } from '../map';
import type { MiniDef } from './types';
import { lazyList } from '../maps/lazy';

export const I_MINIS: MiniDef[] = [
  {
    id: 'wisp',
    name: 'Wisp',
    rule: 'Touch the wisp to catch it. Most catches wins.',
    learn: 'Teams of 1 to 4 chase a glowing wisp. It flees whoever is closest, swerves, and speeds up when cornered. Touch it to catch it: a point for your team, and it comes back somewhere clear a moment later, a little faster each time. Corner it together. Pin it too long and it slips through a thin wall or fades away. 90 seconds; on a tie the next catch wins.',
    teams: true,
    secs: 90,
    map: 'mini-glade',
    players: '1 v 1 to 4 v 4',
  },
];

/* Glade, 46 × 28: open floor, four square pillars with cut corners, two round posts, a broken ring in the middle
   (gaps on all four sides) to circle the wisp round, and four thin walls it can slip through. Red spawns on the left,
   blue on the right; a boost by each pillar. */
export const I_MAPS: MapDef[] = lazyList(() => [
  {
    id: 'mini-glade',
    name: 'Glade',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'wisp',
    description: 'Wisp. Open floor with pillars, a broken ring in the middle and thin walls the wisp can slip through.',
    tiles: [
      '##############################################',
      '#7..........................................9#',
      '#............................................#',
      '#......o.........#..........#.........o......#',
      '#.r..............#..........#..............b.#',
      '#................#..........#................#',
      '#........3##1....#..........#....3##1........#',
      '#........####....................####........#',
      '#........####....................####........#',
      '#.r......9##7......3#....#1......9##7......b.#',
      '#.................3#7....9#1.................#',
      '#..r..............#7......9#..............b..#',
      '#............................................#',
      '#...3#1................................3#1...#',
      '#.r.9#7................................9#7.b.#',
      '#............................................#',
      '#.................#1......3#.................#',
      '#..r..............9#1....3#7..............b..#',
      '#........3##1......9#....#7......3##1........#',
      '#.r......####....................####......b.#',
      '#........####....................####........#',
      '#........9##7....#..........#....9##7........#',
      '#................#..........#................#',
      '#.r..............#..........#..............b.#',
      '#......o.........#..........#.........o......#',
      '#............................................#',
      '#1..........................................3#',
      '##############################################',
    ],
  },
]);
