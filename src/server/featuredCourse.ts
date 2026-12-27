/* The featured course (pages/Courses.tsx, Home's Gravity card: ui/keyModes.tsx). Its own file, with no server imports
   but the SQL helpers, so the online answer (social.ts) can carry it without pulling in the map search. */
import { BUILTIN_BY_ID, rotationFor } from '../shared/maps';
import { FEATURED_FALLBACK, pickFeatured, type FeaturedCourse } from '../shared/courses';
import { timedOf, weekKey } from '../shared/runs';
import type { Db } from './db';
import { chunkedAll } from './sqlChunks';

/* The featured course (shared/courses.ts pickFeatured): of the gravity line's first-party timed courses, the one with the
   most solo finishers this week (run_times' week rows: a primary key range a map), else the pack's first. Kept 10
   minutes, so Home's online answer (social.ts onlineCounts) and the picker's list cost one small read at most that often. */
const FEATURED_TTL = 600_000;
let featured: { at: number; db: Db; c: FeaturedCourse } | null = null;
export function featuredCourse(db: Db, now = Date.now()): FeaturedCourse {
  if (featured && featured.db === db && now - featured.at < FEATURED_TTL) return featured.c;
  const ids = rotationFor('gravity').filter((id) => BUILTIN_BY_ID[id] && timedOf(BUILTIN_BY_ID[id]));
  const counts: Record<string, number> = {};
  try {
    for (const r of chunkedAll<{ map_id: string; n: number }>(db.sql, ids, (q) => `SELECT map_id, COUNT(*) n FROM run_times WHERE map_id IN ${q} AND period = ? AND size = 1 AND held = 0 GROUP BY map_id`, { after: [weekKey(now)] })) counts[r.map_id] = r.n;
  } catch {
    /* (no run_times yet: a World that never saved a run) */
  }
  const id = pickFeatured(ids, counts);
  const c = id && BUILTIN_BY_ID[id] ? { id, name: BUILTIN_BY_ID[id].name } : FEATURED_FALLBACK;
  featured = { at: now, db, c };
  return c;
}
