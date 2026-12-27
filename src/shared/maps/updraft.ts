/* Updraft: a built-in gravity course (Reach the goal, everyone on their own). One idea: fans, the air that holds you
   up. Taught (a vent in front of a step lifts you onto it; two vents stacked lift you up a wall), tested (a field of
   vents over spikes: hover on one, drift to the next), twisted (the gaps between vents grow until one needs your air
   jump in the middle), and the finale puts them together: a tall chimney of stacked vents with its ledges on
   alternate sides, drifting from one column to the next, up to the goal on the roof. Classic rolling gravity at 11;
   no powerups. The scripted runs that prove it clears: scripts/levels/updraft.ts. */
import type { MapDef } from '../map';
import { Course, sky } from './gravityKit';
import { once } from './lazy';

const W = 190, H = 80;

function updraft(): MapDef {
  const c = new Course(W, H);
  c.carve(1, W - 2, 1, 71);

  /* ---- A Lift: a vent before a step, then two vents stacked before a wall ---- */
  c.spawns(3, 71);
  c.fans(21, 23, 71);
  c.rock(24, 40, 68, 71);
  c.fans(37, 39, 67);
  c.fans(37, 39, 62);
  c.rock(40, 60, 59, 71);

  /* ---- B The vent field: vents on stumps in a spike pit; hover over one, drift to the next. The last is three
     stacked, up beside a high bank ---- */
  c.put('c', [46, 58]);
  c.spikes(61, 97, 71);
  for (const [a, b] of [[64, 68], [73, 77], [83, 87], [93, 97]]) {
    c.rock(a, b, 66, 71);
    c.fans(a, b, 65);
  }
  c.fans(93, 97, 60);
  c.fans(93, 97, 55);
  c.rock(98, 140, 52, 71);

  /* ---- C The chimney: stacked vents, a ledge on one side then the other; drift from column to column ---- */
  c.put('c', [104, 51]);
  c.rock(141, W - 2, 52, 71);
  /* its walls (the way in at the foot of the left one), the roof over it */
  c.rock(141, 142, 5, 46);
  c.rock(168, W - 2, 5, 51);
  c.rock(141, W - 2, 1, 4);
  /* column 1 up from the floor; ledge right */
  for (const y of [51, 46, 41]) c.fans(143, 147, y);
  c.rock(148, 167, 38, 39);
  c.put('c', [154, 37]);
  /* column 2 up from that ledge; ledge left */
  for (const y of [37, 32, 27]) c.fans(161, 165, y);
  c.rock(143, 160, 24, 25);
  c.put('c', [152, 23]);
  /* column 3 up from that ledge; the goal shelf right */
  for (const y of [23, 18, 13]) c.fans(143, 147, y);
  c.rock(148, 167, 10, 11);
  c.goal(162, 7.5, 4, 5);

  /* landmarks: an up arrow over the first vents and each chimney column, a glow round the goal */
  c.chevron(22.5, 64, 0, -1, '#5ef2ff');
  c.chevron(38.5, 55, 0, -1, '#5ef2ff');
  c.chevron(95.5, 47, 0, -1, '#5ef2ff');
  c.chevron(145.5, 44, 0, -1, '#5ef2ff');
  c.ell(162, 7.5, 8, 7, { f: '#fff1a8', o: 0.35, fx: { glow: 14, an: 'pulse', sp: 1 } });
  sky(c, [['#2f3c66', 0.45], ['#45507e', 0.4], ['#6a6f9a', 0.35], ['#9a8fb0', 0.3]]);
  return c.done({ id: 'updraft', name: 'Updraft', description: 'Ride the vents. Drift from one to the next.', trim: 'neon' });
}

/* (made on first use: lazy.ts) */
export const UPDRAFT = once(updraft);
