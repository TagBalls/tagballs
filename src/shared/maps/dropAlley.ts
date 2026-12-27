/* Drop Alley: a hard step gravity course (Reach the goal, everyone on their own). One idea: rolling off a ledge keeps
   both jumps. Each roof ends under a low spiked overhang that runs past its lip, so a jump on the roof pops you: roll
   off, drop clear of the overhang, then spend both jumps on the long gap. Taught (a short overhang, a gap one jump
   clears), then tested (longer overhangs, gaps only both jumps clear, spiked signs over the gaps that a high jump hits,
   far roofs a row lower and two rows higher). A checkpoint before each gap. The scripted line: scripts/grav-hard/hard.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 200, H = 40;
/* every place the line reads (scripts/grav-hard/hard.ts) */
const DA = {
  /* the first roofs' top row */
  F: 22,
  /* each roof: [x0, lip x1, top row]; each overhang: [x0, x1] over the roof, its spikes one row over the roof's open
     row (roll under it, any jump pops) */
  roofs: [[1, 24, 22], [33, 46, 22], [66, 75, 22], [96, 106, 23], [125, 136, 21], [156, 167, 21], [186, W - 2, 19]] as [number, number, number][],
  hangs: [[17, 26], [40, 49], [69, 78], [100, 110], [130, 139], [161, 171]] as [number, number][],
  /* spiked signs over the gaps, [x0, x1, y0, y1] (spikes on the underside row y1): a high jump hits them; the low ones
     (gaps 4 and 6) hang on from the overhang a row lower, so the drop must go on past them */
  signs: [[54, 60, 15, 16], [84, 89, 15, 16], [111, 115, 19, 20], [144, 150, 14, 15], [172, 176, 17, 18]] as [number, number, number, number][],
  /* each gap's spikes this many rows under its take-off roof: a drop held too long pops you */
  depth: [3, 2, 2, 2, 2, 2],
  cps: [37, 67, 98, 127, 158],
  goalX: 192,
};

function dropAlley(): MapDef {
  const c = new Course(W, H);
  /* the sky over the roofs; spikes in each gap (below) */
  c.carve(1, W - 2, 6, DA.F + 6);
  c.spikes(1, W - 2, DA.F + 6);
  for (const [x0, x1, y] of DA.roofs) c.rock(x0, x1, y, DA.F + 6);
  DA.depth.forEach((d, i) => {
    const x0 = DA.roofs[i][1] + 1, x1 = DA.roofs[i + 1][0] - 1, y = DA.roofs[i][2] + d;
    c.rock(x0, x1, y + 1, H - 2);
    c.spikes(x0, x1, y);
  });
  /* each overhang: a block from the top down to two rows over the roof, spikes on its underside (one open row over the
     roof: roll under it) */
  DA.hangs.forEach(([x0, x1], i) => {
    const y = DA.roofs[i][2];
    c.rock(x0, x1, 1, y - 3);
    c.spikes(x0, x1, y - 2);
  });
  for (const [sx0, sx1, sy0, sy1] of DA.signs) {
    c.rock(sx0, sx1, sy0, sy1 - 1);
    c.spikes(sx0, sx1, sy1);
  }
  c.spawns(2, DA.F - 1);
  for (const [i, x] of DA.cps.entries()) c.put('c', [x, DA.roofs[i + 1][2] - 1]);
  c.goal(DA.goalX, DA.roofs[6][2] - 3, 4, 5);
  c.ell(DA.goalX, DA.roofs[6][2] - 3, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go: down and over each gap */
  for (const [, x1] of DA.hangs) c.chevron(x1 + 2.5, DA.F + 1.5, 1, 0, '#ffd36a');
  c.chevron(10, DA.F - 4, 1, 0, '#ffd36a');
  sky(c, [['#2b3a67', 0.4], ['#3d4a78', 0.35], ['#5e6390', 0.3], ['#a97f7a', 0.26]]);
  return withDecor(c.done({ id: 'drop-alley', name: 'Drop Alley', description: 'Roll off the ledge. Save both jumps.', trim: 'neon' }), 'city');
}

/* (made on first use: lazy.ts) */
export const DROP_ALLEY = once(dropAlley);
