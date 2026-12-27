/* The tutorial's map: small, mirrored, with one of everything a lesson needs on the red side. Not in any rotation.
 Red half, left to right: a spike slalom along the top (walled off from the field), the red flag between two spawns,
 a boost on the bottom lane, a bomb and a powerup toward the middle. */
import type { MapDef } from '../map';
import { Half, finish } from './builder';

const HALF = [
  '#################',
  '#....*.......*...',
  '#....*.......*...',
  '#........*.......',
  '#........*.......',
  '#...#############',
  '#................',
  '#................',
  '#..r.....##......',
  '#........##......',
  '#..............%.',
  '#..R........@....',
  '#................',
  '#........##......',
  '#..r.....##......',
  '#................',
  '#......o.........',
  '#................',
  '#################',
];

export const TUTORIAL_MAP: MapDef = finish(Half.fromRows(HALF).smooth({ convex: true, concave: true }), {
  id: 'tutorial',
  name: 'Training Yard',
  mode: 'ctf',
  rotate: false,
  description: 'A small field for learning the game.',
});

/* Tile centers the lessons point at (red side). */
const c = (x: number, y: number) => ({ x: x + 0.5, y: y + 0.5 });
export const TUTORIAL_SPOTS = {
  /* where you start, and the ring the first lesson sends you to */
  start: c(5, 11),
  roll: c(7, 7),
  /* spike slalom: in at the left end, out past the last spike */
  spikeStart: c(2, 3),
  spikeEnd: c(16, 3),
  boostStart: c(3, 16),
  boost: c(7, 16),
  redFlag: c(3, 11),
  blueFlag: c(30, 11),
  /* pop a carrier: you wait out in front of your flag, the bot starts behind it */
  carrierYou: c(7, 11),
  carrierBot: c(1, 11),
  powerupStart: c(11, 10),
  powerup: c(15, 10),
  bombStart: c(8, 11),
  bomb: c(12, 11),
};
