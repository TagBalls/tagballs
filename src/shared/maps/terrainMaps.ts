/* The terrain maps (shared/terrain.ts), original designs, each the same turned half way round for the two teams.
   Rink: capture the flag in a rounded arena whose whole edge curves up into a quarter pipe, like a donut track; a hill
   in the middle and each flag in a shallow bowl. Roll down the hill into the bank and you ride round the corner; fast
   enough and you fly off its lip.
   Skate park: capture the flag with a halfpipe dug from base to base (long gentle ramps in at each end), a bowl with a
   ramp out and a spine on each side, a lane of rollers, a kicker into the halfpipe, and a low bank round the edge.
   Every dip has a way out a ball's own push can climb.
   Shape park: a Hangout room built from the Height tool's stamps (terrain.ts stamp) to try each one, plus a row of real
   ramp tiles (shared/ramps.ts): one tile, two tiles with spikes behind (a boost before it clears them), a diagonal.
   scripts/terrain-test.ts plays both CTF maps with bots; scripts/ramps-real-test.ts checks Shape park. */
import type { MapDef } from '../map';
import { levelsFrom, levelsOf, quarterPipe, rowsOf, stamp, type StampOpts } from '../terrain';
import { lazyList } from './lazy';

const cos01 = (d: number) => (d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * Math.max(0, d)));
const smooth = (a: number, b: number, v: number) => {
  const u = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
/* how far (x, y) is in from the edge of the box [x0, x1] × [y0, y1] with corners rounded to radius r (negative outside) */
function inset(x: number, y: number, x0: number, y0: number, x1: number, y1: number, r: number) {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hx = (x1 - x0) / 2 - r, hy = (y1 - y0) / 2 - r;
  const qx = Math.abs(x - cx) - hx, qy = Math.abs(y - cy) - hy;
  return r - Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - Math.min(Math.max(qx, qy), 0);
}

/* a walled room, its four corners rounded to radius r: wall outside the curve, and a diagonal wall tile in each step
   of the staircase (a floor cell with wall on both of its outer sides) */
function arena(W: number, H: number, r: number) {
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const corner = (x: number, y: number) => {
    const left = x + 0.5 < 1 + r, top = y + 0.5 < 1 + r, right = x + 0.5 > W - 1 - r, bottom = y + 0.5 > H - 1 - r;
    return (left || right) && (top || bottom) ? { left, top, ccx: left ? 1 + r : W - 1 - r, ccy: top ? 1 + r : H - 1 - r } : null;
  };
  if (r > 0) for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const c = corner(x, y);
    if (c && Math.hypot(x + 0.5 - c.ccx, y + 0.5 - c.ccy) > r) g[y][x] = '#';
  }
  const wall = (x: number, y: number) => g[y]?.[x] === '#' || g[y]?.[x] === undefined;
  const diag: [number, number, number, number][] = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const c = corner(x, y);
    if (!c || g[y][x] !== '.') continue;
    const sx = c.left ? -1 : 1, sy = c.top ? -1 : 1;
    if (wall(x + sx, y) && wall(x, y + sy)) diag.push([x, y, sx, sy]);
  }
  for (const [x, y, sx, sy] of diag) g[y][x] = sy < 0 ? (sx < 0 ? '7' : '9') : sx < 0 ? '1' : '3';
  return g;
}
/* place c at (x, y) and its turned twin for the other team (R/B, r/b swap) */
function pair(g: string[][], x: number, y: number, c: string) {
  const W = g[0].length, H = g.length;
  const twin: Record<string, string> = { R: 'B', B: 'R', r: 'b', b: 'r' };
  g[y][x] = c;
  g[H - 1 - y][W - 1 - x] = twin[c] ?? c;
}

/* ---------- Rink ---------- */
function rink(): MapDef {
  const W = 56, H = 34, R = 7;
  const g = arena(W, H, R);
  pair(g, 8, 16, 'R');
  pair(g, 5, 12, 'r');
  pair(g, 5, 21, 'r');
  pair(g, 9, 11, 'r');
  /* boosts in the bank's foot, to ride round */
  pair(g, 17, 5, 'o');
  pair(g, 38, 5, 'o');
  /* powerups on the hill's flanks */
  pair(g, 27, 9, '%');
  const flags: [number, number][] = [[8.5, 16.5], [W - 8.5, H - 16.5]];
  const L = levelsFrom(W, H, (x, y) => {
    const din = inset(x, y, 1, 1, W - 1, H - 1, R);
    /* the bank: a quarter pipe 3.25 tiles up over 5 tiles to its lip, a tile out from the wall (a ball reaches the lip
       and flies off it instead of meeting the wall on the ground) */
    let h = 0.75 + 3.25 * quarterPipe(1 - (din - 1) / 5);
    /* the hill: 1.75 tiles, 8 out */
    h += 1.75 * cos01(Math.hypot(x - W / 2, y - H / 2) / 8);
    /* each flag in a shallow bowl, 0.6 deep, 3.2 out */
    for (const [fx, fy] of flags) h -= 0.6 * cos01(Math.hypot(x - fx, y - fy) / 3.2);
    return h;
  });
  return {
    id: 'rink',
    name: 'Rink',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'The edge curves up all round. Roll off the hill into the bank and ride the corners; fast enough, you fly.',
    tiles: g.map((r) => r.join('')),
    terrain: rowsOf(L),
  };
}

/* ---------- Skate park ---------- */
function skatePark(): MapDef {
  const W = 64, H = 36;
  const g = arena(W, H, 4);
  pair(g, 5, 17, 'R');
  pair(g, 4, 12, 'r');
  pair(g, 4, 23, 'r');
  pair(g, 8, 14, 'r');
  /* boosts: drop into the halfpipe fast, and run the rollers */
  pair(g, 20, 10, 'o');
  pair(g, 6, 29, 'o');
  pair(g, 6, 22, 'o');
  /* powerups in the halfpipe's bottom, and one past each spine */
  pair(g, 28, 17, '%');
  pair(g, 24, 3, '%');
  /* a spine along the top: two quarter pipes back to back, 1.25 up, along y 6 from x 26 to 38 (and its twin) */
  const spine = (x: number, y: number) => {
    const sy = Math.abs(y - 6);
    return sy < 2.5 ? 1.25 * quarterPipe(1 - sy / 2.5) * smooth(25, 28, x) * smooth(39, 36, x) : 0;
  };
  const L = levelsFrom(W, H, (x, y) => {
    const spines = spine(x, y) + spine(W - x, H - y);
    /* the rest is the same turned half way round: work in the red half's frame */
    if (x > W / 2 || (x === W / 2 && y > H / 2)) {
      x = W - x;
      y = H - y;
    }
    const base = 2;
    let h = base;
    /* a low bank round the edge: 1.5 up over 3 tiles to a lip a tile out from the wall */
    const din = inset(x, y, 1, 1, W - 1, H - 1, 4);
    h += 1.5 * quarterPipe(1 - (din - 1) / 3);
    /* the halfpipe along the middle, base to base: 1.5 deep, a flat bottom 4 wide, quarter pipes 3 long, and long
       ramps at both ends (15 tiles, under 10°: a ball's own push climbs them from rest) */
    const ay = Math.abs(y - H / 2);
    if (ay < 5 && x > 11) {
      const e = smooth(11, 26, x);
      h -= 1.5 * e * (1 - quarterPipe((ay - 2) / 3));
    }
    /* a bowl: 1.1 down (a ball at top speed climbs out anywhere), a flat bottom 4 wide, 5.5 out, with a gentle ramp
       out toward the base (8 tiles) */
    const bx = x - 15, by = y - 9.5, db = Math.hypot(bx, by);
    const wall = db < 5.5 ? 1 - quarterPipe((db - 2) / 3.5) : 0;
    const ramp = Math.max(0, Math.min(1, 1 - (db - 2) / 8));
    const toward = bx < 0 ? Math.max(0, 1 - Math.abs(by) / Math.max(0.01, -bx * 0.55)) : 0;
    h -= 1.1 * (wall + (Math.max(wall, ramp) - wall) * smooth(0, 1, toward * 1.6));
    h += spines;
    /* rollers: bumps 0.7 high every 4 tiles along the bottom lane */
    if (y > 26 && x > 7 && x < 25) h += 0.7 * (0.5 - 0.5 * Math.cos((2 * Math.PI * (x - 7)) / 4)) * smooth(26, 28.5, y) * smooth(33, 31, y) * smooth(7, 9, x) * smooth(25, 23, x);
    /* a kicker: up 0.9 over 3 tiles, curving up like a little quarter pipe (a hop at top speed, a flight off the boost), then a short drop, along y 21-24 toward
       the halfpipe's mouth */
    if (y > 20 && y < 25 && x > 9 && x < 14.5) {
      const u = x - 10;
      const rise = u < 0 ? 0 : u < 3 ? quarterPipe((u / 3) * 0.8) / quarterPipe(0.8) : Math.max(0, 1 - (u - 3) / 1.2);
      h += 0.9 * rise * smooth(20, 21.5, y) * smooth(25, 23.5, y);
    }
    return h;
  });
  return {
    id: 'skate-park',
    name: 'Skate park',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'A halfpipe from base to base, a bowl and a spine each side, rollers and a kicker. Carry your speed.',
    tiles: g.map((r) => r.join('')),
    terrain: rowsOf(L),
  };
}

/* ---------- Shape park ---------- */
/* where each stamp sits (the Try new stuff row puts you by the first) */
const SHAPE_PARK_STAMPS: StampOpts[] = [
  { kind: 'st-hill', x: 9, y: 8, size: 9, width: 4, height: 6, turn: 0 },
  { kind: 'st-ridge', x: 23, y: 8, size: 13, width: 4, height: 5, turn: 0 },
  { kind: 'st-crater', x: 37, y: 8.5, size: 11, width: 4, height: 6, turn: 0 },
  { kind: 'st-mesa', x: 49, y: 8, size: 8, width: 4, height: 5, turn: 0 },
  { kind: 'st-wedge', x: 8, y: 23, size: 6, width: 5, height: 6, turn: 0 },
  { kind: 'st-channel', x: 34, y: 23, size: 14, width: 12, height: 8, turn: 0 },
  { kind: 'st-quarter', x: 55, y: 23, size: 6, width: 12, height: 12, turn: 0 },
];
function shapePark(): MapDef {
  const W = 58, H = 32;
  const g = arena(W, H, 0);
  g[15][4] = 'r';
  g[16][4] = 'b';
  /* real ramps between the wedge and the half-pipe: one tile, two tiles with spikes behind, and a diagonal */
  for (let y = 20; y <= 21; y++) g[y][16] = '>';
  for (let y = 24; y <= 25; y++) {
    g[y][16] = '>';
    g[y][17] = '>';
    g[y][19] = '*';
  }
  /* a boost before the double ramp: top speed alone lands on its spikes, boosted you fly them */
  g[24][13] = 'o';
  g[22][22] = 'X';
  const L = levelsOf(undefined, W, H);
  for (const o of SHAPE_PARK_STAMPS) stamp(L, o);
  return {
    id: 'shape-park',
    name: 'Shape park',
    author: 'TagBalls',
    mode: 'hang',
    description: 'Every Height stamp in one room: a hill, a ridge, a crater, a mesa, a wedge, a half-pipe and a quarter pipe, plus real ramps.',
    tiles: g.map((r) => r.join('')),
    terrain: rowsOf(L),
  };
}

export const TERRAIN_MAPS: MapDef[] = lazyList(() => [rink(), skatePark(), shapePark()]);
