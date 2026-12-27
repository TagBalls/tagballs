import { visibilityClear } from './clearFirst';
import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { logStaff } from './staff';
import { downSchema, unpin } from './mapPins';
import { setTesting } from './maptests';
import { closeAdventuresOf } from './adventureSchema';
import { decodeParam, badParam } from './decodeParam';

/* the list's Undo shows 10 s; the server keeps the window a little longer for a slow answer */
const UNDO_MS = 30_000;
const BULK_MAX = 50;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const ready = new WeakSet<Sql>();
function deletionsSchema(sql: Sql) {
  if (ready.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS map_deletions (map_id TEXT PRIMARY KEY, author_id INTEGER, by_id INTEGER NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, prev_vis TEXT NOT NULL DEFAULT 'public', draft TEXT)");
  /* a deleted map's rows still count in its maker's room for maps (mapRoom.ts), read by maker on every save */
  sql.exec('CREATE INDEX IF NOT EXISTS map_deletions_author ON map_deletions(author_id)');
  ready.add(sql);
}

interface DeletionRow { map_id: string; author_id: number | null; by_id: number; by_name: string; at: number; prev_vis: string; draft: string | null }

export function deletionOf(sql: Sql, mapId: string): DeletionRow | undefined {
  if (!mapId.startsWith('u-')) return undefined;
  deletionsSchema(sql);
  return sql.get<DeletionRow>('SELECT * FROM map_deletions WHERE map_id = ?', mapId);
}

export function offListIds(sql: Sql): string[] {
  deletionsSchema(sql);
  downSchema(sql);
  return sql.all<{ map_id: string }>('SELECT map_id FROM map_takedowns UNION ALL SELECT map_id FROM map_deletions').map((r) => r.map_id);
}

type MapRow = { id: string; name: string; author: string; author_id: number | null; def: string; visibility: string };

/* delete it (kept): null when done, else why not */
function softDeleteMap(db: Db, mapId: string, by: UserRow, staff: boolean, now = Date.now()): string | null {
  const sql = db.sql;
  deletionsSchema(sql);
  if (!mapId.startsWith('u-')) return 'Built-in maps can’t be deleted here.';
  const row = sql.get<MapRow>('SELECT id, name, author, author_id, def, visibility FROM maps WHERE id = ?', mapId);
  if (!row || deletionOf(sql, mapId)) return 'No such map.';
  const own = row.author_id !== null && row.author_id === by.id;
  if (!own && !staff) return 'Not your map.';
  let draft: string | null = null;
  try {
    draft = sql.get<{ id: string }>('SELECT id FROM map_drafts WHERE published = ? LIMIT 1', mapId)?.id ?? null;
    sql.run('UPDATE map_drafts SET published = NULL WHERE published = ?', mapId);
  } catch {
    /* no drafts table yet */
  }
  sql.run('INSERT INTO map_deletions (map_id, author_id, by_id, by_name, at, prev_vis, draft) VALUES (?, ?, ?, ?, ?, ?, ?)', mapId, row.author_id, by.id, by.name, now, row.visibility, draft);
  if (row.author_id !== null) setTesting(db, mapId, row.author_id, JSON.parse(row.def) as MapDef, false, now);
  sql.run("UPDATE maps SET visibility = 'private', author_id = NULL WHERE id = ?", mapId);
  unpin(sql, mapId);
  /* (an adventure whose live version uses it closes: adventureSchema.ts) */
  closeAdventuresOf(sql, mapId, now);
  if (!own) logStaff(sql, by, 'delete map', { kind: 'map', ref: mapId, name: row.name }, { detail: `by ${row.author || 'nobody'}`, before: row.visibility, after: 'deleted' });
  return null;
}

/* put it back as it was (its maker, its visibility; the draft link if the draft still has none) */
function restoreMap(db: Db, mapId: string, by: UserRow, log = true): string | null {
  const sql = db.sql;
  const d = deletionOf(sql, mapId);
  if (!d) return 'This map isn’t deleted.';
  const row = sql.get<MapRow>('SELECT id, name, author FROM maps WHERE id = ?', mapId);
  if (!row) return 'No such map.';
  /* (clear it first, clearFirst.ts: the same rule; it comes back as it was, so it passes) */
  const no = visibilityClear(db, mapId, d.prev_vis, 'trash', false, { authorId: d.author_id, vis: d.prev_vis });
  if (no) return no;
  sql.run('UPDATE maps SET visibility = ?, author_id = ? WHERE id = ?', d.prev_vis, d.author_id, mapId);
  if (d.draft) {
    try {
      sql.run('UPDATE map_drafts SET published = ? WHERE id = ? AND published IS NULL', mapId, d.draft);
    } catch {
      /* no drafts table */
    }
  }
  sql.run('DELETE FROM map_deletions WHERE map_id = ?', mapId);
  if (log) logStaff(sql, by, 'restore map', { kind: 'map', ref: mapId, name: row.name }, { detail: `by ${row.author || 'nobody'}`, before: 'deleted', after: d.prev_vis });
  return null;
}

interface DeleteCtx {
  db: Db;
  user: UserRow | null;
  staff(u: UserRow): boolean;
  isAdmin(u: UserRow): boolean;
  /* per-account limits (auth.ts limited): true when over */
  limited?(key: string, max: number, windowMs: number): boolean;
  now?: number;
}

const refusedStatus = (no: string) => (no === 'Not your map.' ? 403 : no === 'No such map.' ? 404 : 400);

export function mapDeleteRoute(ctx: DeleteCtx, req: Request, path: string): Response | null | Promise<Response> {
  if (path === '/api/maps/delete') return bulkDelete(ctx, req);
  const m = /^\/api\/maps\/(u-[^/]+)\/(delete|restore)$/.exec(path);
  if (!m) return null;
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const { db, user } = ctx;
  if (!user) return json(401, { error: 'Sign in first.' });
  const id = decodeParam(m[1]);
  if (id === null) return badParam('map id');
  if (m[2] === 'restore') {
    if (!ctx.isAdmin(user)) {
      /* Undo: the one who deleted it, right after (a staff delete's undo is logged as a staff restore) */
      const d = deletionOf(db.sql, id);
      const now = ctx.now ?? Date.now();
      if (!d || d.by_id !== user.id || now - d.at > UNDO_MS) return json(403, { error: 'Admins only.' });
      const no = restoreMap(db, id, user, d.author_id !== user.id);
      return no ? json(400, { error: no }) : json(200, { ok: true });
    }
    const no = restoreMap(db, id, user);
    return no ? json(400, { error: no }) : json(200, { ok: true });
  }
  const no = softDeleteMap(db, id, user, ctx.staff(user));
  return no ? json(refusedStatus(no), { error: no }) : json(200, { ok: true });
}

/* several at once: each one exactly as a single delete; refused ones are named with why, the rest go */
async function bulkDelete(ctx: DeleteCtx, req: Request): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const { db, user } = ctx;
  if (!user) return json(401, { error: 'Sign in first.' });
  if (ctx.limited?.(`map-del:${user.id}`, 10, 60_000)) return json(429, { error: 'Too many deletes. Wait a minute.' });
  let ids: unknown;
  try {
    ids = ((await req.json()) as { ids?: unknown }).ids;
  } catch {
    return json(400, { error: 'Bad request.' });
  }
  if (!Array.isArray(ids) || !ids.length || ids.some((i) => typeof i !== 'string' || i.length > 64)) return json(400, { error: 'Pick some maps.' });
  if (ids.length > BULK_MAX) return json(400, { error: `Up to ${BULK_MAX} maps at once.` });
  const staff = ctx.staff(user);
  const deleted: string[] = [], refused: { id: string; error: string; status: number }[] = [];
  for (const id of [...new Set(ids as string[])]) {
    const no = softDeleteMap(db, id, user, staff);
    if (no) refused.push({ id, error: no, status: refusedStatus(no) });
    else deleted.push(id);
  }
  return json(200, { ok: true, deleted, refused });
}
