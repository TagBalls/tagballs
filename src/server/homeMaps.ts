import { DRAFT_QUALITY } from '../shared/mapQuality';
import { HOME_MAPS_SHOWN, pickHomeMaps, type HomeMapTier, type HomeMaps } from '../shared/homeMaps';
import type { Db } from './db';
import { cards, type SearchCtx } from './mapSearch';
import { ensureCatalog } from './mapScores';

const DAY = 864e5;
const KEEP_MS = 10 * 60_000;
/* rows read per tier: enough that a few hidden maps don't leave the row short */
const READ = 12;

const COMMUNITY = `r.visibility = 'public' AND ((r.builtin = 0 AND r.quality >= ${DRAFT_QUALITY}) OR (r.builtin = 1 AND r.imported = 1))`;

/* each tier's ids, best first (with the month's play counts) */
function tierIds(db: Db, tier: HomeMapTier, hidden: Set<string>, now = Date.now()): { id: string; n?: number }[] {
  const sql = db.sql;
  let rows: { id: string; n?: number }[];
  if (tier === 'week') rows = sql.all<{ id: string }>(`SELECT r.id FROM map_rank r WHERE ${COMMUNITY} AND r.week > 0 ORDER BY r.week DESC, r.plays DESC, r.rid DESC LIMIT ?`, READ);
  else if (tier === 'month') {
    rows = sql.all<{ id: string; n: number }>(
      `SELECT g.map_id id, COUNT(*) n FROM games g JOIN map_rank r ON r.id = g.map_id WHERE g.ended >= ? AND ${COMMUNITY}
       GROUP BY g.map_id ORDER BY n DESC, MAX(r.rid) DESC LIMIT ?`,
      now - 30 * DAY, READ,
    );
  } else if (tier === 'all') rows = sql.all<{ id: string }>(`SELECT r.id FROM map_rank r WHERE ${COMMUNITY} AND r.plays > 0 ORDER BY r.plays DESC, r.rid DESC LIMIT ?`, READ);
  else if (tier === 'picks') rows = sql.all<{ id: string }>("SELECT r.id FROM map_rank r WHERE r.visibility = 'public' AND r.picked IS NOT NULL ORDER BY r.picked DESC, r.rid DESC LIMIT ?", READ);
  else rows = sql.all<{ id: string }>("SELECT r.id FROM map_rank r WHERE r.visibility = 'public' AND r.builtin = 1 AND r.imported = 0 ORDER BY r.plays DESC, r.rid DESC LIMIT ?", READ);
  return rows.filter((r) => !hidden.has(r.id));
}

/* the answer, worked out now */
function homeMapsNow(db: Db, ctx: SearchCtx, now = Date.now()): HomeMaps {
  /* (an empty map_rank read as an empty row, kept 10 minutes here and 5 at the edge) */
  ensureCatalog(db, now);
  const recent = new Map<string, number>();
  const { tier, maps: ids } = pickHomeMaps((t) => {
    const rows = tierIds(db, t, ctx.hidden, now);
    if (t === 'month') for (const r of rows) recent.set(r.id, r.n ?? 0);
    return rows.map((r) => r.id);
  }, HOME_MAPS_SHOWN);
  const maps = cards(db, { ...ctx, userId: null, now }, ids).map((m) => (tier === 'month' ? { ...m, recent: recent.get(m.id) ?? 0 } : m));
  return { tier, maps, at: now };
}

let kept: { db: Db; at: number; out: HomeMaps } | null = null;
/* the answer, from memory while it's young */
export function homeMaps(db: Db, ctx: () => SearchCtx, now = Date.now()): HomeMaps {
  if (kept && kept.db === db && now - kept.at < KEEP_MS) return kept.out;
  const out = homeMapsNow(db, ctx(), now);
  kept = { db, at: now, out };
  return out;
}
