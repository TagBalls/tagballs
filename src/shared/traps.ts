/* The hazards pack: lasers, spike traps, saw blades, crushers, crumbling floors, and the things that ride tracks
 (moving platforms and moving floors). Shared by the server, prediction, the renderer and the bots.

 Tiles (their settings in MapDef.traps by "x,y", TrapOpt below; a layer has its own):
   ¦  laser emitter: a wall block that fires a beam its way (dir) until the beam meets a wall
   ¨  spike trap: floor that is safe while its spikes are down, and pops you while they're up
   ¤  saw blade: spins round the tile (its orbit), or rides a track
   ¬  crusher: a block that slams out `len` tiles its way (dir), holds, and pulls back, on a timer
   ÷  crumbling floor: cracks when a ball rolls onto it, breaks into a hole, then grows back
   z  shock floor (constants.ts SHOCK_TILE), with settings: on and off on a timer (shock, off, shock), charging up over
      its warning before each shock, stunning (as a plain one always does) or popping the balls on it while it's on.
      One with no settings is the plain always-on stun floor (physics.ts powerTicks) and isn't a hazard here.
 Free objects (shared/objects.ts kinds laser, trap, saw, crusher, platform, mfloor) are the same things at any point,
 angle and size; their settings are their params, with the same names. Platforms (solid; they carry balls standing on
 them on a gravity map, and push like a moving wall on a top-down one) and moving floors (a patch that carries the
 balls on it, top-down) are objects only. Saws, lasers, platforms and moving floors can ride a track (movers.ts).

 Determinism: every hazard's state is a pure function of the tick and the map, or of the tick and its feature's state
 (map.ts features 'laser', 'trap', 'crumble', 'track'), which rides the 'feat' events the room already sends for gates
 and buttons: a wired laser or trap (s: its button held, u: the tick that changed), a triggered trap or a crumbling
 floor (s: 1 once set off, u: the tick it was), a wired track (movers.ts trackClock). Nothing new goes on the wire;
 old maps have none of it and play exactly as before (no features, no bodies, no extra work).

 Timings in TrapOpt are seconds; the game reads them in ticks (TICK_RATE).

 This module has no physics engine in it (map.ts imports it, and the site's first load shouldn't carry planck): the
 hazards' bodies in a physics world are shared/trapWorld.ts. */
import { SHOCK_TILE, TICK_RATE } from './constants';
import { charAt, isDiagChar, isSolidChar, type Feature, type FeatureType, type MapDef, type ParsedMap } from './map';
import type { MapObject } from './objects';
import { CRUSH_DEPTH, TRACK_SPEED, circleBoxDepth, cleanTracks, resolveTrack, riderAt, unitOf, type FeatS, type RTrack } from './movers';
import { SPIKE_SWITCH_LIVE } from './spikeSwitchLive';
import { SPIKE_HIT, SPIKE_TILE_CHARS, buildSpikes, colorStage, spikeBlockHit, spikeColor, type SpikeSys } from './spikeBlocks';

export const LASER_CHAR = '¦', TRAP_CHAR = '¨', SAW_CHAR = '¤', CRUSHER_CHAR = '¬', CRUMBLE_CHAR = '÷';
export const TRAP_TILE_CHARS = LASER_CHAR + TRAP_CHAR + SAW_CHAR + CRUSHER_CHAR + CRUMBLE_CHAR + SHOCK_TILE + (SPIKE_SWITCH_LIVE ? SPIKE_TILE_CHARS : '');
/* the hazards' free-object kinds (objects.ts OBJ_KINDS) */
export const TRAP_OBJ_KINDS = ['laser', 'trap', 'saw', 'crusher', 'platform', 'mfloor'] as const;
type TrapObjKind = (typeof TRAP_OBJ_KINDS)[number];
/* what pops a ball, as the 'pop' event's cause says */
type TrapCause = 'laser' | 'trap' | 'saw' | 'crush' | 'fall' | 'spike' | 'shock';

/* (switch: follows the spike blocks' on/off state, shared/spikeBlocks.ts, on while its color `col` is out) */
export type LaserMode = 'on' | 'timed' | 'wired' | 'spin' | 'switch';
export type TrapMode = 'timed' | 'triggered' | 'wired' | 'switch';
/* A hazard's settings (MapDef.traps by "x,y" for tiles, a free object's params). Seconds unless it says. */
export interface TrapOpt {
  /* tiles: the way it faces, in eighths of a turn from → clockwise (laser: missing = →; crusher: missing = ↓) */
  dir?: number;
  /* laser: 'on' (always, the default), 'timed', 'wired' (a button), 'spin'. Spike trap: 'timed' (the default),
     'triggered' (stepping on it sets it off), 'wired'. Yellow spike block: 'timed', 'wired' (spikeBlocks.ts). Press
     switch: 'hit' (a hard hit from any side presses it) */
  mode?: LaserMode | TrapMode | 'hit';
  /* timed lasers and traps: seconds on (a trap: spikes up) and off (down); phase: seconds into the cycle at tick 0;
     warn: the flicker (laser) or the spikes peeking (trap) before it turns on; a triggered trap's delay; a crumbling
     floor's crack time. Crushers: off is the rest, on the hold out; slam and back the moves out and in. Crumbling
     floor: off is how long it stays broken (-1: for good), regrow how long it takes to grow back. */
  on?: number;
  off?: number;
  phase?: number;
  warn?: number;
  slam?: number;
  back?: number;
  regrow?: number;
  /* laser: degrees a second it turns (spin mode; below 0 anticlockwise). Saw: degrees a second round its orbit */
  spin?: number;
  /* laser: team-coloured, popping only the other team (1 red, 2 blue, 3 green, 4 gold; missing: everyone, in hazard red) */
  team?: number;
  /* 'switch' mode: the spike color it follows (1 blue, 2 green; missing: blue) */
  col?: number;
  /* wired: the button turns it on while held (laser; a trap: retracts it while held). Missing: a button turns a laser
     off and a trap's spikes up while held. */
  inv?: boolean;
  /* saw: its orbit's radius in tiles (0: spins in place); size: the blade's radius */
  r?: number;
  size?: number;
  /* crusher: how far it slams, in tiles */
  len?: number;
  /* crumbling floor: only flag carriers break it; single: only the tile stepped on breaks (missing: the whole
     connected patch of crumbling floor) */
  carrier?: boolean;
  single?: boolean;
  /* crumbling floor on a gravity map: a brittle platform (a thin slab that only a ball on its top sets off, back only
     once its space is clear, whole again at a round's or a lone run's start; room feature grav-brittle) */
  brittle?: boolean;
  /* rides a track (movers.ts Track id), starting this share (0 to 1) of the way along it; rev: starting off backward;
     spd: its own speed in tiles a second (missing: the track's). Several can ride one track. */
  track?: string;
  at?: number;
  rev?: boolean;
  spd?: number;
  /* shock floor: pops the balls on it while it's on (missing: stuns them) */
  pop?: boolean;
}
const LASER_MODES: readonly LaserMode[] = ['on', 'timed', 'wired', 'spin', ...(SPIKE_SWITCH_LIVE ? ['switch' as const] : [])];
const TRAP_MODES: readonly TrapMode[] = ['timed', 'triggered', 'wired', ...(SPIKE_SWITCH_LIVE ? ['switch' as const] : [])];
/* the defaults, in seconds (and tiles, degrees a second) */
export const TRAP_DEFAULTS = {
  laser: { on: 2, off: 2, phase: 0, warn: 0.5, spin: 60 },
  /* (delay: a triggered trap's warning, unless it sets its own) */
  trap: { on: 1.2, off: 2, phase: 0, warn: 0.6, delay: 0.9 },
  saw: { r: 1.5, spin: 90, size: 0.45 },
  crusher: { len: 2, off: 1.5, slam: 0.3, on: 0.6, back: 0.9, phase: 0 },
  crumble: { warn: 0.6, off: 3, regrow: 0.8 },
  /* a brittle platform's: Breaks after (warn) and Returns after (off + the crumbling floor's regrow) */
  brittle: { warn: 0.8, back: 3 },
  /* (warn: the charge-up before each shock) */
  shock: { on: 2, off: 2, phase: 0, warn: 1 },
} as const;
/* how far a spinning laser's beam reaches, at most (tiles) */
const SPIN_REACH = 10;
const LASER_HIT = 0.04;
/* a spike trap pops a ball this deep in its square (inset by TRAP_INSET), and retracts in TRAP_RETRACT ticks; a
   triggered one can go again TRAP_REARM ticks after that */
const TRAP_INSET = 0.1, TRAP_DEEP = 0.15;
const TRAP_RETRACT = 12, TRAP_REARM = 18;
/* a saw's touch: its blade's radius minus this */
export const SAW_GRACE = 0.05;
/* crushers: their fastest slam (tiles a second at its quickest) and pull back */
const CRUSH_SLAM_MAX = 15, CRUSH_BACK_MAX = 15;

/* ---------- settings as saved ---------- */

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const secs = (v: unknown, lo: number, hi: number) => (fin(v) ? Math.round(Math.max(lo, Math.min(hi, v)) * 20) / 20 : undefined);
/* One hazard's settings as saved: known keys only, numbers in range. */
function cleanTrapOpt(q: unknown): TrapOpt | undefined {
  if (!q || typeof q !== 'object') return undefined;
  const o = q as Record<string, unknown>;
  const e: TrapOpt = {};
  if (Number.isInteger(o.dir) && (o.dir as number) >= 0 && (o.dir as number) < 8) e.dir = o.dir as number;
  if (typeof o.mode === 'string' && ((LASER_MODES as readonly string[]).includes(o.mode) || (TRAP_MODES as readonly string[]).includes(o.mode) || o.mode === 'hit')) e.mode = o.mode as TrapOpt['mode'];
  for (const k of ['on', 'phase', 'warn', 'slam', 'back'] as const) {
    const v = secs(o[k], 0, 30);
    if (v !== undefined) e[k] = v;
  }
  /* off may be -1 (a crumbling floor that never grows back) */
  if (fin(o.off)) e.off = o.off < 0 ? -1 : secs(o.off, 0, 30);
  const rg = secs(o.regrow, 0, 30);
  if (rg !== undefined) e.regrow = rg;
  if (fin(o.spin)) e.spin = Math.round(Math.max(-720, Math.min(720, o.spin)));
  if (o.team === 1 || o.team === 2 || (SPIKE_SWITCH_LIVE && (o.team === 3 || o.team === 4))) e.team = o.team;
  if (SPIKE_SWITCH_LIVE && (o.col === 1 || o.col === 2)) e.col = o.col;
  if (o.inv === true) e.inv = true;
  if (fin(o.r)) e.r = Math.round(Math.max(0, Math.min(8, o.r)) * 64) / 64;
  if (fin(o.size)) e.size = Math.round(Math.max(0.2, Math.min(1.5, o.size)) * 64) / 64;
  if (Number.isInteger(o.len) && (o.len as number) >= 1 && (o.len as number) <= 8) e.len = o.len as number;
  else if (fin(o.len)) e.len = Math.round(Math.max(0.25, Math.min(8, o.len)) * 4) / 4;
  if (o.carrier === true) e.carrier = true;
  if (o.single === true) e.single = true;
  if (o.brittle === true) e.brittle = true;
  if (typeof o.track === 'string' && /^[a-z0-9]{1,12}$/i.test(o.track)) e.track = o.track;
  if (fin(o.at)) e.at = Math.round(Math.max(0, Math.min(1, o.at)) * 1000) / 1000;
  if (o.rev === true) e.rev = true;
  if (o.pop === true) e.pop = true;
  if (fin(o.spd)) e.spd = Math.round(Math.max(TRACK_SPEED.lo, Math.min(TRACK_SPEED.hi, o.spd)) * 100) / 100;
  return Object.keys(e).length ? e : undefined;
}
/* MapDef.traps as saved */
export function cleanTraps(v: unknown): Record<string, TrapOpt> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, TrapOpt> = {};
  for (const [k, o] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{1,4},\d{1,4}$/.test(k)) continue;
    const e = cleanTrapOpt(o);
    if (e) out[k] = e;
  }
  return Object.keys(out).length ? out : undefined;
}
/* a hazard object's params as saved (objects.ts cleanParams): the same settings, minus dir (an object has an angle) */
export function cleanTrapParams(q: unknown): Record<string, number | string | boolean> | undefined {
  const e = cleanTrapOpt(q);
  if (!e) return undefined;
  delete e.dir;
  return Object.keys(e).length ? (e as Record<string, number | string | boolean>) : undefined;
}
/* A server's cleaned map (`out`) with the hazard settings and tracks of the map it came from (`src`). */
export function withTraps(src: Pick<MapDef, 'traps' | 'tracks' | 'tiles' | 'layers'>, out: MapDef): MapDef {
  const traps = cleanTraps(src?.traps);
  if (traps) out.traps = traps;
  const h = out.tiles?.length ?? 0, w = Math.max(0, ...(out.tiles ?? []).map((r) => r.length));
  const tracks = cleanTracks(src?.tracks, w, h, Array.isArray(out.layers) ? out.layers.length : 0);
  if (tracks) out.tracks = tracks;
  return out;
}

/* ---------- resolved ---------- */

type Ticks = number;
const T = (s: number) => Math.round(s * TICK_RATE);
interface RBase {
  /* its index in its own list */
  n: number;
  l: number;
  /* its point (a tile's middle) and the way it faces */
  x: number;
  y: number;
  ux: number;
  uy: number;
  o: TrapOpt;
  /* its feature (wired, triggered), its free object (index into the map's objects), its tile cell (y * w + x) */
  feat?: number;
  obj?: number;
  cell?: number;
  /* riding a track: its start share, way and own speed (movers.ts riderAt) */
  track?: RTrack;
  at: number;
  rev?: boolean;
  spd?: number;
}
export interface RLaser extends RBase {
  mode: LaserMode;
  on: Ticks; off: Ticks; phase: Ticks; warn: Ticks;
  /* degrees, and degrees a second (spin) */
  angle: number;
  spin: number;
  team: number;
  inv: boolean;
  /* how far out of its point the beam starts (a tile: the tile's edge, which needs a nudge into the next cell) */
  start: number;
  /* a still beam's length, found once */
  len?: number;
  wired?: boolean;
  /* 'switch' mode: the map's on/off state */
  sw?: SpikeSys;
}
export interface RTrap extends RBase {
  mode: TrapMode;
  on: Ticks; off: Ticks; phase: Ticks; warn: Ticks;
  inv: boolean;
  hw: number; hh: number;
  wired?: boolean;
  sw?: SpikeSys;
}
export interface RSaw extends RBase {
  r: number;
  orbit: number;
  spin: number;
  phase: Ticks;
}
/* crushers, platforms and moving floors: a box w long (along u) and h across, at the pose of its tick */
export interface RMover extends RBase {
  kind: 'crusher' | 'platform' | 'mfloor';
  hw: number; hh: number;
  solid: boolean;
  /* crushers: how far, and the cycle: rest, slam, hold, back (ticks) */
  len: number;
  rest: Ticks; slam: Ticks; hold: Ticks; back: Ticks; phase: Ticks;
}
/* a shock floor tile with settings: always on, or on a timer; pop: pops instead of stunning */
export interface RShock {
  n: number;
  l: number;
  x: number;
  y: number;
  timed: boolean;
  on: Ticks; off: Ticks; phase: Ticks; warn: Ticks;
  pop: boolean;
}
export interface RCrumble {
  n: number;
  l: number;
  feat: number;
  /* its tiles, y * w + x */
  cells: number[];
  warn: Ticks; off: Ticks; regrow: Ticks;
  carrier: boolean;
  /* a brittle platform (TrapOpt.brittle; drawn as a thin slab on a gravity map) */
  brittle: boolean;
}
export interface TrapIx {
  w: number;
  h: number;
  gravity: boolean;
  lasers: RLaser[];
  traps: RTrap[];
  saws: RSaw[];
  movers: RMover[];
  crumbles: RCrumble[];
  shocks: RShock[];
  tracks: RTrack[];
  /* the crumbling floor patch of each tile: l * w * h + y * w + x → index into crumbles */
  crumbleAt: Map<number, number>;
  /* the shock floor with settings on each tile, the same way */
  shockAt: Map<number, number>;
  /* the features it added (feature index → what it is) */
  byFeat: Map<number, { kind: 'laser' | 'trap' | 'crumble' | 'track'; n: number }>;
  /* spike blocks and on/off switches (shared/spikeBlocks.ts), when the map has any */
  spk?: SpikeSys | null;
}
/* the map's hazards (a multi-layer map's are on its ground view) */
export const trapsOf = (m: ParsedMap | null | undefined): TrapIx | null => (m ? (m.layers?.[0] ?? m).trapIx ?? null : null);

/* A tile view's crumbling floor patches (parseMap calls this for each layer's grid; `add` makes a feature): each a
   connected patch, or each tile on its own (single). */
export function crumbleFeatures(def: Pick<MapDef, 'traps'>, grid: string[][], w: number, h: number, add: (type: FeatureType, x: number, y: number, extra: Partial<Feature>) => Feature) {
  const seen = new Uint8Array(w * h);
  const single = (x: number, y: number) => !!def.traps?.[`${x},${y}`]?.single;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (grid[y][x] !== CRUMBLE_CHAR || seen[y * w + x]) continue;
    const cells: number[] = [];
    const q = [y * w + x];
    seen[q[0]] = 1;
    while (q.length) {
      const k = q.pop()!;
      cells.push(k);
      const cx = k % w, cy = (k / w) | 0;
      if (single(cx, cy)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[ny * w + nx] || grid[ny][nx] !== CRUMBLE_CHAR || single(nx, ny)) continue;
        seen[ny * w + nx] = 1;
        q.push(ny * w + nx);
      }
    }
    cells.sort((a, b) => a - b);
    add('crumble', cells[0] % w, (cells[0] / w) | 0, { cells });
  }
}

/* The map's hazards, once per parse (map.ts parseMap, at the top level): every layer's hazard tiles, the hazard
   objects and the tracks. New features (hazard objects, tracks) are added after every other one, then linked to
   buttons. Null when the map has none (an old map: nothing changes). */
export function buildTraps(def: MapDef, views: ParsedMap[], features: Feature[], objs: readonly MapObject[], w: number, h: number,
  addFeat: (type: FeatureType, x: number, y: number, l: number, extra?: Partial<Feature>) => Feature): TrapIx | null {
  /* (a shock floor counts only with settings: a plain one is the always-on stun floor, as before) */
  const shockSet = (l: number, x: number, y: number) => !!(l ? def.layers?.[l - 1]?.traps : def.traps)?.[`${x},${y}`];
  const hasTile = views.some((v, l) => v.grid.some((row, y) => row.some((c, x) => TRAP_TILE_CHARS.includes(c) && (c !== SHOCK_TILE || shockSet(l, x, y)))));
  const myObjs = objs.map((o, i) => [o, i] as const).filter(([o]) => (TRAP_OBJ_KINDS as readonly string[]).includes(o.kind));
  const rawTracks = cleanTracks(def.tracks, w, h, Array.isArray(def.layers) ? def.layers.length : 0) ?? [];
  if (!hasTile && !myObjs.length && !rawTracks.length) return null;
  const ix: TrapIx = { w, h, gravity: !!def.gravity, lasers: [], traps: [], saws: [], movers: [], crumbles: [], shocks: [], tracks: [], crumbleAt: new Map(), shockAt: new Map(), byFeat: new Map() };
  const tracks = rawTracks.map((t, i) => resolveTrack(t, i));
  const byId = new Map(tracks.map((t) => [t.id, t]));
  ix.tracks = tracks;
  const optsOf = (l: number, x: number, y: number): TrapOpt => {
    const rec = l ? def.layers?.[l - 1]?.traps : def.traps;
    return cleanTrapOpt(rec?.[`${x},${y}`]) ?? {};
  };
  const ride = (o: TrapOpt) => (o.track ? byId.get(o.track) : undefined);
  const laser = (b: Omit<RBase, 'n'>, deg: number, start: number): RLaser => {
    const o = b.o, D = TRAP_DEFAULTS.laser;
    const mode = (LASER_MODES as readonly string[]).includes(o.mode as string) ? (o.mode as LaserMode) : 'on';
    const on = Math.max(1, T(o.on ?? D.on)), off = Math.max(1, T(o.off ?? D.off));
    return { ...b, n: ix.lasers.length, mode, on, off, phase: T(o.phase ?? D.phase), warn: Math.min(off, T(o.warn ?? D.warn)), angle: deg, spin: o.spin ?? D.spin, team: o.team ?? 0, inv: !!o.inv, start };
  };
  const trap = (b: Omit<RBase, 'n'>, hw: number, hh: number): RTrap => {
    const o = b.o, D = TRAP_DEFAULTS.trap;
    const mode = (TRAP_MODES as readonly string[]).includes(o.mode as string) ? (o.mode as TrapMode) : 'timed';
    return { ...b, n: ix.traps.length, mode, on: Math.max(1, T(o.on ?? D.on)), off: Math.max(0, T(o.off ?? D.off)), phase: T(o.phase ?? D.phase), warn: T(o.warn ?? (mode === 'triggered' ? D.delay : D.warn)), inv: !!o.inv, hw, hh };
  };
  const saw = (b: Omit<RBase, 'n'>): RSaw => {
    const o = b.o, D = TRAP_DEFAULTS.saw;
    return { ...b, n: ix.saws.length, r: o.size ?? D.size, orbit: b.track ? 0 : o.r ?? D.r, spin: o.spin ?? D.spin, phase: T(o.phase ?? 0) };
  };
  const mover = (b: Omit<RBase, 'n'>, kind: RMover['kind'], hw: number, hh: number): RMover => {
    const o = b.o, D = TRAP_DEFAULTS.crusher;
    const len = kind === 'crusher' ? o.len ?? D.len : 0;
    /* (a crusher's quickest slam: its peak speed, 2 len / slam with the slam easing in, at most CRUSH_SLAM_MAX) */
    const slam = Math.max(3, T(o.slam ?? D.slam), Math.ceil((2 * len * TICK_RATE) / CRUSH_SLAM_MAX));
    const back = Math.max(3, T(o.back ?? D.back), Math.ceil((len * TICK_RATE) / CRUSH_BACK_MAX));
    return { ...b, n: ix.movers.length, kind, hw, hh, solid: kind !== 'mfloor', len, rest: Math.max(0, T(o.off ?? D.off)), slam, hold: Math.max(0, T(o.on ?? D.on)), back, phase: T(o.phase ?? D.phase) };
  };
  /* tiles, layer by layer */
  views.forEach((v, l) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const c = v.grid[y]?.[x];
      if (!c || !TRAP_TILE_CHARS.includes(c) || c === CRUMBLE_CHAR) continue;
      const o = optsOf(l, x, y);
      const featAt = (type: FeatureType) => (v.byCell[y * w + x] ?? []).find((i) => features[i].type === type);
      if (c === LASER_CHAR) {
        const [ux, uy] = unitOf((o.dir ?? 0) * 45);
        const L = laser({ l, x: x + 0.5, y: y + 0.5, ux, uy, o, cell: y * w + x, at: 0, feat: featAt('laser') }, (o.dir ?? 0) * 45, 0);
        ix.lasers.push(L);
      } else if (c === TRAP_CHAR) {
        ix.traps.push(trap({ l, x: x + 0.5, y: y + 0.5, ux: 1, uy: 0, o, cell: y * w + x, at: 0, feat: featAt('trap') }, 0.5, 0.5));
      } else if (c === SAW_CHAR) {
        const tr = ride(o);
        ix.saws.push(saw({ l, x: x + 0.5, y: y + 0.5, ux: 1, uy: 0, o, cell: y * w + x, track: tr, at: o.at ?? 0, rev: o.rev, spd: o.spd }));
      } else if (c === CRUSHER_CHAR) {
        const [ux, uy] = unitOf((o.dir ?? 2) * 45);
        ix.movers.push(mover({ l, x: x + 0.5, y: y + 0.5, ux, uy, o, cell: y * w + x, at: 0 }, 'crusher', 0.49, 0.49));
      } else if (c === SHOCK_TILE && shockSet(l, x, y)) {
        const D = TRAP_DEFAULTS.shock, off = Math.max(1, T(o.off ?? D.off));
        const S: RShock = { n: ix.shocks.length, l, x, y, timed: o.mode === 'timed', on: Math.max(1, T(o.on ?? D.on)), off, phase: T(o.phase ?? D.phase), warn: Math.min(off, T(o.warn ?? D.warn)), pop: !!o.pop };
        ix.shocks.push(S);
        ix.shockAt.set(l * w * h + y * w + x, S.n);
      }
    }
  });
  /* crumbling floor patches (their features came with each layer's tiles) */
  for (const f of features) {
    if (f.type !== 'crumble' || !f.cells) continue;
    const l = f.layer ?? 0;
    const o = optsOf(l, f.x, f.y), D = TRAP_DEFAULTS.crumble;
    const c: RCrumble = { n: ix.crumbles.length, l, feat: f.i, cells: f.cells, warn: Math.max(1, T(o.warn ?? D.warn)), off: (o.off ?? D.off) < 0 ? -1 : Math.max(1, T(o.off ?? D.off)), regrow: T(o.regrow ?? D.regrow), carrier: !!o.carrier, brittle: !!o.brittle };
    ix.crumbles.push(c);
    ix.byFeat.set(f.i, { kind: 'crumble', n: c.n });
    for (const k of f.cells) ix.crumbleAt.set(l * w * h + k, c.n);
  }
  for (const L of ix.lasers) if (L.feat !== undefined) ix.byFeat.set(L.feat, { kind: 'laser', n: L.n });
  for (const P of ix.traps) if (P.feat !== undefined) ix.byFeat.set(P.feat, { kind: 'trap', n: P.n });
  /* free objects */
  const mine: Feature[] = [];
  for (const [o, i] of myObjs) {
    const l = o.layer ?? 0;
    if (l && !views[l]) continue;
    const p = cleanTrapOpt(o.params) ?? {};
    const [ux, uy] = unitOf(o.angle);
    const tr = ride(p);
    const base = { l, x: o.x, y: o.y, ux, uy, o: p, obj: i, track: tr, at: p.at ?? 0, rev: p.rev, spd: p.spd };
    const cx = Math.min(w - 1, Math.floor(o.x)), cy = Math.min(h - 1, Math.floor(o.y));
    switch (o.kind as TrapObjKind) {
      case 'laser': {
        const f = addFeat('laser', cx, cy, l, { cx: o.x, cy: o.y, obj: i });
        mine.push(f);
        const L = laser({ ...base, feat: f.i }, o.angle, 0.3);
        ix.lasers.push(L);
        ix.byFeat.set(f.i, { kind: 'laser', n: L.n });
        break;
      }
      case 'trap': {
        const f = addFeat('trap', cx, cy, l, { cx: o.x, cy: o.y, obj: i });
        mine.push(f);
        const P = trap({ ...base, feat: f.i }, (o.w ?? 1) / 2, (o.h ?? 1) / 2);
        ix.traps.push(P);
        ix.byFeat.set(f.i, { kind: 'trap', n: P.n });
        break;
      }
      case 'saw': ix.saws.push(saw(base)); break;
      case 'crusher': ix.movers.push(mover(base, 'crusher', (o.w ?? 1) / 2, (o.h ?? 1) / 2)); break;
      case 'platform': ix.movers.push(mover(base, 'platform', (o.w ?? 3) / 2, (o.h ?? 0.5) / 2)); break;
      case 'mfloor': ix.movers.push(mover(base, 'mfloor', (o.w ?? 3) / 2, (o.h ?? 2) / 2)); break;
    }
  }
  /* tracks: a feature each on the cell of its first point, for a button to start or stop it */
  for (const t of tracks) {
    if (t.l && !views[t.l]) continue;
    const f = addFeat('track', Math.min(w - 1, Math.floor(t.xs[0])), Math.min(h - 1, Math.floor(t.ys[0])), t.l, {});
    mine.push(f);
    t.feat = f.i;
    ix.byFeat.set(f.i, { kind: 'track', n: t.i });
  }
  /* buttons linked to these (MapDef.links, by cell; the tile ones were linked with the tiles) */
  for (const lk of def.links ?? []) {
    const bl = lk.button[2] ?? 0;
    const btn = features.find((f) => f.type === 'button' && f.x === lk.button[0] && f.y === lk.button[1] && (f.layer ?? 0) === bl);
    if (!btn) continue;
    for (const c of lk.targets) {
      const tl = c[2] ?? 0;
      for (const f of mine) if (f.x === c[0] && f.y === c[1] && (f.layer ?? 0) === tl && !btn.targets!.includes(f.i)) btn.targets!.push(f.i);
    }
  }
  /* which are wired: a button has them as a target */
  const wired = new Set<number>();
  for (const f of features) if (f.type === 'button') for (const t of f.targets ?? []) wired.add(t);
  for (const L of ix.lasers) L.wired = L.feat !== undefined && wired.has(L.feat);
  for (const P of ix.traps) P.wired = P.feat !== undefined && wired.has(P.feat);
  for (const t of tracks) t.wired = t.feat !== undefined && wired.has(t.feat);
  /* spike blocks and switches, their on/off feature last of all (so every other feature keeps its index) */
  if (SPIKE_SWITCH_LIVE) {
    const need = ix.lasers.some((L) => L.mode === 'switch') || ix.traps.some((P) => P.mode === 'switch');
    ix.spk = buildSpikes(views, w, h, optsOf, need, (x, y, l) => addFeat('spikesw', x, y, l, {}).i);
    /* a wired yellow block's own feature, after every other one (the room sets it from its buttons), linked as above */
    for (const B of ix.spk?.blocks ?? []) {
      if (B.mode.k !== 'wired') continue;
      const f = addFeat('sblock', B.x, B.y, B.l, {});
      B.feat = f.i;
      for (const lk of def.links ?? []) {
        if (!lk.targets.some((c) => c[0] === B.x && c[1] === B.y && (c[2] ?? 0) === B.l)) continue;
        const btn = features.find((g) => g.type === 'button' && g.x === lk.button[0] && g.y === lk.button[1] && (g.layer ?? 0) === (lk.button[2] ?? 0));
        if (btn && !btn.targets!.includes(f.i)) btn.targets!.push(f.i);
      }
    }
    if (ix.spk) {
      for (const L of ix.lasers) if (L.mode === 'switch') L.sw = ix.spk;
      for (const P of ix.traps) if (P.mode === 'switch') P.sw = ix.spk;
    }
  }
  return ix;
}

/* ---------- state by the tick ---------- */

/* a feature's state: the room's, or prediction's latest (with its own guesses) */
export type StateFn = (i: number) => FeatS | undefined;
const mod = (a: number, b: number) => ((a % b) + b) % b;
/* a laser: 0 off, 1 flickering (about to turn on: safe), 2 on */
export function laserStage(L: RLaser, t: number, st?: StateFn): 0 | 1 | 2 {
  switch (L.mode) {
    case 'timed': {
      const cyc = L.on + L.off, k = mod(t + L.phase, cyc);
      return k < L.on ? 2 : k >= cyc - L.warn ? 1 : 0;
    }
    case 'wired': {
      const s = L.feat !== undefined && L.wired ? st?.(L.feat) : undefined;
      const held = s?.s === 1;
      if (L.inv ? !held : held) return 0;
      /* it just came on (the button let go, or pressed for an inverted one): it flickers first */
      return s && s.u > 0 && t - s.u < L.warn ? 1 : 2;
    }
    case 'switch': {
      if (!L.sw) return 2;
      const [out, since] = spikeColor(L.sw, t, st), s = colorStage(L.o.col ?? 1, L.warn, out, since, t);
      return s === 2 ? 2 : s === 1 ? 1 : 0;
    }
    default: return 2;
  }
}
/* a laser's way at a tick (a spinning one turns) */
export function laserDir(L: RLaser, t: number): [number, number] {
  if (L.mode !== 'spin') return [L.ux, L.uy];
  return unitOf(mod(L.angle + (L.spin * t) / TICK_RATE, 360));
}
/* where a hazard riding a track is at a tick (else its own point) */
export function posOf(b: RBase, t: number, st?: StateFn): [number, number] {
  if (!b.track) return [b.x, b.y];
  return riderAt(b.track, b.at, t, b.track.feat !== undefined ? st?.(b.track.feat) : undefined, b.rev, b.spd);
}
/* A laser's beam at a tick: from its emitter to the first wall, [x0, y0, x1, y1]. A still one is found once. */
export function laserBeam(ix: TrapIx, views: ParsedMap[], L: RLaser, t: number, st?: StateFn): [number, number, number, number] {
  const [ux, uy] = laserDir(L, t);
  const [px, py] = posOf(L, t, st);
  /* a tile's beam leaves from its edge (its corner, at a diagonal), just into the next cell */
  const out = L.cell !== undefined ? 0.5 / Math.max(Math.abs(ux), Math.abs(uy)) + 1e-4 : L.start;
  const x0 = px + ux * out, y0 = py + uy * out;
  const still = L.mode !== 'spin' && !L.track;
  if (still && L.len !== undefined) return [x0, y0, x0 + ux * L.len, y0 + uy * L.len];
  const v = views[L.l] ?? views[0];
  /* (a spinning beam reaches SPIN_REACH at most, so it can't sweep the far side of the map faster than anyone can dodge) */
  const len = castWall(v, x0, y0, ux, uy, L.mode === 'spin' ? SPIN_REACH : Math.hypot(ix.w, ix.h) + 2, L.cell ?? -1);
  if (still) L.len = len;
  return [x0, y0, x0 + ux * len, y0 + uy * len];
}
/* the solid triangle of each wall corner, in its tile */
const DIAG_TRI: Record<string, [number, number][]> = { '7': [[0, 0], [1, 0], [0, 1]], '9': [[0, 0], [1, 0], [1, 1]], '3': [[1, 0], [1, 1], [0, 1]], '1': [[0, 0], [1, 1], [0, 1]] };
/* How far a ray from (x0, y0) along the unit (dx, dy) goes before it meets a wall (solid tiles, wall corners' slopes,
   curved and drawn walls' cells, laser emitters, the map's edge), at most max. `skip`: a cell it ignores (its own). */
function castWall(v: { grid: string[][]; w: number; h: number }, x0: number, y0: number, dx: number, dy: number, max: number, skip = -1): number {
  let cx = Math.floor(x0), cy = Math.floor(y0);
  const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0, sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const tdx = sx ? Math.abs(1 / dx) : Infinity, tdy = sy ? Math.abs(1 / dy) : Infinity;
  let tx = sx > 0 ? (cx + 1 - x0) * tdx : sx < 0 ? (x0 - cx) * tdx : Infinity;
  let ty = sy > 0 ? (cy + 1 - y0) * tdy : sy < 0 ? (y0 - cy) * tdy : Infinity;
  let t0 = 0;
  for (let n = 0; n < 8192; n++) {
    if (cx < 0 || cy < 0 || cx >= v.w || cy >= v.h) return Math.min(t0, max);
    if (cy * v.w + cx !== skip) {
      const c = v.grid[cy][cx];
      if (isSolidChar(c) || c === LASER_CHAR) return Math.min(t0, max);
      if (isDiagChar(c)) {
        const tri = DIAG_TRI[c];
        let best = Infinity;
        for (let i = 0; i < 3; i++) {
          const ax = cx + tri[i][0], ay = cy + tri[i][1], bx = cx + tri[(i + 1) % 3][0], by = cy + tri[(i + 1) % 3][1];
          const th = raySeg(x0, y0, dx, dy, ax, ay, bx, by);
          if (th !== null && th >= t0 - 1e-9 && th < best) best = th;
        }
        if (best < Infinity) return Math.min(best, max);
      }
    }
    const tn = Math.min(tx, ty);
    if (tn >= max) return max;
    if (tx < ty) { cx += sx; t0 = tx; tx += tdx; } else { cy += sy; t0 = ty; ty += tdy; }
  }
  return max;
}
/* where along a ray (x0, y0) + t (dx, dy) it crosses the segment a–b, or null */
function raySeg(x0: number, y0: number, dx: number, dy: number, ax: number, ay: number, bx: number, by: number): number | null {
  const ex = bx - ax, ey = by - ay;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-12) return null;
  const qx = ax - x0, qy = ay - y0;
  const t = (qx * ey - qy * ex) / den, s = (qx * dy - qy * dx) / den;
  return t >= 0 && s >= -1e-9 && s <= 1 + 1e-9 ? t : null;
}
/* the squared distance from (px, py) to the segment a–b */
export function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey;
  const k = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l2)) : 0;
  const qx = ax + ex * k - px, qy = ay + ey * k - py;
  return qx * qx + qy * qy;
}

/* a spike trap: 0 down (safe), 1 peeking (a warning: safe), 2 up (pops), 3 going down (safe) */
export function trapStage(P: RTrap, t: number, st?: StateFn): 0 | 1 | 2 | 3 {
  if (P.mode === 'timed') {
    const cyc = P.off + P.warn + P.on + TRAP_RETRACT, k = mod(t + P.phase, cyc);
    return k < P.off ? 0 : k < P.off + P.warn ? 1 : k < P.off + P.warn + P.on ? 2 : 3;
  }
  if (P.mode === 'switch') {
    if (!P.sw) return 0;
    const [out, since] = spikeColor(P.sw, t, st), d = t - since;
    if ((P.o.col ?? 1) === out) return d < P.warn ? 1 : 2;
    return d < TRAP_RETRACT ? 3 : 0;
  }
  const s = P.feat !== undefined ? st?.(P.feat) : undefined;
  if (P.mode === 'triggered') {
    if (!s?.s) return 0;
    const d = t - s.u;
    return d < 0 ? 0 : d < P.warn ? 1 : d < P.warn + P.on ? 2 : d < P.warn + P.on + TRAP_RETRACT ? 3 : 0;
  }
  /* wired: spikes up while the button's held (inv: down while it's held) */
  const held = P.wired && s?.s === 1;
  const up = P.inv ? !held : held;
  const d = s && s.u > 0 ? t - s.u : Infinity;
  if (up) return d < P.warn ? 1 : 2;
  return d < TRAP_RETRACT ? 3 : 0;
}
/* can a triggered trap be set off now? */
function trapReady(P: RTrap, t: number, st?: StateFn) {
  if (P.mode !== 'triggered' || P.feat === undefined) return false;
  const s = st?.(P.feat);
  return !s?.s || t - s.u >= P.warn + P.on + TRAP_RETRACT + TRAP_REARM;
}
/* A shock floor: 0 off, 1 charging up (its warning: safe), 2 on. A timed one starts on: shock, off, shock. */
export function shockStage(S: RShock, t: number): 0 | 1 | 2 {
  if (!S.timed) return 2;
  const cyc = S.on + S.off, k = mod(t + S.phase, cyc);
  return k < S.on ? 2 : k >= cyc - S.warn ? 1 : 0;
}
/* (drawing) how far through its charge-up a shock floor is, 0 to 1 (0 when it isn't charging) */
export function shockCharge(S: RShock, t: number): number {
  if (!S.timed) return 0;
  const cyc = S.on + S.off, k = mod(t + S.phase, cyc);
  return k >= cyc - S.warn && S.warn > 0 ? (k - (cyc - S.warn) + 1) / S.warn : 0;
}
/* The shock floor with settings under a ball's centre on layer l, or null (none, or a plain one) */
export function shockUnder(ix: TrapIx | null, l: number, x: number, y: number): RShock | null {
  if (!ix || !ix.shocks.length) return null;
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= ix.w || cy >= ix.h) return null;
  const k = ix.shockAt.get(l * ix.w * ix.h + cy * ix.w + cx);
  return k === undefined ? null : ix.shocks[k];
}
/* a saw's middle at a tick */
export function sawAt(S: RSaw, t: number, st?: StateFn): [number, number] {
  if (S.track) return posOf(S, t, st);
  if (!(S.orbit > 0)) return [S.x, S.y];
  const [cx, cy] = unitOf(mod((S.spin * (t + S.phase)) / TICK_RATE, 360));
  return [S.x + cx * S.orbit, S.y + cy * S.orbit];
}
/* a crusher's reach out, 0 (home) to 1 (all the way), at a tick: rest, a slam that speeds up, a hold, back */
export function crusherOut(m: RMover, t: number): number {
  const cyc = Math.max(1, m.rest + m.slam + m.hold + m.back), k = mod(t + m.phase, cyc);
  if (k < m.rest) return 0;
  if (k < m.rest + m.slam) {
    const e = (k - m.rest) / m.slam;
    return e * e;
  }
  if (k < m.rest + m.slam + m.hold) return 1;
  return 1 - (k - m.rest - m.slam - m.hold) / m.back;
}
/* ticks until a crusher next slams (0 while it's out): the warning shake */
export function crusherDueIn(m: RMover, t: number): number {
  const cyc = Math.max(1, m.rest + m.slam + m.hold + m.back), k = mod(t + m.phase, cyc);
  return k < m.rest ? m.rest - k : 0;
}
/* a mover's middle at a tick */
export function moverAt(m: RMover, t: number, st?: StateFn): [number, number] {
  if (m.kind === 'crusher') {
    const e = crusherOut(m, t) * m.len;
    const [x, y] = posOf(m, t, st);
    return [x + m.ux * e, y + m.uy * e];
  }
  return posOf(m, t, st);
}
export function boxCorners(x: number, y: number, ux: number, uy: number, hw: number, hh: number): [number, number][] {
  /* across: u turned 90° clockwise on screen, (-uy, ux) */
  const p = (a: number, b: number): [number, number] => [x + ux * a - uy * b, y + uy * a + ux * b];
  return [p(-hw, -hh), p(hw, -hh), p(hw, hh), p(-hw, hh)];
}
/* a map point in a box's frame (a along u, b across) */
export const local = (x: number, y: number, ux: number, uy: number, px: number, py: number): [number, number] => {
  const dx = px - x, dy = py - y;
  return [dx * ux + dy * uy, -dx * uy + dy * ux];
};
/* a crumbling floor patch: 0 whole, 1 cracked (about to go: still solid), 2 broken, 3 growing back (still a hole) */
export function crumbleStage(C: RCrumble, t: number, st?: StateFn): 0 | 1 | 2 | 3 {
  const s = st?.(C.feat);
  if (!s?.s) return 0;
  const d = t - s.u;
  if (d < 0) return 0;
  if (d < C.warn) return 1;
  if (C.off < 0 || d < C.warn + C.off) return 2;
  return d < C.warn + C.off + C.regrow ? 3 : 0;
}
const crumbleSolid = (stage: number) => stage < 2;
/* (drawing) ticks since a crumbling patch was set off, or -1 when it's whole and waiting */
export function crumbleAge(C: RCrumble, t: number, st?: StateFn): number {
  const s = st?.(C.feat);
  return s?.s && t >= s.u ? t - s.u : -1;
}
/* (drawing) how far a spike trap's spikes are up, 0 (down) to 1 (all the way), the peek a little under a third: the same
   stages as trapStage, with the rise over its first few ticks and the fall over TRAP_RETRACT */
export const TRAP_PEEK = 0.3;
export function trapLift(P: RTrap, t: number, st?: StateFn): number {
  const stage = trapStage(P, t, st);
  if (stage === 0) return 0;
  if (stage === 1) return TRAP_PEEK;
  /* ticks into the stage */
  let into: number;
  if (P.mode === 'timed') {
    const cyc = P.off + P.warn + P.on + TRAP_RETRACT, k = mod(t + P.phase, cyc);
    into = stage === 2 ? k - P.off - P.warn : k - P.off - P.warn - P.on;
  } else if (P.mode === 'switch') {
    const since = P.sw ? spikeColor(P.sw, t, st)[1] : -Infinity, d = t - since;
    into = Number.isFinite(d) ? (stage === 2 ? d - P.warn : d) : 99;
  } else {
    const s = P.feat !== undefined ? st?.(P.feat) : undefined;
    const d = P.mode === 'triggered' ? (s ? t - s.u : 0) : s && s.u > 0 ? t - s.u : Infinity;
    into = P.mode === 'triggered' ? (stage === 2 ? d - P.warn : d - P.warn - P.on) : stage === 2 ? d - P.warn : d;
    if (!Number.isFinite(into)) into = 99;
  }
  if (stage === 2) return Math.min(1, TRAP_PEEK + ((1 - TRAP_PEEK) * Math.max(0, into)) / 4);
  return Math.max(0, 1 - Math.max(0, into) / TRAP_RETRACT);
}

/* ---------- touches ---------- */

/* a ball as the hazards see it: centre, radius, team, layer; carrier: has a flag */
interface BallQ { x: number; y: number; r: number; team: number; l: number; carrier?: boolean }

/* What pops this ball at tick t, if anything: the cause, and a test of the ball's centre (to find where it first
   touched, hazards.ts firstTouch). sure: it depends on nothing a button or another ball may have changed since the
   state was sent, so prediction may show it at once. */
export function trapHit(ix: TrapIx, views: ParsedMap[], t: number, st: StateFn | undefined, b: BallQ): { cause: TrapCause; hit?: (x: number, y: number) => boolean; sure: boolean } | null {
  /* squeezed into a crusher or a platform (against a wall, or another one) */
  for (const m of ix.movers) {
    if (!m.solid || m.l !== b.l) continue;
    const [x, y] = moverAt(m, t, st);
    const [a, c] = local(x, y, m.ux, m.uy, b.x, b.y);
    const d = circleBoxDepth(a, c, m.hw, m.hh, b.r);
    /* (or pressed into a wall by one: a platform coming down on a ball on the floor sinks it into the floor, and the
       two together are the squeeze) */
    if (d > CRUSH_DEPTH || (d > 0.02 && d + wallDepth(views[b.l] ?? views[0], b.x, b.y, b.r) > CRUSH_DEPTH)) return { cause: 'crush', sure: !m.track?.wired };
  }
  for (const L of ix.lasers) {
    if (L.l !== b.l || (L.team && L.team === b.team) || laserStage(L, t, st) !== 2) continue;
    const [x0, y0, x1, y1] = laserBeam(ix, views, L, t, st);
    const rr = (b.r + LASER_HIT) ** 2;
    if (segDist2(b.x, b.y, x0, y0, x1, y1) < rr) return { cause: 'laser', hit: (px, py) => segDist2(px, py, x0, y0, x1, y1) < rr, sure: !L.wired && !L.track?.wired && !(L.sw?.pressable) };
  }
  /* spike blocks with their spikes out */
  if (ix.spk?.blocks.length) {
    const sb = spikeBlockHit(ix.spk, t, st, b.x, b.y, b.r, b.l);
    if (sb) {
      const B = sb.B;
      return { cause: 'spike', hit: (px, py) => Math.max(B.x - px, 0, px - B.x - 1) ** 2 + Math.max(B.y - py, 0, py - B.y - 1) ** 2 < (b.r + SPIKE_HIT) ** 2, sure: sb.sure };
    }
  }
  for (const S of ix.saws) {
    if (S.l !== b.l) continue;
    const [x, y] = sawAt(S, t, st);
    const rr = (b.r + S.r - SAW_GRACE) ** 2;
    if ((b.x - x) ** 2 + (b.y - y) ** 2 < rr) return { cause: 'saw', hit: (px, py) => (px - x) ** 2 + (py - y) ** 2 < rr, sure: !S.track?.wired };
  }
  for (const P of ix.traps) {
    if (P.l !== b.l || trapStage(P, t, st) !== 2 || !onTrap(P, t, st, b.x, b.y, b.r)) continue;
    return { cause: 'trap', hit: (px, py) => onTrap(P, t, st, px, py, b.r), sure: (P.mode === 'timed' || (P.mode === 'switch' && !P.sw?.pressable)) && !P.track?.wired };
  }
  /* a popping shock floor that's on, under the ball's centre (as the stun floor counts it) */
  const sh = shockUnder(ix, b.l, b.x, b.y);
  if (sh && sh.pop && shockStage(sh, t) === 2) return { cause: 'shock', hit: (px, py) => shockUnder(ix, b.l, px, py) === sh, sure: true };
  /* a broken floor (top-down: a pit; on a gravity map you just fall through) */
  if (!ix.gravity && ix.crumbles.length) {
    const cx = Math.floor(b.x), cy = Math.floor(b.y);
    const k = ix.crumbleAt.get(b.l * ix.w * ix.h + cy * ix.w + cx);
    if (k !== undefined && cx >= 0 && cy >= 0 && cx < ix.w && !crumbleSolid(crumbleStage(ix.crumbles[k], t, st))) return { cause: 'fall', sure: true };
  }
  return null;
}
/* how deep a ball is in the solid tiles round it (the map's edge counts) */
function wallDepth(v: { grid: string[][]; w: number; h: number }, x: number, y: number, r: number) {
  let best = 0;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) for (let cx = Math.floor(x - r); cx <= Math.floor(x + r); cx++) {
    if (!isSolidChar(charAt(v, cx, cy))) continue;
    best = Math.max(best, circleBoxDepth(x - cx - 0.5, y - cy - 0.5, 0.5, 0.5, r));
  }
  return best;
}
function centreOn(P: RTrap, t: number, st: StateFn | undefined, px: number, py: number) {
  const [x, y] = posOf(P, t, st);
  const [a, c] = local(x, y, P.ux, P.uy, px, py);
  return Math.abs(a) <= P.hw && Math.abs(c) <= P.hh;
}
function onTrap(P: RTrap, t: number, st: StateFn | undefined, px: number, py: number, r: number) {
  const [x, y] = posOf(P, t, st);
  const [a, c] = local(x, y, P.ux, P.uy, px, py);
  return circleBoxDepth(a, c, P.hw - TRAP_INSET, P.hh - TRAP_INSET, r) > TRAP_DEEP;
}
/* The hazards' features this ball sets off at tick t: triggered traps it's on, crumbling floor patches it rolled onto
   (top-down: its centre on one; gravity: standing on top of one). Ready ones only. */
export function trapSteps(ix: TrapIx, t: number, st: StateFn | undefined, b: BallQ, out: number[] = []): number[] {
  for (const P of ix.traps) {
    /* (set off by a ball whose centre is on it, so rolling past its edge doesn't) */
    if (P.mode !== 'triggered' || P.l !== b.l || P.feat === undefined || !trapReady(P, t, st) || !centreOn(P, t, st, b.x, b.y)) continue;
    out.push(P.feat);
  }
  if (!ix.crumbles.length) return out;
  const W = ix.w, base = b.l * ix.w * ix.h;
  const look = (cx: number, cy: number) => {
    if (cx < 0 || cy < 0 || cx >= W || cy >= ix.h) return;
    const k = ix.crumbleAt.get(base + cy * W + cx);
    if (k === undefined) return;
    const C = ix.crumbles[k];
    if ((C.carrier && !b.carrier) || crumbleStage(C, t, st) !== 0 || out.includes(C.feat)) return;
    /* (set off later than this tick: a replay of an earlier tick doesn't set it off again) */
    const s0 = st?.(C.feat);
    if (s0?.s && t < s0.u) return;
    if (ix.gravity) {
      /* standing on it: above its top, touching it */
      const nx = Math.max(cx, Math.min(b.x, cx + 1)), ny = Math.max(cy, Math.min(b.y, cy + 1));
      if (b.y >= cy || (b.x - nx) ** 2 + (b.y - ny) ** 2 > (b.r + 0.06) ** 2) return;
    }
    out.push(C.feat);
  };
  if (ix.gravity) {
    const cx = Math.floor(b.x), cy = Math.floor(b.y + b.r + 0.03);
    for (let x = cx - 1; x <= cx + 1; x++) look(x, cy);
  } else look(Math.floor(b.x), Math.floor(b.y));
  return out;
}
