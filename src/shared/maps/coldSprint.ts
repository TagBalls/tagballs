/* Cold Sprint: a built-in gravity course (Reach the goal, everyone on their own). One idea: ice keeps your speed, and
   a boost on ice keeps it high. Taught (an ice runway into a gap the double jump clears), tested (short ice islands:
   you slide, so keep jumping), twisted (a boost pad on a long ice runway: at boost speed one jump clears a
   wide gap no double jump clears, then a long slide into one more). Classic rolling gravity at 11; no powerups. The scripted runs that prove it clears:
   scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 260, H = 40;
const F = 30;

function coldSprint(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  c.rock(1, W - 2, F + 6, H - 2);
  c.spikes(1, W - 2, F + 5);
  /* an ice island: rock under a row of ice (ice is a floor you roll in: pieces on an island go in its ice row) */
  const isle = (x0: number, x1: number, top = F) => {
    c.rock(x0, x1, top, H - 2);
    c.fill(x0, x1, top, top, 'i');
  };

  c.rock(1, 40, F, H - 2);
  c.spawns(3, F - 1);
  /* ---- A An ice runway, then a gap for the double jump ---- */
  isle(16, 60);
  isle(72, 90);
  c.put('c', [75, F]);
  /* ---- B Short islands, six gaps: you slide, so jump from the near end ---- */
  isle(97, 102);
  isle(109, 114);
  isle(121, 126);
  isle(133, 160);
  c.put('c', [136, F]);
  /* ---- C The boost: a gap no double jump clears, then a long slide into one more ---- */
  c.put('o', [150, F]);
  isle(177, 196);
  c.put('c', [186, F]);
  isle(205, W - 2);
  c.goal(248, F - 1.5, 4, 5);

  c.chevron(57, 25, 1, -1, '#7fe08a');
  c.chevron(150.5, 26, 1, 0, '#ffd36a');
  c.ell(248, F - 1.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#16263a', 0.4], ['#1d3249', 0.36], ['#27405a', 0.32], ['#35506a', 0.3]]);
  return withDecor(c.done({ id: 'cold-sprint', name: 'Cold Sprint', description: 'Ice keeps your speed. Boosts add more.', trim: 'glow' }), 'cave');
}

/* (made on first use: lazy.ts) */
export const COLD_SPRINT = once(coldSprint);
