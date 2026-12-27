import { limit } from './limits';
import { favsTag } from './hotCache';
import { blockedText } from './wordfilter';
import { limited, randomToken } from './auth';
import type { Db, Sql, UserRow } from './db';
import { chunkedAll } from './sqlChunks';
import { cleanTags } from '../shared/mapTags';
import { PER, pageOf, parsePage } from '../shared/paging';
import { networkOf } from '../shared/network';
import { decodeParam, badParam } from './decodeParam';

const LISTS_PER_USER = limit('lists.LISTS_PER_USER');
const MAPS_PER_LIST = limit('lists.MAPS_PER_LIST');
const FAVS_PER_USER = limit('lists.FAVS_PER_USER');
const NAME_MAX = 40;
const LIST_DESC_MAX = 200;
const STARS_PER_USER = limit('lists.STARS_PER_USER');
const BROWSE_PAGE = 16;
/* numbered pages (?page=): a card grid's page (shared/paging.ts PER.cards) */
const BROWSE_PER = PER.cards;
const BROWSE_TTL = 30_000;
const TREND_HALF_DAYS = 3;
const TREND_DAYS = 21;
const DAY = 86_400_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function listsSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS map_favs (user_id INTEGER NOT NULL, map_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, map_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS map_favs_map ON map_favs(map_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS map_lists (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, public INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_lists_user ON map_lists(user_id, updated)');
  sql.exec('CREATE TABLE IF NOT EXISTS map_list_items (list_id TEXT NOT NULL, map_id TEXT NOT NULL, pos INTEGER NOT NULL, added INTEGER NOT NULL, PRIMARY KEY (list_id, map_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS map_list_items_map ON map_list_items(map_id)');
  /* browsing: description, tags (JSON list), the list it was remixed from, games played from it */
  for (const col of ["description TEXT NOT NULL DEFAULT ''", "tags TEXT NOT NULL DEFAULT ''", 'remixed_from TEXT', 'plays INTEGER NOT NULL DEFAULT 0']) {
    try {
      sql.exec(`ALTER TABLE map_lists ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE INDEX IF NOT EXISTS map_lists_remix ON map_lists(remixed_from)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_lists_public ON map_lists(public)');
  sql.exec('CREATE TABLE IF NOT EXISTS list_stars (user_id INTEGER NOT NULL, list_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, list_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS list_stars_list ON list_stars(list_id, at)');
  /* games played from a list, per day, for Trending (the last TREND_DAYS are kept) */
  sql.exec('CREATE TABLE IF NOT EXISTS list_plays (list_id TEXT NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (list_id, day))');
}

/* an account is going: its favorites and lists go with it */
export function deleteListsOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM map_favs WHERE user_id = ?', userId);
  /* their stars, and the stars and plays of their lists */
  sql.run('DELETE FROM list_stars WHERE user_id = ?', userId);
  sql.run('DELETE FROM list_stars WHERE list_id IN (SELECT id FROM map_lists WHERE user_id = ?)', userId);
  sql.run('DELETE FROM list_plays WHERE list_id IN (SELECT id FROM map_lists WHERE user_id = ?)', userId);
  sql.run('DELETE FROM map_list_items WHERE list_id IN (SELECT id FROM map_lists WHERE user_id = ?)', userId);
  sql.run('DELETE FROM map_lists WHERE user_id = ?', userId);
  dropBrowse(sql);
}

/* A game played from a list (recordGame): one more play, if that list has the map that was played. */
export function listPlayed(sql: Sql, listId: string, mapId: string, now = Date.now()) {
  if (!/^l-[a-z0-9]{4,16}$/.test(listId)) return;
  const r = sql.run('UPDATE map_lists SET plays = plays + 1 WHERE id = ? AND EXISTS (SELECT 1 FROM map_list_items WHERE list_id = ? AND map_id = ?)', listId, listId, mapId);
  if (!r.changes) return;
  const day = Math.floor(now / DAY);
  sql.run('INSERT INTO list_plays (list_id, day, n) VALUES (?, ?, 1) ON CONFLICT(list_id, day) DO UPDATE SET n = n + 1', listId, day);
  sql.run('DELETE FROM list_plays WHERE list_id = ? AND day < ?', listId, day - TREND_DAYS);
  dropBrowse(sql);
}

/* ---------- browsing public lists ---------- */
interface BrowseRow {
  id: string; user_id: number; name: string; description: string; tags: string; created: number; updated: number; plays: number;
  uname: string; display_name: string | null; stars: number; remixes: number;
}
interface BrowseIndex { at: number; rows: (BrowseRow & { tagList: string[]; trend: number })[] }
const browseCache = new WeakMap<Sql, BrowseIndex>();
/* any list change: the next browse reads fresh */
const dropBrowse = (sql: Sql) => void browseCache.delete(sql);
const parseTags = (v: string | null | undefined): string[] => {
  if (!v) return [];
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
};
function browseIndex(sql: Sql, now: number): BrowseIndex {
  const had = browseCache.get(sql);
  if (had && now - had.at < BROWSE_TTL) return had;
  const rows = sql.all<BrowseRow>(
    `SELECT l.id, l.user_id, l.name, l.description, l.tags, l.created, l.updated, l.plays, u.name uname, u.display_name,
       (SELECT COUNT(*) FROM list_stars s WHERE s.list_id = l.id) stars,
       (SELECT COUNT(*) FROM map_lists r WHERE r.remixed_from = l.id) remixes
     FROM map_lists l JOIN users u ON u.id = l.user_id
     WHERE l.public = 1 AND EXISTS (SELECT 1 FROM map_list_items i WHERE i.list_id = l.id)`,
  );
  /* recent stars (3 each) and plays (1 each) by day, halving every TREND_HALF_DAYS */
  const today = Math.floor(now / DAY);
  const heat = new Map<string, number>();
  const add = (id: string, day: number, n: number) => heat.set(id, (heat.get(id) ?? 0) + n * 0.5 ** (Math.max(0, today - day) / TREND_HALF_DAYS));
  for (const r of sql.all<{ list_id: string; d: number; n: number }>('SELECT list_id, at / ? d, COUNT(*) n FROM list_stars WHERE at > ? GROUP BY list_id, d', DAY, now - TREND_DAYS * DAY)) add(r.list_id, Math.floor(r.d), 3 * r.n);
  for (const r of sql.all<{ list_id: string; day: number; n: number }>('SELECT list_id, day, n FROM list_plays WHERE day > ?', today - TREND_DAYS)) add(r.list_id, r.day, r.n);
  const idx = { at: now, rows: rows.map((r) => ({ ...r, tagList: parseTags(r.tags), trend: heat.get(r.id) ?? 0 })) };
  browseCache.set(sql, idx);
  return idx;
}
type BrowseSort = 'trending' | 'stars' | 'new' | 'plays' | 'updated';
const BROWSE_SORTS: BrowseSort[] = ['trending', 'stars', 'new', 'plays', 'updated'];
/* search words: tag:x (that tag), by:x (author), any other word in the name, author, a tag or the description */
function browseMatch(q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  return (r: BrowseIndex['rows'][number]) => words.every((w) => {
    const who = `${r.uname} ${r.display_name ?? ''}`.toLowerCase();
    if (w.startsWith('tag:')) return r.tagList.includes(w.slice(4));
    if (w.startsWith('by:')) return who.includes(w.slice(3));
    return r.name.toLowerCase().includes(w) || who.includes(w) || r.tagList.some((t) => t.startsWith(w)) || r.description.toLowerCase().includes(w);
  });
}

/* a published map is going: it leaves every favorite and list */
export function dropMapFromLists(sql: Sql, mapId: string) {
  sql.run('DELETE FROM map_favs WHERE map_id = ?', mapId);
  sql.run('DELETE FROM map_list_items WHERE map_id = ?', mapId);
}

export const favTotal = (sql: Sql, mapId: string) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_favs WHERE map_id = ?', mapId)?.n ?? 0;
const favsOf = (sql: Sql, userId: number) => sql.all<{ map_id: string; at: number }>('SELECT map_id, at FROM map_favs WHERE user_id = ? ORDER BY at DESC', userId);
export const isFav = (sql: Sql, mapId: string, userId: number) => !!sql.get('SELECT 1 FROM map_favs WHERE user_id = ? AND map_id = ?', userId, mapId);

interface ListRow { id: string; user_id: number; name: string; public: number; created: number; updated: number; description: string; tags: string; remixed_from: string | null; plays: number }

interface ListsCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  /* a built-in or published map with this id exists */
  mapExists(id: string): boolean;
  /* maps as the Maps page lists them (the map, its rating, builtin), in the order given; missing ones left out */
  entries(ids: string[], userId: number | null): unknown[];
  /* one map, for a list's cover picture */
  def(id: string): unknown;
  /* whether the viewer may see this map in a list: someone else's private map is left out (mapVisibility.ts) */
  canSee?(id: string): boolean;
}

const cleanListName = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '');
const cleanDesc = (v: unknown) => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim() : '');
const starsOf = (sql: Sql, listId: string) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM list_stars WHERE list_id = ?', listId)?.n ?? 0;
const isStarred = (sql: Sql, listId: string, userId: number) => !!sql.get('SELECT 1 FROM list_stars WHERE user_id = ? AND list_id = ?', userId, listId);
/* a cover picture's map; a huge one (a giant imported map) is left out rather than sent */
const COVER_MAX = 100_000;
const idsOf = (sql: Sql, listId: string) => sql.all<{ map_id: string }>('SELECT map_id FROM map_list_items WHERE list_id = ? ORDER BY pos, added', listId).map((r) => r.map_id);
/* a list's row as lists show it: name, count and the first few maps for a preview */
function summary(sql: Sql, r: ListRow, mapId?: string, cover?: (id: string) => unknown, see: (id: string) => boolean = () => true) {
  const ids = idsOf(sql, r.id).filter(see);
  return {
    id: r.id, name: r.name, public: !!r.public, created: r.created, updated: r.updated, count: ids.length, first: ids.slice(0, 4),
    ...(mapId ? { has: ids.includes(mapId) } : {}),
    ...(cover && ids.length ? { cover: cover(ids[0]) } : {}),
  };
}

/* Handles favorites and list routes; null for any other path. */
export async function listsRoute(ctx: ListsCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  const r = await route(ctx, req, path, url);
  /* a change: browsing reads fresh */
  if (r && req.method !== 'GET') dropBrowse(ctx.db.sql);
  return r;
}

async function route(ctx: ListsCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  const { db, user, ip } = ctx;
  const sql = db.sql;
  const see = ctx.canSee ?? (() => true);
  const method = req.method;
  const favPath = /^\/api\/maps\/([^/]+)\/fav$/.exec(path);
  const isLists = path === '/api/lists' || path.startsWith('/api/lists/');
  if (!favPath && path !== '/api/favorites' && !isLists) return null;
  const body = async (): Promise<Record<string, unknown>> => {
    const text = await req.text();
    if (text.length > 20_000) return {};
    try {
      const b = JSON.parse(text || '{}');
      return b && typeof b === 'object' ? b : {};
    } catch {
      return {};
    }
  };
  /* every change, per account and per network */
  const tooFast = () => !!user && (limited(`lists:${user.id}`, limit('lists.lists.count'), limit('lists.lists.ms')) || limited(`lists-ip:${networkOf(ip)}`, limit('lists.lists-ip.count'), limit('lists.lists-ip.ms')));

  if (favPath && method === 'POST') {
    const id = decodeParam(favPath[1]);
    if (id === null) return badParam('map id');
    if (!user) return json(401, { error: 'Sign in to save favorites.' });
    if (!ctx.mapExists(id)) return json(404, { error: 'No such map.' });
    if (tooFast()) return json(429, { error: 'Too many changes. Wait a minute.' });
    const b = await body();
    const on = typeof b.on === 'boolean' ? b.on : !isFav(sql, id, user.id);
    if (on) {
      const n = sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_favs WHERE user_id = ?', user.id)?.n ?? 0;
      if (n >= FAVS_PER_USER && !isFav(sql, id, user.id)) return json(409, { error: `You have ${FAVS_PER_USER} favorites. Remove some first.` });
      sql.run('INSERT OR IGNORE INTO map_favs (user_id, map_id, at) VALUES (?, ?, ?)', user.id, id, Date.now());
    } else sql.run('DELETE FROM map_favs WHERE user_id = ? AND map_id = ?', user.id, id);
    /* (your kept search counts, the Favorites tab's: mapSearch.ts countRows) */
    db.hot?.bump(favsTag(user.id));
    return json(200, { myFav: on, favs: favTotal(sql, id) });
  }
  if (favPath) return json(405, { error: 'POST to favorite.' });

  if (path === '/api/favorites' && method === 'GET') {
    if (!user) return json(401, { error: 'Sign in to see your favorites.' });
    return json(200, { maps: ctx.entries(favsOf(sql, user.id).map((r) => r.map_id).slice(0, 500), user.id) });
  }
  if (path === '/api/favorites') return json(405, { error: 'Method not allowed.' });

  /* a map for a cover picture, if it isn't huge */
  const coverDef = (mapId: string) => {
    const d = ctx.def(mapId);
    return d && JSON.stringify(d).length <= COVER_MAX ? d : null;
  };
  if (path === '/api/lists/browse') {
    if (method !== 'GET') return json(405, { error: 'Method not allowed.' });
    if (limited(`lists-browse:${networkOf(ip)}`, limit('lists.lists-browse.count'), limit('lists.lists-browse.ms'))) return json(429, { error: 'Too many searches. Wait a minute.' });
    const sortIn = url.searchParams.get('sort') as BrowseSort | null;
    const sort: BrowseSort = sortIn && BROWSE_SORTS.includes(sortIn) ? sortIn : 'trending';
    const q = (url.searchParams.get('q') ?? '').slice(0, 100);
    /* ?page=: numbered pages of BROWSE_PER (the Maps page's Lists tab); ?cursor= (an offset) for older clients */
    const numbered = url.searchParams.has('page');
    const per = numbered ? BROWSE_PER : BROWSE_PAGE;
    const now = Date.now();
    const all = browseIndex(sql, now).rows.filter(browseMatch(q));
    const pg = pageOf(all.length, parsePage(url.searchParams.get('page')), per);
    const from = numbered ? pg.from : Math.max(0, Math.min(10_000, Number.parseInt(url.searchParams.get('cursor') ?? '0', 10) || 0));
    const by: Record<BrowseSort, (a: BrowseIndex['rows'][number], b: BrowseIndex['rows'][number]) => number> = {
      trending: (a, b) => b.trend - a.trend || b.stars - a.stars || b.updated - a.updated,
      stars: (a, b) => b.stars - a.stars || b.trend - a.trend || b.updated - a.updated,
      new: (a, b) => b.created - a.created,
      updated: (a, b) => b.updated - a.updated || b.created - a.created,
      plays: (a, b) => b.plays - a.plays || b.stars - a.stars || b.updated - a.updated,
    };
    const page = all.sort(by[sort]).slice(from, from + per);
    const starred = user && page.length
      ? new Set(chunkedAll<{ list_id: string }>(sql, page.map((r) => r.id), (qm) => `SELECT list_id FROM list_stars WHERE user_id = ? AND list_id IN ${qm}`, { before: [user.id] }).map((r) => r.list_id))
      : new Set<string>();
    const lists = page.map((r) => {
      const ids = idsOf(sql, r.id).filter(see);
      return {
        id: r.id, name: r.name, description: r.description, tags: r.tagList, count: ids.length, covers: ids.slice(0, 4).map(coverDef),
        stars: r.stars, myStar: starred.has(r.id), plays: r.plays, remixes: r.remixes, created: r.created, updated: r.updated,
        mine: user?.id === r.user_id, owner: { name: r.uname, displayName: r.display_name || null },
      };
    });
    return json(200, { lists, total: all.length, next: from + per < all.length ? String(from + per) : null, ...(numbered ? { page: pg.page, pages: pg.pages, per } : {}) });
  }
  if (path === '/api/lists/starred') {
    if (method !== 'GET') return json(405, { error: 'Method not allowed.' });
    if (!user) return json(401, { error: 'Sign in to see your starred lists.' });
    const covers = url.searchParams.get('covers') === '1' ? coverDef : undefined;
    const rows = sql.all<ListRow & { uname: string; display_name: string | null }>(
      'SELECT l.*, u.name uname, u.display_name FROM list_stars s JOIN map_lists l ON l.id = s.list_id JOIN users u ON u.id = l.user_id WHERE s.user_id = ? AND l.public = 1 ORDER BY s.at DESC LIMIT 200',
      user.id,
    );
    return json(200, { lists: rows.map((r) => ({ ...summary(sql, r, undefined, covers, see), starred: true, owner: { name: r.uname, displayName: r.display_name || null } })) });
  }

  const id = path.length > '/api/lists/'.length ? decodeParam(path.slice('/api/lists/'.length).split('/')[0]) : null;
  if (id === null && path.length > '/api/lists/'.length) return badParam('list id');
  const sub = id ? path.slice(`/api/lists/${encodeURIComponent(id)}`.length) : '';
  if (id !== null && !/^l-[a-z0-9]{4,16}$/.test(id)) return json(404, { error: 'No such list.' });

  if (!id && method === 'GET') {
    const name = url.searchParams.get('user');
    if (name !== null) {
      const owner = db.userByName(name);
      if (!owner) return json(404, { error: 'No player by that name.' });
      const all = user?.id === owner.id;
      const rows = sql.all<ListRow>(`SELECT * FROM map_lists WHERE user_id = ? ${all ? '' : 'AND public = 1'} ORDER BY updated DESC LIMIT ${LISTS_PER_USER}`, owner.id);
      return json(200, { lists: rows.map((r) => summary(sql, r, undefined, ctx.def, see)) });
    }
    if (!user) return json(401, { error: 'Sign in to make map lists.' });
    const mapId = url.searchParams.get('map') ?? undefined;
    const covers = url.searchParams.get('covers') === '1' ? ctx.def : undefined;
    const rows = sql.all<ListRow>(`SELECT * FROM map_lists WHERE user_id = ? ORDER BY updated DESC LIMIT ${LISTS_PER_USER}`, user.id);
    return json(200, { lists: rows.map((r) => summary(sql, r, mapId, covers, see)) });
  }

  /* checks a full set of map ids: real maps, no repeats, within the limit */
  const cleanIds = (v: unknown): string[] | string => {
    if (!Array.isArray(v)) return 'Send maps as a list of ids.';
    const ids = [...new Set(v.filter((x): x is string => typeof x === 'string'))];
    if (ids.length > MAPS_PER_LIST) return `A list holds up to ${MAPS_PER_LIST} maps.`;
    const bad = ids.find((x) => !ctx.mapExists(x));
    return bad ? `${bad} is not a map.` : ids;
  };
  const setItems = (listId: string, ids: string[], now: number) => {
    const had = new Map(sql.all<{ map_id: string; added: number }>('SELECT map_id, added FROM map_list_items WHERE list_id = ?', listId).map((r) => [r.map_id, r.added]));
    sql.run('DELETE FROM map_list_items WHERE list_id = ?', listId);
    ids.forEach((m, i) => sql.run('INSERT INTO map_list_items (list_id, map_id, pos, added) VALUES (?, ?, ?, ?)', listId, m, i, had.get(m) ?? now));
  };

  if (!id && method === 'POST') {
    if (!user) return json(401, { error: 'Sign in to make map lists.' });
    if (tooFast() || limited(`list-new:${user.id}`, limit('lists.list-new.count'), limit('lists.list-new.ms'))) return json(429, { error: 'Too many new lists. Try again later.' });
    const b = await body();
    const name = cleanListName(b.name);
    if (!name) return json(400, { error: 'Name the list.' });
    if (blockedText(name)) return json(400, { error: 'That name can’t be used.' });
    const n = sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_lists WHERE user_id = ?', user.id)?.n ?? 0;
    if (n >= LISTS_PER_USER) return json(409, { error: `You have ${LISTS_PER_USER} lists. Delete one first.` });
    const ids = b.maps === undefined ? [] : cleanIds(b.maps);
    if (typeof ids === 'string') return json(400, { error: ids });
    const now = Date.now();
    const newId = `l-${randomToken(9).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8).padEnd(6, '0')}`;
    sql.run('INSERT INTO map_lists (id, user_id, name, public, created, updated) VALUES (?, ?, ?, ?, ?, ?)', newId, user.id, name, b.public ? 1 : 0, now, now);
    setItems(newId, ids, now);
    return json(200, { list: summary(sql, sql.get<ListRow>('SELECT * FROM map_lists WHERE id = ?', newId)!) });
  }
  if (!id) return json(405, { error: 'Method not allowed.' });

  const row = sql.get<ListRow>('SELECT * FROM map_lists WHERE id = ?', id);
  if (!row) return json(404, { error: 'No such list.' });
  const mine = !!user && row.user_id === user.id;

  if (!sub && method === 'GET') {
    if (!row.public && !mine) return json(403, { error: 'This list is private.' });
    const ids = idsOf(sql, id).filter(see);
    const owner = db.userById(row.user_id);
    const lite = url.searchParams.get('lite') === '1';
    /* the list it was remixed from, while that one is still there and public (or yours) */
    const from = row.remixed_from ? sql.get<ListRow>('SELECT * FROM map_lists WHERE id = ?', row.remixed_from) : undefined;
    const fromOwner = from && (from.public || from.user_id === user?.id) ? db.userById(from.user_id) : null;
    return json(200, {
      list: {
        id, name: row.name, public: !!row.public, created: row.created, updated: row.updated, mine, ids,
        owner: owner ? { name: owner.name, displayName: owner.display_name || null } : null,
        description: row.description ?? '', tags: parseTags(row.tags), plays: row.plays ?? 0,
        stars: starsOf(sql, id), myStar: !!user && isStarred(sql, id, user.id),
        remixes: sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_lists WHERE remixed_from = ?', id)?.n ?? 0,
        remixedFrom: from && fromOwner ? { id: from.id, name: from.name, owner: { name: fromOwner.name, displayName: fromOwner.display_name || null } } : null,
        ...(lite ? {} : { maps: ctx.entries(ids, user?.id ?? null) }),
      },
    });
  }
  /* star someone else's public list (unstarring works even once it's private) */
  if (sub === '/star') {
    if (method !== 'POST') return json(405, { error: 'POST to star.' });
    if (!user) return json(401, { error: 'Sign in to star lists.' });
    if (mine) return json(400, { error: 'You can’t star your own list.' });
    if (tooFast()) return json(429, { error: 'Too many changes. Wait a minute.' });
    const b = await body();
    const had = isStarred(sql, id, user.id);
    const on = typeof b.on === 'boolean' ? b.on : !had;
    if (on && !had) {
      if (!row.public) return json(403, { error: 'This list is private.' });
      const n = sql.get<{ n: number }>('SELECT COUNT(*) n FROM list_stars WHERE user_id = ?', user.id)?.n ?? 0;
      if (n >= STARS_PER_USER) return json(409, { error: `You have ${STARS_PER_USER} starred lists. Unstar some first.` });
      sql.run('INSERT OR IGNORE INTO list_stars (user_id, list_id, at) VALUES (?, ?, ?)', user.id, id, Date.now());
    } else if (!on) sql.run('DELETE FROM list_stars WHERE user_id = ? AND list_id = ?', user.id, id);
    return json(200, { myStar: on, stars: starsOf(sql, id) });
  }
  /* your own copy of someone else's public list: the same maps (the ones you can see) in order, credited */
  if (sub === '/remix') {
    if (method !== 'POST') return json(405, { error: 'POST to remix.' });
    if (!user) return json(401, { error: 'Sign in to remix lists.' });
    if (mine) return json(400, { error: 'It’s already your list.' });
    if (!row.public) return json(403, { error: 'This list is private.' });
    if (tooFast() || limited(`list-new:${user.id}`, limit('lists.list-new.count.2'), limit('lists.list-new.ms.2'))) return json(429, { error: 'Too many new lists. Try again later.' });
    const b = await body();
    const suffix = ' (remix)';
    const name = b.name !== undefined ? cleanListName(b.name) : `${row.name.slice(0, NAME_MAX - suffix.length).trim()}${suffix}`;
    if (!name) return json(400, { error: 'Name the list.' });
    if (blockedText(name)) return json(400, { error: 'That name can’t be used.' });
    const n = sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_lists WHERE user_id = ?', user.id)?.n ?? 0;
    if (n >= LISTS_PER_USER) return json(409, { error: `You have ${LISTS_PER_USER} lists. Delete one first.` });
    const now = Date.now();
    const newId = `l-${randomToken(9).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8).padEnd(6, '0')}`;
    sql.run(
      'INSERT INTO map_lists (id, user_id, name, public, created, updated, description, tags, remixed_from) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)',
      newId, user.id, name, now, now, row.description ?? '', row.tags ?? '', id,
    );
    setItems(newId, idsOf(sql, id).filter(see).slice(0, MAPS_PER_LIST), now);
    return json(200, { list: summary(sql, sql.get<ListRow>('SELECT * FROM map_lists WHERE id = ?', newId)!) });
  }
  if (!mine) return json(user ? 403 : 401, { error: user ? 'Not your list.' : 'Sign in first.' });
  if (method !== 'GET' && tooFast()) return json(429, { error: 'Too many changes. Wait a minute.' });
  const now = Date.now();
  if (!sub && method === 'PUT') {
    const b = await body();
    /* everything checked first, so a refused change leaves the list as it was */
    const name = b.name !== undefined ? cleanListName(b.name) : null;
    if (name !== null && !name) return json(400, { error: 'Name the list.' });
    if (name && blockedText(name)) return json(400, { error: 'That name can’t be used.' });
    const desc = b.description !== undefined ? cleanDesc(b.description) : null;
    if (desc !== null && (typeof b.description !== 'string' || desc.length > LIST_DESC_MAX)) return json(400, { error: `Up to ${LIST_DESC_MAX} characters.` });
    if (desc && blockedText(desc)) return json(400, { error: 'That description can’t be used.' });
    const tags = b.tags !== undefined ? cleanTags(b.tags) : null;
    if (tags?.error) return json(400, { error: tags.error });
    const maps = b.maps !== undefined ? cleanIds(b.maps) : null;
    if (typeof maps === 'string') return json(400, { error: maps });
    if (name !== null) sql.run('UPDATE map_lists SET name = ? WHERE id = ?', name, id);
    if (desc !== null) sql.run('UPDATE map_lists SET description = ? WHERE id = ?', desc, id);
    if (tags) sql.run('UPDATE map_lists SET tags = ? WHERE id = ?', tags.tags.length ? JSON.stringify(tags.tags) : '', id);
    if (typeof b.public === 'boolean') sql.run('UPDATE map_lists SET public = ? WHERE id = ?', b.public ? 1 : 0, id);
    if (maps) {
      const kept = idsOf(sql, id).filter((m) => !see(m) && !maps.includes(m));
      setItems(id, [...maps, ...kept].slice(0, MAPS_PER_LIST), now);
    }
    /* any change counts as an update (Recently updated, "Updated 3 days ago") */
    if (name !== null || desc !== null || tags || typeof b.public === 'boolean' || maps) sql.run('UPDATE map_lists SET updated = ? WHERE id = ?', now, id);
    const after = sql.get<ListRow>('SELECT * FROM map_lists WHERE id = ?', id)!;
    return json(200, { list: { ...summary(sql, after, undefined, undefined, see), description: after.description ?? '', tags: parseTags(after.tags) }, ids: idsOf(sql, id).filter(see) });
  }
  if (sub === '/maps' && method === 'POST') {
    const b = await body();
    if (b.mapIds !== undefined) {
      const many = cleanIds(b.mapIds);
      if (typeof many === 'string') return json(400, { error: many });
      const ids = idsOf(sql, id);
      const on = b.on !== false;
      const next = on ? [...ids, ...many.filter((m) => !ids.includes(m))] : ids.filter((m) => !many.includes(m));
      /* all or none: a list that can't take every map takes none of them */
      if (next.length > MAPS_PER_LIST) return json(409, { error: `A list holds up to ${MAPS_PER_LIST} maps.` });
      /* updated only when maps came or went */
      if (next.length !== ids.length) {
        setItems(id, next, now);
        sql.run('UPDATE map_lists SET updated = ? WHERE id = ?', now, id);
      }
      return json(200, { list: summary(sql, sql.get<ListRow>('SELECT * FROM map_lists WHERE id = ?', id)!), ids: idsOf(sql, id) });
    }
    const mapId = typeof b.mapId === 'string' ? b.mapId : '';
    if (!ctx.mapExists(mapId)) return json(404, { error: 'No such map.' });
    const ids = idsOf(sql, id);
    const on = typeof b.on === 'boolean' ? b.on : !ids.includes(mapId);
    if (on && !ids.includes(mapId)) {
      if (ids.length >= MAPS_PER_LIST) return json(409, { error: `A list holds up to ${MAPS_PER_LIST} maps.` });
      const pos = (sql.get<{ p: number | null }>('SELECT MAX(pos) p FROM map_list_items WHERE list_id = ?', id)?.p ?? -1) + 1;
      sql.run('INSERT INTO map_list_items (list_id, map_id, pos, added) VALUES (?, ?, ?, ?)', id, mapId, pos, now);
      sql.run('UPDATE map_lists SET updated = ? WHERE id = ?', now, id);
    } else if (!on && sql.run('DELETE FROM map_list_items WHERE list_id = ? AND map_id = ?', id, mapId).changes) sql.run('UPDATE map_lists SET updated = ? WHERE id = ?', now, id);
    return json(200, { list: summary(sql, sql.get<ListRow>('SELECT * FROM map_lists WHERE id = ?', id)!, mapId, undefined, see) });
  }
  if (!sub && method === 'DELETE') {
    sql.run('DELETE FROM list_stars WHERE list_id = ?', id);
    sql.run('DELETE FROM list_plays WHERE list_id = ?', id);
    sql.run('DELETE FROM map_list_items WHERE list_id = ?', id);
    sql.run('DELETE FROM map_lists WHERE id = ?', id);
    return json(200, { ok: true });
  }
  return json(405, { error: 'Method not allowed.' });
}
