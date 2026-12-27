/* Jump lab (shared/air.ts HOP): a small top-down map with Jumping on, to try hops: a row of low walls, a spike line, a
 crumbling gap and a two-tile ramp (a tile up, shared/ramps.ts) that throws you at a low wall (land, then hop
 again). The Try new stuff row "Jump over a gap" opens here. Original layout. */
import type { MapDef } from '../map';

export const JUMP_LAB: MapDef = {
  id: 'lab-jump',
  name: 'Lab: Jumping',
  author: 'TagBalls',
  mode: 'hang',
  jump: true,
  description: 'Jumping on: Space hops over low walls, spikes and holes.',
  tiles: [
    '##############################',
    '#............................#',
    '#..r.....#.......#.......b...#',
    '#........_.......*...........#',
    '#........_.......*...........#',
    '#........_.......*...........#',
    '#........#.......#...........#',
    '#............................#',
    '#.....÷÷÷÷÷÷÷÷÷÷÷÷...........#',
    '#.....÷÷÷÷÷÷÷÷÷÷÷÷...........#',
    '#............................#',
    '#....>>.........__...........#',
    '#..r...................b.....#',
    '##############################',
  ],
};
