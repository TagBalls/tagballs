/* Race maps (shared/modes.ts, shared/race.ts): original circuits. Each has a start and finish line (race.lines[0]),
 checkpoints in order, and a starting grid of red and blue spawns just behind the line. */
import type { MapDef } from '../map';
import { smoothTiles } from './builder';
import { lazyList } from './lazy';

type Grid = string[][];
const grid = (w: number, h: number): Grid => Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (y === 0 || y === h - 1 || x === 0 || x === w - 1 ? '#' : '.')));
const fill = (g: Grid, x: number, y: number, w: number, h: number, c = '#') => {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (g[j]?.[i] !== undefined) g[j][i] = c;
};
const put = (g: Grid, c: string, ...pts: [number, number][]) => {
  for (const [x, y] of pts) g[y][x] = c;
};

/* Ringside: a long loop run clockwise. A boost pair on each long straight, a ramp jump down the top straight, an S
   bend through the bottom straight and spikes waiting on the inside of the far hairpin. The grid sits on the bottom
   straight, facing west. */
function ringside(): MapDef {
  const W = 62, H = 32;
  const g = grid(W, H);
  /* the infield */
  fill(g, 8, 8, 46, 16);
  /* the S bend on the bottom straight: a tongue down from the infield, then one up from the outside wall */
  fill(g, 22, 24, 4, 3);
  fill(g, 32, 28, 4, 3);
  /* a notch in the infield on the right side, so the far hairpin bites in */
  fill(g, 48, 12, 6, 8, '.');
  fill(g, 48, 15, 3, 2);
  /* spikes on the inside of the hairpin */
  put(g, '*', [52, 13], [52, 18]);
  /* boosts: top straight (running east), left side (running north), bottom straight after the S (running west) */
  put(g, 'o', [12, 3], [12, 5], [3, 18], [5, 18], [18, 27], [18, 29]);
  /* a ramp jump in the middle of the top straight */
  for (let y = 2; y <= 6; y++) put(g, '>', [30, y], [31, y]);
  /* the grid: two columns a team, staggered, behind the line at x 44 */
  put(g, 'r', [46, 25], [48, 27], [50, 25], [52, 27]);
  put(g, 'b', [46, 28], [48, 30], [50, 28], [52, 30]);
  const tiles = smoothTiles(g.map((r) => r.join('')), { convex: true, concave: true });
  return {
    id: 'ringside',
    name: 'Ringside',
    author: 'TagBalls',
    mode: 'race',
    description: 'Race. A long loop run clockwise: boosts on the straights, a ramp jump, an S bend and a tight hairpin.',
    tiles,
    spawnAll: { r: 0 },
    race: {
      lines: [
        /* start and finish, across the bottom straight */
        [44, 24, 44, 31],
        /* up the left side */
        [1, 16, 8, 16],
        /* the top straight, past the jump */
        [36, 1, 36, 8],
        /* round the hairpin */
        [51, 16, 61, 16],
      ],
    },
  };
}

/* Switchback: a winding loop with a bit of everything. A ramp jump over a spike gap on the long bottom straight, an
   icy corner, a conveyor up the right side, sand to steer round, a deep switchback with an elastic band to bank off,
   a conveyor down the top-left straight and ice again on the way home. Run clockwise from the bottom-left. */
function switchback(): MapDef {
  const W = 64, H = 36;
  const g: Grid = Array.from({ length: H }, () => Array.from({ length: W }, () => '#'));
  /* the track: corridors five tiles wide */
  const lane = (x0: number, y0: number, x1: number, y1: number) => fill(g, Math.min(x0, x1) - 2, Math.min(y0, y1) - 2, Math.abs(x1 - x0) + 5, Math.abs(y1 - y0) + 5, '.');
  lane(6, 31, 58, 31);
  lane(58, 31, 58, 5);
  lane(58, 5, 36, 5);
  lane(36, 5, 36, 18);
  lane(36, 18, 24, 18);
  lane(24, 18, 24, 5);
  lane(24, 5, 6, 5);
  lane(6, 5, 6, 31);
  /* bottom straight: boosts, then a ramp and a spike gap to jump (boosted, you clear it; the top and bottom rows run
     round it, slower) */
  put(g, 'o', [24, 30], [24, 32]);
  for (let y = 30; y <= 32; y++) put(g, '>', [33, y], [34, y]);
  put(g, '*', [36, 31], [37, 31], [38, 31]);
  put(g, 'o', [46, 31]);
  /* the icy corner at the bottom right, and a conveyor up the right side */
  fill(g, 54, 28, 7, 6, 'i');
  fill(g, 57, 10, 3, 12, '8');
  /* top right: sand in the middle of the lane */
  fill(g, 44, 4, 5, 3, '§');
  put(g, 'o', [52, 5]);
  /* the switchback: spikes on the inside of the turn in */
  put(g, '*', [34, 11], [26, 13]);
  /* top left: a conveyor down the middle, pushing you on */
  fill(g, 10, 5, 10, 1, '4');
  /* the way home: ice on the left side */
  fill(g, 4, 20, 5, 5, 'i');
  put(g, 'o', [6, 14]);
  /* the grid, behind the line at x 18 */
  put(g, 'r', [16, 30], [13, 30], [10, 30], [7, 30]);
  put(g, 'b', [16, 32], [13, 32], [10, 32], [7, 32]);
  const tiles = smoothTiles(g.map((r) => r.join('')), { convex: true, concave: true });
  return {
    id: 'race-switchback',
    name: 'Corkscrew',
    author: 'TagBalls',
    mode: 'race',
    description: 'Race. A winding loop: a ramp jump over spikes, ice, sand, conveyors and a deep switchback with a band to bank off.',
    tiles,
    spawnAll: { r: 0 },
    objects: [
      /* an elastic band along the far side of the switchback's turn (its pocket against the wall): roll into it and
         it flings you back out */
      { id: 'band', kind: 'band', x: 22.5, y: 19.5, angle: 0, w: 15, params: { side: 1, k: 1.5 } },
    ],
    race: {
      lines: [
        [18, 29, 18, 34],
        [56, 18, 61, 18],
        [30, 16, 30, 21],
        [15, 3, 15, 8],
        [4, 18, 9, 18],
      ],
    },
  } as MapDef;
}

export const RACE_MAPS: MapDef[] = lazyList(() => [ringside(), switchback()]);
