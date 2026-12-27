/* The sandbox's contraption showcases (shared/contraptions.ts): every contraption, each with a sign just before it.
   Contraptions: a top-down room of motors in the top row (a spinning wall on an off-centre anchor, a sweeping wall,
   gears, a deadly pendulum, a spinner a button starts and stops) and free props in the bottom row (a turnstile, a
   swinging door, a sliding block, crates, a glass wall, a trampoline) and two elastic bands (free objects,
   shared/stretch.ts): a two-sided one sagging across the room and a one-sided one on the right wall. Gravity contraptions: a see-saw, a
   trampoline, a rope bridge between two ledges and a pendulum over the floor. scripts/contraptions-test.ts checks
   every kind is on one of them. */
import type { MapDef } from '../map';
import type { Contraption } from '../simData/contraptions';
import { SEESAW_TIP_LIVE } from '../seesawTipLive';

function room(W: number, H: number) {
  const g: string[][] = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (y === 0 || y === H - 1 || x === 0 || x === W - 1 ? '#' : '.')));
  const set = (x: number, y: number, c: string) => (g[y][x] = c);
  const fill = (x0: number, x1: number, y0: number, y1: number, c: string) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, c); };
  return { g, set, fill };
}

function build(): MapDef {
  const W = 66, H = 34;
  const { g, set, fill } = room(W, H);
  /* a wall between the rows, open at both ends and in the middle */
  fill(6, 28, 16, 16, '#');
  fill(36, 59, 16, 16, '#');
  /* the swinging door's doorway: a wall down the bottom row with a 3-tile gap */
  fill(20, 20, 17, 22, '#');
  fill(20, 20, 26, 32, '#');
  /* the glass wall's corridor */
  fill(50, 50, 17, 23, '#');
  fill(50, 50, 27, 32, '#');
  /* bases */
  set(2, 8, 'R'); set(3, 7, 'r'); set(3, 9, 'r');
  set(W - 3, 25, 'B'); set(W - 4, 24, 'b'); set(W - 4, 26, 'b');
  /* the wired spinner's button */
  set(57, 12, 'x');
  const ct: Contraption[] = [
    /* motors */
    { id: 'spin', kind: 'spinner', x: 10, y: 8, angle: 0, body: { k: 'bar', w: 6, h: 0.5, ox: 2 }, speed: 80 },
    { id: 'sweep', kind: 'spinner', x: 22, y: 8, angle: 90, body: { k: 'bar', w: 5, h: 0.45, ox: 2.5 }, mode: 'swing', a0: -70, a1: 70, speed: 110 },
    { id: 'gearA', kind: 'spinner', x: 32, y: 8, angle: 0, body: { k: 'gear', r: 2.2, n: 10 }, speed: 40 },
    { id: 'gearB', kind: 'spinner', x: 36.4, y: 8, angle: 18, body: { k: 'gear', r: 2.2, n: 10 }, gear: 'gearA', ratio: -1 },
    { id: 'pend', kind: 'pendulum', x: 45, y: 2, angle: 90, body: { k: 'arm', len: 6, r: 0.9, t: 0.25 }, amp: 55, period: 2.6, deadly: 1, pass: 1 },
    { id: 'wired', kind: 'spinner', x: 57, y: 6.5, angle: 0, body: { k: 'cross', w: 5, h: 0.4 }, speed: 120, wire: [57, 12], act: 'toggle' },
    /* free props */
    { id: 'turn', kind: 'turnstile', x: 11, y: 24.5, angle: 0, body: { k: 'cross', w: 4.5, h: 0.35 } },
    { id: 'door', kind: 'flap', x: 20.5, y: 23, angle: 90, body: { k: 'bar', w: 3, h: 0.3, ox: 1.5 }, lim: [-95, 95], spring: 8, damp: 2.5 },
    { id: 'slide', kind: 'slider', x: 27, y: 28.5, angle: 0, len: 9 },
    { id: 'crate1', kind: 'crate', x: 42, y: 22, angle: 0 },
    { id: 'crate2', kind: 'crate', x: 44, y: 25.5, angle: 20 },
    { id: 'crate3', kind: 'crate', x: 41, y: 28, angle: 0, body: { k: 'disc', r: 0.7 }, mass: 0.6, damp: 0.6 },
    { id: 'glass', kind: 'glass', x: 50.5, y: 25, angle: 90, body: { k: 'bar', w: 3, h: 0.4 } },
    /* (against the bottom wall, so no ball gets behind its pad) */
    { id: 'tramp', kind: 'tramp', x: 58, y: 32.75, angle: 0, k: 7, travel: 0.5 },
    /* a launcher firing at the crates, and an anvil that slams down on whoever stands on its mark */
    { id: 'gun', kind: 'launcher', x: 23.5, y: 19, angle: 10, power: 14, period: 3 },
    { id: 'anvil', kind: 'dropper', x: 32, y: 23, angle: 0, trig: 'zone', regrow: 2.5 },
  ];
  const signs: Record<string, string> = {
    '4,12': 'Contraptions: walls that move. Motors up here, things you push down below.',
    '7,13': 'A spinning wall on an off-centre anchor. Time your pass; get squeezed against a wall and you pop.',
    '19,13': 'This one sweeps back and forth, slowing at each end.',
    '30,13': 'Gears: the right one turns with the left at the same speed, the other way.',
    '42,13': 'Pendulum. Its weight pops you; its chain you pass through. Go under between swings.',
    '54,13': 'Roll over the button to start or stop the spinner.',
    '5,20': 'A turnstile turns when you push it.',
    '17,20': 'A swinging door: push it open, it swings back.',
    '25,26': 'A sliding block on a rail. Shove it to either end.',
    '38,20': 'Crates: shove them around. The round one rolls.',
    '22,18': 'A cannonball launcher. Its shots knock balls and crates flying.',
    '29,21': 'Step on the dashed ring and an anvil slams down. Its shadow warns you.',
    '47,20': 'Glass: hit it at full speed and it shatters. It grows back.',
    '55,29': 'Trampoline: roll into it and it throws you back.',
    '53,18': 'Elastic bands: roll into one and it stretches, then flings you back. Hit it hard for a slingshot.',
    '61,18': 'This band is one-sided: it stretches deep into its frame on the wall.',
  };
  /* the elastic bands (shared/stretch.ts): a two-sided one sagging across the right-hand room, a one-sided one on the
     right wall facing in (its frame behind it, against the wall) */
  const objects: NonNullable<MapDef['objects']> = [
    { id: 'band2', kind: 'band', x: 53, y: 21, angle: 0, params: { path: [['M', 0, 0], ['C', 2.5, 1.4, 5.5, 1.4, 8, 0]] } },
    { id: 'band1', kind: 'band', x: 63.25, y: 17.5, angle: 90, w: 5.5, params: { side: -1, k: 1.5 } },
  ];
  return {
    id: 'sandbox-contraptions',
    name: 'Contraptions',
    author: 'TagBalls',
    mode: 'ctf',
    description: 'Every contraption: spinning walls, gears, a pendulum, a turnstile, a door, a slider, crates, glass, a trampoline and elastic bands.',
    tiles: g.map((r) => r.join('')),
    signs,
    contraptions: ct,
    objects,
  };
}

function buildGravity(): MapDef {
  const W = 124, H = 26, FY = 23;
  const { g, set, fill } = room(W, H);
  fill(1, W - 2, FY + 1, H - 1, '#');
  set(2, FY, 'R'); set(3, FY, 'r'); set(4, FY, 'r');
  set(W - 3, FY, 'B'); set(W - 4, FY, 'b'); set(W - 5, FY, 'b');
  /* the bridge's two ledges (a step up to each), with a pit of spikes between */
  fill(41, 43, FY - 1, FY, '#');
  fill(44, 49, FY - 3, FY, '#');
  fill(62, 67, FY - 3, FY, '#');
  fill(68, 70, FY - 1, FY, '#');
  fill(50, 61, FY, FY, '*');
  /* the catapult's button, under the end of its long arm */
  set(104, FY, 'x');
  /* the trampoline's pit */
  fill(31, 34, FY + 1, FY + 1, '.');
  const ct: Contraption[] = [
    /* (SEESAW_TIP_LIVE: no limits of its own, so it tips until an end meets the floor) */
    { id: 'saw', kind: 'seesaw', x: 18, y: FY - 0.6, angle: 0, body: { k: 'bar', w: 9, h: 0.4 }, ...(SEESAW_TIP_LIVE ? {} : { lim: [-18, 18] as [number, number] }) },
    /* the trampoline sits in a pit, flush with the floor, so nothing rolls under it */
    { id: 'tramp', kind: 'tramp', x: 33, y: FY + 1.175, angle: 0, body: { k: 'bar', w: 4, h: 0.35 }, k: 8, travel: 0.7 },
    { id: 'bridge', kind: 'bridge', x: 50, y: FY - 3, angle: 0, ex: 62, ey: FY - 3, segs: 10, len: 1.05 },
    { id: 'pend', kind: 'pendulum', x: 80, y: 6, angle: 90, body: { k: 'arm', len: 16, r: 1.2, t: 0.3 }, amp: 40, period: 3.2, crush: 'push' },
    { id: 'cat', kind: 'catapult', x: 100, y: FY - 0.5, angle: 0 },
    { id: 'anvil', kind: 'dropper', x: 99, y: 5, angle: 0, trig: 'button', wire: [104, FY], regrow: 3, mass: 7 },
    /* and a launcher lobbing cannonballs across the floor before the blue base */
    { id: 'gun', kind: 'launcher', x: 120, y: 12, angle: 200, power: 11, period: 3.5, life: 4 },
  ];
  const signs: Record<string, string> = {
    [`7,${FY}`]: 'Gravity contraptions, left to right. Walk right to try each one.',
    [`11,${FY}`]: 'A see-saw: it tips under your weight. Bring a friend.',
    [`28,${FY}`]: 'Trampoline: drop onto it and it throws you up.',
    [`40,${FY}`]: 'A rope bridge over spikes. It sags as you cross.',
    [`72,${FY}`]: 'The pendulum knocks you off your feet. Duck between swings.',
    [`92,${FY}`]: 'Catapult: roll up its long arm to the end. You press a button, the anvil drops, and up you go.',
    [`112,${FY}`]: 'Cannonballs: they knock you flying. Time your run.',
  };
  return {
    id: 'sandbox-contraptions-gravity',
    name: 'Gravity contraptions',
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 11,
    description: 'A see-saw, a trampoline, a rope bridge, a pendulum, an anvil-dropping catapult and a cannonball launcher on a long floor.',
    tiles: g.map((r) => r.join('')),
    signs,
    contraptions: ct,
  };
}

export const CONTRAPTIONS_MAP: MapDef = build();
export const CONTRAPTIONS_GRAVITY_MAP: MapDef = buildGravity();
