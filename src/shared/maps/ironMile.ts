/* Iron Mile: a super step gravity course (Reach the goal, everyone on their own), the long one. One idea: every hard
   move in one run. Short hops under a spiked ceiling, a roll-off hop over a long pit, a kick shaft with spikes on
   alternate walls, then out over the top onto tipped pads with an air jump, a spring between floating pillars and
   kicks up them, a pad, and an angled spring that throws you to the goal. A checkpoint on a floor before each part.
   The scripted line that proves it: scripts/grav-hard/super.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const H = 52;
/* G: boost islands after the angled spring: rock, mud (it eats the landing's speed, so the pad's push is the same), a
   boost pad, `run` tiles to the lip (a spike on its last tile: jump right off the pad); top `up` rows lower, a spike ceiling 4 rows over the lip across the gap */
const HOPS: { gap: number; mud: number; run: number; up?: number; ceil?: boolean; end?: boolean }[] = [
  { gap: 0, mud: 24, run: 3 },
  { gap: 15, mud: 6, run: 3, ceil: true },
  { gap: 15, mud: 6, run: 3, ceil: true },
  { gap: 21, mud: 7, run: 3, up: 3 },
  { gap: 15, mud: 0, run: 12, up: 3, ceil: true, end: true },
];
const ISLES = (() => {
  let x = 206;
  return HOPS.map((h) => { const a = x + h.gap + 1; x = a + h.mud + h.run + 1; return { ...h, a, b: x, pad: a + h.mud + 1, top: 18 + (h.up ?? 0) }; });
})();
const W = ISLES[ISLES.length - 1].b + 2;
/* every place the line and the tuner read (scripts/grav-hard/super.ts) */
const IM = {
  /* A: the gallery floor's top row and its spiked ceiling row (open rows ceil + 1 to F - 1) */
  F: 42, ceil: 38,
  /* spikes on the gallery floor, each [x, width]; then the ceiling a row lower (from x lowX) over single spikes */
  bumps: [[19, 3], [26, 3], [34, 3]] as [number, number][],
  lowX: 38, low: [41, 47, 53],
  /* B: the gallery floor ends at gapA, the far floor starts at gapB (spikes below) */
  gapA: 57, gapB: 74,
  /* C: the shaft (open x sx to sx + 4) up to row top, a rest ledge; spiked stretches of wall: [side, y0, y1] */
  sx: 84, top: 18, rest: 29,
  wallSpikes: [['r', 36, 37], ['r', 32, 33], ['r', 23, 25], ['r', 19, 20], ['l', 34, 35], ['l', 30, 31], ['l', 21, 22]] as ['l' | 'r', number, number][],
  /* D: no floor from x 102 (spikes on row floor): the top block, pads [left x, right x, top row, spike tips] */
  floor: 35, topEnd: 101,
  pads: [
    [107, 111, 18, 'lr'],
    [123, 126, 17, 'lr'],
    [135, 139, 21, 'lr'],
  ] as [number, number, number, string][],
  /* E: a checkpoint block, the pillars (open x px to px + 4), a spring at their foot, spiked faces [side, y0, y1] */
  c1: [147, 153, 28] as [number, number, number],
  px: 158, q1: [2, 24] as [number, number], q2: [12, 30] as [number, number], spring: 31,
  faceSpikes: [['l', 17, 18], ['r', 15, 16], ['l', 13, 14]] as ['l' | 'r', number, number][],
  /* F: the block over the right pillar, a pad, the last block and its angled spring, the goal block */
  c2: [165, 170, 12] as [number, number, number],
  p4: [185, 188, 12, 'lr'] as [number, number, number, string],
  c3: [193, 199, 16] as [number, number, number],
  /* G: the islands (their near and far ends, pad, top row) */
  isles: ISLES,
};

function ironMile(): MapDef {
  const c = new Course(W, H);
  const { F, ceil, sx, top } = IM;
  const pad = ([x0, x1, y, tips]: [number, number, number, string], h = 2) => {
    c.rock(x0, x1, y, y + h - 1);
    if (tips.includes('l')) c.put('*', [x0, y - 1]);
    if (tips.includes('r')) c.put('*', [x1, y - 1]);
  };
  /* ---- the start and A, the gallery ---- */
  c.carve(1, 14, F - 8, F - 1);
  c.spawns(2, F - 1);
  c.carve(15, IM.gapA, ceil, F - 1);
  c.spikes(15, IM.gapB + 2, ceil);
  for (const [x, w] of IM.bumps) c.spikes(x, x + w - 1, F - 1);
  c.rock(IM.lowX, IM.gapA, ceil, ceil);
  c.spikes(IM.lowX, IM.gapA, ceil + 1);
  for (const x of IM.low) c.put('*', [x, F - 1]);
  c.put('c', [56, F - 1]);
  /* ---- B the long pit ---- */
  c.carve(IM.gapA + 1, IM.gapB - 1, ceil, H - 3);
  c.spikes(IM.gapA + 1, IM.gapB - 1, H - 3);
  c.spikes(IM.gapB - 1, IM.gapB - 1, F + 1);
  for (let y = F + 1; y <= F + 5; y++) c.put('*', [IM.gapB - 1, y]);
  c.carve(IM.gapB, sx + 4, ceil, F - 1);
  c.put('c', [IM.gapB + 3, F - 1]);
  /* ---- C the shaft up (its left wall comes down to two rows over the floor), a one-way top ---- */
  c.carve(sx, sx + 4, top, F - 1);
  c.rock(sx - 1, sx - 1, top, F - 3);
  c.fill(sx, sx + 4, IM.rest, IM.rest, 'N');
  c.fill(sx, sx + 4, top, top, 'N');
  c.carve(sx, sx + 4, top - 4, top - 1);
  /* ---- D no floor: the top block, three tipped pads ---- */
  c.carve(sx + 5, W - 2, 1, IM.floor - 1);
  c.spikes(IM.topEnd + 1, W - 2, IM.floor);
  c.rock(sx + 5, IM.topEnd, top, IM.floor + 6);
  c.put('*', [IM.topEnd, top - 1]);
  c.put('c', [sx + 8, top - 1]);
  for (const p of IM.pads) pad(p);
  /* the shaft's rest ledge (in the top block's foot) and the spikes on its walls */
  c.carve(sx + 5, sx + 8, IM.rest - 2, IM.rest - 1);
  c.put('c', [sx + 6, IM.rest - 1]);
  c.rock(sx + 5, sx + 8, IM.rest, IM.rest);
  for (const [side, y0, y1] of IM.wallSpikes) for (let y = y0; y <= y1; y++) c.put('*', [side === 'l' ? sx - 1 : sx + 5, y]);
  /* ---- E checkpoint block, a spring between two floating pillars, kicks up them ---- */
  const [b0, b1, by] = IM.c1;
  pad([b0, b1, by, ''], 2);
  c.put('*', [b0 + 1, by - 1], [b1 - 1, by - 1]);
  c.put('c', [b0 + 3, by - 1]);
  c.rock(IM.px - 2, IM.px - 1, IM.q1[0], IM.q1[1]);
  c.rock(IM.px + 5, IM.px + 6, IM.q2[0], IM.q2[1]);
  c.rock(IM.px + 1, IM.px + 3, IM.spring + 1, IM.spring + 2);
  c.springs(IM.px + 1, IM.px + 1, IM.spring);
  for (const [side, y0, y1] of IM.faceSpikes) for (let y = y0; y <= y1; y++) c.put('*', [side === 'l' ? IM.px - 1 : IM.px + 5, y]);
  /* ---- F checkpoint over the right pillar, a pad, the last checkpoint and its angled spring to the goal ---- */
  const [d0, d1, dy] = IM.c2;
  pad([d0, d1, dy, ''], 2);
  c.put('c', [d0 + 2, dy - 1]);
  pad(IM.p4);
  const [e0, e1, ey] = IM.c3;
  pad([e0, e1, ey, ''], 2);
  c.put('*', [e0 + 1, ey - 1]);
  c.put('c', [e1 - 1, ey - 1]);
  c.springs(e1, e1, ey - 1, { dir: 7 });
  /* ---- G boost islands: land on the mud (a checkpoint at its end), pad, jump from the lip ---- */
  ISLES.forEach((h, i) => {
    c.rock(h.a, h.b, h.top, IM.floor - 1);
    c.fill(h.a + 1, h.a + h.mud, h.top - 1, h.top - 1, 'u');
    if (!h.end) c.put('o', [h.pad, h.top - 1]);
    if (!h.end) c.put('*', [h.b, h.top - 1]);
    if (h.ceil) {
      const lip = ISLES[i - 1].top;
      c.spikes(h.a - h.gap - 2, h.a + 1, lip - 4);
      c.chevron(h.a - h.gap / 2 - 1, lip - 2, 1, 0, '#ff8a6a');
    }
  });
  c.put('c', [ISLES[0].a + ISLES[0].mud, ISLES[0].top - 1]);
  const last = ISLES[ISLES.length - 1];
  c.goal(last.b - 4, last.top - 2.5, 4, 5);
  c.ell(last.b - 4, last.top - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go */
  c.chevron(10, F - 4, 1, 0, '#ffd36a');
  c.chevron(IM.gapB + 6, F - 3, 1, 0, '#ffd36a');
  c.chevron(sx + 2, F - 8, 0, -1, '#ffd36a');
  c.chevron(sx + 2, IM.rest - 6, 0, -1, '#ffd36a');
  c.chevron(sx + 12, top - 4, 1, 0, '#7fe08a');
  c.chevron(IM.px + 2, IM.spring - 9, 0, -1, '#ffd36a');
  c.chevron(IM.px + 2, IM.c2[2] - 2, 1, 0, '#ffd36a');
  c.chevron(IM.c3[0] + 2, IM.c3[2] - 5, 1, 0, '#7fe08a');
  sky(c, [['#1d1a2a', 0.42], ['#252136', 0.4], ['#2e2842', 0.37], ['#38304e', 0.34]]);
  return withDecor(c.done({ id: 'iron-mile', name: 'Iron Mile', description: 'Hops, a roll-off, a spiked shaft, pads, a spring, kicks.', trim: 'glow' }), 'hall');
}

/* (made on first use: lazy.ts) */
export const IRON_MILE = once(ironMile);
