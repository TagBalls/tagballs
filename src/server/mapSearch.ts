/* GET /api/maps with ?limit=…: search, filter, sort and page the catalog on the server, so the Maps page and the lobby's
   map browser load one page of maps at a time however many there are.

     q        the search, typed operators and all (shared/mapSearch.ts); the Advanced panel writes the same operators
     view     a discovery view: new, hot, trending, top, plays, playsweek, promising (VIEWS). It sets the order and
              keeps only the maps that qualify (mapScores.ts); sort is then ignored
     sort     mapRank.ts's sorts plus match (best match), updated, name and size: the order alone, every map listed
     dir      asc or desc, for the sorts that run both ways (SORT_DIRS); missing = the sort's usual way
     filter   all (default), builtin (official), imported, community, mine or favs
     mode     ctf, nf, rally, gravity or egg, by queue (the lobby's mode buttons); typed mode: works too
     limit    maps per page (1 to 100)
     cursor   from the last page's `next`, or (page - 1) × limit
     recent   1: only the maps of your last games (recentPlays.ts), most recent first (the map picker's Recently played;
              signed in): one read of recent_plays' (user_id, at) index, at most RECENT_KEEP rows, as the lead
     lead     rotation: without words, the Quick Play rotation's maps first (the map picker's Best: proven maps lead,
              then the order asked for); one more statement, `r.id IN` the rotation's few dozen ids

   Answers { maps, total, next, counts: { tabs, modes } }: counts are the matches in each filter tab and, within the
   chosen tab, in each mode. Without ?limit the old full list answers (api.ts), so old clients keep working.

   Every list is SQL on map_rank (mapIndex.ts): filters, the view's rule and the order are indexed columns, so a page
   costs the same at 100 maps or 100,000. Words, phrases, makers, -words and has: go through map_fts (mapFts.ts); the
   matches are then counted, sorted and paged here. Only the page's own maps are read in full (their list cards). */
import { limit } from './limits';
import { clearFirstSchema, firstOn, labelsFor } from './clearFirst';
import type { MapDef } from '../shared/map';
import { BUILTIN_BY_ID, QUEUES, builtinAdded, rotationFor, type Queue } from '../shared/maps';
import { DRAFT_QUALITY } from '../shared/mapQuality';
import { EXTRA_SORTS, SIZES, SORT_DIRS, WITHIN, hasText, parseQuery } from '../shared/mapSearch';
import type { Db } from './db';
import { IN_JSON, chunkedAll, jsonList } from './sqlChunks';
import { builtinCard, cardOf, indexVersion, pieceBit } from './mapIndex';
import { MAP_ROWS_TAG, favsTag } from './hotCache';
import { ftsQuery } from './mapFts';
import { editorsFor } from './coEditors';
import { pinsSchema } from './mapPins';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { QUALITY_SORTS, qualityOf } from './mapQuality';
import { MAP_SORTS, NEW_DAYS, TRENDING_BADGE, emptyRating, type MapRating, type MapSort } from './mapRank';
import { PROMISE, ensureCatalog, hotFloor, ratingsFor } from './mapScores';
import { STATS_COLS, listStatsOf, placesOf, type StatsRow } from './mapPlaces';
import { recentSchema } from './recentPlays';

type SearchSort = MapSort | (typeof EXTRA_SORTS)[number];
const SEARCH_SORTS: readonly SearchSort[] = [...MAP_SORTS, ...EXTRA_SORTS];
const isSearchSort = (s: string | null): s is SearchSort => !!s && (SEARCH_SORTS as readonly string[]).includes(s);
/* the discovery views (mapScores.ts has their formulas) */
const VIEWS = ['new', 'hot', 'trending', 'top', 'plays', 'playsweek', 'promising'] as const;
type View = (typeof VIEWS)[number];
const TABS = ['all', 'builtin', 'imported', 'community', 'mine', 'favs'] as const;
type Tab = (typeof TABS)[number];
/* every map mode (the new modes and the mini-games too: shared/modes.ts, shared/minis), and gravity */
const QUEUE_KEYS = ['ctf', 'nf', 'rally', 'gravity', 'egg', 'race', 'hang', 'infect', 'trails', 'knock', 'disc', 'mini'] as const;
const PAGE_MAX = 100;
/* a search's matches up to this many are counted and sorted in memory; past it, in SQL */
const IN_MEMORY = 4000;
/* Best match: the name counts most, then tags, makers, the description, pieces */
const BM25 = '10.0, 3.0, 2.0, 1.0, 4.0, 0.5';
/* maps synced into the index per request at most (a bulk change finishes in the score job) */
const INDEX_PER_REQUEST = limit('mapSearch.INDEX_PER_REQUEST');

export interface SearchOpts {
  q: string;
  sort: SearchSort;
  dir: 'asc' | 'desc' | null;
  filter: Tab;
  mode: string | null;
  limit: number;
  offset: number;
  view?: View | null;
  /* a caller's own rules on map_rank r (server/courseList.ts); one that depends on the viewer says so with a
     comment, which keeps its counts out of the shared count cache */
  extra?: { where: string; args: unknown[] }[];
  /* these maps first (the ones that match), in rank's order and then the sort's, then every other map in the sort's
     order (server/courseList.ts: Easy first). One more statement; total counts both; counts are the others' only */
  lead?: { ids: readonly string[]; rank: (id: string) => number };
  /* the maps of your last games only, most recent first (the lead) */
  recent?: boolean;
  /* without words, the Quick Play rotation's maps first (the lead) */
  leadRotation?: boolean;
}
export interface SearchCtx {
  userId: number | null;
  /* the maps in a Quick Play pool (the In rotation sort) */
  rotation: Set<string>;
  /* the Quick Play queues each map is in now (the Maps page's "In rotation" badge); 'any' only when it's in no other */
  queues?: Map<string, string[]>;
  hidden: Set<string>;
  /* staff who may see hidden maps (marked) */
  seeHidden: boolean;
  now?: number;
}

/* ---------- the order ---------- */

/* each sort's columns, highest first unless asc; every order ends with rid the same way (mapIndex.ts SORT_INDEX) */
interface Order { cols: string[]; asc: boolean }
const ORDERS: Record<string, Order> = {
  new: { cols: ['created'], asc: false }, updated: { cols: ['updated'], asc: false }, name: { cols: ['name'], asc: true }, size: { cols: ['floor'], asc: true },
  hot: { cols: ['hot', 'plays'], asc: false }, trending: { cols: ['trend', 'plays'], asc: false }, top: { cols: ['top', 'plays'], asc: false },
  hotnew: { cols: ['promise', 'plays'], asc: false }, promising: { cols: ['promise', 'plays'], asc: false },
  plays: { cols: ['plays'], asc: false }, playsweek: { cols: ['week', 'plays'], asc: false }, likes: { cols: ['up'], asc: false }, ratio: { cols: ['ratio'], asc: false },
  favs: { cols: ['favs'], asc: false }, picks: { cols: ['picked'], asc: false }, rotation: { cols: ['plays'], asc: false },
};
const orderSql = (o: Order) => [...o.cols, 'rid'].map((c) => `r.${c} ${o.asc ? 'ASC' : 'DESC'}`).join(', ');

/* the SQL a view or sort adds: which maps it keeps */
function ruleOf(sort: string, view: boolean, ctx: SearchCtx, now: number): { where: string[]; args: unknown[] } {
  const where: string[] = [], args: unknown[] = [];
  if (view) {
    if (sort === 'hot') where.push('r.hot >= ?'), args.push(hotFloor(now));
    else if (sort === 'trending') where.push('r.trend IS NOT NULL');
    else if (sort === 'top') where.push('r.top IS NOT NULL');
    else if (sort === 'promising') where.push('r.promise IS NOT NULL', 'r.created >= ?'), args.push(now - PROMISE.days * 864e5);
    else if (sort === 'plays') where.push('r.plays > 0');
    else if (sort === 'playsweek') where.push('r.week > 0');
  }
  if (sort === 'hotnew') where.push('r.builtin = 0', 'r.created >= ?'), args.push(now - NEW_DAYS * 864e5);
  if (sort === 'picks') where.push('r.picked IS NOT NULL');
  if (sort === 'rotation') where.push(`r.id IN ${IN_JSON}`), args.push(jsonList([...ctx.rotation]));
  /* hot, top and the like leave out draft-quality maps, except your own (what you just published lists for you at once) */
  if (QUALITY_SORTS.has(sort) || (view && sort === 'promising')) where.push('(r.quality >= ? OR r.author_id = ?)'), args.push(DRAFT_QUALITY, ctx.userId ?? -1);
  return { where, args };
}

const TAB_SQL: Record<Tab, string> = {
  all: "r.visibility = 'public'",
  builtin: "r.visibility = 'public' AND r.builtin = 1 AND r.imported = 0",
  imported: "r.visibility = 'public' AND r.imported = 1",
  community: "r.visibility = 'public' AND r.builtin = 0",
  mine: 'r.author_id = ?',
  favs: "r.visibility = 'public' AND r.id IN (SELECT map_id FROM map_favs WHERE user_id = ?)",
};
const tabArgs = (t: Tab, ctx: SearchCtx) => (t === 'mine' || t === 'favs' ? [ctx.userId ?? -1] : []);

/* ---------- counts ---------- */

type Counts = { tabs: Record<Tab, number>; modes: Record<string, number> };
/* rows of (queue, builtin, imported, public, mine, fav, n): enough for every tab and mode count */
interface CountRow { queue: string; builtin: number; imported: number; pub: number; mine: number; fav: number; n: number; only?: Tab | null }
function tally(rows: CountRow[], filter: Tab, mode: string | null): Counts {
  const tabs = Object.fromEntries(TABS.map((t) => [t, 0])) as Record<Tab, number>;
  const modes = Object.fromEntries([['all', 0], ...QUEUE_KEYS.map((k) => [k, 0])]) as Record<string, number>;
  const inTab = (r: CountRow, t: Tab) => (r.only ? r.only === t : t === 'mine' ? !!r.mine : !!r.pub && (t === 'all' || (t === 'builtin' ? !!r.builtin && !r.imported : t === 'imported' ? !!r.imported : t === 'community' ? !r.builtin : !!r.fav)));
  for (const r of rows) {
    if (!mode || r.queue === mode) for (const t of TABS) if (inTab(r, t)) tabs[t] += r.n;
    if (inTab(r, filter)) {
      modes[r.queue] = (modes[r.queue] ?? 0) + r.n;
      modes.all += r.n;
    }
  }
  return { tabs, modes };
}

/* public maps' counts are the same for everyone (but for your own drafts in the quality views): kept a little, per
   query and index version */
const countCache = new WeakMap<object, Map<string, { at: number; rows: CountRow[] }>>();
const COUNT_TTL = 30_000;

/* ---------- the search ---------- */

export function searchCatalog(db: Db, ctx: SearchCtx, o: SearchOpts) {
  const now = ctx.now ?? Date.now();
  const sql = db.sql;
  ensureCatalog(db, now, INDEX_PER_REQUEST);
  const q = parseQuery(o.q);
  const view = o.view ?? null;
  /* "match" without words ranks as trending */
  const sort: string = view ?? (o.sort === 'match' && !hasText(q) ? 'trending' : o.sort);
  const empty = () => ({ maps: [], total: 0, next: null, counts: tally([], o.filter, o.mode) });

  /* everything but the tab and the mode */
  const where: string[] = [], args: unknown[] = [];
  if (ctx.hidden.size && !ctx.seeHidden) where.push(`r.id NOT IN ${IN_JSON}`), args.push(jsonList([...ctx.hidden]));
  if (q.mode === 'gravity') where.push("r.queue = 'gravity'");
  else if (q.mode) where.push('(r.queue = ? OR r.mode = ?)'), args.push(q.mode, q.mode);
  if (q.size) {
    const s = SIZES[q.size];
    if (!s) return empty();
    where.push('r.floor >= ?'), args.push(s[0]);
    if (Number.isFinite(s[1])) where.push('r.floor < ?'), args.push(s[1]);
  }
  if (q.quality !== null) where.push('r.quality >= ?'), args.push(q.quality);
  if (q.made) {
    if (!WITHIN[q.made]) return empty();
    where.push('r.created >= ?'), args.push(now - WITHIN[q.made]);
  }
  if (q.updated) {
    if (!WITHIN[q.updated]) return empty();
    where.push('r.updated >= ?'), args.push(now - WITHIN[q.updated]);
  }
  if (q.rating !== null) where.push('r.up + r.down > 0 AND r.up * 100.0 >= ? * (r.up + r.down)'), args.push(q.rating);
  if (q.plays !== null) where.push('r.plays >= ?'), args.push(q.plays);
  /* (each tag and piece once: a query is at most 300 characters, so these stay well under the 100 bound parameters a
     statement may have on Cloudflare; scripts/sql-vars-test.ts runs the longest) */
  for (const t of new Set(q.tags)) where.push('r.id IN (SELECT id FROM map_tag WHERE tag = ?)'), args.push(t);
  for (const bit of new Set(q.has.map(pieceBit))) {
    if (!bit) return empty();
    where.push('(r.pieces & ?) != 0'), args.push(bit);
  }
  if (q.fav) {
    if (ctx.userId === null) return empty();
    where.push('r.id IN (SELECT map_id FROM map_favs WHERE user_id = ?)'), args.push(ctx.userId);
  }
  for (const x of o.extra ?? []) where.push(x.where), args.push(...x.args);
  /* Recently played: your last games' maps, most recent first (recent_plays: at most RECENT_KEEP rows a player) */
  let leadOpt = o.lead;
  if (o.recent) {
    if (ctx.userId === null) return empty();
    recentSchema(sql);
    const ids = sql.all<{ map_id: string }>('SELECT map_id FROM recent_plays WHERE user_id = ? GROUP BY map_id ORDER BY MAX(at) DESC LIMIT 60', ctx.userId).map((r) => r.map_id);
    if (!ids.length) return empty();
    const at = new Map(ids.map((id, i) => [id, i]));
    where.push(`/*you*/ r.id IN ${IN_JSON}`), args.push(jsonList(ids));
    leadOpt = { ids, rank: (id) => at.get(id) ?? ids.length };
  } else if (o.leadRotation && !leadOpt && !hasText(q) && ctx.rotation.size) {
    const ids = [...ctx.rotation];
    const at = new Map(ids.map((id, i) => [id, i]));
    leadOpt = { ids, rank: (id) => at.get(id) ?? ids.length };
  }
  const rule = ruleOf(sort, !!view, ctx, now);
  where.push(...rule.where), args.push(...rule.args);
  const fts = q.words.length + q.phrases.length + q.by.length + q.not.length ? ftsQuery(sql, q, now) : null;
  if (fts?.none) return empty();
  if (fts?.not) where.push('r.rid NOT IN (SELECT rowid FROM map_fts WHERE map_fts MATCH ?)'), args.push(fts.not);

  const order = { ...(ORDERS[sort] ?? ORDERS.new) };
  const dirs = SORT_DIRS[sort];
  if (!view && dirs && o.dir && o.dir !== dirs.def) order.asc = !order.asc;
  const me = ctx.userId ?? -1;
  const flags = `r.queue, r.builtin, r.imported, r.visibility = 'public' pub, r.author_id = ${Number(me)} mine, r.id IN (SELECT map_id FROM map_favs WHERE user_id = ${Number(me)}) fav`;

  /* the page: the sort's index walks in order unless the tab or the mode picks out a few maps (unary + keeps SQLite
     off the other indexes) */
  const narrow = o.filter === 'mine' || o.filter === 'favs' || o.filter === 'builtin' || o.filter === 'imported';
  const byMode = !!o.mode && (order.cols[0] === 'created' || order.cols[0] === 'plays') && order.cols.length === 1;
  const tabWhere = [narrow ? TAB_SQL[o.filter] : TAB_SQL[o.filter].replace(/r\.(visibility|builtin)/g, '+r.$1'), ...(o.mode ? [byMode ? 'r.queue = ?' : '+r.queue = ?'] : [])];
  const tabArgsAll = [...tabArgs(o.filter, ctx), ...(o.mode ? [o.mode] : [])];
  /* the lead: all of its matches (a few dozen ids at most), ranked here; the page takes what it reaches of them and
     the rest from the others, which leave the lead out */
  let head: string[] = [], leadAll = 0;
  let lim = o.limit, off = o.offset;
  if (leadOpt?.ids.length) {
    const ft = fts?.match ? ['r.rid IN (SELECT rowid FROM map_fts WHERE map_fts MATCH ?)'] : [];
    const got = sql.all<{ id: string }>(
      `SELECT r.id FROM map_rank r WHERE ${[...tabWhere, ...ft, ...where, `r.id IN ${IN_JSON}`].join(' AND ')} ORDER BY ${orderSql(order)}`,
      ...tabArgsAll, ...(fts?.match ? [fts.match] : []), ...args, jsonList(leadOpt.ids),
    ).map((r) => r.id);
    const rank = leadOpt.rank;
    const lead = got.map((id, i) => ({ id, i, k: rank(id) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.id);
    where.push(`r.id NOT IN ${IN_JSON}`), args.push(jsonList(leadOpt.ids));
    leadAll = lead.length;
    head = lead.slice(off, off + lim);
    lim -= head.length;
    off = Math.max(0, off - leadAll);
  }
  const pageBy = (w: string[], a: unknown[]) => sql.all<{ id: string }>(
    `SELECT r.id FROM map_rank r WHERE ${[...tabWhere, ...w].join(' AND ')} ORDER BY ${orderSql(order)} LIMIT ? OFFSET ?`,
    ...tabArgsAll, ...a, lim, off,
  ).map((r) => r.id);

  let pageIds: string[] | null = null;
  let counts: Counts | null = null;
  if (fts?.match) {
    /* words: the matches (a search's are few) counted, sorted and paged here */
    const match = sort === 'match' && !view;
    const keys = match ? ['hot', 'plays'] : order.cols;
    /* how many match the words: FTS alone counts that in a few ms at any size */
    const many = (sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_fts WHERE map_fts MATCH ?', fts.match)?.n ?? 0) > IN_MEMORY;
    const rows = many ? [] : sql.all<CountRow & { rid: number; id: string; k0: number | string | null; k1: number | string | null; ex: number; rank: number }>(
      `SELECT r.rid, r.id, ${flags}, 1 n, ${keys.map((k, i) => `r.${k} k${i}`).join(', ')}${keys.length < 2 ? ', NULL k1' : ''},
        ${match && fts.exact ? 'r.rid IN (SELECT rowid FROM map_fts WHERE map_fts MATCH ?)' : '0'} ex,
        ${match ? `bm25(map_fts, ${BM25})` : '0'} rank
       FROM map_fts JOIN map_rank r ON r.rid = map_fts.rowid WHERE map_fts MATCH ?${where.length ? ` AND ${where.join(' AND ')}` : ''}`,
      ...(match && fts.exact ? [fts.exact] : []), fts.match, ...args,
    );
    if (!many) {
      counts = tally(rows, o.filter, o.mode);
      const inTab = (r: CountRow) => (o.filter === 'mine' ? !!r.mine : !!r.pub && (o.filter === 'all' || (o.filter === 'builtin' ? !!r.builtin && !r.imported : o.filter === 'imported' ? !!r.imported : o.filter === 'community' ? !r.builtin : !!r.fav)));
      const shown = rows.filter((r) => inTab(r) && (!o.mode || r.queue === o.mode));
      const cmp = (a: number | string | null, b: number | string | null) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : typeof a === 'string' ? a.localeCompare(String(b), 'en', { sensitivity: 'base' }) : (a as number) - (b as number));
      const s = order.asc ? 1 : -1;
      shown.sort(match
        ? (a, b) => b.ex - a.ex || a.rank - b.rank || -cmp(a.k0, b.k0) || -cmp(a.k1, b.k1) || b.rid - a.rid
        : (a, b) => s * cmp(a.k0, b.k0) || s * cmp(a.k1, b.k1) || s * (a.rid - b.rid));
      pageIds = shown.slice(off, off + lim).map((r) => r.id);
    } else {
      /* a broad search (a letter, a common word): counted and paged in SQL, the sort's index probing the matches */
      const inFts = 'r.rid IN (SELECT rowid FROM map_fts WHERE map_fts MATCH ?)';
      /* (its counts kept a little, as the lists' are: the next page of the same search reuses them) */
      const key = `fts|${indexVersion()}|${me}|${fts.match}|${where.join('&')}|${JSON.stringify(args.map((a) => (typeof a !== 'number' ? a : a > 1e12 ? Math.floor(a / 60_000) : Number.isInteger(a) ? a : a.toFixed(2))))}`;
      let c = countCache.get(sql);
      if (!c) countCache.set(sql, (c = new Map()));
      let hit = c.get(key);
      if (!hit || now - hit.at > COUNT_TTL) {
        hit = { at: now, rows: sql.all<CountRow>(`SELECT ${flags}, COUNT(*) n FROM map_rank r WHERE ${[inFts, ...where].join(' AND ')} GROUP BY 1, 2, 3, 4, 5, 6`, fts.match, ...args) };
        if (c.size > 500) c.clear();
        c.set(key, hit);
      }
      counts = tally(hit.rows, o.filter, o.mode);
      pageIds = match
        ? sql.all<{ id: string }>(
          `SELECT r.id FROM map_fts JOIN map_rank r ON r.rid = map_fts.rowid WHERE map_fts MATCH ? AND ${[...tabWhere, ...where].join(' AND ')}
           ORDER BY ${fts.exact ? 'r.rid IN (SELECT rowid FROM map_fts WHERE map_fts MATCH ?) DESC, ' : ''}bm25(map_fts, ${BM25}), r.hot DESC, r.plays DESC, r.rid DESC LIMIT ? OFFSET ?`,
          fts.match, ...tabArgsAll, ...args, ...(fts.exact ? [fts.exact] : []), lim, off,
        ).map((r) => r.id)
        : pageBy([inFts, ...where], [fts.match, ...args]);
    }
  }
  if (!counts || !pageIds) {
    counts = tally(countRows(db, ctx, where, args, sort, !!view, now), o.filter, o.mode);
    pageIds = pageBy(where, args);
  }
  if (head.length) pageIds = [...head, ...pageIds];
  const total = counts.tabs[o.filter] + leadAll;
  const maps = cards(db, ctx, pageIds);
  const end = o.offset + pageIds.length;
  return { maps, total, next: end < total ? String(end) : null, counts };
}

/* tab and mode counts without words: public maps' from the cache, the viewer's own and favorites' each time */
function countRows(db: Db, ctx: SearchCtx, where: string[], args: unknown[], sort: string, view: boolean, now: number): CountRow[] {
  const sql = db.sql;
  /* the public counts must not depend on who asks: the quality rule's "or your own" is added after */
  const quality = QUALITY_SORTS.has(sort) || (view && sort === 'promising');
  const pubWhere = where.map((w) => w.replace('(r.quality >= ? OR r.author_id = ?)', 'r.quality >= ?'));
  const pubArgs = quality ? dropOwn(where, args) : args;
  const userDependent = where.some((w) => w.includes('map_favs') || w.includes('/*you*/'));
  const key = `${indexVersion()}|${sort}|${view}|${pubWhere.join('&')}|${JSON.stringify(pubArgs.map((a) => (typeof a !== 'number' ? a : a > 1e12 ? Math.floor(a / 60_000) : Number.isInteger(a) ? a : a.toFixed(2))))}`;
  let c = countCache.get(sql);
  if (!c) countCache.set(sql, (c = new Map()));
  let pub = userDependent ? undefined : c.get(key);
  if (!pub || now - pub.at > COUNT_TTL) {
    const rows = sql.all<CountRow>(
      `SELECT r.queue, r.builtin, r.imported, 1 pub, 0 mine, 0 fav, COUNT(*) n FROM map_rank r WHERE r.visibility = 'public'${pubWhere.length ? ` AND ${pubWhere.join(' AND ')}` : ''} GROUP BY r.queue, r.builtin, r.imported`,
      ...pubArgs,
    );
    pub = { at: now, rows };
    if (!userDependent) {
      if (c.size > 500) c.clear();
      c.set(key, pub);
    }
  }
  const out = [...pub.rows];
  if (ctx.userId !== null) {
    const uid = ctx.userId;
    const w = where.length ? ` AND ${where.join(' AND ')}` : '';
    /* your own counts (your drafts in the quality views, Mine, Favorites): with World's memory cache on, kept as the
       public ones are (COUNT_TTL, the index version in the key), dropped by any map write and by your favorites */
    const mine = () => {
      const rows: CountRow[] = [];
    /* your own drafts, which the quality views list for you */
      if (quality) rows.push(...sql.all<CountRow>(`SELECT r.queue, r.builtin, r.imported, 1 pub, 0 mine, 0 fav, COUNT(*) n FROM map_rank r WHERE r.visibility = 'public' AND r.author_id = ? AND r.quality < ?${w} GROUP BY r.queue, r.builtin, r.imported`, uid, DRAFT_QUALITY, ...args));
      rows.push(...sql.all<CountRow>(`SELECT r.queue, 0 builtin, 0 imported, 0 pub, 1 mine, 0 fav, COUNT(*) n, 'mine' only FROM map_rank r WHERE r.author_id = ?${w} GROUP BY r.queue`, uid, ...args));
      rows.push(...sql.all<CountRow>(`SELECT r.queue, 0 builtin, 0 imported, 1 pub, 0 mine, 1 fav, COUNT(*) n, 'favs' only FROM map_rank r WHERE r.visibility = 'public' AND r.id IN (SELECT map_id FROM map_favs WHERE user_id = ?)${w} GROUP BY r.queue`, uid, ...args));
      return rows;
    };
    const ukey = `counts:${uid}|${quality}|${indexVersion()}|${where.join('&')}|${JSON.stringify(args.map((a) => (typeof a !== 'number' ? a : a > 1e12 ? Math.floor(a / 60_000) : Number.isInteger(a) ? a : a.toFixed(2))))}`;
    out.push(...(db.hot ? db.hot.get(ukey, COUNT_TTL, mine, [MAP_ROWS_TAG, favsTag(uid)], now) : mine()));
  }
  return out;
}
/* the quality rule's two parameters become one (the viewer's id dropped) */
function dropOwn(where: string[], args: unknown[]): unknown[] {
  const out: unknown[] = [];
  let i = 0;
  for (const w of where) {
    const n = (w.match(/\?/g) ?? []).length;
    const part = args.slice(i, i + n);
    i += n;
    out.push(...(w === '(r.quality >= ? OR r.author_id = ?)' ? part.slice(0, 1) : part));
  }
  return out;
}

/* ---------- the page's cards ---------- */

let trendCache: { db: object; v: number; at: number; ids: Set<string> } | null = null;
/* the Trending badge: the TRENDING_BADGE public maps rising most right now */
function trendingIds(db: Db, now: number) {
  if (trendCache && trendCache.db === db.sql && trendCache.v === indexVersion() && now - trendCache.at < 60_000) return trendCache.ids;
  const ids = new Set(db.sql.all<{ id: string }>(`SELECT id FROM map_rank r WHERE r.trend IS NOT NULL AND r.visibility = 'public' ORDER BY r.trend DESC, r.plays DESC, r.rid DESC LIMIT ${TRENDING_BADGE}`).map((r) => r.id));
  trendCache = { db: db.sql, v: indexVersion(), at: now, ids };
  return ids;
}

/* the page's maps as list cards (mapIndex.ts cardOf), with their live numbers, and the numbers and badges each list
   shows (mapPlaces.ts: read with the card's own map_rank row, the badges from memory); Home's maps too, homeMaps.ts */
export function cards(db: Db, ctx: SearchCtx, ids: string[]) {
  if (!ids.length) return [];
  const now = ctx.now ?? Date.now();
  const sql = db.sql;
  type Meta = { quality: number; created: number; updated: number; visibility: string; builtin: number } & StatsRow;
  const meta = new Map<string, Meta>();
  for (const r of chunkedAll<{ id: string } & Meta>(sql, ids, (q) => `SELECT id, quality, created, updated, visibility, builtin, ${STATS_COLS} FROM map_rank WHERE id IN ${q}`)) meta.set(r.id, r);
  const places = placesOf(db, ctx.hidden, now);
  const pub = ids.filter((id) => !BUILTIN_BY_ID[id]);
  const defs = new Map<string, MapDef>();
  const allTags = new Map<string, string[]>();
  /* a huge map's capped preview from the index; the rest are the map itself, less its script */
  const full: string[] = [];
  /* credited co-editors (coEditors.ts), kept by the index */
  const editors = new Map<string, string[]>();
  /* (and a course's clear line, clearFirst.ts maker_label: its maker's time, or null for none yet; in the same read) */
  const labels = new Map<string, number | null>();
  const lab = firstOn();
  if (lab) clearFirstSchema(sql);
  for (const r of chunkedAll<{ id: string; card: string | null; tags: string | null; editors: string | null; lt: number | null; lab: number | null }>(sql, pub, (q) => (lab ? `SELECT s.id, s.card, s.tags, s.editors, l.ticks lt, l.map_id IS NOT NULL lab FROM map_search s LEFT JOIN maker_label l ON l.map_id = s.id WHERE s.id IN ${q}` : `SELECT id, card, tags, editors FROM map_search WHERE id IN ${q}`))) {
    if (r.lab) labels.set(r.id, r.lt ?? null);
    try {
      if (r.editors) editors.set(r.id, JSON.parse(r.editors) as string[]);
      if (r.card) defs.set(r.id, JSON.parse(r.card) as MapDef), allTags.set(r.id, (r.tags ?? '').split(' ').filter(Boolean));
      else full.push(r.id);
    } catch {
      /* a broken row: left out */
    }
  }
  for (const r of chunkedAll<{ id: string; def: string }>(sql, full, (q) => `SELECT id, def FROM maps WHERE id IN ${q}`)) {
    try {
      defs.set(r.id, cardOf(JSON.parse(r.def) as MapDef));
    } catch {
      /* a broken row: left out */
    }
  }
  /* rotation versions (mapPins.ts): when each page map's played version was locked */
  const pins = new Map<string, number>();
  if (pub.length && MAP_PIN_ON) {
    pinsSchema(sql);
    for (const r of chunkedAll<{ map_id: string; at: number }>(sql, pub, (q) => `SELECT map_id, at FROM map_pins WHERE map_id IN ${q}`)) pins.set(r.map_id, r.at);
  }
  const ratings = ratingsFor(db, ids, ctx.userId);
  const trending = trendingIds(db, now);
  return ids.flatMap((id) => {
    const b = BUILTIN_BY_ID[id];
    const def = b ? builtinCard(b) : defs.get(id);
    const m = meta.get(id);
    if (!def || !m) return [];
    return [{
      ...def,
      created: m.created,
      ...(b ? {} : { updated: m.updated }),
      builtin: !!b,
      ...(m.visibility !== 'public' ? { visibility: m.visibility } : {}),
      ...(ctx.hidden.has(id) ? { hidden: true } : {}),
      quality: m.quality,
      ...(ratings.get(id) ?? emptyRating()),
      ...listStatsOf(id, m, places, now),
      /* a capped preview's map (mapIndex.ts cardOf): its tags as the whole map has them */
      ...((def as { preview?: boolean }).preview && allTags.has(id) ? { allTags: allTags.get(id) } : {}),
      ...(trending.has(id) ? { trending: true } : {}),
      ...(ctx.queues?.get(id)?.length ? { queues: ctx.queues.get(id) } : {}),
      ...(pins.has(id) ? { lockedAt: pins.get(id) } : {}),
      ...(editors.has(id) ? { editors: editors.get(id) } : {}),
      ...(labels.has(id) ? { makerClear: labels.get(id) } : {}),
    }];
  });
}

/* each map's Quick Play queues now (the saved pool or each queue's default, hidden maps out), 'any' left off a map in
   another queue too */
export function rotationQueues(saved: Partial<Record<Queue, string[]>> | null, hidden: Set<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const q of QUEUES) {
    for (const id of saved?.[q]?.length ? saved[q]! : rotationFor(q)) {
      if (hidden.has(id)) continue;
      const l = out.get(id) ?? [];
      if (!l.includes(q)) l.push(q);
      out.set(id, l);
    }
  }
  for (const [id, l] of out) if (l.length > 1 && l.includes('any')) out.set(id, l.filter((q) => q !== 'any'));
  return out;
}

/* GET /api/maps/rotation: the Maps page's In rotation tab. Each Quick Play queue (not Any, which plays them all) with its
   maps in the order they're kept, as map cards; a map in several queues is sent once. */
export function rotationView(db: Db, ctx: SearchCtx, saved: Partial<Record<Queue, string[]>> | null) {
  const queues = QUEUES.filter((q) => q !== 'any').map((q) => ({ queue: q, ids: (saved?.[q]?.length ? saved[q]! : rotationFor(q)).filter((id) => !ctx.hidden.has(id)) }));
  const ids = [...new Set(queues.flatMap((q) => q.ids))];
  const pub = ids.filter((id) => !BUILTIN_BY_ID[id]);
  const rows = new Map<string, { def: string; created: number; updated: number; visibility: string }>();
  if (pub.length) for (const r of chunkedAll<{ id: string; def: string; created: number; updated: number; visibility: string }>(db.sql, pub, (q) => `SELECT id, def, created, updated, visibility FROM maps WHERE id IN ${q}`)) rows.set(r.id, r);
  const pins = new Map<string, { at: number; def: string }>();
  if (pub.length && MAP_PIN_ON) {
    pinsSchema(db.sql);
    for (const r of chunkedAll<{ map_id: string; at: number; def: string }>(db.sql, pub, (q) => `SELECT map_id, at, def FROM map_pins WHERE map_id IN ${q}`)) pins.set(r.map_id, r);
  }
  const ratings: Map<string, MapRating> = ratingsFor(db, ids, ctx.userId);
  /* each card's list numbers and badges, as on the other lists (mapPlaces.ts) */
  const now = ctx.now ?? Date.now();
  const statRows = new Map<string, StatsRow>();
  for (const r of chunkedAll<{ id: string } & StatsRow>(db.sql, ids, (q) => `SELECT id, ${STATS_COLS} FROM map_rank WHERE id IN ${q}`)) statRows.set(r.id, r);
  const places = placesOf(db, ctx.hidden, now);
  const editors = editorsFor(db.sql, pub);
  const labels = labelsFor(db.sql, pub);
  const queuesOf = ctx.queues ?? new Map<string, string[]>();
  const maps: Record<string, unknown> = {};
  for (const id of ids) {
    const b = BUILTIN_BY_ID[id];
    const row = rows.get(id);
    let def: MapDef | undefined = b;
    if (!def && row) {
      try {
        /* the locked rotation version is the one shown: it's what Quick Play plays */
        def = JSON.parse(pins.get(id)?.def ?? row.def) as MapDef;
        def = { ...def, id };
      } catch {
        def = undefined;
      }
    }
    if (!def) continue;
    const created = b ? builtinAdded(id) : row!.created;
    maps[id] = {
      ...(b ? builtinCard(b) : def),
      created,
      ...(b ? {} : { updated: row!.updated }),
      builtin: !!b,
      quality: qualityOf(db, b ? def : { ...def, updated: row!.updated }),
      ...(ratings.get(id) ?? emptyRating()),
      ...listStatsOf(id, statRows.get(id), places, now),
      ...(queuesOf.get(id)?.length ? { queues: queuesOf.get(id) } : {}),
      ...(pins.has(id) ? { lockedAt: pins.get(id)!.at } : {}),
      ...(editors.has(id) ? { editors: editors.get(id) } : {}),
      ...(labels.has(id) ? { makerClear: labels.get(id) } : {}),
    };
  }
  return { queues: queues.map((q) => ({ queue: q.queue, ids: q.ids.filter((id) => maps[id]) })), maps };
}

/* reads ?q, view, sort, dir, filter, mode, limit and cursor; a string says what's off */
export function searchOpts(p: URLSearchParams): SearchOpts | string {
  const sort = p.get('sort') || 'trending';
  if (!isSearchSort(sort)) return 'Unknown sort.';
  const view = p.get('view') || null;
  if (view && !(VIEWS as readonly string[]).includes(view)) return 'Unknown view.';
  const dir = p.get('dir');
  const filter = p.get('filter') || 'all';
  if (!(TABS as readonly string[]).includes(filter)) return 'Unknown filter.';
  const mode = p.get('mode') || null;
  if (mode && !(QUEUE_KEYS as readonly string[]).includes(mode)) return 'Unknown mode.';
  const limit = Math.max(1, Math.min(PAGE_MAX, Math.floor(Number(p.get('limit'))) || 24));
  const offset = Math.max(0, Math.floor(Number(p.get('cursor') ?? 0)) || 0);
  return { q: (p.get('q') ?? '').slice(0, 300), sort, dir: dir === 'asc' || dir === 'desc' ? dir : null, filter: filter as Tab, mode, limit, offset, view: view as View | null, ...(p.get('recent') === '1' ? { recent: true } : {}), ...(p.get('lead') === 'rotation' ? { leadRotation: true } : {}) };
}

/* GET /api/maps/tags: the tags people can filter by, with how many maps have each (the Maps page's Tags place and the
   search box's # suggestions). Public maps only, hidden ones out, tags on fewer than TAG_MIN maps left out, the
   TAG_TOP most used. One GROUP BY over map_tag (a few rows per map: ~10 at 5k maps is 50k rows, a few ms), kept per
   index version and hidden set for TAG_KEEP_MS, and for guests and signed in alike at the edge (edgeCache.ts). */
const TAG_MIN = 3;
const TAG_TOP = 200;
const TAG_KEEP_MS = 5 * 60_000;
let tagCache: { db: object; key: string; at: number; tags: [string, number][] } | null = null;
const topTagsKey = (hidden: Set<string>) => `${indexVersion()}|${[...hidden].sort().join(',')}`;
export function topTags(db: Db, hidden: Set<string>, now = Date.now()): { tags: [string, number][] } {
  ensureCatalog(db, now, INDEX_PER_REQUEST);
  const key = topTagsKey(hidden);
  if (tagCache && tagCache.db === db.sql && tagCache.key === key && now - tagCache.at < TAG_KEEP_MS) return { tags: tagCache.tags };
  const rows = db.sql.all<{ tag: string; n: number }>(
    `SELECT t.tag, COUNT(*) n FROM map_tag t JOIN map_rank r ON r.id = t.id WHERE r.visibility = 'public'${hidden.size ? ` AND r.id NOT IN ${IN_JSON}` : ''}
     GROUP BY t.tag HAVING COUNT(*) >= ${TAG_MIN} ORDER BY n DESC, t.tag LIMIT ${TAG_TOP}`,
    ...(hidden.size ? [jsonList([...hidden])] : []),
  );
  const tags = rows.map((r): [string, number] => [r.tag, Number(r.n)]);
  tagCache = { db: db.sql, key, at: now, tags };
  return { tags };
}
