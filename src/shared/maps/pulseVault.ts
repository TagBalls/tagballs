/* Pulse Vault: an expert gravity course (Reach the goal, everyone on their own). One idea: cross on the beat. A timer
   swaps the blue and green spike blocks every 1.5 s (a block flickers half a second before its spikes come out). The
   floors over the spike pits are bridges of one color, then of both: wait on the ledge, read the flicker, and go so
   you are off each color before it pops. Spikes hang low over every bridge: you roll it, no hopping. Taught (a short blue bridge), tested (longer ones), then bridges of blue
   into green where only a start inside a few ticks gets you across. Classic rolling gravity at 11; no powerups. The
   scripted line that proves it clears: scripts/grav-hard/expert.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 171, H = 34;
/* the floor's top row; the spikes at the bottom of each pit */
const PV_F = 26;
const PIT = PV_F + 5;
/* the timer: seconds blue is out, then green */
const PV_BLUE = 1.5, PV_GREEN = 1.5;
/* the bridges: [x0, x1, color] parts, and the ledge after each (to x) with a checkpoint (x) */
const PV_BRIDGES: { parts: [number, number, '¢' | '¥'][]; to: number; cp?: number }[] = [
  { parts: [[25, 30, '¢']], to: 40 },
  { parts: [[41, 51, '¥']], to: 61, cp: 54 },
  { parts: [[62, 73, '¢']], to: 83, cp: 76 },
  { parts: [[84, 93, '¢'], [94, 100, '¥']], to: 110, cp: 103 },
  { parts: [[111, 121, '¥'], [122, 132, '¢']], to: 142, cp: 135 },
  { parts: [[143, 154, '¥']], to: W - 2 },
];

function pulseVault(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  c.rock(1, W - 2, PIT + 1, H - 2);
  c.rock(1, 24, PV_F, PIT);
  c.spawns(3, PV_F - 1);
  const traps: NonNullable<MapDef['traps']> = {};
  /* the clock, hung high over the start where every bridge's first screen shows it */
  c.put('©', [16, PV_F - 6]);
  traps[`16,${PV_F - 6}`] = { on: PV_BLUE, off: PV_GREEN, phase: 0 };
  for (const b of PV_BRIDGES) {
    const x0 = b.parts[0][0], x1 = b.parts[b.parts.length - 1][1];
    c.spikes(x0, x1, PIT);
    /* a spike ceiling two tiles over each bridge: no hopping across, you roll it */
    c.spikes(x0 - 1, x1 + 1, PV_F - 3);
    for (const [a, z, col] of b.parts) c.fill(a, z, PV_F, PV_F, col);
    c.rock(x1 + 1, b.to, PV_F, PIT);
    if (b.cp) c.put('c', [b.cp, PV_F - 1]);
    c.chevron(x0 - 2.5, PV_F - 3, 1, 0, '#7fe08a');
  }
  c.goal(W - 8, PV_F - 2.5, 4, 5);
  c.ell(W - 8, PV_F - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#18202e', 0.4], ['#1f2a3a', 0.37], ['#273346', 0.34], ['#2f3c50', 0.32]]);
  const def = c.done({ id: 'pulse-vault', name: 'Pulse Vault', description: 'Blue and green swap. Cross on the beat.', trim: 'glow' });
  return withDecor({ ...def, traps }, 'cave');
}

/* (made on first use: lazy.ts) */
export const PULSE_VAULT = once(pulseVault);
