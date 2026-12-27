/* Door Clock: a built-in gravity course (Reach the goal, everyone on their own). One idea: timed doors (3 s open, 3 s
   shut, all on one clock from the start). Taught (doors across a hall, with room to wait before each), tested (bridges
   of doors over spikes: a door is a floor while it is shut), and twisted (two bridges out of step: cross the first,
   wait on the island, cross the second as it closes). Classic rolling gravity at 11; no powerups. The scripted runs
   that prove it clears: scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 170, H = 34;
/* the hall's floor top */
const F = 26;

function doorClock(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  c.spikes(1, W - 2, H - 2);
  const block = (x0: number, x1: number, top: number) => c.rock(x0, x1, top, H - 2);
  /* a door across the hall from the ceiling `top` down to the floor */
  const door = (x: number, top: number, kind: 't' | 'T') => c.fill(x, x, top, F - 1, kind);
  /* a bridge of doors in row F from x0 to x1 */
  const bridge = (x0: number, x1: number, kind: 't' | 'T') => c.fill(x0, x1, F, F, kind);

  /* the hall: a ceiling four rows over the floor the whole way (no jumping over a door) */
  c.rock(1, W - 2, 1, F - 5);
  /* ---- A Doors across the hall, room to wait before each ---- */
  block(1, 74, F);
  c.spawns(3, F - 1);
  door(24, F - 4, 'T');
  door(40, F - 4, 't');
  door(56, F - 4, 'T');
  c.put('c', [62, F - 1]);
  door(70, F - 4, 't');
  /* ---- B Bridges: solid while shut; the ceiling comes down over them (no jumping across) ---- */
  const low = (x0: number, x1: number) => c.rock(x0, x1, F - 4, F - 3);
  bridge(75, 83, 'T');
  low(75, 83);
  block(84, 95, F);
  c.put('c', [86, F - 1]);
  bridge(96, 104, 't');
  low(96, 104);
  block(105, 114, F);
  c.put('c', [107, F - 1]);
  /* ---- C Two bridges out of step, an island between ---- */
  bridge(115, 123, 'T');
  low(115, 123);
  block(124, 131, F);
  bridge(132, 140, 't');
  low(132, 140);
  block(141, W - 2, F);
  c.goal(160, F - 2.5, 4, 5);

  c.chevron(10, 23.5, 1, 0, '#7fe08a');
  /* (where to wait for a bridge) */
  for (const x of [72.5, 93.5, 112.5, 129]) c.chevron(x, F - 2.5, 0, 1, '#ffd36a', 0.6);
  c.ell(160, F - 2.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#3a2f4f', 0.4], ['#4a3d60', 0.36], ['#5d4b6e', 0.32], ['#7a5d73', 0.3]]);
  return withDecor(c.done({ id: 'door-clock', name: 'Door Clock', description: 'Doors open 3 s, shut 3 s. Go on the beat.', trim: 'gold' }), 'hall');
}

/* (made on first use: lazy.ts) */
export const DOOR_CLOCK = once(doorClock);
