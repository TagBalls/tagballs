import type { Db, Sql, UserRow } from './db';
import { isVisibility, type MapVisibility } from '../shared/mapVisibility';
import { setTesting } from './maptests';
import { logStaff } from './staff';
import type { MapDef } from '../shared/map';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { PERMANENT_MSG, isTakenDown, liftTakedown } from './mapPins';
import { cleanForClear, clearPublished, playHash, visibilityClear } from './clearFirst';
import { closeAdventuresOf } from './adventureSchema';
import { decodeParam, badParam } from './decodeParam';

const RANK: Record<string, number> = { private: 0, unlisted: 1, public: 2 };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function visibilitySchema(sql: Sql) {
  try {
    sql.exec("ALTER TABLE maps ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'");
  } catch {
    /* already there */
  }
  sql.exec('CREATE INDEX IF NOT EXISTS maps_visibility ON maps(visibility)');
}

/* what the queries listing maps add to their WHERE: public maps, and the viewer's own (author_id = ?) */
export const LISTED_OR_MINE = "(visibility = 'public' OR author_id = ?)";

/* A map's visibility: built-in and unknown ids are public; null when the published map doesn't exist. */
export function visibilityOf(sql: Sql, id: string): MapVisibility | null {
  if (!id.startsWith('u-')) return 'public';
  const r = sql.get<{ visibility: string }>('SELECT visibility FROM maps WHERE id = ?', id);
  if (!r) return null;
  return isVisibility(r.visibility) ? r.visibility : 'public';
}

/* who's asking: an account id and whether it's an admin, or null for a guest */
export interface Viewer { id: number; admin: boolean }

/* Whether a viewer may open a map with this visibility and maker. */
const canOpen = (vis: MapVisibility, authorId: number | null, viewer: Viewer | null) =>
  vis !== 'private' || (!!viewer && (viewer.admin || (authorId !== null && viewer.id === authorId)));

/* Collaborators on a map (mapShares.ts: through its maker's draft of it) open it whatever its visibility. */
const collaborates = (sql: Sql, id: string, userId: number) => {
  try {
    return !!sql.get("SELECT 1 FROM map_shares s JOIN map_drafts d ON d.id = s.doc JOIN maps m ON m.id = d.published AND m.author_id = d.user_id WHERE d.published = ? AND d.user_id = s.owner_id AND s.user_id = ? AND s.status = 'active' LIMIT 1", id, userId);
  } catch {
    return false;
  }
};

/* Whether a viewer may open map `id` (built-in maps always; missing maps never). */
export function mayOpen(sql: Sql, id: string, viewer: Viewer | null): boolean {
  if (!id.startsWith('u-')) return true;
  const r = sql.get<{ visibility: string; author_id: number | null }>('SELECT visibility, author_id FROM maps WHERE id = ?', id);
  if (!r) return false;
  return canOpen(isVisibility(r.visibility) ? r.visibility : 'public', r.author_id, viewer) || (!!viewer && collaborates(sql, id, viewer.id));
}

/* Every published map that isn't public, with its visibility and maker. Few maps, so lists filter against this. */
export function unlistedMaps(sql: Sql): Unlisted {
  const out: Unlisted = new Map();
  for (const r of sql.all<{ id: string; visibility: string; author_id: number | null }>("SELECT id, visibility, author_id FROM maps WHERE visibility != 'public'")) {
    if (isVisibility(r.visibility)) out.set(r.id, { visibility: r.visibility, author: r.author_id });
  }
  return out;
}

export type Unlisted = Map<string, { visibility: MapVisibility; author: number | null }>;

/* A predicate for one request: whether `viewer` may open each id (private maps that aren't theirs are false).
   `list`: where unlistedMaps comes from (api.ts passes World's kept copy). */
export function openFilter(sql: Sql, viewer: Viewer | null, list: () => Unlisted = () => unlistedMaps(sql)): (id: string) => boolean {
  let hidden: Unlisted | null = null;
  return (id) => {
    if (!id.startsWith('u-')) return true;
    hidden ??= list();
    const h = hidden.get(id);
    return !h || canOpen(h.visibility, h.author, viewer) || (!!viewer && collaborates(sql, id, viewer.id));
  };
}

/* Game history and profiles name the maps games were on: a private map the viewer can't open shows as this. */
const PRIVATE_MAP_NAME = 'Private map';
export function maskPrivate<T extends Record<string, unknown>>(rows: T[], viewer: Viewer | null, sql: Sql, idKey: keyof T, nameKey: keyof T, list?: () => Unlisted): T[] {
  const may = openFilter(sql, viewer, list);
  return rows.map((r) => (typeof r[idKey] === 'string' && !may(r[idKey] as string) ? { ...r, [idKey]: '', [nameKey]: PRIVATE_MAP_NAME } : r));
}

interface VisibilityCtx {
  db: Db;
  user: UserRow | null;
  isAdmin(u: UserRow): boolean;
  /* a map just became public for the first time: the activity feed hears about it then (api.ts) */
  onPublic?(mapId: string, name: string, authorId: number | null): void;
}

/* Sets a map's visibility, with what follows from it. Leaving public ends a Quick Play test (the rotation and picks
   skip non-public maps on their own). */
export function setVisibility(ctx: VisibilityCtx, id: string, vis: MapVisibility, by: UserRow | null) {
  const { db } = ctx;
  const row = db.sql.get<{ name: string; author_id: number | null; author: string; def: string; visibility: string }>('SELECT name, author_id, author, def, visibility FROM maps WHERE id = ?', id);
  if (!row || row.visibility === vis) return;
  if (MAP_PIN_ON && by) {
    if (visibilityBlock(ctx, id, row.visibility, vis, by)) return;
    if (isTakenDown(db.sql, id)) liftTakedown(db.sql, id);
  }
  db.sql.run('UPDATE maps SET visibility = ? WHERE id = ?', vis, id);
  /* (unlisted or private: adventures using it can't play it, so their live ones close: adventureSchema.ts) */
  if (vis !== 'public') closeAdventuresOf(db.sql, id);
  if (vis !== 'public' && row.author_id !== null) setTesting(db, id, row.author_id, JSON.parse(row.def) as MapDef, false);
  if (vis === 'public') ctx.onPublic?.(id, row.name, row.author_id);
  /* (a course gone public on a clear made after it was published: written on its newest version, clearFirst.ts) */
  if (vis === 'public' && row.author_id !== null) clearPublished(db, id, row.author_id, playHash(cleanForClear(JSON.parse(row.def) as MapDef)));
  if (by && row.author_id !== by.id) logStaff(db.sql, by, 'map visibility', { kind: 'map', ref: id, name: row.name }, { detail: `by ${row.author || 'nobody'}`, before: row.visibility, after: vis });
}

/* why `by` may not move a published map from `from` to `to` (MAP_PIN_ON), or null */
function visibilityBlock(ctx: VisibilityCtx, id: string, from: string, to: MapVisibility, by: UserRow): string | null {
  if (ctx.isAdmin(by)) return null;
  if (isTakenDown(ctx.db.sql, id)) return 'Staff took this map down.';
  if (to === 'private' && from !== 'private') return PERMANENT_MSG;
  /* clear it first (clearFirst.ts clearRule, as a publish): widening who sees it needs the clear its kind needs */
  if (RANK[to] > (RANK[from] ?? 2)) return visibilityClear(ctx.db, id, to, 'visibility', false);
  return null;
}

export async function visibilityRoute(ctx: VisibilityCtx, req: Request, path: string): Promise<Response | null> {
  const m = /^\/api\/maps\/([^/]+)\/visibility$/.exec(path);
  if (!m) return null;
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const { db, user } = ctx;
  if (!user) return json(401, { error: 'Sign in first.' });
  const id = decodeParam(m[1]);
  if (id === null) return badParam('map id');
  if (!id.startsWith('u-')) return json(400, { error: 'Built-in maps are always public.' });
  const row = db.sql.get<{ author_id: number | null }>('SELECT author_id FROM maps WHERE id = ?', id);
  if (!row) return json(404, { error: 'No such map.' });
  if (row.author_id !== user.id && !ctx.isAdmin(user)) return json(403, { error: 'Only its maker can do that.' });
  let b: { visibility?: unknown } = {};
  try {
    b = JSON.parse((await req.text()) || '{}');
  } catch {
    /* empty body */
  }
  if (!isVisibility(b.visibility)) return json(400, { error: 'Pick public, unlisted or private.' });
  if (MAP_PIN_ON) {
    const now = db.sql.get<{ visibility: string }>('SELECT visibility FROM maps WHERE id = ?', id)?.visibility ?? 'public';
    const no = now === b.visibility ? null : visibilityBlock(ctx, id, now, b.visibility, user);
    if (no) return json(403, { error: no });
  }
  setVisibility(ctx, id, b.visibility, user);
  return json(200, { visibility: b.visibility });
}
