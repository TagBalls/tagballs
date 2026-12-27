/* Phase 3 test maps, in the Sandbox's "Test lab" group (lab.ts LAB_MAPS) and its "Try new stuff" rows.
   Lab: Powerups (top-down): orbs that give only the Sitter, two rotating orbs (one through Sitter, Grow, Shrink and
   Cloak every 5 s, one through every powerup every 8 s), and a button that turns three gates your color, for holding
   down with a Sitter block.
   Lab: Nimble (gravity, Nimble movement, Pick on respawn): a spike floor crossed on platforms, four checkpoints, ledges
   to try coyote time on, and a Sitter orb to drop blocks to stand on. scripts/phase3-test.ts plays both. */
import type { MapDef } from '../map';

function room(W: number, H: number) {
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  const fill = (x0: number, x1: number, y0: number, y1: number, c: string) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };
  return { g, set, fill };
}

function buildPowerups(): MapDef {
  const W = 34, H = 18;
  const { g, set, fill } = room(W, H);
  set(3, 9, 'R'); set(2, 7, 'r'); set(2, 11, 'r');
  set(W - 4, 9, 'B'); set(W - 3, 7, 'b'); set(W - 3, 11, 'b');
  /* Sitter orbs */
  set(8, 4, '%'); set(8, 13, '%');
  /* rotating orbs */
  set(13, 4, '%'); set(13, 13, '%');
  /* a wall with three gates, and their button */
  fill(20, 20, 4, 7, '#');
  fill(20, 20, 11, 13, '#');
  set(20, 8, 'g'); set(20, 9, 'g'); set(20, 10, 'g');
  set(17, 9, 'x');
  return {
    id: 'lab-powerups',
    name: 'Lab: Powerups',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'Sitter orbs, rotating orbs and a button to hold down with a Sitter block.',
    tiles: g.map((r) => r.join('')),
    puPick: { '8,4': ['sitter'], '8,13': ['sitter'], '13,4': ['sitter', 'grow', 'shrink', 'invis'] },
    puRotate: { '13,4': 5, '13,13': 8 },
    tileRest: { '8,4': 0, '8,13': 0, '13,4': 0, '13,13': 0 },
    links: [{ button: [17, 9], targets: [[20, 8], [20, 9], [20, 10]] }],
    signs: {
      '6,4': 'Sitter: Space drops a block behind you. It blocks everyone and holds a button down.',
      '11,4': 'This orb turns every 5 s. The small icon is what comes next.',
      '11,13': 'This one turns through every powerup, every 8 s.',
      '15,9': 'Drop a Sitter on the button and the gates stay your color.',
    },
  };
}

function buildNimble(): MapDef {
  const W = 46, H = 21;
  const { g, set, fill } = room(W, H);
  const FY = H - 2;
  /* bases on the floor */
  set(3, FY, 'R'); set(2, FY, 'r'); set(5, FY, 'r');
  set(W - 4, FY, 'B'); set(W - 3, FY, 'b'); set(W - 6, FY, 'b');
  /* the spike floor in the middle, crossed on platforms */
  fill(13, 32, FY, FY, '*');
  fill(9, 12, FY - 3, FY - 3, '#');
  fill(14, 17, FY - 6, FY - 6, '#');
  fill(20, 25, FY - 9, FY - 9, '#');
  fill(28, 31, FY - 6, FY - 6, '#');
  fill(33, 36, FY - 3, FY - 3, '#');
  /* a low step to hop and a ledge to run off (coyote time) */
  fill(7, 7, FY, FY, '#');
  /* checkpoints: the start, the top platform, the far side, and the blue end */
  set(10, FY - 4, 'c');
  set(22, FY - 10, 'c');
  set(30, FY - 7, 'c');
  set(38, FY, 'c');
  /* a Sitter orb on the floor by red's base */
  set(10, FY, '%');
  return {
    id: 'lab-nimble',
    name: 'Lab: Nimble',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    gravityStyle: 'nimble',
    checkpointPick: true,
    description: 'Nimble movement: quick starts and stops, high jumps, short hops, coyote time. Pick a checkpoint when you pop.',
    tiles: g.map((r) => r.join('')),
    puPick: { [`10,${FY}`]: ['sitter'] },
    tileRest: { [`10,${FY}`]: 0 },
    signs: {
      [`6,${FY}`]: 'Nimble: hold up to jump high, tap for a hop. A jump still works just after you run off a ledge.',
      [`11,${FY}`]: 'Sitter: drop a block in the air and stand on it.',
      [`9,${FY - 4}`]: 'Touch checkpoints. When you pop, click one or press its number.',
    },
  };
}

/* Lab: Gravity powerups (rolling gravity): an orb of each by the thing it's for. Triple Jump by a ledge 6 high, Wall Jump
   by a shaft to climb, Glide on a high deck with a long gap to the next, Ground Pound by a crumbling floor to break
   through, Jet Burst under a high shelf. */
function buildGravPu(): MapDef {
  const W = 52, H = 23;
  const { g, set, fill } = room(W, H);
  const FY = H - 2;
  set(2, FY, 'R'); set(3, FY, 'r');
  set(W - 3, FY, 'B'); set(W - 4, FY, 'b');
  /* Triple Jump: a ledge 6 up */
  set(6, FY, '%');
  fill(9, 12, FY - 6, FY - 6, '#');
  /* Wall Jump: a shaft 2 wide, open at the bottom, out onto a deck at the top */
  set(15, FY, '%');
  fill(17, 17, FY - 10, FY - 3, '#');
  fill(20, 20, FY - 10, FY - 4, '#');
  fill(17, 17, FY - 11, FY - 11, '#');
  /* Glide: the deck, and a long gap to a lower one */
  fill(21, 26, FY - 10, FY - 10, '#');
  set(24, FY - 11, '%');
  fill(36, 39, FY - 7, FY - 7, '#');
  /* Ground Pound: a raised crumbling floor, open underneath */
  set(29, FY, '%');
  fill(31, 34, FY - 3, FY - 3, '÷');
  set(30, FY - 3, '#');
  set(35, FY - 3, '#');
  /* Jet Burst: a shelf high above */
  set(42, FY, '%');
  fill(43, 47, FY - 8, FY - 8, '#');
  const k = (x: number, y: number) => `${x},${y}`;
  return {
    id: 'lab-gravpu',
    name: 'Lab: Gravity powerups',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    description: 'Triple Jump, Wall Jump, Glide, Ground Pound and Jet Burst, each by what it\'s for.',
    tiles: g.map((r) => r.join('')),
    puPick: { [k(6, FY)]: ['triple'], [k(15, FY)]: ['walljump'], [k(24, FY - 11)]: ['glide'], [k(29, FY)]: ['pound'], [k(42, FY)]: ['jet'] },
    tileRest: { [k(6, FY)]: 0, [k(15, FY)]: 0, [k(24, FY - 11)]: 0, [k(29, FY)]: 0, [k(42, FY)]: 0 },
    signs: {
      [k(5, FY)]: 'Triple Jump: jump, then twice more in the air. Reach the ledge.',
      [k(14, FY)]: 'Wall Jump: in the shaft, press up against a wall to kick off it.',
      [k(22, FY - 11)]: 'Glide: hold up while falling and float across.',
      [k(28, FY)]: 'Ground Pound: jump onto the crumbling floor and press down.',
      [k(41, FY)]: 'Jet Burst: press Space to shoot up to the shelf.',
    },
  };
}

const LAB_POWERUPS: MapDef = buildPowerups();
const LAB_GRAVPU: MapDef = buildGravPu();
const LAB_NIMBLE: MapDef = buildNimble();
export const PHASE3_MAPS: MapDef[] = [LAB_POWERUPS, LAB_NIMBLE, LAB_GRAVPU];
