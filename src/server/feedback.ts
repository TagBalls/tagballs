import { CLIP_MAX_BYTES, CLIP_TICKS_MAX } from '../shared/clips';
import { nextId } from './ids';
import { parsePageBody } from './pageBody';
import { TEST_GAME_LINE } from '../shared/testGame';
import { FEEDBACK_CLIPS_MAX_BYTES, FEEDBACK_DETAILS_MAX, FEEDBACK_KEEP_DAYS, FEEDBACK_LABEL_MAX, FEEDBACK_LIMITS, FEEDBACK_NOTE_MAX, FEEDBACK_REPLY_MAX, MY_FEEDBACK_PER, FEEDBACK_TEXT_MAX, FEEDBACK_TEXT_MIN, FEEDBACK_VALUE_MAX, feedbackReplyText, isFeedbackStatus, isFeedbackType, type FeedbackDetail, type FeedbackItem, type FeedbackStatus, type FeedbackType, type MyFeedbackItem } from '../shared/feedback';
import { pageOf, parsePage } from '../shared/paging';
import type { Db, Sql, UserRow } from './db';
import { notify } from './notify';
import { blobStore, checkReplay, ShareError } from './replayShares';
import { clipWork } from '../shared/replayFrame';
import { can } from './staff';

const DAY = 864e5;
/* a request: base64 of the biggest clip plus the text and details */
const BODY_MAX = Math.ceil(CLIP_MAX_BYTES * 1.4) + 64_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export function feedbackSchema(sql: Sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS feedback (id INTEGER PRIMARY KEY, type TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', note TEXT NOT NULL DEFAULT '', kept INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, user_id INTEGER, ip_key TEXT NOT NULL DEFAULT '', contact INTEGER NOT NULL DEFAULT 0, build TEXT NOT NULL DEFAULT '', page TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '[]', clip_size INTEGER, clip_ticks INTEGER, clip_map TEXT NOT NULL DEFAULT '', clip_note TEXT NOT NULL DEFAULT '', reply TEXT NOT NULL DEFAULT '', replied_at INTEGER)",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS feedback_at ON feedback(at)');
  sql.exec('CREATE INDEX IF NOT EXISTS feedback_status ON feedback(status, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS feedback_ip ON feedback(ip_key, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS feedback_user ON feedback(user_id, at)');
}

/* account deleted: its reports stay, without the name (and Reply can't reach anyone) */
export function forgetFeedbackOf(sql: Sql, userId: number) {
  sql.run('UPDATE feedback SET user_id = NULL, contact = 0 WHERE user_id = ?', userId);
}

const clipId = (id: number) => `fb-${id}`;

/* reports past FEEDBACK_KEEP_DAYS go with their clips, unless kept */
function pruneFeedback(sql: Sql, now = Date.now()): number {
  const old = sql.all<{ id: number; clip_size: number | null }>('SELECT id, clip_size FROM feedback WHERE at < ? AND kept = 0 LIMIT 500', now - FEEDBACK_KEEP_DAYS * DAY);
  for (const r of old) {
    if (r.clip_size) blobStore.delete(sql, clipId(r.id));
    sql.run('DELETE FROM feedback WHERE id = ?', r.id);
  }
  return old.length;
}

/* a network as a short one-way hash: enough to count guests, never the address */
async function ipKey(ip: string) {
  if (!ip) return 'none';
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`tagballs-feedback:${ip}`)));
  return [...d.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* how many were sent in the last hour and day, by this account or (guests) this network */
function sentLately(sql: Sql, who: { userId: number } | { ipKey: string }, now: number) {
  const [col, v] = 'userId' in who ? ['user_id', who.userId] : ['ip_key', who.ipKey];
  const r = sql.get<{ h: number; d: number }>(`SELECT COALESCE(SUM(at > ?), 0) h, COUNT(*) d FROM feedback WHERE ${col} = ? AND at > ?`, now - 3600_000, v, now - DAY);
  return { hour: r?.h ?? 0, day: r?.d ?? 0 };
}

/* plain text: no control characters but new lines and tabs, at most `max` long */
const cleanText = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max) : '';
const cleanLine = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

function cleanDetails(v: unknown): FeedbackDetail[] {
  if (!Array.isArray(v)) return [];
  const out: FeedbackDetail[] = [];
  for (const d of v) {
    if (!Array.isArray(d) || d.length !== 2) continue;
    const label = cleanLine(d[0], FEEDBACK_LABEL_MAX);
    /* (console errors keep their line breaks) */
    const value = cleanText(d[1], FEEDBACK_VALUE_MAX);
    if (label && value) out.push([label, value]);
    if (out.length >= FEEDBACK_DETAILS_MAX) break;
  }
  return out;
}

function fromBase64(s: unknown): Uint8Array | null {
  if (typeof s !== 'string' || !s || s.length > BODY_MAX) return null;
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

const clipBytes = (sql: Sql) => sql.get<{ n: number }>('SELECT COALESCE(SUM(clip_size), 0) n FROM feedback')?.n ?? 0;

/* is this clip fit to keep? its facts, or why not */
async function checkClip(sql: Sql, file: Uint8Array): Promise<{ ticks: number; mapName: string } | string> {
  if (file.length > CLIP_MAX_BYTES) return 'Clip too big';
  if (clipBytes(sql) + file.length > FEEDBACK_CLIPS_MAX_BYTES) return 'Clip storage full';
  try {
    const c = await checkReplay(file, Date.now(), clipWork(CLIP_TICKS_MAX));
    if (c.span > CLIP_TICKS_MAX || c.ticks > CLIP_TICKS_MAX) return 'Clip too long';
    return { ticks: Math.min(c.ticks, c.span || c.ticks), mapName: c.mapName };
  } catch (e) {
    if (e instanceof ShareError) return `Clip unreadable (${e.message.replace(/\.$/, '')})`;
    throw e;
  }
}

class FeedbackError extends Error {
  constructor(msg: string, readonly status = 400) {
    super(msg);
  }
}

interface SubmitInput {
  type?: unknown; text?: unknown; details?: unknown; build?: unknown; page?: unknown; contact?: unknown; clip?: unknown; clipTest?: unknown; website?: unknown;
}

/* Takes one report. Throws FeedbackError for what the sender should see. */
async function submitFeedback(sql: Sql, user: UserRow | null, ip: string, b: SubmitInput, now = Date.now()): Promise<{ ok: true; id: number; clip: 'kept' | 'dropped' | null }> {
  /* the honeypot: a field people never see. Filled means a script; answer like a success and keep nothing */
  if (typeof b.website === 'string' && b.website.trim()) return { ok: true, id: 0, clip: null };
  if (!isFeedbackType(b.type)) throw new FeedbackError('Pick Bug, Idea or Other.');
  const text = cleanText(b.text, FEEDBACK_TEXT_MAX);
  if (text.replace(/\s/g, '').length < FEEDBACK_TEXT_MIN) throw new FeedbackError('Say a little more.');
  const key = await ipKey(ip);
  const lim = user ? FEEDBACK_LIMITS.user : FEEDBACK_LIMITS.guest;
  const sent = sentLately(sql, user ? { userId: user.id } : { ipKey: key }, now);
  if (sent.hour >= lim.hour || sent.day >= lim.day) {
    throw new FeedbackError(sent.day >= lim.day ? 'That’s the most for today. Try again tomorrow.' : 'That’s the most for now. Try again in an hour.', 429);
  }
  pruneFeedback(sql, now);
  /* the clip: kept when it passes, dropped with a note when it doesn't */
  let clip: { file: Uint8Array; ticks: number; mapName: string } | null = null;
  /* (a test room's report: pagePostGate took its clip, roomWrites.ts PAGE_POSTS) */
  let clipNote = b.clipTest === true ? TEST_GAME_LINE : '';
  if (b.clip !== undefined && b.clip !== null && b.clip !== '') {
    const file = fromBase64(b.clip);
    if (!file) clipNote = 'Clip unreadable';
    else {
      const c = await checkClip(sql, file);
      if (typeof c === 'string') clipNote = c;
      else clip = { file, ...c };
    }
  }
  const id = sql.run(
    'INSERT INTO feedback (id, type, text, at, user_id, ip_key, contact, build, page, details, clip_size, clip_ticks, clip_map, clip_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    nextId(sql, 'feedback'), b.type, text, now, user?.id ?? null, key, user && b.contact ? 1 : 0, cleanLine(b.build, 40), cleanLine(b.page, 200), JSON.stringify(cleanDetails(b.details)),
    clip ? clip.file.length : null, clip ? clip.ticks : null, clip?.mapName ?? '', clipNote,
  ).lastId;
  if (clip) blobStore.put(sql, clipId(id), clip.file);
  return { ok: true, id, clip: clip ? 'kept' : clipNote ? 'dropped' : null };
}

/* ---------- the sender's own ---------- */

/* Your feedback: one account's reports, newest first. Only what they sent and what came back (status, reply). */
function myFeedback(sql: Sql, userId: number, page: number, per = MY_FEEDBACK_PER) {
  const total = sql.get<{ n: number }>('SELECT COUNT(*) n FROM feedback WHERE user_id = ?', userId)?.n ?? 0;
  const pg = pageOf(total, page, per);
  const items = sql
    .all<{ id: number; type: FeedbackType; text: string; status: FeedbackStatus; at: number; clip_size: number | null; reply: string; replied_at: number | null }>(
      'SELECT id, type, text, status, at, clip_size, reply, replied_at FROM feedback WHERE user_id = ? ORDER BY at DESC, id DESC LIMIT ? OFFSET ?',
      userId, pg.per, pg.from,
    )
    .map((r): MyFeedbackItem => ({ id: r.id, type: r.type, text: r.text, status: r.status, at: r.at, clip: !!r.clip_size, reply: r.reply, repliedAt: r.replied_at }));
  return { items, total: pg.total, page: pg.page, pages: pg.pages, per: pg.per };
}


interface Row {
  id: number; type: FeedbackType; text: string; status: FeedbackStatus; note: string; kept: number; at: number; user_id: number | null; contact: number;
  build: string; page: string; details: string; clip_size: number | null; clip_ticks: number | null; clip_map: string; clip_note: string; reply: string;
  replied_at: number | null; name: string | null; display_name: string | null;
}
const SELECT = 'SELECT f.*, u.name, u.display_name FROM feedback f LEFT JOIN users u ON u.id = f.user_id';

function itemOf(r: Row): FeedbackItem {
  let details: FeedbackDetail[] = [];
  try {
    details = JSON.parse(r.details);
  } catch {
    /* none */
  }
  return {
    id: r.id, type: r.type, text: r.text, status: r.status, note: r.note, kept: !!r.kept, at: r.at,
    by: r.name ? { name: r.name, displayName: r.display_name || null } : null, contact: !!r.contact && !!r.name, build: r.build, page: r.page, details,
    clip: r.clip_size ? { size: r.clip_size, ticks: r.clip_ticks ?? 0, mapName: r.clip_map } : null, clipNote: r.clip_note,
    reply: r.reply, repliedAt: r.replied_at,
  };
}

interface FeedbackFilter { type?: string | null; status?: string | null; clip?: string | null; build?: string | null }

const newCount = (sql: Sql) => sql.get<{ n: number }>("SELECT COUNT(*) n FROM feedback WHERE status = 'new'")?.n ?? 0;
const getRow = (sql: Sql, id: number) => sql.get<Row>(`${SELECT} WHERE f.id = ?`, id);

function updateFeedback(sql: Sql, id: number, b: { status?: unknown; note?: unknown; kept?: unknown }): FeedbackItem | string {
  if (!getRow(sql, id)) return 'No such report.';
  if (b.status !== undefined) {
    if (!isFeedbackStatus(b.status)) return 'Unknown status.';
    sql.run('UPDATE feedback SET status = ? WHERE id = ?', b.status, id);
  }
  if (b.note !== undefined) sql.run('UPDATE feedback SET note = ? WHERE id = ?', cleanText(b.note, FEEDBACK_NOTE_MAX), id);
  if (b.kept !== undefined) sql.run('UPDATE feedback SET kept = ? WHERE id = ?', b.kept ? 1 : 0, id);
  return itemOf(getRow(sql, id)!);
}

/* Reply: a short notice in the reporter's bell. Signed-in reporters who ticked "You can contact me" only. */
function replyFeedback(sql: Sql, id: number, text: unknown, now = Date.now()): FeedbackItem | string {
  const r = getRow(sql, id);
  if (!r) return 'No such report.';
  if (!r.user_id || !r.name || !r.contact) return 'This reporter can’t be reached.';
  const reply = cleanLine(text, FEEDBACK_REPLY_MAX);
  if (!reply) return 'Write a reply.';
  notify(sql, r.user_id, 'notice', null, { text: feedbackReplyText(r.type, reply) });
  sql.run("UPDATE feedback SET reply = ?, replied_at = ?, status = CASE status WHEN 'new' THEN 'seen' ELSE status END WHERE id = ?", reply, now, id);
  return itemOf(getRow(sql, id)!);
}

/* ---------- routes ---------- */

async function body(req: Request, max: number): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length') ?? 0) > max) throw new FeedbackError('That’s too big to send.', 413);
  const text = await req.text();
  if (text.length > max) throw new FeedbackError('That’s too big to send.', 413);
  return parsePageBody(text);
}

interface FeedbackCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
}

export const isFeedbackPath = (path: string) => path === '/api/feedback' || path === '/api/feedback/mine';

export async function feedbackRoute(ctx: FeedbackCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  if (!isFeedbackPath(path)) return null;
  try {
    return await route(ctx, req, path, url);
  } catch (e) {
    if (e instanceof FeedbackError) return json(e.status, { error: e.message });
    throw e;
  }
}

async function route({ db, user, ip }: FeedbackCtx, req: Request, path: string, url: URL): Promise<Response> {
  const sql = db.sql;
  const method = req.method;
  if (path === '/api/feedback') {
    if (method !== 'POST') return json(405, { error: 'Not allowed.' });
    return json(200, await submitFeedback(sql, user, ip, await body(req, BODY_MAX)));
  }
  if (path === '/api/feedback/mine') {
    if (method !== 'GET') return json(405, { error: 'Not allowed.' });
    if (!user) return json(401, { error: 'Sign in to see your feedback.' });
    return json(200, myFeedback(sql, user.id, parsePage(url.searchParams.get('page'))));
  }
  if (!can(sql, user, 'admin')) return json(403, { error: 'Admins only.' });
  const q = url.searchParams;
  const filter: FeedbackFilter = { type: q.get('type'), status: q.get('status'), clip: q.get('clip'), build: q.get('build') };
  
  
  
  const m = /^\/api\/admin\/feedback\/(\d{1,12})(\/clip|\/reply)?$/.exec(path);
  if (!m) return json(404, { error: 'Not found.' });
  const id = Number(m[1]);
  if (m[2] === '/clip') {
    const bytes = getRow(sql, id)?.clip_size ? blobStore.get(sql, clipId(id)) : null;
    if (!bytes) return json(404, { error: 'No clip.' });
    return new Response(bytes as Uint8Array<ArrayBuffer>, { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, no-store', 'content-length': String(bytes.length) } });
  }
  if (m[2] === '/reply') {
    if (method !== 'POST') return json(405, { error: 'Not allowed.' });
    const r = replyFeedback(sql, id, (await body(req, 4000)).text);
    return typeof r === 'string' ? json(r === 'No such report.' ? 404 : 400, { error: r }) : json(200, { item: r, new: newCount(sql) });
  }
  if (method === 'GET') {
    const r = getRow(sql, id);
    if (!r) return json(404, { error: 'No such report.' });
    /* opened: a New one is Seen */
    if (r.status === 'new') sql.run("UPDATE feedback SET status = 'seen' WHERE id = ?", id);
    return json(200, { item: itemOf(getRow(sql, id)!), new: newCount(sql) });
  }
  if (method === 'PATCH') {
    const r = updateFeedback(sql, id, await body(req, 8000));
    return typeof r === 'string' ? json(r === 'No such report.' ? 404 : 400, { error: r }) : json(200, { item: r, new: newCount(sql) });
  }
  return json(405, { error: 'Not allowed.' });
}
