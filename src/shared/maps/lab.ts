/* The Sandbox's test lab: three real capture the flag maps (both flags, both bases, mirrored left to right) that put
   the newer map features where a tester can try them in play, each zone with a sign at its door.
     lab-big       Lab: Big top-down. About three normal maps big: water, lasers, motors, hazards on timers, things
                   you push, switches and portals, sticky walls, bands, curved walls and free objects at angles.
     lab-gravity   Lab: Gravity. A side-view map: water to swim, sticky and bouncy walls, a lift, a pendulum, a rope
                   bridge, see-saws, a booster loop, crates for a button, bands as launchers, springs and fans.
     lab-layers    Lab: Layers. The ground, an upper floor and a top floor (stairs up and down every way), and a
                   basement reached by portals; hazards and contraptions on the ground.
   Lab: Big top-down has sand and a ball pit by each base; Lab: Gravity a ball pit in each corner of the deck.
   Not in BUILTIN_MAPS, so they're in no rotation, queue or map list: the Sandbox lists them under "Test lab", the
   server opens them by id (api.ts mapFor: the editor, online sandboxes), and the Sandbox plays them
   (/sandbox?map=<id>). scripts/lab-maps-test.ts checks them and plays bots on each. */
import { CANNON_SPIN_LIVE } from '../cannonSpinLive';
import { mirrorHalf, type MapDef } from '../map';
import type { TrapOpt } from '../traps';
import type { Track } from '../movers';
import type { MapObject, ObjParam } from '../objects';
import type { Contraption } from '../simData/contraptions';
import type { CadNode, PathCmd } from '../cad';
import { PHASE3_MAPS } from './phase3';
import { ITEM_MAPS } from './items';
import { LAB_TILT } from './tilt';
import { ARROWS_TILT_LIVE } from '../arrowsTiltLive';
import { SEESAW_TIP_LIVE } from '../seesawTipLive';
import { ABILITY_MAPS } from './abilities';
import { LAB_ART } from './artShowcase';
import { MAP_ART_ON } from '../mapArt';

type P = [number, number];
type PieceOpts = NonNullable<MapDef['pieceOpts']>;
const key = (x: number, y: number) => `${x},${y}`;
const norm = (a: number) => Math.round((((a % 360) + 360) % 360) * 100) / 100;
/* signs on the other side name the other team */
const swapWords = (t: string) => t.replace(/\b(Red|red|Blue|blue)\b/g, (w) => ({ Red: 'Blue', red: 'blue', Blue: 'Red', blue: 'red' })[w]!);

/* A map drawn on its left half (and the middle column, on an odd width): everything put on the left is copied to the
   right, mirrored, with the teams swapped; `mid` pieces sit on the middle line and aren't copied. */
class Lab {
  g: string[][];
  traps: Record<string, TrapOpt> = {};
  pieceOpts: PieceOpts = {};
  conveyorSpeed: Record<string, number> = {};
  bumperKick: Record<string, number> = {};
  wallMat: NonNullable<MapDef['wallMat']> = {};
  signs: Record<string, string> = {};
  buttonHold: Record<string, number> = {};
  links: { button: P; targets: P[] }[] = [];
  portals: [P, P][] = [];
  /* portals and swap pads paired with their own mirror image across the middle */
  cross: P[] = [];
  oneWay: [P, P][] = [];
  tracks: Track[] = [];
  objects: MapObject[] = [];
  cts: Contraption[] = [];
  mid = { objects: [] as MapObject[], cts: [] as Contraption[], tracks: [] as Track[] };
  drawn: CadNode[] = [];
  constructor(public W: number, public H: number, fill = '#') {
    this.g = Array.from({ length: H }, () => Array(W).fill(fill));
  }
  set(x: number, y: number, c: string) { this.g[y][x] = c; }
  fill(x0: number, x1: number, y0: number, y1: number, c: string) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.g[y][x] = c; }
  sign(x: number, y: number, text: string) {
    if (this.g[y][x] !== '.') throw new Error(`lab map: sign at ${x},${y} is on "${this.g[y][x]}", not floor`);
    this.signs[key(x, y)] = text;
  }
  /* the mirror image of a cell, and of a point */
  mx(x: number) { return this.W - 1 - x; }
  cell([x, y]: P): P { return [this.mx(x), y]; }

  build(meta: Pick<MapDef, 'id' | 'name' | 'description'> & Partial<MapDef>): MapDef {
    const { W } = this;
    const odd = W % 2 === 1, hw = Math.ceil(W / 2);
    const half = this.g.map((r) => r.slice(0, hw).join(''));
    const { tiles } = mirrorHalf(half, { rotate: false, overlap: odd });
    if (tiles[0].length !== W) throw new Error('lab map: mirror width');
    const charAt = (k: string) => { const [x, y] = k.split(',').map(Number); return this.g[y][x]; };
    const each = <T>(rec: Record<string, T>, f: (v: T, c: string) => T = (v) => v) => {
      const out: Record<string, T> = {};
      for (const [k, v] of Object.entries(rec)) {
        const [x, y] = k.split(',').map(Number);
        if (x >= hw) continue;
        out[k] = v;
        if (this.mx(x) !== x) out[key(this.mx(x), y)] = f(v, charAt(k));
      }
      return out;
    };
    const dirFlip = (d: number) => (4 - d + 8) % 8;
    const trap = (o: TrapOpt, c: string): TrapOpt => {
      const m: TrapOpt = { ...o };
      if (c === '¦') m.dir = dirFlip(o.dir ?? 0);
      else if (c === '¬') m.dir = dirFlip(o.dir ?? 2);
      if (c === '¦' && o.mode === 'spin') m.spin = -(o.spin ?? 60);
      if (c === '¤') m.spin = -(o.spin ?? 90);
      if (o.team === 1 || o.team === 2) m.team = 3 - o.team;
      if (o.track) m.track = o.track + 'm';
      return m;
    };
    const piece = (o: PieceOpts[string], c: string) => {
      if (c === '/') throw new Error('lab map: mirror grind rails as objects');
      const m = { ...o };
      if (o.dir !== undefined && 'V50,'.includes(c)) m.dir = dirFlip(o.dir);
      return m;
    };
    const flipPath = (p: PathCmd[]): PathCmd[] => p.map((c) => {
      if (c[0] === 'M' || c[0] === 'L') return [c[0], c[1], -c[2]] as PathCmd;
      if (c[0] === 'C') return ['C', c[1], -c[2], c[3], -c[4], c[5], -c[6]];
      if (c[0] === 'A') return ['A', c[1], -c[2], -c[3]];
      return c;
    });
    const obj = (o: MapObject): MapObject => {
      const m: MapObject = { ...o, id: o.id + 'm', x: W - o.x, angle: norm(180 - o.angle) };
      if (o.params) {
        const p: Record<string, ObjParam> = { ...o.params };
        if (p.team === 1 || p.team === 2) p.team = 3 - p.team;
        if (typeof p.to === 'string') p.to = p.to + 'm';
        if (typeof p.track === 'string') p.track = p.track + 'm';
        if (p.side === 1 || p.side === -1) p.side = -p.side;
        if (o.kind === 'saw') p.spin = -((p.spin as number | undefined) ?? 90);
        if (o.kind === 'laser' && p.mode === 'spin') p.spin = -((p.spin as number | undefined) ?? 60);
        if (o.kind === 'kicker') { if (p.flip) delete p.flip; else p.flip = true; }
        if (Array.isArray(p.path)) p.path = flipPath(p.path as PathCmd[]);
        m.params = p;
      }
      return m;
    };
    const ct = (c: Contraption): Contraption => {
      /* turned 180 - angle with the body flipped across itself; a trampoline (its pad on one face) flips the other way */
      const m: Contraption = { ...c, id: c.id + 'm', x: W - c.x, angle: norm(c.kind === 'tramp' ? -c.angle : 180 - c.angle) };
      if (c.body && c.body.k !== 'cad' && c.kind !== 'tramp') m.body = { ...c.body, ...(c.body.oy ? { oy: -c.body.oy } : {}) };
      if (c.kind === 'spinner') {
        if (c.gear) m.gear = c.gear + 'm';
        else if (c.mode === 'swing') { m.a0 = -(c.a1 ?? 0); m.a1 = -(c.a0 ?? 0); }
        else if (c.dir === -1) delete m.dir;
        else m.dir = -1;
      }
      if (c.kind === 'pendulum') m.phase = ((c.phase ?? 0) + 180) % 360;
      if (c.lim) m.lim = [-c.lim[1], -c.lim[0]];
      if (c.wire) m.wire = this.cell(c.wire);
      if (c.ex !== undefined) m.ex = W - c.ex;
      return m;
    };
    const signs = each(this.signs, (t) => swapWords(t));
    const def: MapDef = {
      author: 'TagBalls',
      mode: 'ctf',
      ...meta,
      tiles,
      links: [...this.links, ...this.links.map((l) => ({ button: this.cell(l.button), targets: l.targets.map((t) => this.cell(t)) }))],
      portals: [...this.portals, ...this.portals.map(([a, b]) => [this.cell(a), this.cell(b)] as [P, P]), ...this.cross.map((p) => [p, this.cell(p)] as [P, P])],
      ...(this.oneWay.length ? { oneWay: [...this.oneWay, ...this.oneWay.map(([a, b]) => [this.cell(a), this.cell(b)] as [P, P])] } : {}),
      signs,
      ...(Object.keys(this.traps).length ? { traps: each(this.traps, trap) } : {}),
      ...(Object.keys(this.pieceOpts).length ? { pieceOpts: each(this.pieceOpts, piece) } : {}),
      ...(Object.keys(this.conveyorSpeed).length ? { conveyorSpeed: each(this.conveyorSpeed) } : {}),
      ...(Object.keys(this.bumperKick).length ? { bumperKick: each(this.bumperKick) } : {}),
      ...(Object.keys(this.wallMat).length ? { wallMat: each(this.wallMat) } : {}),
      ...(Object.keys(this.buttonHold).length ? { buttonHold: each(this.buttonHold) } : {}),
      ...(this.tracks.length || this.mid.tracks.length ? { tracks: [...this.tracks, ...this.tracks.map((t) => ({ ...t, id: t.id + 'm', pts: t.pts.map(([x, y]) => [W - x, y] as [number, number]) })), ...this.mid.tracks] } : {}),
      ...(this.objects.length || this.mid.objects.length ? { objects: [...this.objects, ...this.objects.map(obj), ...this.mid.objects] } : {}),
      ...(this.cts.length || this.mid.cts.length ? { contraptions: [...this.cts, ...this.cts.map(ct), ...this.mid.cts] } : {}),
      ...(this.drawn.length ? { drawn: this.drawn } : {}),
    };
    return def;
  }
}

/* ======================================================================================================== */
/* Lab: Big top-down. 96 × 58. Three bands (top, middle, bottom) of three columns: a narrow one by each base, a
   wide one, and the middle (shared by both halves).
     base column:  water (top) · the base · sand and a ball pit (bottom)
     next column:  lasers · motors (the way out of the base) · spike traps, saws, a crusher, crumbling and moving floors
     middle:       things you push · switches, gates, conveyors, portals, swap pads, a cannon · sticky walls, bands,
                   curved walls and free objects at angles
   Every powerup is a mystery until grabbed, and tethers are on (the Tether key ropes you to a teammate). */
function buildBig(): MapDef {
  const L = new Lab(96, 58);
  const { set, fill } = { set: L.set.bind(L), fill: L.fill.bind(L) };
  /* zones: x 1-11 · 13-29 · 31-47 (the middle runs on to 64); y 1-18 · 20-37 · 39-56 */
  for (const [x0, x1] of [[1, 11], [13, 29], [31, 47]]) for (const [y0, y1] of [[1, 18], [20, 37], [39, 56]]) fill(x0, x1, y0, y1, '.');
  /* doorways: between columns, then between bands */
  fill(12, 12, 8, 11, '.'); fill(12, 12, 26, 30, '.'); fill(12, 12, 46, 49, '.');
  fill(30, 30, 9, 11, '.'); fill(30, 30, 26, 30, '.'); fill(30, 30, 46, 49, '.');
  fill(5, 8, 19, 19, '.'); fill(19, 22, 19, 19, '.'); fill(46, 47, 19, 19, '.');
  fill(5, 8, 38, 38, '.'); fill(19, 22, 38, 38, '.'); fill(46, 47, 38, 38, '.');

  /* ---- the base (x 1-11, y 20-37): the flag in a ring of speed tiles, spawns, two red boosts ---- */
  fill(2, 4, 27, 29, '(');
  set(3, 28, 'R');
  for (const [x, y] of [[7, 24], [7, 32], [9, 28], [6, 28]] as P[]) set(x, y, 'r');
  set(9, 22, 'm'); set(9, 34, 'm');
  L.objects.push({ id: 'bst', kind: 'boost', x: 9.5, y: 30.5, angle: 0, params: { aim: true } });
  L.sign(8, 26, 'Red base. Each zone tests one thing; read the sign at its door.');
  L.sign(8, 31, 'This boost has an arrow: it always launches you along it.');

  /* ---- water (x 1-11, y 1-18): shallow, normal and deep pools ---- */
  fill(2, 9, 3, 5, '?'); fill(2, 9, 8, 10, '?'); fill(2, 9, 13, 15, '?');
  for (let y = 3; y <= 15; y++) for (let x = 2; x <= 9; x++) if (y <= 5 || y >= 13) L.pieceOpts[key(x, y)] = { k: y <= 5 ? 0.6 : 1.5 };
  L.sign(6, 17, 'Water. Shallow at the top, normal, deep at the bottom. The deeper it is, the slower you wade.');
  L.sign(11, 9, 'Water: wade through to feel it slow you. A boost dies in it.');

  /* ---- sand and a ball pit (x 1-11, y 39-56; shared/sand.ts, pit.ts): beach sand over black sand, and a pit of 60
     pit balls each side (the map's 120, the most a map can have) ---- */
  fill(3, 9, 42, 44, '§');
  fill(3, 9, 45, 46, '§');
  for (let x = 3; x <= 9; x++) for (const y of [45, 46]) L.pieceOpts[key(x, y)] = { k: 0.6, col: 2 };
  fill(4, 9, 49, 53, '°');
  for (let x = 4; x <= 9; x++) for (let y = 49; y <= 53; y++) L.pieceOpts[key(x, y)] = { k: 0.5 };
  L.sign(6, 40, 'Sand: it drags you and sprays as you plough through. Beach on top, light black sand under it.');
  L.sign(11, 47, 'A ball pit: roll in and push the balls around. Everyone sees the same pit.');

  /* ---- lasers (x 13-29, y 1-18) ---- */
  for (const y of [3, 6, 14, 17]) { set(13, y, '¦'); set(20, y, '#'); }
  L.traps[key(13, 6)] = { mode: 'timed' };
  L.traps[key(13, 14)] = { mode: 'wired' };
  L.traps[key(13, 17)] = { team: 1 };
  set(16, 16, 'x');
  L.links.push({ button: [16, 16], targets: [[13, 14]] });
  L.buttonHold[key(16, 16)] = 3;
  /* the spinning laser's pen: in through the gap at its top, which faces the wall */
  fill(22, 22, 2, 8, '#'); fill(28, 28, 2, 8, '#'); fill(22, 28, 8, 8, '#'); fill(22, 28, 2, 2, '#');
  set(25, 2, '.');
  set(25, 5, '¦');
  L.traps[key(25, 5)] = { mode: 'spin', spin: 55 };
  /* a free laser riding a track up and down, firing at the wall */
  L.tracks.push({ id: 'lz', pts: [[21.5, 12.5], [21.5, 16.5]], speed: 1.2 });
  L.objects.push({ id: 'lzr', kind: 'laser', x: 21.5, y: 12.5, angle: 0, params: { track: 'lz' } });
  L.sign(14, 9, 'Lasers. Touch a beam and you pop. Each one here works its own way.');
  L.sign(21, 3, 'Always on. Go round it.');
  L.sign(21, 6, 'Timed: on 2 s, off 2 s. It flickers just before it comes on.');
  L.sign(15, 15, 'Hold this button and the laser above turns off for 3 s.');
  L.sign(21, 18, 'Red laser: it only pops blue players.');
  L.sign(24, 1, 'Spinning laser. Slip into its pen when the beam has passed the gap.');
  L.sign(26, 11, 'This laser rides a track up and down. Cross behind it.');

  /* ---- motors (x 13-29, y 20-37): the way out of the base ---- */
  L.cts.push(
    { id: 'spin', kind: 'spinner', x: 17.5, y: 28, angle: 0, body: { k: 'bar', w: 5, h: 0.5, ox: 1 }, speed: 70 },
    { id: 'sweep', kind: 'spinner', x: 25, y: 20.6, angle: 90, body: { k: 'bar', w: 5, h: 0.45, ox: 2.5 }, mode: 'swing', a0: -60, a1: 60, speed: 100 },
    { id: 'gearA', kind: 'spinner', x: 23, y: 34, angle: 0, body: { k: 'gear', r: 2, n: 10 }, speed: 40 },
    { id: 'gearB', kind: 'spinner', x: 27, y: 34, angle: 18, body: { k: 'gear', r: 2, n: 10 }, gear: 'gearA', ratio: -1 },
    { id: 'pend', kind: 'pendulum', x: 15.75, y: 37.7, angle: 270, body: { k: 'arm', len: 4, r: 0.8, t: 0.25 }, amp: 35, period: 2.6, deadly: 1 },
  );
  L.sign(13, 26, 'Motors: walls that turn on their own. Time your pass. Squeezed against a wall, you pop.');
  L.sign(29, 24, 'This wall sweeps back and forth, slowing at each end.');
  L.sign(20, 37, 'Gears turn together. The pendulum pops you.');

  /* ---- hazards on timers (x 13-29, y 39-56) ---- */
  for (let x = 14; x <= 19; x++) { set(x, 41, '¨'); L.traps[key(x, 41)] = { phase: (x - 14) * 0.35 }; }
  for (let x = 14; x <= 16; x++) { set(x, 44, '¨'); L.traps[key(x, 44)] = { mode: 'triggered' }; }
  for (let x = 19; x <= 21; x++) { set(x, 44, '¨'); L.traps[key(x, 44)] = { mode: 'wired' }; }
  set(23, 44, 'x');
  L.links.push({ button: [23, 44], targets: [[19, 44], [20, 44], [21, 44]] });
  set(26, 42, '¤');
  L.traps[key(26, 42)] = { r: 1.5, spin: 90 };
  L.tracks.push({ id: 'saw', pts: [[14.5, 49.5], [28.5, 49.5]], speed: 2.5 });
  /* several saws on the one track (shared/movers.ts riderAt): each its own start and way, one faster */
  L.objects.push(
    { id: 'saw', kind: 'saw', x: 14.5, y: 49.5, angle: 0, params: { track: 'saw' } },
    { id: 'saw2', kind: 'saw', x: 21.5, y: 49.5, angle: 0, params: { track: 'saw', at: 0.5, rev: true } },
    { id: 'saw3', kind: 'saw', x: 28.5, y: 49.5, angle: 0, params: { track: 'saw', at: 1, rev: true, spd: 4 } },
  );
  set(28, 52, '¬'); set(24, 52, '#');
  L.traps[key(28, 52)] = { dir: 4, len: 3 };
  fill(14, 16, 51, 53, '÷');
  fill(18, 19, 51, 53, '÷');
  for (let y = 51; y <= 53; y++) for (const x of [18, 19]) L.traps[key(x, y)] = { single: true };
  fill(21, 22, 51, 53, '÷');
  for (let y = 51; y <= 53; y++) for (const x of [21, 22]) L.traps[key(x, y)] = { carrier: true };
  /* a moving wall pinning you against the side, and a moving floor */
  L.tracks.push({ id: 'mw', pts: [[14.75, 55.5], [20.5, 55.5]], speed: 1.5 }, { id: 'mf', pts: [[22.5, 55], [27.5, 55]], speed: 1.5 });
  L.objects.push(
    { id: 'mw', kind: 'platform', x: 14.75, y: 55.5, angle: 90, w: 2, h: 0.5, params: { track: 'mw' } },
    { id: 'mf', kind: 'mfloor', x: 22.5, y: 55, angle: 0, w: 3, h: 2, params: { track: 'mf' } },
  );
  L.sign(13, 47, 'Hazards on timers: spike traps, saws, a crusher, and floors that crumble or move.');
  L.sign(20, 41, 'Timed spike traps, in a wave. Cross when they drop.');
  L.sign(13, 43, 'These go off when you step on them. Keep rolling.');
  L.sign(22, 45, 'Hold the button and these spikes shoot up.');
  L.sign(24, 40, 'This saw circles its tile.');
  L.sign(13, 50, 'Crumbling floors. Left: the whole patch breaks. Middle: one tile at a time. Right: only flag carriers.');
  L.sign(25, 53, 'Crusher: it slams to the stub. Don’t get caught.');
  L.sign(29, 51, 'Three saws ride the track above: each starts at its own spot and way, and one is faster.');
  L.sign(21, 56, 'A moving wall that pins you, and a moving floor that carries you.');

  /* ---- things you push (x 31-47, y 1-18) ---- */
  L.cts.push(
    { id: 'door', kind: 'flap', x: 30.5, y: 9, angle: 90, body: { k: 'bar', w: 3, h: 0.3, ox: 1.5 }, lim: [-95, 95], spring: 8, damp: 2.5 },
    { id: 'turn', kind: 'turnstile', x: 35.5, y: 6, angle: 0, body: { k: 'cross', w: 4.2, h: 0.35 } },
    { id: 'slide', kind: 'slider', x: 34.5, y: 13, angle: 0, len: 6 },
    { id: 'tramp', kind: 'tramp', x: 39.5, y: 2.8, angle: 180, k: 7 },
    { id: 'glass', kind: 'glass', x: 45.5, y: 7.5, angle: 90, body: { k: 'bar', w: 3, h: 0.4 } },
  );
  /* crates on buttons hold doors open in the wall below; the doors shut when a crate is shoved off */
  /* (doors two wide with wall between, so an open door never sits beside a shut one; gaps between crates, and to the
     glass room's wall, either too narrow for a ball or a tile and a half wide, so nobody gets wedged) */
  const crates: [string, number, number, number, number | undefined][] = [
    /* id, door's left x (two wide), its button's x, size, mass */
    ['c1', 31, 32, 1, 0.4],
    ['c2', 34, 35, 1, 3],
    ['c3', 37, 37, 2, 0.4],
    ['c4', 40, 41, 2, 3],
  ];
  for (const [id, x0, bx, size, mass] of crates) {
    fill(x0, x0 + 1, 19, 19, 'd');
    set(bx, 16, 'x');
    L.links.push({ button: [bx, 16], targets: [[x0, 19], [x0 + 1, 19]] });
    const s = size === 1 ? 0.96 : 1.96;
    L.cts.push({ id, kind: 'crate', x: bx + 0.5, y: 16.5, angle: 0, body: { k: 'bar', w: s, h: s }, ...(mass !== undefined ? { mass } : {}) });
  }
  /* the glass room: powerups behind glass; out through the one-way wall at the bottom */
  fill(45, 45, 1, 14, '#'); fill(45, 47, 15, 15, '#');
  fill(45, 45, 6, 8, '.');
  set(46, 15, 'S'); set(47, 15, 'S');
  set(47, 4, '%');
  L.sign(31, 8, 'Things you push: a door, a turnstile, a slider, crates, a trampoline and glass.');
  L.sign(38, 5, 'Trampoline: roll into it and it throws you back.');
  L.sign(31, 14, 'Crates hold the doors below open. Shove one off and its door shuts. Light and heavy, small and big.');
  L.sign(42, 11, 'A sliding block on a rail. Shove it to either end.');
  L.sign(44, 7, 'Glass: hit it at full speed and it shatters. It grows back. Out through the one-way wall below.');

  /* ---- switches, gates, conveyors, portals, swap pads, a cannon (x 31-47, y 20-37) ---- */
  /* the lane (y 26-30) between walls, open to the middle */
  fill(31, 44, 25, 25, '#'); fill(31, 44, 31, 31, '#');
  for (let x = 32; x <= 39; x++) for (let y = 26; y <= 30; y++) set(x, y, '6');
  [0.5, 1, 1.75, 2.5, 1].forEach((k, i) => { if (k !== 1) for (let x = 32; x <= 39; x++) L.conveyorSpeed[key(x, 26 + i)] = k; });
  for (let y = 26; y <= 30; y++) set(41, y, 'h');
  /* the switch room above the lane */
  set(33, 22, 'x');
  set(38, 20, 'g'); set(38, 21, 'g'); set(38, 23, 'k'); set(38, 24, 'k');
  set(42, 22, '@');
  L.links.push({ button: [33, 22], targets: [[41, 26], [41, 27], [41, 28], [41, 29], [41, 30], [38, 20], [38, 21], [38, 23], [38, 24], [42, 22]] });
  L.buttonHold[key(33, 22)] = 4;
  /* the portal room below it */
  set(33, 33, 'p');
  set(27, 11, 'p');
  L.portals.push([[33, 33], [27, 11]]);
  set(36, 36, 'p'); set(42, 33, 'P'); set(16, 47, 'P');
  L.oneWay.push([[36, 36], [42, 33]], [[36, 36], [16, 47]]);
  set(42, 36, '-');
  L.cross.push([42, 36]);
  set(33, 36, 'x');
  L.cts.push({ id: 'wired', kind: 'spinner', x: 39.5, y: 35, angle: 0, body: { k: 'cross', w: 2.6, h: 0.35 }, speed: 120, wire: [33, 36], act: 'toggle' });
  /* the middle: mystery powerups, boosts */
  set(47, 28, '%');
  set(46, 22, 'o'); set(46, 34, 'o');
  L.objects.push({ id: 'can', kind: 'cannon', x: 45.5, y: 36.5, angle: 300 });
  L.mid.objects.push({ id: 'wh', kind: 'whitehole', x: 48, y: 31.5, angle: 0, params: { k: 0.6, r: 2.5 } });
  L.sign(31, 27, 'Conveyors push you to the middle. Top row slow, fourth row fastest.');
  L.sign(40, 27, 'Red gate: red rolls through, blue pops. Hold the button in the room above to turn it your color.');
  L.sign(34, 21, 'Hold the button: the lane’s red gate, these gates and the bomb all go. It stays held 4 s.');
  L.sign(32, 34, 'Portals. The near one goes to the laser room. The far one drops you at one of two exits.');
  L.sign(34, 36, 'This button starts and stops the spinner.');
  L.sign(43, 37, 'Swap pad: roll on while someone stands on the one across the middle and you trade places.');
  L.sign(45, 33, (CANNON_SPIN_LIVE ? 'Cannon: roll in, turn with left and right, hold Space to charge, let go to fire.' : 'Cannon: roll in, aim with the arrows, hold Space to charge, let go to fire.'));
  L.sign(45, 28, 'Mystery powerups: you only see what it is once you grab it.');

  /* ---- sticky walls, bands, curved walls, free objects (x 31-47, y 39-56) ---- */
  const pillars: [number, '&' | '$', number | undefined][] = [[32, '&', 0.6], [36, '&', undefined], [40, '&', 1.3], [44, '$', undefined]];
  for (const [x, c, k] of pillars) {
    fill(x, x + 1, 40, 41, c);
    if (k !== undefined) for (const dx of [0, 1]) for (const dy of [0, 1]) L.pieceOpts[key(x + dx, 40 + dy)] = { k };
  }
  L.sign(32, 43, 'Sticky, light grip.');
  L.sign(36, 43, 'Sticky, normal grip.');
  L.sign(40, 43, 'Sticky, strong grip.');
  L.sign(44, 43, 'Slick sticky: a lighter hold you slide along.');
  L.sign(31, 39, 'Sticky walls hold on until you snap off. Elastic bands stretch and fling you back.');
  L.objects.push(
    /* a two-sided band sagging across, and a one-sided one against the bottom wall */
    { id: 'band2', kind: 'band', x: 31.5, y: 45, angle: 0, params: { path: [['M', 0, 0], ['C', 2.5, 1.4, 5.5, 1.4, 8, 0]] } },
    { id: 'band1', kind: 'band', x: 31.5, y: 55.25, angle: 0, w: 6, params: { side: 1, k: 1.5 } },
    /* free objects at angles */
    { id: 'pool', kind: 'water', x: 33, y: 48.25, angle: 20, w: 3, h: 1.6 },
    { id: 'kick', kind: 'kicker', x: 36.5, y: 48, angle: 0 },
    { id: 'belt', kind: 'conveyor', x: 40, y: 48, angle: 30, w: 4, h: 1.2, params: { speed: 1.75 } },
    { id: 'bmp1', kind: 'bumper', x: 33, y: 51, angle: 0 },
    { id: 'spr', kind: 'spring', x: 36.5, y: 51, angle: 210 },
    { id: 'bmp2', kind: 'bumper', x: 40, y: 51, angle: 0, params: { k: 1.4 } },
    { id: 'mag', kind: 'magnet', x: 42.5, y: 51, angle: 25, w: 2, h: 0.6 },
    { id: 'spk', kind: 'spike', x: 33, y: 53.6, angle: 0 },
    { id: 'ow', kind: 'gate', x: 36.5, y: 53.8, angle: 45, h: 2.5 },
    { id: 'fan', kind: 'fan', x: 40, y: 54, angle: 300, w: 4, h: 1.5 },
  );
  L.mid.objects.push({ id: 'bh', kind: 'blackhole', x: 48, y: 42.5, angle: 0, params: { k: 0.5, r: 2.5 } });
  /* curved walls (cad.ts): a ring room round the middle powerups, its doors left and right, and a rubber fender over it */
  set(47, 50, '%');
  L.drawn.push(
    { name: 'Ring room', kids: [{ prim: { k: 'ring', x: 48, y: 50.5, r: 3.3, t: 0.6 } }, { prim: { k: 'rect', x: 44.7, y: 50.5, w: 1.6, h: 2.4 } }, { prim: { k: 'rect', x: 51.3, y: 50.5, w: 1.6, h: 2.4 } }], op: 'sub', style: 'marble+bevel' },
    { name: 'Fender', prim: { k: 'arc', x: 48, y: 50.5, r: 5.2, t: 0.45, s: 200, a: 140 }, mat: 'rubber' },
  );
  L.sign(31, 47, 'Free objects at any angle: bumpers, a spike, a spring, a fan, a magnet, a one-way gate, a ramp, a belt and a pool.');
  L.sign(44, 45, 'Curved walls: a ring room with two doors under a rubber fender. The black hole pulls.');

  return L.build({
    id: 'lab-big',
    name: 'Lab: Big top-down',
    description: 'A big test map: lasers, motors, traps, things to push, switches, sticky walls, bands and curved walls, in zones with signs.',
    puMystery: true,
    tether: 'optional',
  });
}

const LAB_BIG: MapDef = buildBig();

/* ======================================================================================================== */
/* Lab: Gravity. 119 × 40, side view, gravity 11. The ground (y 36) runs base to base; an upper deck (y 20) above it.
   Left to right on the ground: the base, a pool to swim with a fan up to the deck, a sticky wall to climb, a slick one,
   a rubber floor, a band pit, a lift and a pendulum, a rope bridge over spikes, a see-saw, and the booster loop in the
   middle. On the deck: a ball pit, a spring up to a grind rail, crates for a button, a crumbling stretch,
   a flip zone under a ledge, a magnet ceiling, a cannon, a boost and a kicker, low gravity over the middle with a shelf,
   and a moving platform across the gap. */
function buildGravity(): MapDef {
  const W = 119, H = 40, FY = 36, DY = 20;
  const L = new Lab(W, H, '.');
  const { set, fill } = { set: L.set.bind(L), fill: L.fill.bind(L) };
  fill(0, W - 1, 0, 0, '#'); fill(0, 0, 0, H - 1, '#'); fill(0, W - 1, FY + 1, H - 1, '#');
  /* the deck, with gaps: the fan shaft, the sticky wall, the lift; open over the middle */
  fill(9, 55, DY, DY, '#');
  fill(12, 14, DY, DY, '.');
  fill(19, 20, DY, DY, '.');
  fill(27, 30, DY, DY, '.');

  /* ---- the base ---- */
  set(2, FY, 'R'); set(4, FY, 'r'); set(5, FY, 'r'); set(6, 30, 'r');
  fill(5, 7, 31, 31, '#');
  L.sign(7, FY, 'Red base. Gravity pieces all the way to the middle, on the ground and on the deck above.');

  /* ---- a pool to swim in, and a fan up the shaft to the deck ---- */
  fill(9, 15, FY, FY + 2, '?');
  L.sign(8, FY, 'Water: you swim. Up and down to swim, up at the surface to jump out.');
  L.objects.push({ id: 'fan', kind: 'fan', x: 13.5, y: 35.6, angle: 270, w: 17, h: 2.4, params: { k: 1.5 } });
  L.sign(16, FY, 'A fan blows up the shaft to the deck. Float up out of the pool.');

  /* ---- a sticky wall to climb, a slick one hanging from the deck, a rubber floor ---- */
  fill(18, 18, DY, 33, '&');
  for (let y = DY; y <= 33; y++) L.pieceOpts[key(18, y)] = { k: 1.3 };
  fill(24, 24, DY + 1, 31, '$');
  fill(20, 22, FY + 1, FY + 1, '=');
  L.sign(17, FY, 'Sticky wall, strong grip: jump at it and climb to the deck. Roll under it to go on.');
  L.sign(19, FY, 'Rubber floor ahead: it bounces you back up.');
  L.sign(23, 28, 'Slick sticky wall: you grip it, but slide down.');

  /* ---- a band pit: drop onto the band and it flings you up ---- */
  fill(23, 25, FY + 1, FY + 2, '.');
  L.objects.push({ id: 'pitband', kind: 'band', x: 23, y: 36.95, angle: 0, w: 3, params: { k: 1.5 } });
  L.sign(23, FY, 'An elastic band over a pit: drop onto it and it flings you up.');

  /* ---- a lift to the deck, and a pendulum ---- */
  L.tracks.push({ id: 'lift', pts: [[28.75, 36.8], [28.75, 20.2]], speed: 2 });
  L.objects.push({ id: 'lift', kind: 'platform', x: 28.75, y: 36.8, angle: 0, w: 3.5, h: 0.4, params: { track: 'lift' } });
  L.cts.push({ id: 'pend', kind: 'pendulum', x: 34.5, y: 27, angle: 90, body: { k: 'arm', len: 8.6, r: 1, t: 0.3 }, amp: 24, period: 3, crush: 'push' });
  L.sign(26, FY, 'A lift rides up to the deck and back. Stand on it.');
  L.sign(31, FY, 'The pendulum knocks you off your feet. Duck between swings.');

  /* ---- a rope bridge over spikes ---- */
  fill(39, 39, 34, FY, '#'); fill(40, 41, 33, FY, '#');
  fill(42, 47, FY, FY, '*');
  fill(48, 49, 33, FY, '#'); fill(50, 50, 34, FY, '#');
  L.cts.push({ id: 'bridge', kind: 'bridge', x: 42, y: 32.95, angle: 0, ex: 48, ey: 32.95, segs: 6, len: 0.95 });
  L.sign(38, FY, 'A rope bridge over spikes. It sags as you cross.');

  /* ---- a see-saw (high enough to roll under, clear of the step to jump past), and the booster loop in the middle ---- */
  /* (SEESAW_TIP_LIVE: no limits of its own, so it tips to 60°: the floor is out of its reach) */
  L.cts.push({ id: 'saw', kind: 'seesaw', x: 54, y: FY - 1.5, angle: 0, body: { k: 'bar', w: 3.6, h: 0.4 }, ...(SEESAW_TIP_LIVE ? {} : { lim: [-10, 10] as [number, number] }) });
  set(59, FY, 'q');
  L.sign(51, 33, 'A see-saw: hop on from the step and it tips under your weight. Bring a friend.');
  L.sign(55, 31, 'Loop-de-loop: the booster at the bottom sends you all the way round.');

  /* ---- the deck ---- */
  /* a ball pit in the corner of the deck (shared/pit.ts): 36 pit balls each side, held in by its rim */
  fill(9, 11, 16, 19, '°');
  L.sign(8, 19, 'A ball pit: drop in and burrow down, then jump or hold up to swim out.');
  L.sign(15, 19, 'The deck: a spring, crates, a crumbling floor, a flip zone, a magnet, a cannon and a kicker.');
  /* a spring up to a grind rail that curves down over the deck */
  L.objects.push(
    { id: 'spr', kind: 'spring', x: 17.6, y: 19.6, angle: 285, params: { k: 1.2 } },
    { id: 'rail', kind: 'rail', x: 12, y: 6, angle: 0, params: { path: [['M', 0, 0], ['C', 6, 0, 10, 4, 16, 4], ['L', 24, 5.5]] } },
    { id: 'wind', kind: 'fan', x: 36.5, y: 8, angle: 0, w: 8, h: 2 },
  );
  L.sign(18, 19, 'Spring: it throws you up to the grind rail. Land on it and slide. A fan at its end blows you on.');
  /* crates: push one onto the button and the door opens */
  set(23, 19, 'x');
  fill(26, 26, 13, 19, 'd');
  L.links.push({ button: [23, 19], targets: Array.from({ length: 7 }, (_, i) => [26, 13 + i] as P) });
  L.cts.push(
    { id: 'crate1', kind: 'crate', x: 21.5, y: 19.52, angle: 0, mass: 3 },
    { id: 'crate2', kind: 'crate', x: 16, y: 19.02, angle: 0, body: { k: 'bar', w: 1.96, h: 1.96 }, mass: 0.4 },
  );
  L.sign(22, 19, 'Push a crate onto the button and the door opens. Stack them to climb.');
  /* a crumbling stretch of deck */
  fill(32, 35, DY, DY, '÷');
  L.sign(31, 19, 'Crumbling floor: it cracks under you, then gives way. It grows back.');
  /* a flip zone under a ledge */
  fill(37, 44, 12, 12, '#');
  fill(38, 43, 13, 19, '|');
  L.sign(36, 19, 'Gravity flip: you fall up to the ledge. Press down to jump off it.');
  /* a magnet ceiling, a cannon under it */
  fill(46, 51, 13, 13, '+');
  set(49, 19, 'V');
  L.pieceOpts[key(49, 19)] = { dir: 7 };
  L.sign(45, 19, 'Magnet: jump up to hang from it. Press down to let go.');
  L.sign(48, 19, (CANNON_SPIN_LIVE ? 'Cannon: roll in, turn with left and right, hold Space to charge, let go to fire.' : 'Cannon: roll in, aim with the arrows, hold Space to charge, let go to fire.'));
  /* a boost, then a kicker at the deck's end */
  set(52, 19, 'o');
  set(54, 19, ',');
  L.sign(51, 19, 'Boost into the kicker and it throws you over the middle.');
  /* low gravity over the middle, a shelf with a powerup only a floaty jump reaches */
  fill(56, 62, 2, 19, ':');
  fill(57, 61, 8, 8, '#');
  set(59, 7, '%');
  L.sign(55, 19, 'Low gravity over the middle: jump much higher. Reach the shelf.');
  /* a moving platform across the gap over the loop */
  L.mid.tracks.push({ id: 'ferry', pts: [[57.25, DY + 0.2], [61.75, DY + 0.2]], speed: 1.5 });
  L.mid.objects.push({ id: 'ferry', kind: 'platform', x: 57.25, y: DY + 0.2, angle: 0, w: 2.5, h: 0.4, params: { track: 'ferry' } });

  return L.build({
    id: 'lab-gravity',
    name: 'Lab: Gravity',
    description: 'A gravity test map: swim, climb, ride a lift, cross a rope bridge, loop the loop, push crates, float and flip.',
    gravity: 11,
  });
}

const LAB_GRAVITY: MapDef = buildGravity();

/* ======================================================================================================== */
/* Lab: Layers. 72 × 44, top-down, four layers.
     Ground: the bases, a road down the middle passing under the bridge (a tunnel), and on it hazards and
             contraptions (they only work on the ground): a timed laser, a turnstile, a spinner, spike traps, a saw,
             crates, blocks of each wall material and movable blocks and shapes.
     Upper floor (layer 1): a bridge from each base over the road, up stairs going east (west on blue's side); rooms
             over the top and bottom corners, up stairs going north and south; stairs down going west, east, north and
             south back to the ground.
     Top floor (layer 2): a deck over the middle with a boost, up stairs from the bridge going north; stairs down
             going west to the bridge, and a portal down to the base.
     Basement (layer 3, a plane: its own space, under the ground in spirit): a tunnel between the bases, reached by a
             portal in each base, with portals up to the road.
   (The ground is always the lowest layer and contraptions run only there, so the basement is a plane you reach by
   portal rather than by stairs down.) */
function buildLayers(): MapDef {
  const W = 72, H = 44;
  const G = new Lab(W, H);
  const grid = (c: string) => Array.from({ length: H }, () => Array<string>(W).fill(c));
  const up = grid('#'), top = grid('#'), cellar = grid('#');
  /* each layer's left half is drawn here, then mirrored like the ground */
  const mirrorLayer = (g: string[][]) => mirrorHalf(g.map((r) => r.slice(0, W / 2).join('')), { rotate: false }).tiles;
  const fillOn = (g: string[][], x0: number, x1: number, y0: number, y1: number, c: string) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c; };
  const layerSigns: Record<string, string>[] = [{}, {}, {}];
  const signOn = (l: number, g: string[][], x: number, y: number, t: string) => {
    if (g[y][x] !== '.') throw new Error(`lab layers: sign on layer ${l} at ${x},${y} is on "${g[y][x]}"`);
    layerSigns[l - 1][key(x, y)] = t;
    layerSigns[l - 1][key(W - 1 - x, y)] = swapWords(t);
  };

  /* ---- ground ---- */
  G.fill(1, W - 2, 1, H - 2, '.');
  /* the road down the middle (x 30-41), between banks open at the top, middle and bottom */
  for (let y = 1; y <= H - 2; y++) if (!(y >= 3 && y <= 6) && !(y >= 19 && y <= 24) && !(y >= 37 && y <= 40)) G.set(29, y, '#');
  /* the base: flag, spawns, a red boost */
  G.set(3, 21, 'R');
  for (const [x, y] of [[5, 18], [5, 25], [7, 21]] as P[]) G.set(x, y, 'r');
  G.set(9, 14, 'm');
  G.sign(6, 21, 'Red base. Stairs up to the bridge to the east; a portal to the basement below.');
  /* stairs up, going east, onto the bridge (the walls beside them bring you on square) */
  for (const y of [21, 22]) G.set(12, y, '}');
  G.fill(11, 12, 20, 20, '#'); G.fill(11, 12, 23, 23, '#');
  G.sign(10, 22, 'Stairs up: roll east across them onto the bridge. Come back west to go down.');
  /* stairs up going north to the room over the top corner, and going south to the one over the bottom corner */
  G.set(6, 9, '!'); G.set(7, 9, '!');
  G.fill(5, 5, 8, 9, '#'); G.fill(8, 8, 8, 9, '#');
  G.sign(6, 11, 'Stairs up, going north, to the room over this corner.');
  G.set(6, 34, ';'); G.set(7, 34, ';');
  G.fill(5, 5, 34, 35, '#'); G.fill(8, 8, 34, 35, '#');
  G.sign(6, 32, 'Stairs up, going south, to the room over this corner.');
  /* portals: to the basement, and the top floor's way down */
  G.set(3, 28, 'p');
  G.sign(4, 28, 'Portal to the basement: a tunnel to the other base.');
  G.set(9, 30, 'p');
  G.sign(10, 30, 'Portal up to the top floor over the middle.');
  /* hazards and contraptions on the ground, between the base and the road */
  G.set(15, 2, '¦'); G.traps[key(15, 2)] = { dir: 2, mode: 'timed', on: 1.5, off: 2.5 };
  G.set(15, 8, '#');
  for (let x = 16; x <= 19; x++) { G.set(x, 38, '¨'); G.traps[key(x, 38)] = { phase: (x - 16) * 0.4 }; }
  G.set(22, 30, '¤'); G.traps[key(22, 30)] = { r: 1.5, spin: 80 };
  G.cts.push(
    { id: 'spin', kind: 'spinner', x: 21, y: 12, angle: 0, body: { k: 'bar', w: 5, h: 0.5, ox: 1 }, speed: 65 },
    { id: 'turn', kind: 'turnstile', x: 23.5, y: 4.5, angle: 0, body: { k: 'cross', w: 3.6, h: 0.35 } },
    { id: 'crate', kind: 'crate', x: 18.5, y: 27.5, angle: 15 },
    { id: 'crate2', kind: 'crate', x: 24.5, y: 35.5, angle: 0, body: { k: 'bar', w: 1.96, h: 1.96 }, mass: 0.4 },
  );
  G.sign(13, 5, 'Ground: hazards and contraptions only work down here. A timed laser, a turnstile and a spinner.');
  G.sign(13, 36, 'Spike traps and a saw on the ground, and crates to shove.');
  /* wall materials as free blocks (plain, rubber, cushion, sticky, slick, ice), and movable ones to shove: blocks light,
     normal and heavy, and a movable drawn shape */
  ([undefined, 'rubber', 'cushion', 'sticky', 'slick', 'ice'] as const).forEach((mat, i) => G.objects.push({ id: `mat${i}`, kind: 'block', x: 14.5 + i * 2.4, y: 17, angle: 0, w: 1.6, h: 1, ...(mat ? { params: { mat } } : {}) }));
  ([1, 2, 3] as const).forEach((mov, i) => G.objects.push({ id: `mov${i}`, kind: 'block', x: 15.5 + i * 2.5, y: 24.5, angle: 0, w: 1.2, h: 1.2, params: { mov } }));
  G.drawn.push({ name: 'Movable shape', prim: { k: 'tri', x: 23.5, y: 24.5, r: 0.8 }, mov: 2 }, { name: 'Movable shape', prim: { k: 'tri', x: W - 23.5, y: 24.5, r: 0.8 }, mov: 2 });
  G.sign(13, 16, 'Wall materials, left to right: plain, rubber, cushion, sticky, slick, ice. Roll into each.');
  G.sign(13, 24, 'Movable blocks, light, normal and heavy, and a movable shape. Shove them.');
  for (const [x, y, c] of [[22, 18, '3'], [23, 18, '1'], [22, 19, '9'], [23, 19, '7'], [26, 18, '#'], [26, 19, '#']] as const) {
    G.set(x, y, c);
    G.wallMat[key(x, y)] = 'metal';
  }
  G.objects.push({ id: 'anvil', kind: 'anvil', x: 17.5, y: 19.5, angle: 0 });
  G.sign(13, 20, 'Metal: corners and a wall that clank and barely bounce, and a heavy anvil. Shove it.');
  /* the road, under the bridge: a tunnel */
  G.sign(31, 15, 'The road runs on under the bridge: a tunnel. Balls on the bridge pass over you.');
  G.set(34, 10, 'o'); G.set(34, 33, 'o');
  G.set(33, 27, 'p');

  /* ---- upper floor ---- */
  /* the bridge: from the stair at x 12 to the middle, rows 21-23 (three wide, so two balls pass), with a boost */
  fillOn(up, 12, 35, 21, 23, '.');
  up[21][26] = 'o';
  signOn(1, up, 14, 21, 'Upper floor: the bridge. The road runs under you.');
  /* stairs up from the bridge to the top floor, going north */
  up[20][33] = '!'; up[20][34] = '!';
  signOn(1, up, 32, 21, 'Stairs up, going north, to the top floor.');
  /* Every stair is a chute: on both layers its cells have wall on either side, and the way runs on a tile past it, so a
     ball crosses the stair's middle line square (it always fits on the other layer) and never into a dead end. */
  /* the bridge's stair up runs on a tile back over the base (row 21-22, x 11) */
  fillOn(up, 11, 11, 21, 22, '.');
  /* past the stair up to the top floor, a tile on (row 19) */
  fillOn(up, 33, 34, 19, 19, '.');
  /* where the top floor's stairs down land: a chute (x 29-31, rows 15-16) and a way down to the bridge (x 27-28, two
     wide so balls pass) */
  fillOn(up, 27, 31, 15, 16, '.'); fillOn(up, 27, 28, 17, 20, '.');
  /* the room over the top corner (rows 3-9): stairs up into it from the north stairs (chute x 6-7, rows 9-10); stairs
     down going west (x 2, a tile on at x 1) and going north (x 10-11 at row 2, a tile on at row 1) */
  fillOn(up, 3, 12, 3, 8, '.');
  fillOn(up, 6, 7, 9, 10, '.');
  fillOn(up, 2, 2, 4, 6, '«'); fillOn(up, 1, 1, 4, 6, '.');
  up[2][10] = '¯'; up[2][11] = '¯'; fillOn(up, 10, 11, 1, 1, '.');
  up[5][7] = 'o';
  signOn(1, up, 9, 8, 'A room over the corner. Stairs down to the west and to the north, back to the ground.');
  /* the room over the bottom corner (rows 35-40): the south stairs' chute (x 6-7, rows 33-34); stairs down going east
     (x 13, a tile on at x 14) and going south (x 10-11 at row 41, a tile on at row 42) */
  fillOn(up, 2, 12, 35, 40, '.');
  fillOn(up, 6, 7, 33, 34, '.');
  fillOn(up, 13, 13, 37, 39, '»'); fillOn(up, 14, 14, 37, 39, '.');
  up[41][10] = '¸'; up[41][11] = '¸'; fillOn(up, 10, 11, 42, 42, '.');
  up[38][7] = 'o';
  signOn(1, up, 9, 36, 'Stairs down to the east and to the south, back to the ground.');

  /* ---- top floor: a deck over the middle (rows 14-17). The stair up from the bridge comes in at x 33-34 (row 20, a
     tile on at row 19) through a one-way wall (row 18): you go up that way and come down by the stairs going west
     (rows 15-16) or the portal, so nobody stops short of a stair's line on the way down ---- */
  fillOn(top, 31, 35, 14, 17, '.');
  fillOn(top, 33, 34, 18, 18, 'N'); fillOn(top, 33, 34, 19, 20, '.');
  top[15][34] = 'o';
  top[15][30] = '«'; top[16][30] = '«'; fillOn(top, 29, 29, 15, 16, '.');
  top[14][32] = 'p';
  signOn(2, top, 32, 17, 'Top floor. Stairs down to the west lead to the bridge; the portal takes you home.');

  /* ---- basement: a plane, a tunnel between the bases ---- */
  fillOn(cellar, 2, 35, 26, 30, '.');
  for (const x of [12, 20]) { cellar[26][x] = '#'; cellar[27][x] = '#'; cellar[30][x] = '#'; }
  cellar[28][16] = '*'; cellar[29][24] = '*';
  cellar[28][34] = 'p';
  cellar[28][3] = 'p';
  cellar[27][9] = 'o';
  /* (no powerup orbs on this map: a Blink by a stair can drop a ball past its line, where it doesn't change layer, and
     bots don't find their way back from there; the Sandbox's panel gives any powerup to try) */
  signOn(3, cellar, 5, 28, 'The basement: a tunnel to the other base. The portal in the middle goes up to the road.');

  /* Beside every stair, on both its layers, a tile is open: a ball pressed against a chute's side sits a hair into the
     wall (the physics' slop), and the stair only moves it where the whole ball fits, so with the same wall on both
     layers it rolled across the line and stayed. One open tile each side on both layers gives that hair room. */
  {
    const grids = [G.g, up, top];
    const STEP: Record<string, [number, number, number]> = { '}': [1, 0, 1], '{': [-1, 0, 1], '!': [0, -1, 1], ';': [0, 1, 1], '»': [1, 0, -1], '«': [-1, 0, -1], '¯': [0, -1, -1], '¸': [0, 1, -1] };
    const open = (l: number, x: number, y: number) => { if (x >= 1 && y >= 1 && x < W / 2 && y < H - 1 && grids[l][y][x] === '#') grids[l][y][x] = '.'; };
    grids.forEach((g, l) => g.forEach((row, y) => row.forEach((c, x) => {
      const st = STEP[c];
      const to = st && x < W / 2 ? l + st[2] : -1;
      if (to < 0 || to >= grids.length) return;
      for (const k of [-1, 1]) for (const ll of [l, to]) open(ll, x + k * st[1], y + k * st[0]);
    })));
  }

  const def = G.build({
    id: 'lab-layers',
    name: 'Lab: Layers',
    description: 'A test map on four layers: a bridge over a tunnel, rooms upstairs, a top floor and a basement, with stairs every way.',
  });
  const c = (x: number, y: number, l = 0) => (l ? ([x, y, l] as unknown as P) : ([x, y] as P));
  const m = (x: number) => W - 1 - x;
  def.layers = [
    { kind: 'floor', name: 'Upper floor', tiles: mirrorLayer(up), signs: layerSigns[0] },
    { kind: 'floor', name: 'Top floor', tiles: mirrorLayer(top), signs: layerSigns[1] },
    { kind: 'plane', name: 'Basement', tiles: mirrorLayer(cellar), signs: layerSigns[2] },
  ];
  def.portals = [
    /* each base down to the basement */
    [c(3, 28), c(3, 28, 3)], [c(m(3), 28), c(m(3), 28, 3)],
    /* the basement's middle up to the road */
    [c(34, 28, 3), c(33, 27)], [c(m(34), 28, 3), c(m(33), 27)],
    /* the top floor's portal down to the base */
    [c(32, 14, 2), c(9, 30)], [c(m(32), 14, 2), c(m(9), 30)],
  ];
  return def;
}

const LAB_LAYERS: MapDef = buildLayers();

/* (and the Phase 3 maps: Sitter, rotating orbs, Nimble movement, checkpoint picking; maps/phase3.ts) */
/* (and the abilities' showcases: Grapple cave, Thruster course, Arrows arena; maps/abilities.ts) */
/* (and Lab: Item pads, maps/items.ts) */
export const LAB_MAPS: MapDef[] = [LAB_BIG, LAB_GRAVITY, LAB_LAYERS, ...PHASE3_MAPS, ...ITEM_MAPS, ...ABILITY_MAPS, ...(ARROWS_TILT_LIVE ? [LAB_TILT] : []), ...(MAP_ART_ON ? [LAB_ART] : [])];
/* (no prototype, as lazy.ts lazyRecord: `constructor` is no map) */
export const LAB_BY_ID: Record<string, MapDef> = Object.assign(Object.create(null), Object.fromEntries(LAB_MAPS.map((m) => [m.id, m])));
