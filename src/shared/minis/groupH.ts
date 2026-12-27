/* Mini-games, group H (shared/minis/types.ts): Boostball, a team ball game with boost and jumps. Our own design: a big
 light ball you hit by rolling into it, a goal in each end of an enclosed arena with rounded corners, boost pads,
 kickoffs after each goal and overtime on a tie. Its arena is Skyvault: walls that curve up from the floor, 12 tiles
 tall, curving over into a ceiling (shared/shell.ts), so you can ride the walls and the ceiling and fly. The first
 arena, Boostball Bowl (banked walls, open sky), is still there for custom games. The ball's physics: shared/boostball.ts; the rules:
 server/minis/groupH.ts; the browser part: game/minis/groupH.ts. */
import type { MapDef } from '../map';
import { levelsFrom, quarterPipe, rowsOf } from '../terrain';
import type { MiniDef } from './types';
import { hasZone, marks, needsOf } from './needs';
import type { ModeMark } from './marks';
import { BOOST_LIVE } from '../boostLive';
import { BB_DIVE_LIVE, BB_RAM_LIVE, BB_ROUND_GOALS_LIVE } from '../boostballPlusLive';
import type { ShellDef } from '../simData/shell';
import { lazyList } from '../maps/lazy';

export const H_MINIS: MiniDef[] = [
  {
    id: 'boostball',
    name: 'Boostball',
    rule: 'Hit the big ball into their goal. Shift boosts, Space jumps, both in the air fly up.',
    learn: `Teams of 1 to 4. Roll into the big ball to hit it: the faster you hit it, the harder it goes, and a boost or a jump hits harder still. Hold Shift to boost; pads on the floor fill your meter (big ones fill it all). Drive into a wall fast to ride up it and onto the ceiling: you stick while you keep your speed or boost, and drop when you slow down. On a wall, toward it goes up and away comes down. Space jumps, and pushes you off a wall or the ceiling. In the air, Shift boosts the way you steer; hold Space with it to fly up.${BB_DIVE_LIVE ? ' Shift with no move key dives straight down.' : ''}${BB_RAM_LIVE ? ' Ram a ball hard from behind or the side to pop it for 3 s.' : ''} After each goal, a shockwave from the net throws everyone back, then a kickoff. 3 minutes; on a tie the next goal wins.`,
    teams: true,
    secs: 180,
    map: 'mini-boostball',
    players: '1 v 1 to 4 v 4',
    noParty: true,
    /* (until Boost is finished: shared/boostLive.ts) */
    ...(BOOST_LIVE ? {} : { hidden: true }),
  },
];

/* The arena: Boostball Bowl, 64 × 36. The field is x 4 to 60, y 1 to 35 (56 × 34), its corners rounded to radius 7; a
   goal notch 9 tall and 3 deep in each end (red defends the left one), the floor banked up 2.5 tiles over the last 4
   tiles to every wall and corner, flat in front of each goal. Pads: a big one in each corner and at each side of the
   middle, small ones round the field. Spawns near each goal (kickoffs place everyone themselves). */
const ARENA = { W: 64, H: 36, x0: 4, x1: 60, y0: 1, y1: 35, r: 7, mouth: 9, depth: 3, bank: 2.5, bankW: 4 } as const;
const arenaMid = () => ({ x: (ARENA.x0 + ARENA.x1) / 2, y: (ARENA.y0 + ARENA.y1) / 2 });

function arena(mouth: number = ARENA.mouth): string[][] {
  const { W, H, x0, x1, y0, y1, r, depth } = ARENA;
  const g: string[][] = Array.from({ length: H }, () => Array.from({ length: W }, () => '#'));
  /* the field, its corners rounded: wall outside the curve, a diagonal tile on each step of the staircase */
  const corner = (x: number, y: number) => {
    const cx = x + 0.5, cy = y + 0.5;
    const left = cx < x0 + r, top = cy < y0 + r, right = cx > x1 - r, bottom = cy > y1 - r;
    return (left || right) && (top || bottom) ? { left, top, ccx: left ? x0 + r : x1 - r, ccy: top ? y0 + r : y1 - r } : null;
  };
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const c = corner(x, y);
    if (!c || Math.hypot(x + 0.5 - c.ccx, y + 0.5 - c.ccy) <= r) g[y][x] = '.';
  }
  const wall = (x: number, y: number) => g[y]?.[x] === '#' || g[y]?.[x] === undefined;
  const diag: [number, number, number, number][] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const c = corner(x, y);
    if (!c || g[y][x] !== '.') continue;
    const sx = c.left ? -1 : 1, sy = c.top ? -1 : 1;
    if (wall(x + sx, y) && wall(x, y + sy)) diag.push([x, y, sx, sy]);
  }
  for (const [x, y, sx, sy] of diag) g[y][x] = sy < 0 ? (sx < 0 ? '7' : '9') : sx < 0 ? '1' : '3';
  /* the goals: a notch `mouth` tall and `depth` deep in each end wall, all of it the defending team's end zone */
  const gy0 = Math.round(arenaMid().y - mouth / 2);
  for (let y = gy0; y < gy0 + mouth; y++) for (let d = 1; d <= depth; d++) {
    g[y][x0 - d] = '[';
    g[y][x1 - 1 + d] = ']';
  }
  return g;
}

/* place c at (x, y) and its turned twin (R/B, r/b swap) */
function pair(g: string[][], x: number, y: number, c: string) {
  const twin: Record<string, string> = { r: 'b', b: 'r' };
  g[y][x] = c;
  g[ARENA.H - 1 - y][ARENA.W - 1 - x] = twin[c] ?? c;
}

/* how far (x, y) is in from the field's edge (its rounded box; negative outside) */
function inset(x: number, y: number) {
  const { x0, x1, y0, y1, r } = ARENA;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hx = (x1 - x0) / 2 - r, hy = (y1 - y0) / 2 - r;
  const qx = Math.abs(x - cx) - hx, qy = Math.abs(y - cy) - hy;
  return r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
}

/* the bank: up `bank` tiles over `bankW` tiles to a lip a tile from the wall, as a quarter pipe; none in front of the
   goals (it fades out over 3 tiles beside each mouth) */
function bankHeight(x: number, y: number) {
  const { bank, bankW, mouth, x0, x1 } = ARENA;
  const din = inset(x, y);
  /* (its lip a tile out from the wall, so a fast ball flies off it instead of meeting the wall on the ground) */
  let h = din >= bankW + 1 ? 0 : bank * quarterPipe(Math.min(1, 1 - (din - 1) / bankW));
  const my = Math.abs(y - arenaMid().y), near = Math.min(x - x0, x1 - x);
  if (near < bankW + 4) {
    const open = Math.max(0, Math.min(1, (my - mouth / 2 - 1) / 3));
    h *= open;
  }
  return h;
}

function bowlMap(): MapDef {
  const { W, H } = ARENA;
  const g = arena();
  /* spawns: four a side near each goal (kickoffs put everyone on their own spots) */
  for (const [x, y] of [[8, 12], [8, 23], [12, 15], [12, 20]] as [number, number][]) pair(g, x, y, 'r');
  const m = arenaMid();
  const marks: ModeMark[] = [];
  const pad = (k: 'boost' | 'boostbig', x: number, y: number) => {
    marks.push({ k, x: x + 0.5, y: y + 0.5 });
    const tx = W - 1 - x, ty = H - 1 - y;
    if (tx !== x || ty !== y) marks.push({ k, x: tx + 0.5, y: ty + 0.5 });
  };
  /* big pads: the corners (inside the curve) and each side of the middle */
  pad('boostbig', 9, 4);
  pad('boostbig', 9, H - 5);
  pad('boostbig', Math.floor(m.x) - 1, 4);
  /* small pads round the field */
  for (const [x, y] of [[8, 9], [8, 26], [16, 6], [16, 17], [16, 29], [24, 11], [24, 24], [29, 4], [28, 17]] as [number, number][]) pad('boost', x, y);
  return {
    id: 'mini-boostball-bowl',
    name: 'Boostball Bowl',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'boostball',
    description: 'Boostball under open sky. Banked walls, rounded corners, a goal at each end and boost pads all round.',
    jump: true,
    boost: true,
    tiles: g.map((r) => r.join('')),
    terrain: rowsOf(levelsFrom(W, H, bankHeight)),
    marks,
    game: { timeLimitMin: 3, teamSize: 3 },
  };
}

/* The arena: Skyvault, 64 × 36, the same field as the Bowl (56 × 34, corners rounded to 7) with a flat floor, closed
   in: the floor curves up into the walls over 4 tiles (a quarter pipe), the walls go straight up, and 4 tiles from
   the top they curve over into a ceiling 12 tiles up (shared/shell.ts). A goal mouth 10 wide and 4 tall in each end
   wall, 3 deep, the floor flat in front of it, rounded inside (the back and sides curve into the floor and the goal's
   roof). Pads on the flat floor only (a ball up the curve is off the floor). */
const VAULT = { mouth: 10, h: 12, lo: 4, hi: 4, goalH: 4, goalRound: 1.6 } as const;
const vaultShell = (): ShellDef => {
  const { x0, x1, y0, y1, r, depth } = ARENA;
  const gy0 = Math.round(arenaMid().y - VAULT.mouth / 2), gy1 = gy0 + VAULT.mouth;
  return {
    x0, y0, x1, y1, r, h: VAULT.h, lo: VAULT.lo, hi: VAULT.hi,
    /* (each goal's box runs from the back of its notch out past the quarter pipe, so the floor before it is flat) */
    /* (rounded inside, boostballPlusLive.ts: up the back and over the top) */
    goals: [
      { x0: x0 - depth, y0: gy0, x1: x0 + VAULT.lo + 1, y1: gy1, h: VAULT.goalH, ...(BB_ROUND_GOALS_LIVE ? { round: VAULT.goalRound } : {}) },
      { x0: x1 - VAULT.lo - 1, y0: gy0, x1: x1 + depth, y1: gy1, h: VAULT.goalH, ...(BB_ROUND_GOALS_LIVE ? { round: VAULT.goalRound } : {}) },
    ],
  };
};
function vaultMap(): MapDef {
  const { W, H } = ARENA;
  const g = arena(VAULT.mouth);
  for (const [x, y] of [[9, 12], [9, 23], [13, 15], [13, 20]] as [number, number][]) pair(g, x, y, 'r');
  const m = arenaMid();
  const marks: ModeMark[] = [];
  const pad = (k: 'boost' | 'boostbig', x: number, y: number) => {
    marks.push({ k, x: x + 0.5, y: y + 0.5 });
    const tx = W - 1 - x, ty = H - 1 - y;
    if (tx !== x || ty !== y) marks.push({ k, x: tx + 0.5, y: ty + 0.5 });
  };
  /* big pads: in each corner (clear of the curve) and each side of the middle */
  pad('boostbig', 11, 8);
  pad('boostbig', 11, H - 9);
  pad('boostbig', Math.floor(m.x) - 1, 6);
  for (const [x, y] of [[10, 13], [10, 22], [16, 6], [16, 17], [16, 29], [24, 10], [24, 25], [29, 6], [28, 17]] as [number, number][]) pad('boost', x, y);
  return {
    id: 'mini-boostball',
    name: 'Skyvault',
    author: 'TagBalls',
    mode: 'mini',
    mini: 'boostball',
    description: 'Boostball under a roof. The walls curve up from the floor, tall, and over into a ceiling: ride them, fly up and dive at the ball.',
    jump: true,
    boost: true,
    tiles: g.map((r) => r.join('')),
    shell: vaultShell(),
    marks,
    game: { timeLimitMin: 3, teamSize: 3 },
  };
}

export const H_MAPS: MapDef[] = lazyList(() => [vaultMap(), bowlMap()]);

/* what a map for Boostball needs (the editor's Check tab) and the Mode pieces it uses */
const MAP_NEEDS: Record<string, Pick<MiniDef, 'marks' | 'needs'>> = {
  boostball: { marks: ['ball', 'boost', 'boostbig'], needs: (d) => needsOf([!hasZone(d, 1) || !hasZone(d, 2), 'Needs a goal for each team (end zones).'], [marks(d, 'boost') + marks(d, 'boostbig') < 1, 'Needs boost pads (Mode pieces).']) },
};
for (const m of H_MINIS) Object.assign(m, MAP_NEEDS[m.id]);
