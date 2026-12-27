/* Overhang Row: a built-in gravity course (Reach the goal, everyone on their own). One idea: rolling off a ledge
   keeps both jumps, even after a fall (the gravity feel 2). Each gap has a low roof over its near side that a jump
   would hit: roll off, drop under the roof, then jump. Taught (a short roof, a single jump), tested (long roofs: the
   fall is too deep for one jump, use both), and twisted (shorter shelves, roofs in a row). The roofs' tops are a high
   road for a double jump from the shelf. Classic rolling gravity at 11; no powerups. The scripted runs that prove it
   clears: scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 190, H = 40;
/* the shelves' top row */
const F = 26;

function overhangRow(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  /* spikes under every gap, deep enough to drop under a roof and jump, high enough to be in view */
  c.rock(1, W - 2, F + 9, H - 2);
  c.spikes(1, W - 2, F + 8);
  const shelf = (x0: number, x1: number) => c.rock(x0, x1, F, H - 2);
  /* a roof two thick, two rows over the shelf, from x0 to x1 */
  const roof = (x0: number, x1: number) => c.rock(x0, x1, F - 4, F - 3);

  shelf(1, 30);
  c.spawns(3, F - 1);
  /* ---- A A short roof: roll off, one jump ---- */
  roof(26, 33);
  shelf(39, 58);
  c.put('c', [41, F - 1]);
  /* ---- B Long roofs: too deep for one jump ---- */
  roof(53, 63);
  shelf(70, 84);
  roof(79, 89);
  shelf(96, 112);
  c.put('c', [103, F - 1]);
  /* ---- C Short shelves, roofs in a row ---- */
  roof(107, 117);
  shelf(124, 135);
  c.put('c', [131, F - 1]);
  roof(130, 140);
  shelf(147, 158);
  roof(153, 163);
  shelf(170, W - 2);
  c.goal(182, F - 2.5, 4, 5);

  c.chevron(32, 30, 1, 1, '#7fe08a');
  c.chevron(66, 27, 1, -1, '#ffd36a');
  c.ell(182, F - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#4e8fc4', 0.35], ['#76aed4', 0.32], ['#a9cfe0', 0.3], ['#e2d9a8', 0.28]]);
  return withDecor(c.done({ id: 'overhang-row', name: 'Overhang Row', description: 'Roll off, drop under, jump twice.', trim: 'moss' }), 'garden');
}

/* (made on first use: lazy.ts) */
export const OVERHANG_ROW = once(overhangRow);
