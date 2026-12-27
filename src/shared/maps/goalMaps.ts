/* Reach the goal's sample maps (shared/goal.ts), for custom games and Try new stuff. Original layouts.
   - Goal dash: top-down, on your own. Take all five coins, then touch the goal, within a minute.
   - Goal climb: gravity, on your own. Hop up the ledges to the goal on the top shelf.
   - Goal rush: top-down, first to finish wins. Race the bots to the goal at the far end.
   The two on-your-own ones turn bots off in their own game (MapDef.game); Goal rush keeps them. */
import type { MapDef } from '../map';

const GOAL_DASH: MapDef = {
  id: 'goal-dash',
  name: 'Goal dash',
  author: 'TagBalls',
  mode: 'ctf',
  goal: { time: 60, clear: 'coins' },
  /* on your own: no bots (Goal rush is the one raced against bots) */
  game: { bots: false },
  description: 'Take all five coins, then touch the goal. One minute.',
  tiles: [
    '################################',
    '#r.....#.........#.............#',
    '#......#.........#.............#',
    '#......#...o.....#....*****....#',
    '#......#.........#.............#',
    '#..##..#...###...#.............#',
    '#..##......###.......#######...#',
    '#..........###.......#.....#...#',
    '#####..............*.#.....#...#',
    '#...#######........*.#.....#...#',
    '#.........#........*.......#...#',
    '#.........#..****..........#...#',
    '#...**....#..........###########',
    '#...**....#....................#',
    '#.........######...............#',
    '#..........................**..#',
    '#..........................**..#',
    '################################',
  ],
  marks: [
    { k: 'coin', x: 4.5, y: 10.5 },
    { k: 'coin', x: 12.5, y: 3.5 },
    { k: 'coin', x: 24.5, y: 2.5 },
    { k: 'coin', x: 24.5, y: 9.5 },
    { k: 'coin', x: 14.5, y: 15.5 },
    { k: 'goal', x: 29, y: 9, w: 2, h: 2 },
  ],
};

const GOAL_CLIMB: MapDef = {
  id: 'goal-climb',
  name: 'Goal climb',
  author: 'TagBalls',
  mode: 'ctf',
  gravity: 11,
  goal: {},
  game: { bots: false },
  description: 'Hop up the ledges to the goal on the top shelf. Mind the spikes.',
  tiles: [
    '########################################',
    '#......................................#',
    '#......................................#',
    '#......................................#',
    '#......................................#',
    '#...............................########',
    '#......................................#',
    '#..........................####........#',
    '#......................................#',
    '#....................####..............#',
    '#..................................O...#',
    '#.............####.....................#',
    '#........c.............................#',
    '#.r......####..........................#',
    '#######.......*****..o....*****........#',
    '########################################',
  ],
  marks: [{ k: 'goal', x: 36, y: 3.5, w: 3, h: 3 }],
};

const GOAL_RUSH: MapDef = {
  id: 'goal-rush',
  name: 'Goal rush',
  author: 'TagBalls',
  mode: 'ctf',
  goal: { style: 'first', time: 90 },
  description: 'First ball on the goal wins. Race the others through the posts.',
  tiles: [
    '########################################',
    '#r.......#..........#.........#........#',
    '#........#..O.......#.........#........#',
    '#..............##.......##.........o...#',
    '#r.............##.......##.............#',
    '#........#..........#.........#........#',
    '#####....#....*.....#....*....#........#',
    '#........#....*.....#....*....#........#',
    '#b.............##.......##.............#',
    '#..............##.......##.........o...#',
    '#........#..O.......#.........#........#',
    '#b.......#..........#.........#........#',
    '########################################',
  ],
  marks: [{ k: 'goal', x: 38, y: 6.5, w: 2, h: 3 }],
};

export const GOAL_MAPS: MapDef[] = [GOAL_DASH, GOAL_CLIMB, GOAL_RUSH];
