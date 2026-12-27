import { limit } from './limits';
import { atomic } from './sqlAtomic';
import type { Sql } from './db';
import { isPlus } from './store';
import { limitOf } from '../shared/plusPerks';

/* bytes of map data per draft slot */
const MAP_ROOM_PER_SLOT = limit('mapRoom.MAP_ROOM_PER_SLOT');
/* every account's map data together: World's database is 10 GB and the file caps already claim 6.3 of it (F-3) */
const MAP_ROOM_TOTAL_MAX = limit('mapRoom.MAP_ROOM_TOTAL_MAX');
/* (what the check reads: a test lowers it) */
const siteRoom = { max: MAP_ROOM_TOTAL_MAX };
/* the site total's alert lines (ops.ts mapRoom), as parts of it */
const SITE_ALERT_AT = [0.8, 0.6] as const;
/* the saved versions (draft = 1) of one map: a save point that would pass this is refused (nothing is trimmed for it);
   a map at DRAFT_MAX keeps 8, Sirenamap 25, every map at the p99 size all 50 */
export const MAP_VERSIONS_BYTES = 16_000_000;
/* restores of a published map's version, per account per UTC day: an honest maker restores a few while trying
   something; 50 a day is many times that, and each restore that changes the map is a counted row */
const RESTORES_DAY = 100; /* example value */
export const RESTORES_MSG = 'You restored a lot of versions today. Try again tomorrow.';
const PENDING_MS = 7 * 86_400_000;
const PENDING_PER_DRAFT = limit('mapRoom.PENDING_PER_DRAFT');
const PENDING_BYTES = 16_000_000;

export const mapRoomMax = (owner: { plus_until?: number | null }) => limitOf('drafts', isPlus(owner as never)) * MAP_ROOM_PER_SLOT;

/* bytes a string takes stored (UTF-8), as octet_length counts them; a lone surrogate is stored as 3 */
export function utf8Bytes(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

/* a table that may be missing (a bare test server): 0 */
const sum = (sql: Sql, q: string, ...a: unknown[]) => {
  try {
    return sql.get<{ n: number | null }>(q, ...a)?.n ?? 0;
  } catch {
    return 0;
  }
};

/* The version rows an account owns: under its drafts, its maps and its deleted maps (indexed: map_drafts_user,
   maps_author, map_deletions_author). Without map_deletions (a bare test server, before mapDelete.ts makes it) the
   first two. Each query written out whole (scripts/sql-params-test.ts: no IN list built in code). */
const OWN_BYTES = 'SELECT SUM(octet_length(def)) n FROM map_versions WHERE map_id IN (SELECT id FROM map_drafts WHERE user_id = ? UNION ALL SELECT id FROM maps WHERE author_id = ? UNION ALL SELECT map_id FROM map_deletions WHERE author_id = ?)';
const OWN_BYTES_BARE = 'SELECT SUM(octet_length(def)) n FROM map_versions WHERE map_id IN (SELECT id FROM map_drafts WHERE user_id = ? UNION ALL SELECT id FROM maps WHERE author_id = ?)';
const OWN_MAPS = 'SELECT map_id key, SUM(octet_length(def)) n, COUNT(*) c FROM map_versions WHERE map_id IN (SELECT id FROM map_drafts WHERE user_id = ? UNION ALL SELECT id FROM maps WHERE author_id = ? UNION ALL SELECT map_id FROM map_deletions WHERE author_id = ?) GROUP BY map_id ORDER BY n DESC LIMIT ?';
const OWN_MAPS_BARE = 'SELECT map_id key, SUM(octet_length(def)) n, COUNT(*) c FROM map_versions WHERE map_id IN (SELECT id FROM map_drafts WHERE user_id = ? UNION ALL SELECT id FROM maps WHERE author_id = ?) GROUP BY map_id ORDER BY n DESC LIMIT ?';
function ownRows<T>(full: () => T, bare: () => T, empty: T): T {
  try {
    return full();
  } catch {
    try {
      return bare();
    } catch {
      return empty;
    }
  }
}
const versionBytesOf = (sql: Sql, userId: number) =>
  ownRows(
    () => sql.get<{ n: number | null }>(OWN_BYTES, userId, userId, userId)?.n ?? 0,
    () => sql.get<{ n: number | null }>(OWN_BYTES_BARE, userId, userId)?.n ?? 0,
    0,
  );
/* its published maps' own rows (maps.def), deleted ones too (indexed: maps_author, the primary key) */
const PUB_BYTES = 'SELECT SUM(octet_length(def)) n FROM maps WHERE author_id = ? OR id IN (SELECT map_id FROM map_deletions WHERE author_id = ?)';
const PUB_BYTES_BARE = 'SELECT SUM(octet_length(def)) n FROM maps WHERE author_id = ?';
const publishedBytesOf = (sql: Sql, userId: number) =>
  ownRows(
    () => sql.get<{ n: number | null }>(PUB_BYTES, userId, userId)?.n ?? 0,
    () => sql.get<{ n: number | null }>(PUB_BYTES_BARE, userId)?.n ?? 0,
    0,
  );

/* One account's map data, in bytes. */
function mapBytesOf(sql: Sql, userId: number): number {
  return sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_drafts WHERE user_id = ?', userId) + sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_templates WHERE user_id = ?', userId) + publishedBytesOf(sql, userId) + versionBytesOf(sql, userId);
}

/* What uses an account's room: drafts, templates, published maps, and the version rows of each map (the most first;
   deleted: a map it made that was deleted, whose rows are still kept). */
interface RoomMap { key: string; name: string; bytes: number; n: number; deleted?: true }
interface RoomUse { total: number; drafts: number; templates: number; published: number; versions: number; maps: RoomMap[] }
export function roomUse(sql: Sql, userId: number, top = 50): RoomUse {
  const drafts = sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_drafts WHERE user_id = ?', userId);
  const templates = sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_templates WHERE user_id = ?', userId);
  const published = publishedBytesOf(sql, userId);
  const versions = versionBytesOf(sql, userId);
  type Row = { key: string; n: number; c: number };
  const rows = ownRows(() => sql.all<Row>(OWN_MAPS, userId, userId, userId, top), () => sql.all<Row>(OWN_MAPS_BARE, userId, userId, top), [] as Row[]);
  const maps = rows.map((r): RoomMap => {
    if (r.key.startsWith('d-')) return { key: r.key, name: sql.get<{ name: string }>('SELECT name FROM map_drafts WHERE id = ?', r.key)?.name ?? 'Untitled', bytes: r.n, n: r.c };
    const m = sql.get<{ name: string; author_id: number | null }>('SELECT name, author_id FROM maps WHERE id = ?', r.key);
    return { key: r.key, name: m?.name ?? r.key, bytes: r.n, n: r.c, ...(m && m.author_id !== userId ? { deleted: true as const } : {}) };
  });
  return { total: drafts + templates + published + versions, drafts, templates, published, versions, maps };
}

/* The whole site's: drafts, templates, published maps, every version row and the live sessions' kept copies (every
   account's room, plus what lies outside the rooms). Counted again at most every SITE_MS; each write through
   withMapRoom, a kept or dropped session copy (keepPending, dropPending) and a deleted version (siteChange) change it by
   what they changed, once. Other deletes (a draft for good, an account) show at the next count: until then the figure
   is high, never low, so it can refuse a little early but never lets the site past its total. Past 60% and 80% of the
   total an alert goes out (ops.ts mapRoom: the DevOps page and the phone). */
const SITE_MS = 10 * 60_000;
const site = new WeakMap<Sql, { n: number; at: number }>();
function siteMapBytes(sql: Sql, now = Date.now()): number {
  const s = site.get(sql);
  if (s && now - s.at < SITE_MS) return s.n;
  const n = sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_drafts') + sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_templates') + sum(sql, 'SELECT SUM(octet_length(def)) n FROM maps') + sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_versions') + sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_pending_copies');
  site.set(sql, { n, at: now });
  siteAlert(n);
  return n;
}
/* a write outside withMapRoom changed the site's map data by d bytes (known exactly) */
export function siteChange(sql: Sql, d: number) {
  const s = site.get(sql);
  if (!s || !d) return;
  s.n = Math.max(0, s.n + d);
  if (d > 0) siteAlert(s.n);
}
/* tests: count again now */
const forgetSiteMapBytes = (sql: Sql) => void site.delete(sql);
function siteAlert(n: number) {
  const f = SITE_ALERT_AT.find((p) => n >= p * siteRoom.max);
  if (f) {}
}

const mb = (b: number) => Math.round(b / 1_000_000);
/* a size in a line: MB, or KB under 1 MB */
const sizeText = (b: number) => (b >= 1_000_000 ? `${mb(b)} MB` : `${Math.max(1, Math.round(b / 1000))} KB`);
const short = (s: string) => (s.length > 24 ? `${s.slice(0, 23)}…` : s);

/* The refusal, naming what uses the room and what can go. */
function roomMsg(use: RoomUse, max: number): string {
  const parts = [`drafts ${sizeText(use.drafts)}`];
  if (use.templates) parts.push(`templates ${sizeText(use.templates)}`);
  if (use.published) parts.push(`published maps ${sizeText(use.published)}`);
  if (use.versions) {
    const top = use.maps.slice(0, 3).map((m) => `${short(m.name)}${m.deleted ? ' (deleted)' : ''}`);
    parts.push(`saved versions ${sizeText(use.versions)}${top.length ? ` (most in ${top.join(', ')})` : ''}`);
  }
  return `Your maps use ${mb(use.total)} of ${mb(max)} MB: ${parts.join(', ')}. Delete drafts for good or old versions to make room.`;
}
const SITE_FULL_MSG = 'Map storage is full right now. Try again later.';
/* someone else's draft (an editor's save, a live session): who has to free room */
export const ownerRoomMsg = (owner: string) => `Not saved. ${owner || 'This map’s owner'} is out of room for maps and needs to delete some.`;

export class MapRoomFull extends Error {
  use: RoomUse | null = null;
  constructor(readonly used: number, readonly max: number, readonly siteFull: boolean) {
    super(siteFull ? SITE_FULL_MSG : `Your maps use ${mb(used)} of ${mb(max)} MB.`);
  }
  /* (named once the write is undone, so it says what is really there) */
  named(use: RoomUse) {
    this.use = use;
    if (!this.siteFull) this.message = roomMsg(use, this.max);
    return this;
  }
}

/* One map's saved versions are at MAP_VERSIONS_BYTES (mapVersions.ts recordVersion). */
export class MapVersionsFull extends Error {
  constructor(readonly used: number) {
    super(`This map’s saved versions use ${mb(used)} of ${mb(MAP_VERSIONS_BYTES)} MB. Delete old ones in Draft history to save another.`);
  }
}
const VERSIONS_FULL_OTHERS = 'Not saved. This map’s saved versions are full; its owner can delete old ones.';

export function withMapRoom<T>(sql: Sql, owner: { id: number; plus_until?: number | null }, fn: () => T): T {
  const max = mapRoomMax(owner);
  const before = mapBytesOf(sql, owner.id);
  /* (the site figure before this write: the write is added to it once, below) */
  const site0 = siteMapBytes(sql);
  let grew = 0;
  let out: T;
  try {
    out = atomic(sql, () => {
      const r = fn();
      grew = mapBytesOf(sql, owner.id) - before;
      if (grew > 0) {
        if (before + grew > max) throw new MapRoomFull(before, max, false);
        if (site0 + grew > siteRoom.max) throw new MapRoomFull(before, max, true);
      }
      return r;
    });
  } catch (e) {
    if (e instanceof MapRoomFull && !e.siteFull) e.named(roomUse(sql, owner.id));
    throw e;
  }
  siteChange(sql, grew);
  return out;
}

export const roomBody = (e: MapRoomFull, ownerSaving = true, ownerName = '') => ({
  error: e.siteFull || ownerSaving ? e.message : ownerRoomMsg(ownerName),
  room: { used: e.used, max: e.max, ...(e.siteFull ? { site: true } : {}), ...(ownerSaving && e.use ? { use: e.use } : {}) },
});
export const roomStatus = (e: MapRoomFull) => (e.siteFull ? 503 : 409);
export const versionsBody = (e: MapVersionsFull, ownerSaving = true) => ({ error: ownerSaving ? e.message : VERSIONS_FULL_OTHERS, versions: { used: e.used, max: MAP_VERSIONS_BYTES } });

/* Bytes of map data written by one account a minute (saves that only replace a draft count too: they cost the
   database a write). 40 MB is the largest map the editor saves (DRAFT_MAX) autosaved every 3 s for a minute. */
const MAP_WRITE_MINUTE = 40_000_000;
const writes = new Map<number, { n: number; reset: number }>();
export function writeLimited(userId: number, bytes: number, now = Date.now()): boolean {
  if (writes.size > 5000) for (const [k, w] of writes) if (w.reset < now) writes.delete(k);
  const w = writes.get(userId);
  if (!w || w.reset < now) {
    writes.set(userId, { n: bytes, reset: now + 60_000 });
    return bytes > MAP_WRITE_MINUTE;
  }
  if (w.n + bytes > MAP_WRITE_MINUTE) return true;
  w.n += bytes;
  return false;
}

/* ---------- the database tables (made on first use; an account's rows go with it: deleteMapRoomOf) ---------- */
const ready = new WeakSet<Sql>();
export function mapRoomSchema(sql: Sql) {
  if (ready.has(sql)) return;
  /* restores a day (RESTORES_DAY), kept two days */
  sql.exec('CREATE TABLE IF NOT EXISTS map_restore_day (user_id INTEGER NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (user_id, day))');
  /* publishes (publishFull): one row each, kept a day */
  sql.exec('CREATE TABLE IF NOT EXISTS map_publishes (user_id INTEGER NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_publishes_user ON map_publishes(user_id, at)');
  sql.exec('CREATE TABLE IF NOT EXISTS map_pending_copies (id INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, user_id INTEGER NOT NULL, session TEXT NOT NULL, by_names TEXT NOT NULL, def TEXT NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_pending_copies_doc ON map_pending_copies(doc, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_pending_copies_user ON map_pending_copies(user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_pending_copies_at ON map_pending_copies(at)');
  ready.add(sql);
}
export function deleteMapRoomOf(sql: Sql, userId: number) {
  mapRoomSchema(sql);
  sql.run('DELETE FROM map_restore_day WHERE user_id = ?', userId);
  sql.run('DELETE FROM map_publishes WHERE user_id = ?', userId);
  sql.run('DELETE FROM map_pending_copies WHERE user_id = ?', userId);
  /* (its drafts and templates go too: the site figure is counted again) */
  forgetSiteMapBytes(sql);
}

const dayOf = (now: number) => Math.floor(now / 86_400_000);
export function restoresFull(sql: Sql, userId: number, now = Date.now()): boolean {
  mapRoomSchema(sql);
  return (sql.get<{ n: number }>('SELECT n FROM map_restore_day WHERE user_id = ? AND day = ?', userId, dayOf(now))?.n ?? 0) >= RESTORES_DAY;
}
export function restoreDone(sql: Sql, userId: number, now = Date.now()) {
  mapRoomSchema(sql);
  sql.run('INSERT INTO map_restore_day (user_id, day, n) VALUES (?, ?, 1) ON CONFLICT(user_id, day) DO UPDATE SET n = n + 1', userId, dayOf(now));
  sql.run('DELETE FROM map_restore_day WHERE user_id = ? AND day < ?', userId, dayOf(now) - 1);
}

/* Publishing a map (api.ts POST /api/maps, new maps and updates alike), in the database so a restart of World does not
   reset it: at most hourMax in any hour and dayMax in any 24 hours. Null when there is room, else which window is
   full (0 the hour, 1 the day) and the ms until a publish leaves it. */
const HOUR = 3_600_000, DAY = 86_400_000;
export function publishFull(sql: Sql, userId: number, hourMax: number, dayMax: number, now = Date.now()): { i: 0 | 1; ms: number } | null {
  mapRoomSchema(sql);
  const at = sql.all<{ at: number }>('SELECT at FROM map_publishes WHERE user_id = ? AND at > ? ORDER BY at', userId, now - DAY).map((r) => r.at);
  const hour = at.filter((t) => t > now - HOUR);
  if (hour.length >= hourMax) return { i: 0, ms: Math.max(1, hour[hour.length - hourMax] + HOUR - now) };
  if (at.length >= dayMax) return { i: 1, ms: Math.max(1, at[at.length - dayMax] + DAY - now) };
  return null;
}
export function publishDone(sql: Sql, userId: number, now = Date.now()) {
  mapRoomSchema(sql);
  sql.run('INSERT INTO map_publishes (user_id, at) VALUES (?, ?)', userId, now);
  sql.run('DELETE FROM map_publishes WHERE user_id = ? AND at <= ?', userId, now - DAY);
}

interface PendingCopy { id: number; by: string[]; at: number; until: number; size: number }
/* kept: until when; or not kept (a cap, or the site total) */
type Kept = { kept: true; until: number } | { kept: false };

const PENDING_COLS = 'id, by_names, at, octet_length(def) size';
type PendingRow = { id: number; by_names: string; at: number; size: number };
const names = (s: string): string[] => {
  try {
    const a = JSON.parse(s);
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
const copyOf = (r: PendingRow): PendingCopy => ({ id: r.id, by: names(r.by_names), at: r.at, until: r.at + PENDING_MS, size: r.size });
/* who made the edits: names, at most 6, each at most 40 characters */
const cleanBy = (by: readonly unknown[]) => [...new Set(by.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean))].slice(0, 6);

function expire(sql: Sql, now: number) {
  const q = 'FROM map_pending_copies WHERE at < ? OR doc NOT IN (SELECT id FROM map_drafts)';
  const gone = sql.get<{ n: number | null }>(`SELECT SUM(octet_length(def)) n ${q}`, now - PENDING_MS)?.n ?? 0;
  if (!gone) return;
  sql.run(`DELETE ${q}`, now - PENDING_MS);
  siteChange(sql, -gone);
}
const pendingBytesOf = (sql: Sql, userId: number) => sum(sql, 'SELECT SUM(octet_length(def)) n FROM map_pending_copies WHERE user_id = ?', userId);

export function keepPending(sql: Sql, doc: string, ownerId: number, def: string, now = Date.now(), session = '', by: readonly unknown[] = []): Kept {
  mapRoomSchema(sql);
  expire(sql, now);
  let grew = 0;
  const out = atomic(sql, (): Kept => {
    /* the same map as the newest copy (an autosave with nothing new): nothing more */
    const newest = sql.get<{ at: number; same: number }>('SELECT at, def = ? same FROM map_pending_copies WHERE doc = ? ORDER BY at DESC, id DESC LIMIT 1', def, doc);
    if (newest?.same) return { kept: true, until: newest.at + PENDING_MS };
    const mine = session ? sql.get<{ id: number; by_names: string; n: number; at: number; same: number }>('SELECT id, by_names, octet_length(def) n, at, def = ? same FROM map_pending_copies WHERE doc = ? AND session = ?', def, doc, session) : undefined;
    if (mine?.same) return { kept: true, until: mine.at + PENDING_MS };
    const size = utf8Bytes(def);
    const grow = size - (mine?.n ?? 0);
    if (!mine && (sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_pending_copies WHERE doc = ?', doc)?.n ?? 0) >= PENDING_PER_DRAFT) return { kept: false };
    if (grow > 0 && pendingBytesOf(sql, ownerId) + grow > PENDING_BYTES) return { kept: false };
    if (grow > 0 && siteMapBytes(sql, now) + grow > siteRoom.max) return { kept: false };
    const who = JSON.stringify(cleanBy([...(mine ? names(mine.by_names) : []), ...by]));
    if (mine) sql.run('UPDATE map_pending_copies SET def = ?, at = ?, by_names = ? WHERE id = ?', def, now, who, mine.id);
    else sql.run('INSERT INTO map_pending_copies (doc, user_id, session, by_names, def, at) VALUES (?, ?, ?, ?, ?, ?)', doc, ownerId, session, who, def, now);
    grew = grow;
    return { kept: true, until: now + PENDING_MS };
  });
  siteChange(sql, grew);
  return out;
}
/* a draft's copies, newest first (expired ones are left out) */
export function pendingOf(sql: Sql, doc: string, now = Date.now()): PendingCopy[] {
  mapRoomSchema(sql);
  return sql.all<PendingRow>(`SELECT ${PENDING_COLS} FROM map_pending_copies WHERE doc = ? AND at >= ? ORDER BY at DESC, id DESC`, doc, now - PENDING_MS).map(copyOf);
}
export function pendingCopy(sql: Sql, doc: string, id: number, now = Date.now()): (PendingCopy & { def: string }) | null {
  mapRoomSchema(sql);
  const r = sql.get<PendingRow & { def: string }>(`SELECT ${PENDING_COLS}, def FROM map_pending_copies WHERE doc = ? AND id = ? AND at >= ?`, doc, id, now - PENDING_MS);
  return r ? { ...copyOf(r), def: r.def } : null;
}
export function dropPending(sql: Sql, doc: string, id: number): boolean {
  mapRoomSchema(sql);
  const n = sql.get<{ n: number }>('SELECT octet_length(def) n FROM map_pending_copies WHERE doc = ? AND id = ?', doc, id)?.n;
  if (n === undefined) return false;
  sql.run('DELETE FROM map_pending_copies WHERE doc = ? AND id = ?', doc, id);
  siteChange(sql, -n);
  return true;
}
/* a session's save went through: its own copy is in the draft now */
export function dropSessionCopy(sql: Sql, doc: string, session: string) {
  if (!session) return;
  mapRoomSchema(sql);
  const n = sql.get<{ n: number }>('SELECT octet_length(def) n FROM map_pending_copies WHERE doc = ? AND session = ?', doc, session)?.n;
  if (n === undefined) return;
  sql.run('DELETE FROM map_pending_copies WHERE doc = ? AND session = ?', doc, session);
  siteChange(sql, -n);
}

