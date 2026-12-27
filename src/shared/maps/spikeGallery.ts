/* Spike Gallery: a super step gravity course (Reach the goal, everyone on their own). One idea: tight combinations.
   Short hops under a spiked ceiling (let go early) over spikes on the floor, chained into a roll-off hop across a long
   pit under the same ceiling (roll off, then both jumps low), then a kick shaft whose walls carry spikes on alternate
   sides. A checkpoint before each part. The scripted line that proves it: scripts/grav-hard/super.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 120, H = 40;
/* every place the line and the tuner read (scripts/grav-hard/super.ts) */
const SG = {
  /* the floor's top row, the gallery's spiked ceiling row (open rows ceil + 1 to F - 1) */
  F: 30, ceil: 26,
  /* A: spikes on the gallery floor, each [x, width] */
  bumps: [[19, 3], [26, 3], [34, 3]] as [number, number][],
  /* then the ceiling comes down a row (from x lowX): single spikes, hops of a tap */
  lowX: 38, low: [41, 47, 53],
  /* B: the gallery floor ends at gapA, the far floor starts at gapB (spikes below) */
  gapA: 57, gapB: 74,
  /* C: the shaft (open x sx to sx + 4) from the far floor up to row top; spiked stretches of wall: [side, y0, y1] */
  sx: 84, top: 6, rest: 17,
  wallSpikes: [['r', 24, 25], ['r', 20, 21], ['r', 11, 13], ['r', 7, 8], ['l', 22, 23], ['l', 18, 19], ['l', 9, 10]] as ['l' | 'r', number, number][],
};

function spikeGallery(): MapDef {
  const c = new Course(W, H);
  const { F, ceil } = SG;
  /* ---- the start and A, the gallery ---- */
  c.carve(1, 14, F - 8, F - 1);
  c.spawns(2, F - 1);
  c.carve(15, SG.gapA, ceil, F - 1);
  c.spikes(15, SG.gapB + 2, ceil);
  for (const [x, w] of SG.bumps) c.spikes(x, x + w - 1, F - 1);
  c.rock(SG.lowX, SG.gapA, ceil, ceil);
  c.spikes(SG.lowX, SG.gapA, ceil + 1);
  for (const x of SG.low) c.put('*', [x, F - 1]);
  c.put('c', [56, F - 1]);
  /* ---- B the long pit ---- */
  c.carve(SG.gapA + 1, SG.gapB - 1, ceil, H - 3);
  c.spikes(SG.gapA + 1, SG.gapB - 1, H - 3);
  /* (spikes on the far wall's face: come in low and you pop) */
  c.spikes(SG.gapB - 1, SG.gapB - 1, F + 1);
  for (let y = F + 1; y <= F + 5; y++) c.put('*', [SG.gapB - 1, y]);
  c.carve(SG.gapB, SG.sx + 4, ceil, F - 1);
  c.put('c', [SG.gapB + 3, F - 1]);
  /* ---- C the shaft: its left wall comes down to two rows over the floor, a rest ledge (one-way up) on the way ---- */
  c.carve(SG.sx, SG.sx + 4, SG.top, F - 1);
  c.rock(SG.sx - 1, SG.sx - 1, SG.top, F - 3);
  c.fill(SG.sx, SG.sx + 4, SG.rest, SG.rest, 'N');
  c.carve(SG.sx + 5, SG.sx + 8, SG.rest - 2, SG.rest - 1);
  c.put('c', [SG.sx + 6, SG.rest - 1]);
  c.rock(SG.sx + 5, SG.sx + 8, SG.rest, SG.rest);
  for (const [side, y0, y1] of SG.wallSpikes) for (let y = y0; y <= y1; y++) c.put('*', [side === 'l' ? SG.sx - 1 : SG.sx + 5, y]);
  c.fill(SG.sx, SG.sx + 4, SG.top, SG.top, 'N');
  c.carve(SG.sx - 12, SG.sx + 4, SG.top - 4, SG.top - 1);
  c.goal(SG.sx - 9, SG.top - 2, 4, 4);
  c.ell(SG.sx - 9, SG.top - 2, 7, 6, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go */
  c.chevron(10, F - 4, 1, 0, '#ffd36a');
  c.chevron(SG.gapB + 6, F - 3, 1, 0, '#ffd36a');
  c.chevron(SG.sx + 2, F - 8, 0, -1, '#ffd36a');
  c.chevron(SG.sx + 2, SG.rest - 6, 0, -1, '#ffd36a');
  sky(c, [['#2a2622', 0.4], ['#332d27', 0.36], ['#3c332b', 0.33], ['#463a30', 0.3]]);
  return withDecor(c.done({ id: 'spike-gallery', name: 'Spike Gallery', description: 'Short hops under spikes, a roll-off hop, a spiked shaft.', trim: 'stripe' }), 'works');
}

/* (made on first use: lazy.ts) */
export const SPIKE_GALLERY = once(spikeGallery);
