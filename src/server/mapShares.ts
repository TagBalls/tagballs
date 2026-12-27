import { limit } from './limits';
import type { MapDef } from '../shared/map';
import { COLLABORATORS_MAX, isShareRole, thumbRows, type DocRole, type ShareInvite, type ShareNote, type SharePerson } from '../shared/mapFiles';
import { readCapped } from './readCapped';
import { limited, randomToken } from './auth';
import type { Db, Sql, UserRow } from './db';
import { cleanDraft, DRAFT_MAX, DRAFTS_PER_USER, PLUS_DRAFTS } from './drafts';
import { deleteVersion, recordVersion, savedBytesOf } from './mapVersions';
import { draftLinksSchema, dropDocLinks, joinByEditLink, linkFor, snapBeforeLink } from './draftLinks';
import { LINK_SIGN_IN_MSG } from '../shared/draftLinks';
import { notify } from './notify';
import { unseenBy } from './kidText';
import { isKid } from './privacy';
import { choice, areFriends } from './privacyChoices';
import { INVITE_SHUT } from '../shared/privacyChoices';
import { isPlus } from './store';
import { coEditorsSchema, editorNamesOf, reindexDoc, reindexUser } from './coEditors';
import { draftKey, ownMapId } from './draftOwn';
import { closeAdventuresOfEditors } from './adventureSchema';
import { MAP_VERSIONS_BYTES, MapRoomFull, MapVersionsFull, dropSessionCopy, keepPending, ownerRoomMsg, roomBody, roomStatus, utf8Bytes, versionsBody, withMapRoom, writeLimited } from './mapRoom';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* two cleaned maps (drafts.ts cleanDraft) alike, whatever their ids */
const sameMap = (a: MapDef, b: MapDef) => JSON.stringify({ ...a, id: '' }) === JSON.stringify({ ...b, id: '' });
/* a draft's map, cleaned as a save would be */
function draftMap(sql: Sql, doc: string): MapDef | null {
  try {
    const was = sql.get<{ def: string }>('SELECT def FROM map_drafts WHERE id = ?', doc)?.def;
    const d = was ? cleanDraft(JSON.parse(was)) : null;
    return d && typeof d === 'object' ? d : null;
  } catch {
    return null;
  }
}
/* saved versions a person may add in an hour, on top of 30 a minute (each is an explicit "Save version" or save point) */
const VERSIONS_HOUR = 100; /* example value */
const isDocId = (id: string) => /^d-[a-z0-9]{6,16}$/.test(id);
const shown = (u: { name: string; display_name?: string | null }) => u.display_name || u.name;

export function sharesSchema(sql: Sql) {
  /* status: invited (waiting for an answer) or active */
  sql.exec('CREATE TABLE IF NOT EXISTS map_shares (doc TEXT NOT NULL, owner_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, answered INTEGER, PRIMARY KEY (doc, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS map_shares_user ON map_shares(user_id, status)');
  /* and the draft's links (draftLinks.ts) */
  draftLinksSchema(sql);
  /* who edited (coEditors.ts) */
  coEditorsSchema(sql);
}

export const docOwner = (sql: Sql, doc: string) => sql.get<{ user_id: number }>('SELECT user_id FROM map_drafts WHERE id = ?', doc)?.user_id ?? null;

/* Someone's role on a shared draft, or null. */
export function roleOn(sql: Sql, doc: string, userId: number): DocRole | null {
  const owner = docOwner(sql, doc);
  if (owner === null) return null;
  if (owner === userId) return 'owner';
  const r = sql.get<{ role: string }>("SELECT role FROM map_shares WHERE doc = ? AND user_id = ? AND status = 'active'", doc, userId);
  return r && isShareRole(r.role) ? r.role : null;
}

/* Whether someone collaborates on a published map (through its maker's draft of it). */
export const collaboratesOn = (sql: Sql, mapId: string, userId: number) =>
  !!sql.get("SELECT 1 FROM map_shares s JOIN map_drafts d ON d.id = s.doc JOIN maps m ON m.id = d.published AND m.author_id = d.user_id WHERE d.published = ? AND d.user_id = s.owner_id AND s.user_id = ? AND s.status = 'active' LIMIT 1", mapId, userId);

/* The credited editors on a published map, for its byline (coEditors.ts). */
export const mapCollaborators = (sql: Sql, mapId: string): string[] => editorNamesOf(sql, mapId);

/* how many people a draft is shared with (invited or in) */
const peopleOn = (sql: Sql, doc: string) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_shares WHERE doc = ?', doc)?.n ?? 0;
export const activeOn = (sql: Sql, doc: string) => sql.get<{ n: number }>("SELECT COUNT(*) n FROM map_shares WHERE doc = ? AND status = 'active'", doc)?.n ?? 0;

/* An account is gone: its shares both ways. */
export function deleteMapSharesOf(sql: Sql, userId: number) {
  reindexUser(sql, userId);
  sql.run('DELETE FROM map_shares WHERE user_id = ? OR owner_id = ?', userId, userId);
}
/* A draft is gone: everyone on it (and their live adventures using its map close: adventureSchema.ts). */
export function dropDocShares(sql: Sql, doc: string) {
  reindexDoc(sql, doc);
  const had = sql.all<{ owner_id: number; user_id: number }>('SELECT owner_id, user_id FROM map_shares WHERE doc = ?', doc);
  sql.run('DELETE FROM map_shares WHERE doc = ?', doc);
  if (had.length) closeAdventuresOfEditors(sql, had[0].owner_id, had.map((r) => r.user_id));
  dropDocLinks(sql, doc);
}

/* Opening a live session on a shared draft (cowork.ts): who you are there and the map, or why not. key: a draft
   link's token (draftLinks.ts), for people who aren't on it (guests too: name empty, userId null). via: the link
   they're in by, so turning it off puts them out; an edit link adds a signed-in person to People instead. */
export function editOpen(db: Db, doc: string, user: UserRow | null, key?: string | null): { role: DocRole; map: MapDef; name: string; userId: number | null; via?: 'view' | 'edit'; kid?: true } | { error: string } {
  if (!isDocId(doc)) return { error: 'That map link is broken.' };
  let role = user ? roleOn(db.sql, doc, user.id) : null;
  let via: 'view' | 'edit' | undefined;
  const link = role === 'owner' || role === 'editor' ? null : linkFor(db.sql, doc, key);
  if (link) {
    if (link.signedIn && !user) return { error: LINK_SIGN_IN_MSG };
    if (link.kind === 'edit' && user) {
      const j = joinByEditLink(db, doc, user);
      if (j === 'editor') role = 'editor';
      else if (j === 'room' && !role) return { error: ownerRoomMsg(ownerName(db, doc)) };
    } else if (!role) {
      role = link.kind === 'edit' ? 'editor' : 'viewer';
      via = link.kind;
    }
  }
  if (!user && !role) return { error: key ? 'This link doesn’t work. Ask the owner for a new one.' : 'Sign in to edit shared maps.' };
  if (!role) return { error: docOwner(db.sql, doc) === null ? 'This map was deleted.' : 'You don’t have access to this map.' };
  const row = db.sql.get<{ def: string; user_id: number; updated: number }>('SELECT def, user_id, updated FROM map_drafts WHERE id = ?', doc)!;
  if (role !== 'owner' && db.sql.get('SELECT 1 FROM map_files WHERE user_id = ? AND key = ? AND trashed IS NOT NULL', row.user_id, doc)) return { error: 'This map is in its owner’s trash.' };
  if (via === 'edit' && snapBeforeLink(db, doc, 'a guest') === 'room') return { error: ownerRoomMsg(ownerName(db, doc)) };
  const map = JSON.parse(row.def) as MapDef;
  /* kid: under 13 (privacy.ts isKid): the session sends it no typed chat line and takes none from it (cowork.ts) */
  return { role, map, name: user ? shown(user) : '', userId: user?.id ?? null, ...(via ? { via } : {}), ...(isKid(user) ? { kid: true as const } : {}) };
}

const ownerName = (db: Db, doc: string) => {
  const id = docOwner(db.sql, doc);
  const u = id !== null ? db.userById(id) : undefined;
  return u ? shown(u) : '';
};

export type EditRefused = { owner: string; others: string; kept: number | false };
type EditSaved = number | EditRefused | null;
export const editSaveAnswer = (r: EditSaved) => (r && typeof r === 'object' ? { at: null, refused: r } : { at: r });
/* the session a save comes from (cowork.ts EditSession.epoch) and who made its edits since the last save */
export interface EditFrom { session?: string; by?: readonly unknown[] }

export function editSave(db: Db, doc: string, def: MapDef, from: EditFrom = {}): EditSaved {
  const row = db.sql.get<{ user_id: number; published: string | null }>('SELECT user_id, published FROM map_drafts WHERE id = ?', doc);
  if (!row) return null;
  /* the published map it updates stays, whatever id the session's copy has */
  const clean = cleanDraft({ ...def, id: row.published ?? def.id });
  if (typeof clean === 'string') return null;
  const body = JSON.stringify(clean);
  if (utf8Bytes(body) > DRAFT_MAX) return { owner: TOO_LARGE, others: TOO_LARGE, kept: false };
  const now = Date.now();
  const w = Math.max(0, ...clean.tiles.map((r) => r.length)), h = clean.tiles.length;
  const published = row.published ?? ownMapId(db.sql, row.user_id, clean.id);
  const owner = db.userById(row.user_id);
  if (!owner) return null;
  const session = typeof from.session === 'string' ? from.session.slice(0, 40) : '';
  try {
    const at = withMapRoom(db.sql, owner, () => db.updateDraft(doc, row.user_id, clean.name, body, w, h, clean.mode, published, now)) ? now : null;
    if (at) dropSessionCopy(db.sql, doc, session);
    return at;
  } catch (e) {
    if (!(e instanceof MapRoomFull)) throw e;
    const k = keepPending(db.sql, doc, row.user_id, body, now, session || OLD_ROOM_SESSION, Array.isArray(from.by) ? from.by : []);
    return { owner: e.message, others: e.siteFull ? e.message : ownerRoomMsg(shown(owner)), kept: k.kept ? k.until : false };
  }
}
const TOO_LARGE = 'Not saved. This map is too large to save as a draft.';
/* the copy slot of a room that sends no session id (a session id is base36, never a colon) */
const OLD_ROOM_SESSION = ':old';

function draftForMap(db: Db, user: UserRow, mapId: string): string | Response {
  const m = db.mapById(mapId) as { def: string; author_id: number | null; name: string } | undefined;
  if (!m) return json(404, { error: 'No such map.' });
  if (m.author_id !== user.id) return json(403, { error: 'Only its owner can share it.' });
  const d = db.sql.get<{ id: string }>('SELECT id FROM map_drafts WHERE user_id = ? AND published = ? ORDER BY updated DESC LIMIT 1', user.id, mapId);
  if (d) return d.id;
  const max = isPlus(user) ? PLUS_DRAFTS : DRAFTS_PER_USER;
  if (db.draftCount(user.id) >= max) return json(409, { error: `You have ${max} drafts. Delete some to make room.` });
  const def = cleanDraft(JSON.parse(m.def));
  if (typeof def === 'string') return json(400, { error: def });
  const id = `d-${randomToken(9).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10).padEnd(6, '0')}`;
  const now = Date.now();
  try {
    withMapRoom(db.sql, user, () => db.insertDraft(id, user.id, def.name, JSON.stringify(def), Math.max(0, ...def.tiles.map((r) => r.length)), def.tiles.length, def.mode, mapId, now));
  } catch (e) {
    if (e instanceof MapRoomFull) return json(roomStatus(e), roomBody(e));
    throw e;
  }
  return id;
}

function people(db: Db, doc: string): SharePerson[] {
  const owner = docOwner(db.sql, doc);
  const out: SharePerson[] = [];
  const o = owner !== null ? db.userById(owner) : undefined;
  if (o) out.push({ id: o.id, name: o.name, display: o.display_name || null, role: 'owner', pending: false });
  for (const r of db.sql.all<{ id: number; name: string; display_name: string | null; role: string; status: string }>(
    'SELECT u.id, u.name, u.display_name, s.role, s.status FROM map_shares s JOIN users u ON u.id = s.user_id WHERE s.doc = ? ORDER BY s.created',
    doc,
  )) {
    if (isShareRole(r.role)) out.push({ id: r.id, name: r.name, display: r.display_name || null, role: r.role, pending: r.status !== 'active' });
  }
  return out;
}

/* Invites you haven't answered. */
export function invitesFor(sql: Sql, userId: number): ShareInvite[] {
  return sql.all<{ doc: string; name: string; owner: string; owner_display: string | null; role: string; created: number }>(
    `SELECT s.doc, d.name, u.name owner, u.display_name owner_display, s.role, s.created FROM map_shares s JOIN map_drafts d ON d.id = s.doc JOIN users u ON u.id = s.owner_id
     WHERE s.user_id = ? AND s.status = 'invited' ORDER BY s.created DESC LIMIT 50`,
    userId,
  ).map((r) => ({ doc: r.doc, name: r.name, owner: r.owner_display || r.owner, role: isShareRole(r.role) ? r.role : 'viewer', at: r.created }));
}

/* The bell row for a share invite: the map and whether it still wants an answer. */
export function shareNote(sql: Sql, userId: number, doc: unknown): ShareNote | undefined {
  if (typeof doc !== 'string' || !isDocId(doc)) return undefined;
  const d = sql.get<{ name: string }>('SELECT name FROM map_drafts WHERE id = ?', doc);
  if (!d) return undefined;
  const s = sql.get<{ role: string; status: string }>('SELECT role, status FROM map_shares WHERE doc = ? AND user_id = ?', doc, userId);
  return { doc, map: d.name, role: s && isShareRole(s.role) ? s.role : 'viewer', pending: s?.status === 'invited', active: s?.status === 'active' };
}

export interface SharesCtx {
  db: Db;
  user: UserRow | null;
  /* tell a live session (cowork.ts setAccess): a new role, or null to put them out */
  push(doc: string, userId: number | null, role: DocRole | null): void;
  edited?(doc: string, userIds: number[]): void;
}

export async function sharesRoute(ctx: SharesCtx, req: Request, path: string): Promise<Response | null> {
  const m = /^\/api\/shares\/([a-z0-9-]{3,20})(?:\/(people|accept|decline|versions)(?:\/(\d+))?)?$/.exec(path);
  if (!m) return null;
  const { db, user } = ctx;
  const sql = db.sql;
  if (!user) return json(401, { error: 'Sign in first.' });
  let doc = m[1];
  const sub = m[2], num = m[3] ? Number(m[3]) : null;
  const method = req.method;
  const body = async (max = 64_000): Promise<Record<string, unknown>> => {
    let text: string;
    try { text = await readCapped(req, max, () => new Error('big')); } catch { return {}; }
    try {
      return JSON.parse(text || '{}');
    } catch {
      return {};
    }
  };

  /* inviting from a published map shares its draft */
  if (!sub && method === 'POST' && /^u-[a-z0-9]{1,16}$/.test(doc)) {
    const d = draftForMap(db, user, doc);
    if (d instanceof Response) return d;
    doc = d;
  }
  if (!isDocId(doc)) return json(404, { error: 'No such map.' });
  const owner = docOwner(sql, doc);
  if (owner === null) return json(404, { error: 'No such map.' });
  const isOwner = owner === user.id;
  const mine = sql.get<{ role: string; status: string }>('SELECT role, status FROM map_shares WHERE doc = ? AND user_id = ?', doc, user.id);
  const role: DocRole | null = isOwner ? 'owner' : mine?.status === 'active' && isShareRole(mine.role) ? mine.role : null;
  const draftName = () => sql.get<{ name: string }>('SELECT name FROM map_drafts WHERE id = ?', doc)?.name ?? 'Untitled';

  if (sub === 'accept' || sub === 'decline') {
    if (method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!mine) return json(404, { error: 'That invite is gone.' });
    if (sub === 'decline') {
      sql.run('DELETE FROM map_shares WHERE doc = ? AND user_id = ?', doc, user.id);
      return json(200, { ok: true });
    }
    if (mine.status !== 'active') {
      sql.run("UPDATE map_shares SET status = 'active', answered = ? WHERE doc = ? AND user_id = ?", Date.now(), doc, user.id);
      reindexDoc(sql, doc);
    }
    return json(200, { doc, role: mine.role, name: draftName() });
  }

  if (!sub) {
    if (method === 'GET') {
      if (!role) return json(403, { error: 'You don’t have access to this map.' });
      return json(200, { doc, name: draftName(), role, people: people(db, doc) });
    }
    if (method !== 'POST') return json(405, { error: 'Use GET or POST.' });
    if (!isOwner) return json(403, { error: 'Only the owner can add people.' });
    if (limited(`share:${user.id}`, limit('mapShares.share.count'), limit('mapShares.share.ms'))) return json(429, { error: 'Too many invites. Wait a minute.' });
    const b = await body();
    const r = isShareRole(b.role) ? b.role : 'editor';
    const to = typeof b.name === 'string' && b.name.trim() ? db.userByName(b.name.trim()) : undefined;
    /* a hidden account (kidText.ts unseenBy: under 13 and not your friend, or leaving) is a name nobody has */
    if (!to || unseenBy(sql, to, user.id)) return json(404, { error: 'No player by that name.' });
    if (to.id === user.id) return json(400, { error: 'That’s you.' });
    const had = sql.get<{ status: string; role: string }>('SELECT status, role FROM map_shares WHERE doc = ? AND user_id = ?', doc, to.id);
    if (had) {
      if (had.role !== r) {
        sql.run('UPDATE map_shares SET role = ? WHERE doc = ? AND user_id = ?', r, doc, to.id);
        reindexDoc(sql, doc);
        closeAdventuresOfEditors(sql, user.id, [to.id]);
        if (had.status === 'active') ctx.push(doc, to.id, r);
      }
    } else {
      /* a new invite: a block either way, then their Who can invite me (privacyChoices.ts; under 13 it is Friends at
         least), before any row or bell, so a refused inviter's draft name reaches nobody. To a stranger every refusal
         reads as a block's; a friend may be told invites are off. */
      const friend = areFriends(sql, to.id, user.id);
      if (sql.get('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', to.id, user.id, user.id, to.id)) return json(403, { error: INVITE_SHUT });
      const inv = choice(to, 'invitesFrom');
      if (inv === 'nobody') return json(403, { error: friend ? 'They’ve turned invites off.' : INVITE_SHUT });
      if (inv === 'friends' && !friend) return json(403, { error: INVITE_SHUT });
      if (peopleOn(sql, doc) >= COLLABORATORS_MAX) return json(409, { error: `A map can have ${COLLABORATORS_MAX} people at most.` });
      sql.run("INSERT INTO map_shares (doc, owner_id, user_id, role, status, created) VALUES (?, ?, ?, ?, 'invited', ?)", doc, user.id, to.id, r, Date.now());
      notify(sql, to.id, 'invite', user.id, { share: doc });
    }
    return json(200, { doc, name: draftName(), role: 'owner', people: people(db, doc) });
  }

  if (sub === 'people') {
    if (num === null) return json(404, { error: 'Not found.' });
    const row = sql.get<{ status: string }>('SELECT status FROM map_shares WHERE doc = ? AND user_id = ?', doc, num);
    if (!row) return json(404, { error: 'They aren’t on this map.' });
    if (method === 'DELETE') {
      if (!isOwner && num !== user.id) return json(403, { error: 'Only the owner can remove people.' });
      sql.run('DELETE FROM map_shares WHERE doc = ? AND user_id = ?', doc, num);
      /* their credit ends here (coEditors.ts), and their live adventures using the map close (adventureSchema.ts) */
      reindexDoc(sql, doc);
      if (owner !== null) closeAdventuresOfEditors(sql, owner, [num]);
      ctx.push(doc, num, null);
      return json(200, { doc, people: isOwner ? people(db, doc) : [] });
    }
    if (method !== 'POST') return json(405, { error: 'Use POST or DELETE.' });
    if (!isOwner) return json(403, { error: 'Only the owner can change roles.' });
    const b = await body();
    if (!isShareRole(b.role)) return json(400, { error: 'Pick editor or viewer.' });
    sql.run('UPDATE map_shares SET role = ? WHERE doc = ? AND user_id = ?', b.role, doc, num);
    reindexDoc(sql, doc);
    if (owner !== null) closeAdventuresOfEditors(sql, owner, [num]);
    if (row.status === 'active') ctx.push(doc, num, b.role);
    return json(200, { doc, people: people(db, doc) });
  }

  /* versions: kept with the published map once there is one, so its maker sees them in its history */
  if (!role) return json(403, { error: 'You don’t have access to this map.' });
  if (!isOwner && sql.get('SELECT 1 FROM map_files WHERE user_id = ? AND key = ? AND trashed IS NOT NULL', owner, doc)) return json(404, { error: 'This map is in its owner’s trash.' });
  const key = draftKey(sql, doc);
  /* (a published map's live def, whose newest row is its current version) */
  const live = () => (key.startsWith('u-') ? sql.get<{ def: string }>('SELECT def FROM maps WHERE id = ?', key)?.def ?? null : null);
  if (num !== null && method === 'DELETE') {
    if (!isOwner) return json(403, { error: 'Only the owner can delete versions.' });
    const no = deleteVersion(sql, key, num, live());
    return no ? json(no === 'No such version.' ? 404 : 409, { error: no }) : json(200, { ok: true });
  }
  if (num !== null) {
    if (method !== 'GET') return json(405, { error: 'Use GET or DELETE.' });
    const v = sql.get<{ id: number; def: string; by_name: string; at: number; note: string }>('SELECT id, def, by_name, at, note FROM map_versions WHERE id = ? AND map_id = ?', num, key);
    if (!v) return json(404, { error: 'No such version.' });
    return json(200, { version: { id: v.id, at: v.at, by: v.by_name, note: v.note }, map: JSON.parse(v.def) });
  }
  if (method === 'GET') {
    /* ?thumbs=1: a small picture of the newest 20 (the editor's draft history, editor/historyPanel.tsx) */
    const thumbs = new URL(req.url).searchParams.get('thumbs') === '1';
    const rows = sql.all<{ id: number; by_name: string; at: number; note: string; size: number; draft: number }>('SELECT id, by_name, at, note, octet_length(def) size, draft FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 50', key);
    /* the published map's live one and the one public games play can't be deleted */
    const cur = live();
    const curId = cur === null ? null : sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? AND def = ? ORDER BY id DESC LIMIT 1', key, cur)?.id ?? null;
    const pin = sql.get<{ version_id: number }>('SELECT version_id FROM map_pins WHERE map_id = ?', key)?.version_id ?? null;
    const thumbOf = (id: number) => {
      const v = sql.get<{ def: string }>('SELECT def FROM map_versions WHERE id = ?', id);
      try {
        return v ? thumbRows((JSON.parse(v.def) as MapDef).tiles, 40, 24) : [];
      } catch {
        return [];
      }
    };
    return json(200, {
      versions: rows.map((r, i) => ({ id: r.id, by: r.by_name, at: r.at, note: r.note, size: r.size, ...(r.draft ? {} : { published: true }), ...(r.id === curId ? { current: true } : {}), ...(r.id === pin ? { pinned: true } : {}), ...(thumbs && i < 20 ? { thumb: thumbOf(r.id) } : {}) })),
      /* this map's saved versions against their limit (mapRoom.ts MAP_VERSIONS_BYTES) */
      saved: { used: savedBytesOf(sql, key), max: MAP_VERSIONS_BYTES },
    });
  }
  if (method !== 'POST') return json(405, { error: 'Use GET or POST.' });
  if (role === 'viewer') return json(403, { error: 'You can only view this map.' });
  if (limited(`ver:${user.id}`, limit('mapShares.ver.count'), limit('mapShares.ver.ms')) || limited(`ver-hour:${user.id}`, VERSIONS_HOUR, limit('mapShares.ver-hour.ms'))) return json(429, { error: 'Saving too often. Wait a moment.' });
  const b = await body(DRAFT_MAX);
  const def = cleanDraft(b.map);
  if (typeof def === 'string') return json(400, { error: def });
  const bytes = utf8Bytes(JSON.stringify(def));
  if (bytes > DRAFT_MAX) return json(413, { error: 'That map is too large to save as a draft.' });
  if (writeLimited(user.id, bytes)) return json(429, { error: 'Saving too often. Wait a moment.' });
  try {
    recordVersion(sql, key, def, user, b.note);
  } catch (e) {
    if (e instanceof MapRoomFull) return json(roomStatus(e), roomBody(e, isOwner, ownerName(db, doc)));
    if (e instanceof MapVersionsFull) return json(409, versionsBody(e, isOwner));
    throw e;
  }
  /* an editor's version that changes the draft counts as an edit (coEditors.ts) */
  if (role === 'editor') {
    const old = draftMap(sql, doc);
    if (!old || !sameMap(old, def)) ctx.edited?.(doc, [user.id]);
  }
  return json(200, { ok: true });
}
