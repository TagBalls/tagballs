/* Larger maps designed with the builder. Coordinates are in the left (red) half; the right half is generated. */
import type { MapDef } from '../map';
import { Half, finish } from './builder';
import { lazyList } from './lazy';

/* Crossroads: two long lanes meet a contested middle. A classic shape for 4 v 4. */
function crossroads() {
  const h = new Half(27, 31);
  /* base: a pocket open to the right */
  h.rect(1, 9, 8, 2).rect(1, 20, 8, 2).rect(7, 11, 2, 2).rect(7, 18, 2, 2);
  h.put('R', [4, 15]).put('r', [3, 13], [3, 17], [6, 14], [6, 16]).put('m', [10, 15]);
  h.put('*', [9, 12], [9, 18]);
  /* lane dividers */
  h.rect(6, 4, 12, 2).rect(6, 25, 12, 2);
  h.rect(13, 9, 2, 4).rect(13, 18, 2, 4);
  /* middle */
  h.rect(19, 9, 3, 2).rect(19, 20, 3, 2).rect(24, 13, 3, 5);
  h.put('*', [17, 7], [18, 7], [17, 23], [18, 23], [22, 12], [22, 18], [16, 15]);
  h.put('o', [3, 3], [3, 27], [20, 15], [11, 7], [11, 23]);
  h.put('%', [22, 4], [22, 26]);
  h.put('@', [15, 2], [15, 28]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'crossroads',
    name: 'Crossroads',
    mode: 'ctf',
    rotate: true,
    description: 'Two long lanes and a crowded middle. Boosts at each end of the lanes reward a clean line.',
  });
}

/* Fault Line: each flag sits behind its own team gate. Hold the button outside to open the other team's gate. */
function faultLine() {
  const h = new Half(28, 29);
  /* gated base */
  h.rect(1, 8, 9, 2).rect(1, 19, 9, 2).rect(8, 10, 2, 3).rect(8, 16, 2, 3);
  h.put('h', [9, 13], [9, 14], [9, 15]).put('R', [4, 14]).put('r', [3, 11], [3, 17], [6, 12], [6, 16]);
  /* a narrow back door, so a team whose gate the other side has turned against them can still get out the long way */
  h.rect(2, 8, 2, 2, '.').put('*', [5, 6]);
  /* the button that opens this gate sits out in the field */
  h.put('x', [15, 14]).link([15, 14], [9, 13], [9, 14], [9, 15]);
  /* outer lanes */
  h.rect(5, 3, 13, 2).rect(5, 24, 13, 2);
  h.rect(13, 9, 2, 3).rect(13, 17, 2, 3);
  h.rect(19, 7, 2, 6).rect(19, 16, 2, 6);
  h.rect(24, 12, 4, 5);
  h.put('*', [16, 10], [16, 18], [22, 6], [22, 22], [13, 6], [13, 22]);
  h.put('o', [3, 2], [3, 26], [17, 2], [17, 26]).put('m', [11, 6], [11, 22]);
  h.put('@', [22, 14]);
  h.put('%', [25, 4], [25, 24]);
  h.put('p', [11, 2], [26, 9]);
  h.portals.push([[11, 2], [26, 9]]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'fault-line',
    name: 'Fault Line',
    mode: 'ctf',
    rotate: true,
    description: 'Team gates guard both flags. Hold the button in the field to turn their gate your color, and watch the back doors and portals.',
  });
}

/* Lighthouse: neutral flag in a ringed center, end zones at each far wall. */
function lighthouse() {
  const h = new Half(29, 29);
  /* end zone and its approach */
  h.rect(1, 1, 4, 27, '[').rect(5, 1, 1, 9).rect(5, 19, 1, 9);
  h.put('r', [8, 6], [8, 22], [9, 14]);
  h.rect(9, 4, 6, 2).rect(9, 23, 6, 2).rect(12, 10, 2, 9);
  h.put('*', [14, 12], [14, 16], [10, 9], [10, 19]);
  h.put('o', [7, 14], [17, 2], [17, 26]).put('(', [15, 13], [15, 14], [15, 15], [16, 13], [16, 14], [16, 15]);
  /* the ring around the flag */
  h.rect(21, 8, 8, 2).rect(21, 19, 8, 2).rect(21, 10, 2, 3).rect(21, 16, 2, 3);
  h.put('Y', [28, 14]);
  h.put('*', [25, 11], [25, 17]);
  h.put('%', [18, 6], [18, 22]);
  h.put('@', [26, 3], [26, 25]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'lighthouse',
    name: 'Lighthouse',
    mode: 'nf',
    rotate: false,
    overlap: true,
    description: 'Neutral flag. The flag sits inside a ring with two doors. Your speed tiles push you home.',
  });
}

/* Switchback: zigzag walls make long diagonal runs; speed tiles line each team's return. */
function switchback() {
  const h = new Half(26, 25);
  h.rect(1, 7, 6, 2).rect(1, 16, 6, 2).rect(5, 9, 2, 2);
  h.put('R', [3, 12]).put('r', [2, 10], [2, 14], [4, 11], [4, 13]);
  h.rect(9, 2, 2, 6).rect(9, 17, 2, 6).rect(13, 6, 2, 7).rect(17, 2, 2, 6).rect(17, 12, 2, 6).rect(21, 7, 2, 7);
  h.put('(', [8, 11], [8, 12], [8, 13], [9, 11], [9, 12], [9, 13]);
  h.put('*', [11, 10], [15, 14], [19, 9], [23, 18], [12, 21]);
  h.put('o', [6, 3], [6, 21], [15, 3], [20, 21]);
  h.put('%', [24, 3]).put('@', [15, 20]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'switchback',
    name: 'Switchback',
    mode: 'ctf',
    rotate: false,
    description: 'Zigzag walls and long diagonal runs. Speed tiles carry your team home.',
  });
}

/* Freefall: gravity on. A ladder of platforms, each step at most 3 tiles up (a jump rises about 3.5), offset so
   you jump past the edge. The top bridge crosses the middle to the other team's flag. */
function freefall() {
  const h = new Half(20, 22);
  h.rect(3, 18, 6, 1); /* stand on row 17 */
  h.rect(9, 15, 6, 1); /* 14 */
  h.rect(2, 12, 6, 1).rect(14, 12, 6, 1); /* 11 */
  h.rect(8, 9, 6, 1); /* 8 */
  h.rect(1, 6, 6, 1).rect(14, 6, 6, 1); /* 5: flag ledge and the top bridge */
  h.put('R', [3, 5]).put('r', [2, 5], [5, 5], [2, 20], [5, 20]);
  h.put('o', [12, 20]).put('m', [1, 11]);
  h.put('*', [18, 17], [11, 3], [17, 9]);
  h.put('%', [16, 3]).put('@', [16, 11]);
  return finish(h, {
    id: 'freefall',
    name: 'Freefall',
    mode: 'ctf',
    rotate: false,
    gravity: 10,
    description: 'Gravity is on. Up jumps. Climb the ledges, cross the top bridge, grab the flag and drop home.',
  });
}

/* Orbit: a round arena in the middle with four doors and a powerup inside; portals link the far flanks. */
function orbit() {
  const h = new Half(27, 29);
  /* base shelter */
  h.rect(1, 8, 8, 2).rect(1, 19, 8, 2).rect(7, 10, 2, 2).rect(7, 17, 2, 2);
  h.put('R', [4, 14]).put('r', [3, 11], [3, 17], [6, 13], [6, 15]).put('m', [11, 14]);
  /* an octagonal ring around the center: bars top and bottom, angled blocks at the corners, doors on all four sides */
  h.rect(21, 6, 4, 2).rect(21, 21, 4, 2);
  h.rect(18, 8, 4, 3).rect(18, 18, 4, 3);
  h.put('%', [26, 14]);
  h.put('*', [15, 8], [15, 21], [12, 4], [12, 25], [21, 3], [21, 26]);
  h.put('o', [3, 3], [3, 26], [16, 14], [10, 1], [10, 27]);
  h.put('@', [20, 14]);
  h.rect(13, 11, 2, 7);
  h.put('p', [6, 4]);
  h.crossPortals.push([6, 4]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'orbit',
    name: 'Orbit',
    mode: 'ctf',
    rotate: true,
    description: 'A round arena in the middle with four doors and a powerup inside. Corner portals jump to the far flank.',
  });
}

/* Dunes: an open field of rounded islands. Fast, wide, lots of boost lines. */
function dunes() {
  const h = new Half(26, 24);
  h.rect(1, 7, 3, 2).rect(1, 15, 3, 2);
  h.put('R', [2, 11]).put('r', [2, 10], [2, 12], [4, 11], [5, 9], [5, 13]);
  h.put('(', [6, 10], [6, 11], [6, 12], [7, 10], [7, 11], [7, 12]);
  const islands: [number, number, number, number][] = [
    [9, 3, 3, 2], [9, 18, 3, 2], [13, 8, 2, 3], [13, 13, 2, 3], [17, 2, 3, 2], [17, 19, 3, 2], [18, 10, 2, 4], [22, 5, 3, 2], [22, 17, 3, 2],
  ];
  for (const [x, y, w, hh] of islands) h.rect(x, y, w, hh);
  h.put('o', [8, 6], [8, 17], [16, 11], [21, 11], [12, 1], [12, 22]);
  h.put('*', [11, 11], [16, 5], [16, 18], [24, 11], [20, 8], [20, 15]);
  h.put('%', [25, 2], [25, 21]).put('@', [5, 4], [5, 19]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'dunes',
    name: 'Dunes',
    mode: 'ctf',
    rotate: false,
    description: 'Wide open and fast. Rounded islands to weave through and long boost lines down the middle.',
  });
}

/* Pitch: Rally mode. Push the big ball into the other team's goal. */
/* (wider: rows added above and below the goal, Pitch (small ball)'s) */
function pitch(wider = 0) {
  const h = new Half(27, 23);
  /* goal: a recessed mouth at the far wall */
  h.rect(1, 1, 3, 7 - wider).rect(1, 15 + wider, 3, 7 - wider).rect(1, 8 - wider, 1, 7 + 2 * wider);
  h.rect(2, 9 - wider, 2, 5 + 2 * wider, '[');
  h.put('r', [6, 7], [6, 15], [8, 11], [5, 11]);
  h.rect(14, 6, 2, 2).rect(14, 15, 2, 2);
  h.put('o', [11, 3], [11, 19], [20, 7], [20, 15]);
  h.put('%', [26, 2], [26, 20]);
  h.put('Q', [26, 11]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'pitch',
    name: 'Pitch',
    mode: 'rally',
    rotate: false,
    overlap: true,
    description: 'Rally. Push the big ball into the other team’s goal. Last touch gets the goal.',
  });
}

function pitchSmall(): MapDef {
  return { ...pitch(1), id: 'pitch-small', name: 'Pitch (small ball)', rallyBall: 'small', description: 'Rally with a small ball. Kick it into the other team’s goal. Last touch gets the goal.' };
}

/* Frostbite: an icy middle you glide across, mud around the bases that slows anyone coming in. */
function frostbite() {
  const h = new Half(26, 25);
  h.rect(1, 8, 6, 2).rect(1, 15, 6, 2).rect(5, 10, 2, 1).rect(5, 14, 2, 1);
  h.put('R', [3, 12]).put('r', [2, 10], [2, 14], [4, 11], [4, 13]);
  /* mud ring outside the base */
  h.rect(8, 7, 2, 11, 'u').rect(8, 5, 5, 2, 'u').rect(8, 18, 5, 2, 'u');
  /* the ice field */
  h.rect(13, 3, 13, 19, 'i');
  /* a rubber bumper in the middle of the ice */
  h.rect(17, 6, 3, 2).rect(17, 17, 3, 2).rect(22, 11, 4, 3, '=');
  h.put('*', [15, 9], [15, 15], [21, 4], [21, 20]);
  h.put('o', [11, 2], [11, 22], [6, 12]);
  h.put('%', [24, 5], [24, 19]).put('@', [12, 12]);
  return finish(h.smooth({ convex: true, concave: false }), {
    id: 'frostbite',
    name: 'Frostbite',
    mode: 'ctf',
    rotate: true,
    description: 'Ice in the middle, mud around the bases. Glide across fast, then fight through the muck to the flag.',
  });
}

/* Skyway: a spike moat cuts each half, with three gaps to walk through. Ramps line the moat: at full speed you only
 hop, but off your speed tiles or a boost you sail over it. */
function skyway() {
  const h = new Half(28, 23);
  h.rect(1, 7, 6, 2).rect(1, 14, 6, 2).rect(5, 9, 2, 1).rect(5, 13, 2, 1);
  h.put('R', [3, 11]).put('r', [2, 9], [2, 13], [4, 10], [4, 12]);
  /* the moat, with gaps at rows 5-6, 10-12 and 16-17 */
  for (let y = 1; y <= 21; y++) if (![5, 6, 10, 11, 12, 16, 17].includes(y)) h.put('*', [19, y]);
  /* ramps up to the moat, one tile of floor before the spikes */
  h.put('>', [17, 2], [17, 3], [17, 8], [17, 14], [17, 19], [17, 20]);
  h.rect(13, 2, 4, 2, '(').rect(13, 19, 4, 2, '(');
  h.put('o', [13, 8], [13, 14], [8, 3], [8, 19]);
  /* midfield */
  h.rect(23, 4, 3, 2).rect(23, 17, 3, 2);
  h.put('^', [24, 15]).put('*', [24, 13]);
  h.put('%', [26, 2], [26, 20]).put('@', [9, 11]);
  return finish(h.smooth({ convex: true, concave: false }), {
    id: 'skyway',
    name: 'Skyway',
    mode: 'ctf',
    rotate: true,
    description: 'Spike moats with ramps. Hit a ramp off your speed tiles or a boost and fly right over.',
  });
}

/* Saltpan: big and open for 4 v 4. A speed lane runs along each long wall, red tiles on red's half and blue on
 blue's, so the lanes are fast going home. The open field between them has a few islands and a staggered middle. */
function saltpan() {
  const h = new Half(30, 31);
  /* base: the flag sits behind a short shield, open above and below */
  h.rect(8, 12, 2, 7).rect(1, 1, 2, 2).rect(1, 28, 2, 2);
  h.put('R', [4, 15]).put('r', [3, 10], [3, 20], [6, 9], [6, 21]).put('m', [11, 15]);
  /* the speed lanes and the walls that split them off the field */
  h.rect(10, 5, 16, 2).rect(10, 24, 16, 2);
  h.rect(12, 2, 9, 2, '(').rect(12, 27, 9, 2, '(');
  h.put('o', [7, 3], [7, 27]).put('%', [28, 3]);
  /* the field */
  h.rect(14, 10, 3, 3).rect(14, 18, 3, 3).rect(26, 11, 4, 2);
  h.put('o', [22, 15]);
  h.put('*', [12, 8], [12, 22], [19, 13], [19, 17], [24, 9], [24, 21]);
  h.put('@', [20, 8], [20, 22]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'saltpan',
    name: 'Saltpan',
    mode: 'ctf',
    rotate: true,
    description: 'Big and open. Speed lanes run down both long walls, and they are fastest heading home.',
  });
}

/* Tinderbox: tight and technical. Each flag sits in a room with a team gate at the front and two narrow back doors.
 Hold the button in the field to turn their gate your color. Inside, a button sets off the bomb outside the gate. */
function tinderbox() {
  const h = new Half(24, 25);
  /* the base room: a gated front and two narrow back doors, so neither team can be locked in */
  h.rect(1, 6, 9, 2).rect(1, 17, 9, 2).rect(9, 8, 1, 9).clear(1, 6, 3, 2).clear(1, 17, 3, 2);
  h.put('h', [9, 11], [9, 12], [9, 13]).put('R', [4, 12]).put('r', [3, 9], [3, 15], [6, 9], [6, 15]);
  /* the field button opens this gate; the inside button sets off the bomb on the gate's doorstep */
  h.put('x', [16, 12]).link([16, 12], [9, 11], [9, 12], [9, 13]);
  h.put('@', [12, 12]).put('x', [7, 12]).link([7, 12], [12, 12]);
  h.put('@', [5, 21]);
  /* corridors */
  h.rect(10, 8, 4, 2).rect(10, 15, 4, 2).rect(14, 6, 3, 4).rect(14, 15, 3, 4).rect(20, 8, 2, 3).rect(20, 14, 2, 3).rect(22, 1, 2, 3);
  h.put('@', [21, 4]);
  h.put('*', [19, 7], [19, 17], [11, 3], [11, 21]);
  h.put('m', [3, 3]).put('o', [12, 20]).put('%', [22, 7]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'tinderbox',
    name: 'Tinderbox',
    mode: 'ctf',
    rotate: true,
    description: 'Tight rooms and bombs. Hold the field button to open their gate, or slip in a back door.',
  });
}

/* Hopscotch: ramps and rubber. Spike hurdles cross the middle, each with a ramp in front: keep your speed and you
 hop them, heading out of your own half. A boost and ramp on the flank fly you over a spike bed. Rubber cushions and
 bumpers bounce you back into play. */
function hopscotch() {
  const h = new Half(27, 25);
  h.rect(1, 6, 6, 2, '=').rect(1, 17, 6, 2, '=');
  h.put('R', [3, 12]).put('r', [2, 9], [2, 15], [5, 10], [5, 14]);
  /* the hurdles */
  for (const x of [12, 19]) h.rect(x, 11, 1, 3, '>').rect(x + 1, 11, 1, 3, '*');
  /* short rubber rails between the hurdles */
  h.rect(15, 9, 3, 1, '=').rect(15, 15, 3, 1, '=');
  /* the flank jump: boost, ramp, spike bed */
  h.put('o', [8, 3]).rect(10, 2, 1, 3, '>').rect(12, 2, 4, 3, '*');
  /* rubber bumpers */
  h.rect(19, 3, 2, 2, '=').rect(24, 6, 2, 2, '=').rect(15, 19, 2, 2, '=').rect(22, 17, 2, 2, '=');
  h.rect(9, 18, 2, 4).rect(9, 7, 2, 2);
  h.put('o', [25, 12]).put('%', [26, 2]).put('@', [19, 21]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'hopscotch',
    name: 'Hopscotch',
    mode: 'ctf',
    rotate: true,
    description: 'Ramps and rubber. Hit a ramp at speed to hop the spike hurdles, and bank off the rubber.',
  });
}

/* Watershed: neutral flag in a notch on the ridge in the middle, open only above and below. Ice streams run along
 both long walls. Each end zone is a basin in the middle of the back wall. */
function watershed() {
  const h = new Half(28, 27);
  /* the end zone: a basin in the middle of the back wall, between two short walls */
  h.rect(1, 8, 2, 11, '[').rect(1, 6, 5, 2).rect(1, 19, 5, 2);
  h.put('r', [3, 3], [3, 23], [7, 13]).put('@', [10, 13]);
  /* the ice streams */
  h.rect(8, 2, 14, 3, 'i').rect(8, 22, 14, 3, 'i');
  /* the ridge: the flag sits in a notch open only above and below, so a grab never points straight at an end zone */
  h.rect(24, 10, 2, 7).put('Y', [27, 13]).put('o', [21, 13]);
  h.rect(12, 8, 3, 3).rect(12, 16, 3, 3).rect(18, 5, 2, 2).rect(18, 20, 2, 2);
  h.put('*', [16, 6], [16, 20], [22, 8], [22, 18]);
  h.put('%', [27, 2], [27, 24]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'watershed',
    name: 'Watershed',
    mode: 'nf',
    rotate: false,
    overlap: true,
    description: 'Neutral flag in a notch on the ridge. Ice streams run along the long walls, fast but hard to steer.',
  });
}

/* Matchbox: small, for two or three a side. Short lanes, one bomb in the middle, every flag a few seconds away. */
function matchbox() {
  const h = new Half(16, 18);
  h.rect(6, 1, 2, 4).rect(6, 13, 2, 4).rect(13, 6, 3, 2);
  h.put('R', [3, 9]).put('r', [2, 5], [2, 13], [5, 12]);
  h.put('*', [12, 3], [14, 10]);
  h.put('o', [8, 15], [11, 2]).put('%', [15, 2]).put('@', [10, 9]);
  return finish(h.smooth({ convex: true, concave: true }), {
    id: 'matchbox',
    name: 'Matchbox',
    mode: 'ctf',
    rotate: true,
    description: 'Small and quick, for two or three a side. Short lanes and one bomb in the middle.',
  });
}

export const DESIGNED: MapDef[] = lazyList(() => [crossroads(), faultLine(), lighthouse(), switchback(), freefall(), orbit(), dunes(), pitch(), pitchSmall(), frostbite(), skyway(), saltpan(), tinderbox(), hopscotch(), watershed(), matchbox()]);
