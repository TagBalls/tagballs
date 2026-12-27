import { MAP_AREA_LIMIT, MAP_SIDE_LIMIT, mapLimitProblem } from './mapLimits';
import { MAX_LAYERS } from './map';
import { DRAWN_MAX, PIECES, pieceGeom, normRot } from './wallShapes';
import { CAD_MAX_CMDS, CAD_MAX_DEPTH, CAD_MAX_NODES, isCad, primPath, resolveNode, type CadNode, type FlatWall, type Prim } from './cad';
import { BAND_REACH_ONE, BAND_REACH_TWO, OBJ_MAX, railPoints, readObjects, resolveObj } from './objects';
import { TRACK_MAX, TRACK_PTS } from './movers';
import { POWERUPS } from './constants';

/* ---------- the bounds ---------- */
/* any value nested deeper than this (a real map's deepest is a CAD group six levels down, about 20) */
const GATE_DEPTH_MAX = 40;
/* wall pieces a list (the ground's, each layer's): cleanShapes' own cap */
const GATE_SHAPES_MAX = 2000;
const GATE_PIECE_PTS_MAX = 12_000;
/* one-way trips, portal pairs, button links and spawn zones: validateMap's LIST_LIMIT (big-maps raised it from 128 to
   this; it was 8 times that for maps published before the limits); resolveLinks' trips are quadratic per portal */
const GATE_LIST_MAX = 1024;
/* link targets, every link: each target is checked against its button's list and every hazard (traps.ts) */
const GATE_TARGETS_MAX = 8192;
/* a powerup orb's picks (validateMap: at most every powerup once; the map-wide list is read for every orb) */
const GATE_PICKS_MAX = POWERUPS.length;
/* keys of the per-map defaults spread into every spawn tile (spawnAll: r and w) */
const GATE_DEFAULT_KEYS_MAX = 8;
/* CAD nodes: the cleaner's own caps (cad.ts): kids a group, modifiers a node, points of an old drawn wall */
const GATE_CAD_KIDS = 64, GATE_CAD_MODS = 8, GATE_LEGACY_PTS = 65;
/* a drawn entry's points before its modifiers merge or cut them, counted at each command's most (an arc 128, a
   curve 96), times its copies (array, radial, mirror): what the boolean ops and offsets work through */
const GATE_ENTRY_PTS = 12_288;
/* the same, every entry of a list */
const GATE_LIST_PTS = 49_152;
/* the drawn walls' work once resolved, every list (tile visits: each wall's cell grid, its edges' boxes, a closed
   wall's box times its points, the self-crossing check's buckets); validateMap runs it about three times */
const GATE_DRAWN_WORK = 12_000_000;
const GATE_RAIL_AREA = Math.floor(MAP_AREA_LIMIT / 3);
/* mode pieces, contraptions and free objects' keep-clear stamps and goal boxes, in tiles (decorKeepClear, goalCellsOf) */
const GATE_STAMP_AREA = 4 * MAP_AREA_LIMIT;
/* mode pieces and contraptions (MARKS_MAX 120 and CT_MAX 64 are the cleaners' caps; validateMap has none) */
const GATE_MARKS_MAX = 1024, GATE_CONTRAPTIONS_MAX = 1024;

const n = (v: number) => v.toLocaleString('en-US');
const big = (what: string) => `That map is too big: ${what}.`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const fin = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
/* a number field that is missing or finite and within [-hi, hi] */
const inRange = (v: unknown, hi: number) => v === undefined || (fin(v) && Math.abs(v as number) <= hi);

/* rows as text: the widest, or -1 (not a list, too many rows, a row not text or too long) */
function widthOf(t: unknown): number {
  if (!Array.isArray(t) || t.length > MAP_SIDE_LIMIT) return -1;
  let w = 0;
  for (const r of t) {
    if (typeof r !== 'string' || r.length > MAP_SIDE_LIMIT) return -1;
    if (r.length > w) w = r.length;
  }
  return w;
}

/* nested deeper than GATE_DEPTH_MAX anywhere (no recursion: a deep body can't overflow the stack here) */
function tooDeep(root: unknown): boolean {
  const stack: [unknown, number][] = [[root, 0]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (!v || typeof v !== 'object') continue;
    if (d >= GATE_DEPTH_MAX) return true;
    if (Array.isArray(v)) { for (const x of v) if (x && typeof x === 'object') stack.push([x, d + 1]); }
    else for (const x of Object.values(v)) if (x && typeof x === 'object') stack.push([x, d + 1]);
  }
  return false;
}

/* a cell of a link or trip: [x, y] or [x, y, layer] */
const cellOk = (c: unknown) => Array.isArray(c) && c.length >= 2 && c.length <= 3;

/* ---------- drawn walls ---------- */

/* a path command's most flattened points (cad.ts arcPoints 128, bezierPoints 96) */
const cmdPts = (c: unknown) => (Array.isArray(c) ? (c[0] === 'A' ? 128 : c[0] === 'C' ? 96 : 1) : 1);
const MOD_HI: Record<string, Record<string, number>> = {
  offset: { d: 20 }, outline: { t: 20 }, fillet: { r: 50 }, chamfer: { d: 50 }, smooth: { n: 4 }, simplify: { e: 2 },
  array: { n: 64, dx: 500, dy: 500 }, radial: { n: 64, cx: 1100, cy: 1100, a: 360 }, mirror: {},
};
const PRIM_HI: Record<string, number> = { x: 1100, y: 1100, w: 500, h: 500, r: 250, t: 50, cr: 100, ir: 1, n: 64, a: 360, rot: 360, s: 360, g: 100, e: 1 };

/* Why one drawn entry's structure is past what the editor and the cleaner allow, or its points before resolving
   (`pts`); null and pts when it is within. Iterative over the node tree. */
function entryProblem(raw: unknown): { why: string | null; pts: number } {
  let nodes = 0;
  const walk = (node: unknown, depth: number): number | string => {
    if (!isObj(node)) return 0;
    if (depth > CAD_MAX_DEPTH) return 'drawn wall groups nest 6 deep at most';
    if (++nodes > CAD_MAX_NODES) return `${CAD_MAX_NODES} parts a drawn wall at most`;
    let pts = 0;
    if (Array.isArray(node.pts)) {
      if (node.pts.length > GATE_LEGACY_PTS) return `${GATE_LEGACY_PTS - 1} points a drawn wall at most`;
      pts = node.pts.length;
    } else if (node.path !== undefined) {
      if (!Array.isArray(node.path) || node.path.length > CAD_MAX_CMDS) return `${CAD_MAX_CMDS} path steps a drawn wall at most`;
      for (const c of node.path as unknown[]) {
        if (!Array.isArray(c) || c.length > 7) return 'a drawn wall has a broken path';
        for (let i = 1; i < c.length; i++) if (!inRange(c[i], 1100)) return 'a drawn wall has a point far off the map';
        pts += cmdPts(c);
      }
      for (const k of ['em', 'et'] as const) if (node[k] !== undefined && (!Array.isArray(node[k]) || (node[k] as unknown[]).length > CAD_MAX_CMDS)) return 'a drawn wall has a broken path';
      if (typeof node.nt === 'string' && node.nt.length > CAD_MAX_CMDS) return 'a drawn wall has a broken path';
    } else if (node.prim !== undefined) {
      const p = node.prim;
      if (!isObj(p)) return 'a drawn wall has a broken shape';
      for (const k of Object.keys(PRIM_HI)) if (!inRange(p[k], PRIM_HI[k])) return 'a drawn shape is larger than the editor allows';
      if (p.cc !== undefined && (!Array.isArray(p.cc) || p.cc.length > 128)) return 'a drawn shape is larger than the editor allows';
      try {
        for (const c of primPath(p as unknown as Prim)) pts += cmdPts(c);
      } catch {
        pts += 0;
      }
    } else if (Array.isArray(node.kids)) {
      if (node.kids.length > GATE_CAD_KIDS) return `${GATE_CAD_KIDS} shapes a drawn group at most`;
      for (const k of node.kids as unknown[]) {
        const r = walk(k, depth + 1);
        if (typeof r === 'string') return r;
        pts += r;
      }
    }
    if (node.mods !== undefined) {
      if (!Array.isArray(node.mods) || node.mods.length > GATE_CAD_MODS) return `${GATE_CAD_MODS} changes a drawn wall at most`;
      for (const m of node.mods as unknown[]) {
        if (!isObj(m)) continue;
        const hi = MOD_HI[m.k as string];
        if (!hi) continue;
        for (const k of Object.keys(hi)) if (!inRange(m[k], hi[k])) return 'a drawn wall change is larger than the editor allows';
        if (m.per !== undefined && (!Array.isArray(m.per) || m.per.length > 128)) return 'a drawn wall change is larger than the editor allows';
        /* (nodeGeo applies no more modifiers once past its working points; copies multiply what is left) */
        if (pts > GATE_ENTRY_PTS) break;
        if (m.k === 'array' || m.k === 'radial') pts *= Math.max(1, Math.round(Number(m.n) || 1));
        else if (m.k === 'mirror') pts *= m.ax === 'xy' ? 4 : 2;
        else if (m.k === 'smooth') pts = Math.max(pts, 1024);
        /* (a fillet turns each corner into an arc of up to 40 points; an offset or outline adds round joins) */
        else if (m.k === 'fillet') pts *= 40;
        else if (m.k === 'offset' || m.k === 'outline') pts *= 16;
        else if (m.k === 'chamfer') pts *= 2;
      }
    }
    return pts;
  };
  const r = walk(raw, 0);
  if (typeof r === 'string') return { why: r, pts: 0 };
  if (r > GATE_ENTRY_PTS) return { why: `a drawn wall has too many points before it is simplified (${n(GATE_ENTRY_PTS)} at most)`, pts: r };
  return { why: null, pts: r };
}

/* tiles a segment's box covers on a w x h map, grown by g (as the loops in cad.ts cadCells and selfCrosses run) */
function segBoxArea(a: readonly number[], b: readonly number[], w: number, h: number, g: number): number {
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0])) - g), x1 = Math.min(w - 1, Math.floor(Math.max(a[0], b[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1])) - g), y1 = Math.min(h - 1, Math.floor(Math.max(a[1], b[1])));
  return x1 < x0 || y1 < y0 ? 0 : (x1 - x0 + 1) * (y1 - y0 + 1);
}
/* What one resolved wall costs the grid passes (cad.ts cadCells, wallShapes.ts drawnCells, selfCrosses), in tile
   visits: a CAD wall scans a grid the map's size; every edge visits its box; a closed wall tests each cell of its box
   against every point; the self-crossing check visits each edge's box in 2-tile buckets. */
function wallWork(f: FlatWall, w: number, h: number): number {
  const rings = f.closed ? [f.pts, ...(f.holes ?? [])] : [f.pts];
  let work = f.cad ? w * h : 0, pts = 0;
  for (const r of rings) {
    if (!Array.isArray(r)) continue;
    const segs = f.closed ? r.length : r.length - 1;
    pts += r.length;
    for (let i = 0; i < segs; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const box = segBoxArea(a, b, w, h, 1);
      /* (an old drawn wall tests every edge on every cell of its box: drawnCells) */
      work += f.cad ? box : 0;
      work += Math.ceil((Math.abs(a[0] - b[0]) / 2 + 1) * (Math.abs(a[1] - b[1]) / 2 + 1));
    }
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of f.pts ?? []) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const box = x1 < x0 ? 0 : segBoxArea([x0, y0], [x1, y1], w, h, 1);
  if (f.cad) work += f.closed ? box * pts : 0;
  else work += box * pts * (f.closed ? 2 : 1);
  return work;
}

/* Why the drawn walls of one list are past the bounds, or null; `work` adds what they cost once resolved. */
function drawnListProblem(list: unknown, w: number, h: number, acc: { work: number }): string | null {
  if (list === undefined || list === null) return null;
  if (!Array.isArray(list)) return 'drawn walls must be a list';
  if (list.length > DRAWN_MAX) return `${DRAWN_MAX} drawn walls a layer at most`;
  let pts = 0;
  for (const d of list) {
    const e = entryProblem(d);
    if (e.why) return e.why;
    pts += e.pts;
    if (pts > GATE_LIST_PTS) return `drawn walls have too many points before they are simplified (${n(GATE_LIST_PTS)} a layer at most)`;
  }
  /* resolved as parseMap resolves them (wallShapes.ts resolveDrawn: the entry's index is part of the cache key, so the
     parse that follows reuses these) */
  for (let i = 0; i < list.length; i++) {
    const d = list[i];
    if (!isObj(d)) continue;
    const node = d as CadNode;
    const ws = isCad(node) ? resolveNode(node, { w, h }, i) : [{ pts: node.pts ?? [], closed: !!node.closed } as FlatWall];
    for (const f of ws) acc.work += wallWork(f, w, h);
    /* (stopped at the first entry past the bound) */
    if (acc.work > GATE_DRAWN_WORK) return `drawn walls cover too much of the map (${n(Math.round(acc.work / 1e6))} million of ${n(GATE_DRAWN_WORK / 1e6)} million tile checks)`;
  }
  return null;
}

/* ---------- the rest ---------- */

/* the wall pieces of one list: their count and outline points */
function shapesProblem(v: unknown, acc: { pts: number }): string | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) return 'wall pieces must be by tile';
  /* (Object.keys: about twice as fast as for-in on a 144,400-key object, 16 against 34 ms) */
  const keys = Object.keys(v);
  if (keys.length > GATE_SHAPES_MAX) return `${n(GATE_SHAPES_MAX)} wall pieces a layer at most`;
  for (const k of keys) {
    /* (placePieces reads "x,y"; a part that isn't a whole number reaches past the grid) */
    if (!/^\d{1,4},\d{1,4}$/.test(k)) return 'wall pieces must be by tile';
    const s = v[k];
    if (typeof s !== 'string' || s.length > 40) continue;
    const [id, r] = s.split(':');
    if (!PIECES[id] || !/^\d$/.test(r ?? '')) continue;
    for (const poly of pieceGeom(id, normRot(id, Number(r)))) acc.pts += poly.length;
  }
  return acc.pts > GATE_PIECE_PTS_MAX ? `wall pieces have too many curves (${n(GATE_PIECE_PTS_MAX)} outline points at most)` : null;
}

/* free objects, mode pieces and contraptions as decorKeepClear stamps them, and goal boxes as goalCellsOf lists them */
function stampArea(list: unknown, w: number, h: number, goal: boolean): number {
  if (!Array.isArray(list)) return 0;
  let sum = 0;
  for (const o of list as Record<string, unknown>[]) {
    if (!isObj(o) || typeof o.x !== 'number' || typeof o.y !== 'number') continue;
    const r = 2 + Math.max(Number(o.w) || 0, Number(o.h) || 0) / 2;
    const span = (c: number, lim: number, rr: number) => Math.max(0, Math.min(lim - 1, Math.ceil(c + rr)) - Math.max(0, Math.floor(c - rr)) + 1);
    sum += span(o.x, w, r) * span(o.y, h, r);
    if (goal && o.k === 'goal') {
      const gw = typeof o.w === 'number' ? o.w : 1, gh = typeof o.h === 'number' ? o.h : 1;
      const gs = (c: number, s: number, lim: number) => Math.max(0, Math.min(lim, Math.ceil(c + s / 2)) - Math.max(0, Math.floor(c - s / 2)));
      /* (listed once for each team) */
      sum += 2 * gs(o.x, gw, w) * gs(o.y, gh, h);
    }
  }
  return sum;
}

/* rails' and bands' boxes as buildObjIndex lists them, and bands' steps as objWallCells walks them */
function railWork(def: Record<string, unknown>): number {
  if (!Array.isArray(def.objects) || !def.objects.length) return 0;
  let sum = 0;
  readObjects(def as never).forEach((o, i) => {
    if (o.kind !== 'rail' && o.kind !== 'band') return;
    const r = resolveObj(o, i);
    const R = o.kind === 'rail' ? 1.5 : o.params?.side ? BAND_REACH_ONE : BAND_REACH_TWO;
    const pts = railPoints(r);
    for (let k = 0; k + 1 < pts.length; k++) {
      const dx = Math.abs(pts[k + 1][0] - pts[k][0]), dy = Math.abs(pts[k + 1][1] - pts[k][1]);
      sum += (dx + 2 * R + 1) * (dy + 2 * R + 1);
    }
  });
  return sum;
}

/* Why a map body can't be parsed, as the words a player sees, or null. Checked in order of cost, the cheapest first,
   so the worst bodies are refused in a few milliseconds. */
export function mapBodyProblem(def: unknown): string | null {
  if (!isObj(def)) return 'Not a map.';
  const d = def;
  /* the grid: rows, row length, layers padded to the ground's size, area with every layer counted */
  const w = widthOf(d.tiles), h = Array.isArray(d.tiles) ? d.tiles.length : 0;
  if (w < 0) return big(`${n(MAP_SIDE_LIMIT)} by ${n(MAP_SIDE_LIMIT)} at most`);
  if (w < 1 || h < 1) return 'Map has no tiles.';
  const layers = d.layers;
  if (layers !== undefined && layers !== null) {
    if (!Array.isArray(layers) || layers.length > MAX_LAYERS - 1) return big(`${MAX_LAYERS} layers at most`);
    for (const L of layers) {
      if (L !== null && L !== undefined && !isObj(L)) return 'Each layer must be a floor or a plane.';
      if (isObj(L) && L.tiles !== undefined && widthOf(L.tiles) < 0) return big(`${n(MAP_SIDE_LIMIT)} by ${n(MAP_SIDE_LIMIT)} at most`);
    }
  }
  const lists: Record<string, unknown>[] = [d, ...(Array.isArray(layers) ? layers.filter(isObj) : [])];
  if (w * h * (1 + (Array.isArray(layers) ? layers.length : 0)) > MAP_AREA_LIMIT) return big(`${n(MAP_AREA_LIMIT)} tiles at most, every layer counted`);
  const pc = { pts: 0 };
  for (const L of lists) { const why = shapesProblem(L.shapes, pc); if (why) return big(why); }
  /* one-way trips, portal pairs, links and their targets, spawn zones (R1, L2) */
  for (const k of ['oneWay', 'portals'] as const) {
    const v = d[k];
    if (v === undefined || v === null) continue;
    if (!Array.isArray(v) || v.length > GATE_LIST_MAX) return big(`${n(GATE_LIST_MAX)} ${k === 'oneWay' ? 'one-way portals' : 'portal pairs'} at most`);
    for (const p of v) if (!Array.isArray(p) || p.length !== 2 || !cellOk(p[0]) || !cellOk(p[1])) return 'Portals must be pairs of tiles.';
  }
  if (d.links !== undefined && d.links !== null) {
    if (!Array.isArray(d.links) || d.links.length > GATE_LIST_MAX) return big(`${n(GATE_LIST_MAX)} button links at most`);
    let targets = 0;
    for (const l of d.links) {
      if (!isObj(l) || !cellOk(l.button) || !Array.isArray(l.targets)) return 'Button links must be a button and its targets.';
      targets += l.targets.length;
      if (targets > GATE_TARGETS_MAX) return big(`${n(GATE_TARGETS_MAX)} button link targets at most`);
      for (const t of l.targets) if (!cellOk(t)) return 'Button links must be a button and its targets.';
    }
  }
  if (d.spawnZones !== undefined && d.spawnZones !== null) {
    if (!Array.isArray(d.spawnZones) || d.spawnZones.length > GATE_LIST_MAX) return big(`${n(GATE_LIST_MAX)} spawn spots at most`);
    for (const z of d.spawnZones) if (!isObj(z)) return 'Spawn spots must be by tile.';
  }
  /* powerup picks and the defaults read for every tile of a kind */
  if (d.puPickAll !== undefined && (!Array.isArray(d.puPickAll) || d.puPickAll.length > GATE_PICKS_MAX)) return 'Powerup picks must be lists of powerups.';
  for (const L of lists) {
    const pp = L.puPick;
    if (pp === undefined || pp === null) continue;
    if (!isObj(pp)) return 'Powerup picks must be lists of powerups.';
    for (const k in pp) { const v = pp[k]; if (v !== undefined && (!Array.isArray(v) || v.length > GATE_PICKS_MAX)) return 'Powerup picks must be lists of powerups.'; }
  }
  if (d.spawnAll !== undefined && d.spawnAll !== null && (!isObj(d.spawnAll) || Object.keys(d.spawnAll).length > GATE_DEFAULT_KEYS_MAX)) return 'Spawn radius must be 0 to 30 tiles and weight 0 to 100.';
  /* free objects, tracks, mode pieces, contraptions */
  if (d.objects !== undefined && d.objects !== null && (!Array.isArray(d.objects) || d.objects.length > OBJ_MAX)) return big(`${OBJ_MAX} free objects at most`);
  if (d.tracks !== undefined && d.tracks !== null) {
    if (!Array.isArray(d.tracks) || d.tracks.length > TRACK_MAX) return big(`${TRACK_MAX} tracks at most`);
    for (const t of d.tracks) if (!isObj(t) || !Array.isArray(t.pts) || t.pts.length > TRACK_PTS) return `Each track needs 2 to ${TRACK_PTS} points.`;
  }
  if (d.marks !== undefined && d.marks !== null && (!Array.isArray(d.marks) || d.marks.length > GATE_MARKS_MAX)) return big(`${n(GATE_MARKS_MAX)} mode pieces at most`);
  if (d.contraptions !== undefined && d.contraptions !== null && (!Array.isArray(d.contraptions) || d.contraptions.length > GATE_CONTRAPTIONS_MAX)) return big(`${n(GATE_CONTRAPTIONS_MAX)} contraptions at most`);
  if (stampArea(d.objects, w, h, false) + stampArea(d.contraptions, w, h, false) + stampArea(d.marks, w, h, true) > GATE_STAMP_AREA) return big('mode pieces, objects and contraptions cover too much of the map');
  /* anything nested past what a map holds */
  if (tooDeep(d)) return 'That map has values nested too deep.';
  /* the game's own hard limits (wall sides, pieces): one pass over the rows */
  const over = mapLimitProblem(d as never);
  if (over?.hard) return over.msg;
  /* drawn walls, ground and every layer: structure first, then what they resolve to */
  const acc = { work: 0 };
  for (const L of lists) { const why = drawnListProblem(L.drawn, w, h, acc); if (why) return big(why); }
  /* rails and bands */
  if (railWork(d) > GATE_RAIL_AREA) return big(`rails and bands cover too much of the map (${n(GATE_RAIL_AREA)} tiles at most)`);
  return null;
}

