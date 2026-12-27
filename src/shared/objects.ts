import { CANNON_SPIN_LIVE } from './cannonSpinLive';
import { cleanPath, dcos, dsin, flattenPath, snapCad, type PathCmd } from './cad';
import { cleanTrapParams } from './traps';
import { isMovableObj } from './movable';
import { cleanTiltParams } from './tiltSwitch';
import { POWERUPS } from './constants';
import type { Feature, FeatureType, MapDef, ParsedMap } from './map';
import { BUMPER_KICKS, CONVEYOR_SPEEDS, HOLE_RADII, HOLE_RADIUS, MAX_LAYERS, SIGN_MAX, isDiagChar, isSolidChar, parseMap, snapPreset } from './map';

export const OBJ_KINDS = ['conveyor', 'boost', 'spring', 'fan', 'bumper', 'blackhole', 'whitehole', 'spike', 'portal', 'kicker', 'cannon', 'gate', 'magnet', 'sign', 'powerup', 'lowg', 'flip', 'water', 'rail',
  /* an elastic band (shared/stretch.ts): a drawn line that stretches when you push into it and flings you back */
  'band',
  /* the hazards pack (shared/traps.ts): their params are its TrapOpt settings */
  'laser', 'trap', 'saw', 'crusher', 'platform', 'mfloor',
  /* a wall block (shared/movable.ts, contraptions.ts): a solid box of any size and angle, of a material, fixed (a wall)
     or movable (a prop balls push) */
  'block',
  /* a map-placed ball (shared/spares.ts mapBallsOf): a real ball nobody drives, red, blue (params.team) or neutral */
  'ball',
  'anvil',
  'item',
  'tilt'] as const;
export type ObjKind = (typeof OBJ_KINDS)[number];
/* (a drawn rail's path is CAD path commands, cad.ts) */
export type ObjParam = number | string | boolean | string[] | PathCmd[];
export interface MapObject {
  id: string;
  kind: ObjKind;
  x: number;
  y: number;
  angle: number;
  /* multi-layer maps: the layer it's on (missing = the ground) */
  layer?: number;
  w?: number;
  h?: number;
  /* reserved: kinds with a size use w and h (saved as given, unused by the game) */
  scale?: number;
  params?: Record<string, ObjParam>;
}

/* The overlap rules (enforced in the editor, with the reason, and in the server's clean):
   free: floor effects (conveyors, fans, zones), lines and walls (gates, magnets, kickers) and decor (signs) may overlap
         anything, walls included;
   solid: may not overlap a wall, a flag, a spawn or another solid thing (objects or tiles of those kinds);
   warn: (spikes) may overlap walls and other things, with a warning; never a flag or a spawn. */
type ObjClass = 'free' | 'solid' | 'warn';
/* One table of kinds: a new kind adds its name to OBJ_KINDS and a row to OBJ (its overlap class, footprint, size and
   tip), its params to cleanParams, and what it does: a Feature (objFeatures, then the room's and prediction's rules)
   or one of ObjIndex's lists (buildObjIndex) read by the physics. The editor, art, bots and the server pick rows up
   from here. */
interface ObjSpec {
  name: string;
  /* the tile it's the free version of (for icons and the palette) */
  tile: string;
  cls: ObjClass;
  /* its footprint for the overlap rules: a circle this many tiles across from its point */
  r: number;
  /* its angle matters */
  turn: boolean;
  /* kinds with a size: default w and h, smallest, largest; fixW: w doesn't change (a gate is a line); line: a line
     from its point along its angle, w long (a rail: placed by dragging, its two ends are its handles) */
  size?: { w: number; h: number; lo: readonly [number, number]; hi: readonly [number, number]; fixW?: boolean; line?: boolean };
  /* does anything only on a gravity map */
  gravity?: boolean;
  tip: string;
}
export const OBJ: Record<ObjKind, ObjSpec> = {
  conveyor: { name: 'Conveyor strip', tile: '6', cls: 'free', r: 0, turn: true, size: { w: 3, h: 1, lo: [0.5, 0.5], hi: [40, 8] }, tip: 'Pushes balls along its arrow. Any length, width and angle.' },
  boost: { name: 'Boost', tile: 'o', cls: 'solid', r: 0.36, turn: true, tip: 'Launches you the way you roll, or along its arrow when it has one.' },
  spring: { name: 'Spring', tile: '5', cls: 'solid', r: 0.4, turn: true, tip: 'Launches a ball that touches it the way it faces, on any map.' },
  fan: { name: 'Fan', tile: '0', cls: 'free', r: 0, turn: true, size: { w: 6, h: 1, lo: [1, 0.5], hi: [30, 10] }, tip: 'Blows balls in its zone the way it faces. Lifts you on a gravity map, wind on a top-down one.' },
  bumper: { name: 'Bumper', tile: 'O', cls: 'solid', r: 0.36, turn: false, tip: 'Kicks you away hard.' },
  blackhole: { name: 'Black hole', tile: 'G', cls: 'solid', r: 0.4, turn: false, tip: 'Pulls balls in. Touching it pops you.' },
  whitehole: { name: 'White hole', tile: 'w', cls: 'solid', r: 0.4, turn: false, tip: 'Pushes balls away. Its core shoves you off.' },
  spike: { name: 'Spike', tile: '*', cls: 'warn', r: 0.345, turn: false, tip: 'Touch it and you pop.' },
  portal: { name: 'Portal', tile: 'p', cls: 'solid', r: 0.45, turn: false, tip: 'Sends you to the portal it\'s paired with. Place two in a row and they pair.' },
  kicker: { name: 'Kicker', tile: ',', cls: 'free', r: 0, turn: true, tip: 'Gravity maps: a curved ramp that launches you. Top-down: a ramp you fly off at its far edge.' },
  cannon: { name: 'Cannon', tile: 'V', cls: 'solid', r: 0.6, turn: true, tip: CANNON_SPIN_LIVE ? 'Roll in, turn with left and right, hold Space to charge, let go to fire. Its angle is the start aim.' : 'Roll in, aim, hold Space to charge, let go to fire. Its angle is the start aim.' },
  gate: { name: 'One-way gate', tile: 'E', cls: 'free', r: 0, turn: true, size: { w: 0, h: 2, lo: [0, 0.5], hi: [0, 40], fixW: true }, tip: 'A line you can only cross the way its arrow points.' },
  block: { name: 'Wall block', tile: '', cls: 'free', r: 0, turn: true, size: { w: 2, h: 1, lo: [0.25, 0.25], hi: [20, 20] }, tip: 'A solid block of any size and angle. Pick its material, and make it movable to have balls push it.' },
  magnet: { name: 'Magnet', tile: '+', cls: 'free', r: 0, turn: true, size: { w: 1, h: 1, lo: [0.25, 0.25], hi: [12, 12] }, tip: 'A solid block that pulls balls in from 2 tiles away.' },
  sign: { name: 'Sign', tile: '', cls: 'free', r: 0, turn: false, tip: 'A note shown to a ball rolling over it.' },
  powerup: { name: 'Powerup', tile: '%', cls: 'solid', r: 0.4, turn: false, tip: 'Gives you a powerup. Comes back after a minute.' },
  lowg: { name: 'Low gravity zone', tile: ':', cls: 'free', r: 0, turn: true, size: { w: 4, h: 3, lo: [0.5, 0.5], hi: [60, 60] }, gravity: true, tip: 'Gravity maps. Gravity is weaker inside it.' },
  rail: { name: 'Grind rail', tile: '/', cls: 'free', r: 0, turn: true, size: { w: 1, h: 0, lo: [0.5, 0], hi: [30, 0], line: true }, gravity: true, tip: 'Gravity maps. Land on it to slide along without slowing. Drag to lay one at any angle and length.' },
  /* an elastic band (shared/stretch.ts), drawn like a rail: params.k its stiffness (BAND_STIFF), params.side one-sided
     (1: the side to the left of the way it was drawn, -1 the other; missing: both sides), params.path its line */
  band: { name: 'Elastic band', tile: '', cls: 'free', r: 0, turn: true, size: { w: 3, h: 0, lo: [0.5, 0], hi: [30, 0], line: true }, tip: 'A rubber band you draw. Push into it and it stretches, then flings you back out.' },
  flip: { name: 'Gravity flip zone', tile: '|', cls: 'free', r: 0, turn: true, size: { w: 4, h: 3, lo: [0.5, 0.5], hi: [60, 60] }, gravity: true, tip: 'Gravity maps. Gravity points up inside it.' },
  /* water (water.ts): the water tile as a rotated pool, its depth params.k (WATER_DEPTHS) */
  water: { name: 'Water', tile: '?', cls: 'free', r: 0, turn: true, size: { w: 4, h: 3, lo: [0.5, 0.5], hi: [60, 60] }, tip: 'A pool you wade through slowly. On gravity maps you swim in it.' },
  /* the hazards pack (shared/traps.ts) */
  laser: { name: 'Laser', tile: '¦', cls: 'warn', r: 0.3, turn: true, tip: 'Fires a beam along its arrow until it meets a wall. Touch the beam and you pop.' },
  trap: { name: 'Spike trap', tile: '¨', cls: 'free', r: 0, turn: true, size: { w: 1, h: 1, lo: [0.5, 0.5], hi: [8, 8] }, tip: 'Safe while its spikes are down; they peek, then shoot up and pop anyone on it.' },
  saw: { name: 'Saw blade', tile: '¤', cls: 'warn', r: 0.45, turn: false, tip: 'A spinning blade that circles its point or rides a track. Touch it and you pop.' },
  crusher: { name: 'Crusher', tile: '¬', cls: 'free', r: 0, turn: true, size: { w: 1, h: 1, lo: [0.25, 0.25], hi: [8, 8] }, tip: 'A block that slams out along its arrow and back on a timer. Caught against a wall, you pop.' },
  platform: { name: 'Moving platform', tile: '', cls: 'free', r: 0, turn: true, size: { w: 3, h: 0.5, lo: [0.25, 0.25], hi: [16, 8] }, tip: 'A solid block that rides a track. Gravity maps: stand on it and it carries you. Top-down: a moving wall.' },
  ball: { name: 'Ball', tile: '', cls: 'solid', r: 0.475, turn: false, tip: 'A ball nobody drives. Push it, cap with it, or press Z to take it over.' },
  anvil: { name: 'Anvil', tile: '', cls: 'free', r: 0, turn: true, size: { w: 1.6, h: 0.9, lo: [0.6, 0.35], hi: [6, 4] }, tip: 'A solid metal anvil. Very heavy: a ball shoves it slowly, a fast one or a bomb moves it more. It presses buttons.' },
  item: { name: 'Item pad', tile: '', cls: 'solid', r: 0.4, turn: false, tip: 'Gives an item with a few uses. Press the Item key (H) to use one. Comes back after a while, or stays as a reload station.' },
  tilt: { name: 'Tilt switch', tile: '', cls: 'solid', r: 0.45, turn: true, tip: 'Roll onto it and the whole floor tilts along its arrow for a while. Everyone feels the push.' },
  mfloor: { name: 'Moving floor', tile: '', cls: 'free', r: 0, turn: true, size: { w: 3, h: 2, lo: [0.5, 0.5], hi: [16, 16] }, tip: 'Top-down maps. A patch of floor that rides a track and carries the balls on it.' },
};
/* the free version of a tile, if it has one */
export const OBJ_OF_TILE: Record<string, ObjKind> = Object.fromEntries(OBJ_KINDS.filter((k) => OBJ[k].tile).map((k) => [OBJ[k].tile, k]));
for (const [c, k] of [['4', 'conveyor'], ['8', 'conveyor'], ['2', 'conveyor'], ['m', 'boost'], ['n', 'boost'], ['W', 'gate'], ['N', 'gate'], ['S', 'gate']] as const) OBJ_OF_TILE[c] = k;
/* a tile's angle when its free version is placed from it (conveyors and one-way walls by their arrow) */
export const TILE_ANGLE: Record<string, number> = { '6': 0, '2': 90, '4': 180, '8': 270, E: 0, S: 90, W: 180, N: 270, '5': 270, '0': 270, V: 270 };

/* the most objects a map can have */
export const OBJ_MAX = 400;
/* the most map balls (kind 'ball') a map can have: each is a ball in the game */
export const MAP_BALL_MAX = 16;
/* drawn rails: path commands per rail, points per rail once flattened, and points over all of a map's rails */
const RAIL_MAX_CMDS = 300, RAIL_MAX_PTS = 400, RAIL_MAP_PTS = 4000;
/* positions snap to 1/64 tile, sizes too, angles to 1/100 of a degree */
const OBJ_GRID = 64;
const snapPos = (v: number) => Math.round(v * OBJ_GRID) / OBJ_GRID;
const snapAng = (a: number) => {
  const r = Math.round((((a % 360) + 360) % 360) * 100) / 100;
  return r >= 360 ? 0 : r;
};
/* fan strength presets (a multiple of the fan's push) */
export const FAN_PUSHES = [0.5, 1, 1.5, 2] as const;
/* (the same presets the tile pieces use: pieces.ts LOWG_SHARES, SPRING_KICKS, MAGNET_PULLS) */
/* an elastic band's stiffness, a multiple of the speed it takes to stretch it all the way (shared/stretch.ts BAND):
   Soft, Normal, Tight, Super */
export const BAND_STIFF = [0.6, 1, 1.5, 2.4] as const;
const LOWG = [0.2, 0.35, 0.5, 0.7], SPRING = [0.75, 1, 1.2, 1.4], MAGNET = [0.5, 1, 1.5, 2], DEPTH = [0.6, 1, 1.5];

/* A kind's params as saved: known keys only, numbers snapped to the presets the game reads (defaults left out). */
function cleanParams(kind: ObjKind, p: unknown): Record<string, ObjParam> | undefined {
  if (!p || typeof p !== 'object') return undefined;
  const q = p as Record<string, unknown>;
  const out: Record<string, ObjParam> = {};
  const num = (k: string, list: readonly number[], dflt: number) => {
    if (typeof q[k] !== 'number' || !Number.isFinite(q[k])) return;
    const v = snapPreset(list, q[k] as number);
    if (v !== dflt) out[k] = v;
  };
  switch (kind) {
    /* a team conveyor moves only that team's balls (1 to 4; missing: everyone) */
    case 'conveyor':
      num('speed', CONVEYOR_SPEEDS, 1);
      if (q.team === 1 || q.team === 2 || q.team === 3 || q.team === 4) out.team = q.team;
      break;
    case 'boost':
      if (q.team === 1 || q.team === 2) out.team = q.team;
      if (q.aim === true) out.aim = true;
      break;
    /* a map ball: red or blue, else neutral */
    case 'ball': if (q.team === 1 || q.team === 2) out.team = q.team; break;
    case 'spring': num('k', SPRING, 1); break;
    case 'fan': num('k', FAN_PUSHES, 1); break;
    case 'bumper': num('k', BUMPER_KICKS, 1); break;
    case 'blackhole':
    case 'whitehole':
      if (typeof q.k === 'number' && Number.isFinite(q.k) && q.k !== 1) out.k = Math.round(Math.max(0.25, Math.min(3, q.k)) * 100) / 100;
      if (typeof q.r === 'number' && Number.isFinite(q.r) && snapPreset(HOLE_RADII, q.r) !== HOLE_RADIUS) out.r = snapPreset(HOLE_RADII, q.r);
      break;
    case 'portal': if (typeof q.to === 'string' && /^[a-z0-9]{1,12}$/i.test(q.to)) out.to = q.to; break;
    case 'kicker': if (q.flip === true) out.flip = true; break;
    case 'rail': case 'band': {
      if (kind === 'rail') num('k', [0, 0.04, 0.15, 0.4], 0.04);
      else num('k', BAND_STIFF, 1);
      if (kind === 'rail' && q.post === true) out.post = true;
      if (kind === 'band' && (q.side === 1 || q.side === -1)) out.side = q.side;
      /* a drawn rail: a CAD path (cad.ts) from its point, one open stroke, within the limits once flattened */
      const path = Array.isArray(q.path) && q.path.length <= RAIL_MAX_CMDS ? cleanPath(q.path) : undefined;
      if (path && path[0][0] === 'M' && !path.some((c, i) => (i && c[0] === 'M') || c[0] === 'Z')) {
        const n = flattenPath(path)[0]?.pts.length ?? 0;
        if (n >= 2 && n <= RAIL_MAX_PTS) out.path = path;
      }
      break;
    }
    case 'magnet': num('k', MAGNET, 1); break;
    case 'block':
      /* its material (cad.ts Mat: rubber, cushion, sticky, slick, ice, metal) and, movable, its weight 1 to 3 */
      if (typeof q.mat === 'string' && ['rubber', 'cushion', 'sticky', 'slick', 'ice', 'metal'].includes(q.mat)) out.mat = q.mat;
      if (q.mov === 1 || q.mov === 2 || q.mov === 3) out.mov = q.mov;
      break;
    case 'lowg': num('k', LOWG, 0.35); break;
    case 'water': num('k', DEPTH, 1); break;
    case 'sign': {
      if (typeof q.text !== 'string') break;
      const t = q.text.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim().slice(0, SIGN_MAX);
      if (t) out.text = t;
      break;
    }
    case 'powerup': {
      if (!Array.isArray(q.pick)) break;
      const list = [...new Set(q.pick.filter((k): k is string => typeof k === 'string' && (POWERUPS as readonly string[]).includes(k)))];
      if (list.length) out.pick = list;
      break;
    }
    /* an item pad (shared/items.ts): its item (kept even as the default: a pad without one does nothing), uses 0 to 9
       (0 unlimited) and seconds back 0 to 30 */
    /* a tilt switch (shared/tiltSwitch.ts): its push, seconds (0: a toggle), rest and way */
    case 'tilt': Object.assign(out, cleanTiltParams(q)); break;
    case 'item': {
      if (typeof q.it === 'string' && ['dash', 'blink', 'hover', 'bomb', 'mine', 'tilt'].includes(q.it)) out.it = q.it;
      if (typeof q.n === 'number' && Number.isFinite(q.n)) {
        const n = Math.max(0, Math.min(9, Math.round(q.n)));
        if (n !== 3) out.n = n;
      }
      if (typeof q.re === 'number' && Number.isFinite(q.re)) {
        const re = Math.max(0, Math.min(30, Math.round(q.re)));
        if (re !== 10) out.re = re;
      }
      break;
    }
    /* the hazards pack: shared/traps.ts cleans its own settings */
    case 'laser': case 'trap': case 'saw': case 'crusher': case 'platform': case 'mfloor':
      Object.assign(out, cleanTrapParams(q) ?? {});
      break;
  }
  return Object.keys(out).length ? out : undefined;
}

/* One object as saved, or null when it can't be one: a known kind, a point inside the map (w by h), an angle, a size
   in its kind's range, a layer the map has (layers: how many it has above the ground), known params. */
export function cleanObject(v: unknown, w: number, h: number, layers = 0): MapObject | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const kind = o.kind as ObjKind;
  if (!(OBJ_KINDS as readonly string[]).includes(kind)) return null;
  const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  if (!fin(o.x) || !fin(o.y) || o.x < 0 || o.y < 0 || o.x > w || o.y > h) return null;
  const sp = OBJ[kind];
  const out: MapObject = { id: typeof o.id === 'string' && /^[a-z0-9]{1,12}$/i.test(o.id) ? o.id : '', kind, x: snapPos(o.x), y: snapPos(o.y), angle: sp.turn && fin(o.angle) ? snapAng(o.angle) : 0 };
  if (Number.isInteger(o.layer) && (o.layer as number) > 0) {
    if ((o.layer as number) > Math.min(layers, MAX_LAYERS - 1)) return null;
    out.layer = o.layer as number;
  }
  if (sp.size) {
    const s = sp.size;
    const cl = (n: unknown, lo: number, hi: number, d: number) => (fin(n) ? Math.max(lo, Math.min(hi, snapPos(n))) : d);
    const ww = s.fixW ? s.w : cl(o.w, s.lo[0], s.hi[0], s.w), hh = cl(o.h, s.lo[1], s.hi[1], s.h);
    if (ww !== s.w) out.w = ww;
    if (hh !== s.h) out.h = hh;
  }
  if (fin(o.scale) && o.scale > 0 && o.scale <= 10 && o.scale !== 1) out.scale = Math.round(o.scale * 100) / 100;
  const params = cleanParams(kind, o.params);
  if (params) out.params = params;
  return out;
}

/* The map's objects as the game reads them (no overlap rules: those are the editor's and the server's): each one
   cleaned, ids made unique, at most OBJ_MAX. Deterministic, so the server and every client read the same list. */
export function readObjects(def: Pick<MapDef, 'objects' | 'tiles' | 'layers'>): MapObject[] {
  if (!Array.isArray(def.objects) || !def.objects.length) return [];
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const layers = Array.isArray(def.layers) ? def.layers.length : 0;
  const out: MapObject[] = [];
  const ids = new Set<string>();
  let railPts = 0, balls = 0;
  for (const raw of def.objects) {
    if (out.length >= OBJ_MAX) break;
    const o = cleanObject(raw, w, h, layers);
    if (!o) continue;
    /* (map balls past MAP_BALL_MAX are left out) */
    if (o.kind === 'ball' && ++balls > MAP_BALL_MAX) continue;
    if (o.kind === 'rail' || o.kind === 'band') {
      /* (rails and bands past the map's budget of points are left out) */
      const n = railPoints(resolveObj(o)).length;
      if (railPts + n > RAIL_MAP_PTS) continue;
      railPts += n;
    }
    if (!o.id || ids.has(o.id)) {
      let n = out.length;
      while (ids.has(`o${n}`)) n++;
      o.id = `o${n}`;
    }
    ids.add(o.id);
    out.push(o);
  }
  return out;
}

/* ---------- geometry ---------- */

/* an object resolved: its frame (u along its arrow, v = u turned 90° clockwise across it), size, layer, strength */
export interface RObj {
  i: number;
  o: MapObject;
  kind: ObjKind;
  x: number;
  y: number;
  ux: number;
  uy: number;
  w: number;
  h: number;
  l: number;
  /* the kind's strength: a conveyor's speed, a spring's, fan's or magnet's k, a zone's share (flip: -1) */
  k: number;
}
const RAD = Math.PI / 180;
/* (snapped so right angles come out exact: 0, 1 and -1) */
const tidy = (v: number) => Math.round(v * 1e12) / 1e12;
function frameOf(angle: number): [number, number] {
  const a = angle * RAD;
  return [tidy(dcos(a)), tidy(dsin(a))];
}
export function resolveObj(o: MapObject, i = 0): RObj {
  const sp = OBJ[o.kind];
  const [ux, uy] = frameOf(o.angle);
  const num = (k: string, d: number) => (typeof o.params?.[k] === 'number' ? (o.params[k] as number) : d);
  const k = o.kind === 'conveyor' ? num('speed', 1) : o.kind === 'lowg' ? num('k', 0.35) : o.kind === 'flip' ? -1 : o.kind === 'rail' ? num('k', 0.04) : num('k', 1);
  return { i, o, kind: o.kind, x: o.x, y: o.y, ux, uy, w: o.w ?? sp.size?.w ?? 1, h: o.h ?? sp.size?.h ?? 1, l: o.layer ?? 0, k };
}
/* Where its effect is, in its own frame: a along its arrow (a0 to a1), b across (b0 to b1). */
export function objBox(r: RObj): [number, number, number, number] {
  switch (r.kind) {
    case 'fan': return [-0.5, r.w - 0.5, -r.h / 2, r.h / 2];
    case 'spring': return [-0.5, 0.5, -0.45, 0.45];
    case 'kicker': return [-0.5, 0.5, -0.5, 0.5];
    case 'gate': return [-0.05, 0.05, -r.h / 2, r.h / 2];
    case 'rail': case 'band': return [0, r.w, -0.08, 0.08];
    case 'conveyor': case 'magnet': case 'block': case 'anvil': case 'lowg': case 'flip': case 'water': return [-r.w / 2, r.w / 2, -r.h / 2, r.h / 2];
    default: {
      const s = Math.max(OBJ[r.kind].r, 0.3);
      return [-s, s, -s, s];
    }
  }
}
/* a point of its frame (a along, b across) on the map */
export const objAt = (r: Pick<RObj, 'x' | 'y' | 'ux' | 'uy'>, a: number, b: number): [number, number] => [r.x + r.ux * a - r.uy * b, r.y + r.uy * a + r.ux * b];
/* a map point in its frame: [a, b] */
export function objLocal(r: Pick<RObj, 'x' | 'y' | 'ux' | 'uy'>, x: number, y: number): [number, number] {
  const dx = x - r.x, dy = y - r.y;
  return [dx * r.ux + dy * r.uy, -dx * r.uy + dy * r.ux];
}
/* its box's corners on the map, clockwise */
export function objCorners(r: RObj, pad = 0): [number, number][] {
  const [a0, a1, b0, b1] = objBox(r);
  return [objAt(r, a0 - pad, b0 - pad), objAt(r, a1 + pad, b0 - pad), objAt(r, a1 + pad, b1 + pad), objAt(r, a0 - pad, b1 + pad)];
}
/* is (x, y) inside its box? */
export function inObj(r: RObj, x: number, y: number) {
  const dx = x - r.x, dy = y - r.y;
  const a = dx * r.ux + dy * r.uy, b = -dx * r.uy + dy * r.ux;
  const bx = objBox(r);
  return a >= bx[0] && a <= bx[1] && b >= bx[2] && b <= bx[3];
}

/* A rail's line on the map: its drawn path (from its point, turned by its angle) flattened, or a straight line w long
   along its angle. Points snapped to the CAD grid, so every engine gets the same. */
const railCache = new WeakMap<MapObject, [number, number][]>();
export function railPoints(r: RObj): [number, number][] {
  const hit = railCache.get(r.o);
  if (hit) return hit;
  let pts: [number, number][];
  const path = r.o.params?.path as unknown as PathCmd[] | undefined;
  if (path) {
    const raw = flattenPath(path)[0]?.pts ?? [];
    pts = raw.map(([a, b]) => [snapCad(r.x + r.ux * a - r.uy * b), snapCad(r.y + r.uy * a + r.ux * b)]);
  } else pts = [[r.x, r.y], [snapCad(r.x + r.ux * r.w), snapCad(r.y + r.uy * r.w)]];
  /* (no zero-length steps) */
  const out: [number, number][] = [];
  for (const p of pts) if (!out.length || Math.abs(p[0] - out[out.length - 1][0]) + Math.abs(p[1] - out[out.length - 1][1]) > 1e-6) out.push(p);
  railCache.set(r.o, out);
  return out;
}
/* a rail's path in map coordinates (a straight one: from its point to its end), for the editor */
export function railPathAbs(r: RObj): PathCmd[] {
  const path = r.o.params?.path as unknown as PathCmd[] | undefined;
  const at = (a: number, b: number): [number, number] => [r.x + r.ux * a - r.uy * b, r.y + r.uy * a + r.ux * b];
  if (!path) return [['M', r.x, r.y], ['L', ...at(r.w, 0)]];
  return path.map((c): PathCmd => {
    switch (c[0]) {
      case 'M': return ['M', ...at(c[1], c[2])];
      case 'L': return ['L', ...at(c[1], c[2])];
      case 'C': return ['C', ...at(c[1], c[2]), ...at(c[3], c[4]), ...at(c[5], c[6])];
      case 'A': return ['A', ...at(c[1], c[2]), c[3]];
      default: return c;
    }
  });
}
/* A rail object for a path in map coordinates: its point is the path's start, angle 0, the path relative to it (kind:
   'band' for an elastic band, drawn the same way; an object kept keeps its own kind) */
export function railFromPath(id: string, cmds: PathCmd[], keep?: MapObject, kind: 'rail' | 'band' = keep?.kind === 'band' ? 'band' : 'rail'): MapObject {
  const x0 = (cmds[0] as ['M', number, number])[1], y0 = (cmds[0] as ['M', number, number])[2];
  const rel = (x: number, y: number): [number, number] => [snapCad(x - x0), snapCad(y - y0)];
  const path = cmds.map((c): PathCmd => {
    switch (c[0]) {
      case 'M': return ['M', ...rel(c[1], c[2])];
      case 'L': return ['L', ...rel(c[1], c[2])];
      case 'C': return ['C', ...rel(c[1], c[2]), ...rel(c[3], c[4]), ...rel(c[5], c[6])];
      case 'A': return ['A', ...rel(c[1], c[2]), c[3]];
      default: return c;
    }
  });
  const params: Record<string, ObjParam> = { ...(keep?.params ?? {}), path };
  const o: MapObject = { id, kind, x: Math.round(x0 * OBJ_GRID) / OBJ_GRID, y: Math.round(y0 * OBJ_GRID) / OBJ_GRID, angle: 0, params };
  if (keep?.layer) o.layer = keep.layer;
  /* (the point snapped to 1/64: the path keeps its start where it was) */
  const dx = o.x - x0, dy = o.y - y0;
  if (dx || dy) params.path = path.map((c): PathCmd => {
    switch (c[0]) {
      case 'M': case 'L': return [c[0], snapCad(c[1] - dx), snapCad(c[2] - dy)] as PathCmd;
      case 'C': return ['C', snapCad(c[1] - dx), snapCad(c[2] - dy), snapCad(c[3] - dx), snapCad(c[4] - dy), snapCad(c[5] - dx), snapCad(c[6] - dy)];
      case 'A': return ['A', snapCad(c[1] - dx), snapCad(c[2] - dy), c[3]];
      default: return c;
    }
  });
  return o;
}
/* a path the other way round (to extend a rail from its start) */
export function reversePath(cmds: PathCmd[]): PathCmd[] {
  const pts: [number, number][] = [];
  let cur: [number, number] = [0, 0];
  for (const c of cmds) if (c[0] !== 'Z') { cur = c[0] === 'C' ? [c[5], c[6]] : [c[1], c[2]]; pts.push(cur); }
  const out: PathCmd[] = [['M', ...pts[pts.length - 1]]];
  for (let i = cmds.length - 1; i >= 1; i--) {
    const c = cmds[i], to = pts[i - 1];
    if (c[0] === 'L') out.push(['L', ...to]);
    else if (c[0] === 'C') out.push(['C', c[3], c[4], c[1], c[2], ...to]);
    else if (c[0] === 'A') out.push(['A', ...to, -c[3]]);
  }
  return out;
}
/* Ramer-Douglas-Peucker: the points that keep a line within eps of the original */
export function simplifyLine(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = pts[i], b = pts[j], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy);
    let best = -1, far = eps;
    for (let k = i + 1; k < j; k++) {
      const p = pts[k];
      const d = L < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / L;
      if (d > far) { far = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/* ---------- the per-map index ---------- */

export interface ObjIndex {
  w: number;
  h: number;
  list: RObj[];
  /* the objects by what they do (each in map order) */
  conv: RObj[];
  wind: RObj[];
  spring: RObj[];
  zone: RObj[];
  /* kickers: launch ramps (top-down maps) or curved kickers (gravity maps) */
  kick: RObj[];
  magnet: RObj[];
  /* fixed wall blocks (movable ones are contraptions' props) */
  block: RObj[];
  gate: RObj[];
  cannon: RObj[];
  sign: RObj[];
  rail: RObj[];
  /* water pools (water.ts) */
  water: RObj[];
  /* elastic bands (shared/stretch.ts) */
  band: RObj[];
  /* the area objects whose box (a magnet: its reach) touches each cell, by layer * w * h + y * w + x */
  cells: Map<number, number[]>;
}
/* a magnet's reach past its face, plus a ball (pieces.ts PIECE.magnetReach and the ball's radius) */
const MAGNET_REACH = 2;
/* how far from an elastic band's line a ball can feel it (shared/stretch.ts): a grown ball's radius and a bit for a
   two-sided band; a one-sided one's pocket (BAND.depth) and that again */
export const BAND_REACH_TWO = 1.1, BAND_REACH_ONE = 2.7;
const AREA = new Set<ObjKind>(['conveyor', 'fan', 'spring', 'lowg', 'flip', 'kicker', 'magnet', 'water']);

export function buildObjIndex(def: Pick<MapDef, 'objects' | 'tiles' | 'layers'>): ObjIndex | null {
  const objs = readObjects(def);
  if (!objs.length) return null;
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const ix: ObjIndex = { w, h, list: [], conv: [], wind: [], spring: [], zone: [], kick: [], magnet: [], block: [], gate: [], cannon: [], sign: [], rail: [], water: [], band: [], cells: new Map() };
  objs.forEach((o, i) => {
    const r = resolveObj(o, i);
    ix.list.push(r);
    const into = r.kind === 'conveyor' ? ix.conv : r.kind === 'fan' ? ix.wind : r.kind === 'spring' ? ix.spring : r.kind === 'lowg' || r.kind === 'flip' ? ix.zone
      : r.kind === 'kicker' ? ix.kick : r.kind === 'magnet' ? ix.magnet : r.kind === 'gate' ? ix.gate : r.kind === 'cannon' ? ix.cannon : r.kind === 'rail' ? ix.rail : r.kind === 'sign' ? ix.sign : r.kind === 'water' ? ix.water : r.kind === 'band' ? ix.band : null;
    into?.push(r);
    if (r.kind === 'block' && !isMovableObj(def as Parameters<typeof isMovableObj>[0], o.id)) ix.block.push(r);
    if (r.kind === 'rail' || r.kind === 'band') {
      /* a rail: every cell within a tile and a half of its line; a band: within a grown ball of it, and a one-sided
         band's pocket behind it too (shared/stretch.ts BAND_REACH) */
      const pts = railPoints(r);
      const add = new Set<number>();
      const R = r.kind === 'rail' ? 1.5 : r.o.params?.side ? BAND_REACH_ONE : BAND_REACH_TWO;
      for (let k = 0; k + 1 < pts.length; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
        for (let y = Math.max(0, Math.floor(Math.min(ay, by) - R)); y <= Math.min(h - 1, Math.floor(Math.max(ay, by) + R)); y++)
          for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - R)); x <= Math.min(w - 1, Math.floor(Math.max(ax, bx) + R)); x++) add.add(r.l * w * h + y * w + x);
      }
      for (const k of add) {
        const list = ix.cells.get(k);
        if (list) list.push(i);
        else ix.cells.set(k, [i]);
      }
      return;
    }
    if (!AREA.has(r.kind)) return;
    const pts = objCorners(r, r.kind === 'magnet' ? MAGNET_REACH + 0.5 : 0.02);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(w - 1, Math.floor(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(h - 1, Math.floor(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = r.l * w * h + y * w + x;
      const list = ix.cells.get(k);
      if (list) list.push(i);
      else ix.cells.set(k, [i]);
    }
  });
  return ix;
}
/* the map's objects (a multi-layer map's are on its ground view) */
export const objIndexOf = (m: ParsedMap | null | undefined): ObjIndex | null => (m ? (m.layers?.[0] ?? m).objIx ?? null : null);
/* the area objects near (x, y) on layer l, in map order */
export function objsNear(ix: ObjIndex, x: number, y: number, l: number): number[] | undefined {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= ix.w || cy >= ix.h) return undefined;
  return ix.cells.get(l * ix.w * ix.h + cy * ix.w + cx);
}

/* a conveyor strip's team (params.team): it moves only that team's balls; 0 moves everyone */
export const objTeam = (o: MapObject): number => {
  const t = o.params?.team;
  return t === 1 || t === 2 || t === 3 || t === 4 ? t : 0;
};
/* Conveyor strips: their push at (x, y) on layer l (a sum of unit vectors times their speeds) into out, for a ball of
   `team` (team strips skip the others) */
export function objConveyorAt(ix: ObjIndex, x: number, y: number, l: number, out: [number, number], team = 0) {
  const near = objsNear(ix, x, y, l);
  if (!near) return;
  for (const i of near) {
    const r = ix.list[i];
    if (r.kind !== 'conveyor' || !inObj(r, x, y)) continue;
    const t = objTeam(r.o);
    if (t && t !== team) continue;
    out[0] += r.ux * r.k;
    out[1] += r.uy * r.k;
  }
}
/* Zones: gravity's share at (x, y) on layer l: the first zone it's in (a flip zone -1), else 1 */
export function objZoneAt(ix: ObjIndex, x: number, y: number, l: number): number {
  const near = objsNear(ix, x, y, l);
  if (!near) return 1;
  for (const i of near) {
    const r = ix.list[i];
    if ((r.kind === 'lowg' || r.kind === 'flip') && inObj(r, x, y)) return r.k;
  }
  return 1;
}
/* Water pools: the depth of the deepest one (x, y) on layer l is in, 0 when none */
export function objWaterAt(ix: ObjIndex, x: number, y: number, l: number): number {
  if (!ix.water.length) return 0;
  const near = objsNear(ix, x, y, l);
  if (!near) return 0;
  let k = 0;
  for (const i of near) {
    const r = ix.list[i];
    if (r.kind === 'water' && r.k > k && inObj(r, x, y)) k = r.k;
  }
  return k;
}
/* the cells a magnet block covers (whose middle is inside it), and the cells an elastic band's line crosses (a
   one-sided band's pocket behind it too): walls to bots and the reachability check */
export function objWallCells(ix: ObjIndex | null, l: number): Set<number> | null {
  if (!ix || (!ix.magnet.length && !ix.band.length && !ix.block.length)) return null;
  const out = new Set<number>();
  for (const r of ix.band) {
    if (r.l !== l) continue;
    const pts = railPoints(r);
    const side = r.o.params?.side === 1 || r.o.params?.side === -1 ? (r.o.params.side as number) : 0;
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 1e-9) continue;
      /* (the pocket: into it is against the side's normal, 1.5 tiles: shared/stretch.ts BAND.depth) */
      const nx = (by - ay) / L * side, ny = -(bx - ax) / L * side;
      const n = Math.ceil(L / 0.1);
      for (let i = 0; i <= n; i++) {
        const px = ax + ((bx - ax) * i) / n, py = ay + ((by - ay) * i) / n;
        for (let j = 0; j <= (side ? 3 : 0); j++) {
          const qx = px - nx * j * 0.5, qy = py - ny * j * 0.5;
          const cx = Math.floor(qx), cy = Math.floor(qy);
          if (cx >= 0 && cy >= 0 && cx < ix.w && cy < ix.h) out.add(cy * ix.w + cx);
        }
      }
    }
  }
  for (const r of [...ix.magnet, ...ix.block]) {
    if (r.l !== l) continue;
    const pts = objCorners(r);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(ix.h - 1, Math.floor(Math.max(...ys))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(ix.w - 1, Math.floor(Math.max(...xs))); x++) if (inObj(r, x + 0.5, y + 0.5)) out.add(y * ix.w + x);
  }
  return out.size ? out : null;
}
/* the sign a ball at (x, y) on layer l reads (within half a tile of it), if any */
export function objSignAt(ix: ObjIndex | null, x: number, y: number, l: number): string | null {
  if (!ix?.sign.length) return null;
  for (const r of ix.sign) if (r.l === l && (x - r.x) ** 2 + (y - r.y) ** 2 < 0.36) return String(r.o.params?.text ?? '') || null;
  return null;
}

/* ---------- features (map.ts parseMap) ---------- */

/* how far from its point an object feature can be touched (the largest touch: a portal's 0.375 plus a grown ball):
   it's listed in every cell of that square, so the cells the game scans round a ball always find it */
export const OBJ_TOUCH = 0.9;
/* The features the objects add, in map order: spikes, holes, bumpers, boosts, powerups, portals. pairs: portal
   features to pair (by index into the returned list). */
export function objFeatures(ix: ObjIndex): { r: RObj; type: FeatureType; team: number; extra: Partial<Feature> }[] {
  const out: { r: RObj; type: FeatureType; team: number; extra: Partial<Feature> }[] = [];
  for (const r of ix.list) {
    const p = r.o.params ?? {};
    const k = typeof p.k === 'number' ? p.k : 1;
    const hr = typeof p.r === 'number' ? { holeR: p.r } : {};
    switch (r.kind) {
      case 'spike': out.push({ r, type: 'spike', team: 0, extra: {} }); break;
      case 'blackhole': out.push({ r, type: 'spike', team: 0, extra: { hole: true, holeK: k, ...hr } }); break;
      case 'whitehole': out.push({ r, type: 'whitehole', team: 0, extra: { holeK: k, holePush: true, ...hr } }); break;
      case 'bumper': out.push({ r, type: 'bumper', team: 0, extra: k === 1 ? {} : { kick: k } }); break;
      case 'boost': out.push({ r, type: 'boost', team: p.team === 1 || p.team === 2 ? p.team : 0, extra: p.aim ? { dir: [r.ux, r.uy] } : {} }); break;
      case 'powerup': out.push({ r, type: 'powerup', team: 0, extra: Array.isArray(p.pick) && p.pick.length ? { pick: p.pick as Feature['pick'] } : {} }); break;
      case 'portal': out.push({ r, type: 'portal', team: 0, extra: {} }); break;
    }
  }
  return out;
}
/* Portal objects paired: each by params.to with the portal object of that id (either way round names it), the first
   pairing of each winning. [a, b] indices into ix.list. */
export function objPortalPairs(ix: ObjIndex): [number, number][] {
  const byId = new Map(ix.list.filter((r) => r.kind === 'portal').map((r) => [r.o.id, r.i]));
  const taken = new Set<number>();
  const out: [number, number][] = [];
  for (const r of ix.list) {
    if (r.kind !== 'portal' || taken.has(r.i)) continue;
    const to = r.o.params?.to;
    const j = typeof to === 'string' ? byId.get(to) : undefined;
    if (j === undefined || j === r.i || taken.has(j)) continue;
    taken.add(r.i);
    taken.add(j);
    out.push([r.i, j]);
  }
  return out;
}

/* ---------- the overlap rules ---------- */

/* What placing (or keeping) object o would break: refuse (the editor won't, the server drops it) or warn (allowed).
   m: the map without its objects (or with: objects are skipped by `skip`, their ids); others: the other objects. */
export function objProblem(m: ParsedMap, o: MapObject, others: readonly MapObject[]): { refuse?: string; warn?: string } {
  const sp = OBJ[o.kind];
  if (o.x < 0 || o.y < 0 || o.x > m.w || o.y > m.h) return { refuse: 'Outside the map.' };
  const l = o.layer ?? 0;
  const v = (l && m.layers?.[l]) || m;
  if (sp.cls === 'free') return {};
  const R = sp.r;
  /* flags and spawns: nothing solid or sharp on them */
  for (const f of m.features) {
    if ((f.layer ?? 0) !== l || f.obj !== undefined) continue;
    if ((f.type === 'flag' || f.type === 'spawn') && (f.cx - o.x) ** 2 + (f.cy - o.y) ** 2 < (R + 0.5) ** 2) return { refuse: `${sp.name}: too close to a ${f.type === 'flag' ? 'flag' : 'spawn'}.` };
  }
  let warn: string | undefined;
  const no = (why: string) => (sp.cls === 'warn' ? ((warn ??= `${sp.name} ${why}: allowed, but check it plays fair.`), false) : true);
  /* walls (corners counted whole; curved pieces and drawn walls read as wall on the grid) */
  wall: for (let cy = Math.floor(o.y - R); cy <= Math.floor(o.y + R); cy++) for (let cx = Math.floor(o.x - R); cx <= Math.floor(o.x + R); cx++) {
    const c = cx < 0 || cy < 0 || cx >= v.w || cy >= v.h ? '#' : v.grid[cy][cx];
    if (!isSolidChar(c) && !isDiagChar(c)) continue;
    const nx = Math.max(cx, Math.min(o.x, cx + 1)), ny = Math.max(cy, Math.min(o.y, cy + 1));
    if ((nx - o.x) ** 2 + (ny - o.y) ** 2 < R * R - 1e-9) {
      if (no('overlaps a wall')) return { refuse: `${sp.name} can't overlap a wall.` };
      break wall;
    }
  }
  /* the tile pieces of the solid kinds */
  const SOLID_TILE = new Set<FeatureType>(['portal', 'powerup', 'bumper', 'whitehole', 'boost']);
  for (const f of m.features) {
    if ((f.layer ?? 0) !== l || f.obj !== undefined) continue;
    const solid = SOLID_TILE.has(f.type) || (f.type === 'spike' && f.hole);
    if (solid && (f.cx - o.x) ** 2 + (f.cy - o.y) ** 2 < (R + 0.4) ** 2 && no(`overlaps a ${f.type === 'spike' ? 'black hole' : f.type}`)) return { refuse: `${sp.name} can't overlap the ${f.type === 'spike' ? 'black hole' : f.type} there.` };
  }
  for (let y = Math.floor(o.y - 1); y <= Math.floor(o.y + 1); y++) for (let x = Math.floor(o.x - 1); x <= Math.floor(o.x + 1); x++) {
    if (v.grid[y]?.[x] === 'V' && (x + 0.5 - o.x) ** 2 + (y + 0.5 - o.y) ** 2 < (R + 0.6) ** 2 && no('overlaps a cannon')) return { refuse: `${sp.name} can't overlap the cannon there.` };
  }
  /* other solid objects */
  for (const q of others) {
    if (q.id === o.id || (q.layer ?? 0) !== l) continue;
    const qs = OBJ[q.kind];
    if (!qs || qs.cls === 'free') continue;
    if (sp.cls === 'warn' && qs.cls === 'warn') continue;
    if ((q.x - o.x) ** 2 + (q.y - o.y) ** 2 < (R + qs.r) ** 2 - 1e-9) {
      const solidBoth = sp.cls === 'solid' && qs.cls === 'solid';
      if (solidBoth) return { refuse: `${sp.name} can't overlap the ${qs.name.toLowerCase()} there.` };
      warn ??= `${sp.cls === 'warn' ? sp.name : qs.name} overlaps a ${(sp.cls === 'warn' ? qs.name : sp.name).toLowerCase()}: allowed, but check it plays fair.`;
    }
  }
  return warn ? { warn } : {};
}

/* MapDef.objects as saved by the server: each cleaned (readObjects), then the overlap rules, in order: an object that
   breaks them (against the map and the objects kept before it) is dropped. */
function cleanObjects(v: unknown, def: MapDef): MapObject[] | undefined {
  if (!Array.isArray(v) || !v.length || !Array.isArray(def?.tiles) || !def.tiles.length) return undefined;
  const list = readObjects({ objects: v as MapObject[], tiles: def.tiles, layers: def.layers });
  if (!list.length) return undefined;
  let m: ParsedMap;
  try {
    m = parseMap({ ...def, objects: undefined });
  } catch {
    return undefined;
  }
  const kept: MapObject[] = [];
  for (const o of list) if (!objProblem(m, o, kept).refuse) kept.push(o);
  return kept.length ? kept : undefined;
}

/* a new object id, not one of `taken` */
export function newObjId(taken: Iterable<string>): string {
  const t = new Set(taken);
  for (;;) {
    const id = Math.random().toString(36).slice(2, 10);
    if (/^[a-z0-9]{1,12}$/.test(id) && !t.has(id)) return id;
  }
}

/* A server's cleaned map (`out`, every other field already cleaned) with the free objects of the map it came from
   (`src`), cleaned and checked against it. */
export function withObjects(src: Pick<MapDef, 'objects'>, out: MapDef): MapDef {
  if (src?.objects !== undefined) out.objects = cleanObjects(src.objects, out);
  return out;
}
