/* Fuse Line: an expert gravity course (Reach the goal, everyone on their own). One idea: jump off a short lip at boost
   speed. Every island is a strip of mud, a boost pad (about three times top speed) and a short lip; the next gap is
   wide enough that only a jump off the lip at boost speed clears it. Jump early and you fall short; late and you land
   too far along the mud, still fast when you meet the pad, and it throws you past the next island. From the fourth gap a
   spike ceiling hangs over each gap: let go of the jump early or you meet it, late or you fall short. Taught (wide
   gaps, long mud, full jumps), then the ceilings, a drop, and ceilings again. Classic rolling gravity at 11; no powerups. The scripted line that proves it clears:
   scripts/grav-hard/expert.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const H = 40;
/* the islands' top row; the spike bed under the gaps */
const FL_F = 30;
const BED = 35;
/* the start floor's lip, then each gap and the island after it: rock, a strip of mud (it eats a landing's speed, so
   you meet the pad slow and it gives the same push every time), the pad, `run` tiles to the lip; its top (rows above
   FL_F, negative is lower), a spike ceiling over the gap, a checkpoint on its first tile */
const FL_START = 44;
const FL_HOPS: { gap: number; mud: number; run: number; up?: number; ceil?: boolean; cp?: boolean; end?: boolean }[] = [
  { gap: 19, mud: 10, run: 3 },
  { gap: 18, mud: 8, run: 3 },
  { gap: 20, mud: 6, run: 3, cp: true },
  { gap: 16, mud: 6, run: 3, ceil: true },
  { gap: 16, mud: 7, run: 3, ceil: true, cp: true },
  { gap: 16, mud: 6, run: 3, ceil: true },
  { gap: 16, mud: 6, run: 3, ceil: true },
  { gap: 24, mud: 7, run: 3, up: -3 },
  { gap: 16, mud: 6, run: 3, up: -3, ceil: true, cp: true },
  { gap: 16, mud: 0, run: 14, up: -3, ceil: true, end: true },
];
/* each island's near and far end (x), and its pad */
const FL_ISLES = (() => {
  let x = FL_START;
  return FL_HOPS.map((h) => { const a = x + h.gap + 1; x = a + h.mud + h.run + 1; return { a, b: x, pad: a + h.mud + 1 }; });
})();
const W = FL_ISLES[FL_ISLES.length - 1].b + 2;

function fuseLine(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  c.rock(1, W - 2, BED + 1, H - 2);
  c.spikes(1, W - 2, BED);
  /* the start floor and its pad */
  c.rock(1, FL_START, FL_F, BED);
  c.put('o', [FL_START - 3, FL_F - 1]);
  c.spawns(3, FL_F - 1);
  FL_HOPS.forEach((h, i) => {
    const { a, b } = FL_ISLES[i], top = FL_F - (h.up ?? 0);
    c.rock(a, b, top, BED);
    c.fill(a + 1, a + h.mud, top - 1, top - 1, 'u');
    if (!h.end) c.put('o', [FL_ISLES[i].pad, top - 1]);
    if (h.cp) c.put('c', [a, top - 1]);
    /* a ceiling of spikes over the gap, four rows over the lip: a full jump meets it */
    if (h.ceil) {
      const lip = FL_F - (i ? FL_HOPS[i - 1].up ?? 0 : 0);
      c.spikes(a - h.gap - 2, a + 1, lip - 4);
      c.chevron(a - h.gap / 2 - 1, lip - 2, 1, 0, '#ff8a6a');
    }
  });
  const last = FL_ISLES[FL_ISLES.length - 1], top = FL_F - (FL_HOPS[FL_HOPS.length - 1].up ?? 0);
  c.goal(last.b - 4, top - 2.5, 4, 5);
  c.chevron(FL_START - 8.5, FL_F - 3, 1, 0, '#7fe08a');

  c.ell(last.b - 4, top - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#2e2420', 0.4], ['#40302a', 0.36], ['#583c2c', 0.33], ['#7a4a2c', 0.3]]);
  return withDecor(c.done({ id: 'fuse-line', name: 'Fuse Line', description: 'Hit the pad, jump from the lip.', trim: 'stripe' }), 'works');
}

/* (made on first use: lazy.ts) */
export const FUSE_LINE = once(fuseLine);
