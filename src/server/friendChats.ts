import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import { limited } from './auth';
import { isKid } from './privacy';
import { unseenBy } from './kidText';
import { isMuted, MUTED_MSG } from './moderation';
import { socialChanged } from './socialBump';
import { cleanText, lite } from './social';
import { LINK_AGE_MS, REPEAT_MS, hasLink } from '../shared/chatRules';
import { MSG_SHUT } from '../shared/privacyChoices';
import { KID_MSG } from '../shared/age';
import { MAX_DM, type SocialUser } from '../shared/social';
import {
  FCHAT_ADDED_MAX, FCHAT_AFTER, FCHAT_BEFORE, FCHAT_KEEP, FCHAT_MAX_ADD, FCHAT_MAX_PEOPLE, FCHAT_MIN_ADD, FCHAT_NEW_PER_HOUR, FCHAT_PER_ACCOUNT, FCHAT_TRIM_EVERY,
  type FChatData, type FChatLine, type FChatSummary,
} from '../shared/friendChats';

export function fchatSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS fchats (id INTEGER PRIMARY KEY, made_by INTEGER NOT NULL, at INTEGER NOT NULL, last_id INTEGER NOT NULL DEFAULT 0)');
  /* joined_id: the chat's newest line when they were added (they read after it); read_id: the newest they read;
     added_by: who put them in (their own id for the one who started it) */
  sql.exec('CREATE TABLE IF NOT EXISTS fchat_members (chat_id INTEGER NOT NULL, user_id INTEGER NOT NULL, joined_id INTEGER NOT NULL, read_id INTEGER NOT NULL, at INTEGER NOT NULL, added_by INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat_id, user_id))');
  const has = (t: string, c: string) => !!sql.get(`SELECT 1 FROM pragma_table_info('${t}') WHERE name = ?`, c);
  if (!has('fchat_members', 'added_by')) sql.exec('ALTER TABLE fchat_members ADD COLUMN added_by INTEGER NOT NULL DEFAULT 0');
  sql.exec('CREATE INDEX IF NOT EXISTS fchat_members_user ON fchat_members(user_id)');
  /* account deletion: who they added (added_by cleared, by this index, not a scan) */
  sql.exec('CREATE INDEX IF NOT EXISTS fchat_members_added ON fchat_members(added_by) WHERE added_by != 0');
  /* ck: the sending page's key for the line (a retry with it gets this line back), unique in its chat */
  sql.exec('CREATE TABLE IF NOT EXISTS fchat_lines (id INTEGER PRIMARY KEY, chat_id INTEGER NOT NULL, from_id INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, ck TEXT)');
  if (!has('fchat_lines', 'ck')) sql.exec('ALTER TABLE fchat_lines ADD COLUMN ck TEXT');
  sql.exec('CREATE INDEX IF NOT EXISTS fchat_lines_chat ON fchat_lines(chat_id, id)');
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS fchat_lines_ck ON fchat_lines(chat_id, ck) WHERE ck IS NOT NULL');
  /* a line its reader blocked or ignored the sender of when it was written: hidden for that reader for good */
  sql.exec('CREATE TABLE IF NOT EXISTS fchat_hidden (user_id INTEGER NOT NULL, line_id INTEGER NOT NULL, chat_id INTEGER NOT NULL, PRIMARY KEY (user_id, line_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS fchat_hidden_chat ON fchat_hidden(chat_id, line_id)');
  /* account deletion: their lines */
  sql.exec('CREATE INDEX IF NOT EXISTS fchat_lines_from ON fchat_lines(from_id)');
}

/* lines a reader doesn't see (`l` is fchat_lines): from someone they block or ignore now (social.ts HIDDEN), or written
   while they did (fchat_hidden). Three binds of the reader's id: shownBy(me) */
const SHOWN = `l.from_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?) AND l.from_id NOT IN (SELECT ignored_id FROM ignores WHERE user_id = ?)
  AND NOT EXISTS (SELECT 1 FROM fchat_hidden h WHERE h.user_id = ? AND h.line_id = l.id)`;
const shownBy = (me: number) => [me, me, me];

/* ---------- World's memory: the trim counter and the repeat rule ---------- */
interface Mem {
  posts: Map<number, number>;
  /* each account's lines of the last REPEAT_MS, by chat */
  said: Map<string, { text: string; at: number }[]>;
}
const mems = new WeakMap<Sql, Mem>();
const memOf = (sql: Sql) => {
  let m = mems.get(sql);
  if (!m) mems.set(sql, (m = { posts: new Map(), said: new Map() }));
  return m;
};

/* ---------- reads ---------- */

/* the social poll's `fc`: [chat id, unread lines] for each of your chats with lines from others past your read mark
   (one statement; the count runs only where the chat's newest id is past the mark) */
export function fchatUnread(sql: Sql, userId: number): [number, number][] {
  return sql.all<{ id: number; n: number }>(
    `SELECT m.chat_id id, (SELECT COUNT(*) FROM fchat_lines l WHERE l.chat_id = m.chat_id AND l.id > m.read_id AND l.id > m.joined_id AND l.from_id != ? AND ${SHOWN}) n
     FROM fchat_members m JOIN fchats c ON c.id = m.chat_id WHERE m.user_id = ? AND c.last_id > m.read_id`,
    userId, ...shownBy(userId), userId,
  ).filter((r) => r.n > 0).map((r) => [r.id, r.n]);
}

type LineRow = { id: number; from_id: number; body: string; at: number; ck: string | null; name: string; display_name: string | null };
const LINE_COLS = 'l.id, l.from_id, l.body, l.at, l.ck, u.name, u.display_name';
/* (the key goes back only to its sender: the page matches its own unsent copy by it) */
const toLine = (r: LineRow, me: number): FChatLine => ({ id: r.id, from: r.name, name: r.display_name || r.name, text: r.body, at: r.at, ...(r.from_id === me ? { mine: true as const, ...(r.ck ? { key: r.ck } : {}) } : {}) });
/* the other members of a chat, oldest member first */
const othersOf = (sql: Sql, chatId: number, me: number): SocialUser[] =>
  sql.all<UserRow>('SELECT u.* FROM fchat_members m JOIN users u ON u.id = m.user_id WHERE m.chat_id = ? AND m.user_id != ? ORDER BY m.at, m.user_id', chatId, me).map(lite);
const memberRow = (sql: Sql, chatId: number, userId: number) =>
  sql.get<{ joined_id: number; read_id: number; last_id: number }>('SELECT m.joined_id, m.read_id, c.last_id FROM fchat_members m JOIN fchats c ON c.id = m.chat_id WHERE m.chat_id = ? AND m.user_id = ?', chatId, userId);
const memberCount = (sql: Sql, chatId: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM fchat_members WHERE chat_id = ?', chatId)?.n ?? 0;
const chatsOf = (sql: Sql, userId: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM fchat_members WHERE user_id = ?', userId)?.n ?? 0;

/* Lines one member reads (exported for scripts/fchat-test.ts): after their joined_id, without blocked or ignored
   senders. `after`: the FCHAT_AFTER after it, oldest first; `before`: the FCHAT_BEFORE before it; neither: the newest
   FCHAT_BEFORE. `more`: older ones exist before the first. */
function fchatLines(sql: Sql, chatId: number, me: number, joined: number, q: { after?: number; before?: number }): { lines: FChatLine[]; more: boolean } {
  const base = `SELECT ${LINE_COLS} FROM fchat_lines l JOIN users u ON u.id = l.from_id
    WHERE l.chat_id = ? AND l.id > ? AND ${SHOWN}`;
  if (q.after) {
    const rows = sql.all<LineRow>(`${base} AND l.id > ? ORDER BY l.id ASC LIMIT ?`, chatId, joined, ...shownBy(me), q.after, FCHAT_AFTER);
    return { lines: rows.map((r) => toLine(r, me)), more: false };
  }
  const rows = sql.all<LineRow>(`${base} AND l.id < ? ORDER BY l.id DESC LIMIT ?`, chatId, joined, ...shownBy(me), q.before || Number.MAX_SAFE_INTEGER, FCHAT_BEFORE + 1);
  const more = rows.length > FCHAT_BEFORE;
  return { lines: rows.slice(0, FCHAT_BEFORE).reverse().map((r) => toLine(r, me)), more };
}

/* back to the newest `keep` lines of a chat (exported for scripts/fchat-test.ts) */
function trimFchat(sql: Sql, chatId: number, keep = FCHAT_KEEP) {
  const cut = sql.get<{ id: number }>('SELECT id FROM fchat_lines WHERE chat_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?', chatId, keep)?.id;
  if (cut === undefined) return 0;
  sql.run('DELETE FROM fchat_hidden WHERE chat_id = ? AND line_id <= ?', chatId, cut);
  return sql.run('DELETE FROM fchat_lines WHERE chat_id = ? AND id <= ?', chatId, cut).changes;
}

function summaries(sql: Sql, me: UserRow): FChatSummary[] {
  const mine = sql.all<{ id: number; joined_id: number; read_id: number; last_id: number; at: number }>(
    'SELECT c.id, m.joined_id, m.read_id, c.last_id, c.at FROM fchat_members m JOIN fchats c ON c.id = m.chat_id WHERE m.user_id = ?', me.id,
  );
  const unread = new Map(fchatUnread(sql, me.id));
  const out = mine.map((c): FChatSummary => {
    const members = othersOf(sql, c.id, me.id);
    const r = c.last_id > c.joined_id
      ? sql.get<LineRow>(`SELECT ${LINE_COLS} FROM fchat_lines l JOIN users u ON u.id = l.from_id
          WHERE l.chat_id = ? AND l.id > ? AND ${SHOWN} ORDER BY l.id DESC LIMIT 1`, c.id, c.joined_id, ...shownBy(me.id))
      : undefined;
    const l = r ? toLine(r, me.id) : undefined;
    const last = l ? { from: l.from, name: l.name, text: l.text.slice(0, 120), at: l.at, ...(l.mine ? { mine: true as const } : {}) } : null;
    return { id: c.id, members, last, unread: unread.get(c.id) ?? 0, ...(members.length ? {} : { alone: true as const }), at: Math.max(c.at, last?.at ?? 0) };
  });
  return out.sort((a, b) => b.at - a.at || b.id - a.id);
}

/* ---------- who may be added ---------- */

/* why `adder` can't put `other` in a chat (null: they can) */
function addRefusal(sql: Sql, adder: UserRow, other: UserRow | undefined): string | null {
  if (!other || other.id === adder.id || unseenBy(sql, other, adder.id)) return 'No player by that name.';
  if (sql.get('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?', adder.id, other.id)) return 'You blocked this player.';
  if (sql.get('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?', other.id, adder.id)) return MSG_SHUT;
  if (!sql.get('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?', adder.id, other.id)) return `${other.display_name || other.name} isn’t your friend.`;
  if (isKid(other)) return KID_MSG.theirs;
  if (chatsOf(sql, other.id) >= FCHAT_PER_ACCOUNT) return `${other.display_name || other.name} is in too many chats.`;
  if (addedBy(sql, adder.id, other.id) >= FCHAT_ADDED_MAX) return `You’ve added ${other.display_name || other.name} to ${FCHAT_ADDED_MAX} chats already.`;
  return null;
}
/* the chats `other` is in that `adder` put them in, whether or not the adder stayed; one indexed read of at most FCHAT_PER_ACCOUNT rows */
const addedBy = (sql: Sql, adder: number, other: number) =>
  sql.get<{ n: number }>('SELECT COUNT(*) n FROM fchat_members WHERE user_id = ? AND added_by = ?', other, adder)?.n ?? 0;
/* why `user` can't start, add to or write in a chat now (null: they can) */
const selfRefusal = (user: UserRow) => (isKid(user) ? 'Messages are off on this account.' : isMuted(user) ? MUTED_MSG : null);

/* the body's names: an array of strings (anything else, or any non-string in it: null, a 400) */
function namesOf(b: Record<string, unknown>): string[] | null {
  if (!Array.isArray(b.names) || b.names.length > FCHAT_MAX_PEOPLE * 2) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of b.names) {
    if (typeof n !== 'string') return null;
    const s = n.trim().slice(0, 40);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
  }
  return out;
}

/* ---------- account deletion ---------- */

const FCHAT_HIDDEN_OF_LINES = 'DELETE FROM fchat_hidden WHERE (chat_id, line_id) IN (SELECT chat_id, id FROM fchat_lines WHERE from_id = ?)';
/* their lines and memberships; a chat nobody is left in goes with its lines */
export function deleteFchatsOf(sql: Sql, userId: number) {
  const chats = sql.all<{ chat_id: number }>('SELECT chat_id FROM fchat_members WHERE user_id = ?', userId).map((r) => r.chat_id);
  /* (two keyed deletes: what they hid, by the primary key; what was hidden of theirs, by fchat_hidden_chat for each line
     of theirs through fchat_lines_from; an OR of the two scanned the whole table) */
  sql.run('DELETE FROM fchat_hidden WHERE user_id = ?', userId);
  sql.run(FCHAT_HIDDEN_OF_LINES, userId);
  sql.run('DELETE FROM fchat_lines WHERE from_id = ?', userId);
  sql.run('DELETE FROM fchat_members WHERE user_id = ?', userId);
  sql.run('UPDATE fchat_members SET added_by = 0 WHERE added_by = ? AND added_by != 0', userId);
  sql.run('UPDATE fchats SET made_by = 0 WHERE made_by = ?', userId);
  for (const c of chats) endIfEmpty(sql, c);
  memOf(sql).said.forEach((_, k) => k.startsWith(`${userId}:`) && memOf(sql).said.delete(k));
}
/* one member out of one chat (Leave chat, or marked under 13): what they hid there goes; a chat nobody is left in ends;
   the others' member lists change (their poll answers again, and the last one left sees it read only) */
function leaveFchat(sql: Sql, chatId: number, userId: number) {
  const rest = sql.all<{ user_id: number }>('SELECT user_id FROM fchat_members WHERE chat_id = ? AND user_id != ?', chatId, userId).map((r) => r.user_id);
  sql.run('DELETE FROM fchat_members WHERE chat_id = ? AND user_id = ?', chatId, userId);
  sql.run('DELETE FROM fchat_hidden WHERE chat_id = ? AND user_id = ?', chatId, userId);
  endIfEmpty(sql, chatId);
  socialChanged(userId, ...rest);
}
/* An account marked under 13 (privacy.ts staffAgeMark, applyAgeMark) leaves every chat, as it leaves its community and
   clan: no typed text from others reaches it. Its own lines stay for the others, as a member who left. A chat left with
   one member follows the usual rule (read only for that one; Leave chat ends it). */
export function kidLeavesFchats(sql: Sql, userId: number) {
  for (const { chat_id } of sql.all<{ chat_id: number }>('SELECT chat_id FROM fchat_members WHERE user_id = ?', userId)) leaveFchat(sql, chat_id, userId);
}
function endIfEmpty(sql: Sql, chatId: number) {
  if (memberCount(sql, chatId) > 0) return false;
  sql.run('DELETE FROM fchat_hidden WHERE chat_id = ?', chatId);
  sql.run('DELETE FROM fchat_lines WHERE chat_id = ?', chatId);
  sql.run('DELETE FROM fchats WHERE id = ?', chatId);
  memOf(sql).posts.delete(chatId);
  return true;
}

/* ---------- the routes ---------- */

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const no = (status: number, error: string) => json(status, { error });
/* the page's key for a line: 8 to 40 of A-Z a-z 0-9 _ - (none: undefined; anything else: null, a 400) */
const FCHAT_KEY = /^[A-Za-z0-9_-]{8,40}$/;
const keyOf = (v: unknown) => (v === undefined || v === null ? undefined : typeof v === 'string' && FCHAT_KEY.test(v) ? v : null);
const intOf = (v: unknown) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/* social.ts socialRoute hands over /api/fchats and /api/fchats/... (signed in already checked there); `body` reads the
   capped JSON body.

   The invariant: a Durable Object runs one event at a time but lets another request in at every
   await (here `await body()`, which waits on req.text()). So the body is the only await, it comes first, and every
   read of state (the account, membership, the chat, blocks, friends, the newest line) and the write it decides happen
   after it in one synchronous section. Nothing read before the await is used after it: the account is read again.
   Hence a send or add from someone who left meanwhile is refused (404), a send into a chat that ended writes nothing,
   and a member added during another write joins after the newest line at the moment they are added. Keep it so: a new
   await goes before the section, never inside it. */
export async function fchatRoute(db: Db, signedIn: UserRow, req: Request, path: string, url: URL, body: () => Promise<Record<string, unknown>>): Promise<Response> {
  const sql = db.sql;
  const method = req.method;
  const raw = method === 'POST' ? await body() : {};
  /* ---- one synchronous section from here: no await below ---- */
  const b: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const user = db.userById(signedIn.id);
  if (!user) return no(401, 'Sign in to chat.');
  const now = Date.now();
  /* under 13: no chat reads at all (the account left its chats when it was marked: kidLeavesFchats); it may still leave */
  const kid = isKid(user);

  if (path === '/api/fchats') {
    if (method === 'GET') {
      if (kid) return json(200, { chats: [] });
      if (limited(`fchat-list:${user.id}`, limit('friendChats.fchat-list.count'), limit('friendChats.fchat-list.ms'))) return no(429, 'Slow down a little.');
      return json(200, { chats: summaries(sql, user) });
    }
    if (method !== 'POST') return no(405, 'Not found.');
    const why = selfRefusal(user);
    if (why) return no(403, why);
    const names = namesOf(b);
    if (!names || names.length < FCHAT_MIN_ADD || names.length > FCHAT_MAX_ADD) return no(400, `Pick ${FCHAT_MIN_ADD} to ${FCHAT_MAX_ADD} friends.`);
    if (chatsOf(sql, user.id) >= FCHAT_PER_ACCOUNT) return no(409, `You’re in ${FCHAT_PER_ACCOUNT} chats. Leave one first.`);
    const others: UserRow[] = [];
    for (const n of names) {
      const o = db.userByName(n);
      const no2 = addRefusal(sql, user, o);
      if (no2) return no(403, no2);
      others.push(o!);
    }
    if (limited(`fchat-new:${user.id}`, FCHAT_NEW_PER_HOUR, limit('friendChats.fchat-new.ms'))) return no(429, 'Too many new chats. Try again later.');
    const id = sql.run('INSERT INTO fchats (id, made_by, at, last_id) VALUES (?, ?, ?, 0)', nextId(sql, 'fchats'), user.id, now).lastId;
    for (const [i, u] of [user, ...others].entries()) sql.run('INSERT INTO fchat_members (chat_id, user_id, joined_id, read_id, at, added_by) VALUES (?, ?, 0, 0, ?, ?)', id, u.id, now + i, user.id);
    return json(200, { chat: summaries(sql, user).find((c) => c.id === id) });
  }

  const m = /^\/api\/fchats\/(\d+)(?:\/(add|leave))?$/.exec(path);
  if (!m) return no(404, 'Not found.');
  const chatId = Number(m[1]);
  const act = m[2];
  const me = memberRow(sql, chatId, user.id);
  /* (not a member, or no such chat: the same answer) */
  if (!me) return no(404, 'No such chat.');
  const alone = () => memberCount(sql, chatId) <= 1;

  if (act === 'leave') {
    if (method !== 'POST') return no(405, 'Not found.');
    leaveFchat(sql, chatId, user.id);
    return json(200, { ok: true });
  }
  if (kid) return no(403, 'Messages are off on this account.');

  if (!act && method === 'GET') {
    if (limited(`fchat-read:${user.id}`, limit('friendChats.fchat-read.count'), limit('friendChats.fchat-read.ms'))) return no(429, 'Slow down a little.');
    const after = intOf(url.searchParams.get('after'));
    const before = intOf(url.searchParams.get('before'));
    const got = fchatLines(sql, chatId, user.id, me.joined_id, { after, before });
    /* reading the newest: the read mark moves to the chat's newest line, and the poll's `fc` answers again */
    if (!before && me.last_id > me.read_id) {
      sql.run('UPDATE fchat_members SET read_id = ? WHERE chat_id = ? AND user_id = ? AND read_id < ?', me.last_id, chatId, user.id, me.last_id);
      socialChanged(user.id);
    }
    const out: FChatData = { id: chatId, members: othersOf(sql, chatId, user.id), lines: got.lines, more: got.more, ...(alone() ? { alone: true as const } : {}) };
    return json(200, out);
  }
  if (method !== 'POST') return no(405, 'Not found.');

  const why = selfRefusal(user);
  if (why) return no(403, why);

  if (act === 'add') {
    if (alone()) return no(409, 'Everyone else left this chat.');
    const names = namesOf(b);
    if (!names?.length) return no(400, 'Pick a friend.');
    if (limited(`fchat-add:${user.id}`, limit('friendChats.fchat-add.count'), limit('friendChats.fchat-add.ms'))) return no(429, 'Slow down a little.');
    const fresh: UserRow[] = [];
    for (const n of names) {
      const o = db.userByName(n);
      if (o && sql.get('SELECT 1 FROM fchat_members WHERE chat_id = ? AND user_id = ?', chatId, o.id)) continue;
      const no2 = addRefusal(sql, user, o);
      if (no2) return no(403, no2);
      fresh.push(o!);
    }
    if (memberCount(sql, chatId) + fresh.length > FCHAT_MAX_PEOPLE) return no(409, `A chat holds ${FCHAT_MAX_PEOPLE} people.`);
    /* (they read after the chat's newest line now: me.last_id was read in this section) */
    for (const [i, u] of fresh.entries()) sql.run('INSERT INTO fchat_members (chat_id, user_id, joined_id, read_id, at, added_by) VALUES (?, ?, ?, ?, ?, ?)', chatId, u.id, me.last_id, me.last_id, now + i, user.id);
    socialChanged(...fresh.map((u) => u.id));
    return json(200, { members: othersOf(sql, chatId, user.id) });
  }

  if (act) return no(404, 'Not found.');
  /* a line */
  if (typeof b.text !== 'string') return no(400, 'Say something.');
  const key = keyOf(b.key);
  if (key === null) return no(400, 'Bad line key.');
  /* the same key again (its answer was lost, or Retry): the stored line, never a second copy. It still spends a send
     on both limiters, so replays are never free, but it is never refused: the line is already stored. */
  if (key) {
    const had = sql.get<LineRow>(`SELECT ${LINE_COLS} FROM fchat_lines l JOIN users u ON u.id = l.from_id WHERE l.chat_id = ? AND l.ck = ?`, chatId, key);
    if (had && had.from_id !== user.id) return no(409, 'Try again.');
    if (had) {
      limited(`dm:${user.id}`, limit('friendChats.dm.count'), limit('friendChats.dm.ms'));
      limited(`dm-hour:${user.id}`, limit('friendChats.dm-hour.count'), limit('friendChats.dm-hour.ms'));
      return json(200, { line: toLine(had, user.id) });
    }
  }
  if (alone()) return no(409, 'Everyone else left this chat.');
  const text = cleanText(b.text);
  if (!text) return no(400, 'Say something.');
  if (text.length > MAX_DM) return no(400, `Messages are up to ${MAX_DM} characters.`);
  if (now - user.created < LINK_AGE_MS && hasLink(text)) return no(400, 'New accounts can’t send links yet.');
  const mem = memOf(sql);
  const sk = `${user.id}:${chatId}`;
  const said = (mem.said.get(sk) ?? []).filter((x) => now - x.at < REPEAT_MS);
  if (said.some((x) => x.text === text.toLowerCase())) return no(400, 'You just said that.');
  if (limited(`dm:${user.id}`, limit('friendChats.dm.count.2'), limit('friendChats.dm.ms.2')) || limited(`dm-hour:${user.id}`, limit('friendChats.dm-hour.count.2'), limit('friendChats.dm-hour.ms.2'))) return no(429, 'Slow down a little.');
  const id = sql.run('INSERT INTO fchat_lines (id, chat_id, from_id, body, at, ck) VALUES (?, ?, ?, ?, ?, ?)', nextId(sql, 'fchat_lines'), chatId, user.id, text, now, key ?? null).lastId;
  /* members who block or ignore the sender now never see this line, even after an unblock (as Messages) */
  sql.run(
    `INSERT OR IGNORE INTO fchat_hidden (user_id, line_id, chat_id) SELECT m.user_id, ?, ? FROM fchat_members m WHERE m.chat_id = ? AND m.user_id != ?
       AND (EXISTS (SELECT 1 FROM blocks WHERE user_id = m.user_id AND blocked_id = ?) OR EXISTS (SELECT 1 FROM ignores WHERE user_id = m.user_id AND ignored_id = ?))`,
    id, chatId, chatId, user.id, user.id, user.id,
  );
  sql.run('UPDATE fchats SET last_id = ? WHERE id = ?', id, chatId);
  /* (writing in it: you have read it, your own line too) */
  sql.run('UPDATE fchat_members SET read_id = ? WHERE chat_id = ? AND user_id = ?', id, chatId, user.id);
  if (me.last_id > me.read_id) socialChanged(user.id);
  said.push({ text: text.toLowerCase(), at: now });
  mem.said.set(sk, said.slice(-20));
  if (mem.said.size > 10_000) for (const [k, l] of mem.said) if (!l.length || now - l[l.length - 1].at >= REPEAT_MS) mem.said.delete(k);
  const posts = mem.posts.get(chatId) ?? 0;
  mem.posts.set(chatId, posts + 1);
  if (posts % FCHAT_TRIM_EVERY === 0) trimFchat(sql, chatId);
  const rest = sql.all<{ user_id: number }>('SELECT user_id FROM fchat_members WHERE chat_id = ? AND user_id != ?', chatId, user.id).map((r) => r.user_id);
  socialChanged(...rest);
  const line: FChatLine = { id, from: user.name, name: user.display_name || user.name, text, at: now, mine: true, ...(key ? { key } : {}) };
  return json(200, { line });
}
