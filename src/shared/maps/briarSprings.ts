/* Briar Springs: a hard gravity course (Reach the goal, everyone on their own). One idea: steer from spring to spring.
   Springs on pillars over a bed of thorns. Taught (wide spring tops, a straight run of them), tested (one-tile spring
   tops with thorn pillars between: leave late and you clear them at the top of the arc, early and you meet them), then
   a walk under a thorn ceiling with springs set in the floor (hop them low, or tap Up as you touch one to kill its
   bounce), and a last pad up to the goal shelf. Classic rolling gravity at 11; no powerups. The scripted line that
   proves it: scripts/grav-hard/hard.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 190, H = 46;
/* every place the line reads (scripts/grav-hard/hard.ts) */
const BSP = {
  /* the floors' top row (the thorn bed is the row over it) */
  F: 40,
  /* the start pad and the taught pillars: [x0, x1, spring row] */
  pad: [19, 21] as [number, number],
  wide: [[32, 34, 36], [44, 46, 34], [56, 58, 36]] as [number, number, number][],
  rest1: [66, 82] as [number, number], pad2: [80, 82] as [number, number],
  /* the tested pillars (one tile), the thorn pillars between them (x, the thorn's row) */
  thin: [[91, 36], [103, 34], [115, 36]] as [number, number][],
  thorns: [[97, 29], [109, 28]] as [number, number][],
  rest2: [124, 182] as [number, number],
  /* the thorn ceiling over the walk (row, from x0 to x1) and the springs set in its floor */
  ceil: 35, ceilX: [134, 172] as [number, number], walk: [140, 147, 153, 160, 166],
  pad3: [175, 177] as [number, number], shelf: 31, end: W,
};

function briarSprings(): MapDef {
  const c = new Course(W, H);
  const { F } = BSP;
  c.carve(1, W - 2, 1, H - 2);
  const block = (x0: number, x1: number, top: number) => c.rock(x0, x1, top, H - 2);
  /* ---- the start, the bed ---- */
  block(1, BSP.pad[1], F);
  c.spawns(3, F - 1);
  c.springs(BSP.pad[0], BSP.pad[1], F - 1, { k: 0.7 });
  block(BSP.pad[1] + 1, BSP.rest2[0] - 1, F + 1);
  c.spikes(BSP.pad[1] + 1, BSP.rest2[0] - 1, F);
  /* ---- A: wide spring tops ---- */
  for (const [x0, x1, y] of BSP.wide) { block(x0, x1, y + 1); c.springs(x0, x1, y, { k: 0.7 }); }
  block(BSP.rest1[0], BSP.rest1[1], F);
  c.put('c', [BSP.rest1[0] + 5, F - 1]);
  c.springs(BSP.pad2[0], BSP.pad2[1], F - 1, { k: 0.7 });
  /* ---- B: one-tile spring tops, thorn pillars between ---- */
  for (const [x, y] of BSP.thin) { block(x, x, y + 1); c.springs(x, x, y, { k: 0.7 }); }
  for (const [x, y] of BSP.thorns) { block(x, x, y + 1); c.put('*', [x, y]); }
  /* ---- C: the walk under the thorn ceiling, springs in its floor ---- */
  block(BSP.rest2[0], BSP.rest2[1], F);
  c.put('c', [BSP.rest2[0] + 4, F - 1]);
  c.rock(BSP.ceilX[0], BSP.ceilX[1], 1, BSP.ceil - 1);
  c.spikes(BSP.ceilX[0], BSP.ceilX[1], BSP.ceil);
  for (const x of BSP.walk) c.springs(x, x, F - 1);
  c.put('c', [BSP.ceilX[1] + 2, F - 1]);
  /* ---- D: the pad up to the goal shelf ---- */
  c.springs(BSP.pad3[0], BSP.pad3[1], F - 1, { k: 0.8 });
  block(BSP.rest2[1] + 1, W - 2, BSP.shelf);
  c.goal(W - 4, BSP.shelf - 2.5, 3, 5);

  c.chevron(12, F - 4, 1, 0, '#7fe08a');
  c.chevron(20, F - 5, 0, -1, '#7fe08a');
  c.chevron(BSP.pad2[0] + 1, F - 5, 1, -1, '#ffd36a');
  c.chevron(BSP.ceilX[0] - 4, F - 2, 1, 0, '#ffd36a');
  c.chevron(BSP.pad3[0] + 1, F - 5, 1, -1, '#7fe08a');
  c.ell(W - 4, BSP.shelf - 2.5, 6, 7, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#5fb3e6', 0.35], ['#8cc9ea', 0.32], ['#bfe3ef', 0.3], ['#e9efb5', 0.28]]);
  return withDecor(c.done({ id: 'briar-springs', name: 'Briar Springs', description: 'Steer from spring to spring over the thorns.', trim: 'moss' }), 'garden');
}

/* (made on first use: lazy.ts) */
export const BRIAR_SPRINGS = once(briarSprings);
