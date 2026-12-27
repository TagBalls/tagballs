/* Pogo Park: a built-in gravity course (Reach the goal, everyone on their own). One idea: springs, and steering
   in the air on the way up and down. Taught (one pad at the foot of a wall no jump clears: miss the top and you
   only land on the pad and go again), tested (a tower of ledges, each launch steered up past the lip of the one above),
   twisted (pads on pillars that step up over spikes: aim for the next one), and the finale puts them together: a pad
   that throws you sideways across the park, then a strong pad that sends you up past the goal shelf's lip. Classic
   rolling gravity at 11; no powerups. The scripted runs that prove it clears: scripts/levels/pogoPark.ts. */
import type { MapDef } from '../map';
import { Course, sky } from './gravityKit';
import { once } from './lazy';

const W = 200, H = 92;

function pogoPark(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, 83);
  /* the pit under everything past the yard: spikes on rock */
  c.spikes(47, W - 2, 76);
  c.rock(47, W - 2, 77, 83);

  /* ---- A First bounce: a wide yard, one pad, a wall twelve high ---- */
  c.spawns(3, 83);
  c.springs(19, 21, 83);
  c.rock(28, 46, 72, 83);

  /* ---- B The tower: each pad beside the next ledge's lip; go up past it, then over and down. Right, left, right ---- */
  c.put('c', [33, 71]);
  c.springs(40, 42, 71);
  c.rock(46, 64, 60, 61);
  c.springs(62, 64, 59);
  c.rock(40, 58, 48, 49);
  c.springs(40, 42, 47);
  c.rock(47, 78, 36, 37);

  /* ---- C Steps: pillars eight higher than the last, too high to jump; aim the flight onto the next top (the pad is at
     each top's far end, so holding on rolls you onto it) ---- */
  c.put('c', [66, 35]);
  c.springs(74, 76, 35);
  c.rock(85, 97, 28, 75);
  c.springs(95, 97, 27);
  c.rock(107, 119, 20, 75);
  c.springs(117, 119, 19);

  /* ---- D The throw: from the top, a pad that throws you across the park ---- */
  c.rock(128, 142, 12, 75);
  c.put('c', [131, 11]);
  c.springs(138, 139, 11, { dir: 7 });

  /* ---- E Up and over: land on the far side, back to the strong pad, up past the goal shelf's lip and onto it ---- */
  c.rock(168, W - 2, 30, 75);
  c.springs(176, 178, 29, { k: 1.2 });
  c.rock(185, W - 2, 14, 17);
  c.goal(194, 11.5, 4, 5);

  /* landmarks: an up arrow over each pad that starts a new idea, a glow round the goal */
  c.chevron(20.5, 79, 0, -1, '#7fe08a');
  c.chevron(41.5, 67, 0, -1, '#7fe08a');
  c.chevron(137, 7, 1, -1, '#7fe08a');
  c.chevron(178, 25, 0, -1, '#ffd36a');
  c.ell(194, 11.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#5fb3e6', 0.35], ['#8cc9ea', 0.32], ['#bfe3ef', 0.3], ['#f3e5b5', 0.28]]);
  return c.done({ id: 'pogo-park', name: 'Pogo Park', description: 'Springs everywhere. Steer while you fly.', trim: 'moss' });
}

/* (made on first use: lazy.ts) */
export const POGO_PARK = once(pogoPark);
