/* Topsy: a built-in gravity course (Reach the goal, everyone on their own). One idea: the flip zone, where you fall
   up and the ceiling is your floor (and down is your jump). Taught (roll into the purple and fall up, cross a pit on
   the ceiling, roll out of it and drop back down), tested (a long ceiling walk over a spike pit: spikes and a hanging
   block on the ceiling to jump with down), twisted (a shaft you fall up, then the same ceiling walk with the floor
   gone under it twice), and the finale: up the shaft, along its roof, and the goal hangs from the ceiling of the last
   room. Classic rolling gravity at 11; no powerups. The scripted runs that prove it clears: scripts/levels/topsy.ts. */
import type { MapDef } from '../map';
import { Course, sky } from './gravityKit';
import { once } from './lazy';

const W = 305, H = 52;

function topsy(): MapDef {
  const c = new Course(W, H);

  /* ---- A Fall up: a corridor eight high; the purple carries you over a pit on its ceiling ---- */
  c.carve(1, 245, 33, 39);
  c.spawns(3, 39);
  c.zone(22, 44, 33, 39, '|');
  c.carve(30, 44, 40, 45);
  c.spikes(30, 44, 46);

  /* ---- B Ceiling walk: a long purple stretch over a spike pit; jump (down) over the ceiling's spikes and block ---- */
  c.put('c', [52, 39]);
  c.carve(66, 119, 40, 45);
  c.spikes(66, 119, 46);
  c.zone(60, 119, 33, 39, '|');
  c.spikes(76, 79, 33);
  c.rock(91, 93, 33, 34);
  c.spikes(103, 107, 33);

  /* ---- C Flip-flop: floor and ceiling by turns, each with spikes to jump: up on the floor, down on the ceiling ---- */
  c.put('c', [123, 39]);
  c.spikes(130, 131, 39);
  c.carve(140, 157, 40, 45);
  c.spikes(140, 157, 46);
  c.zone(136, 157, 33, 39, '|');
  c.spikes(147, 149, 33);
  c.spikes(170, 172, 39);
  c.carve(181, 196, 40, 45);
  c.spikes(181, 196, 46);
  c.zone(177, 196, 33, 39, '|');
  c.spikes(187, 190, 33);

  /* ---- D Half purple: only the top of the corridor is purple over a pit; jump up into it, jump down out of it ---- */
  c.put('c', [207, 39]);
  c.carve(214, 231, 40, 45);
  c.spikes(214, 231, 46);
  c.zone(214, 231, 33, 35, '|');

  /* ---- E The shaft: fall up it, along its roof over spikes, out of the purple onto the top floor ---- */
  c.put('c', [240, 39]);
  const X = 105;
  c.carve(141 + X, 149 + X, 8, 39);
  c.zone(141 + X, 149 + X, 8, 39, '|');
  c.carve(141 + X, W - 2, 8, 14);
  c.carve(150 + X, 172 + X, 15, 19);
  c.spikes(150 + X, 172 + X, 20);
  c.zone(150 + X, 172 + X, 8, 14, '|');
  c.spikes(157 + X, 160 + X, 8);

  /* ---- F Hang the goal: one more stretch of purple over a pit, the goal on its ceiling ---- */
  c.put('c', [178 + X, 14]);
  c.carve(189 + X, W - 2, 15, 19);
  c.spikes(189 + X, W - 2, 20);
  c.zone(189 + X, W - 2, 8, 14, '|');
  c.goal(195 + X, 9.5, 4, 3);

  /* landmarks: an up arrow at the edge of the first purple and the shaft, a glow round the goal on its ceiling */
  c.chevron(20, 36, 0, -1, '#e6a8ff');
  c.chevron(244, 36, 0, -1, '#e6a8ff');
  c.ell(195 + 105, 9.5, 8, 6, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#341f4f', 0.5], ['#4a2a63', 0.45], ['#5d3570', 0.4]]);
  return c.done({ id: 'topsy', name: 'Topsy', description: 'In the purple you fall up. Down is your jump there.', trim: 'glow' });
}

/* (made on first use: lazy.ts) */
export const TOPSY = once(topsy);
