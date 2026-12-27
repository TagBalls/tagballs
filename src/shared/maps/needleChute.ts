/* Needle Chute: a super step gravity course (Reach the goal, everyone on their own). One idea: a precision descent.
   Narrow pads between spikes, each one lower than the last: jump from the very edge, steer while you fall, and kick off
   a wall to stop or turn on the way down. Taught (one pad), tested (pads and a turn), then all of it in the last drop.
   The scripted line that proves it: scripts/grav-hard/super.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 84, H = 58;
/* every place the line and the tuner read (scripts/grav-hard/super.ts) */
const NC = {
  /* A: pads to the right over the first pit, [left x, right x, top row, spike tips 'l' / 'r'] */
  pads: [
    [23, 26, 10, 'r'],
    [34, 37, 12, 'lr'],
    [51, 56, 15, 'lr'],
  ] as [number, number, number, string][],
  pit: 23, ledge: 66,
  /* B: the shaft beside the ledge (open x 77 to 81), lined with spikes from row `lined`: its left side but for the way
     out (rows door to door + 2), its right wall but for a bare band (bandH rows from band), spikes at the bottom. Fall,
     catch the band (press into it: you slide), kick across */
  lined: 20, door: 29, band: 30, bandH: 3, shaftEnd: 40,
  /* C: pads to the left over the second pit */
  pads2: [
    [55, 60, 38, 'l'],
    [43, 47, 40, 'lr'],
    [25, 30, 43, 'lr'],
  ] as [number, number, number, string][],
  pit2: 54, end: 48, endX: 14,
};

function needleChute(): MapDef {
  const c = new Course(W, H);
  const pad = ([x0, x1, y, tips]: [number, number, number, string], bottom: number) => {
    c.rock(x0, x1, y, bottom);
    if (tips.includes('l')) c.put('*', [x0, y - 1]);
    if (tips.includes('r')) c.put('*', [x1, y - 1]);
  };
  /* ---- A the start shelf and three pads to the right ---- */
  c.carve(1, 81, 1, NC.pit);
  c.spikes(14, NC.ledge - 1, NC.pit);
  c.rock(1, 13, 8, NC.pit);
  c.spawns(1, 7);
  c.put('*', [13, 7]);
  for (const p of NC.pads) pad(p, NC.pit);
  /* the ledge (checkpoint 1) */
  c.rock(NC.ledge, 76, 18, NC.door - 1);
  c.put('c', [70, 17]);
  /* ---- B down the shaft, kick left out of it ---- */
  c.carve(77, 81, 1, NC.shaftEnd);
  for (let y = NC.lined; y <= NC.shaftEnd; y++) {
    if (y < NC.door || y > NC.door + 2) c.put('*', [77, y]);
    if (y < NC.band || y >= NC.band + NC.bandH) c.put('*', [82, y]);
  }
  c.spikes(78, 81, NC.shaftEnd);
  /* ---- C out under the ledge and pads to the left ---- */
  c.carve(1, 76, NC.door, NC.pit2);
  c.rock(64, 76, NC.door + 3, NC.pit2);
  c.put('c', [72, NC.door + 2]);
  c.spikes(NC.endX + 1, 63, NC.pit2);
  for (const p of NC.pads2) pad(p, NC.pit2);
  c.rock(1, NC.endX, NC.end, NC.pit2);
  c.put('c', [58, NC.pads2[0][2] - 1]);
  c.goal(4, NC.end - 1.5, 3, 3);
  c.ell(4, NC.end - 1.5, 7, 6, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go: off the shelf, down the shaft, out through the gap, on to the left */
  c.chevron(10, 4, 1, 0, '#7fe08a');
  c.chevron(79, 14, 0, 1, '#ffd36a');
  c.chevron(78.5, NC.door + 1, -1, 0, '#ffd36a');
  c.chevron(68, NC.door + 1, -1, 0, '#7fe08a');
  c.chevron(40, NC.pads2[1][2] - 4, -1, 0, '#7fe08a');
  sky(c, [['#1a1f2e', 0.42], ['#202538', 0.4], ['#262a40', 0.38], ['#2c2d48', 0.36]]);
  return withDecor(c.done({ id: 'needle-chute', name: 'Needle Chute', description: 'Jump from the edge onto narrow pads on the way down.', trim: 'glow' }), 'cave');
}

/* (made on first use: lazy.ts) */
export const NEEDLE_CHUTE = once(needleChute);
