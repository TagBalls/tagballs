import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { LAYER_FIELDS } from '../shared/map';
import { mapHash, timedOf } from '../shared/runs';
import { CLEAR_FIRST, clearKindOf, type MapClear } from '../shared/mapPin';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { RUST_MAP } from './rustCustom';
import { clearBy, clearers, clearsSchema, saveClear, versionClear, type ClearReport } from './mapClears';
import { logStaff } from './staff';
import { IN_JSON, jsonList } from './sqlChunks';
import { sha256Hex } from './sha256';
import { closeAdventuresOfVersion } from './adventureSchema';
import { errLine } from '../i18n/server';
import { CLEAR_FIRST_LIVE, CLEAR_GATE_LIVE } from '../shared/clearFirstLive';
import { decodeParam, badParam } from './decodeParam';

/* the switches, read through these (tests turn each) */
const clearSwitch = { first: CLEAR_FIRST_LIVE, gate: CLEAR_GATE_LIVE };
export const firstOn = () => clearSwitch.first;
export const ruleOn = () => clearSwitch.first && clearSwitch.gate && MAP_PIN_ON;

/* the map as publishing cleans it (api.ts sets this to cleanPublished; pure) */
let cleaner: (d: MapDef) => MapDef = (d) => d;
export function setClearCleaner(fn: (d: MapDef) => MapDef) {
  cleaner = fn;
}
export function cleanForClear(d: MapDef): MapDef {
  try {
    return cleaner(d);
  } catch {
    return d;
  }
}

/* the top-level keys a clear ignores: the room's look keys and what mapHash already skips */
const CLEAR_LOOK_KEYS: readonly string[] = [...new Set(['id', 'name', 'author', 'description', 'source', ...RUST_MAP.looks])].sort();
/* a layer's own look keys (shared/map.ts LAYER_FIELDS that the room also ignores at the top: signs, wallStyle) */
const CLEAR_LAYER_LOOK_KEYS: readonly string[] = LAYER_FIELDS.filter((k) => RUST_MAP.looks.includes(k));

const canon = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
};
/* what the room plays, as SHA-256 (hex): keys sorted, look keys out */
export function playHash(def: MapDef): string {
  const o: Record<string, unknown> = { ...(def as unknown as Record<string, unknown>) };
  for (const k of CLEAR_LOOK_KEYS) delete o[k];
  if (Array.isArray(o.layers)) {
    o.layers = (o.layers as Record<string, unknown>[]).map((L) => {
      if (!L || typeof L !== 'object') return L;
      const c = { ...L };
      for (const k of CLEAR_LAYER_LOOK_KEYS) delete c[k];
      return c;
    });
  }
  return sha256Hex(canon(o));
}

type ClearMapKind = 'course' | 'race' | 'cap';
function mapKindOf(def: MapDef | null | undefined): ClearMapKind | null {
  if (!def) return null;
  if (timedOf({ ...def, id: 'u-' })?.kind === 'course') return 'course';
  const k = clearKindOf(def);
  return k === 'finish' ? 'race' : k;
}
/* a map with a goal to reach (a course or a Race map) */
const isGoalCourse = (def: MapDef | null | undefined): boolean => {
  const k = mapKindOf(def);
  return k === 'course' || k === 'race';
};
/* one the page can clear alone (Play alone times it); the others clear in a test game on a server */
export const clearRunnable = (def: MapDef | null | undefined): boolean => mapKindOf(def) === 'course';

const made = new WeakSet<Sql>();
export function clearFirstSchema(sql: Sql) {
  if (made.has(sql)) return;
  made.add(sql);
  clearsSchema(sql);
  /* a verified clear run: the play hash, the account, the map it was for when it was a published one, the full hash it
     played, its time (room ticks), when it was played (its token) and checked, its log's key, the hold flags it had,
     and staff = 1 for a staff mark (ticks 0) */
  sql.exec("CREATE TABLE IF NOT EXISTS maker_clears (play TEXT NOT NULL, user_id INTEGER NOT NULL, map_id TEXT, hash TEXT NOT NULL, ticks INTEGER NOT NULL, at INTEGER NOT NULL, verified_at INTEGER NOT NULL, log_h TEXT NOT NULL DEFAULT '', flags TEXT NOT NULL DEFAULT '', staff INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (play, user_id)) WITHOUT ROWID");
  /* a Race map's test game the editor made (its code, the map's full and play hash, who made it), two days */
  sql.exec('CREATE TABLE IF NOT EXISTS clear_rooms (code TEXT PRIMARY KEY, hash TEXT NOT NULL, play TEXT NOT NULL, user_id INTEGER, at INTEGER NOT NULL) WITHOUT ROWID');
  /* a finish one of those rooms reported (best per play hash and account) */
  sql.exec('CREATE TABLE IF NOT EXISTS race_clears (play TEXT NOT NULL, user_id INTEGER NOT NULL, hash TEXT NOT NULL, ticks INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (play, user_id)) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS course_tally (map_id TEXT PRIMARY KEY, finishes INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS maker_label (map_id TEXT PRIMARY KEY, ticks INTEGER) WITHOUT ROWID');
}

interface MakerClear { play: string; userId: number; mapId: string | null; hash: string; ticks: number; at: number; logH: string; flags: string[]; staff?: boolean }
/* kept when it is this account's first or best on that play hash */
export function saveMakerClear(sql: Sql, c: MakerClear, now = Date.now()) {
  clearFirstSchema(sql);
  sql.run(
    `INSERT INTO maker_clears (play, user_id, map_id, hash, ticks, at, verified_at, log_h, flags, staff) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (play, user_id) DO UPDATE SET map_id = excluded.map_id, hash = excluded.hash, ticks = excluded.ticks, at = excluded.at, verified_at = excluded.verified_at, log_h = excluded.log_h, flags = excluded.flags, staff = excluded.staff
     WHERE excluded.ticks < maker_clears.ticks OR maker_clears.staff = 1`,
    c.play, c.userId, c.mapId, c.hash, c.ticks, c.at, now, c.logH, c.flags.join(','), c.staff ? 1 : 0,
  );
}

const ROOM_KEEP_MS = 2 * 864e5;
/* POST /api/rooms with a map from the editor: a Race map's test game, so its finishes can count (raceClear) */
export function noteClearRoom(sql: Sql, code: string, def: MapDef, userId: number | null, now = Date.now()) {
  if (!firstOn() || !MAP_PIN_ON || typeof code !== 'string' || mapKindOf(def) !== 'race') return;
  clearFirstSchema(sql);
  sql.run('INSERT OR REPLACE INTO clear_rooms (code, hash, play, user_id, at) VALUES (?, ?, ?, ?, ?)', code, mapHash(def), playHash(def), userId, now);
  if (Math.random() < 0.02) sql.run('DELETE FROM clear_rooms WHERE at < ?', now - ROOM_KEEP_MS);
}
/* World's `clear?room=<code>` (beside mapClears.ts saveClear, which is unchanged): a finish from an editor test game
   of that exact map counts for a Race map */
export function raceClear(db: Db, c: ClearReport | null, code: string | null, now = Date.now()): boolean {
  if (!firstOn() || !c || !code || c.kind !== 'finish' || !Number.isInteger(c.userId) || !Number.isInteger(c.ticks) || c.ticks < 0) return false;
  clearFirstSchema(db.sql);
  const r = db.sql.get<{ hash: string; play: string; at: number }>('SELECT hash, play, at FROM clear_rooms WHERE code = ?', code);
  if (!r || r.hash !== c.hash || r.at < now - ROOM_KEEP_MS || !db.userById(c.userId)) return false;
  db.sql.run(
    `INSERT INTO race_clears (play, user_id, hash, ticks, at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (play, user_id) DO UPDATE SET hash = excluded.hash, ticks = excluded.ticks, at = excluded.at WHERE excluded.ticks < race_clears.ticks`,
    r.play, c.userId, c.hash, c.ticks, now,
  );
  return true;
}

/* the best clear of `def` (cleaned) by any of `who`, by its kind: a course's verified clear run of its play hash; a
   Race map's, or a finish in its editor test game; a capture map's capture in a server game of its exact hash */
function findClear(db: Db, def: MapDef, who: number[]): MapClear | null {
  const kind = mapKindOf(def);
  const ids = [...new Set(who.filter((x) => Number.isInteger(x)))];
  if (!kind || !ids.length) return null;
  if (kind === 'cap') return clearBy(db, mapHash(def), ids);
  clearFirstSchema(db.sql);
  const play = playHash(def);
  type R = { uid: number; name: string; display_name: string | null; ticks: number; at: number };
  const of = (r: R | undefined): MapClear | null => (r ? { by: r.display_name || r.name, ticks: r.ticks, at: r.at, kind: 'finish', uid: r.uid } : null);
  const mine = of(db.sql.get<R>(`SELECT c.user_id uid, u.name, u.display_name, c.ticks, c.at FROM maker_clears c JOIN users u ON u.id = c.user_id WHERE c.play = ? AND c.user_id IN ${IN_JSON} ORDER BY c.staff, c.ticks, c.at LIMIT 1`, play, jsonList(ids)));
  if (mine || kind === 'course') return mine;
  return of(db.sql.get<R>(`SELECT c.user_id uid, u.name, u.display_name, c.ticks, c.at FROM race_clears c JOIN users u ON u.id = c.user_id WHERE c.play = ? AND c.user_id IN ${IN_JSON} ORDER BY c.ticks, c.at LIMIT 1`, play, jsonList(ids)));
}

const newestStamp = (sql: Sql, mapId: string): MapClear | null => {
  const v = sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 1', mapId);
  return v ? versionClear(sql, v.id) : null;
};

/* ---------- the rule ---------- */

const CLEAR_FIRST_CODE = 'clearFirst';
type ClearPath = 'publish' | 'visibility' | 'version' | 'trash';
interface ClearAsk {
  /* the map as it would be (cleaned), and where it would be seen */
  def: MapDef;
  vis: string;
  /* who may clear it (mapClears.ts clearers) */
  who: number[];
  path: ClearPath;
  /* the published map as it is now (cleaned), its visibility and id: an update, a switch, a restore */
  before?: { def: MapDef; vis: string; mapId?: string } | null;
  /* a staff edit of someone else's map */
  staff?: boolean;
}
interface ClearVerdict {
  refuse: boolean;
  kind: ClearMapKind | null;
  /* the clear to write on the version (and the card's label): found, or a look-only edit's carried over */
  cleared: MapClear | null;
  run: boolean;
  body?: { error: string; needClear: true; code?: string; run?: boolean; kind?: ClearMapKind | null };
}
const RANK: Record<string, number> = { private: 0, unlisted: 1, public: 2 };
const refusal = (kind: ClearMapKind | null, run: boolean) => ({
  error: kind === 'course' ? errLine('map.clearFirst').msg : kind === 'race' ? errLine('map.clearFirstRace').msg : CLEAR_FIRST,
  code: CLEAR_FIRST_CODE, needClear: true as const, run, kind,
});
export function clearRule(db: Db, a: ClearAsk): ClearVerdict {
  const kind = mapKindOf(a.def), run = kind === 'course';
  const who = a.who;
  if (!ruleOn()) {
    const asks = a.path === 'publish' && MAP_PIN_ON && !!clearKindOf(a.def) && !a.staff;
    const c12 = asks ? clearBy(db, mapHash(a.def), who) : null;
    if (asks && !c12) return { refuse: true, kind, cleared: null, run, body: { error: CLEAR_FIRST, needClear: true } };
    const label = firstOn() && !a.staff && (kind === 'course' || kind === 'race') ? (findClear(db, a.def, who) ?? carried(db, a)) : null;
    return { refuse: false, kind, cleared: c12 ?? label, run };
  }
  if (!kind || a.staff) return { refuse: false, kind, cleared: null, run };
  const found = findClear(db, a.def, who);
  const same = (h: (d: MapDef) => string) => !!a.before && h(a.before.def) === h(a.def);
  const wider = !a.before || (RANK[a.vis] ?? 2) > (RANK[a.before.vis] ?? 2);
  let refuse: boolean;
  if (kind === 'cap') refuse = !found && (a.path === 'publish' || wider || !same(mapHash));
  else refuse = !found && a.vis === 'public' && !(a.before?.vis === 'public' && same(playHash));
  const cleared = found ?? (kind !== 'cap' ? carried(db, a) : null);
  return { refuse, kind, cleared, run, ...(refuse ? { body: refusal(kind, run) } : {}) };
}
/* a look-only change of a course or Race map: the clear its version has now goes on (a room finish or a replay) */
function carried(db: Db, a: ClearAsk): MapClear | null {
  if (!a.before?.mapId || playHash(a.before.def) !== playHash(a.def)) return null;
  return newestStamp(db.sql, a.before.mapId);
}

/* a published map's visibility changing to `to` (the switch, a trash restore), its play as it is now: the refusal or
   null. An undelete passes the maker and the visibility it had (its row has neither while deleted; nothing can edit it
   then, so it comes back as it was) */
export function visibilityClear(db: Db, id: string, to: string, path: ClearPath, staff: boolean, was?: { authorId: number | null; vis: string }): string | null {
  const row = db.sql.get<{ def: string; author_id: number | null; visibility: string | null }>('SELECT def, author_id, visibility FROM maps WHERE id = ?', id);
  const author = was ? was.authorId : row?.author_id ?? null;
  if (!row || author === null) return null;
  let def: MapDef;
  try {
    def = cleanForClear(JSON.parse(row.def) as MapDef);
  } catch {
    return null;
  }
  const v = clearRule(db, { def, vis: to, before: { def, vis: was?.vis ?? row.visibility ?? 'public', mapId: id }, who: clearers(db.sql, author, [id]), path, staff });
  return v.refuse ? v.body!.error : null;
}

/* a course's line for cards: its clear's ticks, or NULL (a course with none); not a course: no row */
export function stampLabel(sql: Sql, mapId: string, def: MapDef, cleared: MapClear | null) {
  if (!firstOn()) return;
  clearFirstSchema(sql);
  if (!isGoalCourse(def)) sql.run('DELETE FROM maker_label WHERE map_id = ?', mapId);
  else sql.run('INSERT INTO maker_label (map_id, ticks) VALUES (?, ?) ON CONFLICT (map_id) DO UPDATE SET ticks = excluded.ticks', mapId, cleared ? cleared.ticks : null);
}
export function labelsFor(sql: Sql, ids: string[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  if (!firstOn() || !ids.length) return out;
  clearFirstSchema(sql);
  for (const r of sql.all<{ map_id: string; ticks: number | null }>(`SELECT map_id, ticks FROM maker_label WHERE map_id IN ${IN_JSON}`, jsonList(ids))) out.set(r.map_id, r.ticks);
  return out;
}

/* the newest version of a published map: its clear written on it (map_versions clear_by, clear_uid) */
function stampNewest(sql: Sql, mapId: string, c: MapClear | null) {
  const v = sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 1', mapId);
  if (v) sql.run('UPDATE map_versions SET clear_by = ?, clear_ticks = ?, clear_at = ?, clear_uid = ? WHERE id = ?', c?.by ?? null, c?.ticks ?? null, c?.at ?? null, c?.uid ?? null, v.id);
  /* (a version without its stamp can't be pinned: live adventures pinned to it close, adventureSchema.ts) */
  if (v && !c) closeAdventuresOfVersion(sql, mapId, v.id);
}

/* a clear of a published map's current version by its maker or a co-editor, made after it was published: written on
   the map now, so an existing course is labelled cleared without publishing again */
export function clearPublished(db: Db, mapId: string, userId: number, play: string) {
  const row = db.sql.get<{ def: string; author_id: number | null }>('SELECT def, author_id FROM maps WHERE id = ?', mapId);
  if (!row || row.author_id === null) return false;
  let def: MapDef;
  try {
    def = cleanForClear(JSON.parse(row.def) as MapDef);
  } catch {
    return false;
  }
  const who = clearers(db.sql, row.author_id, [mapId]);
  if (!who.includes(userId) || playHash(def) !== play) return false;
  const c = findClear(db, def, who);
  if (!c) return false;
  stampNewest(db.sql, mapId, c);
  stampLabel(db.sql, mapId, def, c);
  return true;
}

/* a finished run by anyone but the map's maker (World 'run', a verified solo run): one indexed read, one upsert */
export function tallyFinish(sql: Sql, mapId: string, members: number[]) {
  if (!firstOn() || !mapId.startsWith('u-')) return;
  const a = sql.get<{ author_id: number | null }>('SELECT author_id FROM maps WHERE id = ?', mapId);
  if (!a || members.includes(a.author_id ?? -1)) return;
  clearFirstSchema(sql);
  sql.run('INSERT INTO course_tally (map_id, finishes) VALUES (?, 1) ON CONFLICT (map_id) DO UPDATE SET finishes = finishes + 1', mapId);
}

/* the map page's line: the shown version's clear (its stamp); else, for a course, a clear of its play hash made after
   it was published (written on the newest version now), else that it has none. The card's row kept in step on the way */
export function pageClear(db: Db, mapId: string, raw: MapDef | null, cleared: MapClear | undefined, authorId: number | null): { cleared?: MapClear; uncleared?: true; clearRun?: true } {
  if (!firstOn() || !raw || cleared) return {};
  const def = cleanForClear(raw);
  if (!isGoalCourse(def)) return {};
  clearFirstSchema(db.sql);
  const c = authorId !== null ? findClear(db, def, clearers(db.sql, authorId, [mapId])) : null;
  if (c) {
    clearPublished(db, mapId, authorId!, playHash(def));
    return { cleared: c };
  }
  db.sql.run('INSERT OR IGNORE INTO maker_label (map_id, ticks) VALUES (?, NULL)', mapId);
  /* (clearRun: Play alone can clear it, so its maker gets "Clear it"; a Race map clears in a test game) */
  return clearRunnable(def) ? { uncleared: true, clearRun: true } : { uncleared: true };
}

export async function clearMarkRoute(ctx: { db: Db; user: UserRow | null; staff: (u: UserRow) => boolean }, req: Request, path: string): Promise<Response | null> {
  const m = /^\/api\/maps\/([^/]+)\/clear-mark$/.exec(path);
  if (!m) return null;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if (!firstOn()) return json(404, { error: 'Not found.' });
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  const { db, user } = ctx;
  if (!user || !ctx.staff(user)) return json(403, { error: 'Staff only.' });
  const id = decodeParam(m[1]);
  if (id === null) return badParam('map id');
  const row = db.sql.get<{ def: string; author_id: number | null; name: string; author: string }>('SELECT def, author_id, name, author FROM maps WHERE id = ?', id);
  if (!row || row.author_id === null) return json(404, { error: 'No such map.' });
  const b = (await req.json().catch(() => null)) as { cleared?: unknown } | null;
  if (typeof b?.cleared !== 'boolean') return json(400, { error: 'Send { cleared }.' });
  const def = cleanForClear(JSON.parse(row.def) as MapDef);
  const play = playHash(def);
  clearFirstSchema(db.sql);
  if (b.cleared) {
    const kind = mapKindOf(def);
    if (kind === 'cap' && !findClear(db, def, clearers(db.sql, row.author_id, [id]))) saveClear(db, { hash: mapHash(def), userId: row.author_id, kind: 'cap', ticks: 0 });
    else if (!findClear(db, def, clearers(db.sql, row.author_id, [id]))) saveMakerClear(db.sql, { play, userId: row.author_id, mapId: id, hash: mapHash(def), ticks: 0, at: Date.now(), logH: '', flags: [], staff: true });
    const c = findClear(db, def, clearers(db.sql, row.author_id, [id]));
    stampNewest(db.sql, id, c);
    stampLabel(db.sql, id, def, c);
  } else {
    db.sql.run('DELETE FROM maker_clears WHERE play = ?', play);
    db.sql.run('DELETE FROM race_clears WHERE play = ?', play);
    db.sql.run('DELETE FROM map_clears WHERE hash = ?', mapHash(def));
    stampNewest(db.sql, id, null);
    stampLabel(db.sql, id, def, null);
  }
  logStaff(db.sql, user, b.cleared ? 'map cleared' : 'map not cleared', { kind: 'map', ref: id, name: row.name }, `by ${row.author || 'nobody'}`);
  return json(200, { ok: true, cleared: b.cleared });
}
