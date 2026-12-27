import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import type { MapDef } from '../shared/map';
import type { MapPinInfo, PinVersion } from '../shared/mapPin';
import { logStaff } from './staff';
import { closeAdventuresOf } from './adventureSchema';
import { decodeParam, badParam } from './decodeParam';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const ready = new WeakSet<Sql>();
export function pinsSchema(sql: Sql) {
  if (ready.has(sql)) return;
  /* def is a copy, so the pin survives its version row; by_id null: pinned by itself on joining public play */
  sql.exec("CREATE TABLE IF NOT EXISTS map_pins (map_id TEXT PRIMARY KEY, version_id INTEGER NOT NULL, def TEXT NOT NULL, at INTEGER NOT NULL, by_id INTEGER, by_name TEXT NOT NULL DEFAULT '', why TEXT NOT NULL DEFAULT '')");
  ready.add(sql);
}

interface PinRow { map_id: string; version_id: number; def: string; at: number; by_id: number | null; by_name: string; why: string }
type MapRow = { id: string; def: string; author_id: number | null; author?: string; updated?: number; visibility?: string };

export function pinOf(sql: Sql, mapId: string): PinRow | undefined {
  pinsSchema(sql);
  return sql.get<PinRow>('SELECT * FROM map_pins WHERE map_id = ?', mapId);
}

/* the pinned map as public games play it: today's id and maker (a maker change after pinning follows the map) */
export function pinnedDef(db: Db, mapId: string): MapDef | null {
  const p = pinOf(db.sql, mapId);
  if (!p) return null;
  try {
    const row = db.mapById(mapId) as MapRow | undefined;
    const def = JSON.parse(p.def) as MapDef;
    return { ...def, id: mapId, ...(row?.author ? { author: row.author } : {}) };
  } catch {
    return null;
  }
}

/* the version row holding this exact map (the newest one), made when there's none (a map from before versions) */
export function versionFor(sql: Sql, row: MapRow): number {
  const have = sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? AND def = ? ORDER BY id DESC LIMIT 1', row.id, row.def);
  if (have) return have.id;
  return sql.run("INSERT INTO map_versions (id, map_id, def, by_id, by_name, at, note, restored) VALUES (?, ?, ?, ?, ?, ?, '', NULL)", nextId(sql, 'map_versions'), row.id, row.def, row.author_id, row.author ?? '', row.updated ?? Date.now()).lastId;
}

/* Pins a published map to its newest save, unless it's pinned already. Returns the pin (null: no such map). */
export function pinCurrent(db: Db, mapId: string, why = 'joined public play', now = Date.now()): PinRow | null {
  const sql = db.sql;
  const had = pinOf(sql, mapId);
  if (had) return had;
  if (!mapId.startsWith('u-')) return null;
  const row = db.mapById(mapId) as MapRow | undefined;
  if (!row) return null;
  const vid = versionFor(sql, row);
  sql.run('INSERT OR IGNORE INTO map_pins (map_id, version_id, def, at, by_id, by_name, why) VALUES (?, ?, ?, ?, NULL, ?, ?)', mapId, vid, row.def, now, '', why);
  return pinOf(sql, mapId) ?? null;
}

/* a map editor re-pins a map to one of its versions; logged */
function promoteVersion(db: Db, mapId: string, versionId: number, by: UserRow, now = Date.now()): PinRow | string {
  const sql = db.sql;
  const row = db.mapById(mapId) as MapRow | undefined;
  if (!row) return 'No such map.';
  const had = pinOf(sql, mapId);
  if (!had) return 'This map isn’t in the rotation.';
  const v = sql.get<{ id: number; def: string }>('SELECT id, def FROM map_versions WHERE id = ? AND map_id = ?', versionId, mapId);
  if (!v) return 'No such version.';
  if (had.version_id === v.id) return had;
  sql.run('UPDATE map_pins SET version_id = ?, def = ?, at = ?, by_id = ?, by_name = ?, why = ? WHERE map_id = ?', v.id, v.def, now, by.id, by.name, 'promoted', mapId);
  let name = mapId;
  try {
    name = (JSON.parse(row.def) as MapDef).name || mapId;
  } catch {
    /* the id will do */
  }
  logStaff(sql, by, 'promote map', { kind: 'map', ref: mapId, name }, { detail: `by ${row.author || 'nobody'}`, before: `version ${had.version_id}`, after: `version ${v.id}` });
  return pinOf(sql, mapId)!;
}

export function unpin(sql: Sql, mapId: string) {
  pinsSchema(sql);
  sql.run('DELETE FROM map_pins WHERE map_id = ?', mapId);
}

/* Keeps the pins in step with the maps in public play: pins the ones without a pin (their newest save) and unpins the
   ones that left. Idempotent. */
export function syncPins(db: Db, inPlay: Iterable<string>, now = Date.now()): { pinned: string[]; unpinned: string[] } {
  const sql = db.sql;
  pinsSchema(sql);
  const want = new Set([...inPlay].filter((id) => id.startsWith('u-')));
  const have = new Set(sql.all<{ map_id: string }>('SELECT map_id FROM map_pins').map((r) => r.map_id));
  const pinned: string[] = [], unpinned: string[] = [];
  for (const id of want) if (!have.has(id) && pinCurrent(db, id, 'joined public play', now)) pinned.push(id);
  for (const id of have) {
    if (want.has(id)) continue;
    unpin(sql, id);
    unpinned.push(id);
  }
  return { pinned, unpinned };
}

/* POST /api/maps/<id>/pin {version}: map editors promote a version to the rotation */
export async function mapPinRoute(ctx: { db: Db; user: UserRow | null; canMaps: (u: UserRow) => boolean }, req: Request, path: string): Promise<Response | null> {
  const m = /^\/api\/maps\/(u-[^/]+)\/pin$/.exec(path);
  if (!m) return null;
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const { db, user } = ctx;
  if (!user) return json(401, { error: 'Sign in first.' });
  if (!ctx.canMaps(user)) return json(403, { error: 'Map editors only.' });
  let b: { version?: unknown } = {};
  try {
    b = await req.json();
  } catch {
    /* empty */
  }
  if (!Number.isInteger(b.version)) return json(400, { error: 'Send { version }.' });
  const id = decodeParam(m[1]);
  if (id === null) return badParam('map id');
  const r = promoteVersion(db, id, b.version as number, user);
  if (typeof r === 'string') return json(r === 'No such map.' || r === 'No such version.' ? 404 : 400, { error: r });
  return json(200, { pin: { version: r.version_id, at: r.at, by: r.by_name } });
}

/* One version of a published map, as it would play: today's id and maker. The pinned version comes from the pin's
   own copy if its row is gone. A saved version that was never published is the maker's own: only `own` gets it. */
export function versionDef(db: Db, mapId: string, versionId: number, own = false): MapDef | null {
  const row = db.mapById(mapId) as MapRow | undefined;
  if (!row) return null;
  const v = db.sql.get<{ def: string }>(`SELECT def FROM map_versions WHERE id = ? AND map_id = ?${own ? '' : ' AND (draft = 0 OR def = ?)'}`, versionId, mapId, ...(own ? [] : [row.def]));
  const p = v ? null : pinOf(db.sql, mapId);
  const raw = v?.def ?? (p && p.version_id === versionId ? p.def : null);
  if (!raw) return null;
  try {
    return { ...(JSON.parse(raw) as MapDef), id: mapId, ...(row.author ? { author: row.author } : {}) };
  } catch {
    return null;
  }
}

export function pinView(db: Db, mapId: string, own = false): { pin: MapPinInfo; versions: PinVersion[] } | null {
  const p = pinOf(db.sql, mapId);
  const row = p ? (db.mapById(mapId) as MapRow | undefined) : undefined;
  if (!p || !row) return null;
  const rows = db.sql.all<{ id: number; at: number; by_name: string; note: string; same: number }>('SELECT id, at, by_name, note, def = ? same FROM map_versions WHERE map_id = ? AND (? = 1 OR draft = 0 OR def = ? OR id = ?) ORDER BY id DESC', row.def, mapId, own ? 1 : 0, row.def, p.version_id);
  /* the newest row that matches the live map is its newest save (a restore repeats an older row) */
  const latest = rows.find((r) => r.same)?.id ?? rows[0]?.id ?? null;
  const versions: PinVersion[] = rows.map((r) => ({ id: r.id, at: r.at, by: r.by_name, note: r.note, pinned: r.id === p.version_id, latest: r.id === latest }));
  return { pin: { version: p.version_id, at: p.at, by: p.by_name, newer: row.def !== p.def }, versions };
}

export const PERMANENT_MSG = 'Published maps can’t be unpublished. Delete one from its page.';

const downReady = new WeakSet<Sql>();
export function downSchema(sql: Sql) {
  if (downReady.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS map_takedowns (map_id TEXT PRIMARY KEY, by_id INTEGER NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, prev_vis TEXT NOT NULL DEFAULT 'public')");
  downReady.add(sql);
}

export function isTakenDown(sql: Sql, mapId: string): boolean {
  downSchema(sql);
  return !!sql.get('SELECT 1 FROM map_takedowns WHERE map_id = ?', mapId);
}

/* staff take a map down: kept, made private, out of public play, logged. `hide` makes it private (mapVisibility.ts). */
export function takeDown(db: Db, mapId: string, by: UserRow, hide: () => void, now = Date.now()): boolean {
  const sql = db.sql;
  downSchema(sql);
  const row = db.mapById(mapId) as (MapRow & { name?: string }) | undefined;
  if (!row) return false;
  if (isTakenDown(sql, mapId)) return true;
  sql.run('INSERT INTO map_takedowns (map_id, by_id, by_name, at, prev_vis) VALUES (?, ?, ?, ?, ?)', mapId, by.id, by.name, now, row.visibility ?? 'public');
  hide();
  unpin(sql, mapId);
  /* (an adventure whose live version uses it closes: adventureSchema.ts) */
  closeAdventuresOf(sql, mapId, now);
  logStaff(sql, by, 'take down map', { kind: 'map', ref: mapId, name: row.name ?? mapId }, { detail: `by ${row.author || 'nobody'}`, before: row.visibility ?? 'public', after: 'archived' });
  return true;
}

/* every community map staff archived (taken down): out of every list, search, tag count and pick for everyone, its
   maker and staff too (api.ts hiddenMaps); its maker finds it under My maps, Archived (mapFiles.ts) */
export function takenDownIds(sql: Sql): string[] {
  downSchema(sql);
  return sql.all<{ map_id: string }>('SELECT map_id FROM map_takedowns').map((r) => r.map_id);
}

export function liftTakedown(sql: Sql, mapId: string) {
  downSchema(sql);
  sql.run('DELETE FROM map_takedowns WHERE map_id = ?', mapId);
}
