import type { MapDef } from './map';

/* tiles a side (the editor's cap too: shared/map.ts MAP_SIDE_MAX; the PNG reader's, shared/png.ts PNG_MAX_SIDE): a
   classic map 3 by 1,500 is the longest that plays; the area limit below bounds the cost, not the side */
export const MAP_SIDE_LIMIT = 2_048;
/* tiles in all, every layer counted: Sirenamap, the largest built-in, is 618,512 */
export const MAP_AREA_LIMIT = 640_000;
/* wall edges (a wall tile's side against open floor): Sirenamap has 10,864, the most of any built-in */
const MAP_EDGES_LIMIT = 24_000;
/* tiles that are a piece of any kind (not floor, wall or empty space: spikes, pads, gates, flags, ...), every layer
   counted: each is a feature the room keeps and checks by its cell (a classic race tower: 13,647, 13,518 of them boosts;
   Sirenamap: 9,173, the most of any built-in). Boosts, bombs and powerups have no bound of their own any more. */
const FEATURES_LIMIT = 16_384;
/* pieces that act on every ball every tick (black and white holes) or change many at once (gates), and bumpers:
   ACTIVE_LIMIT at most (a classic gravity map: 4,548 gates) */
const ACTIVE_LIMIT = 6_144;
/* portals (tiles), and the map's portal pairs, one-way trips, button links and spawn zones (lists): classic maps reach
   568 portals, 532 one-way trips, 565 links and 769 spawn spots */
const PORTALS_LIMIT = 1_024, LIST_LIMIT = 1_024;
/* a map endpoint's body (bytes): Sirenamap's JSON is 606 KB */
export const MAP_BYTES_LIMIT = 2_000_000;

interface Limits {
  side: number;
  area: number;
  edges: number;
  features: number;
  /* boosts, bombs and powerups: base, one more every `per` tiles; null: none of their own */
  pieces: { base: number; per: number } | null;
  active: number;
  portals: number;
  list: number;
}
export const LIMITS: Limits = { side: MAP_SIDE_LIMIT, area: MAP_AREA_LIMIT, edges: MAP_EDGES_LIMIT, features: FEATURES_LIMIT, pieces: null, active: ACTIVE_LIMIT, portals: PORTALS_LIMIT, list: LIST_LIMIT };
/* the limits a room before big-maps holds (maplimits.rs V1), and a public game's pick still does (rotations.rs) */
export const V1: Limits = { side: 1300, area: 640_000, edges: 24_000, features: 9_500, pieces: { base: 160, per: 1500 }, active: 400, portals: 64, list: 128 };
/* V1's boosts, bombs and powerups on a map of `area` tiles */
const piecesLimit = (area: number, lim: Limits = V1) => (lim.pieces ? lim.pieces.base + Math.floor(area / lim.pieces.per) : Infinity);
const n = (v: number) => v.toLocaleString('en-US');
const WALL = new Set(['#', '=', '~', '&', '$', '+', '¦', '£', '¢', '¥', '¿', '©', '7', '9', '1', '3', ' ']);
const PIECE = new Set(['o', 'm', 'n', '@', '%']);
const ACTIVE = new Set(['G', 'w', 'g', 'h', 'j', 'k', 'U', 'I', 'J', 'K', 'O', '+']);

interface MapLimitProblem {
  /* a few plain words for the player */
  msg: string;
  /* hard: refused everywhere, an old map too; soft (a piece count): new uploads refused, old maps load but stay out of
     public rotations */
  hard: boolean;
}

/* The first limit the map is over, or null. Reads the rows as text, never parses them; anything malformed is left to
   validateMap. */
export function mapLimitProblem(def: Pick<MapDef, 'tiles' | 'layers' | 'links' | 'portals' | 'oneWay' | 'spawnZones'> | null | undefined, lim: Limits = LIMITS): MapLimitProblem | null {
  if (!def || !Array.isArray(def.tiles)) return null;
  const views: unknown[] = [def.tiles, ...(Array.isArray(def.layers) ? def.layers.map((l) => (l as { tiles?: unknown })?.tiles) : [])];
  let area = 0;
  for (const t of views) {
    if (!Array.isArray(t)) continue;
    let w = 0;
    for (const r of t) if (typeof r === 'string' && r.length > w) w = r.length;
    if (t.length > lim.side || w > lim.side) return { msg: `That map is too big: ${n(lim.side)} by ${n(lim.side)} at most.`, hard: true };
    area += t.length * w;
  }
  if (area > lim.area) return { msg: `That map is too big: ${n(lim.area)} tiles at most.`, hard: true };
  let edges = 0, pieces = 0, portals = 0, feats = 0, active = 0;
  for (const t of views) {
    if (!Array.isArray(t)) continue;
    const rows = t as unknown[];
    for (let y = 0; y < rows.length; y++) {
      const r = rows[y];
      if (typeof r !== 'string') continue;
      const up = typeof rows[y - 1] === 'string' ? (rows[y - 1] as string) : '', down = typeof rows[y + 1] === 'string' ? (rows[y + 1] as string) : '';
      for (let x = 0; x < r.length; x++) {
        const c = r[x];
        if (WALL.has(c)) {
          /* (a side against open floor: beyond the map's edge is wall) */
          if (x > 0 && !WALL.has(r[x - 1])) edges++;
          if (x + 1 < r.length && !WALL.has(r[x + 1])) edges++;
          if (y > 0 && x < up.length && !WALL.has(up[x])) edges++;
          if (y + 1 < rows.length && x < down.length && !WALL.has(down[x])) edges++;
          continue;
        }
        if (c === '.') continue;
        feats++;
        if (PIECE.has(c)) pieces++;
        else if (c === 'p') portals++;
        else if (ACTIVE.has(c)) active++;
      }
      if (edges > lim.edges) return { msg: `Too many walls: ${n(lim.edges)} wall sides at most.`, hard: true };
      if (feats > lim.features) return { msg: `Too many pieces: ${n(lim.features)} at most.`, hard: true };
    }
  }
  const pl = piecesLimit(area, lim);
  if (pieces > pl) return { msg: `Too many boosts, bombs and powerups: ${n(pl)} at most on a map this size.`, hard: false };
  if (active > lim.active) return { msg: `Too many holes, gates and bumpers: ${n(lim.active)} at most.`, hard: false };
  if (portals > lim.portals) return { msg: `Too many portals: ${n(lim.portals)} at most.`, hard: false };
  for (const [list, what] of [[def.links, 'button links'], [def.portals, 'portal pairs'], [def.oneWay, 'one-way portals'], [def.spawnZones, 'spawn spots']] as const) {
    if (Array.isArray(list) && list.length > lim.list) return { msg: `Too many ${what}: ${n(lim.list)} at most.`, hard: false };
  }
  return null;
}

/* Over the portal limits (portal tiles, or the portal pairs' or one-way trips' lists): the one soft limit the Rust room
   holds as a real bound (each ball checks every portal each tick; 2,000 portals took a 16-ball room to a 52 ms p99 tick,
   and on a game server one slow room slows every room in its process; tsoff8c-94). maplimits.rs portals_over mirrors it. */
export function portalsOver(def: Pick<MapDef, 'tiles' | 'layers' | 'portals' | 'oneWay'> | null | undefined, lim: Limits = LIMITS): boolean {
  if (!def || !Array.isArray(def.tiles)) return false;
  let portals = 0;
  for (const t of [def.tiles, ...(Array.isArray(def.layers) ? def.layers.map((l) => (l as { tiles?: unknown })?.tiles) : [])]) {
    if (!Array.isArray(t)) continue;
    for (const r of t) if (typeof r === 'string') for (const c of r) if (c === 'p') portals++;
  }
  return portals > lim.portals || (Array.isArray(def.portals) && def.portals.length > lim.list) || (Array.isArray(def.oneWay) && def.oneWay.length > lim.list);
}

/* A map over a soft limit (a piece count: a map published before the limits) brought within them: the boosts, bombs
   and powerups, holes, gates and bumpers, and portals past each limit become floor, in reading order (every layer after
   the main one), the lists keep their first LIST_LIMIT, and a portal pair or one-way trip whose tile is gone goes. A map
   over a hard limit is returned as it is (it plays Harbor instead). World's degrade for a game no server plays whole
   (worker.ts placeRustCustom): what plays is stored on the game and the page told. */
export function trimToLimits<T extends Pick<MapDef, 'tiles' | 'layers' | 'links' | 'portals' | 'oneWay' | 'spawnZones'>>(def: T, lim: Limits = LIMITS): T {
  const p = mapLimitProblem(def, lim);
  if (!p || p.hard) return def;
  const views: string[][] = [def.tiles as string[], ...(Array.isArray(def.layers) ? def.layers.map((l) => ((l as { tiles?: string[] })?.tiles ?? [])) : [])];
  let area = 0;
  for (const t of views) area += t.length * Math.max(0, ...t.map((r) => (typeof r === 'string' ? r.length : 0)));
  const pl = piecesLimit(area, lim);
  let pieces = 0, active = 0, portals = 0;
  const gone = new Set<string>();
  const out = views.map((t, l) => t.map((r, y) => {
    if (typeof r !== 'string') return r;
    let s = '';
    for (let x = 0; x < r.length; x++) {
      const c = r[x];
      let keep = true;
      if (PIECE.has(c)) keep = ++pieces <= pl;
      else if (c === 'p') keep = ++portals <= lim.portals;
      else if (ACTIVE.has(c) && !WALL.has(c)) keep = ++active <= lim.active;
      if (!keep && c === 'p') gone.add(`${x},${y},${l}`);
      s += keep ? c : '.';
    }
    return s;
  }));
  const at = (cell: unknown) => (Array.isArray(cell) ? `${cell[0]},${cell[1]},${cell[2] ?? 0}` : '');
  const pairs = (list: unknown) => (Array.isArray(list) ? list.filter((q) => Array.isArray(q) && !gone.has(at(q[0])) && !gone.has(at(q[1]))).slice(0, lim.list) : list);
  const cut = (list: unknown) => (Array.isArray(list) ? list.slice(0, lim.list) : list);
  const next = { ...def, tiles: out[0] } as T;
  if (Array.isArray(def.layers)) (next as { layers?: unknown[] }).layers = def.layers.map((L, i) => (L && typeof L === 'object' ? { ...(L as object), tiles: out[i + 1] } : L));
  for (const [k, v] of [['links', cut(def.links)], ['portals', pairs(def.portals)], ['oneWay', pairs(def.oneWay)], ['spawnZones', cut(def.spawnZones)]] as const) if (v !== undefined) (next as Record<string, unknown>)[k] = v;
  return next;
}
