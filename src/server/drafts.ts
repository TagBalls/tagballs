import { limit } from './limits';
import { withObjects } from '../shared/objects';
import { cleanTimedRuns } from '../shared/runs';
import { cleanMapGame } from '../shared/mapGame';
import { withContraptions } from '../shared/simData/contraptions';
import { withArt } from '../shared/mapArt';
import { withTraps } from '../shared/traps';
import { BUMPER_KICKS, CONVEYOR_SPEEDS, DRAFT_MAX, draftShapeError, cleanHoles, cleanPresets, cleanSigns, cleanTileTeam, cleanSling, cleanClassic, cleanBouncy, cleanTether, cleanWallMat, cleanWeights, cleanRoutes, type MapDef } from '../shared/map';
import { cleanCollisions, cleanTagging } from '../shared/ballRules';
import { cleanPuMystery } from '../shared/puMystery';
import { cleanMapPowerups, cleanPuReroll } from '../shared/mapPowerups';
import { cleanMinimap } from '../shared/minimap';
import { cleanChatBubbles } from '../shared/chatBubbles';
import { cleanPieceOpts } from '../shared/simData/pieces';
import { cleanLayers } from '../shared/mapLayers';
import { cleanDrawn, cleanShapes, cleanStyle, cleanWallStyle } from '../shared/wallShapes';
import { mapBodyProblem } from '../shared/mapGate';
import { readCapped } from './readCapped';
import { limited, randomToken } from './auth';
import type { Db, UserRow } from './db';
import { isPlus } from './store';
import { cleanPhase3 } from '../shared/puRotate';
import { cleanTags } from '../shared/mapTags';
import { cleanModeFields } from '../shared/modes';
import { ownMapId } from './draftOwn';
import { deleteVersion, versionOwner } from './mapVersions';
import { takenDownIds } from './mapPins';
import { PLUS_LIMITS } from '../shared/plusPerks';
import { MapRoomFull, dropPending, mapRoomMax, MAP_VERSIONS_BYTES, pendingCopy, pendingOf, roomBody, roomStatus, roomUse, utf8Bytes, withMapRoom, writeLimited } from './mapRoom';
import { decodeParam } from './decodeParam';

export { DRAFT_MAX };
export const [DRAFTS_PER_USER, PLUS_DRAFTS] = PLUS_LIMITS.drafts;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* Checks a draft's shape and keeps only the fields a map has. Returns the cleaned map or an error. */
export function cleanDraft(d: unknown): MapDef | string {
  /* bounded before the cleaners run (they resolve drawn walls and read every list): shared/mapGate.ts. Every caller
     goes through here: saves, shares, versions, templates, co-editing's saves and stored drafts read again */
  const gate = d && typeof d === 'object' ? mapBodyProblem(d) : null;
  if (gate) return gate;
  const out = cleanDraftFields(d);
  /* free objects (shared/objects.ts): cleaned, and the overlap rules applied, against the rest of the map */
  /* (and map art, shared/mapArt.ts: looks only, within its size cap) */
  return typeof out === 'string' ? out : withArt(d as MapDef, withContraptions(d as MapDef, withTraps(d as MapDef, withObjects(d as MapDef, out)), cleanStyle));
}
function cleanDraftFields(d: unknown): MapDef | string {
  if (!d || typeof d !== 'object') return 'Send { map }.';
  const m = d as MapDef;
  const shape = draftShapeError(m);
  if (shape) return shape;
  const name = typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 40) : 'Untitled';
  const pts = (v: unknown) => Array.isArray(v) ? v : [];
  const src = m.source && typeof m.source === 'object' && typeof m.source.author === 'string'
    ? { from: String(m.source.from ?? '').slice(0, 60), author: m.source.author.slice(0, 60), url: typeof m.source.url === 'string' && /^https?:\/\//.test(m.source.url) ? m.source.url.slice(0, 200) : undefined }
    : undefined;
  return {
    /* the published map this draft updates, if any ("u-..."); anything else is a new map */
    id: typeof m.id === 'string' && /^u-[a-z0-9]{1,16}$/.test(m.id) ? m.id : 'new',
    name,
    author: typeof m.author === 'string' ? m.author.slice(0, 40) : '',
    mode: m.mode === 'nf' || m.mode === 'rally' || m.mode === 'egg' ? m.mode : 'ctf',
    gravity: typeof m.gravity === 'number' && m.gravity > 0 && m.gravity <= 30 ? m.gravity : undefined,
    description: typeof m.description === 'string' ? m.description.slice(0, 280) : undefined,
    tiles: m.tiles,
    links: pts(m.links),
    portals: pts(m.portals),
    oneWay: pts(m.oneWay),
    spawnZones: Array.isArray(m.spawnZones) ? m.spawnZones : undefined,
    portalRest: m.portalRest && typeof m.portalRest === 'object' ? m.portalRest : undefined,
    tileRest: m.tileRest && typeof m.tileRest === 'object' ? m.tileRest : undefined,
    puPick: m.puPick && typeof m.puPick === 'object' ? m.puPick : undefined,
    puPickAll: Array.isArray(m.puPickAll) ? m.puPickAll : undefined,
    buttonHold: m.buttonHold && typeof m.buttonHold === 'object' ? m.buttonHold : undefined,
    buttonHoldAll: typeof m.buttonHoldAll === 'number' ? m.buttonHoldAll : undefined,
    spawnOpts: m.spawnOpts && typeof m.spawnOpts === 'object' ? m.spawnOpts : undefined,
    spawnAll: m.spawnAll && typeof m.spawnAll === 'object' ? m.spawnAll : undefined,
    portalRestAll: typeof m.portalRestAll === 'number' ? m.portalRestAll : undefined,
    scoreIn: m.scoreIn === 'own' ? 'own' : undefined,
    checkpoints: m.checkpoints === 'team' ? 'team' : undefined,
    /* hold-time win and author tags (shared/holdWin.ts, shared/mapTags.ts) */
    holdWin: m.holdWin === 1 || m.holdWin === 2 ? m.holdWin : undefined,
    tags: cleanTags(m.tags).tags.length ? cleanTags(m.tags).tags : undefined,
    ...cleanPhase3(m as Partial<MapDef>),
    timedRuns: cleanTimedRuns((m as Partial<MapDef>).timedRuns, (m as Partial<MapDef>).mode),
    ...cleanModeFields(m as Partial<MapDef>),
    oneWayWeight: cleanWeights(m.oneWayWeight), portalRoute: cleanRoutes(m.portalRoute),
    holes: cleanHoles(m.holes),
    wallMat: cleanWallMat(m.wallMat), shapes: cleanShapes(m.shapes), drawn: cleanDrawn(m.drawn, m.tiles), wallStyle: cleanWallStyle(m.wallStyle),
    conveyorSpeed: cleanPresets(m.conveyorSpeed, CONVEYOR_SPEEDS),
    tileTeam: cleanTileTeam(m.tileTeam),
    bumperKick: cleanPresets(m.bumperKick, BUMPER_KICKS),
    signs: cleanSigns(m.signs),
    tether: cleanTether(m.tether),
    classic: cleanClassic(m.classic),
    bouncy: cleanBouncy(m.bouncy),
    sling: cleanSling(m.sling),
    collisions: cleanCollisions(m.collisions),
    tagging: cleanTagging(m.tagging),
    puMystery: cleanPuMystery(m.puMystery),
    /* the map's own powerups (shared/mapPowerups.ts) */
    powerups: cleanMapPowerups(m.powerups, !!m.gravity),
    puReroll: cleanPuReroll(m.puReroll),
    minimap: cleanMinimap(m.minimap),
    chatBubbles: cleanChatBubbles(m.chatBubbles),
    /* the map's own custom-game settings (shared/mapGame.ts) */
    game: cleanMapGame(m.game, m),
    pieceOpts: cleanPieceOpts(m.pieceOpts),
    layers: cleanLayers(m.layers, m.tiles),
    source: src,
  };
}

const sizeOf = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });

/* Collaborators (mapShares.ts): their role on someone's draft, and a draft's people told it's gone. */
interface DraftAccess {
  role(doc: string, userId: number): 'owner' | 'editor' | 'viewer' | null;
  owner(doc: string): number | null;
  shared(doc: string): number;
  deleted(doc: string): void;
  /* an editor's save changed it (server/coEditors.ts) */
  edited?(doc: string, userId: number): void;
}

export async function draftsRoute(db: Db, user: UserRow | null, req: Request, path: string, access?: DraftAccess): Promise<Response | null> {
  if (path !== '/api/drafts' && !path.startsWith('/api/drafts/')) return null;
  if (!user) return json(401, { error: 'Sign in to save drafts to your account.' });
  const method = req.method;
  /* what uses the account's room for maps, so the player can choose what to delete (the editor's Room for maps) */
  if (path === '/api/drafts/room') {
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    return json(200, { room: { max: mapRoomMax(user), ...roomUse(db.sql, user.id) }, versionsMax: MAP_VERSIONS_BYTES });
  }
  /* one map's versions in that list, and deleting one: any map whose rows count in your room (a deleted map's too,
     which its own page no longer opens) */
  const rk = /^\/api\/drafts\/room\/([du]-[a-z0-9]{1,16})(?:\/(\d+))?$/.exec(path);
  if (rk) {
    const key = rk[1];
    if (versionOwner(db.sql, key)?.id !== user.id) return json(404, { error: 'No such map.' });
    /* a published map's live def (its newest matching row is the live version); the one public games play */
    const m = key.startsWith('u-') ? db.sql.get<{ def: string; author_id: number | null }>('SELECT def, author_id FROM maps WHERE id = ?', key) : undefined;
    const live = m && m.author_id !== null ? m.def : null;
    if (rk[2]) {
      if (method !== 'DELETE') return json(405, { error: 'Use DELETE.' });
      const no = deleteVersion(db.sql, key, Number(rk[2]), live);
      return no ? json(no === 'No such version.' ? 404 : 409, { error: no }) : json(200, { ok: true });
    }
    if (method !== 'GET') return json(405, { error: 'Use GET.' });
    const rows = db.sql.all<{ id: number; by_name: string; at: number; note: string; size: number }>('SELECT id, by_name, at, note, octet_length(def) size FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 200', key);
    const cur = live === null ? null : db.sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? AND def = ? ORDER BY id DESC LIMIT 1', key, live)?.id ?? null;
    let pin: number | null = null;
    try {
      pin = db.sql.get<{ version_id: number }>('SELECT version_id FROM map_pins WHERE map_id = ?', key)?.version_id ?? null;
    } catch {
      /* no pins table */
    }
    return json(200, { versions: rows.map((r) => ({ id: r.id, by: r.by_name, at: r.at, note: r.note, size: r.size, ...(r.id === cur ? { current: true } : {}), ...(r.id === pin ? { pinned: true } : {}) })) });
  }
  const pm = /^\/api\/drafts\/(d-[a-z0-9]{6,16})\/pending(?:\/(\d{1,15}))?$/.exec(path);
  if (pm) {
    if (!db.draftById(pm[1], user.id)) return json(404, { error: 'No such draft.' });
    if (!pm[2]) return method === 'GET' ? json(200, { pending: pendingOf(db.sql, pm[1]) }) : json(405, { error: 'Use GET.' });
    const pid = Number(pm[2]);
    if (method === 'GET') {
      const p = pendingCopy(db.sql, pm[1], pid);
      return p ? json(200, { pending: { id: p.id, by: p.by, at: p.at, until: p.until, size: p.size, map: JSON.parse(p.def) } }) : json(404, { error: 'That copy is gone.' });
    }
    if (method === 'DELETE') return dropPending(db.sql, pm[1], pid) ? json(200, { ok: true }) : json(404, { error: 'That copy is gone.' });
    return json(405, { error: 'Use GET or DELETE.' });
  }
  const id = path.length > '/api/drafts/'.length ? decodeParam(path.slice('/api/drafts/'.length)) ?? '' : null;
  if (id !== null && !/^d-[a-z0-9]{6,16}$/.test(id)) return json(404, { error: 'No such draft.' });

  /* a careful save's base (PUT only): the draft's `updated` when the sender last had it */
  let base: number | null = null;
  let folder: number | null = null;
  const readMap = async (): Promise<MapDef | Response> => {
    /* (read in pieces and stopped at the cap: an oversized body never sits in memory whole) */
    let text: string;
    try { text = await readCapped(req, DRAFT_MAX, () => new Error('big')); } catch { return json(413, { error: 'That map is too large to save as a draft.' }); }
    let b: { map?: unknown; base?: unknown; folder?: unknown };
    try {
      b = JSON.parse(text || '{}');
    } catch {
      return json(400, { error: 'Bad JSON.' });
    }
    if (typeof b.base === 'number' && Number.isFinite(b.base)) base = b.base;
    if (Number.isInteger(b.folder)) folder = b.folder as number;
    const def = cleanDraft(b.map);
    return typeof def === 'string' ? json(400, { error: def }) : def;
  };

  if (!id && method === 'GET') {
    const drafts = db.draftsOf(user.id).map((r) => ({ id: r.id, name: r.name, updated: r.updated, created: r.created, w: r.w, h: r.h, mode: r.mode, published: r.published || null }));
    /* (maps staff archived come marked: the editor's lists leave them out, My maps shows them under Archived) */
    const archived = new Set(takenDownIds(db.sql));
    const maps = db.mapsByAuthor(user.id).map((r) => {
      const def = JSON.parse(r.def) as MapDef;
      return { id: r.id, name: r.name, updated: r.updated, ...sizeOf(def), mode: def.mode, visibility: r.visibility || 'public', ...(archived.has(r.id) ? { archived: true } : {}) };
    });
    return json(200, { drafts, maps });
  }
  /* whose draft it is, for a collaborator */
  const ownerFor = (doc: string, may: (r: string) => boolean) => {
    if (!access) return null;
    const r = access.role(doc, user.id);
    const owner = r && r !== 'owner' && may(r) ? access.owner(doc) : null;
    return owner !== null && db.sql.get('SELECT 1 FROM map_files WHERE user_id = ? AND key = ? AND trashed IS NOT NULL', owner, doc) ? null : owner;
  };
  if (id && method === 'GET') {
    const other = ownerFor(id, () => true);
    const row = db.draftById(id, other ?? user.id);
    if (!row) return json(404, { error: 'No such draft.' });
    const role = other !== null ? access!.role(id, user.id) : 'owner';
    const owner = other !== null ? db.userById(other) : user;
    const pend = other === null ? pendingOf(db.sql, id).length : 0;
    return json(200, { draft: { id: row.id, name: row.name, updated: row.updated, map: JSON.parse(row.def), role, owner: owner ? owner.display_name || owner.name : '', shared: access ? access.shared(id) : 0, ...(pend ? { pending: pend } : {}) } });
  }
  if (method === 'POST' || method === 'PUT') {
    /* autosave sends one every few seconds while someone edits; this only stops runaway clients */
    if (limited(`draft:${user.id}`, limit('drafts.draft.count'), limit('drafts.draft.ms'))) return json(429, { error: 'Saving too often. Wait a moment.' });
    const def = await readMap();
    if (def instanceof Response) return def;
    const { w, h } = sizeOf(def);
    const now = Date.now();
    const body = JSON.stringify(def);
    /* (bytes as stored, UTF-8: mapRoom.ts utf8Bytes) */
    const size = utf8Bytes(body);
    if (size > DRAFT_MAX) return json(413, { error: 'That map is too large to save as a draft.' });
    /* bytes written a minute (mapRoom.ts): only a runaway client gets here */
    if (writeLimited(user.id, size, now)) return json(429, { error: 'Saving too often. Wait a moment.' });
    /* the account's room for maps (mapRoom.ts): a save that grows it past its room is refused and nothing is kept;
       the editor keeps its own copy */
    const room = <T>(owner: UserRow, fn: () => T, ownerSaving = true): T | Response => {
      try {
        return withMapRoom(db.sql, owner, fn);
      } catch (e) {
        if (e instanceof MapRoomFull) return json(roomStatus(e), roomBody(e, ownerSaving, owner.display_name || owner.name));
        throw e;
      }
    };
    /* (the map it updates: only one this account made, draftOwn.ts; the editor's copy names it, nothing more) */
    const published = ownMapId(db.sql, user.id, def.id);
    if (method === 'PUT') {
      if (!id) return json(404, { error: 'No such draft.' });
      const other = ownerFor(id, (r) => r === 'editor');
      /* a careful save over a copy that changed since the sender's base: hand back the server's copy to choose from */
      if (base !== null) {
        const cur = db.draftById(id, other ?? user.id);
        if (cur && cur.updated > base) return json(409, { error: 'This draft changed on another device.', conflict: { id, name: cur.name, updated: cur.updated, map: JSON.parse(cur.def) } });
      }
      if (other !== null) {
        const was = db.sql.get<{ published: string | null; def: string }>('SELECT published, def FROM map_drafts WHERE id = ?', id);
        const saved = JSON.stringify({ ...def, id: was?.published ?? 'new' });
        const ownerRow = db.userById(other);
        if (!ownerRow) return json(404, { error: 'No such draft.' });
        const ok = room(ownerRow, () => db.updateDraft(id, other, def.name, saved, w, h, def.mode, was?.published ?? null, now), false);
        if (ok instanceof Response) return ok;
        if (!ok) return json(404, { error: 'No such draft.' });
        if (was?.def !== saved) access?.edited?.(id, user.id);
        return json(200, { draft: { id, name: def.name, updated: now } });
      }
      const ok = room(user, () => db.updateDraft(id, user.id, def.name, body, w, h, def.mode, published, now));
      if (ok instanceof Response) return ok;
      if (!ok) return json(404, { error: 'No such draft.' });
      return json(200, { draft: { id, name: def.name, updated: now } });
    }
    if (id) return json(405, { error: 'POST to /api/drafts.' });
    const maxDrafts = isPlus(user) ? PLUS_DRAFTS : DRAFTS_PER_USER;
    if (db.draftCount(user.id) >= maxDrafts) return json(409, { error: `You have ${maxDrafts} drafts. Delete some to make room.` });
    const newId = `d-${randomToken(9).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10).padEnd(6, '0')}`;
    const made = room(user, () => db.insertDraft(newId, user.id, def.name, body, w, h, def.mode, published, now));
    if (made instanceof Response) return made;
    /* into one of the sender's own folders, if it names one (anything else: the top level) */
    let filed: number | null = null;
    if (folder !== null) {
      try {
        if (db.sql.get('SELECT 1 FROM map_folders WHERE id = ? AND user_id = ?', folder, user.id)) {
          db.sql.run('INSERT INTO map_files (user_id, key, folder_id) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET folder_id = excluded.folder_id', user.id, newId, folder);
          filed = folder;
        }
      } catch {
        /* no folders table (a bare test server): the top level */
      }
    }
    return json(200, { draft: { id: newId, name: def.name, updated: now, ...(folder !== null ? { folder: filed } : {}) } });
  }
  if (id && method === 'DELETE') {
    if (!db.deleteDraft(id, user.id)) return json(404, { error: access?.role(id, user.id) ? 'Only the owner can delete it.' : 'No such draft.' });
    access?.deleted(id);
    return json(200, { ok: true });
  }
  return json(405, { error: 'Method not allowed.' });
}
