/* Server-side numbered pages for lists too big to send whole (shared/paging.ts has the math; ui/pager.tsx shows them).
   Each answers { <items>, total, page, pages, per }; a page past the end answers the last page. */
import type { Db } from './db';
import { pageOf } from '../shared/paging';
import { cleanTitle, titleClash, titleKey } from '../shared/mapTitles';
import { CO_EDITED } from './coEditors';

/* the profile's Maps tab: maps a page */
const MAPS_BY_PER = 24;

interface MapsByRow { id: string; name: string; mode: string; visibility?: string; up: number; down: number; plays: number; updated: number; coEditor?: boolean; author?: string }

/* One player's published maps and the ones they're a credited co-editor of (coEditors.ts: `coEditor`, with the maker as
   `author`), newest first. `self`: their unlisted and private ones too; `hidden`: ids an admin hid, left out. */
export function mapsByPage(db: Db, authorId: number, o: { self: boolean; hidden: string[]; page: number; per?: number }) {
  const sql = db.sql;
  const vis = o.self ? '' : " AND visibility = 'public'";
  /* names and dates only; the mode is read for the page's own maps */
  const ids = sql.all<{ id: string; name: string; visibility: string; created: number; updated: number; author_id: number | null; author: string }>(
    `SELECT id, name, visibility, created, updated, author_id, author FROM maps WHERE (author_id = ? OR id IN (${CO_EDITED}))${vis} ORDER BY created DESC, id ASC`, authorId, authorId,
  );
  const hidden = new Set(o.hidden);
  const all = ids.filter((r) => !hidden.has(r.id));
  const pg = pageOf(all.length, o.page, o.per ?? MAPS_BY_PER);
  const maps: MapsByRow[] = all.slice(pg.from, pg.to).map((r) => {
    const v = db.voteTotal(r.id);
    const mode = sql.get<{ mode: string | null }>("SELECT json_extract(def, '$.mode') mode FROM maps WHERE id = ?", r.id)?.mode;
    return { id: r.id, name: r.name, mode: mode || 'ctf', ...(r.visibility !== 'public' ? { visibility: r.visibility } : {}), up: v.up, down: v.down, plays: db.mapStat(r.id)?.plays ?? 0, updated: r.updated, ...(r.author_id !== authorId ? { coEditor: true, author: r.author } : {}) };
  });
  return { maps, total: pg.total, page: pg.page, pages: pg.pages, per: pg.per };
}

/* One title per map per author (shared/mapTitles.ts): does `name` clash with another of this author's published maps?
   `self`: the map being saved (left out); `was`: its title now. Keeping a title it already has never clashes, so maps
   that shared a title before the rule still save. */
export function titleTakenBy(sql: Db['sql'], authorId: number | null, name: string, self: string | null, was: string | null): boolean {
  if (authorId === null) return false;
  const want = cleanTitle(name);
  if (was !== null && titleKey(was) === titleKey(want)) return false;
  const others = sql.all<{ name: string }>('SELECT name FROM maps WHERE author_id = ? AND id != ?', authorId, self ?? '');
  return titleClash(want, others.map((r) => r.name));
}
