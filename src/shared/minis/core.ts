/* Mini-games, the core three (shared/minis/types.ts): Keep-away, King of the hill and Spleef, with their maps. They're
 also the examples the other groups follow. Original layouts. */
import type { MapDef } from '../map';
import { smoothTiles } from '../maps/builder';
import type { MiniDef } from './types';
import { countTile, marks, needsOf } from './needs';
import { lazyList } from '../maps/lazy';

export const CORE_MINIS: MiniDef[] = [
  /* (alone: one person plays two bots, MINI_ALONE_BOTS) */
  { id: 'keepaway', name: 'Keep-away', rule: 'Hold the ball to score. Touch whoever has it to steal it.', teams: false, secs: 60, map: 'mini-courtyard', marks: ['ball'], needs: () => [], alone: 2 },
  { id: 'koth', name: 'King of the hill', rule: 'Stay in the ring to score. Alone in it scores double.', learn: 'Stay in the glowing ring to score points; alone in it you score double. The ring moves every 20 seconds. Push the others out.', teams: false, secs: 90, map: 'mini-summit', marks: ['hill'], needs: (d) => needsOf([marks(d, 'hill') < 1, 'Needs at least one hill zone (Mode pieces).']) },
  { id: 'spleef', name: 'Spleef', rule: 'The floor breaks behind you. Last one standing wins.', learn: 'Every tile cracks and falls away a moment after a ball rolls over it. Fall through and you are out for the round. Hop gaps with the action key. Last ball on the floor wins.', teams: false, secs: 60, map: 'mini-crumble', needs: (d) => needsOf([countTile(d, '÷') < 30, 'Needs a crumbling floor area (÷), 30 tiles or more.']) },
];

/* every tile of Spleef's floor breaks on its own and stays broken (the host can let it grow back: rules.ts spleefRegrow) */
/* (made with the list, on first use: shared/maps/lazy.ts) */
const spleef = () => {
  const tiles = smoothTiles([
    "##########################",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "#÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷÷#",
    "##########################",
], { convex: true, concave: false });
  const traps: NonNullable<MapDef['traps']> = {};
  tiles.forEach((r, y) => [...r].forEach((c, x) => { if (c === '÷') traps[`${x},${y}`] = { single: true, off: -1, warn: 0.45 }; }));
  return { tiles, traps };
};

export const CORE_MAPS: MapDef[] = lazyList(() => [
  {
    id: 'mini-courtyard',
    name: 'Courtyard',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'keepaway',
    description: 'Keep-away. Four pillars and two walls to lose a chaser round.',
    tiles: smoothTiles([
    "####################################",
    "#..................................#",
    "#..................................#",
    "#..................................#",
    "#...o..........######..........o...#",
    "#.......##...............##........#",
    "#.......##...............##........#",
    "#....r.............................#",
    "#..................................#",
    "#..................................#",
    "#..r............................b..#",
    "#..................................#",
    "#..................................#",
    "#..r............................b..#",
    "#..................................#",
    "#..................................#",
    "#.......##...............##...b....#",
    "#.......##...............##........#",
    "#..................................#",
    "#...o..........######..........o...#",
    "#..................................#",
    "#..................................#",
    "#..................................#",
    "####################################",
    ]),
  },
  {
    id: 'mini-summit',
    name: 'Summit',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'koth',
    /* the ring's spots, in turn: the middle, then the four quarters */
    marks: [{ k: 'hill', x: 18.5, y: 13.5 }, { k: 'hill', x: 10.5, y: 8.5 }, { k: 'hill', x: 27.5, y: 19.5 }, { k: 'hill', x: 27.5, y: 8.5 }, { k: 'hill', x: 10.5, y: 19.5 }],
    description: 'King of the hill. An open hilltop with bumpers to bounce the others away.',
    tiles: smoothTiles([
    "######################################",
    "#....................................#",
    "#.................o..................#",
    "#..r..............................r..#",
    "#....................................#",
    "#....................................#",
    "#....................................#",
    "#....................................#",
    "#...........O............O...........#",
    "#....................................#",
    "#....................................#",
    "#....................................#",
    "#.................................b..#",
    "#....####....................####....#",
    "#....####....................####....#",
    "#..b.................................#",
    "#....................................#",
    "#....................................#",
    "#....................................#",
    "#...........O............O...........#",
    "#....................................#",
    "#....................................#",
    "#....................................#",
    "#....................................#",
    "#..r..............................b..#",
    "#..................o.................#",
    "#....................................#",
    "######################################",
    ]),
  },
  {
    id: 'mini-crumble',
    name: 'Crumble Court',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'spleef',
    /* Jumping on (shared/air.ts HOP): hop the holes */
    jump: true,
    description: 'Spleef. A floor that falls away under you.',
    ...spleef(),
    spawnZones: [
      { team: 1, x: 6, y: 6, r: 3 },
      { team: 1, x: 6, y: 15, r: 3 },
      { team: 2, x: 19, y: 6, r: 3 },
      { team: 2, x: 19, y: 15, r: 3 },
    ],
  },
]);
