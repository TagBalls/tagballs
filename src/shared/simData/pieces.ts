/* The data in pieces.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   pieces.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import { WATER_TILE } from '../constants';
import { charAt, isDiagChar, isSolidChar, type MapDef, type ParsedMap } from '../map';
import { dcos, dsin } from '../cad';
import { CANNON_STAY_LIVE } from '../cannonSpinLive';
import { objIndexOf, objsNear, railPoints, type ObjIndex, type RObj } from '../objects';
import { ALL_TRACKS, TRACK_A, TRACK_B, floorOf, layerOf, trackOf, type LayerZone } from '../layers';
import { Chain, Edge, Vec2 } from './geom';
import { CAT_WALL } from './air';
import type { BodyLike, BuildWorldLike } from './bodyLike';

export const LOOP_BOOST_CHAR = 'q', LOOP_PLAIN_CHAR = 's', CANNON_CHAR = 'V', SPRING_CHAR = '5', FAN_CHAR = '0';
/* The gravity pieces (gravity maps, below): a low-gravity zone and a gravity flip zone (painted floor), a grind rail
   (its anchor tile; it runs `len` tiles), a kicker (a curved launch ramp in one tile) and a magnet wall (a wall tile,
   which pulls on any map). */
export const LOWG_CHAR = ':', FLIP_CHAR = '|', RAIL_CHAR = '/', KICKER_CHAR = ',', MAGNET_CHAR = '+';
export const PIECE_CHARS = 'qsV50:|/,+';
/* the pieces that need gravity (a cannon, a magnet wall, a spring and a fan work on any map) */
export const GRAVITY_PIECE_CHARS = 'qs:|/,';
export const LOOP_SIZES = [7, 9] as const;

export const PIECE = {
  /* a booster loop's kick at the bottom: speed² = loopK · gravity · (loop radius − ball radius). Rolling all the way
     round needs 11/3 of g·r with no losses (a rolling ball); the rest covers friction and drag. */
  loopK: 7.5,
  /* the booster only kicks a ball already rolling along the floor at least this fast (tiles/s) */
  loopKickMin: 1,
  /* cannon: a ball whose center comes this close to its middle is taken in */
  cannonIn: 0.6,
  /* shot speed (tiles/s) from no charge to full; a boost is about 20 */
  cannonMin: 9,
  cannonMax: 25,
  /* ticks to a full charge (0.8 s), the longest you can stay in (10 s while CANNON_STAY_LIVE, else 3 s; then it fires),
     the countdown shown before that (3 s), and its rest after a shot (1 s) */
  cannonCharge: 48,
  cannonMaxIn: CANNON_STAY_LIVE ? 600 : 180,
  cannonWarn: 180,
  cannonRest: 60,
  /* the barrel turns toward the keys' way by this many aim steps a tick: 240 steps a turn, 2 a tick = 180°/s */
  aimSteps: 240,
  aimTurn: 2,
  /* CANNON_SPIN_LIVE: Left / Right turn it 1 step a tick (90°/s) for the first aimRamp ticks, 2 for as many again,
     then aimSpin (270°/s, a full turn in about 1.4 s); one tick's tap is 1.5° */
  aimSpin: 3,
  aimRamp: 6,
  springSpeed: 20,
  /* fan: how far up it blows (tiles), its push at the fan and at the top of its reach (a share), and the rising speed
     it stops pushing at (tiles/s), and its drag on your rise and fall (per second) */
  fanReach: 6,
  fanAccel: 26,
  fanTop: 0.4,
  fanMaxRise: 7,
  fanDrag: 2.5,
  /* low-gravity zone: gravity there is this share of the map's, unless the zone sets its own (LOWG_SHARES) */
  lowG: 0.35,
  /* grind rail: on it a ball slides with no friction and only this drag (per second; RAIL_DRAGS), and moving away
     from it is cancelled, so it stays on at any speed until it jumps, drops (down) or runs off an end. A ball going
     along it at railMin tiles/s or more whose underside comes within railSnap of it is pulled straight on. */
  railDrag: 0.04,
  railMin: 3,
  railSnap: 0.15,
  /* a rail's length in tiles (along x): the default, and the longest */
  railLen: 4,
  railLenMax: 16,
  /* kicker: the curve's radius (tiles) and the lip's angle; R·sin(lip) = 1, so it fills its tile's width and its lip
     is R·(1 − cos lip) ≈ 0.41 tiles high */
  kickR: Math.SQRT2,
  kickLip: 45,
  /* magnet wall: within magnetReach tiles of its face (the ball's surface to the wall) it pulls a ball in, strongest at
     the face and nothing at the reach (easing off with the gap's square): magnetG of gravity on a gravity map (enough to hang from a ceiling), magnetTop
     tiles/s² on a top-down map; times the wall's own pull (MAGNET_PULLS). Pressing away from it switches it off. */
  magnetReach: 2,
  magnetG: 1.6,
  magnetTop: 6,
  /* top-down springs and fans (and any turned to a way other than up): a spring sets your speed along its way to
     springTop (tiles/s; a boost adds 17.5) times its strength; a fan's wind pushes windAccel tiles/s² at the fan, fanTop
     of it at the far end, until you go windMax along it. (On a gravity map a turned fan uses the fan's own lift.) */
  springTop: 16,
  windAccel: 5,
  windMax: 9,
} as const;

/* the inspector's presets for the gravity pieces' one setting (PieceOpt.k); a saved k snaps to the nearest */
export const LOWG_SHARES = [0.2, 0.35, 0.5, 0.7] as const;
export const RAIL_DRAGS = [0, 0.04, 0.15, 0.4] as const;
export const MAGNET_PULLS = [0.5, 1, 1.5, 2] as const;
/* a spring's launch, as a multiple of springSpeed: Soft, Normal, Strong, Huge */
export const SPRING_KICKS = [0.75, 1, 1.2, 1.4] as const;
/* a water tile's depth (shared/water.ts), scaling its slowdown and buoyancy: Shallow, Normal, Deep */
export const WATER_DEPTHS = [0.6, 1, 1.5] as const;
/* a rail's ways (eighths of a turn, as PieceOpt.dir): flat →, down ↘, up ↗; a kicker's launch: ↗ ↖ (on the floor),
   ↘ ↙ (hanging from a ceiling) */
export const RAIL_DIRS = [0, 1, 7] as const;
export const KICK_DIRS = [7, 5, 1, 3] as const;
const snapTo = (list: readonly number[], v: number) => list.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), list[0]);

/* dir: a cannon's first aim, a rail's or kicker's way (eighths of a turn from →, clockwise); size: a loop's; k: a
   low-gravity zone's share, a rail's drag or a magnet's pull; len: a rail's length in tiles */
/* post: a rail's support posts are drawn (1; looks only, missing = none) */
/* col: a sand tile's color (shared/sand.ts SAND_COLORS); rim: 0 = a ball pit tile without its low rim (shared/pit.ts) */
interface PieceOpt { dir?: number; size?: number; k?: number; len?: number; post?: number; col?: number; rim?: number }
/* MapDef.pieceOpts as saved: valid keys, a direction 0-7 (eighths of a turn from →, clockwise), a loop size, a
   setting 0 to 3 and a rail length */
export function cleanPieceOpts(v: unknown): MapDef['pieceOpts'] {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, PieceOpt> = {};
  for (const [k, o] of Object.entries(v as Record<string, PieceOpt>)) {
    if (!/^\d{1,4},\d{1,4}$/.test(k) || !o || typeof o !== 'object') continue;
    const e: PieceOpt = {};
    if (Number.isInteger(o.dir) && o.dir! >= 0 && o.dir! < 8) e.dir = o.dir;
    if ((LOOP_SIZES as readonly unknown[]).includes(o.size)) e.size = o.size;
    if (typeof o.k === 'number' && Number.isFinite(o.k) && o.k >= 0 && o.k <= 3) e.k = Math.round(o.k * 100) / 100;
    if (Number.isInteger(o.len) && o.len! >= 1 && o.len! <= PIECE.railLenMax) e.len = o.len;
    if (o.post === 1) e.post = 1;
    if (Number.isInteger(o.col) && o.col! >= 1 && o.col! <= 7) e.col = o.col;
    if (o.rim === 0) e.rim = 0;
    if (e.dir !== undefined || e.size !== undefined || e.k !== undefined || e.len !== undefined || e.post !== undefined || e.col !== undefined || e.rim !== undefined) out[k] = e;
  }
  return Object.keys(out).length ? out : undefined;
}

/* The editor: a second click on a cannon turns its first aim an eighth of a turn clockwise; on a loop it switches the
   size; on a rail or kicker it turns it to its next way. Null for anything else. */
export function cyclePieceOpt(def: MapDef, x: number, y: number): MapDef | null {
  const c = def.tiles[y]?.[x], k = `${x},${y}`;
  const o = { ...(def.pieceOpts?.[k] ?? {}) };
  const next = (list: readonly number[], d: number) => list[(Math.max(0, list.indexOf(d)) + 1) % list.length];
  if (c === CANNON_CHAR || c === SPRING_CHAR || c === FAN_CHAR) o.dir = ((o.dir ?? 6) + 1) % 8;
  else if (c === LOOP_BOOST_CHAR || c === LOOP_PLAIN_CHAR) o.size = (o.size ?? LOOP_SIZES[0]) === LOOP_SIZES[0] ? LOOP_SIZES[1] : LOOP_SIZES[0];
  else if (c === RAIL_CHAR || c === KICKER_CHAR) {
    const list = c === RAIL_CHAR ? RAIL_DIRS : KICK_DIRS;
    o.dir = next(list, o.dir ?? list[0]);
    if (o.dir === list[0]) delete o.dir;
    return setPieceOpt(def, [[x, y]], { dir: o.dir });
  } else return null;
  if (o.dir === 6) delete o.dir;
  if (o.size === LOOP_SIZES[0]) delete o.size;
  const all = { ...(def.pieceOpts ?? {}) };
  if (Object.keys(o).length) all[k] = o;
  else delete all[k];
  return { ...def, pieceOpts: Object.keys(all).length ? all : undefined };
}

/* Sets (or, undefined, clears) some of the pieceOpts fields on every one of `cells`, keeping the rest (the editor's
   inspector: a zone's strength, a rail's way, length and drag, a magnet's pull). */
export function setPieceOpt(def: MapDef, cells: readonly (readonly [number, number])[], patch: Partial<PieceOpt>): MapDef {
  const all: Record<string, PieceOpt> = { ...(def.pieceOpts ?? {}) };
  for (const [x, y] of cells) {
    const k = `${x},${y}`;
    const o: PieceOpt = { ...(all[k] ?? {}) };
    for (const [f, v] of Object.entries(patch) as [keyof PieceOpt, number | undefined][]) {
      if (v === undefined) delete o[f];
      else o[f] = v;
    }
    if (Object.keys(o).length) all[k] = o;
    else delete all[k];
  }
  return { ...def, pieceOpts: Object.keys(all).length ? all : undefined };
}

/* a gravity piece's setting as the game reads it: its own k snapped to the presets, else the default */
export function pieceK(def: Pick<MapDef, 'pieceOpts'>, x: number, y: number, c: string): number {
  const k = def.pieceOpts?.[`${x},${y}`]?.k;
  const has = typeof k === 'number' && Number.isFinite(k);
  if (c === LOWG_CHAR) return has ? snapTo(LOWG_SHARES, k) : PIECE.lowG;
  if (c === RAIL_CHAR) return has ? snapTo(RAIL_DRAGS, k) : PIECE.railDrag;
  if (c === MAGNET_CHAR) return has ? snapTo(MAGNET_PULLS, k) : 1;
  if (c === SPRING_CHAR) return has ? snapTo(SPRING_KICKS, k) : 1;
  if (c === WATER_TILE) return has ? snapTo(WATER_DEPTHS, k) : 1;
  return 1;
}
/* a rail's way and length, a kicker's way, as the game reads them */
export function railOpts(def: Pick<MapDef, 'pieceOpts'>, x: number, y: number) {
  const o = def.pieceOpts?.[`${x},${y}`];
  const dir = (RAIL_DIRS as readonly number[]).includes(o?.dir as number) ? o!.dir! : RAIL_DIRS[0];
  const len = Number.isInteger(o?.len) && o!.len! >= 1 ? Math.min(o!.len!, PIECE.railLenMax) : PIECE.railLen;
  return { dir, len };
}
export const kickerDir = (def: Pick<MapDef, 'pieceOpts'>, x: number, y: number) => {
  const d = def.pieceOpts?.[`${x},${y}`]?.dir;
  return (KICK_DIRS as readonly number[]).includes(d as number) ? d! : KICK_DIRS[0];
};

/* fl: the layer it's on, on a multi-layer map (mapLayers.ts; missing = the ground) */
interface LoopPiece { x: number; y: number; size: number; boost: boolean; cx: number; cy: number; R: number; floorY: number; fl?: number }
interface CannonPiece { n: number; x: number; y: number; cx: number; cy: number; aim0: number; fl?: number; obj?: boolean }
/* k: its launch as a multiple of springSpeed (SPRING_KICKS; missing = 1). ux, uy: the way it launches, when that's not
   today's straight up on a gravity map (turned with pieceOpts dir, or on a top-down map); then it's the generic sum. */
interface SpringPiece { x: number; y: number; fl?: number; k?: number; ux?: number; uy?: number }
/* ux, uy and len: a fan blowing some other way than up on a gravity map (or any fan top-down): its way and how far its
   zone runs from the fan tile's middle (to a wall or its reach) */
interface FanPiece { x: number; y: number; top: number; fl?: number; ux?: number; uy?: number; len?: number }
/* A grind rail: from (ax, ay) along the unit vector (ux, uy) for len tiles of its own length, to (bx, by); (nx, ny)
   is the side it's ridden on (up); drag its drag. n: its number (1 up), as its fixture knows it. */
/* post: its support posts are drawn (looks only); obj: a free rail (shared/objects.ts), any angle and length */
export interface RailPiece { n: number; x: number; y: number; dir: number; ax: number; ay: number; bx: number; by: number; ux: number; uy: number; nx: number; ny: number; len: number; drag: number; post?: boolean; obj?: boolean }
/* A kicker: its tile and the way it launches (KICK_DIRS) */
export interface KickerPiece { x: number; y: number; dir: number }
export interface Pieces {
  loops: LoopPiece[];
  cannons: CannonPiece[];
  springs: SpringPiece[];
  fans: FanPiece[];
  /* the gravity pieces (the ground layer's, on a multi-layer map) */
  rails?: RailPiece[];
  kickers?: KickerPiece[];
  /* the map's size, for the per-cell lists */
  w?: number;
  /* gravity per cell, as a share of the map's (1, a low-gravity zone's share, −1 in a flip zone); missing with no zones */
  gz?: Float32Array;
  /* a magnet wall's pull per cell (0: none); missing with no magnets */
  mag?: Float32Array;
  /* the map's free objects (shared/objects.ts), when it has any that move balls or need bodies */
  ob?: ObjIndex;
}
const hasGravityPieces = (p: Pieces) => !!(p.rails?.length || p.kickers?.length || p.gz || p.mag || p.ob);

const cache = new WeakMap<ParsedMap, Pieces | null>();
const withObj = new WeakMap<ParsedMap, Pieces | null>();
/* The map's motion pieces (null when it has none). Loops only on gravity maps. Free objects join in (the map's
   ground view carries them): their cannons numbered after every tile cannon. */
export function piecesOf(map: ParsedMap): Pieces | null {
  if (withObj.has(map)) return withObj.get(map)!;
  const base = piecesBase(map);
  const ob = !map.layers || map.layers[0] === map ? objIndexOf(map) : null;
  /* (conveyors, gates and the features are the physics' and the room's own; these need the pieces' steps) */
  const moves = ob && (ob.spring.length || ob.wind.length || ob.zone.length || ob.kick.length || ob.cannon.length || ob.magnet.length || (ob.rail.length && map.gravity > 0));
  let res = base;
  if (ob && moves) {
    res = base ? { ...base, cannons: base.cannons.slice() } : { loops: [], cannons: [], springs: [], fans: [], w: map.w };
    res.w ??= map.w;
    res.ob = ob;
    for (const r of ob.cannon) {
      const c: CannonPiece = { n: res.cannons.length + 1, x: Math.min(map.w - 1, Math.floor(r.x)), y: Math.min(map.h - 1, Math.floor(r.y)), cx: r.x, cy: r.y, aim0: Math.round((r.o.angle / 360) * PIECE.aimSteps) % PIECE.aimSteps, obj: true };
      if (r.l) c.fl = r.l;
      res.cannons.push(c);
    }

  }
  withObj.set(map, res);
  return res;
}
function piecesBase(map: ParsedMap): Pieces | null {
  if (cache.has(map)) return cache.get(map)!;
  /* a multi-layer map: every layer's pieces, each tagged with its layer, cannons numbered across them all */
  if (map.layers && map.layers.length > 1 && map.layers[0] === map) {
    const all: Pieces = { loops: [], cannons: [], springs: [], fans: [] };
    map.layers.forEach((v, l) => {
      const p = piecesOfLayer(v);
      if (!p) return;
      const tag = <T extends { fl?: number }>(x: T): T => (l ? { ...x, fl: l } : x);
      all.loops.push(...p.loops.map(tag));
      for (const c of p.cannons) all.cannons.push({ ...tag(c), n: all.cannons.length + 1 });
      all.springs.push(...p.springs.map(tag));
      all.fans.push(...p.fans.map(tag));
    });
    /* the gravity pieces: the ground's */
    const g0 = piecesOfLayer(map.layers[0]);
    if (g0) Object.assign(all, { rails: g0.rails, kickers: g0.kickers, w: g0.w, gz: g0.gz, mag: g0.mag });
    const res = all.loops.length || all.cannons.length || all.springs.length || all.fans.length || hasGravityPieces(all) ? all : null;
    cache.set(map, res);
    return res;
  }
  return piecesOfLayer(map);
}
function piecesOfLayer(map: ParsedMap): Pieces | null {
  if (cache.has(map)) return cache.get(map)!;
  const out: Pieces = { loops: [], cannons: [], springs: [], fans: [] };
  const g = map.gravity > 0;
  for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
    const c = map.grid[y][x];
    if (!PIECE_CHARS.includes(c)) continue;
    const o = map.def.pieceOpts?.[`${x},${y}`];
    if (c === MAGNET_CHAR) {
      (out.mag ??= new Float32Array(map.w * map.h))[y * map.w + x] = pieceK(map.def, x, y, c);
      continue;
    }
    if (c === LOWG_CHAR || c === FLIP_CHAR || c === RAIL_CHAR || c === KICKER_CHAR) {
      if (g) gravityPiece(map, x, y, c, out);
      continue;
    }
    if ((c === LOOP_BOOST_CHAR || c === LOOP_PLAIN_CHAR) && g) {
      const size = o?.size && (LOOP_SIZES as readonly number[]).includes(o.size) ? o.size : LOOP_SIZES[0];
      const R = size / 2, floorY = y + 1;
      out.loops.push({ x, y, size, boost: c === LOOP_BOOST_CHAR, cx: x + 0.5, cy: floorY - R, R, floorY });
    } else if (c === CANNON_CHAR) {
      const d = o?.dir ?? 6;
      out.cannons.push({ n: out.cannons.length + 1, x, y, cx: x + 0.5, cy: y + 0.5, aim0: (d * PIECE.aimSteps / 8) % PIECE.aimSteps });
    } else if (c === SPRING_CHAR) {
      const k = pieceK(map.def, x, y, c);
      const sp: SpringPiece = k === 1 ? { x, y } : { x, y, k };
      /* turned, or on a top-down map: the generic launch along its way */
      const d = o?.dir;
      if (!g || (d !== undefined && d !== 6)) [sp.ux, sp.uy] = EIGHTH[d ?? 6];
      out.springs.push(sp);
    }
    else if (c === FAN_CHAR) {
      /* the column above it, up to its reach or the first wall */
      let top = y;
      while (top > y - PIECE.fanReach + 1 && !solidAt(map, x, top - 1)) top--;
      const f: FanPiece = { x, y, top };
      const d = o?.dir;
      if (!g || (d !== undefined && d !== 6)) {
        /* turned (or top-down): its tiles along its way, to its reach or a wall */
        const e = EIGHTH_STEP[d ?? 6];
        let n = 1;
        while (n < PIECE.fanReach && !solidAt(map, x + e[0] * n, y + e[1] * n)) n++;
        [f.ux, f.uy] = EIGHTH[d ?? 6];
        f.len = n * (e[0] && e[1] ? Math.SQRT2 : 1);
      }
      out.fans.push(f);
    }
  }
  out.w = map.w;
  const res = out.loops.length || out.cannons.length || out.springs.length || out.fans.length || hasGravityPieces(out) ? out : null;
  cache.set(map, res);
  return res;
}
/* a zone cell, a rail or a kicker, into the list */
function gravityPiece(map: ParsedMap, x: number, y: number, c: string, out: Pieces) {
  if (c === LOWG_CHAR || c === FLIP_CHAR) {
    out.gz ??= new Float32Array(map.w * map.h).fill(1);
    out.gz[y * map.w + x] = c === FLIP_CHAR ? -1 : pieceK(map.def, x, y, c);
  } else if (c === KICKER_CHAR) (out.kickers ??= []).push({ x, y, dir: kickerDir(map.def, x, y) });
  else {
    const rails = (out.rails ??= []);
    rails.push(railOf(map, x, y, rails.length + 1));
  }
}
/* The rail anchored at (x, y): it starts on its tile's left edge, runs through the tile's middle, and stops at the
   map's edge (also for its art, on any map) */
export function railOf(map: Pick<ParsedMap, 'def' | 'w' | 'h'>, x: number, y: number, n = 1): RailPiece {
  const { dir, len: want } = railOpts(map.def, x, y);
  const dy = dir === 1 ? 1 : dir === 7 ? -1 : 0;
  const len = Math.max(1, Math.min(want, map.w - x, dy > 0 ? map.h - y : dy < 0 ? y + 1 : want));
  const ax = x, ay = dy > 0 ? y : dy < 0 ? y + 1 : y + 0.5;
  const bx = ax + len, by = ay + dy * len, L = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / L, uy = (by - ay) / L;
  const r: RailPiece = { n, x, y, dir, ax, ay, bx, by, ux, uy, nx: uy, ny: -ux, len: L, drag: pieceK(map.def, x, y, RAIL_CHAR) };
  if (map.def.pieceOpts?.[`${x},${y}`]?.post === 1) r.post = true;
  return r;
}
const solidAt = (m: ParsedMap, x: number, y: number) => { const c = charAt(m, x, y); return isSolidChar(c) || isDiagChar(c); };
/* eighths of a turn from →, clockwise: unit vectors, and the cell steps */
const R2 = Math.SQRT1_2;
const EIGHTH: [number, number][] = [[1, 0], [R2, R2], [0, 1], [-R2, R2], [-1, 0], [-R2, -R2], [0, -1], [R2, -R2]];
const EIGHTH_STEP: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/* the cells a loop covers (for art, bots and the editor's checks) */
export function loopCells(l: { x: number; y: number; size: number }) {
  const h = (l.size - 1) / 2;
  return { x0: l.x - h, x1: l.x + h, y0: l.y - l.size + 1, y1: l.y };
}

/* unit vectors for every aim step */
const AIM: [number, number][] = Array.from({ length: PIECE.aimSteps }, (_, i) => {
  const a = (i / PIECE.aimSteps) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a)];
});
export const aimVec = (aim: number) => AIM[((aim % PIECE.aimSteps) + PIECE.aimSteps) % PIECE.aimSteps];
/* the shot's speed for a charge (ticks) */
export const shotSpeed = (chg: number) => PIECE.cannonMin + ((PIECE.cannonMax - PIECE.cannonMin) * Math.min(chg, PIECE.cannonCharge)) / PIECE.cannonCharge;

/* A free kicker's frame: f its forward (the way you roll into it; flipped, the other way) and n its up (u turned a
   quarter back), so the tile kicker ↗ is angle 0. Its curve as tile coordinates (u across from its foot, w down from
   the top) is the tile kicker's. */
function kickFrame(r: RObj): [number, number, number, number] {
  const fl = r.o.params?.flip === true;
  return [fl ? -r.ux : r.ux, fl ? -r.uy : r.uy, r.uy, -r.ux];
}
/* the curve's points on the map (and the ghost ends along its floor), from the tile kicker's in its frame */
export function objKickerPts(r: RObj, steps = 8) {
  const [fx, fy, nx, ny] = kickFrame(r);
  const R = PIECE.kickR, lip = (PIECE.kickLip * Math.PI) / 180;
  const at = (u: number, w: number): [number, number] => [r.x + fx * (u - 0.5) - nx * (w - 0.5), r.y + fy * (u - 0.5) - ny * (w - 0.5)];
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (lip * i) / steps;
    pts.push(at(Math.min(1, R * dsin(t)), 1 - R * (1 - dcos(t))));
  }
  pts.push(at(1, 1));
  return { pts, prev: at(-1, 1), next: at(2, 1) };
}

/* A kicker's outline: the arc from where it meets its floor (or ceiling) to the lip, then the lip's back down to it;
   and the two ghost points beyond each end along the floor, for a seamless join. */
export function kickerPts(k: KickerPiece, steps = 8) {
  const R = PIECE.kickR, lip = (PIECE.kickLip * Math.PI) / 180;
  const right = k.dir === 7 || k.dir === 1, ceil = k.dir === 1 || k.dir === 3;
  /* (u, v) in the tile, for the ↗ kicker: u across from its foot, v down from the tile's top */
  const at = (u: number, v: number): [number, number] => [k.x + (right ? u : 1 - u), k.y + (ceil ? 1 - v : v)];
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (lip * i) / steps;
    pts.push(at(Math.min(1, R * Math.sin(t)), 1 - R * (1 - Math.cos(t))));
  }
  pts.push(at(1, 1));
  return { pts, prev: at(-1, 1), next: at(2, 1) };
}
/* Free rails (shared/objects.ts): a line or a drawn path of any shape, ridden on its upper side. A ball whose underside
   is on it (within RAIL_BAND; or that crossed onto it from above this tick), not moving away from it fast, is held to
   it: put on its line and moving along it, with its speed kept through every bend (so a joint or a curve costs nothing;
   only gravity along the rail and the rail's drag change it). It needs no state: the same sums from any snapshot. It
   rides off an end, jumps off, or drops through holding down; from below it passes through. Gravity maps only (on a
   top-down map there's no "above" to ride on: they're drawn, faded, and do nothing). g: gravity here (tiles/s², > 0). */
const RAIL_BAND = 0.15;
/* Is a ball at (x, y) of radius R on layer l riding a free rail (its underside on it)? For jumping off one: physics.ts
   counts it as ground (a free rail has no body to stand on). */
export function onObjRail(ix: ObjIndex | null | undefined, x: number, y: number, R: number, l: number) {
  if (!ix?.rail.length) return false;
  const near = objsNear(ix, x, y, l);
  if (!near) return false;
  for (const i of near) {
    const r = ix.list[i];
    if (r.kind !== 'rail') continue;
    const pts = railPoints(r);
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      if (L2 < 1e-12) continue;
      const t = ((x - ax) * dx + (y - ay) * dy) / L2;
      if (t < 0 || t > 1) continue;
      const L = Math.sqrt(L2);
      let nx = dy / L, ny = -dx / L;
      if (ny > 0) { nx = -nx; ny = -ny; }
      const h = (x - ax - dx * t) * nx + (y - ay - dy * t) * ny - R;
      if (Math.abs(h) <= RAIL_BAND) return true;
    }
  }
  return false;
}

/* a ball's piece state, cannon aim steps, a bot in a cannon, the gravity share at a point and magnet walls (pure: moved from pieces.ts, delete-patch-a2) */
/* What a ball carries for these pieces (on its BallPower, so a pop resets it; sent in snapshots, protocol.ts BK_PIECE).
   layer: layers.ts. can: the cannon it's in (CannonPiece.n), 0 none; aim: its barrel's way in aim steps; chg: ticks of
   charge; cin: ticks inside; rest and from: ticks before the cannon it last left (from) takes a ball again. cturn: ticks
   the barrel has been turning (the spin's ramp; negative: anticlockwise), ck0: move keys held since it rolled in, which don't turn it until let
   go (CANNON_SPIN_LIVE). */
export interface PieceState {
  layer: number; can: number; aim: number; chg: number; cin: number; rest: number; from: number; cturn: number; ck0: number;
  /* this tick only, from its keys (applyInput sets them before the step): down is held, so it drops through a grind
     rail; it jumped, so a rail lets it go */
  drop?: boolean;
  jumped?: boolean;
}
export const newPieceState = (): PieceState => ({ layer: 0, can: 0, aim: 0, chg: 0, cin: 0, rest: 0, from: 0, cturn: 0, ck0: 0 });

/* ---------- in the world: the builders (pred-e2) ----------
 Moved here unchanged from pieces.ts, which re-exports them: the loops' arcs and layer zones, the rails' edges, the
 kickers' chains and the free kickers' curves, so a world built with no sim module behind it (client/game/pageWorld.ts)
 gets the same. A world and a body as the leaves build them (simData/bodyLike.ts). */
type Body = BodyLike;
type World = BuildWorldLike;

export interface PieceWorld { p: Pieces; zones: LayerZone[]; g: number; pre: Map<Body, [number, number]> }

/* Builds the loops' arcs and the layer zones. */
export function buildPieces(world: World, map: ParsedMap, wallFriction: number): PieceWorld | null {
  const p = piecesOf(map);
  if (!p) return null;
  const zones: LayerZone[] = [];
  for (const l of p.loops) {
    const body = world.createBody({ type: 'static' });
    body.setUserData({ kind: 'wall', sub: 'loop' });
    const { cx, cy, R } = l;
    const n = Math.max(10, Math.ceil((R * Math.PI) / 2 / 0.16));
    const at = (deg: number) => Vec2(cx + R * Math.cos((deg * Math.PI) / 180), cy + R * Math.sin((deg * Math.PI) / 180));
    const arc = (a0: number, a1: number, tracks: number, prev: ReturnType<typeof Vec2>, next: ReturnType<typeof Vec2>) => {
      const k = Math.round((n * Math.abs(a1 - a0)) / 90);
      const pts = Array.from({ length: k + 1 }, (_, i) => at(a0 + ((a1 - a0) * i) / k));
      const ch = new Chain(pts, false);
      ch.setPrevVertex(prev);
      ch.setNextVertex(next);
      const fx = body.createFixture({ shape: ch, friction: 0, restitution: 0, filterCategoryBits: CAT_WALL });
      fx.setUserData({ lm: { floors: 1 << (l.fl ?? 0), tracks } });
      return fx;
    };
    const step = 90 / n;
    /* the top half (180° round to 360°, through the top at 270°), then the two lower quarters, each running out onto
       the floor (its ghost end, so the join is smooth) */
    arc(180, 360, ALL_TRACKS, at(180 - step), at(360 + step));
    arc(0, 90, 1 << TRACK_A, at(-step), Vec2(cx - 1, l.floorY));
    arc(180, 90, 1 << TRACK_B, at(180 + step), Vec2(cx + 1, l.floorY));
    const r2 = R * R;
    zones.push({
      x0: cx - R - 0.6, x1: cx + R + 0.6, y0: cy - R - 0.6, y1: l.floorY + 0.1,
      rule(x, y, layer) {
        /* (balls on another layer go by under or over it) */
        if (floorOf(layer) !== (l.fl ?? 0)) return layer;
        const dx = x - cx, dy = y - cy;
        const t = dx * dx + dy * dy >= r2 ? (dx < 0 ? TRACK_A : TRACK_B) : dy < 0 ? (dx < 0 ? TRACK_B : TRACK_A) : trackOf(layer) || (dx < 0 ? TRACK_A : TRACK_B);
        return layerOf(floorOf(layer), t);
      },
    });
  }
  buildGravityPieces(world, p);
  if (p.ob?.kick.length && map.gravity > 0) buildObjKickers(world, p.ob, !!map.layers && map.layers.length > 1);
  return { p, zones, g: map.gravity, pre: new Map() };
}

/* the free kickers' curves (gravity maps), each solid on its own layer */
function buildObjKickers(world: World, ix: ObjIndex, layered: boolean) {
  const body = world.createBody({ type: 'static' });
  body.setUserData({ kind: 'wall', sub: 'kicker' });
  for (const r of ix.kick) {
    const { pts, prev, next } = objKickerPts(r);
    const ch = new Chain(pts.map(([x, y]) => Vec2(x, y)), false);
    ch.setPrevVertex(Vec2(prev[0], prev[1]));
    ch.setNextVertex(Vec2(next[0], next[1]));
    const fx = body.createFixture({ shape: ch, friction: 0, restitution: 0, filterCategoryBits: CAT_WALL });
    fx.setUserData({ lm: { floors: 1 << (layered ? r.l : 0), tracks: ALL_TRACKS } });
  }
}

/* the rails' edges and the kickers' chains */
function buildGravityPieces(world: World, p: Pieces) {
  if (p.rails?.length) {
    const body = world.createBody({ type: 'static' });
    body.setUserData({ kind: 'wall', sub: 'rail' });
    for (const r of p.rails) {
      const fx = body.createFixture({ shape: new Edge(Vec2(r.ax, r.ay), Vec2(r.bx, r.by)), friction: 0, restitution: 0, filterCategoryBits: CAT_WALL });
      fx.setUserData({ rail: r.n });
    }
  }
  if (p.kickers?.length) {
    const body = world.createBody({ type: 'static' });
    body.setUserData({ kind: 'wall', sub: 'kicker' });
    for (const k of p.kickers) {
      const { pts, prev, next } = kickerPts(k);
      const ch = new Chain(pts.map(([x, y]) => Vec2(x, y)), false);
      ch.setPrevVertex(Vec2(prev[0], prev[1]));
      ch.setNextVertex(Vec2(next[0], next[1]));
      const fx = body.createFixture({ shape: ch, friction: 0, restitution: 0, filterCategoryBits: CAT_WALL });
      /* solid on the ground only (the pre-solve also takes its bounce away) */
      fx.setUserData({ lm: { floors: 1, tracks: ALL_TRACKS } });
    }
  }
}
