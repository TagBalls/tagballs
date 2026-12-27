import { PLACE_LISTS, PLACE_MAX, earnsBadge, type MapListStats, type PlaceList, type Places } from '../shared/mapStats';
import { DRAFT_QUALITY } from '../shared/mapQuality';
import type { Db } from './db';
import { IN_JSON, jsonList } from './sqlChunks';
import { indexVersion } from './mapIndex';
import { hotFloor, hotNow } from './mapScores';

/* ---------- places and badges ---------- */

/* each list's order, as mapSearch.ts ORDERS has it, and the rule that puts a map in it */
const LIST_SQL: Record<PlaceList, { where: string; order: string }> = {
  pop: { where: 'r.trend IS NOT NULL', order: 'r.trend DESC, r.plays DESC, r.rid DESC' },
  hot: { where: 'r.hot >= ?', order: 'r.hot DESC, r.plays DESC, r.rid DESC' },
  top: { where: 'r.top IS NOT NULL', order: 'r.top DESC, r.plays DESC, r.rid DESC' },
};
interface PlaceSet { places: Map<string, Places>; badges: Map<string, Places> }
let kept: { sql: object; key: string; at: number; set: PlaceSet } | null = null;
const KEEP_MS = 60_000;

function placesNow(db: Db, hidden: Set<string>, now = Date.now()): PlaceSet {
  const places = new Map<string, Places>(), badges = new Map<string, Places>();
  const hid = hidden.size ? ` AND r.id NOT IN ${IN_JSON}` : '';
  for (const list of PLACE_LISTS) {
    const q = LIST_SQL[list];
    const args: unknown[] = [DRAFT_QUALITY, ...(list === 'hot' ? [hotFloor(now)] : []), ...(hidden.size ? [jsonList([...hidden])] : [])];
    const rows = db.sql.all<{ id: string; week: number; rated: number }>(
      `SELECT r.id, r.week, r.up + r.down + r.meh rated FROM map_rank r WHERE r.visibility = 'public' AND r.quality >= ? AND ${q.where}${hid} ORDER BY ${q.order} LIMIT ${PLACE_MAX}`,
      ...args,
    );
    rows.forEach((r, i) => {
      const p = places.get(r.id) ?? {};
      p[list] = i + 1;
      places.set(r.id, p);
      if (earnsBadge(list, i + 1, r)) {
        const b = badges.get(r.id) ?? {};
        b[list] = i + 1;
        badges.set(r.id, b);
      }
    });
  }
  return { places, badges };
}

/* the places, from memory while the index hasn't moved (and a minute at most: Hot's floor moves with time) */
export function placesOf(db: Db, hidden: Set<string>, now = Date.now()): PlaceSet {
  const key = `${indexVersion()}|${[...hidden].sort().join(',')}`;
  if (kept && kept.sql === db.sql && kept.key === key && now - kept.at < KEEP_MS && now >= kept.at) return kept.set;
  const set = placesNow(db, hidden, now);
  kept = { sql: db.sql, key, at: now, set };
  return set;
}

/* ---------- a card's numbers ---------- */

/* the map_rank columns a card's numbers come from (mapSearch.ts reads them with the card's other columns) */
export const STATS_COLS = 'prev, players, hot, trend IS NOT NULL rising, top IS NOT NULL toprated';
export interface StatsRow { prev: number | null; players: number | null; hot: number | null; rising: number | null; toprated: number | null }

export function listStatsOf(id: string, r: StatsRow | undefined, set: PlaceSet | null, now = Date.now()): MapListStats {
  const out: MapListStats = {};
  if (!r) return out;
  if (r.prev) out.prev = r.prev;
  if (r.players) out.players = r.players;
  /* (one decimal, never rounded up; under 1, two significant digits: the order is by heat, so an old map's tiny heat
     still shows, as a number that says so) */
  const h = hotNow(r.hot ?? null, now);
  const heat = h >= 1 ? Math.floor(h * 10) / 10 : Number(h.toPrecision(2));
  if (heat > 0) out.heat = heat;
  if (r.rising) out.rising = true;
  if (r.toprated) out.topRated = true;
  const b = set?.badges.get(id);
  if (b) out.badges = b;
  return out;
}
