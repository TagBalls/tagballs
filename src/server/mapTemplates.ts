import { limit } from './limits';
import { cleanDraft, DRAFT_MAX } from './drafts';
import { limited, randomToken } from './auth';
import { readCapped } from './readCapped';
import type { Db, Sql, UserRow } from './db';
import { blockedText } from './wordfilter';
import { MapRoomFull, roomBody, roomStatus, withMapRoom } from './mapRoom';
import { decodeParam } from './decodeParam';

const TEMPLATES_PER_USER = limit('mapTemplates.TEMPLATES_PER_USER');
const TEMPLATE_NAME_MAX = 40;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function templatesSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS map_templates (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, def TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, mode TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_templates_user ON map_templates(user_id, updated)');
}
/* an account is going: its templates go */
export function deleteTemplatesOf(sql: Sql, userId: number) {
  try {
    sql.run('DELETE FROM map_templates WHERE user_id = ?', userId);
  } catch {
    /* no table yet */
  }
}

/* a template's name: one line, trimmed, not empty */
function cleanTemplateName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '').trim().slice(0, TEMPLATE_NAME_MAX);
  return s || null;
}

interface Row { id: string; user_id: number; name: string; def: string; w: number; h: number; mode: string; created: number; updated: number }

export async function templatesRoute(db: Db, user: UserRow | null, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/templates' && !path.startsWith('/api/templates/')) return null;
  if (!user) return json(401, { error: 'Sign in to keep templates in your account.' });
  const sql = db.sql;
  const id = path.length > '/api/templates/'.length ? decodeParam(path.slice('/api/templates/'.length)) ?? '' : null;
  if (id !== null && !/^t-[a-z0-9]{6,16}$/.test(id)) return json(404, { error: 'No such template.' });
  const mine = (tid: string) => sql.get<Row>('SELECT * FROM map_templates WHERE id = ? AND user_id = ?', tid, user.id);
  const method = req.method;

  if (!id && method === 'GET') {
    const rows = sql.all<Row>('SELECT id, name, w, h, mode, updated FROM map_templates WHERE user_id = ? ORDER BY updated DESC LIMIT ?', user.id, TEMPLATES_PER_USER * 2);
    return json(200, { templates: rows.map((r) => ({ id: r.id, name: r.name, w: r.w, h: r.h, mode: r.mode, updated: r.updated })), max: TEMPLATES_PER_USER });
  }
  if (id && method === 'GET') {
    const r = mine(id);
    if (!r) return json(404, { error: 'No such template.' });
    return json(200, { template: { id: r.id, name: r.name, map: JSON.parse(r.def) } });
  }
  if (!id && method === 'POST') {
    if (limited(`template:${user.id}`, limit('mapTemplates.template.count'), limit('mapTemplates.template.ms'))) return json(429, { error: 'Saving too often. Wait a moment.' });
    let text: string;
    try { text = await readCapped(req, DRAFT_MAX, () => new Error('big')); } catch { return json(413, { error: 'That map is too large to keep as a template.' }); }
    let b: { name?: unknown; map?: unknown };
    try {
      b = JSON.parse(text || '{}');
    } catch {
      return json(400, { error: 'Bad JSON.' });
    }
    const name = cleanTemplateName(b.name);
    if (!name) return json(400, { error: 'Give it a name.' });
    if (blockedText(name)) return json(400, { error: 'Pick another name.' });
    const def = cleanDraft(b.map);
    if (typeof def === 'string') return json(400, { error: def });
    const n = sql.get<{ n: number }>('SELECT COUNT(*) AS n FROM map_templates WHERE user_id = ?', user.id)?.n ?? 0;
    if (n >= TEMPLATES_PER_USER) return json(409, { error: `You have ${TEMPLATES_PER_USER} templates. Delete one to make room.` });
    /* (a private starting copy: no link to the map it came from, no source) */
    const keep = { ...def, id: 'new', name } as typeof def;
    delete (keep as { source?: unknown }).source;
    const w = Math.max(0, ...keep.tiles.map((r) => r.length)), h = keep.tiles.length;
    const tid = `t-${randomToken(9).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10).padEnd(6, '0')}`;
    const now = Date.now();
    /* (in the account's room for maps, mapRoom.ts) */
    try {
      withMapRoom(sql, user, () => sql.run('INSERT INTO map_templates (id, user_id, name, def, w, h, mode, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', tid, user.id, name, JSON.stringify(keep), w, h, keep.mode, now, now));
    } catch (e) {
      if (e instanceof MapRoomFull) return json(roomStatus(e), roomBody(e));
      throw e;
    }
    return json(200, { template: { id: tid, name, w, h, mode: keep.mode, updated: now } });
  }
  if (id && method === 'PATCH') {
    let b: { name?: unknown };
    try {
      b = JSON.parse((await req.text()) || '{}');
    } catch {
      return json(400, { error: 'Bad JSON.' });
    }
    const name = cleanTemplateName(b.name);
    if (!name) return json(400, { error: 'Give it a name.' });
    if (blockedText(name)) return json(400, { error: 'Pick another name.' });
    const r = mine(id);
    if (!r) return json(404, { error: 'No such template.' });
    const def = JSON.parse(r.def);
    try {
      withMapRoom(sql, user, () => sql.run('UPDATE map_templates SET name = ?, def = ?, updated = ? WHERE id = ? AND user_id = ?', name, JSON.stringify({ ...def, name }), Date.now(), id, user.id));
    } catch (e) {
      if (e instanceof MapRoomFull) return json(roomStatus(e), roomBody(e));
      throw e;
    }
    return json(200, { ok: true });
  }
  if (id && method === 'DELETE') {
    const r = mine(id);
    if (!r) return json(404, { error: 'No such template.' });
    sql.run('DELETE FROM map_templates WHERE id = ? AND user_id = ?', id, user.id);
    return json(200, { ok: true });
  }
  return json(405, { error: 'Not allowed.' });
}
