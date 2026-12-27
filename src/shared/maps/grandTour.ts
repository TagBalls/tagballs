/* Grand Tour: a built-in gravity course (Reach the goal, everyone on their own), the long one that puts the pack
   together. Each stretch is one of the other courses' ideas, a little harder, a checkpoint at each: the meadow's
   double jumps (Lantern Hill), a spring tower steered round its ledges (Pogo Park), a honey chimney (Honeycomb), a rail
   ride and the long jump off it (Deepvein), a vent field and a stacked vent (Updraft), a purple corridor walked on its
   ceiling (Topsy), a loop and a ring (Speedloop), and last a strong pad up past the goal's ledge. Classic rolling
   gravity at 11; no powerups. The scripted runs that prove it clears: scripts/levels/grandTour.ts. */
import type { MapDef } from '../map';
import { Course, sky } from './gravityKit';
import { once } from './lazy';

const W = 470, H = 96;

function grandTour(): MapDef {
  const c = new Course(W, H);

  /* ---- 1 Meadow: a step, then a face four high (both jumps) ---- */
  c.carve(1, 99, 1, 79);
  c.spawns(3, 79);
  c.rock(18, 29, 78, 79);
  c.rock(30, 46, 74, 79);

  /* ---- 2 Spring tower: up past each ledge's lip, right, left, right ---- */
  c.spikes(47, 99, 80);
  c.rock(47, 99, 81, 94);
  c.put('c', [34, 73]);
  c.springs(40, 42, 73);
  c.rock(46, 64, 62, 63);
  c.springs(62, 64, 61);
  c.rock(40, 58, 50, 51);
  c.springs(40, 42, 49);
  c.rock(47, 99, 38, 39);
  c.rock(100, 120, 38, 79);

  /* ---- 3 Honey chimney: in under its left wall, kick wall to wall, out of the top to the right ---- */
  c.put('c', [60, 37]);
  c.carve(100, 120, 1, 37);
  c.rock(100, 100, 24, 35);
  c.fill(100, 100, 24, 34, '&');
  c.rock(105, 105, 26, 37);
  c.fill(105, 105, 27, 37, '&');
  c.rock(106, 120, 26, 37);

  /* ---- 4 Rails: drop onto a falling rail, onto a flat one, and the long jump off its end (both jumps) ---- */
  c.put('c', [112, 25]);
  c.carve(121, 175, 1, 44);
  c.spikes(121, 159, 45);
  c.rock(121, 175, 46, 79);
  c.rail(121, 28, 10, 1);
  c.rail(132, 39, 10);
  c.rock(160, 175, 40, 45);

  /* the rest sits on floors two rows lower than the first build */
  const y = (v: number) => v + 2;

  /* ---- 5 Vents: hover from vent to vent over spikes; the last one stacked beside a high bank ---- */
  c.put('c', [166, y(37)]);
  c.carve(176, 209, 1, y(49));
  c.spikes(173, 209, y(50));
  c.rock(173, 209, y(51), 79);
  for (const [a, b] of [[176, 180], [185, 189], [195, 199], [205, 209]]) {
    c.rock(a, b, y(45), y(50));
    c.fans(a, b, y(44));
  }
  c.fans(205, 209, y(39));
  c.fans(205, 209, y(34));

  /* ---- 6 Purple: a corridor's ceiling over a spike pit; jump (down) over its spikes and its hanging block; then a
     purple shaft to fall up, out of the purple at its top ---- */
  c.rock(210, 300, y(31), 79);
  c.put('c', [216, y(30)]);
  c.carve(210, 279, y(24), y(30));
  c.zone(225, 270, y(24), y(30), '|');
  c.carve(231, 270, y(31), y(36));
  c.spikes(231, 270, y(37));
  c.spikes(241, 244, y(24));
  c.rock(254, 256, y(24), y(25));
  c.carve(280, 288, 6, y(30));
  c.zone(280, 288, 6, y(30), '|');
  c.carve(289, 300, 6, 12);
  c.zone(289, 292, 6, 12, '|');

  /* ---- 7 The throw: a pad that throws you off the top, across and down to the loop ---- */
  c.put('c', [294, 12]);
  c.springs(298, 299, 12, { dir: 7 });
  c.carve(301, W - 2, 1, y(30));
  c.rock(301, 330, y(31), 79);
  c.spikes(301, 330, y(30));
  const X = 60;
  c.rock(286 + X, W - 2, y(31), 79);

  /* ---- 8 Loop and ring: round the loop and jump the pit; jump into the ring over the wide one ---- */
  c.put('q', [290 + X, y(30)]);
  c.carve(296 + X, 315 + X, y(31), y(34));
  c.spikes(296 + X, 315 + X, y(35));
  c.put('c', [322 + X, y(30)]);
  c.carve(332 + X, 364 + X, y(31), y(34));
  c.spikes(332 + X, 364 + X, y(35));
  for (let k = 25; k <= 29; k++) c.springs(337 + X, 337 + X, y(k), { dir: 7 });

  /* ---- 9 Up and over: a strong pad, past the lip of the goal's ledge and onto it ---- */
  c.put('c', [368 + X, y(30)]);
  c.springs(380 + X, 382 + X, y(30), { k: 1.2 });
  c.rock(389 + X, W - 2, y(15), y(18));
  c.goal(397 + X, y(12.5), 4, 5);

  /* a glow round the goal */
  c.ell(457, 14.5, 9, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#4d7fb8', 0.4], ['#79a6cf', 0.35], ['#c9b48a', 0.3], ['#8a5a3c', 0.3]]);
  return c.done({ id: 'grand-tour', name: 'Grand Tour', description: 'Every trick in the pack, one after another.', trim: 'gold' });
}

/* (made on first use: lazy.ts) */
export const GRAND_TOUR = once(grandTour);
