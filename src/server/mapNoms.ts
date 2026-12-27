import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { queueOf } from '../shared/maps';
import { NOM, nomReady, nomShort, type NomProgress, type NomState, type NomStatus, type Nomination } from '../shared/mapNom';
import { isTakenDown, versionFor } from './mapPins';
import { testEligibility } from './maptests';
import { isPlus } from './store';
import { decodeParam, badParam } from './decodeParam';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const ready = new WeakSet<Sql>();
function nomsSchema(sql: Sql) {
  if (ready.has(sql)) return;
  /* def: the nominated version's map (a copy, so a trimmed version row can't lose it); progress: the numbers then */
  sql.exec(
    "CREATE TABLE IF NOT EXISTS map_noms (id INTEGER PRIMARY KEY, map_id TEXT NOT NULL, author_id INTEGER NOT NULL, by_id INTEGER NOT NULL, by_name TEXT NOT NULL, version_id INTEGER NOT NULL, def TEXT NOT NULL, queue TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, decided INTEGER, decided_by TEXT NOT NULL DEFAULT '', progress TEXT NOT NULL DEFAULT '{}')",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS map_noms_map ON map_noms(map_id, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_noms_author ON map_noms(author_id, status)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_noms_status ON map_noms(status, created)');
  ready.add(sql);
}

type NomRow = { id: number; map_id: string; author_id: number; by_id: number; by_name: string; version_id: number; def: string; queue: string; status: string; note: string; created: number; decided: number | null; decided_by: string; progress: string };
type MapRow = { id: string; def: string; author_id: number | null; author?: string; updated?: number; visibility?: string };

/* the numbers a nomination needs, as they are now (the maker's own games and rating left out) */
function nomProgress(db: Db, mapId: string): NomProgress {
  const author = (db.mapById(mapId) as MapRow | undefined)?.author_id ?? -1;
  const plays = db.mapStat(mapId)?.plays ?? 0;
  const players = db.sql.get<{ n: number }>('SELECT COUNT(DISTINCT gp.user_id) n FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE g.map_id = ? AND gp.user_id != ?', mapId, author)?.n ?? 0;
  const v = db.sql.get<{ up: number; meh: number; down: number }>('SELECT COALESCE(SUM(vote > 0), 0) up, COALESCE(SUM(vote = 0), 0) meh, COALESCE(SUM(vote < 0), 0) down FROM map_votes WHERE map_id = ? AND user_id != ?', mapId, author)!;
  const ratings = v.up + v.meh + v.down;
  return { plays, players, ratings, liked: ratings ? (v.up + v.meh / 2) / ratings : 0 };
}

function nameOf(def: string, fallback: string) {
  try {
    return (JSON.parse(def) as MapDef).name || fallback;
  } catch {
    return fallback;
  }
}

function toNom(db: Db, r: NomRow): Nomination {
  let progress: NomProgress = { plays: 0, players: 0, ratings: 0, liked: 0 };
  try {
    progress = { ...progress, ...(JSON.parse(r.progress) as Partial<NomProgress>) };
  } catch {
    /* none kept */
  }
  const map = db.mapById(r.map_id) as MapRow | undefined;
  return {
    id: r.id, mapId: r.map_id, name: nameOf(map?.def ?? r.def, r.map_id), author: map?.author ?? '', by: r.by_name, version: r.version_id, status: r.status as NomStatus,
    note: r.note, at: r.created, decided: r.decided, decidedBy: r.decided_by, progress, mode: r.queue,
  };
}

/* the maker or an editor on it (mapShares.ts: the maker's draft of the map, shared with an editor role) */
function maySpeakFor(db: Db, row: MapRow, user: UserRow): boolean {
  if (row.author_id === user.id) return true;
  try {
    return !!db.sql.get(
      "SELECT 1 FROM map_shares s JOIN map_drafts d ON d.id = s.doc WHERE d.published = ? AND d.user_id = ? AND s.owner_id = ? AND s.user_id = ? AND s.status = 'active' AND s.role = 'editor' LIMIT 1",
      row.id, row.author_id, row.author_id, user.id,
    );
  } catch {
    /* no shares table yet */
    return false;
  }
}

const slotsFor = (db: Db, authorId: number) => (isPlus(db.sql.get<{ plus_until: number }>('SELECT plus_until FROM users WHERE id = ?', authorId)) ? NOM.plusSlots : NOM.slots);
const waitingOf = (sql: Sql, authorId: number) => sql.get<{ n: number }>("SELECT COUNT(*) n FROM map_noms WHERE author_id = ? AND status = 'pending'", authorId)?.n ?? 0;
const lastOf = (sql: Sql, mapId: string) => sql.get<NomRow>('SELECT * FROM map_noms WHERE map_id = ? ORDER BY created DESC, id DESC LIMIT 1', mapId);
const DAY = 86_400_000;

/* Where a map stands for a nomination, as `user` sees it. `inRotation`: it's in Quick Play's rotation now. */
function nomState(db: Db, mapId: string, user: UserRow | null, inRotation: boolean, now = Date.now()): NomState | null {
  nomsSchema(db.sql);
  const row = db.mapById(mapId) as MapRow | undefined;
  if (!row || row.author_id === null) return null;
  const progress = nomProgress(db, mapId);
  const last = lastOf(db.sql, mapId);
  const declined = last?.status === 'declined' ? last : db.sql.get<NomRow>("SELECT * FROM map_noms WHERE map_id = ? AND status = 'declined' ORDER BY decided DESC LIMIT 1", mapId);
  const until = declined?.decided && declined.decided + NOM.cooldownDays * DAY > now ? declined.decided + NOM.cooldownDays * DAY : 0;
  const used = waitingOf(db.sql, row.author_id);
  const max = slotsFor(db, row.author_id);
  const mine = !!user && maySpeakFor(db, row, user);
  return { progress, ready: nomReady(progress), mine, why: mine ? problem(db, row, progress, inRotation, now) ?? '' : '', last: last ? toNom(db, last) : null, used, max, until, inRotation };
}

/* why this map can't be nominated now, or null */
function problem(db: Db, row: MapRow, progress: NomProgress, inRotation: boolean, now: number): string | null {
  const sql = db.sql;
  if (row.visibility !== 'public') return 'Make it public first.';
  if (isTakenDown(sql, row.id)) return 'Staff took this map down.';
  if (sql.get('SELECT 1 FROM map_tests WHERE map_id = ? AND veto = 1', row.id)) return 'An admin took this map out of Quick Play.';
  if (inRotation) return 'It’s in the rotation already.';
  let def: MapDef;
  try {
    def = JSON.parse(row.def) as MapDef;
  } catch {
    return 'This map doesn’t load.';
  }
  const elig = testEligibility(db, row.id, def);
  if (!elig.ok) return elig.why ?? 'Quick Play can’t play this map.';
  const last = lastOf(sql, row.id);
  if (last?.status === 'pending') return 'Nominated. Map editors will look at it.';
  const declined = sql.get<{ decided: number }>("SELECT decided FROM map_noms WHERE map_id = ? AND status = 'declined' ORDER BY decided DESC LIMIT 1", row.id);
  if (declined && declined.decided + NOM.cooldownDays * DAY > now) {
    const days = Math.ceil((declined.decided + NOM.cooldownDays * DAY - now) / DAY);
    return `Declined. You can nominate it again in ${days} ${days === 1 ? 'day' : 'days'}.`;
  }
  if (!nomReady(progress)) return `Not yet: ${nomShort(progress).join(', ')}.`;
  const max = slotsFor(db, row.author_id!);
  if (waitingOf(sql, row.author_id!) >= max) return max === NOM.slots ? `One nomination at a time. Plus members can have ${NOM.plusSlots}.` : `${max} nominations at a time.`;
  return null;
}

/* Nominates a map; a string says why not. */
function nominate(db: Db, mapId: string, user: UserRow, inRotation: boolean, now = Date.now()): Nomination | string {
  nomsSchema(db.sql);
  const row = db.mapById(mapId) as MapRow | undefined;
  if (!row || row.author_id === null) return 'No such map.';
  if (!maySpeakFor(db, row, user)) return 'Only its maker or editors can nominate it.';
  const progress = nomProgress(db, mapId);
  const bad = problem(db, row, progress, inRotation, now);
  if (bad) return bad;
  const vid = versionFor(db.sql, row);
  const def = JSON.parse(row.def) as MapDef;
  const id = db.sql.run(
    "INSERT INTO map_noms (map_id, author_id, by_id, by_name, version_id, def, queue, status, created, progress) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
    mapId, row.author_id, user.id, user.name, vid, row.def, queueOf(def), now, JSON.stringify(progress),
  ).lastId;
  return toNom(db, db.sql.get<NomRow>('SELECT * FROM map_noms WHERE id = ?', id)!);
}

/* The maker or an editor takes back a waiting nomination (it frees the slot; no wait after). */
function withdraw(db: Db, mapId: string, user: UserRow, now = Date.now()): string | null {
  nomsSchema(db.sql);
  const row = db.mapById(mapId) as MapRow | undefined;
  if (!row) return 'No such map.';
  if (!maySpeakFor(db, row, user)) return 'Only its maker or editors can do that.';
  const last = lastOf(db.sql, mapId);
  if (last?.status !== 'pending') return 'Nothing to withdraw.';
  db.sql.run("UPDATE map_noms SET status = 'withdrawn', decided = ?, decided_by = ? WHERE id = ?", now, user.name, last.id);
  return null;
}

/* the routes; null when the path isn't one of them */
export async function nomRoute(
  ctx: { db: Db; user: UserRow | null; canMaps: (u: UserRow) => boolean; inRotation: (id: string) => boolean; addToRotation: (id: string, queue: string, by: UserRow) => void },
  req: Request,
  path: string,
): Promise<Response | null> {
  const { db, user } = ctx;
  const body = async () => {
    try {
      return (await req.json()) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  const m = /^\/api\/maps\/(u-[^/]+)\/nominate$/.exec(path);
  if (m) {
    const id = decodeParam(m[1]);
    if (id === null) return badParam('map id');
    if (req.method === 'GET') {
      const st = nomState(db, id, user, ctx.inRotation(id));
      return st ? json(200, { state: st }) : json(404, { error: 'No such map.' });
    }
    if (req.method !== 'POST') return json(405, { error: 'Use GET or POST.' });
    if (!user) return json(401, { error: 'Sign in first.' });
    const b = await body();
    if (b.withdraw) {
      const bad = withdraw(db, id, user);
      if (bad) return json(400, { error: bad });
    } else {
      const r = nominate(db, id, user, ctx.inRotation(id));
      if (typeof r === 'string') return json(r === 'No such map.' ? 404 : r.startsWith('Only') ? 403 : 400, { error: r });
    }
    return json(200, { state: nomState(db, id, user, ctx.inRotation(id)) });
  }
  
  return null;
}
