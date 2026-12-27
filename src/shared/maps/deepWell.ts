/* Deep Well: a built-in gravity course (Reach the goal, everyone on their own). One idea: going down, safely. A shaft
   of floors twelve apart, each with a hole: taught (holes at alternate ends, nothing sharp), tested (a spike strip on
   a floor to hop on the way across), twisted (the hole above drops you beside spikes: steer while you fall onto the
   clear stretch), and the last floors crumble under you. Every floor is in view before you drop to it. Classic rolling
   gravity at 11; no powerups. The scripted runs that prove it clears: scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 60, H = 136;
/* the shaft's inside, x from A to B */
const A = 10, B = 49;

function deepWell(): MapDef {
  const c = new Course(W, H);
  c.carve(A, B, 1, H - 2);
  const floor = (y: number, hole: [number, number]) => {
    c.rock(A, B, y, y + 1);
    c.carve(hole[0], hole[1], y, y + 1);
  };

  /* ---- A Alternate ends ---- */
  floor(10, [44, 48]);
  c.spawns(12, 9);
  floor(22, [11, 15]);
  floor(34, [44, 48]);
  c.spikes(27, 29, 33);
  c.put('c', [13, 33]);
  floor(46, [11, 15]);
  c.spikes(30, 32, 45);
  /* ---- B Steer while you fall ---- */
  floor(58, [27, 30]);
  c.put('c', [13, 57]);
  floor(70, [40, 41]);
  c.spikes(A, 31, 69);
  c.spikes(42, B, 69);
  floor(82, [26, 27]);
  c.spikes(A, 25, 81);
  c.spikes(44, B, 81);
  floor(94, [44, 48]);
  c.spikes(A, 21, 93);
  c.put('c', [27, 93]);
  /* ---- C Crumbling floors: keep moving ---- */
  for (const y of [106, 118]) {
    c.fill(A, B, y, y, '÷');
  }
  c.rock(A, B, 130, H - 2);
  c.goal(30, 127.5, 6, 5);

  c.chevron(46, 5, 0, 1, '#7fe08a');
  c.chevron(13, 17, 0, 1, '#7fe08a');
  c.chevron(46, 29, 0, 1, '#7fe08a');
  c.chevron(13, 41, 0, 1, '#7fe08a');
  c.chevron(36, 64, 1, 1, '#ffd36a');
  c.ell(30, 127.5, 10, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#1d2333', 0.4], ['#232a3c', 0.38], ['#2a2f42', 0.36], ['#30304a', 0.34]]);
  return withDecor(c.done({ id: 'deep-well', name: 'Deep Well', description: 'Down the well, floor by floor.', trim: 'glow' }), 'cave');
}

/* (made on first use: lazy.ts) */
export const DEEP_WELL = once(deepWell);
