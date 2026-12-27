/* Abilities showcases (shared/abilities.ts), in the Sandbox's "Test lab" group (lab.ts LAB_MAPS) and its "Try new
   stuff" rows. Each map turns its abilities on by itself (MapDef.abilities), so any custom game on it plays them.
   - Grapple cave (gravity, Grapple and heavy): three spike pits too wide to jump, rock hanging from the roof to swing
     from, and ledges between. Space grapples, Shift goes heavy.
   - Thruster course (gravity, Thrusters with fuel): the bases sit either side of a tall spiked tower; fly over it.
   - Arrows arena (gravity, Arrows): ledges round a spike pit; arrows knock balls off into it.
   The Arrows mini-game's map (top-down, Deadly arrows) is in shared/minis/groupG.ts. */
import type { MapDef } from '../map';

function room(W: number, H: number) {
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  const fill = (x0: number, x1: number, y0: number, y1: number, c: string) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };
  return { g, set, fill };
}

function buildCave(): MapDef {
  const W = 72, H = 20, FY = H - 2;
  const { g, set, fill } = room(W, H);
  /* the roof, and rock hanging from it over each pit and ledge */
  fill(1, W - 2, 1, 3, '#');
  for (const x of [14, 20, 27, 33, 39, 45, 52, 58]) fill(x, x + 1, 4, 8, '#');
  fill(24, 30, 4, 5, '#');
  fill(42, 48, 4, 5, '#');
  /* three pits of spikes, too wide to jump */
  fill(11, 23, FY, FY, '*');
  fill(31, 41, FY, FY, '*');
  fill(49, 61, FY, FY, '*');
  /* low steps on the ledges */
  fill(26, 28, FY - 1, FY - 1, '#');
  fill(44, 46, FY - 1, FY - 1, '#');
  /* bases */
  set(3, FY, 'R'); set(2, FY, 'r'); set(6, FY, 'r'); set(8, FY, 'r');
  set(W - 4, FY, 'B'); set(W - 3, FY, 'b'); set(W - 7, FY, 'b'); set(W - 9, FY, 'b');
  return {
    id: 'lab-grapple-cave',
    name: 'Grapple cave',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    abilities: { set: 'grapple+heavy' },
    description: 'Swing across three spike pits on the rock hanging from the roof. Space grapples, Shift goes heavy.',
    tiles: g.map((r) => r.join('')),
    signs: {
      [`9,${FY}`]: 'Hold Space to grapple toward the pointer. Let go to let go. Up and down reel the rope.',
      [`25,${FY}`]: 'Hold Shift to go heavy: you fall fast and hit hard.',
    },
  };
}

function buildThrust(): MapDef {
  const W = 50, H = 34, FY = H - 2;
  const { g, set, fill } = room(W, H);
  /* the tower: spiked on its sides, a pad on top */
  fill(22, 27, 7, FY, '#');
  fill(21, 21, 12, FY - 2, '*');
  fill(28, 28, 12, FY - 2, '*');
  /* floating rocks to fly round, a couple with spikes under them */
  fill(13, 17, 18, 19, '#');
  fill(13, 17, 20, 20, '*');
  fill(32, 36, 18, 19, '#');
  fill(32, 36, 20, 20, '*');
  fill(4, 7, 9, 9, '#');
  fill(42, 45, 9, 9, '#');
  fill(14, 17, 4, 4, '*');
  fill(32, 35, 4, 4, '*');
  /* bases on the floor either side */
  set(3, FY, 'R'); set(2, FY, 'r'); set(6, FY, 'r'); set(9, FY, 'r');
  set(W - 4, FY, 'B'); set(W - 3, FY, 'b'); set(W - 7, FY, 'b'); set(W - 10, FY, 'b');
  return {
    id: 'lab-thrusters',
    name: 'Thruster course',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    abilities: { set: 'thrusters', fuel: true },
    description: 'Fly over the spiked tower with two thrusters. Fuel refills on the ground.',
    tiles: g.map((r) => r.join('')),
    signs: {
      [`12,${FY}`]: 'Up lifts, left and right push. Tap up to hover.',
      [`24,6`]: 'Land here to refuel.',
    },
  };
}

function buildArrows(): MapDef {
  const W = 46, H = 26, FY = H - 2;
  const { g, set, fill } = room(W, H);
  /* the pit in the middle */
  fill(10, 35, FY, FY, '*');
  /* ledges round it, rising to the middle */
  fill(1, 9, FY - 1, FY - 1, '#');
  fill(36, 44, FY - 1, FY - 1, '#');
  fill(12, 17, 18, 18, '#');
  fill(28, 33, 18, 18, '#');
  fill(19, 26, 13, 13, '#');
  fill(6, 11, 11, 11, '#');
  fill(34, 39, 11, 11, '#');
  fill(14, 18, 6, 6, '#');
  fill(27, 31, 6, 6, '#');
  /* bases */
  set(3, FY - 2, 'R'); set(2, FY - 2, 'r'); set(5, FY - 2, 'r'); set(6, FY - 2, 'r');
  set(W - 4, FY - 2, 'B'); set(W - 3, FY - 2, 'b'); set(W - 6, FY - 2, 'b'); set(W - 7, FY - 2, 'b');
  return {
    id: 'lab-arrows',
    name: 'Arrows arena',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    abilities: { set: 'arrows' },
    description: 'Ledges round a spike pit. Hold Space to draw, let go to shoot; a hit knocks balls off.',
    tiles: g.map((r) => r.join('')),
    signs: {
      [`4,${FY - 2}`]: 'Hold Space to draw, let go to shoot at the pointer. Arrows drop as they fly.',
    },
  };
}

export const LAB_GRAPPLE_CAVE: MapDef = buildCave();
export const LAB_THRUSTERS: MapDef = buildThrust();
const LAB_ARROWS: MapDef = buildArrows();
export const ABILITY_MAPS: MapDef[] = [LAB_GRAPPLE_CAVE, LAB_THRUSTERS, LAB_ARROWS];
