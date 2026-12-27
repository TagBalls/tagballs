/* Speedloop: a built-in gravity course (Reach the goal, everyone on their own). One idea: speed, and the long jumps
   it makes. Taught (a dash pad before a pit no running jump clears: jump off its end at the pad's speed), tested (a
   loop-de-loop's booster is the speed now: round it and jump), twisted (a ring of dash pads hanging in the air over a
   wider pit: jump into it and it throws you on), and the finale strings them together: loop, jump, two rings and a
   long float through low gravity onto the goal. Classic rolling gravity at 11; no powerups. The scripted runs that
   prove it clears: scripts/levels/speedloop.ts. */
import type { MapDef } from '../map';
import { Course, sky } from './gravityKit';
import { once } from './lazy';

const W = 300, H = 40;
/* the floor's top row */
const F = 30;

function speedloop(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 4, F - 1);
  /* a pit from x0 to x1: spikes three rows down */
  const pit = (x0: number, x1: number) => {
    c.carve(x0, x1, F, F + 3);
    c.spikes(x0, x1, F + 4);
  };
  /* a dash pad: a spring turned → (dir 0) */
  const dash = (x: number, y = F - 1) => c.springs(x, x, y, { dir: 0 });
  /* a ring: a column of springs in the air from y0 to y1, turned ↗: they throw you up and on */
  const ring = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1; y++) c.springs(x, x, y, { dir: 7 });
  };

  /* ---- A Dash and jump: the pad's speed is what clears the pit ---- */
  c.spawns(3, F - 1);
  dash(20);
  pit(28, 49);

  /* ---- B The loop: its booster is your speed now; round it and jump ---- */
  c.put('c', [56, F - 1]);
  c.put('q', [66, F - 1]);
  pit(72, 91);

  /* ---- C The ring: dash pads hanging in the air over a pit no jump clears; jump into them and they throw you on ---- */
  c.put('c', [98, F - 1]);
  pit(108, 140);
  ring(113, F - 6, F - 2);

  /* ---- D All of it: loop and jump onto an island; a ring over the next pit; then a ring that throws you up and on,
     into low gravity, and a long float onto the goal ---- */
  c.put('c', [148, F - 1]);
  c.put('q', [158, F - 1]);
  pit(164, 182);
  pit(197, 229);
  ring(202, F - 6, F - 2);
  pit(244, 284);
  ring(249, F - 6, F - 2);
  c.zone(250, 284, 4, F + 3, ':');
  c.rock(285, W - 2, F - 4, F + 4);
  c.goal(293, F - 7, 6, 6);

  /* landmarks: an arrow at each take-off, a glow round the goal */
  for (const x of [25, 69, 105, 162, 195, 241]) c.chevron(x, F - 3, 1, -1, '#f5c518');
  c.ell(292, F - 7, 9, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#1d2b3a', 0.5], ['#24435a', 0.45], ['#2d6a7a', 0.4]]);
  return c.done({ id: 'speedloop', name: 'Speedloop', description: 'Speed makes long jumps. Jump into the rings.', trim: 'stripe' });
}

/* (made on first use: lazy.ts) */
export const SPEEDLOOP = once(speedloop);
