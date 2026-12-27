import type { MapDef } from '../shared/map';
import { BUILTIN_BY_ID } from '../shared/maps';
import { COURSE_PACK, RETIRED_COURSES, courseLevel } from '../shared/maps/courses';
import { COURSE_PAGE, COURSE_SORTS, COURSE_TABS, SKIP_MAX, type CourseExtra, type CourseLevel, type CourseSort, type CourseTab } from '../shared/courses';
import { timedOf } from '../shared/runs';
import { featuredCourse } from './featuredCourse';
import type { Db } from './db';
import { IN_JSON, chunkedAll, jsonList } from './sqlChunks';
import { MAP_ROWS_TAG } from './hotCache';
import { runsSchema } from './runs';
import { courseSchema } from './courseClears';
import { clearFirstSchema } from './clearFirst';
import { recordsSchema } from './courseRecords';
import { searchCatalog, type SearchCtx, type SearchOpts } from './mapSearch';
import { lazyList, once } from '../shared/maps/lazy';

interface CourseOpts { tab: CourseTab; sort: CourseSort; q: string; page: number; skip: string[]; level: CourseLevel | null }

/* (made on first use, as the built-in maps they read: shared/maps/lazy.ts) */
const packMap = once(() => new Map(COURSE_PACK.map((c) => [c.def.id, c])));
const packOf = (id: string) => packMap().get(id);
const ID_RE = /^[\w.-]{1,80}$/;
/* the built-in maps with a level, Easy first, and each level's own (retired courses left out: never on the page) */
const RETIRED = [...RETIRED_COURSES];
const RATED: { id: string; level: CourseLevel }[] = lazyList(() => Object.keys(BUILTIN_BY_ID)
  .filter((id) => !RETIRED_COURSES.has(id))
  .map((id) => ({ id, level: courseLevel(id) }))
  .filter((x): x is { id: string; level: CourseLevel } => x.level !== undefined)
  .sort((a, b) => a.level - b.level));
const RATED_IDS: string[] = lazyList(() => RATED.map((x) => x.id));
const level = once(() => new Map(RATED.map((x) => [x.id, x.level])));
const AT_LEVEL = (l: CourseLevel) => RATED.filter((x) => x.level === l).map((x) => x.id);

function courseOpts(p: URLSearchParams): CourseOpts | string {
  const tab = (p.get('tab') || 'all') as CourseTab;
  if (!COURSE_TABS.includes(tab)) return 'Unknown tab.';
  const sort = (p.get('sort') || 'level') as CourseSort;
  if (!COURSE_SORTS.includes(sort)) return 'Unknown sort.';
  const page = Math.max(1, Math.min(500, Math.floor(Number(p.get('page'))) || 1));
  const skip = [...new Set((p.get('skip') ?? '').split(',').filter((s) => ID_RE.test(s)))].slice(0, SKIP_MAX);
  /* (the name only: the Maps search's operators stay the Maps page's) */
  const q = (p.get('q') ?? '').replace(/[:"()-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const lv = p.get('level');
  if (lv !== null && !/^[1-5]$/.test(lv)) return 'Unknown level.';
  return { tab, sort, q, page, skip, level: lv === null ? null : (Number(lv) as CourseLevel) };
}

/* the search the page asks for: its tab, order and the picker's own rules */
function courseSearch(o: CourseOpts, userId: number | null): SearchOpts {
  const filter = o.tab === 'builtin' || o.tab === 'community' || o.tab === 'favs' ? o.tab : 'all';
  /* (level: by games played, the lead puts the rated ones first in level order) */
  const sort = o.tab === 'new' ? 'new' : o.tab === 'popular' ? 'plays' : o.sort === 'popular' || o.sort === 'level' ? 'plays' : o.sort;
  const extra: { where: string; args: unknown[] }[] = [{ where: "r.mode NOT IN ('mini', 'hang')", args: [] }];
  /* (retired built-in courses: shared/maps/courses.ts RETIRED_COURSES; still loadable by id) */
  if (RETIRED.length) extra.push({ where: `r.id NOT IN ${IN_JSON}`, args: [jsonList(RETIRED)] });
  if (o.level !== null) extra.push({ where: `r.id IN ${IN_JSON}`, args: [jsonList(AT_LEVEL(o.level))] });
  if (o.tab === 'todo') {
    /* (marked as yours, so the search never keeps these counts for anyone else: mapSearch.ts countRows) */
    if (userId !== null) extra.push({ where: "/*you*/ NOT EXISTS (SELECT 1 FROM run_times t WHERE t.map_id = r.id AND t.period = 'all' AND t.size = 1 AND t.team = ?)", args: [String(userId)] });
    if (o.skip.length) extra.push({ where: `/*you*/ r.id NOT IN ${IN_JSON}`, args: [jsonList(o.skip)] });
  }
  if (o.tab === 'uncleared') {
    extra.push({ where: "r.mode <> 'race' AND (r.builtin = 1 OR EXISTS (SELECT 1 FROM maker_label l WHERE l.map_id = r.id)) AND NOT EXISTS (SELECT 1 FROM rec_board b WHERE b.map_id = r.id AND b.cleared = 1) AND (EXISTS (SELECT 1 FROM rec_board b WHERE b.map_id = r.id) OR NOT EXISTS (SELECT 1 FROM run_clears c WHERE c.map_id = r.id AND c.size = 1 AND c.removed = 0 AND c.team IS NOT CAST(r.author_id AS TEXT) AND NOT EXISTS (SELECT 1 FROM rec_owner o WHERE o.map_id = r.id AND CAST(o.user_id AS TEXT) = c.team)))", args: [] });
  }
  const lead = levelOrdered(o) ? { ids: RATED_IDS, rank: (id: string) => level().get(id) ?? 9 } : undefined;
  return { q: o.q, sort, dir: null, filter, mode: 'gravity', limit: COURSE_PAGE, offset: (o.page - 1) * COURSE_PAGE, view: null, extra, lead };
}

/* Easy first: the rated courses in level order, then the rest by games played (see the top; Community has none) */
const levelOrdered = (o: CourseOpts) => o.sort === 'level' && o.tab !== 'new' && o.tab !== 'popular' && o.tab !== 'community' && o.level === null;

/* the page's own numbers: each map's solo finishers and your best (one statement per 100 maps) */
function courseNumbers(db: Db, ids: string[], userId: number | null): Map<string, { fin: number; best?: number }> {
  const out = new Map<string, { fin: number; best?: number }>();
  if (!ids.length) return out;
  runsSchema(db.sql);
  courseSchema(db.sql);
  /* finishers: courseClears.ts keeps each map version's all-time rows per 4096-tick block (at most 9 a version), so
     this never reads the runs themselves */
  for (const r of chunkedAll<{ map_id: string; fin: number }>(db.sql, ids, (q) => `SELECT map_id, SUM(n) fin FROM run_rank_c WHERE map_id IN ${q} AND size = 1 GROUP BY map_id`)) {
    out.set(r.map_id, { fin: Math.max(0, r.fin) });
  }
  /* your best: one primary key probe a map */
  if (userId !== null) {
    for (const r of chunkedAll<{ map_id: string; ticks: number }>(db.sql, ids, (q) => `SELECT map_id, ticks FROM run_times WHERE map_id IN ${q} AND period = 'all' AND size = 1 AND team = ?`, { after: [String(userId)] })) {
      out.set(r.map_id, { fin: out.get(r.map_id)?.fin ?? 1, best: r.ticks });
    }
  }
  return out;
}

function courseList(db: Db, ctx: SearchCtx, o: CourseOpts) {
  if (o.tab === 'favs' && ctx.userId === null) return { courses: [], total: 0, next: null, featured: featuredCourse(db) };
  runsSchema(db.sql);
  if (o.tab === 'uncleared') {
    courseSchema(db.sql);
    clearFirstSchema(db.sql);
    recordsSchema(db.sql);
  }
  const r = searchCatalog(db, ctx, courseSearch(o, ctx.userId));
  const maps = r.maps as (MapDef & { id: string })[];
  const nums = courseNumbers(db, maps.map((m) => m.id), ctx.userId);
  const courses = maps.map((m) => {
    const timed = !!timedOf(m);
    const n = nums.get(m.id);
    const pack = packOf(m.id);
    const level = courseLevel(m.id);
    const extra: CourseExtra = {
      timed,
      ...(timed ? { fin: n?.fin ?? 0 } : {}),
      ...(timed && n?.best !== undefined ? { best: n.best } : {}),
      ...(pack ? { length: pack.length, par: pack.par, idea: pack.idea } : {}),
      ...(level !== undefined ? { level } : {}),
    };
    return { ...m, ...extra };
  });
  return { courses, total: r.total, next: r.next ? String(o.page + 1) : null, featured: featuredCourse(db) };
}

/* the route: a guest's page without skip is the same for everyone, kept 30 s */
export function courseListRoute(db: Db, ctx: SearchCtx, url: URL): { status: number; body: string } {
  const o = courseOpts(url.searchParams);
  if (typeof o === 'string') return { status: 400, body: JSON.stringify({ error: o }) };
  const make = () => JSON.stringify(courseList(db, ctx, o));
  if (ctx.userId === null && !o.skip.length && db.hot) return { status: 200, body: db.hot.get(`courses:${o.tab}:${o.sort}:${o.level ?? 0}:${o.page}:${o.q.toLowerCase()}`, 30_000, make, [MAP_ROWS_TAG]) };
  return { status: 200, body: make() };
}
