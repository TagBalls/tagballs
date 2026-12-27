/* The editor's side of multi-layer maps (shared/mapLayers.ts): the layer you edit, and adding, deleting, moving,
 renaming and retyping layers.

 The editor edits one layer at a time by working on a "view" of the map: the map with the active layer swapped into
 the ground's place (its tiles and per-tile settings at the top level, the ground's in the active layer's slot, and
 every portal, trip and link cell's layer number swapped the same way). So every tool keeps working on def.tiles,
 and cells on the active layer are plain [x, y]. Swapping twice gives the map back (swapLayer is its own inverse);
 saving, sharing, checks and play always use the map itself, never the view. */
import { LAYER_FIELDS, MAX_LAYERS, isSolidChar, layerLabel, mapCell, type MapCell, type MapDef, type MapLayer } from '../../shared/map';
import { STAIR_DIR, STAIR_DOWN_DIR, newLayer } from '../../shared/mapLayers';

/* a cell's layer (0: the ground, or the active layer in a view) */
const lay = (p: readonly number[]) => p[2] ?? 0;
/* layer i of the map as layer i of the view with layer l active (and back again) */
export const swapIdx = (i: number, l: number) => (!l ? i : i === 0 ? l : i === l ? 0 : i);
/* a cell from one view to another: from active layer a to active layer b */
export const reView = (p: MapCell, a: number, b: number): MapCell => mapCell(p[0], p[1], swapIdx(swapIdx(lay(p), a), b));

type Rec = Record<string, unknown>;
/* every cell's layer through f (null drops the cell, and a link or pair with it); weights' keys follow */
function remapCells(def: MapDef, f: (l: number) => number | null): MapDef {
  const m = (p: MapCell): MapCell | null => {
    const to = f(lay(p));
    return to === null ? null : to === lay(p) ? p : mapCell(p[0], p[1], to);
  };
  const pairs = (list: [MapCell, MapCell][] | undefined) => {
    if (!list) return list;
    const out: [MapCell, MapCell][] = [];
    for (const [a, b] of list) {
      const ma = m(a), mb = m(b);
      if (ma && mb) out.push([ma, mb]);
    }
    return out;
  };
  const links = def.links?.flatMap((l) => {
    const b = m(l.button);
    const t = l.targets.map(m).filter((x): x is MapCell => !!x);
    return b && t.length ? [{ button: b, targets: t }] : [];
  });
  let oneWayWeight = def.oneWayWeight;
  if (oneWayWeight) {
    const out: Record<string, number> = {};
    const ck = (s: string) => {
      const r = /^(\d+),(\d+)(?::(\d))?$/.exec(s);
      if (!r) return null;
      const to = f(r[3] ? +r[3] : 0);
      return to === null ? null : `${r[1]},${r[2]}${to ? `:${to}` : ''}`;
    };
    for (const [k, v] of Object.entries(oneWayWeight)) {
      const [a, b] = k.split('>');
      const ka = ck(a), kb = b !== undefined ? ck(b) : null;
      if (ka && kb) out[`${ka}>${kb}`] = v;
    }
    oneWayWeight = Object.keys(out).length ? out : undefined;
  }
  const next: MapDef = { ...def, links, portals: pairs(def.portals), oneWay: pairs(def.oneWay) };
  if (def.oneWayWeight || oneWayWeight) next.oneWayWeight = oneWayWeight;
  /* free objects (shared/objects.ts) say their own layer: it moves the same way (one on a layer that's gone goes) */
  if (def.objects) {
    const objects = def.objects.flatMap((o) => {
      const to = f(o.layer ?? 0);
      if (to === null) return [];
      if (to === (o.layer ?? 0)) return [o];
      const n: typeof o = { ...o, layer: to };
      if (!to) delete n.layer;
      return [n];
    });
    next.objects = objects.length ? objects : undefined;
  }
  /* tracks (shared/movers.ts) say their layer too */
  if (def.tracks) {
    const tracks = def.tracks.flatMap((t) => {
      const to = f(t.layer ?? 0);
      if (to === null) return [];
      if (to === (t.layer ?? 0)) return [t];
      const n: typeof t = { ...t, layer: to };
      if (!to) delete n.layer;
      return [n];
    });
    next.tracks = tracks.length ? tracks : undefined;
  }
  return next;
}

/* A layer's slot holding other tiles and settings, in the same key order as `like` (a field it doesn't have stays
   as an undefined key, which JSON leaves out), so swapping back and forth gives the very same object shape and a
   shared session sees no change to the layer list. */
function layerObj(like: MapLayer, tiles: string[], fields: Rec): MapLayer {
  const o: Rec = {};
  const L = like as unknown as Rec;
  for (const k of Object.keys(L)) o[k] = k === 'tiles' ? tiles : (LAYER_FIELDS as readonly string[]).includes(k) ? fields[k] : L[k];
  for (const k of LAYER_FIELDS) if (!(k in o)) o[k] = fields[k];
  return o as unknown as MapLayer;
}

/* The map with layer l in the ground's place (or back: it's its own inverse). The ground or a missing layer: def. */
export function swapLayer(def: MapDef, l: number): MapDef {
  const L = l ? def.layers?.[l - 1] : undefined;
  if (!L) return def;
  const d = def as unknown as Rec, Lr = L as unknown as Rec;
  const top: Rec = { ...d, tiles: L.tiles };
  for (const k of LAYER_FIELDS) {
    if (Lr[k] !== undefined) top[k] = Lr[k];
    else delete top[k];
  }
  const layers = def.layers!.slice();
  layers[l - 1] = layerObj(L, def.tiles, d);
  top.layers = layers;
  return remapCells(top as unknown as MapDef, (i) => swapIdx(i, l));
}

/* ---------- changing the layers (on the map itself, not a view) ---------- */

export const canAddLayer = (def: MapDef) => (def.layers?.length ?? 0) < MAX_LAYERS - 1;
export function addLayer(def: MapDef, kind: MapLayer['kind']): MapDef {
  if (!canAddLayer(def)) return def;
  return { ...def, layers: [...(def.layers ?? []), newLayer(def, kind)] };
}
/* Layer l gone: what pointed at it is dropped, layers above it move down one. */
export function deleteLayer(def: MapDef, l: number): MapDef {
  if (!l || !def.layers?.[l - 1]) return def;
  const layers = def.layers.filter((_, i) => i !== l - 1);
  const next = remapCells({ ...def, layers: layers.length ? layers : undefined }, (i) => (i === l ? null : i > l ? i - 1 : i));
  if (!layers.length) delete next.layers;
  return next;
}
/* Layer l swapped with its neighbor above (dir 1) or below (dir -1); the ground stays first. */
export function moveLayer(def: MapDef, l: number, dir: 1 | -1): MapDef {
  const o = l + dir;
  if (l < 1 || o < 1 || !def.layers?.[l - 1] || !def.layers[o - 1]) return def;
  const layers = def.layers.slice();
  [layers[l - 1], layers[o - 1]] = [layers[o - 1], layers[l - 1]];
  return remapCells({ ...def, layers }, (i) => (i === l ? o : i === o ? l : i));
}
export function setLayer(def: MapDef, l: number, ch: { name?: string; kind?: MapLayer['kind'] }): MapDef {
  const L = l ? def.layers?.[l - 1] : undefined;
  if (!L) return def;
  const name = ch.name !== undefined ? ch.name.replace(/\s+/g, ' ').slice(0, 24) : L.name;
  const next: MapLayer = { ...L, kind: ch.kind ?? L.kind };
  if (name?.trim()) next.name = name;
  else delete next.name;
  const layers = def.layers!.slice();
  layers[l - 1] = next;
  return { ...def, layers };
}

/* the layers in order, as the switcher lists them */
export const layerList = (def: MapDef) => [
  { i: 0, kind: 'floor' as const, label: layerLabel(def, 0) },
  ...(def.layers ?? []).map((L, k) => ({ i: k + 1, kind: L.kind, label: layerLabel(def, k + 1) })),
];

/* ---------- stairs and the floor they lead to ---------- */

/* a stair's way and the layer it leads to from its own: up (+1) for stairs up, down (-1) for stairs down */
export function stairOf(ch: string | undefined): { d: readonly [number, number]; to: 1 | -1 } | null {
  if (ch === undefined) return null;
  if (STAIR_DIR[ch]) return { d: STAIR_DIR[ch], to: 1 };
  if (STAIR_DOWN_DIR[ch]) return { d: STAIR_DOWN_DIR[ch], to: -1 };
  return null;
}
const rowsOn = (def: MapDef, l: number) => (l === 0 ? def.tiles : def.layers?.[l - 1]?.tiles);
/* The cells a ball needs open on the layer a stair leads to: the stair's own cell, where it crosses over, and a 3×3
   landing around the cell past it. */
function stairLanding(def: Pick<MapDef, 'tiles'>, x: number, y: number, ch: string): [number, number][] {
  const s = stairOf(ch);
  if (!s) return [];
  const d = s.d;
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  const out: [number, number][] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = x + d[0] + dx, cy = y + d[1] + dy;
    if (cx >= 0 && cy >= 0 && cx < w && cy < h) out.push([cx, cy]);
  }
  return out;
}
/* open: a ball can roll there (not wall, not empty space) */
const openAt = (tiles: string[], x: number, y: number) => {
  const c = tiles[y]?.[x];
  return c !== undefined && c !== ' ' && !isSolidChar(c);
};
type StairState = 'ok' | 'none' | 'shut';
/* A stair on layer l of the map (not a view) that doesn't lead anywhere: 'none' with no layer above it (stairs up) or
   below it (stairs down, on the ground), 'shut' when that layer has wall or empty space where it comes out (its own
   cell or the one past it). */
export function stairState(def: MapDef, l: number, x: number, y: number): StairState {
  const s = stairOf(rowsOn(def, l)?.[y]?.[x]);
  if (!s) return 'ok';
  const t = l + s.to;
  const there = t >= 0 ? rowsOn(def, t) : undefined;
  if (!there) return 'none';
  return openAt(there, x, y) && openAt(there, x + s.d[0], y + s.d[1]) ? 'ok' : 'shut';
}
/* every stair on layer l (up or down) and how it's doing */
let stairList: string[] | null = null;
const stairChars = () => (stairList ??= [...Object.keys(STAIR_DIR), ...Object.keys(STAIR_DOWN_DIR)]);
export function stairsOn(def: MapDef, l: number): { x: number; y: number; down: boolean; state: StairState }[] {
  const tiles = rowsOn(def, l) ?? [];
  const out: { x: number; y: number; down: boolean; state: StairState }[] = [];
  /* (rows without a stair skipped at once: the editor asks after every edit, and a big map has hundreds of rows) */
  const any = stairChars();
  tiles.forEach((row, y) => {
    let hit = false;
    for (const c of any) if (row.includes(c)) { hit = true; break; }
    if (!hit) return;
    for (let x = 0; x < row.length; x++) {
      const s = stairOf(row[x]);
      if (s) out.push({ x, y, down: s.to < 0, state: stairState(def, l, x, y) });
    }
  });
  return out;
}
/* The landing of the stair at (x, y) on layer l laid as floor on the layer it leads to (above, or below for stairs
   down), only where that layer has wall or empty space (what's built there stays). The map itself, not a view. */
export function openLanding(def: MapDef, l: number, x: number, y: number): MapDef {
  const tiles = rowsOn(def, l);
  const s = stairOf(tiles?.[y]?.[x]);
  if (!tiles || !s) return def;
  const t = l + s.to;
  const there = t >= 0 ? rowsOn(def, t) : undefined;
  if (!there) return def;
  const rows = there.map((r) => [...r]);
  let changed = false;
  for (const [cx, cy] of [[x, y] as [number, number], ...stairLanding(def, x, y, tiles[y][x])]) {
    const c = rows[cy]?.[cx];
    if (c === '#' || c === ' ') {
      rows[cy][cx] = '.';
      changed = true;
    }
  }
  if (!changed) return def;
  const out = rows.map((r) => r.join(''));
  if (t === 0) return { ...def, tiles: out };
  const layers = def.layers!.slice();
  layers[t - 1] = { ...layers[t - 1], tiles: out };
  return { ...def, layers };
}
