import type { MapDef } from '../map';
import { Course, sky, withDecor, withProps } from './gravityKit';
import { once } from './lazy';

const W = 50, H = 67;
type Cell = [number, number];
/* every place the line reads (scripts/grav-hard/shaped.ts): each cannon's tile; the cups' floor rows */
const CR = {
  pit: 64,
  c1: [8, 57] as Cell, c2: [24, 54] as Cell, c3: [9, 47] as Cell, c4: [30, 43] as Cell, c5: [18, 30] as Cell, c6: [40, 18] as Cell,
  /* the laser under the first gap, the saw by the fourth, the portal pair */
  laser: [12, 59] as Cell, saw: [28, 35] as Cell, p1: [5, 25] as Cell, p2: [46, 12] as Cell,
  /* the laser: seconds on and off, and where in its cycle it starts */
  lz: { on: 1.2, off: 1.4, phase: 0.6, warn: 0.4 },
};

/* a cup round a cannon: a funnel seven tiles wide over a two-row floor whose top is row f, the cannon at its bottom
   (cx, f - 1) and a checkpoint beside it on the side the shot lands (cp: 'l', 'r' or both): a ball landing anywhere in
   it rolls in, or stops one tap away; low: that side's lip is one row (for shots coming in flat from that side) */
function cup(c: Course, cx: number, f: number, cp: 'l' | 'r' | 'lr', low?: 'l' | 'r') {
  c.rock(cx - 3, cx + 3, f, f + 1);
  if (low !== 'l') { c.rock(cx - 3, cx - 3, f - 1, f - 1); c.put('1', [cx - 3, f - 2]); }
  if (low !== 'r') { c.rock(cx + 3, cx + 3, f - 1, f - 1); c.put('3', [cx + 3, f - 2]); }
  c.put('1', [cx - 2, f - 1]);
  c.put('3', [cx + 2, f - 1]);
  c.put('V', [cx, f - 1]);
  if (cp.includes('l')) c.put('c', [cx - 1, f - 1]);
  if (cp.includes('r')) c.put('c', [cx + 1, f - 1]);
}

function cannonRidge(): MapDef {
  const c = new Course(W, H);
  const { pit } = CR;
  c.carve(1, W - 2, 1, pit);
  c.spikes(1, W - 2, pit);
  /* 1: the start tower; its cannon already points up-right. A laser fires up from the moat across the first gap, to
     the underside of the second cup */
  c.rock(2, 9, 58, 59);
  for (let x = 2; x <= 7; x++) c.put('r', [x, 57]);
  c.put('V', CR.c1);
  c.pieceOpts[`${CR.c1[0]},${CR.c1[1]}`] = { dir: 7 };
  c.put('¦', CR.laser);
  /* 2: the first cup */
  cup(c, CR.c2[0], CR.c2[1] + 1, 'r');
  /* 3: the second cup, a pocket between the bouncy wall and a spiked post: lob over the post, or come off the wall */
  c.bouncy(4, 5, 36, 52);
  cup(c, CR.c3[0], CR.c3[1] + 1, 'lr');
  c.rock(16, 16, 45, 47);
  for (let y = 45; y <= 47; y++) { c.spikes(15, 15, y); c.spikes(17, 17, y); }
  c.spikes(16, 16, 44);
  /* the low arc right to the third cup, or straight up through the gap in the spiked shelf to the fourth (skips the
     saw) */
  for (const [a, z] of [[6, 8], [14, 15]]) { c.rock(a, z, 33, 33); c.spikes(a, z, 32); c.spikes(a, z, 34); }
  /* 4: the third cup; the saw circles the way back up-left */
  cup(c, CR.c4[0], CR.c4[1] + 1, 'r');
  /* (a bouncy tower wall behind it: a long shot drops back in) */
  c.bouncy(35, 36, 33, 46);
  c.put('¤', CR.saw);
  /* 5: the fourth cup; fire left into the portal, come out on the right still going left */
  cup(c, CR.c5[0], CR.c5[1] + 1, 'l', 'r');
  /* the portal: three tiles tall on the left wall's side, coming out three tall high on the right */
  for (let i = 0; i < 3; i++) c.put('p', [CR.p1[0], CR.p1[1] + i], [CR.p2[0], CR.p2[1] + i]);
  /* the spiked wall down the right of the top: no straight shot from the fourth cup to the fifth */
  c.rock(30, 31, 14, 25);
  for (let y = 14; y <= 25; y++) { c.spikes(29, 29, y); c.spikes(32, 32, y); }
  c.spikes(30, 31, 13); c.spikes(30, 31, 26);
  /* 6: the fifth cup, then the big launch over the wall to the goal tower */
  cup(c, CR.c6[0], CR.c6[1] + 1, 'l');
  c.rock(7, 16, 12, 13);
  c.goal(11.5, 10, 9, 3);
  c.ell(11.5, 10, 7, 6, { f: '#fff1a8', o: 0.4, fx: { glow: 14, an: 'pulse', sp: 1 } });
  /* where to go: an arrow off each cannon the way its shot goes */
  c.chevron(CR.c1[0] + 3, CR.c1[1] - 3, 1, -1, '#ffd36a');
  c.chevron(CR.c2[0] - 6, CR.c2[1] - 2, -1, 0, '#ffd36a');
  c.chevron(CR.c3[0] + 5, CR.c3[1] - 2, 1, 0, '#ffd36a');
  c.chevron(CR.c4[0] - 4, CR.c4[1] - 3, -1, -1, '#ffd36a');
  c.chevron(CR.c5[0] - 5, CR.c5[1] - 2, -1, 0, '#ffd36a');
  c.chevron(CR.c6[0] - 4, CR.c6[1] - 4, -1, -1, '#ffd36a');
  /* looks only: a dusk sky, a low moon, two far ridges, and under every cup its tower down to the moat (stone, a lit
     window or two, a dark band where the next course of stone starts), so the cups read as a ruined fort's tower tops */
  sky(c, [['#0b0a18', 1], ['#100e22', 1], ['#17132c', 1], ['#211736', 1], ['#341c3c', 1], ['#552a3e', 1]]);
  c.ell(41, 6, 6, 6, { f: '#ffe7b8', o: 0.95, fx: { glow: 30 } });
  c.ell(42.2, 5.4, 1.2, 1, { f: '#e9cf9a', o: 0.8 });
  c.poly([[1, 44], [7, 36], [13, 41], [21, 30], [29, 38], [36, 27], [43, 35], [49, 29], [49, 64], [1, 64]], { f: '#1a1428', o: 1 });
  c.poly([[1, 54], [9, 47], [17, 52], [26, 43], [34, 50], [42, 44], [49, 49], [49, 64], [1, 64]], { f: '#141020', o: 1 });
  const tower = (x0: number, x1: number, top: number, lit: [number, number][]) => {
    c.rect(x0, top, x1 - x0, CR.pit - top, { f: '#5b6280', o: 1 });
    c.rect(x0, top, 0.4, CR.pit - top, { f: '#727a9a', o: 1 });
    c.rect(x1 - 0.4, top, 0.4, CR.pit - top, { f: '#40455e', o: 1 });
    for (let y = top + 3; y < CR.pit; y += 4) c.rect(x0, y, x1 - x0, 0.18, { f: '#3a3f56', o: 0.9 });
    for (const [wx, wy] of lit) {
      c.rect(wx - 0.4, wy - 0.7, 0.8, 1.4, { f: '#ffc864', o: 0.95, fx: { glow: 10 } });
      c.rect(wx - 0.4, wy - 0.15, 0.8, 0.12, { f: '#5a3a24', o: 1 });
    }
  };
  tower(3, 9, 60, [[4.5, 61.5], [7.5, 61.5]]);
  for (const [cx, cy] of [CR.c2, CR.c3, CR.c4, CR.c5, CR.c6]) tower(cx - 2, cx + 3, cy + 3, [[cx + 0.5, cy + 5.5], [cx - 0.5, cy + 10.5], [cx + 1.5, cy + 15.5]]);
  tower(9, 15, 14, [[10.5, 17.5], [13.5, 17.5], [12, 23.5]]);
  /* the spiked wall is a broken curtain wall; the moat glows */
  c.rect(1, CR.pit - 0.6, W - 2, 1.2, { f: '#ff7a3c', o: 0.55, fx: { glow: 16, an: 'pulse', sp: 0.6 } });
  const def = c.done({ id: 'cannon-ridge', name: 'Cannon Ridge', description: 'Six cannons. Aim, charge, let go.', trim: 'moss' });
  return withProps(withDecor({
    ...def,
    bouncy: 1.1,
    portals: [0, 1, 2].map((i) => [[CR.p1[0], CR.p1[1] + i], [CR.p2[0], CR.p2[1] + i]] as [Cell, Cell]),
    traps: {
      [`${CR.laser[0]},${CR.laser[1]}`]: { mode: 'timed', dir: 6, ...CR.lz },
      [`${CR.saw[0]},${CR.saw[1]}`]: { r: 1.5, spin: 240 },
    },
  }, 'hall'), [
    /* banners hung under the cup lips, a torch by each cannon's tower, flags on the goal tower */
    ['tallbanner', CR.c2[0] - 2, CR.c2[1] + 3], ['tallbanner', CR.c2[0] + 3, CR.c2[1] + 3, 100, true],
    ['tallbanner', CR.c3[0] + 2, CR.c3[1] + 3, 100, true],
    ['tallbanner', CR.c4[0] - 2, CR.c4[1] + 3], ['tallbanner', CR.c4[0] + 3, CR.c4[1] + 3, 100, true],
    ['tallbanner', CR.c5[0] + 2, CR.c5[1] + 3, 100, true],
    ['tallbanner', CR.c6[0] - 2, CR.c6[1] + 3], ['tallbanner', CR.c6[0] + 3, CR.c6[1] + 3, 100, true],
    ['banner', 8, 14], ['banner', 15, 14, 100, true],
    ['cloud', 20, 4, 120], ['cloud', 36, 10, 90], ['cloud', 6, 30, 80],
  ]);
}

/* (made on first use: lazy.ts) */
export const CANNON_RIDGE = once(cannonRidge);
