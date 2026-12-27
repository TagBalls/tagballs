/* Multi-layer maps: stacked floors (bridges, tunnels, more stories) and parallel planes. Shared by the server,
 prediction, the editor and bots.

 A map's ground is MapDef.tiles; MapDef.layers adds up to MAX_LAYERS - 1 more, each a grid the ground's size with its
 own per-tile settings (map.ts LAYER_FIELDS). Layer n is collision floor n (layers.ts): a ball on floor n meets only
 floor n's walls, pieces and tiles, and only balls on floor n. parseMap parses each layer on its own (ParsedMap.layers,
 one view per layer sharing one feature list, each feature tagged with its layer) and joins buttons and portals
 across layers ([x, y, layer] cells).

 Kinds only change how a layer looks: a 'floor' sits over the layer below (from below it is a faded roof where it
 has floor, from above the floors below show dimmed through its open air: wall cells with no floor next to them), a
 'plane' is a parallel play area you only see from inside (balls on other planes show as a faint shimmer).

 Getting between layers:
   - Stairs (} { ! ;) on layer n rise toward their arrow. A ball on layer n whose center crosses the stair cell's
     middle line going that way moves to layer n + 1; a ball on layer n + 1 crossing it back the other way moves down
     to n. It is decided from where the ball was before the step and after it (stepWorld), so a fast ball can't skip it.
   - Portals with a third number in their cells send you to that layer.
 A change of layer only happens where the whole ball fits on the layer it goes to (fitsOn); otherwise it stays. */
import { BUMPER_KICKS, CONVEYOR_SPEEDS, LEGEND, MAX_LAYERS, charAt, cleanHoles, cleanPresets, cleanSigns, cleanTileTeam, cleanWallMat, fitLayerRows, isSolidChar, layerLabel, type MapDef, type MapLayer, type ParsedMap } from './map';
import { cleanPieceOpts } from './simData/pieces';
import { cleanTraps } from './traps';
import { cleanDrawn, cleanShapes, cleanWallStyle } from './wallShapes';

export { layerLabel };
export const STAIR_DIR: Record<string, readonly [number, number]> = { '}': [1, 0], '{': [-1, 0], '!': [0, -1], ';': [0, 1] };
export const isStairChar = (c: string | undefined) => c !== undefined && STAIR_DIR[c] !== undefined;
/* stairs down, placed on an upper layer: crossing one its way goes down a layer, back across it up again */
export const STAIR_DOWN_DIR: Record<string, readonly [number, number]> = { '»': [1, 0], '«': [-1, 0], '¯': [0, -1], '¸': [0, 1] };
export const isStairDownChar = (c: string | undefined) => c !== undefined && STAIR_DOWN_DIR[c] !== undefined;

export const layerKind = (def: Pick<MapDef, 'layers'>, l: number): 'floor' | 'plane' => (l ? def.layers?.[l - 1]?.kind ?? 'floor' : 'floor');
/* the tiles of layer l (the ground's are the map's own) */
export const layerTiles = (def: Pick<MapDef, 'tiles' | 'layers'>, l: number): string[] => (l ? def.layers?.[l - 1]?.tiles ?? [] : def.tiles);
export const isLayered = (m: Pick<ParsedMap, 'layers'>) => !!m.layers && m.layers.length > 1;
/* a parsed map's view of layer l: its grid, byCell, walls and pieces (the map itself for the ground or a map with one) */
export const layerView = (m: ParsedMap, l: number): ParsedMap => (l && m.layers?.[l]) || m;
export const isPlaneLayer = (m: Pick<ParsedMap, 'planes'>, l: number) => (((m.planes ?? 0) >> l) & 1) === 1;

/* A wall cell on a stacked floor above the ground with no floor of its own next to it is open air: nothing drawn,
   the floors below show through (it still stops balls on that floor). Railings (walls beside floor) are drawn. */
export function isOpenAir(v: Pick<ParsedMap, 'grid' | 'w' | 'h'>, x: number, y: number) {
  if (!isSolidChar(charAt(v, x, y))) return false;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const c = charAt(v, x + dx, y + dy);
    if (!isSolidChar(c)) return false;
  }
  return true;
}

/* ---------- stairs ---------- */

export interface Stair { x: number; y: number; dx: number; dy: number; l: number }
/* Every stair with a layer to lead to, as a way up from layer l to l + 1 (dx, dy: the way up). A stair down on layer n
   is listed as the stair up from n - 1 facing the other way: the same crossing, so physics, prediction and bots
   treat both alike. */
export function stairsOf(m: ParsedMap): Stair[] {
  const views = m.layers ?? [m];
  const out: Stair[] = [];
  for (let l = 0; l < views.length; l++) {
    const v = views[l];
    for (let y = 0; y < v.h; y++) for (let x = 0; x < v.w; x++) {
      const d = l + 1 < views.length ? STAIR_DIR[v.grid[y][x]] : undefined;
      if (d) out.push({ x, y, dx: d[0], dy: d[1], l });
      const dn = l > 0 ? STAIR_DOWN_DIR[v.grid[y][x]] : undefined;
      if (dn) out.push({ x, y, dx: -dn[0], dy: -dn[1], l: l - 1 });
    }
  }
  return out;
}

/* The other end of each stair, on layer l: where a stair up from the layer below comes out (crossing back here goes
   down: down true) and where a stair down from the layer above lands (crossing back goes up). d is the way back.
   Only where layer l is open. Drawn as the top (or foot) of the stairs, so the way back can be seen. rows(l): a layer's
   rows ([y][x]: a parsed grid or saved tiles), or nothing past the last layer. */
export interface StairEnd { x: number; y: number; d: readonly [number, number]; down: boolean }
export function stairEnds(rows: (l: number) => ArrayLike<ArrayLike<string>> | undefined, l: number): StairEnd[] {
  const here = rows(l);
  if (!here) return [];
  const out: StairEnd[] = [];
  const open = (x: number, y: number) => {
    const c = here[y]?.[x];
    return c !== undefined && c !== ' ' && !isSolidChar(c) && !STAIR_DIR[c] && !STAIR_DOWN_DIR[c];
  };
  const scan = (other: ArrayLike<ArrayLike<string>> | undefined, dirs: Record<string, readonly [number, number]>, down: boolean) => {
    if (!other) return;
    for (let y = 0; y < other.length; y++) {
      const row = other[y];
      for (let x = 0; x < row.length; x++) {
        const d = dirs[row[x]];
        if (d && open(x, y)) out.push({ x, y, d: [-d[0], -d[1]], down });
      }
    }
  };
  if (l > 0) scan(rows(l - 1), STAIR_DIR, true);
  scan(rows(l + 1), STAIR_DOWN_DIR, false);
  return out;
}

/* the wall a stair puts up: on floor l, from a to b (its back edge) */
export interface StairWall { l: number; a: [number, number]; b: [number, number] }
export function stairWalls(stairs: readonly Stair[], m: ParsedMap): StairWall[] {
  const out: StairWall[] = [];
  for (const s of stairs) {
    if (isPlaneLayer(m, s.l) || isPlaneLayer(m, s.l + 1)) continue;
    /* the back edge: half a tile on from the middle along the way up, the cell's whole width across */
    const ex = -s.dy, ey = s.dx;
    const bx = s.x + 0.5 + s.dx * 0.5, by = s.y + 0.5 + s.dy * 0.5;
    out.push({ l: s.l, a: [bx - ex * 0.5, by - ey * 0.5], b: [bx + ex * 0.5, by + ey * 0.5] });
  }
  return out;
}

/* ---------- saving ---------- */

const KNOWN = new Set([...Object.keys(LEGEND), ' ']);
/* MapDef.layers as saved: up to MAX_LAYERS - 1 layers the ground's size, known tiles only (others become floor), a
   short plain name, and each layer's per-tile settings cleaned as the ground's are. */
export function cleanLayers(v: unknown, ground: string[]): MapLayer[] | undefined {
  if (!Array.isArray(v) || !v.length) return undefined;
  const h = ground.length, w = Math.max(0, ...ground.map((r) => r.length));
  const out: MapLayer[] = [];
  for (const raw of v.slice(0, MAX_LAYERS - 1)) {
    if (!raw || typeof raw !== 'object') continue;
    const L = raw as Record<string, unknown>;
    const tiles = fitLayerRows(L.tiles, w, h).map((row) => [...row].map((c) => (KNOWN.has(c) ? c : '.')).join(''));
    const name = typeof L.name === 'string' ? L.name.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24) : '';
    const o: MapLayer = { kind: L.kind === 'plane' ? 'plane' : 'floor', ...(name ? { name } : {}), tiles };
    const set = <K extends keyof MapLayer>(k: K, val: MapLayer[K] | undefined) => { if (val !== undefined) o[k] = val; };
    set('signs', cleanSigns(L.signs));
    set('holes', cleanHoles(L.holes));
    set('conveyorSpeed', cleanPresets(L.conveyorSpeed, CONVEYOR_SPEEDS));
    set('tileTeam', cleanTileTeam(L.tileTeam));
    set('bumperKick', cleanPresets(L.bumperKick, BUMPER_KICKS));
    set('wallMat', cleanWallMat(L.wallMat));
    set('pieceOpts', cleanPieceOpts(L.pieceOpts));
    set('shapes', cleanShapes(L.shapes));
    set('drawn', cleanDrawn(L.drawn, tiles));
    set('wallStyle', cleanWallStyle(L.wallStyle));
    set('traps', cleanTraps(L.traps));
    const rec = (x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, never>) : undefined);
    set('portalRest', rec(L.portalRest));
    set('tileRest', rec(L.tileRest));
    set('puPick', rec(L.puPick));
    set('puRotate', rec(L.puRotate));
    set('buttonHold', rec(L.buttonHold));
    set('spawnOpts', rec(L.spawnOpts));
    out.push(o);
  }
  return out.length ? out : undefined;
}

/* A new layer for the editor, blank: a floor is all open air (wall with no floor beside it: nothing there until you
   lay floor), a plane all floor with no walls (the map's edge stops balls). */
export function newLayer(def: Pick<MapDef, 'tiles'>, kind: 'floor' | 'plane'): MapLayer {
  const h = def.tiles.length, w = Math.max(0, ...def.tiles.map((r) => r.length));
  return { kind, tiles: Array.from({ length: h }, () => (kind === 'floor' ? '#' : '.').repeat(w)) };
}
