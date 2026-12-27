import { withObjects } from '../shared/objects';
import { cleanTimedRuns } from '../shared/runs';
import { cleanMapGame } from '../shared/mapGame';
import { withContraptions } from '../shared/simData/contraptions';
import { withArt } from '../shared/mapArt';
import { withTraps } from '../shared/traps';
import { BUILTIN_BY_ID, isOverridden, originalOf, removedBuiltinIds, setBuiltinOverrides } from '../shared/maps';
import { BUMPER_KICKS, CONVEYOR_SPEEDS, cleanHoles, cleanPresets, cleanSigns, cleanTileTeam, cleanSling, cleanClassic, cleanBouncy, cleanTether, cleanWallMat, cleanWeights, cleanRoutes, validateMap, type MapDef } from '../shared/map';
import { cleanCollisions, cleanTagging } from '../shared/ballRules';
import { cleanPuMystery } from '../shared/puMystery';
import { cleanMapPowerups, cleanPuReroll } from '../shared/mapPowerups';
import { cleanMinimap } from '../shared/minimap';
import { cleanChatBubbles } from '../shared/chatBubbles';
import { cleanPieceOpts } from '../shared/simData/pieces';
import { cleanLayers } from '../shared/mapLayers';
import { cleanDrawn, cleanShapes, cleanStyle, cleanWallStyle } from '../shared/wallShapes';
import { mapBodyProblem } from '../shared/mapGate';
import { MAP_BYTES_LIMIT } from '../shared/mapLimits';
import { readCapped } from './readCapped';
import type { Sql, UserRow } from './db';
import { recordBuiltinSave } from './mapVersions';
import { logStaff } from './staff';
import { cleanPhase3 } from '../shared/puRotate';
import { cleanModeFields } from '../shared/modes';
import { keepTeamPortals } from '../shared/teamPortalsLive';
import { decodeParam, badParam } from './decodeParam';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function overridesSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS map_overrides (id TEXT PRIMARY KEY, def TEXT NOT NULL, by INTEGER NOT NULL, at INTEGER NOT NULL)');
}

export function loadOverrides(sql: Sql): Record<string, MapDef> {
  const out: Record<string, MapDef> = {};
  for (const r of sql.all<{ id: string; def: string; at: number }>('SELECT id, def, at FROM map_overrides')) {
    try {
      /* (an edit from before team portals keeps the imported map's red and blue portals, shared/teamPortalsLive.ts) */
      if (BUILTIN_BY_ID[r.id]) out[r.id] = keepTeamPortals(JSON.parse(r.def) as MapDef, originalOf(r.id), r.at);
    } catch {
      /* a broken row is skipped: the original plays */
    }
  }
  return out;
}

export const applyStoredOverrides = (sql: Sql) => setBuiltinOverrides(loadOverrides(sql));

/* the fields an edit may change (id, maker and source stay the original's) */
function cleanEdit(d: MapDef, id: string): MapDef {
  const o = originalOf(id);
  return withArt(d, withContraptions(d, withTraps(d, withObjects(d, {
    id, name: String(d.name ?? o.name).trim().slice(0, 40) || o.name, author: o.author, mode: d.mode, gravity: d.gravity || undefined,
    description: typeof d.description === 'string' ? d.description.slice(0, 280) : o.description,
    tiles: d.tiles, links: d.links ?? [], portals: d.portals ?? [], oneWay: d.oneWay ?? [], spawnZones: d.spawnZones, scoreIn: d.scoreIn === 'own' ? 'own' : undefined,
    portalRest: d.portalRest, tileRest: d.tileRest, puPick: d.puPick, puPickAll: d.puPickAll, buttonHold: d.buttonHold, buttonHoldAll: d.buttonHoldAll, spawnOpts: d.spawnOpts, spawnAll: d.spawnAll, portalRestAll: d.portalRestAll, checkpoints: d.checkpoints === 'team' ? 'team' : undefined, ...cleanPhase3(d), timedRuns: cleanTimedRuns(d.timedRuns, d.mode), ...cleanModeFields(d), oneWayWeight: cleanWeights(d.oneWayWeight), portalRoute: cleanRoutes(d.portalRoute), holes: cleanHoles(d.holes), wallMat: cleanWallMat(d.wallMat), shapes: cleanShapes(d.shapes), drawn: cleanDrawn(d.drawn, d.tiles), wallStyle: cleanWallStyle(d.wallStyle), conveyorSpeed: cleanPresets(d.conveyorSpeed, CONVEYOR_SPEEDS), tileTeam: cleanTileTeam(d.tileTeam), bumperKick: cleanPresets(d.bumperKick, BUMPER_KICKS), signs: cleanSigns(d.signs), tether: cleanTether(d.tether), classic: cleanClassic(d.classic), bouncy: cleanBouncy(d.bouncy), sling: cleanSling(d.sling), collisions: cleanCollisions(d.collisions), tagging: cleanTagging(d.tagging), puMystery: cleanPuMystery(d.puMystery), powerups: cleanMapPowerups(d.powerups, !!d.gravity), puReroll: cleanPuReroll(d.puReroll), minimap: cleanMinimap(d.minimap), chatBubbles: cleanChatBubbles(d.chatBubbles), game: cleanMapGame(d.game, d), pieceOpts: cleanPieceOpts(d.pieceOpts), layers: cleanLayers(d.layers, d.tiles), source: o.source,
  })), cleanStyle));
}

const prevEdit = (sql: Sql, id: string) => sql.get<{ def: string; by: number; at: number }>('SELECT def, by, at FROM map_overrides WHERE id = ?', id);

export function saveOverride(sql: Sql, id: string, map: MapDef, user: UserRow, note?: unknown, restored: number | null = null): MapDef {
  const prev = prevEdit(sql, id);
  const d = JSON.stringify(cleanEdit(map, id));
  sql.run('INSERT INTO map_overrides (id, def, by, at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET def = excluded.def, by = excluded.by, at = excluded.at', id, d, user.id, Date.now());
  applyStoredOverrides(sql);
  recordBuiltinSave(sql, id, prev, d, user, note, restored);
  return BUILTIN_BY_ID[id];
}

export async function mapOverridesRoute(ctx: { sql: Sql; user: UserRow | null; isAdmin: (u: UserRow) => boolean }, req: Request, path: string): Promise<Response | null> {
  /* (and the built-in maps an admin removed, builtinRemoved.ts, so pickers and lists leave them out) */
  if (path === '/api/map-overrides' && req.method === 'GET') return json(200, { overrides: loadOverrides(ctx.sql), removed: removedBuiltinIds() });
  const m = /^\/api\/admin\/maps\/([^/]+)$/.exec(path);
  if (!m) return null;
  const { sql, user } = ctx;
  if (!user || !ctx.isAdmin(user)) return json(403, { error: 'Map editors only.' });
  const id = decodeParam(m[1]);
  if (id === null) return badParam('map id');
  if (!BUILTIN_BY_ID[id]) return json(404, { error: 'Not a built-in map.' });
  if (req.method === 'PUT') {
    let b: { map?: MapDef; note?: unknown } = {};
    /* (the body capped as the map endpoints cap theirs, then bounded before any parse: shared/mapGate.ts) */
    let text: string;
    try { text = await readCapped(req, MAP_BYTES_LIMIT, () => new Error('too big')); } catch { return json(413, { error: 'That map is too big.' }); }
    try { b = JSON.parse(text || '{}'); } catch { /* empty */ }
    if (!b.map) return json(400, { error: 'Send { map }.' });
    const gate = mapBodyProblem(b.map);
    if (gate) return json(400, { error: gate });
    const errs = validateMap(b.map);
    if (errs.length) return json(400, { error: errs.join(' ') });
    const saved = saveOverride(sql, id, b.map, user, b.note);
    logStaff(sql, user, 'edit map', { kind: 'map', ref: id, name: saved.name }, typeof b.note === 'string' ? b.note.slice(0, 140) : '');
    return json(200, { map: saved, edited: true });
  }
  if (req.method === 'DELETE') {
    const prev = prevEdit(sql, id);
    sql.run('DELETE FROM map_overrides WHERE id = ?', id);
    applyStoredOverrides(sql);
    if (prev) recordBuiltinSave(sql, id, prev, null, user);
    if (prev) logStaff(sql, user, 'revert map', { kind: 'map', ref: id, name: BUILTIN_BY_ID[id].name });
    return json(200, { map: BUILTIN_BY_ID[id], edited: isOverridden(id) });
  }
  return json(405, { error: 'Use PUT or DELETE.' });
}
