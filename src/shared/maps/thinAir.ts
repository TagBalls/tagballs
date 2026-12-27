/* Thin Air: a super step gravity course (Reach the goal, everyone on their own). One idea: no floor. Spikes run under
   the whole course; the only things to stand on are small blocks. Edge jumps between tipped pads, a spring at the
   foot of two floating pillars and wall kicks up between them, then a double jump and an angled spring that throws
   you to the goal. A checkpoint on each of the few blocks wide enough. The scripted line: scripts/grav-hard/super.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 130, H = 50;
/* every place the line and the tuner read (scripts/grav-hard/super.ts) */
const TA = {
  /* the spike row under everything */
  floor: 47,
  /* A: pads, [left x, right x, top row, spike tips 'l' / 'r'] */
  pads: [
    [19, 23, 30, 'lr'],
    [35, 38, 29, 'lr'],
    [47, 51, 33, 'lr'],
  ] as [number, number, number, string][],
  startEnd: 13,
  /* B: the first checkpoint block, then the pillars (open x px to px + 4), a spring at their foot */
  c1: [59, 65, 40] as [number, number, number],
  px: 70, q1: [14, 36] as [number, number], q2: [24, 42] as [number, number], spring: 43,
  /* spiked stretches of the pillars' faces: [side, y0, y1] */
  faceSpikes: [['l', 29, 30], ['r', 27, 28], ['l', 25, 26]] as ['l' | 'r', number, number][],
  /* C: the block over the right pillar, a pad, the last block and its angled spring, the goal block */
  c2: [77, 82, 24] as [number, number, number],
  p4: [97, 100, 24, 'lr'] as [number, number, number, string],
  c3: [105, 111, 28] as [number, number, number],
  end: [119, 30] as [number, number],
};

function thinAir(): MapDef {
  const c = new Course(W, H);
  const pad = ([x0, x1, y, tips]: [number, number, number, string], h = 2) => {
    c.rock(x0, x1, y, y + h - 1);
    if (tips.includes('l')) c.put('*', [x0, y - 1]);
    if (tips.includes('r')) c.put('*', [x1, y - 1]);
  };
  c.carve(1, W - 2, 1, TA.floor - 1);
  c.spikes(1, W - 2, TA.floor);
  /* ---- A the start and three tipped pads ---- */
  c.rock(1, TA.startEnd, 30, TA.floor - 1);
  c.spawns(1, 29);
  c.put('*', [TA.startEnd, 29]);
  for (const p of TA.pads) pad(p);
  /* ---- B checkpoint 1, a spring between two floating pillars, kicks up them ---- */
  const [b0, b1, by] = TA.c1;
  pad([b0, b1, by, ''], 2);
  c.put('*', [b0 + 1, by - 1], [b1 - 1, by - 1]);
  c.put('c', [b0 + 3, by - 1]);
  c.rock(TA.px - 2, TA.px - 1, TA.q1[0], TA.q1[1]);
  c.rock(TA.px + 5, TA.px + 6, TA.q2[0], TA.q2[1]);
  c.rock(TA.px + 1, TA.px + 3, TA.spring + 1, TA.spring + 2);
  c.springs(TA.px + 1, TA.px + 1, TA.spring);
  for (const [side, y0, y1] of TA.faceSpikes) for (let y = y0; y <= y1; y++) c.put('*', [side === 'l' ? TA.px - 1 : TA.px + 5, y]);
  /* ---- C checkpoint 2 over the right pillar, a pad, checkpoint 3 and its angled spring to the goal ---- */
  const [d0, d1, dy] = TA.c2;
  pad([d0, d1, dy, ''], 2);
  c.put('c', [d0 + 2, dy - 1]);
  pad(TA.p4);
  const [e0, e1, ey] = TA.c3;
  pad([e0, e1, ey, ''], 2);
  c.put('*', [e0 + 1, ey - 1]);
  c.put('c', [e1 - 1, ey - 1]);
  c.springs(e1, e1, ey - 1, { dir: 7 });
  c.rock(TA.end[0], W - 2, TA.end[1], TA.floor - 1);
  c.goal(W - 5, TA.end[1] - 1.5, 6, 3);
  c.ell(W - 5, TA.end[1] - 1.5, 7, 6, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go */
  c.chevron(9, 25, 1, 0, '#7fe08a');
  c.chevron(TA.px + 2, 34, 0, -1, '#ffd36a');
  c.chevron(TA.px + 2, 22, 1, 0, '#ffd36a');
  c.chevron(TA.c3[0] + 2, TA.c3[2] - 5, 1, 0, '#7fe08a');
  sky(c, [['#16233a', 0.42], ['#1c2c46', 0.4], ['#223552', 0.38], ['#2a3e5c', 0.36]]);
  return withDecor(c.done({ id: 'thin-air', name: 'Thin Air', description: 'No floor: small blocks, a spring, kicks up two pillars.', trim: 'neon' }), 'city');
}

/* (made on first use: lazy.ts) */
export const THIN_AIR = once(thinAir);
