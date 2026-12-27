/* Barb Shaft: a hard gravity course (Reach the goal, everyone on their own). One idea: chained wall kicks off the bare
   stretches. Three shafts five wide, one over the other, with a rest ledge and a checkpoint between them. The walls
   carry stretches of spikes, so each kick has to leave from the bare band between them: kick early and you meet the
   spikes over the next touch, late and you slide onto the ones under this one. Taught (one wall spiked), tested (both
   walls, alternating), then a shaft that steps three to the right halfway up (kick high off the left wall to clear the
   ledge). Classic rolling gravity at 11; no powerups. The scripted line that proves it: scripts/grav-hard/hard.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 40, H = 80;
/* every place the line reads (scripts/grav-hard/hard.ts) */
const BS = {
  /* the bottom floor's top row; the shafts' first open column (lower parts), the step's (upper part of shaft C) */
  F0: 76, sx: 16, ux: 18,
  /* the rest ledges (one-way floors across the shaft), the row the third shaft steps right at, the top */
  r1: 62, r2: 46, step: 36, top: 22,
  /* spiked stretches of wall: [side, y0, y1] (l: the lower parts' left wall, r: their right wall, L, R: the upper part's) */
  spikes: [
    /* A: the right wall only, between its touches */
    ['r', 70, 71], ['r', 66, 67],
    /* B: both walls, each spiked where the other is touched */
    ['l', 60, 60], ['l', 56, 57], ['l', 52, 53], ['l', 48, 49], ['r', 58, 58], ['r', 54, 55], ['r', 50, 51], ['r', 46, 47],
    /* C: the same, then the upper part */
    ['r', 40, 41], ['r', 37, 37], ['l', 38, 39],
    ['R', 32, 34], ['R', 28, 29], ['R', 24, 25], ['L', 34, 34], ['L', 30, 31], ['L', 26, 27],
  ] as ['l' | 'r' | 'L' | 'R', number, number][],
};

function barbShaft(): MapDef {
  const c = new Course(W, H);
  const { F0, sx, ux, r1, r2, step, top } = BS;
  /* ---- the start: a room, then under the first shaft's left wall ---- */
  c.carve(2, sx - 1, F0 - 6, F0 - 1);
  c.spawns(3, F0 - 1);
  c.carve(sx, sx + 4, step, F0 - 1);
  c.rock(sx - 1, sx - 1, step, F0 - 3);
  /* ---- A, B: rest ledges (one-way up) and a side room with a checkpoint at each ---- */
  c.fill(sx, sx + 4, r1, r1, 'N');
  c.carve(sx + 5, sx + 9, r1 - 3, r1 - 1);
  c.put('c', [sx + 7, r1 - 1]);
  c.fill(sx, sx + 4, r2, r2, 'N');
  c.carve(sx - 5, sx - 1, r2 - 3, r2 - 1);
  c.put('c', [sx - 3, r2 - 1]);
  /* ---- C: three to the right from row `step` up ---- */
  c.carve(ux, ux + 4, top, step - 1);
  /* (the lower part's left side reaches a row higher: room for the kick across under the overhang) */
  c.carve(sx, ux - 1, step - 1, step - 1);
  /* (a checkpoint on the step's ledge, before the upper part) */
  c.put('c', [sx + 5, step - 1]);
  c.fill(ux, ux + 4, top, top, 'N');
  c.carve(ux - 12, ux + 4, top - 5, top - 1);
  for (const [side, y0, y1] of BS.spikes) {
    const x = side === 'l' ? sx - 1 : side === 'r' ? sx + 5 : side === 'L' ? ux - 1 : ux + 5;
    for (let y = y0; y <= y1; y++) c.put('*', [x, y]);
  }
  c.goal(ux - 9, top - 2.5, 4, 5);
  c.ell(ux - 9, top - 2.5, 7, 7, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go */
  c.chevron(10, F0 - 3, 1, 0, '#ffd36a');
  c.chevron(sx + 2, F0 - 8, 0, -1, '#ffd36a');
  c.chevron(sx + 2, r1 - 6, 0, -1, '#ffd36a');
  c.chevron(sx + 2, r2 - 6, 0, -1, '#ffd36a');
  c.chevron(ux + 3, step - 4, 0, -1, '#ffd36a');
  sky(c, [['#2b2520', 0.4], ['#352c25', 0.36], ['#40342a', 0.33], ['#4b3c30', 0.3]]);
  return withDecor(c.done({ id: 'barb-shaft', name: 'Barb Shaft', description: 'Kick off the bare wall, not the spikes.', trim: 'stripe' }), 'works');
}

/* (made on first use: lazy.ts) */
export const BARB_SHAFT = once(barbShaft);
