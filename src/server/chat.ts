import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { limited } from './auth';
import { isPlus } from './store';
import { levelForXp } from '../shared/protocol';
import { type ChatData, type ChatMessage } from '../shared/social';
import { capMarks } from '../shared/bio';
import { isMuted, logAction } from './moderation';
import { NO_CHAT, publicMessage, type ChatAuthor, type ChatLine, type ChatStore } from './chatCore';

export function chatSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS global_chat (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, repeat INTEGER NOT NULL DEFAULT 1)');
}

/* An account deleted: its lines go from the old table and from wherever chat lives now (Api sets the hook). */
let purgeHook: ((uid: number) => void) | null = null;
export const setChatPurge = (f: ((uid: number) => void) | null) => void (purgeHook = f);
export function deleteChatOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM global_chat WHERE user_id = ?', userId);
  purgeHook?.(userId);
}

/* The lines of the old table (global_chat, read with today's names), for moving them once to chatCore's store. */
export function legacyChatLines(sql: Sql): ChatLine[] {
  return sql
    .all<UserRow & { mid: number; body: string; mat: number; repeat: number }>('SELECT u.*, c.id mid, c.body, c.at mat, c.repeat FROM global_chat c JOIN users u ON u.id = c.user_id ORDER BY c.id')
    .map((r) => ({ id: r.mid, ...authorOf(r), text: r.body, at: r.mat, repeat: r.repeat }));
}

/* how a poster shows, saved with each line */
function authorOf(u: UserRow): ChatAuthor {
  return {
    uid: u.id, user: u.name, name: u.display_name || u.name, flair: u.flair === 'plus' && !isPlus(u) ? null : u.flair, level: levelForXp(u.xp), plus: isPlus(u),
    reserved: !u.display_name || u.display_name === u.name,
  };
}

/* no list for this reader: global chat off, or an account under 13 (kidText.ts; -1 as comments.ts: another account) */
export const noChatFor = (sql: Sql, user: UserRow | null) => true;
const CHAT_OFF_MSG = 'Global chat is off.';

interface ChatCtx {
  db: Db;
  user: UserRow | null;
  isAdmin(u: UserRow): boolean;
  store: ChatStore;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 4000) return {};
  try {
    const b = JSON.parse(text || '{}');
    return b && typeof b === 'object' ? b : {};
  } catch {
    return {};
  }
}

/* one line: no control or direction-override characters, stacked combining marks capped (shared/bio.ts), spaces collapsed */
const clean = (v: unknown) =>
  capMarks(String(v ?? ''))
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const withMine = (l: ChatLine, me: number | undefined): ChatMessage => (me === l.uid ? { ...publicMessage(l), mine: true } : publicMessage(l));

export async function chatRoute(ctx: ChatCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  if (path !== '/api/chat' && !path.startsWith('/api/chat/')) return null;
  const { db, user, store } = ctx;
  const sql = db.sql;
  const method = req.method;
  const now = Date.now();

  if (path === '/api/chat' && method === 'GET') {
    if (noChatFor(sql, user)) {
      const base = url.searchParams.get('v') === '2' ? { rev: NO_CHAT.rev } : { rev: NO_CHAT.rev, canPost: false };
      return json(200, url.searchParams.get('rev') === NO_CHAT.rev ? { ...base, same: true } : { ...base, messages: [] });
    }
    const list = await store.list();
    /* the same for everyone (the combined poll's chat, and the Worker's cache) */
    if (url.searchParams.get('v') === '2') {
      if (url.searchParams.get('rev') === list.rev) return json(200, { rev: list.rev, same: true });
      return json(200, { rev: list.rev, messages: list.lines.map(publicMessage) });
    }
    /* the list depends on your blocks too */
    const b = user ? sql.get<{ n: number; m: number }>('SELECT COUNT(*) n, COALESCE(MAX(at), 0) m FROM blocks WHERE user_id = ?', user.id) : null;
    const tag = `${list.rev}.${b ? `${b.n}.${b.m}` : 'g'}`;
    const muted = !!user && isMuted(user);
    const base: ChatData = { rev: tag, canPost: !!user && !muted, ...(muted ? { mutedUntil: user!.muted_until } : {}) };
    if (url.searchParams.get('rev') === tag) return json(200, { ...base, same: true });
    const blocked = user && b?.n ? new Set(sql.all<{ blocked_id: number }>('SELECT blocked_id FROM blocks WHERE user_id = ?', user.id).map((r) => r.blocked_id)) : null;
    const lines = blocked ? list.lines.filter((l) => !blocked.has(l.uid)) : list.lines;
    return json(200, { ...base, messages: lines.map((l) => withMine(l, user?.id)) });
  }

  if (path === '/api/chat' && method === 'POST') {
    return json(403, { error: CHAT_OFF_MSG });
  }

  if (path === '/api/chat/report' && method === 'POST') {
    if (!user) return json(401, { error: 'Sign in to report.' });
    const b = await body(req);
    const m = await store.get(Number(b.id));
    if (!m) return json(404, { error: 'No such message.' });
    if (m.uid === user.id) return json(400, { error: 'That’s your message.' });
    if (limited(`report:${user.id}`, limit('chat.report.count'), limit('chat.report.ms'))) return json(429, { error: 'Too many reports. Try again later.' });
    const reason = clean(b.reason).slice(0, 200);
    /* chat ids are stored negative, so they never clash with direct message ids in the same table */
    sql.run(
      "INSERT OR IGNORE INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'chat')",
      -m.id, user.id, user.name, m.uid, db.userById(m.uid)?.name ?? m.user, m.text, m.at, reason, now,
    );
    return json(200, { ok: true });
  }

  const del = /^\/api\/chat\/(\d+)$/.exec(path);
  if (del && method === 'DELETE') {
    if (!user || !ctx.isAdmin(user)) return json(403, { error: 'Admins only.' });
    const m = await store.remove(Number(del[1]));
    if (!m) return json(404, { error: 'No such message.' });
    logAction(sql, user, 'delete chat', { id: m.uid, name: db.userById(m.uid)?.name ?? m.user }, m.text);
    return json(200, { ok: true });
  }
  return json(404, { error: 'Not found.' });
}
