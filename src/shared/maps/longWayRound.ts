/* Long Way Round: a built-in gravity course (Reach the goal, everyone on their own), the second set's long one. Three
   ideas from it in a row, a checkpoint before each: rooftop hops that keep your speed (Hop Street), spring pillars
   and a spring up a tower (Spring Meadow), then an ice run with a boost across the last wide gaps (Cold Sprint). Classic rolling gravity at 11; no powerups. The scripted runs that prove it clears:
   scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 340, H = 70;

function longWayRound(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  c.rock(1, W - 2, 65, H - 2);
  c.spikes(1, W - 2, 64);
  const block = (x0: number, x1: number, top: number) => c.rock(x0, x1, top, H - 2);
  const isle = (x0: number, x1: number, top: number) => {
    block(x0, x1, top);
    c.fill(x0, x1, top, top, 'i');
  };

  /* ---- A Roofs ---- */
  block(1, 30, 60);
  c.spawns(3, 59);
  block(36, 45, 60);
  block(52, 58, 59);
  block(65, 72, 60);
  c.put('c', [67, 59]);
  block(80, 84, 61);
  block(91, 95, 60);
  block(102, 118, 59);
  c.put('c', [104, 58]);
  /* ---- B Spring pillars ---- */
  c.springs(114, 116, 58);
  for (const x of [125, 138, 151]) {
    block(x, x + 4, 54);
    c.springs(x, x + 4, 53);
  }
  block(164, 190, 56);
  c.put('c', [175, 55]);
  /* ---- C Up the tower: a spring at the foot of a wall twelve high ---- */
  c.springs(185, 187, 55);
  block(191, 205, 44);
  c.put('c', [202, 43]);
  /* ---- D Down onto the ice, a boost, two wide gaps ---- */
  isle(211, 240, 50);
  c.put('o', [222, 50]);
  isle(257, 280, 50);
  isle(288, W - 2, 50);
  c.goal(325, 48.5, 4, 5);

  c.chevron(115, 54, 1, -1, '#7fe08a');
  c.chevron(186, 50, 0, -1, '#7fe08a');
  c.chevron(222.5, 46, 1, 0, '#ffd36a');
  c.ell(325, 48.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#2b3a67', 0.4], ['#43527f', 0.34], ['#6c6f9a', 0.3], ['#c08a7a', 0.26]]);
  return withDecor(c.done({ id: 'long-way-round', name: 'Long Way Round', description: 'Roofs, springs and ice, in one run.', trim: 'gold' }), 'city');
}

/* (made on first use: lazy.ts) */
export const LONG_WAY_ROUND = once(longWayRound);
