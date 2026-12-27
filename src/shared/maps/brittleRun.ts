/* Brittle Run: an expert gravity course (Reach the goal, everyone on their own). One idea: never slow down. Ice keeps
   your speed but gives little back once it is gone (it grips at about a third of a floor's push); crumbling floors
   crack under you and drop away a moment later, so you cannot stop to line up a jump. After a taught single gap, five
   gaps too wide for one jump each have a spike tip on the lip: jump at full speed just before the tip, then the air
   jump at the top. A tick late meets the tip, a few early lands short (each take-off is a 4 to 6 tick window). A
   checkpoint before each part stands on rock with room to get back up to speed. Classic rolling gravity at 11; no
   powerups. The scripted line that proves it clears: scripts/grav-hard/expert.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const H = 40;
/* the floor's top row; the spike bed under the pits */
const BR_F = 30;
const BED = 35;
/* left to right along the floor row: rock, ice (a slick layer on rock), crumbling floor (over the pit; warn: seconds it
   holds after you touch it), gap (rise: the floor after it is this many rows higher; tip: a spike on the lip, the last
   tile before it); a checkpoint on a rock stretch's first tile */
type Seg = { k: 'rock' | 'ice' | 'crumble' | 'gap'; n: number; warn?: number; cp?: boolean; rise?: number; tip?: boolean };
/* the double-jump gaps: widths and rises (tuned so the take-off is a 4 to 6 tick window: a later one meets the tip, an
   earlier one lands short) */
const G = [13, 14, 14, 14, 14];
const RI = [1, 0, 0, 0, 0];
const BR_SEGS: Seg[] = [
  { k: 'rock', n: 30 }, { k: 'ice', n: 16 }, { k: 'crumble', n: 5, warn: 0.9 }, { k: 'ice', n: 8 }, { k: 'gap', n: 8 }, { k: 'ice', n: 6 },
  { k: 'rock', n: 8, cp: true }, { k: 'ice', n: 8 }, { k: 'gap', n: G[0], tip: true, rise: RI[0] }, { k: 'crumble', n: 5, warn: 0.6 }, { k: 'ice', n: 6 },
  { k: 'gap', n: G[1], tip: true, rise: RI[1] }, { k: 'ice', n: 5 },
  { k: 'rock', n: 8, cp: true }, { k: 'ice', n: 10 }, { k: 'crumble', n: 6, warn: 1.0 }, { k: 'ice', n: 4 }, { k: 'gap', n: G[2], tip: true, rise: RI[2] },
  { k: 'crumble', n: 4, warn: 0.6 }, { k: 'ice', n: 4 }, { k: 'gap', n: G[3], tip: true, rise: RI[3] }, { k: 'ice', n: 4 },
  { k: 'rock', n: 8, cp: true }, { k: 'ice', n: 12 }, { k: 'crumble', n: 7, warn: 1.15 }, { k: 'ice', n: 5 }, { k: 'gap', n: G[4], tip: true, rise: RI[4] },
  { k: 'rock', n: 14 },
];
/* each segment's first and last x */
const BR_AT = (() => {
  let x = 1, top = BR_F;
  return BR_SEGS.map((s) => { const a = x; x += s.n; top -= s.rise ?? 0; return { a, b: x - 1, top }; });
})();
const W = BR_AT[BR_AT.length - 1].b + 2;

function brittleRun(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  c.rock(1, W - 2, BED + 1, H - 2);
  c.spikes(1, W - 2, BED);
  const traps: NonNullable<MapDef['traps']> = {};
  BR_SEGS.forEach((s, i) => {
    const { a, b, top } = BR_AT[i];
    if (s.k === 'rock' || s.k === 'ice') c.rock(a, b, top, BED - 1);
    if (s.k === 'ice') c.fill(a, b, top - 1, top - 1, 'i');
    if (s.k === 'crumble') {
      c.fill(a, b, top, top, '÷');
      traps[`${a},${top}`] = { warn: s.warn };
    }
    if (s.cp) c.put('c', [a, top - 1]);
    if (s.k === 'gap') c.chevron(a + s.n / 2, top - 4, 1, -1, '#ffd36a');
    if (s.k === 'gap' && s.tip) c.spikes(a - 1, a - 1, BR_AT[i - 1].top - 1);
  });
  c.spawns(3, BR_F - 1);
  const end = BR_AT[BR_AT.length - 1];
  c.goal(end.b - 4, end.top - 2.5, 4, 5);
  c.chevron(24, BR_F - 3, 1, 0, '#7fe08a');
  c.ell(end.b - 4, end.top - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#1c2a44', 0.4], ['#28385a', 0.36], ['#3a4c6e', 0.32], ['#58688a', 0.3]]);
  const def = c.done({ id: 'brittle-run', name: 'Brittle Run', description: 'Ice and cracking floors. Never slow down.', trim: 'neon' });
  return withDecor({ ...def, traps }, 'city');
}

/* (made on first use: lazy.ts) */
export const BRITTLE_RUN = once(brittleRun);
