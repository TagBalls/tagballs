/* Map editing operations as pure functions over MapDef: selections, clips (copy, cut, move, paste, stamps),
 rotating and flipping with tile remapping, resizing on any side, and keeping links and portals tidy. */
import type { Carry } from './carry';
import { shiftTerrain } from '../../shared/terrain';
import { CHAR_MAT, CONVEYOR_DIR, DIR_TURNS, LAYER_FIELDS, LINK_TARGETS, MAP_SIDE_MAX, MAP_SIDE_MIN, isSolidChar, MAT_CHAR, mapCell, takesMat, type MapCell, type MapDef, type WallMat } from '../../shared/map';
import { CANNON_CHAR, FAN_CHAR, KICKER_CHAR, KICK_DIRS, PIECE_CHARS, RAIL_CHAR, SPRING_CHAR, setPieceOpt } from '../../shared/simData/pieces';
import { liftWalls, placeWalls, removeShapesAt, shiftWalls, tidyWalls, turnWalls, turnWallsEach, type ClipWalls } from './shapeOps';
import { CRUSHER_CHAR, LASER_CHAR, TRAP_TILE_CHARS } from '../../shared/traps';
import { shiftArt } from '../../shared/mapArt';
import { freshIds, liftMore, placeMore, turnMore, type ClipMore } from './clipMore';
import { CLIP_LOW } from '../../shared/stamps';

export type P = [number, number];
/* A selection box. `cells` (relative to x, y) picks some cells inside it, as the Pointer's shift-click makes;
   missing = every cell in the box. */
export interface Rect { x: number; y: number; w: number; h: number; cells?: P[] }
export type Sym = 'none' | 'mirror' | 'rotate';
export type Turn = 'cw' | 'ccw' | 'fx' | 'fy';

/* A clip cell that leaves the map's tile alone (stamps use it around their edges). The map's low wall is '_' too, so in
   a clip a low wall is CLIP_LOW (shared/stamps.ts): toClip on the way in, fromClip on the way out. */
export const KEEP = '_';
export { CLIP_LOW };
const toClip = (c: string) => (c === KEEP ? CLIP_LOW : c);
const fromClip = (c: string) => (c === CLIP_LOW ? KEEP : c);

/* Tiles that change when the map is turned or flipped: ramps point somewhere, corner pieces fill one corner. */
const TEAM_SWAP: Record<string, string> = { R: 'B', B: 'R', r: 'b', b: 'r', m: 'n', n: 'm', h: 'j', j: 'h', '(': ')', ')': '(', '[': ']', ']': '[' };
/* conveyors, one-way walls, stairs, ramps and corners turn through one shared table (shared/map.ts DIR_FAMILIES) */
const TURN_TILE: Record<Turn, Readonly<Record<string, string>>> = { cw: DIR_TURNS.cw, ccw: DIR_TURNS.ccw, fx: DIR_TURNS.fx, fy: DIR_TURNS.fy };
export const turnTile = (c: string, t: Turn) => TURN_TILE[t][c] ?? c;

export const mapSize = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });
/* (multi-layer maps: a link or portal cell may carry a layer, MapCell; the same cell means the same layer too) */
const lay = (p: P) => (p as MapCell)[2] ?? 0;
export const same = (a: P, b: P) => a[0] === b[0] && a[1] === b[1] && lay(a) === lay(b);
const inRect = (p: P, r: Rect) => p[0] >= r.x && p[1] >= r.y && p[0] < r.x + r.w && p[1] < r.y + r.h;
export const rectOf = (a: P, b: P): Rect => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]) + 1, h: Math.abs(a[1] - b[1]) + 1 });
const key = (p: P) => `${p[0]},${p[1]}`;
const unkey = (k: string) => k.split(',').map(Number) as P;
/* a cell with its layer, as map.ts oneWayKey writes it ("x,y" or "x,y:l") */
const ckey = (p: P) => `${p[0]},${p[1]}${lay(p) ? `:${lay(p)}` : ''}`;
/* the rows of layer l of a map (0: its own tiles) */
const rowsOf = (def: MapDef, l: number) => (l ? def.layers?.[l - 1]?.tiles ?? [] : def.tiles);

/* The cell (and tile) a symmetric edit also changes. */
export function symmetry(sym: Sym, w: number, h: number) {
  const pt = (p: P): P | null => (sym === 'mirror' ? mapCell(w - 1 - p[0], p[1], lay(p)) : sym === 'rotate' ? mapCell(w - 1 - p[0], h - 1 - p[1], lay(p)) : null);
  const ch = (c: string) => {
    const t = TEAM_SWAP[c] ?? c;
    return sym === 'mirror' ? DIR_TURNS.fx[t] ?? t : sym === 'rotate' ? DIR_TURNS.r180[t] ?? t : t;
  };
  return { pt, ch, on: sym !== 'none' };
}

/* ---------- Clips ---------- */

/* An endpoint of a link or portal: inside the clip (relative to its corner) or fixed on the map. A move keeps links
   to things outside the selection; a copy keeps only links wholly inside it. */
export interface End { rel: boolean; p: P }
export interface Clip {
  w: number;
  h: number;
  tiles: string[];
  links: { button: End; targets: End[] }[];
  portals: [End, End][];
  oneWay: [End, End][];
  zones: { team: 1 | 2; p: P; r: number }[];
  rest: { p: P; v: number }[];
  /* per-piece settings (a conveyor's speed, a bumper's kick, a hole's strength and reach) that go with their tiles */
  props?: { p: P; f: PieceField; v: unknown }[];
  /* curved pieces and wall styles inside it (shapeOps.ts) */
  walls?: ClipWalls;
  /* everything else in the area (clipMore.ts): objects, tracks, contraptions, marks, terrain, art, drawn walls, other
     cell settings; only a copy made with `more` (several maps at once, editor/tabsLive.ts) has it */
  more?: ClipMore;
}

/* the per-cell settings a clip carries, and the tiles each belongs on */
/* signs go with their tile too, and stay only on tiles a ball can roll over */
/* (traps: the hazards pack's tiles, shared/traps.ts) */
/* (portalRoute: how a portal with several exits picks one, on the portal: shared/map.ts) */
export type PieceField = 'conveyorSpeed' | 'tileTeam' | 'bumperKick' | 'holes' | 'signs' | 'pieceOpts' | 'traps' | 'portalRoute';
export const PIECE_FIELDS: readonly PieceField[] = ['conveyorSpeed', 'tileTeam', 'bumperKick', 'holes', 'signs', 'pieceOpts', 'traps', 'portalRoute'];
/* tiles that take a team (MapDef.tileTeam): conveyors (a team conveyor), the team tiles (green's or gold's) and
   portals (a team portal, shared/teamPortalsLive.ts) */
export const TEAM_TILE_CHARS = 'rbmn()[]';
const pieceFieldFits = (f: PieceField, c: string | undefined) => !!c && (f === 'conveyorSpeed' ? !!CONVEYOR_DIR[c] : f === 'tileTeam' ? !!CONVEYOR_DIR[c] || TEAM_TILE_CHARS.includes(c) || c === 'p' : f === 'bumperKick' ? c === 'O' : f === 'signs' ? c !== ' ' && !isSolidChar(c) : f === 'pieceOpts' ? PIECE_CHARS.includes(c) : f === 'traps' ? TRAP_TILE_CHARS.includes(c) : f === 'portalRoute' ? c === 'p' : c === 'G' || c === 'w');

const rel = (p: P): End => ({ rel: true, p });
const abs = (p: P): End => ({ rel: false, p });

/* A small map fragment as a clip, everything relative to its top-left corner. */
export function clipFrom(frag: { tiles: string[]; links?: { button: P; targets: P[] }[]; portals?: [P, P][]; oneWay?: [P, P][] }): Clip {
  const w = Math.max(...frag.tiles.map((r) => r.length));
  return {
    w,
    h: frag.tiles.length,
    tiles: frag.tiles.map((r) => r.padEnd(w, KEEP)),
    links: (frag.links ?? []).map((l) => ({ button: rel(l.button), targets: l.targets.map(rel) })),
    portals: (frag.portals ?? []).map(([a, b]) => [rel(a), rel(b)]),
    oneWay: (frag.oneWay ?? []).map(([a, b]) => [rel(a), rel(b)]),
    zones: [],
    rest: [],
  };
}

/* Takes what is inside `r` as a clip. `rest` is the map with that area filled with `fill` and everything tied to it
   removed. With `keepOutside`, links and portals that cross the edge come along with their outside end fixed (a
   move); without it the clip keeps only what lies wholly inside (copy and paste, across maps too). */
/* `more` (a copy or cut, never a move): the clip takes everything else in the area too (clipMore.ts); `floor`: the
   layer the view shows, for map art. */
export function lift(def: MapDef, r: Rect, keepOutside: boolean, fill = '.', more?: { floor: number; carry?: Carry | null }): { clip: Clip; rest: MapDef } {
  /* a box with only some cells picked: the others stay put and the clip leaves them alone */
  const mask = r.cells ? new Set(r.cells.map((c) => key([r.x + c[0], r.y + c[1]]))) : null;
  const inside = (p: P) => !lay(p) && inRect(p, r) && (!mask || mask.has(key(p)));
  const loc = (p: P): End => (inside(p) ? rel([p[0] - r.x, p[1] - r.y]) : abs(p));
  const tiles: string[] = [];
  const rows = def.tiles.map((row) => row.split(''));
  for (let y = r.y; y < r.y + r.h; y++) {
    let line = '';
    for (let x = r.x; x < r.x + r.w; x++) {
      if (mask && !mask.has(key([x, y]))) {
        line += KEEP;
        continue;
      }
      line += toClip(rows[y]?.[x] ?? '#');
      if (rows[y] && x < rows[y].length) rows[y][x] = fill;
    }
    tiles.push(line);
  }
  const clip: Clip = { w: r.w, h: r.h, tiles, links: [], portals: [], oneWay: [], zones: [], rest: [] };
  const links: NonNullable<MapDef['links']> = [];
  for (const l of def.links ?? []) {
    if (inside(l.button)) {
      const targets = keepOutside ? l.targets : l.targets.filter(inside);
      if (targets.length) clip.links.push({ button: loc(l.button), targets: targets.map(loc) });
    } else {
      const inner = l.targets.filter(inside);
      if (inner.length && keepOutside) clip.links.push({ button: abs(l.button), targets: inner.map(loc) });
      const outer = l.targets.filter((t) => !inside(t));
      if (outer.length) links.push({ button: l.button, targets: outer });
    }
  }
  const pairs = (list: [P, P][] | undefined, into: [End, End][]) => {
    const kept: [P, P][] = [];
    for (const [a, b] of list ?? []) {
      const ia = inside(a), ib = inside(b);
      if (!ia && !ib) kept.push([a, b]);
      else if ((ia && ib) || keepOutside) into.push([loc(a), loc(b)]);
    }
    return kept;
  };
  const portals = pairs(def.portals, clip.portals);
  const oneWay = pairs(def.oneWay, clip.oneWay);
  const spawnZones = def.spawnZones?.filter((z) => {
    if (!inside([z.x, z.y])) return true;
    clip.zones.push({ team: z.team, p: [z.x - r.x, z.y - r.y], r: z.r });
    return false;
  });
  let portalRest: Record<string, number> | undefined;
  if (def.portalRest) {
    portalRest = {};
    for (const [k, v] of Object.entries(def.portalRest)) {
      const p = unkey(k);
      if (inside(p)) clip.rest.push({ p: [p[0] - r.x, p[1] - r.y], v });
      else portalRest[k] = v;
    }
  }
  /* per-piece settings go with their tiles */
  const out: Partial<Record<PieceField, Record<string, unknown> | undefined>> = {};
  for (const f of PIECE_FIELDS) {
    const rec = def[f] as Record<string, unknown> | undefined;
    if (!rec) continue;
    const keep: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      const p = unkey(k);
      if (inside(p)) (clip.props ??= []).push({ p: [p[0] - r.x, p[1] - r.y], f, v });
      else keep[k] = v;
    }
    out[f] = Object.keys(keep).length ? keep : undefined;
  }
  const walls = liftWalls(def, r, inside);
  if (walls.clip.shapes || walls.clip.styles) clip.walls = walls.clip;
  const extra = more && !keepOutside ? liftMore(def, r, inside, more.floor, more.carry) : null;
  if (extra?.more) clip.more = extra.more;
  return { clip, rest: { ...def, tiles: rows.map((row) => row.join('')), links, portals, oneWay, spawnZones, portalRest, ...(out as Partial<MapDef>), ...walls.rest, ...(extra?.rest ?? {}) } };
}

/* ---------- Selections of single cells (the Pointer) ---------- */

/* every cell a selection covers, on the map */
export function selCells(r: Rect): P[] {
  if (r.cells) return r.cells.map((c) => [r.x + c[0], r.y + c[1]] as P);
  return rectCells(r);
}
export const inSel = (p: P, r: Rect) => inRect(p, r) && (!r.cells || r.cells.some((c) => c[0] === p[0] - r.x && c[1] === p[1] - r.y));
/* the smallest selection holding these cells; a plain box when they fill it */
export function selOf(cells: P[]): Rect | null {
  const seen = new Map<string, P>();
  for (const c of cells) seen.set(key(c), c);
  const list = [...seen.values()];
  if (!list.length) return null;
  const xs = list.map((c) => c[0]), ys = list.map((c) => c[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  const w = Math.max(...xs) - x + 1, h = Math.max(...ys) - y + 1;
  if (list.length === w * h) return { x, y, w, h };
  return { x, y, w, h, cells: list.map((c) => [c[0] - x, c[1] - y] as P) };
}
/* the cells a clip puts down (not the ones it leaves alone), relative to its corner */
export function clipCells(c: Clip): P[] {
  const out: P[] = [];
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if ((c.tiles[y][x] ?? KEEP) !== KEEP) out.push([x, y]);
  return out;
}

/* ---------- Links and portals ---------- */

/* Links a button to a gate or bomb, or unlinks them when they already are. */
export function toggleLink(def: MapDef, button: P, target: P): MapDef {
  const links = [...(def.links ?? [])];
  let l = links.find((k) => same(k.button, button));
  if (!l) {
    l = { button, targets: [] };
    links.push(l);
  }
  const has = l.targets.some((t) => same(t, target));
  const nl = { ...l, targets: has ? l.targets.filter((t) => !same(t, target)) : [...l.targets, target] };
  return { ...def, links: links.map((k) => (k === l ? nl : k)).filter((k) => k.targets.length) };
}
/* Pairs two portals both ways. Each leaves any pair it was in, and pairing replaces a one-way trip out of either. */
export function pairPortals(def: MapDef, a: P, b: P): MapDef {
  const portals = (def.portals ?? []).filter(([x, y]) => !same(x, a) && !same(y, a) && !same(x, b) && !same(y, b));
  portals.push([a, b]);
  const oneWay = (def.oneWay ?? []).filter(([x]) => !same(x, a) && !same(x, b));
  return { ...def, portals, oneWay };
}
/* Where a portal sends you: its pair, a one-way trip, or nowhere (null). Leaves its old partner without an exit, and
   drops any other exits it had. */
export function setPortalExit(def: MapDef, a: P, to: P | null, oneWay: boolean): MapDef {
  const portals = (def.portals ?? []).filter(([x, y]) => !same(x, a) && !same(y, a));
  const ow = (def.oneWay ?? []).filter(([x]) => !same(x, a));
  const weights = def.oneWayWeight ? Object.fromEntries(Object.entries(def.oneWayWeight).filter(([k]) => !k.startsWith(`${ckey(a)}>`))) : undefined;
  const next = { ...def, portals, oneWay: ow, oneWayWeight: weights && Object.keys(weights).length ? weights : undefined };
  if (!to || same(to, a)) return next;
  if (!oneWay) return pairPortals(next, a, to);
  return { ...next, oneWay: [...ow, [a, to] as [P, P]] };
}

/* A portal's one-way exits, with their weights (missing = 1). */
export function exitsOf(def: MapDef, a: P): { to: P; w: number }[] {
  return (def.oneWay ?? []).filter(([x]) => same(x, a)).map(([, b]) => ({ to: b, w: def.oneWayWeight?.[`${ckey(a)}>${ckey(b)}`] ?? 1 }));
}
/* the portals whose one-way trips land on a tile */
export const portalsInto = (def: MapDef, b: P): P[] => (def.oneWay ?? []).filter(([, y]) => same(y, b)).map(([x]) => x);
/* One more exit for a portal (a one-way trip; a pair it had is undone). */
export function addPortalExit(def: MapDef, a: P, to: P): MapDef {
  if (same(a, to) || exitsOf(def, a).some((e) => same(e.to, to))) return def;
  const portals = (def.portals ?? []).filter(([x, y]) => !same(x, a) && !same(y, a));
  return { ...def, portals, oneWay: [...(def.oneWay ?? []), [a, to] as [P, P]] };
}
/* One exit of a portal unlinked (and its weight). */
export function removePortalExit(def: MapDef, a: P, to: P): MapDef {
  const oneWay = (def.oneWay ?? []).filter(([x, y]) => !(same(x, a) && same(y, to)));
  const w = { ...(def.oneWayWeight ?? {}) };
  delete w[`${ckey(a)}>${ckey(to)}`];
  return { ...def, oneWay, oneWayWeight: Object.keys(w).length ? w : undefined };
}
/* An exit's weight (1 is the default and isn't stored). */
export function setExitWeight(def: MapDef, a: P, to: P, n: number): MapDef {
  const w = { ...(def.oneWayWeight ?? {}) };
  const k = `${ckey(a)}>${ckey(to)}`;
  if (!(n > 0) || n === 1) delete w[k];
  else w[k] = Math.min(1000, n);
  return { ...def, oneWayWeight: Object.keys(w).length ? w : undefined };
}
/* A portal exit just painted at `at`: it becomes the exit of the portal placed last (when that has no exit yet),
   else of the nearest portal with no exit. Unchanged when there's none. */
export function autoLinkExit(def: MapDef, at: P, lastPortal: P | null): MapDef {
  const isPortal = (q: P) => def.tiles[q[1]]?.[q[0]] === 'p';
  const free = (q: P) => !exitsOf(def, q).length && !(def.portals ?? []).some(([x, y]) => same(x, q) || same(y, q));
  let from: P | null = lastPortal && isPortal(lastPortal) && free(lastPortal) ? lastPortal : null;
  if (!from) {
    let best = Infinity;
    for (let y = 0; y < def.tiles.length; y++) for (let x = 0; x < def.tiles[y].length; x++) {
      if (def.tiles[y][x] !== 'p' || !free([x, y])) continue;
      const d = (x - at[0]) ** 2 + (y - at[1]) ** 2;
      if (d < best) { best = d; from = [x, y]; }
    }
  }
  return from ? addPortalExit(def, from, at) : def;
}

/* A clip that only has what lies wholly inside it (for the clipboard). */
export function ownClip(c: Clip): Clip {
  const allRel = (...e: End[]) => e.every((x) => x.rel);
  return {
    ...c,
    links: c.links.filter((l) => l.button.rel).map((l) => ({ ...l, targets: l.targets.filter((t) => t.rel) })).filter((l) => l.targets.length),
    portals: c.portals.filter(([a, b]) => allRel(a, b)),
    oneWay: c.oneWay.filter(([a, b]) => allRel(a, b)),
  };
}

/* Turns a clip 90° either way or flips it, remapping ramps and corner pieces so they still fit. */
/* A cannon's first aim and a kicker's launch (MapDef.pieceOpts dir, eighths of a turn from →, clockwise) turn with
   the piece. A piece left at its default gets the turned default written down. Rails keep their way: they follow
   gravity, not the map. */
export const turnDir = (d: number, t: Turn | 'r180') => (t === 'cw' ? d + 2 : t === 'ccw' ? d + 6 : t === 'fx' ? 12 - d : t === 'r180' ? d + 4 : 8 - d) % 8;
const AIM_DEFAULT: Record<string, number> = { [CANNON_CHAR]: 6, [KICKER_CHAR]: KICK_DIRS[0], [SPRING_CHAR]: 6, [FAN_CHAR]: 6 };
/* lasers and crushers (MapDef.traps dir) turn the same way */
export const TRAP_AIM: Record<string, number> = { [LASER_CHAR]: 0, [CRUSHER_CHAR]: 2 };
function turnAims(c: Clip, t: Turn, map: (p: P) => P): Clip['props'] {
  const out = (c.props ?? []).map((q) => ({ ...q, p: map(q.p) }));
  const emptied = new Set<(typeof out)[number]>();
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const ch = c.tiles[y]?.[x];
    if (!ch || (AIM_DEFAULT[ch] === undefined && TRAP_AIM[ch] === undefined)) continue;
    const f: PieceField = TRAP_AIM[ch] !== undefined ? 'traps' : 'pieceOpts';
    const at = map([x, y]);
    const q = out.find((o) => o.f === f && same(o.p, at));
    const o = (q?.v ?? {}) as { dir?: number };
    const def = f === 'traps' ? TRAP_AIM[ch] : AIM_DEFAULT[ch];
    /* (a piece facing its default way keeps no dir, as clicking it round does, so four turns give back the same map) */
    const { dir: _d, ...v0 } = o, d = turnDir(o.dir ?? def, t);
    const v: Record<string, unknown> = d === def ? v0 : { ...v0, dir: d };
    if (q) {
      q.v = v;
      if (!Object.keys(v).length) emptied.add(q);
    } else if (Object.keys(v).length) out.push({ p: at, f, v });
  }
  const kept = emptied.size ? out.filter((q) => !emptied.has(q)) : out;
  return kept.length ? kept : undefined;
}
export function turnClip(c: Clip, t: Turn): Clip {
  const W = c.w, H = c.h;
  const nw = t === 'cw' || t === 'ccw' ? H : W;
  const nh = t === 'cw' || t === 'ccw' ? W : H;
  const map = (p: P): P => {
    const [x, y] = p;
    if (t === 'cw') return [H - 1 - y, x];
    if (t === 'ccw') return [y, W - 1 - x];
    if (t === 'fx') return [W - 1 - x, y];
    return [x, H - 1 - y];
  };
  const grid: string[][] = Array.from({ length: nh }, () => new Array(nw).fill(KEEP));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [nx, ny] = map([x, y]);
    grid[ny][nx] = turnTile(c.tiles[y][x] ?? KEEP, t);
  }
  const end = (e: End): End => (e.rel ? { rel: true, p: map(e.p) } : e);
  return {
    w: nw,
    h: nh,
    tiles: grid.map((r) => r.join('')),
    links: c.links.map((l) => ({ button: end(l.button), targets: l.targets.map(end) })),
    portals: c.portals.map(([a, b]) => [end(a), end(b)]),
    oneWay: c.oneWay.map(([a, b]) => [end(a), end(b)]),
    zones: c.zones.map((z) => ({ ...z, p: map(z.p) })),
    rest: c.rest.map((r) => ({ ...r, p: map(r.p) })),
    props: turnAims(c, t, map),
    walls: c.walls && turnWalls(c.walls, t, W, H, map),
    ...(c.more ? { more: turnMore(c.more, t, W, H) } : {}),
  };
}

/* Turn each in place: every cell of the clip turns or flips on its own cell (its tile's shape, a piece's aim, a wall
   style's sides; a curved piece on its own top-left), nothing moves, so links, pairs and spawn areas stay as they are.
   Off-grid things (objects, tracks, art) are not tiles and stay as they are. */
export function turnEachClip(c: Clip, t: Turn): Clip {
  const same = (p: P): P => p;
  return {
    ...c,
    tiles: c.tiles.map((r) => [...r].map((ch) => turnTile(ch, t)).join('')),
    props: turnAims(c, t, same),
    walls: c.walls && turnWallsEach(c.walls, t),
  };
}

/* Copy and fill: the clip repeated across a w × h area from its top-left, as one clip (pasting it fills the area). Copies
   at the right and bottom edges are cut off at the area's edge; `cells` (an area with only some cells picked, relative
   to its corner) keeps the fill to those. A link, portal pair or zone goes with a copy only when all of it lands in the
   area. Curved walls and the other extras (walls, more) don't repeat: `dropped` says so. */
export function fillClip(c: Clip, w: number, h: number, cells?: P[]): { clip: Clip; dropped: boolean } {
  const pick = cells ? new Set(cells.map(key)) : null;
  const inArea = (p: P) => p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h && (!pick || pick.has(key(p)));
  const tiles: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) row += inArea([x, y]) ? c.tiles[y % c.h]?.[x % c.w] ?? KEEP : KEEP;
    tiles.push(row);
  }
  const out: Clip = { w, h, tiles, links: [], portals: [], oneWay: [], zones: [], rest: [] };
  const props: NonNullable<Clip['props']> = [];
  for (let oy = 0; oy < h; oy += c.h) for (let ox = 0; ox < w; ox += c.w) {
    const at = (p: P): P => [ox + p[0], oy + p[1]];
    const end = (e: End): End | null => (!e.rel ? e : inArea(at(e.p)) ? { rel: true, p: at(e.p) } : null);
    for (const l of c.links) {
      const b = end(l.button), t = l.targets.map(end);
      if (b && t.every(Boolean)) out.links.push({ button: b, targets: t as End[] });
    }
    for (const [list, to] of [[c.portals, out.portals], [c.oneWay, out.oneWay]] as const) {
      for (const [a0, b0] of list) {
        const a = end(a0), b = end(b0);
        if (a && b) to.push([a, b]);
      }
    }
    for (const z of c.zones) if (inArea(at(z.p))) out.zones.push({ ...z, p: at(z.p) });
    for (const r of c.rest) if (inArea(at(r.p))) out.rest.push({ ...r, p: at(r.p) });
    for (const q of c.props ?? []) if (inArea(at(q.p))) props.push({ ...q, p: at(q.p) });
  }
  if (props.length) out.props = props;
  const once = c.w >= w && c.h >= h;
  if (once && c.walls) out.walls = c.walls;
  if (once && c.more) out.more = c.more;
  return { clip: out, dropped: !once && !!(c.walls || c.more) };
}

/* Puts a clip on the map with its top-left at (ox, oy). Whatever the clip covers loses its old links and portals.
   With symmetry on, the mirrored copy goes in too (team tiles swapped), as painting does. */
export function place(base: MapDef, c0: Clip, ox: number, oy: number, sym: Sym = 'none', floor = 0): MapDef {
  return placeFull(base, c0, ox, oy, sym, floor).def;
}
/* place, and what was left out of a clip's extras (past the map's limits) */
export function placeFull(base: MapDef, c0: Clip, ox: number, oy: number, sym: Sym = 'none', floor = 0): { def: MapDef; skipped: string[] } {
  /* a clip with extras: fresh ids for what it brings, and the tile riders' tracks renamed to match */
  let c = c0, more: ClipMore | undefined;
  if (c0.more) {
    const f = freshIds(c0.more, base);
    more = f.more;
    const props = c0.props?.map((q) => {
      const v = q.v as { track?: string } | null;
      if (q.f !== 'traps' || !v || typeof v.track !== 'string') return q;
      const to = f.tracks.get(v.track);
      const nv: Record<string, unknown> = { ...v };
      if (to) nv.track = to;
      else { delete nv.track; delete nv.at; }
      return { ...q, v: nv };
    });
    c = { ...c0, props };
  }
  const { w, h } = mapSize(base);
  const s = symmetry(sym, w, h);
  const rows = base.tiles.map((r) => r.padEnd(w, '#').split(''));
  const ok = (p: P) => p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h;
  const covered = new Set<string>();
  const put = (p: P, ch: string) => {
    if (!ok(p)) return;
    rows[p[1]][p[0]] = ch;
    covered.add(key(p));
  };
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const c1 = c.tiles[y][x];
    if (c1 === undefined || c1 === KEEP) continue;
    const ch = fromClip(c1);
    const p: P = [ox + x, oy + y];
    put(p, ch);
    const m = s.pt(p);
    if (m && !same(m, p)) put(m, s.ch(ch));
  }
  const free = (p: P) => !!lay(p) || !covered.has(key(p));
  /* what was here before loses its ties to covered cells */
  let links = (base.links ?? []).filter((l) => free(l.button)).map((l) => ({ button: l.button, targets: l.targets.filter(free) }));
  let portals = (base.portals ?? []).filter(([a, b]) => free(a) && free(b));
  let oneWay = (base.oneWay ?? []).filter(([a, b]) => free(a) && free(b));
  let spawnZones = base.spawnZones?.filter((z) => free([z.x, z.y]));
  const portalRest: Record<string, number> = {};
  for (const [k, v] of Object.entries(base.portalRest ?? {})) if (free(unkey(k))) portalRest[k] = v;

  const at = (e: End): P => (e.rel ? [ox + e.p[0], oy + e.p[1]] : e.p);
  const addLinks: { button: P; targets: P[] }[] = [];
  for (const l of c.links) {
    const b = at(l.button);
    const t = l.targets.map(at).filter(ok);
    if (ok(b) && t.length) addLinks.push({ button: b, targets: t });
  }
  const addPairs = (list: [End, End][]) => list.map(([a, b]) => [at(a), at(b)] as [P, P]).filter(([a, b]) => ok(a) && ok(b));
  const addPortals = addPairs(c.portals);
  const addOneWay = addPairs(c.oneWay);
  const addZones = c.zones.map((z) => ({ team: z.team, x: ox + z.p[0], y: oy + z.p[1], r: z.r })).filter((z) => ok([z.x, z.y]));
  const addRest = c.rest.map((r) => ({ p: [ox + r.p[0], oy + r.p[1]] as P, v: r.v })).filter((r) => ok(r.p));
  if (s.on) {
    const mp = (p: P) => s.pt(p)!;
    const moved = (p: P) => !same(mp(p), p);
    for (const l of [...addLinks]) if (moved(l.button)) addLinks.push({ button: mp(l.button), targets: l.targets.map(mp) });
    for (const [a, b] of [...addPortals]) if (moved(a) || moved(b)) addPortals.push([mp(a), mp(b)]);
    for (const [a, b] of [...addOneWay]) if (moved(a)) addOneWay.push([mp(a), mp(b)]);
    for (const z of [...addZones]) {
      const [x, y] = mp([z.x, z.y]);
      if (x !== z.x || y !== z.y) addZones.push({ team: z.team === 1 ? 2 : 1, x, y, r: z.r });
    }
    for (const r of [...addRest]) if (moved(r.p)) addRest.push({ p: mp(r.p), v: r.v });
  }
  links = [...links, ...addLinks];
  portals = [...portals, ...addPortals];
  oneWay = [...oneWay, ...addOneWay];
  if (addZones.length) spawnZones = [...(spawnZones ?? []), ...addZones];
  for (const r of addRest) portalRest[key(r.p)] = r.v;
  /* per-piece settings: the covered cells lose theirs and take the clip's (the mirrored copy too) */
  const props: Partial<Record<PieceField, Record<string, unknown> | undefined>> = {};
  for (const f of PIECE_FIELDS) {
    const rec: Record<string, unknown> = {};
    for (const [k, v] of Object.entries((base[f] as Record<string, unknown> | undefined) ?? {})) if (free(unkey(k))) rec[k] = v;
    for (const q of c.props ?? []) {
      if (q.f !== f) continue;
      const p: P = [ox + q.p[0], oy + q.p[1]];
      if (!ok(p)) continue;
      rec[key(p)] = q.v;
      const m = s.on ? s.pt(p) : null;
      if (m && !same(m, p)) rec[key(m)] = f === 'traps' ? mirrorAim(q.v, c.tiles[q.p[1]]?.[q.p[0]], sym) : q.v;
    }
    if (Object.keys(rec).length || base[f]) props[f] = Object.keys(rec).length ? rec : undefined;
  }
  const laid: MapDef = {
    ...base,
    tiles: rows.map((r) => r.join('')),
    links,
    portals,
    oneWay,
    spawnZones,
    portalRest: Object.keys(portalRest).length ? portalRest : base.portalRest ? {} : undefined,
    ...(props as Partial<MapDef>),
  };
  const walled = c.walls ? placeWalls(laid, c.walls, ox, oy, sym) : laid;
  if (!more) return { def: tidy(walled), skipped: [] };
  const r = placeMore(walled, more, ox, oy, sym, floor);
  return { def: tidy(r.def), skipped: r.skipped };
}

/* Drops links and pairs whose tiles are gone, merges links from the same button, and removes duplicates. */
export function tidy(def: MapDef): MapDef {
  const { w, h } = mapSize(def);
  /* (a cell on another layer reads that layer's tiles) */
  const ch = (p: P) => (p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h ? rowsOf(def, lay(p))[p[1]]?.[p[0]] ?? '#' : '');
  const byButton = new Map<string, { button: P; targets: P[] }>();
  for (const l of def.links ?? []) {
    if (ch(l.button) !== 'x') continue;
    const k = ckey(l.button);
    const into = byButton.get(k) ?? { button: l.button, targets: [] };
    byButton.set(k, into);
    for (const t of l.targets) if ((LINK_TARGETS.includes(ch(t) || '-') || trackStartsAt(def, t)) && !into.targets.some((u) => same(u, t))) into.targets.push(t);
  }
  const links = [...byButton.values()].filter((l) => l.targets.length);
  /* a portal belongs to one pair; the newest pair wins (swap pads pair the same way, with another swap pad) */
  const taken = new Set<string>();
  const portals: [P, P][] = [];
  for (const [a, b] of [...(def.portals ?? [])].reverse()) {
    if (!((ch(a) === 'p' && ch(b) === 'p') || (ch(a) === '-' && ch(b) === '-')) || same(a, b) || taken.has(ckey(a)) || taken.has(ckey(b))) continue;
    taken.add(ckey(a));
    taken.add(ckey(b));
    portals.unshift([a, b]);
  }
  /* a portal may have several one-way exits (picked by weight), each once */
  const tripSeen = new Set<string>();
  const oneWay: [P, P][] = [];
  for (const [a, b] of [...(def.oneWay ?? [])].reverse()) {
    const k = `${ckey(a)}>${ckey(b)}`;
    if (ch(a) !== 'p' || !ch(b) || same(a, b) || tripSeen.has(k)) continue;
    tripSeen.add(k);
    oneWay.unshift([a, b]);
  }
  let oneWayWeight = def.oneWayWeight;
  if (oneWayWeight) {
    const kept = Object.entries(oneWayWeight).filter(([k]) => tripSeen.has(k));
    oneWayWeight = kept.length ? Object.fromEntries(kept) : undefined;
  }
  let holes = def.holes;
  if (holes) {
    const kept = Object.entries(holes).filter(([k]) => ch(unkey(k)) === 'G' || ch(unkey(k)) === 'w');
    holes = kept.length ? Object.fromEntries(kept) : undefined;
  }
  /* a conveyor's speed and a bumper's kick stay only on a conveyor or bumper */
  const onlyOn = <T,>(rec: Record<string, T> | undefined, f: PieceField) => {
    if (!rec) return rec;
    const kept = Object.entries(rec).filter(([k]) => pieceFieldFits(f, ch(unkey(k)) || undefined));
    return kept.length === Object.keys(rec).length ? rec : kept.length ? Object.fromEntries(kept) : undefined;
  };
  const conveyorSpeed = onlyOn(def.conveyorSpeed, 'conveyorSpeed'), tileTeam = onlyOn(def.tileTeam, 'tileTeam'), bumperKick = onlyOn(def.bumperKick, 'bumperKick'), signs = onlyOn(def.signs, 'signs'), pieceOpts = onlyOn(def.pieceOpts, 'pieceOpts'), traps = onlyOn(def.traps, 'traps'), portalRoute = onlyOn(def.portalRoute, 'portalRoute');
  let portalRest = def.portalRest;
  if (portalRest) portalRest = Object.fromEntries(Object.entries(portalRest).filter(([k]) => ch(unkey(k)) === 'p'));
  const spawnZones = def.spawnZones?.filter((z) => z.x >= 0 && z.y >= 0 && z.x < w && z.y < h);
  /* materials stay only on plain walls and corners */
  let wallMat = def.wallMat;
  if (wallMat) {
    const kept = Object.entries(wallMat).filter(([k]) => takesMat(ch(unkey(k)) || undefined));
    wallMat = kept.length ? Object.fromEntries(kept) : undefined;
  }
  const out: MapDef = { ...def, links, portals, oneWay, oneWayWeight, holes, wallMat, portalRest, spawnZones };
  if (def.conveyorSpeed || conveyorSpeed) out.conveyorSpeed = conveyorSpeed;
  if (def.tileTeam || tileTeam) out.tileTeam = tileTeam;
  if (def.bumperKick || bumperKick) out.bumperKick = bumperKick;
  if (def.signs || signs) out.signs = signs;
  if (def.pieceOpts || pieceOpts) out.pieceOpts = pieceOpts;
  if (def.traps || traps) out.traps = traps;
  if (def.portalRoute || portalRoute) out.portalRoute = portalRoute;
  /* curved pieces, wall styles and drawn walls that no longer fit */
  return tidyWalls(out);
}

/* Adds (positive) or removes (negative) rows and columns on each side. New cells are `fill`. */
export function resize(def: MapDef, d: { top: number; right: number; bottom: number; left: number }, fill = '#'): MapDef {
  const { w, h } = mapSize(def);
  const nw = w + d.left + d.right, nh = h + d.top + d.bottom;
  if (nw < MAP_SIDE_MIN || nh < MAP_SIDE_MIN || nw > MAP_SIDE_MAX || nh > MAP_SIDE_MAX) return def;
  const tiles: string[] = [];
  for (let y = 0; y < nh; y++) {
    let row = '';
    const sy = y - d.top;
    for (let x = 0; x < nw; x++) {
      const sx = x - d.left;
      row += sy >= 0 && sy < h && sx >= 0 && sx < w ? def.tiles[sy][sx] ?? fill : fill;
    }
    tiles.push(row);
  }
  const mv = (p: P): P => mapCell(p[0] + d.left, p[1] + d.top, lay(p));
  const portalRest = def.portalRest && Object.fromEntries(Object.entries(def.portalRest).map(([k, v]) => [key(mv(unkey(k))), v]));
  /* per-piece settings move with their tiles */
  const props: Partial<MapDef> = {};
  for (const f of PIECE_FIELDS) {
    const rec = def[f] as Record<string, unknown> | undefined;
    if (rec) (props as Record<string, unknown>)[f] = Object.fromEntries(Object.entries(rec).map(([k, v]) => [key(mv(unkey(k))), v]));
  }
  return tidy({
    ...def,
    tiles,
    links: (def.links ?? []).map((l) => ({ button: mv(l.button), targets: l.targets.map(mv) })),
    portals: (def.portals ?? []).map(([a, b]) => [mv(a), mv(b)]),
    oneWay: (def.oneWay ?? []).map(([a, b]) => [mv(a), mv(b)]),
    spawnZones: def.spawnZones?.map((z) => ({ ...z, x: z.x + d.left, y: z.y + d.top })),
    portalRest,
    ...props,
    ...shiftWalls(def, d.left, d.top),
    /* map art (shared/mapArt.ts) moves with the map */
    ...(def.art ? { art: shiftArt(def.art, d.left, d.top) } : {}),
    /* tracks (shared/movers.ts) too; one with a point left outside goes */
    ...(def.tracks ? { tracks: def.tracks.map((t) => ({ ...t, pts: t.pts.map(([x, y]) => [x + d.left, y + d.top] as [number, number]) })).filter((t) => t.pts.every(([x, y]) => x >= 0 && y >= 0 && x <= nw && y <= nh)) } : {}),
    /* free objects (shared/objects.ts) move with the map; those left outside it go */
    ...(def.objects ? { objects: def.objects.map((o) => ({ ...o, x: o.x + d.left, y: o.y + d.top })).filter((o) => o.x >= 0 && o.y >= 0 && o.x <= nw && o.y <= nh) } : {}),
    /* contraptions (shared/contraptions.ts) too: anchor, a bridge's far end and a wired button */
    ...(def.contraptions ? { contraptions: def.contraptions.map((c) => ({ ...c, x: c.x + d.left, y: c.y + d.top, ...(c.ex !== undefined ? { ex: c.ex + d.left, ey: (c.ey ?? 0) + d.top } : {}), ...(c.wire ? { wire: [c.wire[0] + d.left, c.wire[1] + d.top] as [number, number] } : {}) })).filter((c) => c.x >= 0 && c.y >= 0 && c.x <= nw && c.y <= nh) } : {}),
    /* every layer the same way (a floor's new cells are open air) */
    ...(def.layers ? { layers: def.layers.map((L) => resizeLayer(def, L, d, L.kind === 'floor' ? '#' : fill)) } : {}),
    /* terrain (shared/terrain.ts) moves with the map, new corners taking the edge's height */
    ...(def.terrain ? { terrain: shiftTerrain(def.terrain, w, h, nw, nh, d.left, d.top) } : {}),
  });
}
/* One of a map's other layers resized as the map is: its tiles and per-tile settings, as resize does them. */
function resizeLayer(def: MapDef, L: NonNullable<MapDef['layers']>[number], d: { top: number; right: number; bottom: number; left: number }, fill: string) {
  const sub = { id: def.id, name: def.name, author: def.author, mode: def.mode, ...L } as MapDef & { kind?: unknown };
  delete sub.kind;
  const r = resize(sub, d, fill) as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { kind: L.kind, tiles: r.tiles };
  if (L.name !== undefined) out.name = L.name;
  for (const k of LAYER_FIELDS) if (r[k] !== undefined) out[k] = r[k];
  return out as unknown as NonNullable<MapDef['layers']>[number];
}

/* Sets the team of every conveyor among `cells` (MapDef.tileTeam: a team conveyor moves only that team; 0 clears it).
   Returns def itself when nothing changes. */
export function setBeltTeam(def: MapDef, cells: P[], team: number): MapDef {
  const rec = { ...(def.tileTeam ?? {}) };
  let changed = false;
  for (const p of cells) {
    if (!CONVEYOR_DIR[def.tiles[p[1]]?.[p[0]] ?? '']) continue;
    const k = key(p);
    if (team ? rec[k] === team : !(k in rec)) continue;
    if (team) rec[k] = team;
    else delete rec[k];
    changed = true;
  }
  return changed ? { ...def, tileTeam: Object.keys(rec).length ? rec : undefined } : def;
}
/* Sets the team of every portal among `cells` (MapDef.tileTeam: a team portal takes only that team; 0: neutral).
   Returns def itself when nothing changes. */
export function setPortalTeam(def: MapDef, cells: P[], team: number): MapDef {
  const rec = { ...(def.tileTeam ?? {}) };
  let changed = false;
  for (const p of cells) {
    if (def.tiles[p[1]]?.[p[0]] !== 'p') continue;
    const k = key(p);
    if (team ? rec[k] === team : !(k in rec)) continue;
    if (team) rec[k] = team;
    else delete rec[k];
    changed = true;
  }
  return changed ? { ...def, tileTeam: Object.keys(rec).length ? rec : undefined } : def;
}
/* Makes every team tile among `cells` (spawns, team boosts, speed tiles, end zones) a team's: red and blue by the tile
   itself, green and gold as the red or blue tile with MapDef.tileTeam 3 or 4 (4-team games, shared/fourTeams.ts).
   Returns def itself when nothing changes. */
const TEAM_PAIR: Record<string, [string, string]> = { r: ['r', 'b'], b: ['r', 'b'], m: ['m', 'n'], n: ['m', 'n'], '(': ['(', ')'], ')': ['(', ')'], '[': ['[', ']'], ']': ['[', ']'] };
export function setTileTeam(def: MapDef, cells: P[], team: number): MapDef {
  const rec = { ...(def.tileTeam ?? {}) };
  const rows = def.tiles.map((r) => r.split(''));
  let changed = false;
  for (const p of cells) {
    const c = rows[p[1]]?.[p[0]];
    const pair = c ? TEAM_PAIR[c] : undefined;
    if (!pair) continue;
    const want = team === 1 || team === 3 ? pair[0] : pair[1], k = key(p);
    const tt = team > 2 ? team : 0;
    if (c === want && (rec[k] ?? 0) === tt) continue;
    rows[p[1]][p[0]] = want;
    if (tt) rec[k] = tt;
    else delete rec[k];
    changed = true;
  }
  return changed ? { ...def, tiles: rows.map((r) => r.join('')), tileTeam: Object.keys(rec).length ? rec : undefined } : def;
}
/* Sets a conveyor's speed or a bumper's kick (MapDef.conveyorSpeed, bumperKick) on every one of `cells` that holds
   that piece; 1 (the game's own) clears it. Returns def itself when nothing changes. */
export function setPieceK(def: MapDef, cells: P[], f: 'conveyorSpeed' | 'bumperKick', v: number): MapDef {
  const rec = { ...(def[f] ?? {}) };
  let changed = false;
  for (const p of cells) {
    if (!pieceFieldFits(f, def.tiles[p[1]]?.[p[0]])) continue;
    const k = key(p);
    if (v === 1 ? !(k in rec) : rec[k] === v) continue;
    if (v === 1) delete rec[k];
    else rec[k] = v;
    changed = true;
  }
  return changed ? { ...def, [f]: Object.keys(rec).length ? rec : undefined } : def;
}
/* Sets black and white holes' strength (k, 1 clears) and reach (r, `dflt` clears) on every hole among `cells`. */
export function setHoleK(def: MapDef, cells: P[], n: { k?: number; r?: number }, dflt: number): MapDef {
  const rec = { ...(def.holes ?? {}) };
  let changed = false;
  for (const p of cells) {
    if (!pieceFieldFits('holes', def.tiles[p[1]]?.[p[0]])) continue;
    const k = key(p), was = rec[k] ?? {}, next = { ...was, ...n };
    if (next.k === 1 || next.k === undefined) delete next.k;
    if (next.r === dflt || next.r === undefined) delete next.r;
    if (JSON.stringify(next) === JSON.stringify(was)) continue;
    if (Object.keys(next).length) rec[k] = next;
    else delete rec[k];
    changed = true;
  }
  return changed ? { ...def, holes: Object.keys(rec).length ? rec : undefined } : def;
}

/* Sets cells to one tile, plus their symmetric partners. */
/* `mat`: the material picked for wall shapes (plain leaves a tile's own: = ~ & $ stay what they are). A square wall
   of a material becomes its char; a corner keeps its shape and gets the material in wallMat. Anything else painted
   over a tile clears its material. `onlyEmpty`: only floor and empty space change; walls and pieces already there
   stay (the editor's Keep existing). */
/* What a new conveyor gets when painted: the speed and team last set in the inspector (1: the game's own; team 0:
   everyone's). */
export const brush = { conveyorSpeed: 1, beltTeam: 0, trapDir: { ...TRAP_AIM } as Record<string, number> };
/* a laser's or crusher's settings on the mirrored copy of a symmetric edit: turned to face the mirrored way */
function mirrorAim(v: unknown, ch: string | undefined, sym: Sym): unknown {
  if (!ch || TRAP_AIM[ch] === undefined || sym === 'none') return v;
  const o = (v ?? {}) as { dir?: number };
  const d = turnDir(o.dir ?? TRAP_AIM[ch], sym === 'mirror' ? 'fx' : 'r180');
  const n: Record<string, unknown> = { ...o, dir: d };
  if (d === TRAP_AIM[ch]) delete n.dir;
  return n;
}

export function paint(def: MapDef, cells: P[], c: string, sym: Sym, mat: WallMat | 'plain' = 'plain', onlyEmpty = false): MapDef {
  const { w, h } = mapSize(def);
  const s = symmetry(sym, w, h);
  /* painting over any cell of a curved piece takes the whole piece away first */
  if (def.shapes && !onlyEmpty) def = removeShapesAt(def, [...cells, ...cells.map((p) => s.pt(p)).filter((p): p is P => !!p)]);
  const rows = def.tiles.map((r) => r.split(''));
  const wallMat: Record<string, WallMat> = { ...(def.wallMat ?? {}) };
  const square = c === '#' || !!CHAR_MAT[c];
  /* (a material without a tile of its own, metal: a square of it is a plain wall with that material) */
  const shapeCh = mat !== 'plain' && square ? MAT_CHAR[mat] ?? '#' : c;
  const cornerMat = mat !== 'plain' && takesMat(shapeCh) ? mat : undefined;
  let changed = false;
  const belts: P[] = [];
  /* (the mirrored copies of new belts: a red belt's copy is blue's) */
  const beltsM: P[] = [];
  let mirroring = false;
  /* new lasers and crushers face the brush's way (R turns it); the mirrored copy the mirrored way */
  const aims: [P, number][] = [];
  const rails: P[] = [];
  const put = (p: P, ch: string) => {
    if (p[1] < 0 || p[1] >= rows.length || p[0] < 0 || p[0] >= rows[p[1]].length) return;
    if (onlyEmpty && rows[p[1]][p[0]] !== '.' && rows[p[1]][p[0]] !== ' ') return;
    if (CONVEYOR_DIR[ch]) (mirroring ? beltsM : belts).push(p);
    if (TRAP_AIM[ch] !== undefined && rows[p[1]][p[0]] !== ch) aims.push([p, aimNow]);
    if (ch === RAIL_CHAR && rows[p[1]][p[0]] !== RAIL_CHAR && def.pieceOpts?.[key(p)]?.len === undefined) rails.push(p);
    const k = key(p);
    if (cornerMat ? wallMat[k] !== cornerMat : wallMat[k] !== undefined) {
      if (cornerMat) wallMat[k] = cornerMat;
      else delete wallMat[k];
      changed = true;
    }
    if (rows[p[1]][p[0]] === ch) return;
    rows[p[1]][p[0]] = ch;
    changed = true;
  };
  let aimNow = brush.trapDir[c] ?? 0;
  for (const p of cells) {
    aimNow = brush.trapDir[c] ?? 0;
    put(p, shapeCh);
    const m = s.pt(p);
    aimNow = turnDir(aimNow, sym === 'mirror' ? 'fx' : 'r180');
    mirroring = true;
    if (m && !same(m, p)) put(m, s.ch(shapeCh));
    mirroring = false;
  }
  if (aims.length) {
    const traps: Record<string, Record<string, unknown>> = { ...((def.traps ?? {}) as Record<string, Record<string, unknown>>) };
    for (const [p, d] of aims) {
      const n: Record<string, unknown> = { ...(traps[key(p)] ?? {}), dir: d };
      if (d === TRAP_AIM[c]) delete n.dir;
      if (Object.keys(n).length) traps[key(p)] = n;
      else delete traps[key(p)];
    }
    def = { ...def, traps: Object.keys(traps).length ? (traps as MapDef['traps']) : undefined };
    changed = true;
  }
  let out = changed ? tidy({ ...def, tiles: rows.map((r) => r.join('')), wallMat: Object.keys(wallMat).length ? wallMat : undefined }) : def;
  if (rails.length) out = setPieceOpt(out, rails, { len: 1 });
  if (!belts.length && !beltsM.length) return out;
  const bt = brush.beltTeam, mt = bt === 1 ? 2 : bt === 2 ? 1 : bt;
  return setBeltTeam(setBeltTeam(setPieceK(out, [...belts, ...beltsM], 'conveyorSpeed', brush.conveyorSpeed), belts, bt), beltsM, mt);
}

/* The connected same-tile area around a cell. */
export function flood(def: MapDef, start: P): P[] {
  const { w, h } = mapSize(def);
  const target = def.tiles[start[1]]?.[start[0]];
  const seen = new Uint8Array(w * h);
  const out: P[] = [];
  const stack: P[] = [start];
  while (stack.length && out.length < 250_000) {
    const [x, y] = stack.pop()!;
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const k = y * w + x;
    if (seen[k] || def.tiles[y][x] !== target) continue;
    seen[k] = 1;
    out.push([x, y]);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return out;
}

/* Cells on a straight line between two cells (Bresenham). */
export function lineCells(a: P, b: P): P[] {
  const out: P[] = [];
  let [x, y] = a;
  const dx = Math.abs(b[0] - x), dy = -Math.abs(b[1] - y);
  const sx = x < b[0] ? 1 : -1, sy = y < b[1] ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push([x, y]);
    if (x === b[0] && y === b[1]) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return out;
}

export function rectCells(r: Rect): P[] {
  const out: P[] = [];
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push([x, y]);
  return out;
}
/* the border of a box, each cell once (a box one tile thick is all border) */
export function outlineCells(r: Rect): P[] {
  return rectCells(r).filter(([x, y]) => x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1);
}

/* A clip drawn as a small map (for previews): cells it leaves alone show as background. */
export function clipAsMap(c: Clip): MapDef {
  const at = (e: End) => e.p;
  return {
    id: 'clip', name: 'clip', author: '', mode: 'ctf',
    tiles: c.tiles.map((r) => [...r].map((ch) => (ch === KEEP ? ' ' : fromClip(ch))).join('')),
    links: c.links.filter((l) => l.button.rel).map((l) => ({ button: at(l.button), targets: l.targets.filter((t) => t.rel).map(at) })),
    portals: c.portals.filter(([a, b]) => a.rel && b.rel).map(([a, b]) => [at(a), at(b)]),
    oneWay: c.oneWay.filter(([a, b]) => a.rel && b.rel).map(([a, b]) => [at(a), at(b)]),
  };
}

/* Is (the cell of) a track's first point here? A button linked to that cell starts and stops the track (shared/movers.ts). */
export function trackStartsAt(def: MapDef, p: P): boolean {
  const l = lay(p);
  return (def.tracks ?? []).some((t) => (t.layer ?? 0) === l && Math.floor(t.pts[0][0]) === p[0] && Math.floor(t.pts[0][1]) === p[1]);
}
