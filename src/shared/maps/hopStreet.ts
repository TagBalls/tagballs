/* Hop Street: a built-in gravity course (Reach the goal, everyone on their own). One idea: keep your speed. Landings
   keep it (the gravity feel 2), so a row of rooftops with five to seven tile gaps flows at top speed; stop on a short
   roof and there is no run-up left. Taught (wide roofs, five and six gaps), tested (short roofs, a seven gap down one),
   then a long roof into a twelve gap only the double jump clears, and two last hops to the goal. Classic rolling
   gravity at 11; no powerups. The scripted runs that prove it clears: scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 210, H = 40;

function hopStreet(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  const roof = (x0: number, x1: number, top: number) => c.rock(x0, x1, top, H - 2);
  /* the street below the roofs: spikes the whole way, high enough to be in view from every roof */
  c.rock(30, W - 2, 36, H - 2);
  c.spikes(30, W - 2, 35);

  /* ---- A Wide roofs, five and six gaps ---- */
  roof(1, 34, 30);
  c.spawns(4, 29);
  roof(40, 49, 30);
  roof(56, 62, 29);
  roof(69, 76, 30);
  c.put('c', [71, 29]);

  /* ---- B Short roofs: no run-up, keep the speed you bring ---- */
  roof(84, 88, 31);
  roof(95, 99, 30);
  roof(106, 110, 29);
  roof(117, 132, 29);
  c.put('c', [119, 28]);

  /* ---- C The long gap: run the long roof, jump at the lip, jump again at the top ---- */
  roof(145, 154, 29);
  c.put('c', [148, 28]);
  roof(161, 167, 28);
  roof(174, W - 2, 28);
  c.goal(203, 25.5, 4, 5);

  c.chevron(37, 26, 1, 0, '#7fe08a');
  c.chevron(138.5, 22, 1, -1, '#ffd36a');
  c.chevron(138.5, 25, 1, 0, '#ffd36a');
  c.ell(203, 25.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#2b3a67', 0.4], ['#43527f', 0.34], ['#6c6f9a', 0.3], ['#c08a7a', 0.26]]);
  return withDecor(c.done({ id: 'hop-street', name: 'Hop Street', description: 'Roof to roof. Keep your speed.', trim: 'neon' }), 'city');
}

/* (made on first use: lazy.ts) */
export const HOP_STREET = once(hopStreet);
