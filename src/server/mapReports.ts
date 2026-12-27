import { limit } from './limits';
import { MAP_REPORT_NOTE_MAX, isMapReportReason, type MapReportReason } from '../shared/mapReports';
import { nextId } from './ids';
import { limited } from './auth';
import type { Db, Sql, UserRow } from './db';
import { decodeParam, badParam } from './decodeParam';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function mapReportsSchema(sql: Sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS map_reports (id INTEGER PRIMARY KEY, map_id TEXT NOT NULL, map_name TEXT NOT NULL, user_id INTEGER NOT NULL, reason TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', closed_at INTEGER, closed_by INTEGER)",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS map_reports_open ON map_reports(status, map_id)');
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS map_reports_one ON map_reports(map_id, user_id) WHERE status = 'open'");
}

/* account deleted: its reports go too */
export function deleteMapReportsOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM map_reports WHERE user_id = ?', userId);
}

const openCount = (sql: Sql, mapId: string) => sql.get<{ n: number }>("SELECT COUNT(*) n FROM map_reports WHERE map_id = ? AND status = 'open'", mapId)?.n ?? 0;
const mine = (sql: Sql, mapId: string, userId: number) =>
  sql.get<{ reason: MapReportReason; note: string; at: number }>("SELECT reason, note, at FROM map_reports WHERE map_id = ? AND user_id = ? AND status = 'open'", mapId, userId) ?? null;

/* Files a report, or updates the player's open one on that map. Returns an error message or the report. */
export function fileMapReport(sql: Sql, mapId: string, mapName: string, user: UserRow, reason: unknown, note: unknown, now = Date.now()) {
  if (!isMapReportReason(reason)) return 'Pick a reason.';
  const text = String(note ?? '').replace(/\s+/g, ' ').trim().slice(0, MAP_REPORT_NOTE_MAX);
  const had = sql.run("UPDATE map_reports SET reason = ?, note = ?, at = ?, map_name = ? WHERE map_id = ? AND user_id = ? AND status = 'open'", reason, text, now, mapName, mapId, user.id).changes;
  if (!had) sql.run('INSERT INTO map_reports (id, map_id, map_name, user_id, reason, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)', nextId(sql, 'map_reports'), mapId, mapName, user.id, reason, text, now);
  return { reason, note: text, at: now, updated: had > 0 };
}

export async function mapReportsRoute(
  ctx: { db: Db; user: UserRow | null; isAdmin: (u: UserRow) => boolean; mapName: (id: string) => string | null; images?: (id: string) => string[] },
  req: Request,
  path: string,
): Promise<Response | null> {
  const { db, user, isAdmin, mapName } = ctx;
  const sql = db.sql;
  const own = /^\/api\/maps\/([^/]+)\/report$/.exec(path);
  if (own) {
    const id = decodeParam(own[1]);
    if (id === null) return badParam('map id');
    /* (adventure reports, 'adv:a<id>', are filed through their own route, which checks the adventure: adventures.ts) */
    if (id.startsWith('adv:')) return json(404, { error: 'No such map.' });
    const name = mapName(id);
    if (name === null) return json(404, { error: 'No such map.' });
    if (req.method === 'GET') {
      /* (the map's photos still up, so anyone can report one: mapImages.ts) */
      const images = ctx.images?.(id) ?? [];
      return json(200, { mine: user ? mine(sql, id, user.id) : null, ...(images.length ? { images } : {}), ...(user && isAdmin(user) ? { open: openCount(sql, id) } : {}) });
    }
    if (req.method !== 'POST') return json(405, { error: 'Not allowed.' });
    if (!user) return json(401, { error: 'Sign in to report.' });
    if (limited(`mapreport:${user.id}`, limit('mapReports.mapreport.count'), limit('mapReports.mapreport.ms'))) return json(429, { error: 'Too many reports. Wait a few minutes.' });
    let b: { reason?: unknown; note?: unknown } = {};
    try {
      const text = await req.text();
      if (text.length > 4000) return json(400, { error: 'Too long.' });
      b = JSON.parse(text || '{}');
    } catch {
      /* empty body */
    }
    const r = fileMapReport(sql, id, name, user, b.reason, b.note);
    if (typeof r === 'string') return json(400, { error: r });
    return json(200, { mine: { reason: r.reason, note: r.note, at: r.at }, updated: r.updated, ...(isAdmin(user) ? { open: openCount(sql, id) } : {}) });
  }
  
  return null;
}
