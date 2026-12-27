/* Mini-games, group E (shared/minis/types.ts): Dodgeball, and its map. The balls: shared/minis/dodge.ts. */
import type { MapDef } from '../map';
import { smoothTiles } from '../maps/builder';
import type { MiniDef } from './types';
import { marks, needsOf } from './needs';
import { lazyList } from '../maps/lazy';

export const E_MINIS: MiniDef[] = [
  {
    id: 'dodge',
    name: 'Dodgeball',
    rule: 'Grab a ball, F or click to throw. Three hits and you’re out.',
    learn: 'Roll over a ball to pick it up; click, or press F (the Throw key), to throw it. Everyone has three lives, shown as dots under the ball; a hit takes one and throws pass through you for a moment after. Last team with anyone in wins; at the clock, the team with more players in, then more lives.',
    teams: true,
    secs: 60,
    map: 'mini-gym',
  },
];

/* Gym: an open court, a line of balls down the middle, a few walls to hide behind near each back line. */
export const E_MAPS: MapDef[] = lazyList(() => [
  {
    id: 'mini-gym',
    name: 'Gym',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'dodge',
    /* the balls down the middle line (Mode pieces) */
    marks: [4.5, 8.5, 12.5, 17.5, 21.5].map((y) => ({ k: 'ball' as const, x: 20.5, y })),
    description: 'Dodgeball. An open court with the balls down the middle and a few walls to duck behind.',
    tiles: smoothTiles([
    "##########################################",
    "#........................................#",
    "#...............o........o...............#",
    "#..O........##..............##........O..#",
    "#........................................#",
    "#......#..........................#......#",
    "#.....r#..........................#b.....#",
    "#........................................#",
    "#........................................#",
    "#...r................................b...#",
    "#.........#....................#.........#",
    "#.........#....................#.........#",
    "#...r................................b...#",
    "#........................................#",
    "#.........#....................#.........#",
    "#.........#....................#.........#",
    "#....r..............................b....#",
    "#........................................#",
    "#........................................#",
    "#......#..........................#......#",
    "#..r...#..........................#...b..#",
    "#........................................#",
    "#..O........##..............##........O..#",
    "#...............o........o...............#",
    "#........................................#",
    "##########################################",
    ], { convex: true, concave: false }),
  },
]);

/* what a map for each game needs (the editor's Check tab: shared/minis/needs.ts) and the Mode pieces it uses */
const MAP_NEEDS: Record<string, Pick<MiniDef, 'marks' | 'needs'>> = {
  dodge: { marks: ['ball'], needs: (d) => needsOf([marks(d, 'ball') < 2, 'Needs 2 or more ball spots (Mode pieces).']) },
};
for (const m of E_MINIS) Object.assign(m, MAP_NEEDS[m.id]);
