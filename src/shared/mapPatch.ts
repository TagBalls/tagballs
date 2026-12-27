/* Changes to a map, small enough to send on every edit: for live co-editing (src/server/cowork.ts and the editor).
 A patch sets single tiles, or replaces every row (a resize), and replaces whole fields (links, portals, name...).
 Everyone applies the same patches in the server's order, so every copy ends up the same. */
import type { MapDef } from './map';

/* the fields that are shared while editing together (id, author and source stay each person's own) */
const SYNC_FIELDS = ['name', 'mode', 'gravity', 'description', 'links', 'portals', 'oneWay', 'portalRest', 'portalRoute', 'tileRest', 'puPick', 'puPickAll', 'puRotate', 'buttonHold', 'buttonHoldAll', 'spawnOpts', 'spawnAll', 'portalRestAll', 'spawnZones', 'scoreIn', 'checkpoints', 'checkpointPick', 'holdWin', 'tags', 'gravityStyle', 'wallJump', 'jumps', 'padInstant', 'oneWayWeight', 'holes', 'wallMat', 'shapes', 'drawn', 'wallStyle', 'conveyorSpeed', 'tileTeam', 'bumperKick', 'signs', 'tether', 'sling', 'pieceOpts', 'layers', 'objects', 'traps', 'tracks', 'contraptions', 'race', 'tilt', 'mini', 'marks', 'art', 'jump', 'boost', 'terrain', 'abilities', 'game', 'collisions', 'tagging', 'stomp', 'puMystery', 'powerups', 'puReroll', 'minimap', 'chatBubbles', 'timedRuns', 'script'] as const;
type SyncField = (typeof SYNC_FIELDS)[number];

export interface MapPatch {
  /* single tiles: [x, y, char] */
  tiles?: [number, number, string][];
  /* every row, replacing the old ones (a resize, or too many changes to list) */
  rows?: string[];
  /* with rows: how many tiles the old content moved right and down (rows or columns added on the left or top), so
     edits made at the same time can be moved with it (shared/mapOps.ts) */
  shift?: [number, number];
  /* whole fields; null clears one */
  set?: Partial<Record<SyncField, unknown>>;
  /* multi-layer maps: single tiles on layer 1 and up, [layer, x, y, char] (when the layers are otherwise the same;
     anything else about them, or their size, sends the whole `layers` field) */
  lt?: [number, number, number, string][];
}

/* the layers alike but for their tiles: same count, kinds, names, settings and sizes */
function sameButTiles(a: MapDef['layers'], b: MapDef['layers']) {
  if (!a || !b || a.length !== b.length) return false;
  return a.every((la, i) => {
    const lb = b[i];
    if (!lb || la.tiles.length !== lb.tiles.length || la.tiles.some((r, y) => r.length !== lb.tiles[y]?.length)) return false;
    const { tiles: _a, ...ra } = la, { tiles: _b, ...rb } = lb;
    return same(ra, rb);
  });
}

/* past this many changed tiles, send the rows instead. Kept high: a rows patch on a map of the same size would undo
   anyone else's edits made at the same time, while single tiles merge (shared/mapOps.ts). */
const MAX_TILES = 150_000;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/* What changed from a to b, or null if nothing did. */
export function diffMap(a: MapDef, b: MapDef): MapPatch | null {
  const p: MapPatch = {};
  if (a.tiles !== b.tiles) {
    const sameShape = a.tiles.length === b.tiles.length && a.tiles.every((r, y) => r.length === b.tiles[y].length);
    if (!sameShape) p.rows = b.tiles.slice();
    else {
      const t: [number, number, string][] = [];
      for (let y = 0; y < b.tiles.length && t.length <= MAX_TILES; y++) {
        const ra = a.tiles[y], rb = b.tiles[y];
        if (ra === rb) continue;
        for (let x = 0; x < rb.length; x++) if (ra[x] !== rb[x]) t.push([x, y, rb[x]]);
      }
      if (t.length > MAX_TILES) p.rows = b.tiles.slice();
      else if (t.length) p.tiles = t;
    }
  }
  for (const f of SYNC_FIELDS) {
    if (f === 'layers') continue;
    if (!same(a[f], b[f])) (p.set ??= {})[f] = b[f] === undefined ? null : b[f];
  }
  if (a.layers !== b.layers) {
    /* layer tiles one by one, so two people on different tiles of a layer both keep theirs */
    if (sameButTiles(a.layers, b.layers)) {
      const t: [number, number, number, string][] = [];
      b.layers!.forEach((lb, i) => {
        const la = a.layers![i];
        if (la.tiles === lb.tiles) return;
        for (let y = 0; y < lb.tiles.length && t.length <= MAX_TILES; y++) {
          const ra = la.tiles[y], rb = lb.tiles[y];
          if (ra !== rb) for (let x = 0; x < rb.length; x++) if (ra[x] !== rb[x]) t.push([i + 1, x, y, rb[x]]);
        }
      });
      if (t.length > MAX_TILES) (p.set ??= {}).layers = b.layers;
      else if (t.length) p.lt = t;
    } else if (!same(a.layers, b.layers)) (p.set ??= {}).layers = b.layers === undefined ? null : b.layers;
  }
  return p.tiles || p.rows || p.set || p.lt ? p : null;
}

/* A new map with the patch applied (the old one is left as it was). Tiles outside the map are skipped. */
export function applyPatch(def: MapDef, p: MapPatch): MapDef {
  const next: MapDef = { ...def };
  if (p.rows) next.tiles = p.rows.slice();
  else if (p.tiles?.length) {
    const rows = def.tiles.slice();
    const byRow = new Map<number, [number, string][]>();
    for (const [x, y, c] of p.tiles) {
      if (y < 0 || y >= rows.length || x < 0 || x >= rows[y].length || typeof c !== 'string' || c.length !== 1) continue;
      const l = byRow.get(y) ?? [];
      l.push([x, c]);
      byRow.set(y, l);
    }
    for (const [y, cells] of byRow) {
      const chars = rows[y].split('');
      for (const [x, c] of cells) chars[x] = c;
      rows[y] = chars.join('');
    }
    next.tiles = rows;
  }
  if (p.set) {
    for (const f of SYNC_FIELDS) {
      if (!(f in p.set)) continue;
      const v = p.set[f];
      if (v === null || v === undefined) delete (next as unknown as Record<string, unknown>)[f];
      else (next as unknown as Record<string, unknown>)[f] = v;
    }
  }
  if (p.lt?.length && Array.isArray(next.layers)) {
    const layers = next.layers.slice();
    for (const [l, x, y, c] of p.lt) {
      const L = layers[l - 1];
      if (!L || !Number.isInteger(x) || y < 0 || y >= L.tiles.length || x < 0 || x >= L.tiles[y].length || typeof c !== 'string' || c.length !== 1) continue;
      if (L === next.layers[l - 1]) layers[l - 1] = { ...L, tiles: L.tiles.slice() };
      const rows = layers[l - 1].tiles;
      rows[y] = rows[y].slice(0, x) + c + rows[y].slice(x + 1);
    }
    next.layers = layers;
  }
  return next;
}

/* A rough size check before trusting a patch from the network. */
export function patchOk(p: unknown): p is MapPatch {
  if (!p || typeof p !== 'object') return false;
  const q = p as MapPatch;
  if (q.tiles && (!Array.isArray(q.tiles) || q.tiles.length > 200_000)) return false;
  if (q.lt && (!Array.isArray(q.lt) || q.lt.length > 200_000 || q.lt.some((t) => !Array.isArray(t) || t.length !== 4))) return false;
  if (q.rows && (!Array.isArray(q.rows) || q.rows.length > 1000 || q.rows.some((r) => typeof r !== 'string' || r.length > 1000))) return false;
  if (q.set && typeof q.set !== 'object') return false;
  if (q.shift !== undefined && (!Array.isArray(q.shift) || q.shift.length !== 2 || !q.shift.every((n) => Number.isInteger(n) && Math.abs(n) <= 1000))) return false;
  return true;
}
