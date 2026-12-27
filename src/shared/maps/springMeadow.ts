/* Spring Meadow: a built-in gravity course (Reach the goal, everyone on their own). One idea: a spring gives the air
   jump back (the gravity feel 2). Taught (a pad before a hedge no jump clears), tested (a row of spring pillars over a
   spike bed: steer each flight onto the next top), twisted (a throw across a wide bed that falls short unless you jump
   at the top of the flight), and a last pad up to the goal shelf. Classic rolling gravity at 11; no powerups. The
   scripted runs that prove it clears: scripts/grav-maps/runs.ts. */
import type { MapDef } from '../map';
import { Course, sky, withDecor } from './gravityKit';
import { once } from './lazy';

const W = 200, H = 60;

function springMeadow(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, H - 2);
  const block = (x0: number, x1: number, top: number) => c.rock(x0, x1, top, H - 2);

  /* ---- A The hedge: a pad, then a wall nine high ---- */
  block(1, 30, 55);
  c.spawns(3, 54);
  c.springs(14, 16, 54);
  block(31, 35, 46);
  block(36, 52, 55);
  c.put('c', [47, 54]);

  /* ---- B Pillars: each top is a spring, thirteen apart over the spikes ---- */
  c.springs(50, 52, 54);
  c.rock(53, 115, 55, H - 2);
  c.spikes(53, 115, 54);
  for (const x of [64, 77, 90, 103]) {
    block(x, x + 4, 50);
    c.springs(x, x + 4, 49);
  }
  block(116, 150, 52);
  c.put('c', [119, 51]);

  /* ---- C The throw: too far for the spring alone; jump at the top ---- */
  c.springs(146, 148, 51);
  c.rock(151, 165, 55, H - 2);
  c.spikes(151, 165, 54);
  block(166, 188, 44);
  c.put('c', [170, 43]);

  /* ---- D Up to the goal shelf ---- */
  c.springs(180, 182, 43);
  block(189, W - 2, 33);
  c.goal(194, 30.5, 4, 5);

  c.chevron(15, 50, 0, -1, '#7fe08a');
  c.chevron(51, 50, 1, -1, '#7fe08a');
  c.chevron(147, 47, 1, -1, '#ffd36a');
  c.chevron(158, 30, 0, -1, '#ffd36a');
  c.chevron(181, 39, 0, -1, '#7fe08a');
  c.ell(194, 30.5, 8, 8, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#5fb3e6', 0.35], ['#8cc9ea', 0.32], ['#bfe3ef', 0.3], ['#e9efb5', 0.28]]);
  return withDecor(c.done({ id: 'spring-meadow', name: 'Spring Meadow', description: 'Springs give your air jump back.', trim: 'moss' }), 'garden');
}

/* (made on first use: lazy.ts) */
export const SPRING_MEADOW = once(springMeadow);
