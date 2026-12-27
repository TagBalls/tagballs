/* My maps as a small file system: your drafts, your published maps and maps shared with you (mapShares.ts), in
 folders you make (one level of subfolders at most), with a trash that keeps things TRASH_DAYS days.

 Where things are is per person (map_files: user, key, folder, trashed), so a collaborator files a shared map in
 their own folders. Trash:
   a draft          hidden from Drafts (and from its collaborators); deleted for good after TRASH_DAYS
   a published map  goes private while in the trash (its link stops working for others), back to what it was on
                    restore; deleted for good after TRASH_DAYS, like Unpublish
   a shared map     hidden from you; after TRASH_DAYS you leave it
 Drafts in the trash still count toward the drafts limit (drafts.ts) until they're deleted.

 GET    /api/files                   folders, items, unanswered invites, the drafts count and limit
 GET    /api/files/hashes            { hashes: { key: contentHash } } of your drafts and published maps outside the
                                     trash (the batch import's duplicates, ui/mapBatch.tsx)
 POST   /api/files/folders           { name, parent? }
 POST   /api/files/folders/<id>      { name?, parent? }   rename, or move (parent null: top level)
 DELETE /api/files/folders/<id>      what's in it moves up one level
 POST   /api/files/move              { keys, folder }     folder null: top level
 POST   /api/files/trash             { keys }
 POST   /api/files/restore           { keys }
 POST   /api/files/delete            { keys }             for good, only from the trash */
import { limit } from './limits';
import { contentHash, FOLDER_NAME_MAX, FOLDERS_MAX, thumbRows, TRASH_MS, type FileItem, type FilesList, type Folder } from '../shared/mapFiles';
import { nextId } from './ids';
import { isVisibility, type MapVisibility } from '../shared/mapVisibility';
import type { Db, Sql, UserRow } from './db';
import { DRAFTS_PER_USER, PLUS_DRAFTS } from './drafts';
import { dropDocShares, invitesFor, type SharesCtx } from './mapShares';
import { reindexDoc } from './coEditors';
import { mapDeleted } from './mapVersions';
import { isPlus } from './store';
import { limited } from './auth';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { PERMANENT_MSG, takenDownIds } from './mapPins';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function filesSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS map_folders (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, parent_id INTEGER, created INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_folders_user ON map_folders(user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS map_files (user_id INTEGER NOT NULL, key TEXT NOT NULL, folder_id INTEGER, trashed INTEGER, prev_vis TEXT, PRIMARY KEY (user_id, key))');
  sql.exec('CREATE INDEX IF NOT EXISTS map_files_trashed ON map_files(trashed)');
  /* thumbnails, made once per saved version (rows of tile characters, shared/mapFiles.ts thumbRows) */
  sql.exec('CREATE TABLE IF NOT EXISTS map_thumbs (key TEXT PRIMARY KEY, updated INTEGER NOT NULL, rows TEXT NOT NULL)');
}

export function deleteFilesOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM map_files WHERE user_id = ?', userId);
  sql.run('DELETE FROM map_folders WHERE user_id = ?', userId);
  dropOrphans(sql);
}

/* thumbnails, places and draft versions of drafts and maps that are gone */
export function dropOrphans(sql: Sql) {
  sql.run("DELETE FROM map_thumbs WHERE (key LIKE 'd-%' AND key NOT IN (SELECT id FROM map_drafts)) OR (key LIKE 'u-%' AND key NOT IN (SELECT id FROM maps))");
  sql.run("DELETE FROM map_files WHERE (key LIKE 'd-%' AND key NOT IN (SELECT id FROM map_drafts)) OR (key LIKE 'u-%' AND key NOT IN (SELECT id FROM maps))");
  sql.run("DELETE FROM map_versions WHERE map_id LIKE 'd-%' AND map_id NOT IN (SELECT id FROM map_drafts)");
}

function thumbOf(sql: Sql, key: string, updated: number, def: () => string | undefined): string[] {
  const t = sql.get<{ updated: number; rows: string }>('SELECT updated, rows FROM map_thumbs WHERE key = ?', key);
  if (t && t.updated === updated) return JSON.parse(t.rows) as string[];
  let rows: string[] = [];
  try {
    const d = def();
    rows = d ? thumbRows((JSON.parse(d) as { tiles: string[] }).tiles) : [];
  } catch {
    rows = [];
  }
  sql.run('INSERT INTO map_thumbs (key, updated, rows) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET updated = excluded.updated, rows = excluded.rows', key, updated, JSON.stringify(rows));
  return rows;
}

interface FilesCtx extends Pick<SharesCtx, 'push'> {
  db: Db;
  user: UserRow | null;
  /* sets a published map's visibility, with what follows from it (mapVisibility.ts setVisibility) */
  setVisibility(id: string, vis: MapVisibility, by: UserRow): void;
}

type Kind = 'draft' | 'map' | 'shared';
/* what a key is to this person, or null if it isn't theirs to file */
function kindOf(sql: Sql, userId: number, key: string): Kind | null {
  if (/^d-[a-z0-9]{6,16}$/.test(key)) {
    const d = sql.get<{ user_id: number }>('SELECT user_id FROM map_drafts WHERE id = ?', key);
    if (!d) return null;
    if (d.user_id === userId) return 'draft';
    return sql.get("SELECT 1 FROM map_shares WHERE doc = ? AND user_id = ? AND status = 'active'", key, userId) ? 'shared' : null;
  }
  if (/^u-[a-z0-9]{1,16}$/.test(key)) return sql.get('SELECT 1 FROM maps WHERE id = ? AND author_id = ?', key, userId) ? 'map' : null;
  return null;
}

/* Deletes one thing for good (from the trash, or when its time there is up). */
function destroy(ctx: FilesCtx, user: UserRow, key: string, kind: Kind) {
  const { db } = ctx;
  const sql = db.sql;
  if (kind === 'draft') {
    db.deleteDraft(key, user.id);
    dropDocShares(sql, key);
    sql.run('DELETE FROM map_versions WHERE map_id = ?', key);
    sql.run('DELETE FROM map_files WHERE key = ?', key);
    sql.run('DELETE FROM map_thumbs WHERE key = ?', key);
    ctx.push(key, null, null);
  } else if (kind === 'map' && MAP_PIN_ON) {
    /* published maps are for good (mapPins.ts): one left in the trash from before goes back to what it was */
    const was = sql.get<{ prev_vis: string | null }>('SELECT prev_vis FROM map_files WHERE user_id = ? AND key = ?', user.id, key);
    ctx.setVisibility(key, isVisibility(was?.prev_vis) ? was!.prev_vis as MapVisibility : 'public', user);
    sql.run('UPDATE map_files SET trashed = NULL, prev_vis = NULL WHERE user_id = ? AND key = ?', user.id, key);
  } else if (kind === 'map') {
    const row = db.mapById(key) as { id: string; name?: string; author_id: number | null; author?: string } | undefined;
    if (row) {
      db.deleteMap(key);
      mapDeleted(db, user, row);
    }
    sql.run('DELETE FROM map_files WHERE key = ?', key);
    sql.run('DELETE FROM map_thumbs WHERE key = ?', key);
  } else {
    sql.run('DELETE FROM map_shares WHERE doc = ? AND user_id = ?', key, user.id);
    reindexDoc(sql, key);
    sql.run('DELETE FROM map_files WHERE user_id = ? AND key = ?', user.id, key);
    ctx.push(key, user.id, null);
  }
}

/* Everything that has been in the trash longer than TRASH_DAYS goes for good. Everyone's: run on any files call,
   at most every ten minutes, and always for the person asking. */
let lastSweep = 0;
function purgeTrash(ctx: FilesCtx, now = Date.now(), onlyUser?: number) {
  const sql = ctx.db.sql;
  const cut = now - TRASH_MS;
  const all = onlyUser === undefined || now - lastSweep > 10 * 60_000;
  if (all) {
    lastSweep = now;
    dropOrphans(sql);
  }
  const rows = all
    ? sql.all<{ user_id: number; key: string }>('SELECT user_id, key FROM map_files WHERE trashed IS NOT NULL AND trashed <= ? LIMIT 500', cut)
    : sql.all<{ user_id: number; key: string }>('SELECT user_id, key FROM map_files WHERE user_id = ? AND trashed IS NOT NULL AND trashed <= ?', onlyUser, cut);
  for (const r of rows) {
    const u = ctx.db.userById(r.user_id);
    const kind = u ? kindOf(sql, u.id, r.key) : null;
    if (u && kind) destroy(ctx, u, r.key, kind);
    else sql.run('DELETE FROM map_files WHERE user_id = ? AND key = ?', r.user_id, r.key);
  }
  return rows.length;
}

function listFiles(ctx: FilesCtx, user: UserRow): FilesList {
  const sql = ctx.db.sql;
  const folders: Folder[] = sql.all<{ id: number; name: string; parent_id: number | null }>('SELECT id, name, parent_id FROM map_folders WHERE user_id = ? ORDER BY name COLLATE NOCASE', user.id).map((f) => ({ id: f.id, name: f.name, parent: f.parent_id }));
  const ids = new Set(folders.map((f) => f.id));
  const place = new Map(sql.all<{ key: string; folder_id: number | null; trashed: number | null; prev_vis: string | null }>('SELECT key, folder_id, trashed, prev_vis FROM map_files WHERE user_id = ?', user.id).map((r) => [r.key, r]));
  const plays = new Map(sql.all<{ map_id: string; plays: number }>("SELECT s.map_id, s.plays FROM map_stats s JOIN maps m ON m.id = s.map_id WHERE m.author_id = ? OR s.map_id IN (SELECT d.published FROM map_shares x JOIN map_drafts d ON d.id = x.doc JOIN maps dm ON dm.id = d.published AND dm.author_id = d.user_id WHERE x.user_id = ? AND x.status = 'active')", user.id, user.id).map((r) => [r.map_id, r.plays]));
  const people = new Map(sql.all<{ doc: string; n: number }>('SELECT doc, COUNT(*) n FROM map_shares WHERE owner_id = ? GROUP BY doc', user.id).map((r) => [r.doc, r.n]));
  const where = (key: string) => {
    const p = place.get(key);
    return { folder: p?.folder_id != null && ids.has(p.folder_id) ? p.folder_id : null, trashed: p?.trashed ?? null };
  };
  const draftDef = (id: string) => () => sql.get<{ def: string }>('SELECT def FROM map_drafts WHERE id = ?', id)?.def;
  /* maps staff archived (mapPins.ts): their own place, Archived, and nowhere else */
  const archived = new Set(takenDownIds(sql));
  const items: FileItem[] = [];
  for (const d of sql.all<{ id: string; name: string; w: number; h: number; mode: string; published: string | null; updated: number }>('SELECT id, name, w, h, mode, published, updated FROM map_drafts WHERE user_id = ? ORDER BY updated DESC LIMIT 400', user.id)) {
    items.push({ key: d.id, kind: 'draft', name: d.name, updated: d.updated, w: d.w, h: d.h, mode: d.mode, published: d.published || null, plays: d.published ? plays.get(d.published) ?? 0 : 0, ...where(d.id), thumb: thumbOf(sql, d.id, d.updated, draftDef(d.id)), people: people.get(d.id) ?? 0 });
  }
  for (const m of sql.all<{ id: string; name: string; updated: number; visibility: string; mode: string | null; h: number | null; w: number | null }>(
    "SELECT id, name, updated, visibility, json_extract(def, '$.mode') mode, json_array_length(def, '$.tiles') h, length(json_extract(def, '$.tiles[0]')) w FROM maps WHERE author_id = ? ORDER BY updated DESC LIMIT 400",
    user.id,
  )) {
    const p = place.get(m.id);
    /* in the trash it's private; the badge shows what it goes back to */
    const vis = p?.trashed && isVisibility(p.prev_vis) ? p.prev_vis : isVisibility(m.visibility) ? m.visibility : 'public';
    items.push({ key: m.id, kind: 'map', name: m.name, updated: m.updated, w: m.w ?? 0, h: m.h ?? 0, mode: m.mode ?? 'ctf', visibility: vis, plays: plays.get(m.id) ?? 0, ...where(m.id), ...(archived.has(m.id) ? { archived: true } : {}), thumb: thumbOf(sql, m.id, m.updated, () => (ctx.db.mapById(m.id) as { def?: string } | undefined)?.def) });
  }
  for (const s of sql.all<{ id: string; name: string; w: number; h: number; mode: string; published: string | null; updated: number; role: string; owner: string; owner_display: string | null }>(
    `SELECT d.id, d.name, d.w, d.h, d.mode, d.published, d.updated, s.role, u.name owner, u.display_name owner_display FROM map_shares s JOIN map_drafts d ON d.id = s.doc JOIN users u ON u.id = s.owner_id
     WHERE s.user_id = ? AND s.status = 'active' AND d.user_id = s.owner_id
       AND NOT EXISTS (SELECT 1 FROM map_files f WHERE f.user_id = s.owner_id AND f.key = s.doc AND f.trashed IS NOT NULL)
     ORDER BY d.updated DESC LIMIT 400`,
    user.id,
  )) {
    items.push({ key: s.id, kind: 'shared', name: s.name, updated: s.updated, w: s.w, h: s.h, mode: s.mode, published: s.published || null, plays: s.published ? plays.get(s.published) ?? 0 : 0, ...where(s.id), thumb: thumbOf(sql, s.id, s.updated, draftDef(s.id)), owner: s.owner_display || s.owner, role: s.role === 'editor' ? 'editor' : 'viewer' });
  }
  return { folders, items, invites: invitesFor(sql, user.id), drafts: { count: ctx.db.draftCount(user.id), max: isPlus(user) ? PLUS_DRAFTS : DRAFTS_PER_USER } };
}

/* each draft's and published map's content hash, kept per version (a key and its updated time) */
const hashMemo = new Map<string, { updated: number; hash: string }>();
function hashesOf(sql: Sql, userId: number): Record<string, string> {
  const out: Record<string, string> = {};
  const rows = [
    ...sql.all<{ key: string; updated: number }>('SELECT id key, updated FROM map_drafts WHERE user_id = ? ORDER BY updated DESC LIMIT 400', userId),
    ...sql.all<{ key: string; updated: number }>('SELECT id key, updated FROM maps WHERE author_id = ? ORDER BY updated DESC LIMIT 400', userId),
  ];
  const trashed = new Set(sql.all<{ key: string }>('SELECT key FROM map_files WHERE user_id = ? AND trashed IS NOT NULL', userId).map((r) => r.key));
  for (const r of rows) {
    if (trashed.has(r.key)) continue;
    const m = hashMemo.get(r.key);
    if (m && m.updated === r.updated) {
      out[r.key] = m.hash;
      continue;
    }
    const t = r.key.startsWith('d-')
      ? sql.get<{ mode: string | null; tiles: string | null }>("SELECT json_extract(def, '$.mode') mode, json_extract(def, '$.tiles') tiles FROM map_drafts WHERE id = ?", r.key)
      : sql.get<{ mode: string | null; tiles: string | null }>("SELECT json_extract(def, '$.mode') mode, json_extract(def, '$.tiles') tiles FROM maps WHERE id = ?", r.key);
    let tiles: unknown = [];
    try {
      tiles = JSON.parse(t?.tiles ?? '[]');
    } catch {
      tiles = [];
    }
    const hash = contentHash(t?.mode ?? 'ctf', tiles);
    if (hashMemo.size > 20_000) hashMemo.clear();
    hashMemo.set(r.key, { updated: r.updated, hash });
    out[r.key] = hash;
  }
  return out;
}

const cleanName = (n: unknown) => (typeof n === 'string' ? n.replace(/\s+/g, ' ').trim().slice(0, FOLDER_NAME_MAX) : '');

export async function filesRoute(ctx: FilesCtx, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/files' && !path.startsWith('/api/files/')) return null;
  const { db, user } = ctx;
  const sql = db.sql;
  if (!user) return json(401, { error: 'Sign in to keep your maps in folders.' });
  const method = req.method;
  const now = Date.now();
  let b: Record<string, unknown> = {};
  if (method === 'POST') {
    try {
      b = JSON.parse((await req.text()) || '{}');
    } catch {
      return json(400, { error: 'Bad JSON.' });
    }
    if (limited(`files:${user.id}`, limit('mapFiles.files.count'), limit('mapFiles.files.ms'))) return json(429, { error: 'Too many changes. Wait a moment.' });
  }
  const list = () => json(200, listFiles(ctx, user));

  if (path === '/api/files') {
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    purgeTrash(ctx, now, user.id);
    return list();
  }
  if (path === '/api/files/hashes') {
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    if (limited(`files-hash:${user.id}`, limit('mapFiles.files-hash.count'), limit('mapFiles.files-hash.ms'))) return json(429, { error: 'Wait a moment.' });
    return json(200, { hashes: hashesOf(sql, user.id) });
  }

  const folderOf = (id: unknown) => (Number.isInteger(id) ? sql.get<{ id: number; parent_id: number | null; name: string }>('SELECT id, parent_id, name FROM map_folders WHERE id = ? AND user_id = ?', id, user.id) : undefined);
  const nameTaken = (name: string, parent: number | null, except = -1) =>
    !!sql.get('SELECT 1 FROM map_folders WHERE user_id = ? AND name = ? COLLATE NOCASE AND parent_id IS ? AND id != ?', user.id, name, parent, except);

  if (path === '/api/files/folders') {
    if (method !== 'POST') return json(405, { error: 'Use POST.' });
    const name = cleanName(b.name);
    if (!name) return json(400, { error: 'Name the folder.' });
    let parent: number | null = null;
    if (b.parent !== undefined && b.parent !== null) {
      const p = folderOf(b.parent);
      if (!p) return json(404, { error: 'No such folder.' });
      if (p.parent_id !== null) return json(400, { error: 'Folders go one level deep.' });
      parent = p.id;
    }
    if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_folders WHERE user_id = ?', user.id)?.n ?? 0) >= FOLDERS_MAX) return json(409, { error: `You have ${FOLDERS_MAX} folders. Delete some to make room.` });
    if (nameTaken(name, parent)) return json(409, { error: 'There’s already a folder with that name.' });
    const id = sql.run('INSERT INTO map_folders (id, user_id, name, parent_id, created) VALUES (?, ?, ?, ?, ?)', nextId(sql, 'map_folders'), user.id, name, parent, now).lastId;
    return json(200, { folder: { id, name, parent }, ...listFiles(ctx, user) });
  }

  const fm = /^\/api\/files\/folders\/(\d+)$/.exec(path);
  if (fm) {
    const f = folderOf(Number(fm[1]));
    if (!f) return json(404, { error: 'No such folder.' });
    if (method === 'DELETE') {
      /* what's in it moves up one level */
      sql.run('UPDATE map_files SET folder_id = ? WHERE user_id = ? AND folder_id = ?', f.parent_id, user.id, f.id);
      sql.run('UPDATE map_folders SET parent_id = ? WHERE user_id = ? AND parent_id = ?', f.parent_id, user.id, f.id);
      sql.run('DELETE FROM map_folders WHERE id = ?', f.id);
      return list();
    }
    if (method !== 'POST') return json(405, { error: 'Use POST or DELETE.' });
    let name = f.name, parent = f.parent_id;
    if (b.name !== undefined) {
      name = cleanName(b.name);
      if (!name) return json(400, { error: 'Name the folder.' });
    }
    if (b.parent !== undefined) {
      if (b.parent === null) parent = null;
      else {
        const p = folderOf(b.parent);
        if (!p) return json(404, { error: 'No such folder.' });
        if (p.id === f.id || p.parent_id !== null) return json(400, { error: 'Folders go one level deep.' });
        if (sql.get('SELECT 1 FROM map_folders WHERE parent_id = ? LIMIT 1', f.id)) return json(400, { error: 'Folders go one level deep. Move its folders out first.' });
        parent = p.id;
      }
    }
    if (nameTaken(name, parent, f.id)) return json(409, { error: 'There’s already a folder with that name.' });
    sql.run('UPDATE map_folders SET name = ?, parent_id = ? WHERE id = ?', name, parent, f.id);
    return list();
  }

  const act = /^\/api\/files\/(move|trash|restore|delete)$/.exec(path)?.[1];
  if (!act) return json(404, { error: 'Not found.' });
  if (method !== 'POST') return json(405, { error: 'Use POST.' });
  const keys = Array.isArray(b.keys) ? [...new Set(b.keys.filter((k): k is string => typeof k === 'string'))].slice(0, 200) : [];
  if (!keys.length) return json(400, { error: 'Pick some maps.' });
  let folder: number | null = null;
  if (act === 'move' && b.folder !== null && b.folder !== undefined) {
    const f = folderOf(b.folder);
    if (!f) return json(404, { error: 'No such folder.' });
    folder = f.id;
  }
  let done = 0, kept = 0;
  for (const key of keys) {
    const kind = kindOf(sql, user.id, key);
    if (!kind) continue;
    /* published maps are for good (mapPins.ts): no trash, no delete */
    if (MAP_PIN_ON && kind === 'map' && (act === 'trash' || act === 'delete')) {
      kept++;
      continue;
    }
    const row = sql.get<{ trashed: number | null; prev_vis: string | null }>('SELECT trashed, prev_vis FROM map_files WHERE user_id = ? AND key = ?', user.id, key);
    if (act === 'move') {
      sql.run('INSERT INTO map_files (user_id, key, folder_id) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET folder_id = excluded.folder_id', user.id, key, folder);
    } else if (act === 'trash') {
      if (row?.trashed) continue;
      let prev: string | null = null;
      if (kind === 'map') {
        prev = sql.get<{ visibility: string }>('SELECT visibility FROM maps WHERE id = ?', key)?.visibility ?? 'public';
        ctx.setVisibility(key, 'private', user);
      }
      sql.run('INSERT INTO map_files (user_id, key, trashed, prev_vis) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET trashed = excluded.trashed, prev_vis = excluded.prev_vis', user.id, key, now, prev);
      /* collaborators are put out of a trashed draft's live session; they get it back on restore */
      if (kind === 'draft') ctx.push(key, null, null);
    } else if (act === 'restore') {
      if (!row?.trashed) continue;
      if (kind === 'map') ctx.setVisibility(key, isVisibility(row.prev_vis) ? row.prev_vis : 'public', user);
      sql.run('UPDATE map_files SET trashed = NULL, prev_vis = NULL WHERE user_id = ? AND key = ?', user.id, key);
    } else {
      if (!row?.trashed) continue;
      destroy(ctx, user, key, kind);
    }
    done++;
  }
  if (kept && !done) return json(400, { error: PERMANENT_MSG });
  return json(200, { done, ...(kept ? { kept, note: PERMANENT_MSG } : {}), ...listFiles(ctx, user) });
}
