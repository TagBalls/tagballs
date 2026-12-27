/* Duck Hollow: a hard step gravity course (Reach the goal, everyone on their own). One idea: cut the jump short. A
   spiked ceiling three rows over the floor pops a held jump (a rise over 2.18), so each hop over the floor spikes and
   pits under it is Up let go early, held only as long as the spikes or the pit need. Taught (a single spike, then
   wider beds that need longer holds), then read (a pit, a roof a row lower over the take-off, a gap in the ceiling where
   only a held jump climbs the step), then tested (a pit too long for one hop: a short hop and a short air hop). A
   checkpoint before each part. The scripted line that proves it: scripts/grav-hard/hard.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 156, H = 34;
/* every place the line reads (scripts/grav-hard/hard.ts) */
const DH = {
  /* the floor's top row (A and B), the upper floor's (C, past the step); the spiked ceiling is 4 rows over each */
  F: 24, F2: 22,
  /* A: floor spikes under the ceiling, each [x, width] */
  beds: [[22, 1], [30, 2], [39, 3], [49, 4]] as [number, number][],
  cpA: 58,
  /* B: a pit; the roof a row lower (x lowA to lowB) then a pit right after it; the ceiling's gap (x gapA to gapB) over
     a pit and the step up at x step */
  pit1: [63, 4] as [number, number],
  lowA: 70, lowB: 76, pit2: [77, 4] as [number, number],
  gapA: 87, gapB: 96, pit3: [88, 5] as [number, number], step: 93,
  cpC: 101, cpD: 110, cpE: 123,
  /* C: a bed, the long pit (a hop and an air hop), the roof a row lower into a bed, a gap in the ceiling over a pit */
  bedC: [106, 3] as [number, number],
  longPit: [113, 8] as [number, number],
  low2A: 126, low2B: 131, bedC2: [132, 3] as [number, number],
  gap2A: 138, gap2B: 143, pit4: [139, 6] as [number, number],
  goalX: 151,
};

function duckHollow(): MapDef {
  const c = new Course(W, H);
  const { F, F2 } = DH;
  /* a pit in the floor whose top row is f: [x, width], spikes four rows down */
  const pit = (f: number, [x, w]: [number, number]) => {
    c.carve(x, x + w - 1, f, f + 3);
    c.spikes(x, x + w - 1, f + 3);
  };
  /* ---- the start, then A: the corridor, a spiked ceiling 4 rows over the floor ---- */
  c.carve(1, 15, F - 9, F - 1);
  c.spawns(2, F - 1);
  c.carve(16, DH.step - 1, F - 3, F - 1);
  c.spikes(16, DH.step - 1, F - 4);
  for (const [x, w] of DH.beds) c.spikes(x, x + w - 1, F - 1);
  c.put('c', [DH.cpA, F - 1]);
  /* ---- B ---- */
  pit(F, DH.pit1);
  /* the roof a row lower */
  c.rock(DH.lowA, DH.lowB, F - 4, F - 4);
  c.spikes(DH.lowA, DH.lowB, F - 3);
  pit(F, DH.pit2);
  /* the ceiling's gap: open up to 6 rows over the floor, a pit, then the step up two rows */
  c.carve(DH.gapA, DH.gapB, F - 8, F - 3);
  pit(F, DH.pit3);
  c.rock(DH.step, DH.gapB, F - 2, F - 1);
  /* ---- C: the upper corridor, the ceiling 4 rows over the upper floor ---- */
  c.carve(DH.gapB + 1, W - 2, F2 - 3, F2 - 1);
  c.rock(DH.gapB + 1, W - 2, F2, F2 + 1);
  c.spikes(DH.gapB + 1, DH.gap2A - 1, F2 - 4);
  c.spikes(DH.gap2B + 1, W - 7, F2 - 4);
  c.put('c', [DH.cpC, F2 - 1]);
  c.spikes(DH.bedC[0], DH.bedC[0] + DH.bedC[1] - 1, F2 - 1);
  pit(F2, DH.longPit);
  c.put('c', [DH.cpD, F2 - 1], [DH.cpE, F2 - 1]);
  c.rock(DH.low2A, DH.low2B, F2 - 4, F2 - 4);
  c.spikes(DH.low2A, DH.low2B, F2 - 3);
  c.spikes(DH.bedC2[0], DH.bedC2[0] + DH.bedC2[1] - 1, F2 - 1);
  c.carve(DH.gap2A, DH.gap2B, F2 - 8, F2 - 4);
  pit(F2, DH.pit4);
  /* the goal room */
  c.carve(W - 6, W - 2, F2 - 8, F2 - 1);
  c.goal(DH.goalX, F2 - 3, 4, 5);
  c.ell(DH.goalX, F2 - 3, 7, 7, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go */
  c.chevron(10, F - 5, 1, 0, '#ffd36a');
  c.chevron(DH.gapA + 1.5, F - 6, 1, 0, '#ffd36a');
  c.chevron(DH.gap2A + 1.5, F2 - 6, 1, 0, '#ffd36a');
  sky(c, [['#1e2230', 0.4], ['#242838', 0.38], ['#2b2c3e', 0.36], ['#322f44', 0.34]]);
  return withDecor(c.done({ id: 'duck-hollow', name: 'Duck Hollow', description: 'Spiked roofs. Let go of jump early.', trim: 'glow' }), 'cave');
}

/* (made on first use: lazy.ts) */
export const DUCK_HOLLOW = once(duckHollow);
