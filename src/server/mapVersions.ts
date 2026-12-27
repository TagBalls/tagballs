import { cleanForClear, clearRule } from './clearFirst';
import { clearers } from './mapClears';
import { visibilityOf } from './mapVisibility';
import type { MapDef } from '../shared/map';
import { nextId } from './ids';
import { BUILTIN_BY_ID, builtinAdded, originalOf } from '../shared/maps';
import type { Db, Sql, UserRow } from './db';
import { logStaff } from './staff';
import { saveOverride } from './mapOverrides';
import { pinOf, pinsSchema, unpin } from './mapPins';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { PAGING_LIVE } from '../shared/pagingLive';
import { dupeTitleMsg } from '../shared/mapTitles';
import { titleTakenBy } from './paged';
import { MAP_VERSIONS_BYTES, MapRoomFull, MapVersionsFull, RESTORES_MSG, restoreDone, restoresFull, roomBody, roomStatus, siteChange, withMapRoom } from './mapRoom';
import { atomic } from './sqlAtomic';
import { decodeParam, badParam } from './decodeParam';

const VERSIONS_KEEP = 50;
const NOTE_MAX = 80;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function versionsSchema(sql: Sql) {
  /* by_name is a copy, so the history survives a rename or a deleted account; restored is the version it came from */
  sql.exec("CREATE TABLE IF NOT EXISTS map_versions (id INTEGER PRIMARY KEY, map_id TEXT NOT NULL, def TEXT NOT NULL, by_id INTEGER, by_name TEXT NOT NULL, at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', restored INTEGER)");
  sql.exec('CREATE INDEX IF NOT EXISTS map_versions_map ON map_versions(map_id, id)');
  /* draft: saved from the editor without publishing (recordVersion); every other row is a published version */
  try {
    sql.exec('ALTER TABLE map_versions ADD COLUMN draft INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  /* the clear it was published with (mapClears.ts): who and how fast */
  for (const c of ['clear_by TEXT', 'clear_ticks INTEGER', 'clear_at INTEGER', 'clear_uid INTEGER']) {
    try {
      sql.exec(`ALTER TABLE map_versions ADD COLUMN ${c}`);
    } catch {
      /* already there */
    }
  }
  /* kept: never trimmed (the copy before a guest joins by edit link, draftLinks.ts snapBeforeLink) */
  try {
    sql.exec('ALTER TABLE map_versions ADD COLUMN kept INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  /* rotation versions (mapPins.ts): the cap below keeps a pinned version */
  pinsSchema(sql);
}

const cleanNote = (n: unknown) => (typeof n === 'string' ? n.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX) : '');
type Who = { id: number | null; name: string };

/* true when it kept a row */
function insert(sql: Sql, mapId: string, def: string, by: Who, at: number, note = '', restored: number | null = null, draft = false, kept = false): boolean {
  /* saving the same map again with nothing to say adds nothing; nor does restoring the map as it is */
  const last = sql.get<{ def: string }>('SELECT def FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 1', mapId);
  if (last?.def === def && ((!note && !kept) || restored !== null)) return false;
  sql.run('INSERT INTO map_versions (id, map_id, def, by_id, by_name, at, note, restored, draft, kept) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', nextId(sql, 'map_versions'), mapId, def, by.id, by.name, at, note, restored, draft ? 1 : 0, kept ? 1 : 0);
  if (MAP_PIN_ON) {
    sql.run('DELETE FROM map_versions WHERE map_id = ? AND draft = 1 AND kept = 0 AND id NOT IN (SELECT id FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT ?) AND id NOT IN (SELECT version_id FROM map_pins)', mapId, mapId, VERSIONS_KEEP);
    return true;
  }
  /* (a map's rotation version stays, mapPins.ts) */
  sql.run('DELETE FROM map_versions WHERE map_id = ? AND kept = 0 AND id NOT IN (SELECT id FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT ?) AND id NOT IN (SELECT version_id FROM map_pins)', mapId, mapId, VERSIONS_KEEP);
  return true;
}
const hasVersions = (sql: Sql, mapId: string) => !!sql.get('SELECT 1 FROM map_versions WHERE map_id = ? LIMIT 1', mapId);
/* the saved versions of one map, in bytes (MAP_VERSIONS_BYTES) */
export const savedBytesOf = (sql: Sql, mapId: string) => sql.get<{ n: number | null }>('SELECT SUM(octet_length(def)) n FROM map_versions WHERE map_id = ? AND draft = 1', mapId)?.n ?? 0;

/* the maker a map's rows belong to: its maker now, or (deleted) the one it had (mapDelete.ts map_deletions) */
function makerOf(sql: Sql, mapId: string): number | null {
  const m = sql.get<{ author_id: number | null }>('SELECT author_id FROM maps WHERE id = ?', mapId);
  if (!m) return null;
  if (m.author_id !== null) return m.author_id;
  try {
    return sql.get<{ author_id: number | null }>('SELECT author_id FROM map_deletions WHERE map_id = ?', mapId)?.author_id ?? null;
  } catch {
    return null;
  }
}
export function versionOwner(sql: Sql, mapId: string): { id: number; plus_until: number | null; name: string; display_name: string | null } | null {
  const id = /^d-/.test(mapId) ? sql.get<{ user_id: number }>('SELECT user_id FROM map_drafts WHERE id = ?', mapId)?.user_id : makerOf(sql, mapId);
  return id == null ? null : sql.get<{ id: number; plus_until: number | null; name: string; display_name: string | null }>('SELECT id, plus_until, name, display_name FROM users WHERE id = ?', id) ?? null;
}

export function recordVersion(sql: Sql, mapId: string, def: MapDef, by: UserRow, note?: unknown, kept = false) {
  const write = () => {
    if (!insert(sql, mapId, JSON.stringify(def), { id: by.id, name: by.name }, Date.now(), cleanNote(note) || 'Saved version', null, true, kept) || kept) return;
    const n = savedBytesOf(sql, mapId);
    if (n > MAP_VERSIONS_BYTES) throw new MapVersionsFull(n);
  };
  const owner = versionOwner(sql, mapId);
  if (owner) withMapRoom(sql, owner, write);
  else atomic(sql, write);
}

/* Deletes one version of a map (the maker's choice: room for maps, mapRoom.ts). current: the map's live def (a
   published map), whose newest matching row stays; the one public games play stays too. Null when gone, else why not. */
export function deleteVersion(sql: Sql, mapId: string, vid: number, current: string | null): string | null {
  const v = sql.get<{ id: number; def: string }>('SELECT id, def FROM map_versions WHERE id = ? AND map_id = ?', vid, mapId);
  if (!v) return 'No such version.';
  if (current !== null && v.def === current && sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? AND def = ? ORDER BY id DESC LIMIT 1', mapId, current)?.id === vid) return 'That is the version that is live now.';
  if (sql.get('SELECT 1 FROM map_pins WHERE version_id = ?', vid)) return 'Public games play that version.';
  /* (a nomination waiting on staff names it, mapNoms.ts) */
  try {
    if (sql.get("SELECT 1 FROM map_noms WHERE version_id = ? AND status = 'pending'", vid)) return 'That version is nominated. Wait for the answer.';
  } catch {
    /* no nominations table */
  }
  const n = sql.get<{ n: number }>('SELECT octet_length(def) n FROM map_versions WHERE id = ?', vid)?.n ?? 0;
  sql.run('DELETE FROM map_versions WHERE id = ?', vid);
  /* (the site figure follows at once, mapRoom.ts) */
  siteChange(sql, -n);
  return null;
}

/* A map was just published for the first time: its first version, so the history starts there. */
export function recordFirstPublish(sql: Sql, def: MapDef, by: UserRow, note?: unknown) {
  insert(sql, def.id, JSON.stringify(def), { id: by.id, name: by.name }, Date.now(), cleanNote(note) || 'First published');
}

/* A published map was just saved over `before` (its row as it was). */
export function recordMapSave(sql: Sql, before: { id: string; def: string; author_id: number | null; author?: string; updated?: number }, after: MapDef, by: UserRow, note?: unknown, restored: number | null = null) {
  if (!hasVersions(sql, before.id)) insert(sql, before.id, before.def, { id: before.author_id, name: before.author ?? '' }, before.updated ?? 0);
  insert(sql, before.id, JSON.stringify(after), { id: by.id, name: by.name }, Date.now(), cleanNote(note), restored);
}

const originalJson = (id: string) => JSON.stringify(originalOf(id));
const originalBy = (id: string): Who => {
  const o = originalOf(id);
  return { id: null, name: o.source?.author || o.author || 'TagBalls' };
};

/* An admin saved (or reverted, `def` null) a built-in map; `prev` is the edit that was live before, if any. */
export function recordBuiltinSave(sql: Sql, id: string, prev: { def: string; by: number; at: number } | undefined, def: string | null, by: UserRow, note?: unknown, restored: number | null = null) {
  if (!hasVersions(sql, id)) {
    insert(sql, id, originalJson(id), originalBy(id), builtinAdded(id), 'Original');
    if (prev) insert(sql, id, prev.def, { id: prev.by, name: sql.get<{ name: string }>('SELECT name FROM users WHERE id = ?', prev.by)?.name ?? 'Admin' }, prev.at);
  }
  insert(sql, id, def ?? originalJson(id), { id: by.id, name: by.name }, Date.now(), def ? cleanNote(note) : 'Back to the original', restored);
}

/* A published map is gone: its history goes with it, and an admin removing someone else's map is logged. */
export function mapDeleted(db: Db, by: UserRow, row: { id: string; name?: string; author_id: number | null; author?: string; visibility?: string }) {
  db.sql.run('DELETE FROM map_versions WHERE map_id = ?', row.id);
  unpin(db.sql, row.id);
  if (row.author_id !== by.id) {
    /* the row as it was: the map is already gone */
    const vis = row.visibility ?? 'published';
    logStaff(db.sql, by, 'delete map', { kind: 'map', ref: row.id, name: row.name ?? row.id }, { detail: `by ${row.author || 'nobody'}`, before: vis, after: 'removed' });
  }
}

interface VersionRow { id: number; def: string; by_id: number | null; by_name: string; at: number; note: string; restored: number | null }

interface VersionsCtx {
  db: Db;
  user: UserRow | null;
  isAdmin(u: UserRow): boolean;
}

/* map_moves: every ownership move by the admin route, by map id (added round 3 of map backups; moves before it are only
   in the staff log, by name). Rows stay; an erasure clears the ids (privacy.ts eraseRest). */
const movesReady = new WeakSet<Sql>();
function movesSchema(sql: Sql) {
  if (movesReady.has(sql)) return;
  sql.exec('CREATE TABLE IF NOT EXISTS map_moves (map_id TEXT NOT NULL, at INTEGER NOT NULL, from_id INTEGER, to_id INTEGER, log_id INTEGER)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_moves_map ON map_moves (map_id)');
  movesReady.add(sql);
}

export async function mapVersionsRoute(ctx: VersionsCtx, req: Request, path: string): Promise<Response | null> {
  const m = /^\/api\/maps\/([^/]+)\/(versions|author)(?:\/(\d+)(\/restore)?)?$/.exec(path);
  if (!m) return null;
  const { db, user } = ctx;
  const sql = db.sql;
  const id = decodeParam(m[1]);
  if (id === null) return badParam('map id');
  const builtin = BUILTIN_BY_ID[id];
  const row = builtin ? undefined : (db.mapById(id) as ({ id: string; name: string; def: string; author_id: number | null; author: string; updated: number } | undefined));
  if (!builtin && !row) return json(404, { error: 'No such map.' });
  if (!user) return json(401, { error: 'Sign in first.' });
  const admin = ctx.isAdmin(user);

  if (m[2] === 'author') {
    if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!admin) return json(403, { error: 'Admins only.' });
    if (!row) return json(400, { error: 'Built-in maps keep their maker.' });
    let b: { name?: unknown } = {};
    try { b = await req.json(); } catch { /* empty */ }
    const to = typeof b.name === 'string' ? db.userByName(b.name.trim()) : undefined;
    if (!to) return json(404, { error: 'No player by that name.' });
    sql.run("UPDATE maps SET author_id = ?, author = ?, def = json_set(def, '$.author', ?) WHERE id = ?", to.id, to.name, to.name, id);
    /* a Quick Play test belongs to the maker too */
    try { sql.run('UPDATE map_tests SET author_id = ? WHERE map_id = ?', to.id, id); } catch { /* no tests table */ }
    logStaff(sql, user, 'map author', { kind: 'user', ref: to.name, name: to.name, userId: to.id }, { detail: row.name, before: row.author || 'nobody', after: to.name });
    /* the move by map id, for map backups' restore (mapBackup.ts moveOf): the staff log line holds only the map's name */
    movesSchema(sql);
    const logId = sql.get<{ id: number | null }>("SELECT MAX(id) id FROM admin_log WHERE action = 'map author'")?.id ?? null;
    sql.run('INSERT INTO map_moves (map_id, at, from_id, to_id, log_id) VALUES (?, ?, ?, ?, ?)', id, Date.now(), row.author_id ?? null, to.id, logId);
    return json(200, { author: to.name });
  }

  const maker = row ? makerOf(sql, id) : null;
  if (!admin && !(row && maker === user.id)) return json(403, { error: 'Only its maker can see its versions.' });
  const current = row ? row.def : sql.get<{ def: string }>('SELECT def FROM map_overrides WHERE id = ?', id)?.def ?? originalJson(id);
  const vid = m[3] ? Number(m[3]) : null;
  if (vid === null) {
    if (req.method !== 'GET') return json(405, { error: 'Use GET.' });
    const rows = sql.all<VersionRow & { size: number }>('SELECT id, def, by_id, by_name, at, note, restored, octet_length(def) size FROM map_versions WHERE map_id = ? ORDER BY id DESC', id);
    const when = new Map(rows.map((r) => [r.id, r.at]));
    /* the newest row that matches the live map is the current one (a restore repeats an older row) */
    const live = Math.max(0, rows.findIndex((r) => r.def === current));
    /* the one public games play (mapPins.ts) */
    const pin = MAP_PIN_ON ? pinOf(sql, id)?.version_id ?? null : null;
    const list = rows.map((r, i) => ({ id: r.id, at: r.at, by: r.by_name, note: r.note, restored: r.restored, restoredAt: r.restored ? when.get(r.restored) ?? null : null, current: i === live, size: r.size, ...(pin === r.id ? { pinned: true } : {}) }));
    return json(200, { versions: list, keep: VERSIONS_KEEP });
  }
  if (!m[4] && req.method === 'DELETE') {
    /* one version, the maker's choice (room for maps); built-in maps' history stays */
    if (!row) return json(400, { error: 'Built-in maps keep their history.' });
    const no = deleteVersion(sql, id, vid, maker === null || maker === row.author_id ? row.def : null);
    if (no) return json(no === 'No such version.' ? 404 : 409, { error: no });
    if (maker !== user.id) logStaff(sql, user, 'delete map version', { kind: 'map', ref: id, name: row.name }, `by ${row.author || 'nobody'}, version ${vid}`);
    return json(200, { ok: true });
  }
  const v = sql.get<VersionRow>('SELECT id, def, by_id, by_name, at, note, restored FROM map_versions WHERE id = ? AND map_id = ?', vid, id);
  if (!v) return json(404, { error: 'No such version.' });
  const map = { ...(JSON.parse(v.def) as MapDef), id };
  if (!m[4]) {
    if (req.method !== 'GET') return json(405, { error: 'Use GET or DELETE.' });
    return json(200, { version: { id: v.id, at: v.at, by: v.by_name, note: v.note }, map });
  }
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (row) {
    /* a deleted map isn't restored here (mapDelete.ts brings it back) */
    if (row.author_id === null && maker !== null) return json(400, { error: 'This map is deleted.' });
    /* it keeps today's maker, whoever saved the old version */
    const d: MapDef = { ...map, author: row.author };
    /* the map as it is already: nothing to do, nothing kept */
    if (JSON.stringify(d) === JSON.stringify({ ...(JSON.parse(row.def) as MapDef), id, author: row.author })) return json(200, { map: d, same: true });
    /* paced in the database (mapRoom.ts RESTORES_DAY), but not staff on someone else's map */
    const own = row.author_id === user.id;
    if (own && restoresFull(sql, user.id)) return json(429, { error: RESTORES_MSG });
    /* one title per map per author (shared/mapTitles.ts): an old title another of their maps has taken since */
    if (PAGING_LIVE && titleTakenBy(sql, row.author_id, String(map.name ?? ''), id, row.name)) return json(409, { error: dupeTitleMsg(String(map.name ?? '')), title: true });
    /* clear it first (clearFirst.ts clearRule, as a publish would: a version that plays differently needs its clear;
       staff on someone else's map are not asked) */
    if (row.author_id !== null) {
      const vis = visibilityOf(sql, id) ?? 'public';
      const cv = clearRule(db, { def: cleanForClear(d), vis, who: clearers(sql, row.author_id, [id]), path: 'version', before: { def: cleanForClear(JSON.parse(row.def) as MapDef), vis, mapId: id }, staff: admin && row.author_id !== user.id });
      if (cv.refuse) return json(400, cv.body);
    }
    /* the new row counts in the maker's room for maps (mapRoom.ts): refused, nothing kept, when it would not fit */
    const write = () => {
      db.updateMap(d.name, JSON.stringify(d), Date.now(), id);
      recordMapSave(sql, row, d, user, '', v.id);
    };
    const owner = row.author_id !== null ? versionOwner(sql, id) : null;
    try {
      if (owner) withMapRoom(sql, owner, write);
      else atomic(sql, write);
    } catch (e) {
      if (e instanceof MapRoomFull) return json(roomStatus(e), roomBody(e, own, owner?.display_name || owner?.name || ''));
      throw e;
    }
    if (own) restoreDone(sql, user.id);
    if (row.author_id !== user.id) logStaff(sql, user, 'restore map', { kind: 'map', ref: id, name: row.name }, `by ${row.author || 'nobody'}, version ${v.id}`);
    return json(200, { map: d });
  }
  const saved = saveOverride(sql, id, map, user, '', v.id);
  logStaff(sql, user, 'restore map', { kind: 'map', ref: id, name: builtin!.name }, `built-in, version ${v.id}`);
  return json(200, { map: saved });
}
