import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import { chunkedAll } from './sqlChunks';
import { limited } from './auth';
import { isPlus } from './store';
import { isKid, profileHidden } from './privacy';
import { isBanned, isMuted } from './moderation';
import { can, logStaff } from './staff';
import { levelForXp } from '../shared/protocol';
import { capMarks, dropInvisible } from '../shared/bio';
import { LINK_AGE_MS, REPEAT_MS, hasLink } from '../shared/chatRules';
import { networkOf } from '../shared/network';
import { officerLog } from './communityLog';
import { errLine, type LineParams, type ServerCode } from '../i18n/server';
import {
  CHAT_BY_PER, CHAT_GAP_MS, CHAT_KEEP, CHAT_MAX, CHAT_MUTE_MAX_MIN, CHAT_PER_MIN, COMMUNITIES_ON, chatStore, linkPlain, mayDo, slowOf,
  type CommunityChatData, type CommunityChatLine, type CommunityRole,
} from '../shared/communities';

import { cchatReportId } from './reportIds';
/* the trim runs on a community's first line after World starts, then every TRIM_EVERY lines */
const TRIM_EVERY = 50;
/* removals remembered per community for pages that have older lines (past this: they start over) */
const GONE_KEEP = 100;
/* a member's read mark is written at most this often (and when their page leaves the chat) */
const READ_SAVE_MS = 30_000;
/* reads from the start: per account and per network a minute (a page opening the chat makes one) */
const FULL_PER_MIN = limit('communityChat.FULL_PER_MIN');
const FULL_NET_PER_MIN = limit('communityChat.FULL_NET_PER_MIN');
/* cached ranges ("the lines after id N") per community until its next change (pages converge on the newest id, so a
   big chat's hundreds of open pages share a few) */
const CACHE_KEEP = 32;
/* a trim deletes at most this many lines in one statement (a chat that grew past its keep while World was away, or a
   200,000-line table, is cut back over several lines, never in one giant statement) */
const TRIM_BATCH = 2000;
const UNREAD_CAP = 100;

export function communityChatSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS community_chat (id INTEGER PRIMARY KEY, community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)');
  /* the read, the newest id and the trim: a range of one community's lines by id */
  sql.exec('CREATE INDEX IF NOT EXISTS community_chat_c ON community_chat(community_id, id)');
  /* account deletion: their lines */
  sql.exec('CREATE INDEX IF NOT EXISTS community_chat_user ON community_chat(user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS community_chat_read (community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, last_id INTEGER NOT NULL, PRIMARY KEY (community_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS community_chat_read_user ON community_chat_read(user_id)');
  /* muted here by an officer until `until`; kept through leaving and joining again, gone with the community */
  sql.exec('CREATE TABLE IF NOT EXISTS community_chat_mutes (community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER NOT NULL, by_id INTEGER, PRIMARY KEY (community_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS community_chat_mutes_user ON community_chat_mutes(user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_chat_mutes_by ON community_chat_mutes(by_id)');
}

/* ---------- World's memory ---------- */

interface Room {
  /* the newest line id ever written (0: none) */
  last: number;
  /* moves on every line, removal and mute; starts at the time the room was made, so a page's rev from before (World
     started again) is older than `since` and gets every line again */
  rev: number;
  since: number;
  posts: number;
  gone: { id: number; rev: number }[];
  /* a page whose rev is older than this missed removals no longer remembered */
  floor: number;
  /* the community's chat mutes, account -> until (read on first need, kept in step by every writer) */
  mutes: Map<number, number> | null;
  /* each member's read mark: `read` the newest id they were sent, `saved` what the table has, `at` when it was saved */
  marks: Map<number, { read: number; saved: number; at: number }>;
  /* "the lines after id N" (N -> rows, newest first) as read since the last change: one read for every page asking */
  cache: Map<number, Raw[]>;
  /* the community's size and slow mode as read at `at` (kept SIZE_MS; the slow route drops it) */
  size: { members: number; slow: number; at: number } | null;
}
/* a line with the author columns it needs (no whole account rows) */
interface Raw {
  id: number;
  user_id: number;
  body: string;
  at: number;
  name: string;
  display_name: string | null;
  xp: number;
  plus_until: number;
  delete_at: number | null;
}
interface Mem {
  members: Map<number, number>;
  rooms: Map<number, Room>;
  /* each account's lines of the last REPEAT_MS (the repeat rule) */
  said: Map<number, { text: string; at: number }[]>;
}
const mems = new WeakMap<Sql, Mem>();
const memOf = (sql: Sql) => {
  let m = mems.get(sql);
  if (!m) mems.set(sql, (m = { members: new Map(), rooms: new Map(), said: new Map() }));
  return m;
};
/* the account's community id (0: none), from memory once known */
function communityOfUser(sql: Sql, userId: number): number {
  const m = memOf(sql);
  const hit = m.members.get(userId);
  if (hit !== undefined) return hit;
  /* (a row of a disbanded community waiting for its clean-up is no community) */
  const c = sql.get<{ community_id: number }>('SELECT m.community_id FROM community_members m JOIN communities c ON c.id = m.community_id AND c.disbanded = 0 WHERE m.user_id = ?', userId)?.community_id ?? 0;
  if (m.members.size > 100_000) m.members.clear();
  m.members.set(userId, c);
  return c;
}
/* the community of each of these accounts (0: none): from memory, the unknown ones in one statement per 90 ids
   (communities.ts: who in a community is on now, from the site's online list) */
export function communityOfUsers(sql: Sql, ids: readonly number[]): Map<number, number> {
  const m = memOf(sql);
  const out = new Map<number, number>();
  const ask: number[] = [];
  for (const id of ids) {
    const hit = m.members.get(id);
    if (hit === undefined) ask.push(id);
    else out.set(id, hit);
  }
  if (ask.length) {
    const got = new Map(chunkedAll<{ user_id: number; community_id: number }>(
      sql, ask, (q) => `SELECT m.user_id, m.community_id FROM community_members m JOIN communities c ON c.id = m.community_id AND c.disbanded = 0 WHERE m.user_id IN ${q}`,
    ).map((r) => [r.user_id, r.community_id]));
    if (m.members.size + ask.length > 100_000) m.members.clear();
    for (const id of ask) {
      const c = got.get(id) ?? 0;
      m.members.set(id, c);
      out.set(id, c);
    }
  }
  return out;
}
function roomOf(sql: Sql, cid: number): Room {
  const m = memOf(sql);
  let r = m.rooms.get(cid);
  if (!r) {
    const last = sql.get<{ n: number }>('SELECT COALESCE(MAX(id), 0) n FROM community_chat WHERE community_id = ?', cid)?.n ?? 0;
    const now = Date.now();
    r = { last, rev: now, since: now, posts: 0, gone: [], floor: now, mutes: null, marks: new Map(), cache: new Map(), size: null };
    m.rooms.set(cid, r);
  }
  return r;
}
/* the size and slow mode (slow mode's floor and the trim's keep), from memory, read again after SIZE_MS */
const SIZE_MS = 60_000;
function sizeOf(sql: Sql, r: Room, cid: number, now: number) {
  if (!r.size || now - r.size.at >= SIZE_MS) {
    const row = sql.get<{ members: number; slow: number }>('SELECT members, slow FROM communities WHERE id = ?', cid);
    r.size = { members: row?.members ?? 0, slow: row?.slow ?? 0, at: now };
  }
  return r.size;
}
/* communities.ts: slow mode changed (pages ask again and see it) */
export function chatSlowChanged(sql: Sql, cid: number) {
  const r = memOf(sql).rooms.get(cid);
  if (r) {
    r.size = null;
    changed(r);
  }
}
/* every change: pages ask again, and the cached ranges go */
const changed = (r: Room) => {
  r.rev++;
  r.cache.clear();
};
const goneLine = (r: Room, id: number) => {
  changed(r);
  r.gone.push({ id, rev: r.rev });
  if (r.gone.length > GONE_KEEP) r.floor = r.gone.splice(0, r.gone.length - GONE_KEEP).pop()!.rev;
};

/* communities.ts calls these whenever a member row is written or removed */
export const forgetChatMember = (sql: Sql, userId: number) => void memOf(sql).members.delete(userId);
/* disbanded: World forgets it at once; its rows go in bounded steps (communities.ts cleanStep, CHAT_TABLES) */
export const CHAT_TABLES = ['community_chat', 'community_chat_read', 'community_chat_mutes'] as const;
export function forgetChatOfCommunity(sql: Sql, cid: number) {
  const m = memOf(sql);
  m.rooms.delete(cid);
  for (const [u, c] of m.members) if (c === cid) m.members.delete(u);
}
/* out of a community: where they read up to goes (their lines and a mute stay) */
export function chatLeft(sql: Sql, cid: number, userId: number) {
  sql.run('DELETE FROM community_chat_read WHERE community_id = ? AND user_id = ?', cid, userId);
  memOf(sql).rooms.get(cid)?.marks.delete(userId);
  forgetChatMember(sql, userId);
}
export function chatOwnerUnmuted(sql: Sql, cid: number, userId: number) {
  const n = sql.run('DELETE FROM community_chat_mutes WHERE community_id = ? AND user_id = ?', cid, userId).changes;
  const r = memOf(sql).rooms.get(cid);
  if (r) {
    r.mutes?.delete(userId);
    if (n) changed(r);
  }
}
/* account deleted: their lines (gone from pages too), read marks and mutes; a mute they set stays, by nobody */
export function deleteChatOf(sql: Sql, userId: number) {
  const lines = sql.all<{ id: number; community_id: number }>('SELECT id, community_id FROM community_chat WHERE user_id = ?', userId);
  sql.run('DELETE FROM community_chat WHERE user_id = ?', userId);
  sql.run('DELETE FROM community_chat_read WHERE user_id = ?', userId);
  sql.run('DELETE FROM community_chat_mutes WHERE user_id = ?', userId);
  sql.run('UPDATE community_chat_mutes SET by_id = NULL WHERE by_id = ?', userId);
  const m = memOf(sql);
  for (const l of lines) {
    const r = m.rooms.get(l.community_id);
    if (r) goneLine(r, l.id);
  }
  for (const r of m.rooms.values()) {
    r.mutes?.delete(userId);
    r.marks.delete(userId);
  }
  m.said.delete(userId);
  forgetChatMember(sql, userId);
}

/* the social poll's `cm`: your community's newest line id (no SQL once known) */
export function chatMark(sql: Sql, userId: number): number | undefined {
  if (!COMMUNITIES_ON) return undefined;
  const cid = communityOfUser(sql, userId);
  return cid ? roomOf(sql, cid).last : undefined;
}
/* where this member read up to (from memory once read; the table may be up to READ_SAVE_MS behind) */
function markOf(sql: Sql, r: Room, cid: number, userId: number) {
  let k = r.marks.get(userId);
  if (!k) {
    const v = sql.get<{ last_id: number }>('SELECT last_id FROM community_chat_read WHERE community_id = ? AND user_id = ?', cid, userId)?.last_id ?? 0;
    r.marks.set(userId, (k = { read: v, saved: v, at: 0 }));
  }
  return k;
}
/* they were sent up to `last`: kept in memory, written when READ_SAVE_MS passed since the last write, or `force` (closing) */
function seen(sql: Sql, r: Room, cid: number, userId: number, last: number, now: number, force: boolean) {
  const k = markOf(sql, r, cid, userId);
  if (last > k.read) k.read = last;
  if (k.read > k.saved && (force || now - k.at >= READ_SAVE_MS)) {
    sql.run(
      'INSERT INTO community_chat_read (community_id, user_id, last_id) VALUES (?, ?, ?) ON CONFLICT(community_id, user_id) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)',
      cid, userId, k.read,
    );
    k.saved = k.read;
    k.at = now;
  }
}
/* the page's Chat place: the newest line, and lines from others since they joined and after where they read up to,
   minus accounts they blocked (a range of at most CHAT_KEEP + 49 rows by the index; on a page read, never a poll) */
export function chatUnreadOf(sql: Sql, cid: number, userId: number, joined: number) {
  const r = roomOf(sql, cid);
  const last = r.last;
  const read = markOf(sql, r, cid, userId).read;
  /* (among the newest CHAT_KEEP lines only, the ones a page reads: at most CHAT_KEEP index steps however long the
     table or the time away; counted up to UNREAD_CAP) */
  const unread = last > read
    ? Math.min(UNREAD_CAP, sql.get<{ n: number }>(
      `SELECT COUNT(*) n FROM (SELECT at, user_id FROM community_chat WHERE community_id = ? AND id > ? ORDER BY id DESC LIMIT ${CHAT_KEEP})
       WHERE at >= ? AND user_id != ? AND user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?)`,
      cid, read, joined, userId, userId,
    )?.n ?? 0)
    : 0;
  return { last, unread };
}

/* back to `keep` lines: the cut-off id is one index step `keep` deep, then at most TRIM_BATCH of the oldest go (a table
   far past its keep shrinks TRIM_BATCH a trim, every TRIM_EVERY lines, instead of in one statement) */
function trimChat(sql: Sql, cid: number, keep: number) {
  const cut = sql.get<{ id: number }>('SELECT id FROM community_chat WHERE community_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?', cid, keep)?.id;
  if (cut === undefined) return 0;
  return sql.run(
    'DELETE FROM community_chat WHERE id IN (SELECT id FROM community_chat WHERE community_id = ? AND id <= ? ORDER BY id LIMIT ?)', cid, cut, TRIM_BATCH,
  ).changes;
}

/* ---------- the routes ---------- */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const no = (status: number, c: ServerCode, p?: LineParams, more?: Record<string, unknown>) => {
  const e = errLine(c, p);
  return json(status, { error: e.msg, code: e.c, params: e.p, ...more });
};
/* one line: invisible characters as bios drop them, stacked marks capped, controls to spaces, spaces collapsed */
const cleanChat = (v: unknown) =>
  capMarks(dropInvisible(String(v ?? '').slice(0, CHAT_MAX * 4)))
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const intOf = (v: unknown) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

interface MRow {
  role: CommunityRole;
  joined: number;
  /* the account's blocks, comma-separated (null: none) */
  bl?: string | null;
}
interface ChatCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
}
/* the member row and the account's blocks, one statement */
const memberOf = (sql: Sql, cid: number, userId: number) =>
  sql.get<MRow>('SELECT role, joined, (SELECT group_concat(blocked_id) FROM blocks WHERE user_id = ?) bl FROM community_members WHERE community_id = ? AND user_id = ?', userId, cid, userId);
/* does this page's rev still line up with the room (else: it starts over)? */
const known = (room: Room | undefined, pageRev: number) => !!room && pageRev >= room.since && pageRev >= room.floor && pageRev <= room.rev;
/* the lines after `from`, newest first: one read for every page asking until the next change */
function rangeOf(sql: Sql, room: Room, cid: number, from: number): Raw[] {
  let rows = room.cache.get(from);
  if (!rows) {
    rows = sql.all<Raw>(
      `SELECT c.id, c.user_id, c.body, c.at, u.name, u.display_name, u.xp, u.plus_until, u.delete_at FROM community_chat c JOIN users u ON u.id = c.user_id
       WHERE c.community_id = ? AND c.id > ? ORDER BY c.id DESC LIMIT ?`,
      cid, from, CHAT_KEEP + TRIM_EVERY,
    );
    if (room.cache.size >= CACHE_KEEP) room.cache.clear();
    room.cache.set(from, rows);
  }
  return rows;
}
interface ChatPath {
  cid: number;
  kind: 'chat' | 'mute' | 'by';
  line?: number;
  act?: 'report' | 'remove';
}

/* the lines after `after` for this member, as one answer */
function linesFor(sql: Sql, cid: number, user: UserRow, me: MRow, after: number, pageRev: number, now: number, close = false): CommunityChatData {
  const room = roomOf(sql, cid);
  const isKnown = known(room, pageRev);
  const reset = after > 0 && !isKnown;
  const from = reset ? 0 : after;
  /* for this member: since they joined, minus accounts they blocked and accounts waiting to be deleted */
  const blocked = me.bl ? new Set(String(me.bl).split(',').map(Number)) : null;
  const rows: Raw[] = [];
  for (const r of rangeOf(sql, room, cid, from)) {
    if (r.at < me.joined || (r.delete_at ?? 0) > 0 || blocked?.has(r.user_id)) continue;
    rows.push(r);
    if (rows.length >= CHAT_KEEP) break;
  }
  const read = markOf(sql, room, cid, user.id).read;
  seen(sql, room, cid, user.id, room.last, now, close);
  const out: CommunityChatData = {
    lines: rows.reverse().map((r): CommunityChatLine => {
      const l: CommunityChatLine = { id: r.id, at: r.at, text: r.body, user: r.name, name: r.display_name || r.name, level: levelForXp(r.xp) };
      if (isPlus(r)) l.plus = true;
      if (r.user_id === user.id) l.mine = true;
      return l;
    }),
    rev: room.rev,
    last: room.last,
    read,
    canPost: true,
  };
  if (reset) out.reset = true;
  if (isKnown && pageRev < room.rev) {
    const gone = room.gone.filter((g) => g.rev > pageRev).map((g) => g.id);
    if (gone.length) out.gone = gone;
  }
  const why = whyNot(sql, cid, user, now);
  if (why) Object.assign(out, { canPost: false }, why);
  /* slow mode, for the box's word (from memory) */
  const size = sizeOf(sql, room, cid, now);
  const slow = slowOf(size.slow, size.members);
  if (slow) out.slow = slow;
  return out;
}
/* why this member can't type now (null: they can) */
function whyNot(sql: Sql, cid: number, user: UserRow, now: number): { why: CommunityChatData['why']; until?: number } | null {
  if (isKid(user)) return { why: 'kid' };
  if (isMuted(user)) return { why: 'muted', until: user.muted_until ?? 0 };
  const until = mutesOf(sql, roomOf(sql, cid), cid).get(user.id) ?? 0;
  return until > now ? { why: 'chatMuted', until } : null;
}
function mutesOf(sql: Sql, r: Room, cid: number) {
  r.mutes ??= new Map(sql.all<{ user_id: number; until: number }>('SELECT user_id, until FROM community_chat_mutes WHERE community_id = ?', cid).map((m) => [m.user_id, m.until]));
  return r.mutes;
}
/* the repeat rule (global chat's REPEAT_MS): the same text from the same account again within it */
const saidOf = (m: Mem, userId: number, now: number) => (m.said.get(userId) ?? []).filter((x) => now - x.at < REPEAT_MS);
const repeated = (m: Mem, userId: number, text: string, now: number) => saidOf(m, userId, now).some((x) => x.text === text.toLowerCase());
function noteSaid(m: Mem, userId: number, text: string, now: number) {
  const mine = saidOf(m, userId, now);
  mine.push({ text: text.toLowerCase(), at: now });
  m.said.set(userId, mine.slice(-CHAT_PER_MIN));
  if (m.said.size > 10_000) for (const [k, l] of m.said) if (!l.length || now - l[l.length - 1].at >= REPEAT_MS) m.said.delete(k);
}

export function chatRoute(ctx: ChatCtx, method: string, p: ChatPath, b: Record<string, any>, url: URL, now: number): Response | null {
  const { db, user } = ctx;
  const sql = db.sql;
  const { cid } = p;
  const m = memOf(sql);
  if (p.kind === 'chat' && !p.line && method === 'GET') {
    if (!user) return no(401, 'community.signIn');
    if (limited(`cchatr:${user.id}`, limit('communityChat.cchatr.count'), limit('communityChat.cchatr.ms'))) return no(429, 'community.slow');
    const after = intOf(url.searchParams.get('after'));
    const pageRev = intOf(url.searchParams.get('rev'));
    const close = url.searchParams.get('close') === '1';
    /* the open chat's check: nothing new since the page's rev, answered from memory (no SQL; closing: the read mark
       is saved if it moved) */
    if (!isBanned(user) && communityOfUser(sql, user.id) === cid) {
      const room = m.rooms.get(cid);
      if (room && pageRev === room.rev && after >= room.last) {
        if (close) seen(sql, room, cid, user.id, 0, now, true);
        return json(200, { rev: room.rev, same: true });
      }
    }
    /* a read from the start (up to CHAT_KEEP lines): its own small limit per account and per network */
    if ((after === 0 || !known(m.rooms.get(cid), pageRev))
      && (limited(`cchat0:${user.id}`, FULL_PER_MIN, limit('communityChat.cchat0.ms')) || limited(`cchat0n:${networkOf(ctx.ip)}`, FULL_NET_PER_MIN, limit('communityChat.cchat0n.ms')))) return no(429, 'community.slow');
  } else if (method !== 'POST' && !(p.kind === 'by' && method === 'GET')) return null;
  if (!user) return no(401, 'community.signIn');
  if (isBanned(user)) return no(403, 'community.banned');
  if ((p.kind === 'mute' || p.act === 'remove') && limited(`cact:${user.id}`, limit('communityChat.cact.count'), limit('communityChat.cact.ms'))) return no(429, 'community.slow');
  const me = memberOf(sql, cid, user.id);
  let staffSeen: boolean | undefined;
  const staff = () => (staffSeen ??= can(sql, user, 'moderate'));
  if (!me) {
    forgetChatMember(sql, user.id);
    /* an outsider: a hidden (staff aside) or missing community answers as its page does */
    const c = sql.get<{ hidden: number }>('SELECT hidden FROM communities WHERE id = ? AND disbanded = 0', cid);
    if (!c || (c.hidden && !staff())) return no(404, 'community.notFound');
    /* (staff remove any line without being a member) */
    if (!(p.act === 'remove' && staff())) return no(403, 'community.chatMembers');
  } else if (!m.rooms.has(cid) && !sql.get('SELECT 1 FROM communities WHERE id = ? AND disbanded = 0', cid)) {
    /* (a member row names a live community: disbanding deletes them and the room together; checked on first touch) */
    return no(404, 'community.notFound');
  }

  /* officers: one member's recent lines here since the officer joined, newest first, CHAT_BY_PER a page before `before` */
  if (p.kind === 'by') {
    if (method !== 'GET') return null;
    const officer = !!me && mayDo(me.role, 'remove');
    if (!officer) return no(403, 'community.role');
    if (limited(`cchatby:${user.id}`, limit('communityChat.cchatby.count'), limit('communityChat.cchatby.ms'))) return no(429, 'community.slow');
    const who = db.userByName(String(url.searchParams.get('name') ?? '').trim());
    /* (an account waiting to be deleted or under 13 is named nowhere, as its lines are left out of the chat) */
    if (!who || profileHidden(who)) return no(404, 'community.noPlayer');
    const beforeId = intOf(url.searchParams.get('before'));
    const before = beforeId || Number.MAX_SAFE_INTEGER;
    const since = me!.joined;
    const rows = sql.all<{ id: number; body: string; at: number }>(
      'SELECT id, body, at FROM community_chat WHERE user_id = ? AND community_id = ? AND id < ? AND at >= ? ORDER BY id DESC LIMIT ?', who.id, cid, before, since, CHAT_BY_PER + 1,
    );
    const more = rows.length > CHAT_BY_PER;
    const lines: CommunityChatLine[] = rows.slice(0, CHAT_BY_PER).map((r) => ({ id: r.id, at: r.at, text: r.body, user: who.name, name: who.display_name || who.name, level: levelForXp(who.xp), ...(isPlus(who) ? { plus: true } : {}) }));
    return json(200, { lines, ...(more ? { before: lines[lines.length - 1].id } : {}) });
  }

  if (p.kind === 'chat' && !p.line) {
    if (method === 'GET') return json(200, linesFor(sql, cid, user, me!, intOf(url.searchParams.get('after')), intOf(url.searchParams.get('rev')), now, url.searchParams.get('close') === '1'));
    const why = whyNot(sql, cid, user, now);
    if (why?.why === 'kid') return no(403, 'community.kid');
    if (why?.why === 'muted') return no(403, 'community.muted', undefined, { mutedUntil: why.until });
    if (why?.why === 'chatMuted') return no(403, 'community.chatMuted', { n: Math.max(1, Math.ceil((why.until! - now) / 60_000)) }, { mutedUntil: why.until });
    const text = cleanChat(b.text);
    if (!text) return no(400, 'community.chatEmpty');
    if (text.length > CHAT_MAX) return no(400, 'community.chatLong', { max: CHAT_MAX });
    /* global chat's spam rule: no links from accounts under a day old (full-width and other forms read as plain letters,
       dots written as other characters as dots: shared/communities.ts linkPlain) */
    if (now - user.created < LINK_AGE_MS && hasLink(linkPlain(text))) return no(400, 'community.chatLink');
    if (repeated(m, user.id, text, now)) return no(400, 'community.chatSame');
    /* slow mode (officers' step, never under the size's floor): one line per `slow` seconds per person, beside the
       usual gap and per-minute limit */
    const size = sizeOf(sql, roomOf(sql, cid), cid, now);
    const slow = slowOf(size.slow, size.members);
    if (slow && limited(`cslow:${user.id}:${slow}`, limit('communityChat.cslow.count'), slow * 1000)) return no(429, 'community.chatSlow', { n: slow });
    if (limited(`cchat:${user.id}`, limit('communityChat.cchat.count'), CHAT_GAP_MS) || limited(`cchat-min:${user.id}`, CHAT_PER_MIN, limit('communityChat.cchat-min.ms'))) return no(429, 'community.slow');
    const room = roomOf(sql, cid);
    const id = sql.run('INSERT INTO community_chat (id, community_id, user_id, body, at) VALUES (?, ?, ?, ?, ?)', nextId(sql, 'community_chat'), cid, user.id, text, now).lastId;
    noteSaid(m, user.id, text, now);
    room.last = Math.max(room.last, id);
    changed(room);
    if (room.posts++ % TRIM_EVERY === 0) trimChat(sql, cid, chatStore(size.members));
    return json(200, { ...linesFor(sql, cid, user, me!, intOf(b.after), intOf(b.rev), now), id });
  }

  if (p.kind === 'chat' && p.line) {
    const line = sql.get<{ id: number; user_id: number; body: string; at: number }>('SELECT id, user_id, body, at FROM community_chat WHERE id = ? AND community_id = ?', p.line, cid);
    if (!line) return no(404, 'community.lineGone');
    if (p.act === 'report') {
      /* only a line they can read: from since they joined, not from an account they blocked (else as if it were not there) */
      if (!me || line.at < me.joined || (me.bl && String(me.bl).split(',').map(Number).includes(line.user_id))) return no(404, 'community.lineGone');
      if (line.user_id === user.id) return no(400, 'community.reportMine');
      if (limited(`report:${user.id}`, limit('communityChat.report.count'), limit('communityChat.report.ms'))) return no(429, 'community.slow');
      const sender = sql.get<{ name: string }>('SELECT name FROM users WHERE id = ?', line.user_id)?.name ?? '';
      sql.run(
        "INSERT OR IGNORE INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'cchat')",
        cchatReportId(line.id), user.id, user.name, line.user_id, sender, line.body, line.at, cleanChat(b.reason).slice(0, 200), now,
      );
      return json(200, { ok: true });
    }
    const author = line.user_id === user.id ? me?.role : sql.get<MRow>('SELECT role FROM community_members WHERE community_id = ? AND user_id = ?', cid, line.user_id)?.role;
    const mayMember = !!me && (line.user_id === user.id ? mayDo(me.role, 'remove') : author === 'owner' ? false : mayDo(me.role, author === 'officer' ? 'removeOfficer' : 'remove'));
    if (!mayMember && !staff()) return no(403, 'community.role');
    sql.run('DELETE FROM community_chat WHERE id = ?', line.id);
    goneLine(roomOf(sql, cid), line.id);
    if (mayMember && line.user_id !== user.id) officerLog(sql, cid, user.id, 'chat remove', { target: line.user_id, ref: line.id, detail: line.body }, now);
    if (!mayMember) {
      const sender = sql.get<{ name: string }>('SELECT name FROM users WHERE id = ?', line.user_id)?.name ?? '';
      const c = sql.get<{ name: string; tag: string }>('SELECT name, tag FROM communities WHERE id = ?', cid);
      logStaff(sql, user, 'community chat delete', { kind: 'community', name: c ? `${c.name} [${c.tag}]` : String(cid), ref: cid }, { detail: `${sender}: ${line.body}`.slice(0, 300) }, 'mod');
    }
    return json(200, { ok: true });
  }

  const target = db.userByName(String(b.name ?? '').trim());
  const tm = target ? sql.get<MRow>('SELECT role, joined FROM community_members WHERE community_id = ? AND user_id = ?', cid, target.id) : undefined;
  if (!target || !tm) return no(404, 'community.notMember');
  const minutes = Math.floor(Number(b.minutes));
  const ownerLifts = me!.role === 'owner' && minutes === 0;
  if (!ownerLifts && (target.id === user.id || tm.role === 'owner' || !mayDo(me!.role, tm.role === 'officer' ? 'removeOfficer' : 'remove'))) return no(403, 'community.role');
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > CHAT_MUTE_MAX_MIN) return no(400, 'community.bad');
  sql.run('DELETE FROM community_chat_mutes WHERE community_id = ? AND until <= ?', cid, now);
  const room = roomOf(sql, cid);
  const mutes = mutesOf(sql, room, cid);
  for (const [u, until] of mutes) if (until <= now) mutes.delete(u);
  if (minutes === 0) {
    sql.run('DELETE FROM community_chat_mutes WHERE community_id = ? AND user_id = ?', cid, target.id);
    mutes.delete(target.id);
  } else {
    sql.run(
      'INSERT INTO community_chat_mutes (community_id, user_id, until, by_id) VALUES (?, ?, ?, ?) ON CONFLICT(community_id, user_id) DO UPDATE SET until = excluded.until, by_id = excluded.by_id',
      cid, target.id, now + minutes * 60_000, user.id,
    );
    mutes.set(target.id, now + minutes * 60_000);
  }
  officerLog(sql, cid, user.id, minutes ? 'chat mute' : 'chat unmute', { target: target.id, detail: minutes ? `${minutes} min` : '' }, now);
  /* their page asks again and stops (or starts) offering the box */
  changed(room);
  return json(200, { ok: true, until: minutes ? now + minutes * 60_000 : 0 });
}
