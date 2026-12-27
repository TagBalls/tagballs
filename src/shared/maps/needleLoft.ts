/* Needle Loft: an expert gravity course (Reach the goal, everyone on their own). One idea: the second jump at the top.
   A staircase of floors five tiles apart; over the end of each floor hangs a strip of spikes with a slot between it and
   the floor above. A held jump stays under the spikes; the air jump pressed at the top of it, under the slot, lifts you
   through and onto the next floor. Press it early or late and you meet the spikes, the wall or the spike pit under the
   slot. Taught (two wide slots), tested (one wide), then with a low strip before the slot (no jumping early), a spike
   pit before it (jump from the lip) and a short floor (less run-up). Classic rolling gravity at 11; no powerups. The
   scripted line that proves it clears: scripts/grav-hard/expert.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 175, H = 44;
/* each floor's top row (level 0 at the bottom); the next is five higher */
const Y0 = 38, STEP = 5;
const NL_Y = (k: number) => Y0 - STEP * k;
/* the slots: x of the slot's first open column (the floor's last stretch), its width, and the twist on that floor */
const NL_SLOTS: { a: number; g: number; low?: boolean; pit?: boolean }[] = [
  { a: 36, g: 2 },
  { a: 60, g: 2 },
  { a: 84, g: 1 },
  { a: 107, g: 1, low: true },
  { a: 130, g: 1, pit: true },
  { a: 148, g: 1 },
];

function needleLoft(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  /* the staircase first (each floor's rock), then what hangs on it */
  NL_SLOTS.forEach((s, k) => c.rock(k ? NL_SLOTS[k - 1].a + NL_SLOTS[k - 1].g : 1, W - 2, NL_Y(k), H - 2));
  c.rock(NL_SLOTS[NL_SLOTS.length - 1].a + NL_SLOTS[NL_SLOTS.length - 1].g, W - 2, NL_Y(NL_SLOTS.length), H - 2);
  NL_SLOTS.forEach((s, k) => {
    const y = NL_Y(k), up = NL_Y(k + 1);
    /* the strip of spikes hanging over the floor's end; the slot between it and the next floor */
    c.spikes(s.a - 9, s.a - 1, up);
    /* under the slot: spikes in the floor, so a missed press costs a life, not a crawl back */
    c.spikes(s.a - 1, s.a + s.g - 1, y);
    /* from the fourth slot the wall under the next floor is spiked too: no kicking off it, no scraping up it */
    if (k >= 3) c.fill(s.a + s.g, s.a + s.g, up + 1, y - 1, '*');
    if (s.low) c.spikes(s.a - 15, s.a - 10, up + 1);
    if (s.pit) c.spikes(s.a - 4, s.a - 2, y);
    c.chevron(s.a + s.g / 2, up - 2.5, 0, -1, '#ffd36a');
  });
  c.spawns(3, Y0 - 1);
  /* checkpoints on floors 2, 3 and 5, a few tiles in from the wall below them */
  c.put('c', [NL_SLOTS[1].a + 5, NL_Y(2) - 1]);
  c.put('c', [NL_SLOTS[2].a + 4, NL_Y(3) - 1]);
  c.put('c', [NL_SLOTS[4].a + 4, NL_Y(5) - 1]);
  const top = NL_Y(NL_SLOTS.length);
  c.goal(W - 8, top - 2.5, 4, 5);

  c.chevron(20, Y0 - 3, 1, 0, '#7fe08a');
  c.ell(W - 8, top - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#2a2440', 0.4], ['#352c52', 0.36], ['#433563', 0.32], ['#57406e', 0.3]]);
  return withDecor(c.done({ id: 'needle-loft', name: 'Needle Loft', description: 'Jump, then jump again at the top.', trim: 'glow' }), 'hall');
}

/* (made on first use: lazy.ts) */
export const NEEDLE_LOFT = once(needleLoft);
