/* Brick Flue: a built-in gravity course (Reach the goal, everyone on their own). One idea: wall kicks (in the air,
   press toward a wall, then up: you kick off it, and the gravity feel 2 keeps a faster rise). Four flues up a tall
   chimney with a ledge and a checkpoint at the top of each: taught (five wide), tested (again, from the other side),
   twisted (out to the right this time), and the last one tallest. Classic rolling gravity at 11; no
   powerups. The scripted runs that prove it clears: scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 50, H = 88;
/* the floors' top rows: the hearth, then the ledge at the top of each flue (18, 16, 18 and 24 high) */
const F0 = 84, F1 = F0 - 18, F2 = F1 - 16, F3 = F2 - 18, F4 = F3 - 24;

function brickFlue(): MapDef {
  const c = new Course(W, H);
  /* each flue's walls come down to two rows over the floor below it: you roll in under one, jump, then kick; its top
     is a one-way floor (you go up through it and land on it) */
  const cap = (x0: number, x1: number, y: number) => c.fill(x0, x1, y, y, 'N');
  /* ---- A The hearth and the first flue (5 wide) ---- */
  c.carve(8, 26, F0 - 8, F0 - 1);
  c.spawns(9, F0 - 1);
  c.carve(22, 26, F1, F0 - 9);
  c.rock(21, 21, F1, F0 - 3);
  c.carve(22, 40, F1 - 6, F1 - 1);
  cap(22, 26, F1);
  c.put('c', [30, F1 - 1]);
  /* ---- B The second (5 wide) ---- */
  c.carve(36, 40, F2, F1 - 7);
  c.rock(35, 35, F1 - 6, F1 - 3);
  c.carve(22, 40, F2 - 6, F2 - 1);
  cap(36, 40, F2);
  c.put('c', [26, F2 - 1]);
  /* ---- C Back the other way, out to the right ---- */
  c.carve(22, 26, F3, F2 - 7);
  c.rock(27, 27, F2 - 6, F2 - 3);
  c.carve(22, 45, F3 - 6, F3 - 1);
  cap(22, 26, F3);
  c.put('c', [30, F3 - 1]);
  /* ---- D The tall one (5 wide) ---- */
  c.carve(41, 45, F4, F3 - 7);
  c.rock(40, 40, F3 - 6, F3 - 3);
  c.carve(20, 45, F4 - 6, F4 - 1);
  cap(41, 45, F4);
  c.goal(26, F4 - 2.5, 4, 5);

  c.chevron(24, F0 - 12, 0, -1, '#ffd36a');
  c.chevron(38, F1 - 10, 0, -1, '#ffd36a');
  c.chevron(24, F2 - 10, 0, -1, '#ffd36a');
  c.chevron(43, F3 - 10, 0, -1, '#ffd36a');
  c.ell(26, F4 - 2.5, 8, 7, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#3b2a24', 0.4], ['#4a332a', 0.36], ['#5a3d30', 0.33], ['#6b4636', 0.3]]);
  return withDecor(c.done({ id: 'brick-flue', name: 'Brick Flue', description: 'Kick from wall to wall, up the chimney.', trim: 'stripe' }), 'works');
}

/* (made on first use: lazy.ts) */
export const BRICK_FLUE = once(brickFlue);
