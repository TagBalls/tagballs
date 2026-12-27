import { limit } from './limits';
import { popularLine } from './sitestats';
import { FRIEND_CODE_MSG, isKid, needsFriendCode, userByFriendCode, visibleSql } from './privacy';
import { allows, areFriends, choice, staffViewNote } from './privacyChoices';
import { INVITE_SHUT, MSG_SHUT } from '../shared/privacyChoices';
import { avatarOfRow } from '../shared/avatars';
import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import { chunkedAll, IN_JSON, insertRows, jsonList } from './sqlChunks';
import { callMark, callsOff } from './calls';
import { limited } from './auth';
import { PER, pageOf, parsePage } from '../shared/paging';
import { isPlus } from './store';
import { levelForXp } from '../shared/protocol';
import { chatMark } from './communityChat';
import { kidMayRead } from './kidText';
import { KID_MSG } from '../shared/age';
import { deleteNotes, dropNotesFrom, notesRoute, notesSchema, notify, readNotesFrom, unreadNotes } from './notify';
import { can, logStaff } from './staff';
import { isMuted, MUTED_MSG } from './moderation';
import { noteBusy } from './busy';

import { featuredCourse } from './featuredCourse';
import { MAX_DM, OFFLINE_LIST, type LastGame, type OfflineFriend, type SeenData, type OnlineData, type OnlinePlayer, MAX_FRIENDS, type Conversation, type DmMessage, type Friend, type FriendGroup, type FriendsData, type Presence, type Relation, type SocialPoll, type SocialUser } from '../shared/social';
import { socialChanged } from './socialBump';

import { activeBrowse } from './activePlayers';
import { nameIndexed, sfxRange } from './nameSearch';
import { LINK_AGE_MS, WHISPER_AGE_MS, hasLink } from '../shared/chatRules';

import { networkOf } from '../shared/network';
import { deleteFchatsOf, fchatRoute, fchatSchema, fchatUnread } from './friendChats';
import { showsOver } from './seatKinds';
import { TWO_SEATS_LIVE } from '../shared/twoSeatsLive';
import { badParam, decodeParam } from './decodeParam';
/* messages and conversations a page (?page=) */
const DM_PER = PER.rows;

/* a room and the accounts in it, from the room reports */
export interface PresenceRoom {
  id: string;
  /* private games: the real join code (never sent to anyone unless the room is listed or they're invited) */
  code: string | null;
  custom: boolean;
  listed: boolean;
  map: string;
  users: number[];
  /* people in it without an account (players and spectators) */
  guests?: number;
  /* those guests' browser ids, so a guest in a game and on another page counts once */
  gids?: string[];
  name?: string;
  mode?: string;
  phase?: string;
  region?: string;
  people?: { u?: number; g?: string; spec?: boolean; auto?: boolean }[];
  full?: boolean;
  /* no more room to watch (room.ts spectatorsFull): friends get no Spectate */
  specFull?: boolean;
  place?: number;
  /* a Hangout room (its report's hang): with `place`, a place seat (seatKinds.ts), shown only when no game lists them */
  hang?: true;
  /* a ranked game under way (isRankedRoom): seats only from matchmaking, so friends get no Join */
  ranked?: boolean;
  /* a private hangout world's copy (hangPrivate.ts): never listed; Join and Spectate only for a viewer World lets in */
  priv?: boolean;
  /* the Games list shows it (shared/gamesShown.ts: listed, and someone in it); the top bar's games count these */
  shown?: boolean;
  /* each player with its name, as the room reported it (gamesWho.ts): the Games list's hover card */
  who?: import('./gamesWho').WhoIn[];
}

/* A ranked game under way, for presence (worker.ts seats): a public room's rated game (its rankedLock) or a ranked
   match's own room from the ranked line (a private room; rankedLine.ts holds its code). Presence then gives no Join and
   says ranked; Spectate only where the room's own watch path allows it (a line match's room has none: its code is
   never sent). */
export const isRankedRoom = (s: { rankedLock?: boolean; custom: boolean; code: string | null }, holds: (code: string) => boolean): boolean =>
  !!s.rankedLock || (s.custom && !!s.code && holds(s.code));

interface SocialCtx {
  db: Db;
  user: UserRow | null;
  isAdmin(u: UserRow): boolean;
  presence(): PresenceRoom[];
  /* which global chat lines are still up (chatCore.ts), for the reports list */
  chatLive?(ids: number[]): Promise<number[]>;
  /* may this account come into this private hangout copy (api.ts privMay): a friend's Join there, a game invite to it */
  privMay?(code: string, viewer: UserRow): boolean;
  /* a block (or an unfriending) between two accounts: World checks the private hangout copies they are in (api.ts) */
  privPeople?(by: UserRow, other: UserRow, block: boolean): void;
  /* a block made or lifted: the rooms the blocker is in hear of it at once, so voice links them neither way (api.ts voiceBlock) */
  voiceBlock?(by: UserRow, other: UserRow, on: boolean): void;
  /* the group an account is in (groups.ts groupOfUser), for the friends list */
  groupOf?(userId: number): FriendGroup | null;
}

const MAX_OUTGOING = 100;
/* seen on the site within this long counts as online */
const ONLINE_MS = 150_000;

export function socialSchema(sql: Sql) {
  /* the bell (notify.ts) */
  notesSchema(sql);
  /* one row each way, so "my friends" is a single index lookup */
  sql.exec('CREATE TABLE IF NOT EXISTS friends (user_id INTEGER NOT NULL, friend_id INTEGER NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (user_id, friend_id))');
  sql.exec('CREATE TABLE IF NOT EXISTS friend_requests (from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (from_id, to_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS friend_requests_to ON friend_requests(to_id, at)');
  sql.exec('CREATE TABLE IF NOT EXISTS blocks (user_id INTEGER NOT NULL, blocked_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, blocked_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS blocks_blocked ON blocks(blocked_id)');
  /* kind: 'text' or 'invite' (meta: { map, join }) */
  sql.exec("CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL, read_at INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'text', meta TEXT)");
  sql.exec('CREATE INDEX IF NOT EXISTS messages_pair ON messages(from_id, to_id, id)');
  sql.exec('CREATE INDEX IF NOT EXISTS messages_to ON messages(to_id, read_at)');
  /* messages and invites one account sent each UTC day (DM_DAY_MAX), kept two days */
  sql.exec('CREATE TABLE IF NOT EXISTS dm_day (user_id INTEGER NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (user_id, day))');
  /* a copy of the message and both names, so a report survives the message or an account being deleted */
  sql.exec(
    'CREATE TABLE IF NOT EXISTS message_reports (id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL, reporter_id INTEGER NOT NULL, reporter TEXT NOT NULL, sender_id INTEGER NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL, sent INTEGER NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0, UNIQUE (message_id, reporter_id))',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS message_reports_open ON message_reports(resolved, at)');
  /* added with global chat: 'dm' or 'chat' (chat reports store the chat message id negated, chat.ts) */
  try {
    sql.exec("ALTER TABLE message_reports ADD COLUMN source TEXT NOT NULL DEFAULT 'dm'");
  } catch {
    /* already there */
  }
  /* Ignore: one way and lighter than a block. You stop seeing their chat, emotes, horns, requests and messages;
     they're never told (their requests and messages are stored, marked hidden). */
  sql.exec('CREATE TABLE IF NOT EXISTS ignores (user_id INTEGER NOT NULL, ignored_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, ignored_id))');
  /* last on: when each account was last on the site or in a game (ms) */
  sql.exec('CREATE TABLE IF NOT EXISTS last_seen (user_id INTEGER PRIMARY KEY, at INTEGER NOT NULL)');
  /* who was on in a window, latest first (activePlayers.ts) */
  sql.exec('CREATE INDEX IF NOT EXISTS last_seen_at ON last_seen(at)');
  /* a message the recipient never sees: they ignored the sender when it was sent */
  try {
    sql.exec('ALTER TABLE messages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  try {
    sql.exec('ALTER TABLE messages ADD COLUMN deleted_at INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  /* Delete conversation: one side's thread gone for good, on every device: messages up to `before_id` in the pair no
     longer exist for user_id (the other side keeps theirs); anything newer starts a fresh thread */
  sql.exec('CREATE TABLE IF NOT EXISTS dm_cleared (user_id INTEGER NOT NULL, other_id INTEGER NOT NULL, before_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, other_id))');
  /* chats with a few friends (friendChats.ts) */
  fchatSchema(sql);
}

const memberIds = (members: readonly number[] | undefined, userId: number) =>
  JSON.stringify([...new Set(members ?? [])].filter((x) => Number.isInteger(x) && x > 0 && x !== userId));
export function ticketBlocks(sql: Sql, userId: number, max: number): number[] {
  return sql.all<{ b: number }>('SELECT blocked_id b FROM blocks WHERE user_id = ? ORDER BY at DESC, blocked_id DESC LIMIT ?', userId, max).map((r) => r.b);
}
/* The room's members who blocked the joiner: World tells the room itself (voice-block on the member's list, server to
   server) before it answers the ticket; never in the ticket or any answer the page sees */
export function blockedBy(sql: Sql, userId: number, members: readonly number[] | undefined): number[] {
  const m = memberIds(members, userId);
  return m === '[]' ? [] : sql.all<{ id: number }>('SELECT user_id id FROM blocks WHERE blocked_id = ? AND user_id IN (SELECT value FROM json_each(?))', userId, m).map((r) => r.id);
}

/* the newest message id a user deleted the conversation up to, with another (0: none) */
const clearedBefore = (sql: Sql, me: number, other: number) => sql.get<{ before_id: number }>('SELECT before_id FROM dm_cleared WHERE user_id = ? AND other_id = ?', me, other)?.before_id ?? 0;

/* Messages are kept (they are the players' own), so what one account adds is capped a day instead:
   DM_DAY_MAX, on top of the limits a minute and an hour, in the database so a restart does not reset it. MAX_DM is in
   UTF-16 units, stored as UTF-8: up to 3 bytes a unit (CJK text), so at most about 1.5 MB a day an account. */
const DM_DAY_MAX = 500; /* example value */
const DM_DAY_MSG = 'You sent a lot of messages today. Try again tomorrow.';
const dayOf = (now: number) => Math.floor(now / 86_400_000);
const dmDayFull = (sql: Sql, userId: number, now: number) => (sql.get<{ n: number }>('SELECT n FROM dm_day WHERE user_id = ? AND day = ?', userId, dayOf(now))?.n ?? 0) >= DM_DAY_MAX;
function dmSent(sql: Sql, userId: number, now: number) {
  sql.run('INSERT INTO dm_day (user_id, day, n) VALUES (?, ?, 1) ON CONFLICT(user_id, day) DO UPDATE SET n = n + 1', userId, dayOf(now));
  sql.run('DELETE FROM dm_day WHERE user_id = ? AND day < ?', userId, dayOf(now) - 1);
}

export function deleteSocial(sql: Sql, id: number) {
  sql.run('DELETE FROM friends WHERE user_id = ? OR friend_id = ?', id, id);
  sql.run('DELETE FROM friend_requests WHERE from_id = ? OR to_id = ?', id, id);
  sql.run('DELETE FROM blocks WHERE user_id = ? OR blocked_id = ?', id, id);
  sql.run('DELETE FROM ignores WHERE user_id = ? OR ignored_id = ?', id, id);
  sql.run('DELETE FROM messages WHERE from_id = ? OR to_id = ?', id, id);
  sql.run('DELETE FROM dm_cleared WHERE user_id = ? OR other_id = ?', id, id);
  sql.run('DELETE FROM dm_day WHERE user_id = ?', id);
  sql.run('DELETE FROM last_seen WHERE user_id = ?', id);
  deleteFchatsOf(sql, id);
  deleteNotes(sql, id);
}

/* ---------- presence ---------- */

const seen = new Map<number, number>();
export const seenRecently = (id: number) => Date.now() - (seen.get(id) ?? 0) < ONLINE_MS;
function touch(sql: Sql, id: number, extra?: PollExtra) {
  const now = Date.now();
  seen.set(id, now);
  prunePresence(now);
  noteSeen(sql, id, now);
  noteOn(`u:${id}`, now, extra);
}

/* drops who's been gone past ONLINE_MS, at most every 10 s (it walks every map; with thousands online, walking on each
   touch was the cost) */
let prunedAt = 0;
function prunePresence(now: number) {
  if (now - prunedAt < 10_000) return;
  prunedAt = now;
  for (const [k, t] of seen) if (now - t > ONLINE_MS) seen.delete(k);
  for (const [k, g] of guestSeen) if (now - g.at > ONLINE_MS) guestSeen.delete(k);
  for (const [k, v] of stretch) if (now - v.last > ONLINE_MS) stretch.delete(k);
  for (const [k, t] of seenWritten) if (now - t >= SEEN_WRITE_MS) seenWritten.delete(k);
}

/* The presence objects' syncs (presence.ts, every few seconds each): who was on the site since their last one, as
   [account, at, page key, auto] and [guest id, at, network, on a game page, page key, auto]. Merged as if each had
   polled here. */
export type SyncAccount = [number, number, string | null, number];
export type SyncGuest = [string, number, string, number, string | null, number];
export function mergePresence(sql: Sql, accounts: SyncAccount[], guests: SyncGuest[]) {
  const now = Date.now();
  const lastOn: [number, number][] = [];
  for (const a of accounts.slice(0, 50_000)) {
    if (!Array.isArray(a)) continue;
    const [id, at, page, auto] = a;
    if (!Number.isInteger(id) || id <= 0) continue;
    const t = Math.min(now, Number(at) || now);
    if ((seen.get(id) ?? 0) >= t) continue;
    seen.set(id, t);
    lastOn.push([id, t]);
    noteOn(`u:${id}`, t, { page: undefined, auto: auto === 1 });
  }
  noteSeenMany(sql, lastOn);
  for (const g of guests.slice(0, 50_000)) {
    if (!Array.isArray(g)) continue;
    const [id, at, ip, game, page, auto] = g;
    if (typeof id !== 'string' || !GUEST_ID.test(id)) continue;
    const t = Math.min(now, Number(at) || now);
    if ((guestSeen.get(id)?.at ?? 0) >= t) continue;
    guestSeen.set(id, { at: t, ip: String(ip ?? '').slice(0, 64), game: game === 1 });
    noteOn(`g:${id}`, t, { page: undefined, auto: auto === 1 });
  }
  prunePresence(now);
}

/* the online numbers alone (no list), for the presence objects and the Worker's cache */
export function onlineCounts(ctx: SocialCtx): OnlineData {
  const n = onlineNow(ctx);
  return { online: n.accounts.length + n.roomGuests + n.siteGuests, inGames: n.inRoom + n.roomGuests, games: n.games, guests: n.roomGuests + n.siteGuests, registered: n.accounts.length, popular: popularLine(ctx.db), course: featuredCourse(ctx.db) };
}

interface PollExtra { page?: string | null; auto?: boolean }
const stretch = new Map<string, { since: number; last: number; page: string | null; auto: boolean }>();
function noteOn(key: string, now = Date.now(), extra?: PollExtra) {
  const s = stretch.get(key);
  if (!s || now - s.last > ONLINE_MS) stretch.set(key, { since: now, last: now, page: extra?.page ?? null, auto: !!extra?.auto });
  else {
    s.last = Math.max(s.last, now);
    if (extra) {
      if (extra.page !== undefined) s.page = extra.page;
      if (extra.auto) s.auto = true;
    }
  }
  prunePresence(now);
}
/* the page key and test flag a presence poll carries (?p=<page key>&auto=1) */
function pollExtra(url: URL): PollExtra {
  const p = url.searchParams.get('p');
  return { page: undefined, auto: url.searchParams.get('auto') === '1' };
}

/* Last on, stored: at most one write a minute per account however often they're marked online. */
const SEEN_WRITE_MS = 60_000;
const seenWritten = new Map<number, number>();
function noteSeen(sql: Sql, id: number, now = Date.now()) {
  if (now - (seenWritten.get(id) ?? -Infinity) < SEEN_WRITE_MS) return false;
  seenWritten.set(id, now);
  try {
    sql.run('INSERT INTO last_seen (user_id, at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET at = excluded.at WHERE excluded.at > last_seen.at', id, now);
  } catch {
    /* best effort */
  }
  return true;
}

/* noteSeen for many accounts at once (a presence sync, the rooms' players): the same throttle per account, the rows in
   as few statements as fit (sqlChunks.ts insertRows) instead of one each */
function noteSeenMany(sql: Sql, list: readonly (readonly [number, number])[]) {
  const rows: [number, number][] = [];
  for (const [id, now] of list) {
    if (now - (seenWritten.get(id) ?? -Infinity) < SEEN_WRITE_MS) continue;
    seenWritten.set(id, now);
    rows.push([id, now]);
  }
  try {
    insertRows(sql, 'INSERT INTO last_seen', ['user_id', 'at'], rows, 'ON CONFLICT(user_id) DO UPDATE SET at = excluded.at WHERE excluded.at > last_seen.at');
  } catch {
    /* best effort */
  }
}

/* when they were last on: the stored time, a newer one from memory, or the end of their last game */
function lastOnOf(sql: Sql, id: number, game?: LastGame | null) {
  const stored = sql.get<{ at: number }>('SELECT at FROM last_seen WHERE user_id = ?', id)?.at ?? 0;
  const t = Math.max(stored, seen.get(id) ?? 0, game?.at ?? 0);
  return t || null;
}

/* their most recent saved game */
function lastGameOf(sql: Sql, id: number): LastGame | null {
  const r = sql.get<{ ended: number; map_name: string; mode: string; result: number }>(
    'SELECT g.ended, g.map_name, g.mode, gp.result FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ? ORDER BY gp.ended DESC LIMIT 1',
    id,
  );
  return r ? { map: r.map_name, mode: r.mode, at: r.ended, result: r.result } : null;
}

/* lastGameOf and the stored last-on time for many players in one statement (friends lists: two statements a friend
   before). The same rows: each player's newest game by the same index (gp_user), their last_seen row. */
function lastSeenOf(sql: Sql, ids: readonly number[]): Map<number, { game: LastGame | null; stored: number }> {
  const out = new Map<number, { game: LastGame | null; stored: number }>();
  if (!ids.length) return out;
  for (const r of sql.all<{ uid: number; stored: number | null; ended: number | null; map_name: string | null; mode: string | null; result: number | null }>(
    `SELECT j.value uid, s.at stored, g.ended, g.map_name, g.mode, gp.result FROM json_each(?) j
     LEFT JOIN last_seen s ON s.user_id = j.value
     LEFT JOIN game_players gp ON gp.rowid = (SELECT rowid FROM game_players WHERE user_id = j.value ORDER BY ended DESC LIMIT 1)
     LEFT JOIN games g ON g.id = gp.game_id`,
    JSON.stringify([...new Set(ids)]),
  )) out.set(r.uid, { stored: r.stored ?? 0, game: r.ended !== null ? { map: r.map_name!, mode: r.mode!, at: r.ended, result: r.result! } : null });
  return out;
}
/* lastOnOf from what lastSeenOf read */
const lastOnFrom = (id: number, stored: number, game: LastGame | null) => Math.max(stored, seen.get(id) ?? 0, game?.at ?? 0) || null;

/* guests: a random id per browser, its network, and whether it's on a game page (then the room counts it) */
const guestSeen = new Map<string, { at: number; ip: string; game: boolean }>();
/* one network can't count as a crowd of guests */
const GUESTS_PER_IP = limit('social.GUESTS_PER_IP');
const GUEST_ID = /^[A-Za-z0-9_-]{8,40}$/;
function touchGuest(id: string, ip: string, game: boolean, extra?: PollExtra) {
  const now = Date.now();
  guestSeen.set(id, { at: now, ip, game });
  noteOn(`g:${id}`, now, extra);
}

/* Counts for "who's online": each account once (on the site or in a room), guests in rooms by connection and guests
   on the site by browser. Nothing is padded. */
function onlineNow(ctx: SocialCtx) {
  const now = Date.now();
  let rooms: PresenceRoom[] = [];
  try {
    rooms = ctx.presence();
  } catch {
    /* no presence: rooms count nobody */
  }
  const inRoom = new Set<number>();
  /* guests counted once each: by browser id where the room knows it, else by connection */
  const guestIds = new Set<string>();
  let roomGuests = 0;
  const lastOn: [number, number][] = [];
  for (const r of rooms) {
    for (const id of r.users) {
      inRoom.add(id);
      lastOn.push([id, now]);
      noteOn(`u:${id}`, now);
    }
    const ids = (r.gids ?? []).filter((g) => GUEST_ID.test(g));
    for (const g of ids) {
      guestIds.add(g);
      noteOn(`g:${g}`, now);
    }
    roomGuests += Math.max(0, Math.floor(r.guests ?? 0) - ids.length);
  }
  roomGuests += guestIds.size;
  noteSeenMany(ctx.db.sql, lastOn);
  const site = new Set<number>();
  for (const [id, t] of seen) {
    if (now - t > ONLINE_MS) seen.delete(id);
    else if (!inRoom.has(id)) site.add(id);
  }
  const perIp = new Map<string, number>();
  let siteGuests = 0;
  for (const [id, g] of guestSeen) {
    if (now - g.at > ONLINE_MS) {
      guestSeen.delete(id);
      continue;
    }
    /* in a game: the room counts them */
    if (g.game || guestIds.has(id)) continue;
    const n = perIp.get(g.ip) ?? 0;
    if (n >= GUESTS_PER_IP) continue;
    perIp.set(g.ip, n + 1);
    siteGuests++;
  }
  /* the games the Games list shows (shared/gamesShown.ts; rooms report it as shown), so the top bar and the list
     agree; an older room without it: anyone in it */
  const games = rooms.filter((r) => r.shown ?? r.users.length + Math.max(0, Math.floor(r.guests ?? 0)) > 0).length;
  const out = { accounts: [...inRoom, ...site], inRoom: inRoom.size, roomGuests, siteGuests, games };
  notePeak(ctx, out.accounts.length + roomGuests + siteGuests, now);
  return out;
}

/* today's most people online at once (UTC day), kept in site settings so a restart doesn't lose it */
let peak = { day: -1, n: 0 };
function notePeak(ctx: SocialCtx, total: number, now: number) {
  noteBusy(total, now);
  const day = Math.floor(now / 86_400_000);
  if (peak.day !== day) peak = { day, n: Number(ctx.db.setting(`peak:${day}`) ?? 0) || 0 };
  if (total > peak.n) {
    peak.n = total;
    try {
      ctx.db.setSetting(`peak:${day}`, String(total));
    } catch {
      /* best effort */
    }
  }
}

export function liveCounts(ctx: SocialCtx) {
  const o = onlineNow(ctx);
  return { online: o.accounts.length + o.roomGuests + o.siteGuests, inGames: o.inRoom + o.roomGuests, peakToday: peak.n };
}

/* Unavailable (the chat's own status, settings.chatBusy): seen as Unavailable, never joinable from chat, no invites */
const isBusy = (u: UserRow) => {
  try {
    return JSON.parse(u.settings || '{}').chatBusy === true;
  } catch {
    return false;
  }
};
const BUSY_MSG = 'They’re unavailable right now.';
const INVITES_OFF = 'They’ve turned invites off.';
/* shows online to friends at least (Who can see when I'm online: not Nobody; never under 13, privacyChoices.ts) */
const showsOnline = (u: UserRow) => choice(u, 'onlineWho') !== 'nobody';
/* hidden from this viewer by Who can see when I'm online: Friends (one friends read, only for that choice) */
const friendsOnlyFrom = (sql: Sql, u: UserRow, viewerId: number | null | undefined) =>
  choice(u, 'onlineWho') === 'friends' && viewerId !== u.id && !(viewerId && areFriends(sql, u.id, viewerId));
/* a list shared between viewers (communities.ts "on now", cached per community) keeps presence as a friend sees it and
   drops, per viewer, who this viewer may not see on */
export const hiddenOnlineFrom = (sql: Sql, u: UserRow, viewerId: number | null | undefined) => friendsOnlyFrom(sql, u, viewerId);

/* where each account is playing, from the room reports: one listed in a place and a game (two seats, seatKinds.ts)
   shows the game (TWO_SEATS_LIVE off: the last listed, as before) */
function roomsByUser(ctx: SocialCtx) {
  const out = new Map<number, PresenceRoom>();
  let list: PresenceRoom[] = [];
  try {
    list = ctx.presence();
  } catch {
    /* no presence: everyone shows as on the site or offline */
  }
  const now = Date.now();
  const lastOn: [number, number][] = [];
  for (const r of list)
    for (const id of r.users) {
      if (!TWO_SEATS_LIVE || showsOver(out.get(id), r)) out.set(id, r);
      lastOn.push([id, now]);
    }
  noteSeenMany(ctx.db.sql, lastOn);
  return out;
}

const joinPath = (r: PresenceRoom, invited = false) =>
  r.custom ? (r.code && (r.listed || invited) ? `/g/${r.code}` : null) : `/play?room=${encodeURIComponent(r.id)}`;
const watchPath = (r: PresenceRoom) => (r.custom ? (r.code && r.listed ? `/g/${r.code}?watch=1` : null) : `/watch?room=${encodeURIComponent(r.id)}`);

/* `stranger`: the viewer isn't their friend, so Who can see when I'm online: Friends hides them too */
function presenceOf(u: UserRow, rooms: Map<number, PresenceRoom>, stranger = false): Presence {
  if (!showsOnline(u) || (stranger && choice(u, 'onlineWho') !== 'everyone')) return { state: 'offline' };
  const r = rooms.get(u.id);
  /* (Unavailable: no way in from chat, the server's word, not the page's) */
  const busy = isBusy(u);
  if (r && busy) return { state: 'game', map: r.map, custom: r.custom, join: null, watch: null, ...(r.mode ? { mode: r.mode } : {}), busy: true };
  if (r) return { state: 'game', map: r.map, custom: r.custom, join: r.full || r.ranked ? null : joinPath(r), watch: r.specFull ? null : watchPath(r), ...(r.mode ? { mode: r.mode } : {}), ...(r.full ? { full: true } : {}), ...(r.ranked ? { ranked: true as const } : {}) };
  return Date.now() - (seen.get(u.id) ?? 0) < ONLINE_MS ? (busy ? { state: 'site', busy: true } : { state: 'site' }) : { state: 'offline' };
}

/* every account on now (the site within ONLINE_MS, or in a game), from memory: ids only, no SQL (communities.ts: who in
   a community is on, without a read per member) */
export function onlineIds(presence: () => PresenceRoom[]): number[] {
  const now = Date.now();
  const out = new Set<number>();
  for (const [id, t] of seen) if (now - t < ONLINE_MS) out.add(id);
  try {
    for (const r of presence()) for (const id of r.users) out.add(id);
  } catch {
    /* no presence: the site's own list */
  }
  return [...out];
}

/* teams (teams.ts) and communities: presence for a list of accounts, in order (respects Who can see when I'm online:
   Friends shows only to the viewer's friends, a friends read for each member with that choice; asFriend: as a friend
   sees it, for a list shared between viewers, which then drops hiddenOnlineFrom per viewer) */
export function presenceOfUsers(ctx: SocialCtx, users: UserRow[], asFriend = false): Presence[] {
  const rooms = roomsByUser(ctx);
  return users.map((u) => presenceOf(u, rooms, !asFriend && friendsOnlyFrom(ctx.db.sql, u, ctx.user?.id)));
}

/* ---------- helpers ---------- */

const json = (status: number, body: unknown, extra?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > 8000) return {};
  try {
    const b = JSON.parse(text || '{}');
    return b && typeof b === 'object' ? b : {};
  } catch {
    return {};
  }
}

export const lite = (u: UserRow): SocialUser => ({
  name: u.name,
  displayName: u.display_name || null,
  flair: u.flair === 'plus' && !isPlus(u) ? null : u.flair,
  level: levelForXp(u.xp),
  plus: isPlus(u) || undefined,
  av: avatarOfRow(u),
});

/* Message text: no control or direction-override characters, at most two blank lines in a row. */
export function cleanText(v: unknown) {
  return String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function social(sql: Sql) {
  return {
    isFriend: (a: number, b: number) => !!sql.get('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?', a, b),
    friendCount: (a: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM friends WHERE user_id = ?', a)?.n ?? 0,
    hasRequest: (from: number, to: number) => !!sql.get('SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ?', from, to),
    blocked: (by: number, who: number) => !!sql.get('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?', by, who),
    befriend: (a: number, b: number, now: number) => {
      sql.run('INSERT OR IGNORE INTO friends (user_id, friend_id, since) VALUES (?, ?, ?)', a, b, now);
      sql.run('INSERT OR IGNORE INTO friends (user_id, friend_id, since) VALUES (?, ?, ?)', b, a, now);
      sql.run('DELETE FROM friend_requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', a, b, b, a);
    },
    unfriend: (a: number, b: number) => sql.run('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)', a, b, b, a),
  };
}

const ignoring = (sql: Sql, me: number, other: number) => !!sql.get('SELECT 1 FROM ignores WHERE user_id = ? AND ignored_id = ?', me, other);
/* people whose requests and messages you don't see: blocked or ignored */
const HIDDEN = (col: string) => `${col} NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?) AND ${col} NOT IN (SELECT ignored_id FROM ignores WHERE user_id = ?)`;
/* an under-13 account reads no message another account typed (kidText.ts), whenever it was written (before they said
   their age too): only invites (the site's words) from others, and their own lines. SQL for messages to them, prefixed
   ` AND`, or '' (the other side still sees the whole thread; nothing is deleted) */
const kidDm = (user: UserRow, col = 'kind') => (isKid(user) ? ` AND ${col} != 'text'` : '');

/* relationOf for a page of people (player search) in five statements over one JSON list, not four or five a person */
function relationsOf(sql: Sql, me: number, others: readonly number[]): Map<number, Relation> {
  const list = jsonList(others);
  const ids = (q: string) => new Set(sql.all<{ id: number }>(q, me, list).map((r) => r.id));
  const blocked = ids(`SELECT blocked_id id FROM blocks WHERE user_id = ? AND blocked_id IN ${IN_JSON}`);
  const friends = ids(`SELECT friend_id id FROM friends WHERE user_id = ? AND friend_id IN ${IN_JSON}`);
  const outgoing = ids(`SELECT to_id id FROM friend_requests WHERE from_id = ? AND to_id IN ${IN_JSON}`);
  const incoming = ids(`SELECT from_id id FROM friend_requests WHERE to_id = ? AND from_id IN ${IN_JSON}`);
  const ignored = ids(`SELECT ignored_id id FROM ignores WHERE user_id = ? AND ignored_id IN ${IN_JSON}`);
  return new Map(others.map((o): [number, Relation] => [o, o === me ? 'self' : blocked.has(o) ? 'blocked' : friends.has(o) ? 'friend' : outgoing.has(o) ? 'outgoing' : incoming.has(o) && !ignored.has(o) ? 'incoming' : 'none']));
}

function relationOf(sql: Sql, me: number, other: number): Relation {
  if (me === other) return 'self';
  const s = social(sql);
  if (s.blocked(me, other)) return 'blocked';
  if (s.isFriend(me, other)) return 'friend';
  if (s.hasRequest(me, other)) return 'outgoing';
  /* requests from someone you blocked never show; blocks are checked above */
  if (s.hasRequest(other, me) && !ignoring(sql, me, other)) return 'incoming';
  return 'none';
}

function withWays(ctx: SocialCtx, me: UserRow | null, u: UserRow, presence: Presence, rooms: Map<number, PresenceRoom>): Presence {
  if (presence.state !== 'game' || presence.busy) return presence;
  const r = rooms.get(u.id);
  if (r?.priv && r.code && me && ctx.privMay?.(r.code, me)) Object.assign(presence, { join: `/g/${r.code}`, watch: r.specFull ? null : `/g/${r.code}?watch=1` });
  if (r?.place) {
    const owner = r.place === u.id ? u.name : ctx.db.sql.get<{ name: string }>('SELECT name FROM users WHERE id = ?', r.place)?.name;
    if (owner) presence.place = { owner };
  }
  return presence;
}

/* Where each of a group's members is, for another member's People sheet (groups.ts membersAt, only while it is open):
   as a stranger sees them (Who can see when I'm online: Everyone shows, Friends only to friends, Nobody never), with
   the same ways in as a friend's row (withWays). A block either way between the viewer and a member, or a member
   showing offline: left out, so the sheet shows only the coarse where the group page always had and a hidden,
   blocking or blocked member reads like any quiet one. Guests (no account) are never asked. One pass over the room
   reports, one indexed block read, one friends read per member whose choice is Friends. */
export function presenceInGroup(ctx: SocialCtx, viewer: UserRow | null, users: UserRow[]): Map<number, Presence> {
  const out = new Map<number, Presence>();
  if (!users.length) return out;
  const rooms = roomsByUser(ctx);
  const ids = jsonList(users.map((u) => u.id));
  const parted = viewer
    ? new Set(ctx.db.sql.all<{ id: number }>(`SELECT blocked_id id FROM blocks WHERE user_id = ? AND blocked_id IN ${IN_JSON} UNION SELECT user_id id FROM blocks WHERE blocked_id = ? AND user_id IN ${IN_JSON}`, viewer.id, ids, viewer.id, ids).map((r) => r.id))
    : new Set<number>();
  for (const u of users) {
    if (u.id === viewer?.id || parted.has(u.id)) continue;
    const p = presenceOf(u, rooms, friendsOnlyFrom(ctx.db.sql, u, viewer?.id));
    if (p.state === 'offline') continue;
    out.set(u.id, withWays(ctx, viewer, u, p, rooms));
  }
  return out;
}

function friendsData(ctx: SocialCtx, me: UserRow): FriendsData {
  const sql = ctx.db.sql;
  const rooms = roomsByUser(ctx);
  const unread = new Map(
    sql.all<{ from_id: number; n: number }>('SELECT from_id, COUNT(*) n FROM messages WHERE to_id = ? AND read_at = 0 AND hidden = 0 GROUP BY from_id', me.id).map((r) => [r.from_id, r.n]),
  );
  const rows = sql.all<UserRow & { since: number }>('SELECT u.*, f.since FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ?', me.id);
  const seenBy = lastSeenOf(sql, rows.filter((u) => showsOnline(u)).map((u) => u.id));
  const friends: Friend[] = rows.map((u) => {
    const s = showsOnline(u) ? seenBy.get(u.id) : undefined;
    const lastGame = s ? s.game : null;
    const presence = withWays(ctx, me, u, presenceOf(u, rooms), rooms);
    const g0 = presence.state !== 'offline' ? ctx.groupOf?.(u.id) ?? null : null;
    /* (Unavailable: the group's name, never its code to join by) */
    const group = g0 && presence.state !== 'offline' && presence.busy ? { name: g0.name, open: false } : g0;
    return { ...lite(u), since: u.since, presence, unread: unread.get(u.id) ?? 0, lastOn: s ? lastOnFrom(u.id, s.stored, lastGame) : null, lastGame, ...(group ? { group } : {}) };
  });
  /* in a game first, then on the site, then offline (most recently on first); by name within each */
  const order = (f: Friend) => (f.presence.state === 'game' ? 0 : f.presence.state === 'site' ? 1 : 2);
  const recent = (f: Friend) => (f.presence.state === 'offline' ? (f.lastOn ?? 0) : 0);
  friends.sort((a, b) => order(a) - order(b) || recent(b) - recent(a) || (a.displayName || a.name).localeCompare(b.displayName || b.name, undefined, { sensitivity: 'base' }));
  const incoming = sql
    .all<UserRow & { at: number }>(
      `SELECT u.*, r.at FROM friend_requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? AND ${HIDDEN('r.from_id')} ORDER BY r.at DESC LIMIT 200`,
      me.id, me.id, me.id,
    )
    .map((u) => ({ ...lite(u), at: u.at }));
  const outgoing = sql
    .all<UserRow & { at: number }>('SELECT u.*, r.at FROM friend_requests r JOIN users u ON u.id = r.to_id WHERE r.from_id = ? ORDER BY r.at DESC LIMIT 200', me.id)
    .map((u) => ({ ...lite(u), at: u.at }));
  const blocked = sql
    .all<UserRow & { at: number }>('SELECT u.*, b.at FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.user_id = ? ORDER BY b.at DESC LIMIT 500', me.id)
    .map((u) => ({ ...lite(u), at: u.at }));
  const ignored = sql
    .all<UserRow & { at: number }>('SELECT u.*, i.at FROM ignores i JOIN users u ON u.id = i.ignored_id WHERE i.user_id = ? ORDER BY i.at DESC LIMIT 1000', me.id)
    .map((u) => ({ ...lite(u), at: u.at }));
  const mine = rooms.get(me.id);
  return { friends, incoming, outgoing, blocked, ignored, inGame: mine ? { map: mine.map, custom: mine.custom } : null, showOnline: showsOnline(me) };
}

function toMessage(r: { id: number; from_id: number; body: string; at: number; read_at: number; kind: string; meta: string | null; deleted_at?: number }, me: number, sql?: Sql): DmMessage {
  const m: DmMessage = { id: r.id, mine: r.from_id === me, text: r.body, at: r.at };
  /* deleted by its sender: a quiet "Message deleted" in its place on both sides, nothing of it */
  if (r.deleted_at) return { ...m, text: '', deleted: true };
  if (m.mine) m.read = r.read_at > 0;
  
  if (r.kind === 'invite' && r.meta) {
    try {
      const meta = JSON.parse(r.meta) as { map?: string; join?: string };
      if (typeof meta.join === 'string' && /^\/(?!\/)/.test(meta.join)) m.invite = { map: String(meta.map ?? ''), join: meta.join };
    } catch {
      /* a broken invite shows as its text */
    }
  }
  return m;
}

function socialPoll(sql: Sql, user: UserRow, extra?: PollExtra): SocialPoll {
  touch(sql, user.id, extra);
  const unread = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM messages WHERE to_id = ? AND read_at = 0 AND hidden = 0 AND ${HIDDEN('from_id')}${kidDm(user)}`, user.id, user.id, user.id)?.n ?? 0;
  const requests = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM friend_requests WHERE to_id = ? AND ${HIDDEN('from_id')}`, user.id, user.id, user.id)?.n ?? 0;
  const messages = unread
    ? sql
      .all<UserRow & { mid: number; body: string; mat: number; kind: string }>(
        `SELECT u.*, m.id mid, m.body, m.at mat, m.kind FROM messages m JOIN users u ON u.id = m.from_id
         WHERE m.to_id = ? AND m.read_at = 0 AND m.hidden = 0 AND ${HIDDEN('m.from_id')}${kidDm(user, 'm.kind')} ORDER BY m.id DESC LIMIT 5`,
        user.id, user.id, user.id,
      )
      .map((r) => ({ id: r.mid, from: lite(r), text: r.body.slice(0, 140), at: r.mat, invite: r.kind === 'invite' || undefined }))
    : [];
  const newRequests = requests
    ? sql
      .all<UserRow & { rat: number }>(
        `SELECT u.*, r.at rat FROM friend_requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = ? AND ${HIDDEN('r.from_id')} ORDER BY r.at DESC LIMIT 5`,
        user.id, user.id, user.id,
      )
      .map((r) => ({ ...lite(r), at: r.rat }))
    : [];
  const noteCount = unreadNotes(sql, user.id, can(sql, user, 'moderate'));
  const gifts = noteCount
    ? sql
      .all<UserRow & { nid: number; ndata: string; ncreated: number }>(
        `SELECT u.*, n.id nid, n.data ndata, n.created ncreated FROM notifications n JOIN users u ON u.id = n.actor_id
         WHERE n.user_id = ? AND n.kind = 'gift' AND n.read = 0 AND ${HIDDEN('n.actor_id')} ORDER BY n.id DESC LIMIT 5`,
        user.id, user.id, user.id,
      )
      .map((r) => {
        let d: Record<string, unknown> = {};
        try {
          d = JSON.parse(r.ndata);
        } catch {
          /* empty */
        }
        /* (a giver's note never to an under-13 account, one stored before they said their age included: kidText.ts) */
        return { id: r.nid, from: lite(r), item: String(d.item ?? '').slice(0, 80), text: kidMayRead(sql, user, r.id, 'text') ? String(d.note ?? '').slice(0, 80) : '', at: r.ncreated };
      })
    : [];
  const b = sql.get<{ n: number; m: number }>('SELECT COUNT(*) n, COALESCE(MAX(at), 0) m FROM blocks WHERE user_id = ?', user.id);
  /* your community chat's newest line (communityChat.ts): from World's memory, no SQL once known */
  const cm = chatMark(sql, user.id);
  /* chats with a few friends with unread lines (friendChats.ts): one statement over at most 20 member rows; none under 13 */
  const fc = isKid(user) ? [] : fchatUnread(sql, user.id);
  /* your call and the calls ringing you (calls.ts): from World's memory, no SQL */
  const vc = callMark(sql, user.id);
  return { unread, requests, messages, newRequests, notes: noteCount, gifts, blocks: `${b?.n ?? 0}.${b?.m ?? 0}`, ...(cm !== undefined ? { cm } : {}), ...(fc.length ? { fc } : {}), ...(vc ? { vc } : {}), ...(callsOff(sql) ? { co: 1 as const } : {}) };
}

/* Node's combined poll (api.ts; on Cloudflare the presence objects do this): marks the tab online, the social poll
   when signed in, and the online numbers. */
export function pulsePresence(ctx: SocialCtx, req: Request, url: URL): { online: OnlineData; social?: SocialPoll } {
  const extra = pollExtra(url);
  let social: SocialPoll | undefined;
  if (ctx.user) social = socialPoll(ctx.db.sql, ctx.user, extra);
  else {
    const g = url.searchParams.get('g') ?? '';
    if (GUEST_ID.test(g)) touchGuest(g, req.headers.get('cf-connecting-ip') ?? '', url.searchParams.get('game') === '1', extra);
  }
  return { online: onlineCounts(ctx), ...(social ? { social } : {}) };
}

/* ---------- routes ---------- */

/* the Players page: people a page (browse lists and search) */
const BROWSE_PER = 40;
const SEARCH_PER = 20;

const ACTIONS = new Set(['request', 'accept', 'decline', 'cancel', 'remove', 'block', 'unblock', 'ignore', 'unignore']);

export async function socialRoute(ctx: SocialCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  const { db, user } = ctx;
  const sql = db.sql;
  const method = req.method;

  if (path === '/api/users/search' && method === 'GET') {
    const q = String(url.searchParams.get('q') ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
    if (q.length < 2) return json(200, { users: [] });
    if (limited(`search:${user?.id ?? networkOf(req.headers.get('cf-connecting-ip'))}`, limit('social.search.count'), limit('social.search.ms'))) return json(429, { error: 'Too many searches. Wait a minute.' });
    const esc = q.replace(/[\\%_]/g, (c) => `\\${c}`);
    /* numbered pages (?page=, shared/paging.ts): 20 a page, a page past the end answers the last */
    /* (switch on, nameSearch.ts: the same accounts from the suffix index instead of scanning every account twice) */
    const [lo, hi] = sfxRange(q);
    const indexed = nameIndexed(sql);
    /* (privacy.ts: accounts under 13 and ones waiting to be deleted don't show) */
    const vis = visibleSql();
    const where = `${indexed ? 'id IN (SELECT user_id FROM name_sfx WHERE sfx >= ? AND sfx < ?) AND id != ?' : `(name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\') AND id != ?`} AND ${vis.where}`;
    const wargs = [...(indexed ? [lo, hi, user?.id ?? 0] : [`%${esc}%`, `%${esc}%`, user?.id ?? 0]), ...vis.args];
    const total = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM users WHERE ${where}`, ...wargs)?.n ?? 0;
    const pg = pageOf(total, parsePage(url.searchParams.get('page')), SEARCH_PER);
    const rows = sql.all<UserRow>(
      `SELECT * FROM users WHERE ${where}
       ORDER BY (name = ? OR display_name = ?) DESC, (name LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\') DESC, xp DESC, id ASC LIMIT ? OFFSET ?`,
      ...wargs, q, q, `${esc}%`, `${esc}%`, pg.per, pg.from,
    );
    const rel = user && rows.length ? relationsOf(sql, user.id, rows.map((u) => u.id)) : null;
    return json(200, { users: rows.map((u) => ({ ...lite(u), relation: rel?.get(u.id) ?? 'none' })), total, page: pg.page, pages: pg.pages, per: pg.per });
  }

  /* the Players page's lists: newest accounts, the highest levels, or active today (banned players left out) */
  if (path === '/api/users/browse' && method === 'GET') {
    const sort = url.searchParams.get('sort') === 'top' ? 'top' : 'new';
    if (limited(`browse:${user?.id ?? networkOf(req.headers.get('cf-connecting-ip'))}`, limit('social.browse.count'), limit('social.browse.ms'))) return json(429, { error: 'Too many requests. Wait a minute.' });
    /* "Active today": signed-in players on in the last 24 h who show when they're online (activePlayers.ts) */
    if (url.searchParams.get('sort') === 'active') return json(200, activeBrowse(sql, parsePage(url.searchParams.get('page')), BROWSE_PER));
    /* numbered pages (?page=, shared/paging.ts): 40 a page, a page past the end answers the last */
    const at = Date.now();
    const vis = visibleSql(at);
    /* (the count reads every account: 62 ms at 500,000, scripts/world-load.ts on db-bench's SCALE=10 seed; World keeps it
       a minute, as it only numbers the pages: hotCache.ts, off in tests) */
    const count = () => sql.get<{ n: number }>(`SELECT COUNT(*) n FROM users WHERE banned_until <= ? AND ${vis.where}`, at, ...vis.args)?.n ?? 0;
    const total = db.hot ? db.hot.get('players-browse-total', 60_000, count) : count();
    const pg = pageOf(total, parsePage(url.searchParams.get('page')), BROWSE_PER);
    const rows = sql.all<UserRow>(`SELECT * FROM users WHERE banned_until <= ? AND ${vis.where} ORDER BY ${sort === 'top' ? 'xp DESC, created ASC' : 'created DESC'}, id ASC LIMIT ? OFFSET ?`, at, ...vis.args, pg.per, pg.from);
    return json(200, { users: rows.map((u) => ({ ...lite(u), joined: u.created })), total, page: pg.page, pages: pg.pages, per: pg.per });
  }

  const seenPath = /^\/api\/users\/([^/]{1,40})\/seen$/.exec(path);
  if (seenPath && method === 'GET') {
    const none: SeenData = { state: null, lastOn: null, lastGame: null };
    const name = decodeParam(seenPath[1]);
    if (name === null) return json(404, { error: 'No player by that name.' });
    const u = db.userByName(name);
    if (!u) return json(404, { error: 'No player by that name.' });
    /* hidden from you (Who can see when I'm online; staff still see), or they blocked you: nothing, the same answer
       either way, so it never says which */
    /* (staff asked only when the choice hides, so Everyone costs no staff read; a staff view of a hidden account is in
       the staff log, once an hour per account) */
    let staffView = false;
    const mayStaff = () => (staffView = !!user && can(sql, user, 'moderate'));
    if (!allows(sql, u, user, 'onlineWho', mayStaff) || (user && user.id !== u.id && social(sql).blocked(u.id, user.id))) return json(200, none);
    if (staffView && user && staffViewNote(user.id, u.id)) logStaff(sql, user, 'online view', { kind: 'user', userId: u.id, name: u.name }, `Who can see when I'm online: ${choice(u, 'onlineWho')}`);
    const lastGame = lastGameOf(sql, u.id);
    const state = presenceOf(u, roomsByUser(ctx)).state;
    const out: SeenData = { state, lastOn: lastOnOf(sql, u.id, lastGame), lastGame };
    return json(200, out);
  }

  if (path === '/api/online' && method === 'GET') {
    const g = url.searchParams.get('g') ?? '';
    if (user) touch(sql, user.id, pollExtra(url));
    else if (GUEST_ID.test(g)) touchGuest(g, req.headers.get('cf-connecting-ip') ?? '', url.searchParams.get('game') === '1', pollExtra(url));
    const n = onlineNow(ctx);
    const out: OnlineData = { online: n.accounts.length + n.roomGuests + n.siteGuests, inGames: n.inRoom + n.roomGuests, games: n.games, guests: n.roomGuests + n.siteGuests, registered: n.accounts.length };
    /* names only for your friends (people would rather not be listed to everyone); the rest are just counted */
    if (url.searchParams.get('list') === '1' && !user) {
      out.players = [];
      out.hidden = n.accounts.length;
    } else if (url.searchParams.get('list') === '1' && user) {
      const friends = new Set(sql.all<{ friend_id: number }>('SELECT friend_id FROM friends WHERE user_id = ?', user.id).map((r) => r.friend_id));
      n.accounts = n.accounts.filter((id) => friends.has(id));
      const rooms = roomsByUser(ctx);
      const players: OnlinePlayer[] = [];
      const listed = new Set<number>();
      for (const u of chunkedAll<UserRow>(sql, n.accounts, (q) => `SELECT * FROM users WHERE id IN ${q}`)) {
        const presence = presenceOf(u, rooms);
        /* "Show when I'm online" off: counted, never listed */
        if (presence.state !== 'offline') {
          players.push({ ...lite(u), presence });
          listed.add(u.id);
        }
      }
      const order = (p: OnlinePlayer) => (p.presence.state === 'game' ? 0 : 1);
      players.sort((a, b) => order(a) - order(b) || (a.displayName || a.name).localeCompare(b.displayName || b.name, undefined, { sensitivity: 'base' }));
      out.players = players.slice(0, 300);
      out.hidden = (out.registered ?? 0) - out.players.length;
      /* your other friends, most recently on first; nothing about those who hide when they're online */
      const others = sql
        .all<UserRow & { seen_at: number | null }>(
          'SELECT u.*, s.at seen_at FROM friends f JOIN users u ON u.id = f.friend_id LEFT JOIN last_seen s ON s.user_id = u.id WHERE f.user_id = ?',
          user.id,
        )
        .filter((u) => !listed.has(u.id))
        .map((u) => {
          const shows = showsOnline(u);
          return { u, shows, at: shows ? Math.max(u.seen_at ?? 0, seen.get(u.id) ?? 0) : 0 };
        });
      /* the newest stored time decides who makes the cut; their last game can only move them up */
      others.sort((a, b) => b.at - a.at || (a.u.display_name || a.u.name).localeCompare(b.u.display_name || b.u.name, undefined, { sensitivity: 'base' }));
      const cut = others.slice(0, OFFLINE_LIST);
      const seenBy = lastSeenOf(sql, cut.filter((o) => o.shows).map((o) => o.u.id));
      const offline: OfflineFriend[] = cut.map(({ u, shows }) => {
        const s = shows ? seenBy.get(u.id) : undefined;
        const lastGame = s ? s.game : null;
        return { ...lite(u), lastOn: s ? lastOnFrom(u.id, s.stored, lastGame) : null, lastGame };
      });
      offline.sort((a, b) => (b.lastOn ?? 0) - (a.lastOn ?? 0));
      out.offline = offline;
      out.offlineMore = Math.max(0, others.length - offline.length);
    }
    return json(200, out);
  }

  

  /* chats with a few friends (friendChats.ts) */
  if (path === '/api/fchats' || path.startsWith('/api/fchats/')) {
    if (!user) return json(401, { error: 'Sign in to chat.' });
    return fchatRoute(db, user, req, path, url, () => body(req));
  }
  const ours = path === '/api/friends' || path.startsWith('/api/friends/') || path === '/api/social' || path === '/api/messages' || path.startsWith('/api/messages/') || path.startsWith('/api/notifications');
  if (!ours) return null;
  if (!user) return json(401, { error: 'Sign in to add friends.' });
  const s = social(sql);
  const now = Date.now();
  const notes = await notesRoute(sql, user, req, path, lite, can(sql, user, 'moderate'));
  if (notes) return notes;

  if (path === '/api/social' && method === 'GET') {
    const out = socialPoll(sql, user, pollExtra(url));
    /* a presence object asking for the combined poll (presence.ts): which account this session is, so it can mark it
       online without asking again */
    return json(200, out, req.headers.get('x-tb-pulse') === '1' ? { 'x-tb-uid': String(user.id) } : undefined);
  }

  if (path === '/api/friends' && method === 'GET') {
    touch(sql, user.id);
    return json(200, friendsData(ctx, user));
  }

  const act = /^\/api\/friends\/([a-z]+)$/.exec(path);
  if (act && method === 'POST' && ACTIONS.has(act[1])) {
    if (limited(`friends:${user.id}`, limit('social.friends.count'), limit('social.friends.ms'))) return json(429, { error: 'Too many changes. Wait a minute.' });
    const b = await body(req);
    /* a friend code (privacy.ts) instead of a name: the only way to a kid account */
    const byCode = b.code !== undefined && b.code !== null && b.code !== '';
    const other = byCode ? userByFriendCode(db, b.code) : db.userByName(String(b.name ?? '').trim());
    if (!other) return json(404, { error: byCode ? 'No player with that code.' : 'No player by that name.' });
    if (other.id === user.id) return json(400, { error: 'That’s you.' });
    /* every action can change either side's poll (requests, unread, the bell) */
    const reply = () => {
      socialChanged(user.id, other.id);
      return json(200, { relation: relationOf(sql, user.id, other.id), data: friendsData(ctx, user) });
    };
    switch (act[1]) {
      case 'request': {
        if (s.isFriend(user.id, other.id)) return reply();
        if (s.blocked(user.id, other.id)) return json(409, { error: 'Unblock them first.' });
        /* they asked you already: that's a yes (unless they blocked you, when it stays a hidden request) */
        if (s.hasRequest(other.id, user.id) && !s.blocked(other.id, user.id)) {
          if (s.friendCount(user.id) >= MAX_FRIENDS) return json(409, { error: `You have ${MAX_FRIENDS} friends already.` });
          s.befriend(user.id, other.id, now);
          readNotesFrom(sql, user.id, other.id, ['request']);
          notify(sql, other.id, 'accepted', user.id);
          return reply();
        }
        if (s.hasRequest(user.id, other.id)) return reply();
        if (!byCode && needsFriendCode(user, other)) return json(403, { error: FRIEND_CODE_MSG });
        if (limited(`friend-req:${user.id}`, limit('social.friend-req.count'), limit('social.friend-req.ms')) || limited(`friend-req:${user.id}:${other.id}`, limit('social.friend-req.count.2'), limit('social.friend-req.ms.2'))) return json(429, { error: 'Too many friend requests. Try again later.' });
        if (s.friendCount(user.id) >= MAX_FRIENDS) return json(409, { error: `You have ${MAX_FRIENDS} friends already.` });
        if (s.friendCount(other.id) >= MAX_FRIENDS) return json(409, { error: 'They can’t add more friends.' });
        if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM friend_requests WHERE from_id = ?', user.id)?.n ?? 0) >= MAX_OUTGOING) return json(409, { error: 'Too many open requests. Cancel some first.' });
        /* if they blocked you it's stored but never shown to them, so a block isn't revealed */
        sql.run('INSERT OR IGNORE INTO friend_requests (from_id, to_id, at) VALUES (?, ?, ?)', user.id, other.id, now);
        /* none if they blocked you (notify checks) */
        notify(sql, other.id, 'request', user.id);
        return reply();
      }
      case 'accept': {
        if (s.isFriend(user.id, other.id)) return reply();
        if (!s.hasRequest(other.id, user.id) || s.blocked(user.id, other.id)) return json(404, { error: 'No request from them.' });
        if (s.friendCount(user.id) >= MAX_FRIENDS) return json(409, { error: `You have ${MAX_FRIENDS} friends already.` });
        if (s.friendCount(other.id) >= MAX_FRIENDS) return json(409, { error: 'They can’t add more friends.' });
        s.befriend(user.id, other.id, now);
        readNotesFrom(sql, user.id, other.id, ['request']);
        notify(sql, other.id, 'accepted', user.id);
        return reply();
      }
      case 'decline':
        sql.run('DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?', other.id, user.id);
        readNotesFrom(sql, user.id, other.id, ['request']);
        return reply();
      case 'cancel':
        sql.run('DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?', user.id, other.id);
        return reply();
      case 'remove':
        s.unfriend(user.id, other.id);
        ctx.privPeople?.(user, other, false);
        return reply();
      case 'block':
        sql.run('INSERT OR IGNORE INTO blocks (user_id, blocked_id, at) VALUES (?, ?, ?)', user.id, other.id, now);
        s.unfriend(user.id, other.id);
        sql.run('DELETE FROM friend_requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', user.id, other.id, other.id, user.id);
        /* their unread messages stop counting */
        sql.run('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at = 0', now, user.id, other.id);
        dropNotesFrom(sql, user.id, other.id);
        ctx.privPeople?.(user, other, true);
        ctx.voiceBlock?.(user, other, true);
        return reply();
      case 'unblock':
        sql.run('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?', user.id, other.id);
        ctx.voiceBlock?.(user, other, false);
        return reply();
      case 'ignore':
        sql.run('INSERT OR IGNORE INTO ignores (user_id, ignored_id, at) VALUES (?, ?, ?)', user.id, other.id, now);
        /* a friend: only when asked ({ unfriend: true }); the page asks and keeps them by default */
        if (b.unfriend === true) s.unfriend(user.id, other.id);
        sql.run('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at = 0', now, user.id, other.id);
        dropNotesFrom(sql, user.id, other.id);
        return reply();
      case 'unignore':
        sql.run('DELETE FROM ignores WHERE user_id = ? AND ignored_id = ?', user.id, other.id);
        return reply();
    }
  }

  if (path === '/api/messages' && method === 'GET') {
    const all = sql.all<UserRow & { last: number }>(
      `SELECT u.*, c.last FROM (
         SELECT other, MAX(id) last FROM (
           SELECT to_id other, id FROM messages WHERE from_id = ?
           UNION ALL SELECT from_id other, id FROM messages WHERE to_id = ? AND hidden = 0${kidDm(user)}
         ) GROUP BY other
       ) c JOIN users u ON u.id = c.other
       LEFT JOIN dm_cleared d ON d.user_id = ? AND d.other_id = c.other
       WHERE c.other NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?) AND c.last > COALESCE(d.before_id, 0)
       ORDER BY c.last DESC${url.searchParams.has('page') ? '' : ' LIMIT 60'}`,
      user.id, user.id, user.id, user.id,
    );
    /* ?page=: numbered pages of every conversation (DM_PER a page, shared/paging.ts); without it the newest 60 */
    const pg = url.searchParams.has('page') ? pageOf(all.length, parsePage(url.searchParams.get('page')), DM_PER) : null;
    const rows = pg ? all.slice(pg.from, pg.to) : all;
    const unread = new Map(
      sql.all<{ from_id: number; n: number }>(`SELECT from_id, COUNT(*) n FROM messages WHERE to_id = ? AND read_at = 0 AND hidden = 0${kidDm(user)} GROUP BY from_id`, user.id).map((r) => [r.from_id, r.n]),
    );
    const conversations: Conversation[] = rows.map((u) => {
      const m = sql.get<{ from_id: number; body: string; at: number; kind: string; deleted_at: number }>('SELECT from_id, body, at, kind, deleted_at FROM messages WHERE id = ?', u.last)!;
      return { ...lite(u), last: { text: m.deleted_at ? '' : m.body.slice(0, 120), at: m.at, mine: m.from_id === user.id, invite: m.kind === 'invite' || undefined, ...(m.deleted_at ? { deleted: true } : {}) }, unread: unread.get(u.id) ?? 0 };
    });
    return json(200, pg ? { conversations, total: pg.total, page: pg.page, pages: pg.pages, per: pg.per } : { conversations });
  }

  if (path === '/api/messages/report' && method === 'POST') {
    const b = await body(req);
    const m = sql.get<{ id: number; from_id: number; to_id: number; body: string; at: number }>('SELECT id, from_id, to_id, body, at FROM messages WHERE id = ?', Number(b.id));
    if (!m || m.to_id !== user.id || !m.body) return json(404, { error: 'No such message.' });
    if (limited(`report:${user.id}`, limit('social.report.count'), limit('social.report.ms'))) return json(429, { error: 'Too many reports. Try again later.' });
    const sender = db.userById(m.from_id);
    const reason = cleanText(b.reason).slice(0, 200);
    sql.run(
      'INSERT OR IGNORE INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      m.id, user.id, user.name, m.from_id, sender?.name ?? '?', m.body, m.at, reason, now,
    );
    return json(200, { ok: true });
  }

  if (path === '/api/messages/delete' && method === 'POST') {
    const b = await body(req);
    const m = sql.get<{ id: number; from_id: number; to_id: number; read_at: number; deleted_at: number }>('SELECT id, from_id, to_id, read_at, deleted_at FROM messages WHERE id = ?', Number(b.id));
    if (!m || m.from_id !== user.id) return json(404, { error: 'No such message.' });
    if (m.deleted_at) return json(200, { ok: true });
    if (limited(`dm-del:${user.id}`, limit('social.dm-del.count'), limit('social.dm-del.ms'))) return json(429, { error: 'Slow down a little.' });
    sql.run("UPDATE messages SET deleted_at = ?, body = '', meta = NULL, read_at = CASE WHEN read_at = 0 THEN ? ELSE read_at END WHERE id = ?", now, now, m.id);
    /* nothing left unread from you: their bell note for it goes too */
    if (!sql.get('SELECT 1 FROM messages WHERE from_id = ? AND to_id = ? AND read_at = 0 AND hidden = 0 LIMIT 1', user.id, m.to_id)) readNotesFrom(sql, m.to_id, user.id, ['message', 'invite']);
    socialChanged(m.to_id);
    return json(200, { ok: true });
  }

  const thread = /^\/api\/messages\/([^/]+)$/.exec(path);
  if (thread) {
    const named = decodeParam(thread[1]);
    if (named === null) return badParam();
    const target = named.startsWith('~') ? { status: 404, error: 'No player by that name.' } : null;
    if (target && 'error' in target) return json(target.status, { error: target.error });
    const about = null;
    const shut = named[1] === 'O' ? 'Can’t message this buyer right now.' : 'Can’t message this seller right now.';
    const other = db.userByName(named);
    if (!other || other.id === user.id) return json(404, { error: 'No player by that name.' });
    const relation = relationOf(sql, user.id, other.id);
    
    
    if (method === 'GET') {
      /* someone you blocked: their side of the thread is hidden */
      if (relation === 'blocked') return json(200, { with: lite(other), relation, messages: [] });
      /* (whispers: whether you can write to them now, friends or not) */
      const why = relation === 'friend' ? null : strangerRefusal(ctx, user, other);
      const canSend = !why;
      const before = Number(url.searchParams.get('before')) || 0;
      const after = Number(url.searchParams.get('after')) || 0;
      type Row = { id: number; from_id: number; body: string; at: number; read_at: number; kind: string; meta: string | null };
      /* the two of you, without messages hidden from you (sent while you ignored them) or before you deleted the
         conversation (dm_cleared) */
      const cut = clearedBefore(sql, user.id, other.id);
      const pair = `((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND NOT (to_id = ${Number(user.id)} AND hidden = 1) AND id > ${Number(cut)}${isKid(user) ? ` AND NOT (to_id = ${Number(user.id)} AND kind = 'text')` : ''}`;
      /* ?page=: numbered pages, page 1 the newest DM_PER (oldest first within a page) */
      if (url.searchParams.has('page') && !after && !before) {
        const total = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM messages WHERE ${pair}`, user.id, other.id, other.id, user.id)?.n ?? 0;
        const pg = pageOf(total, parsePage(url.searchParams.get('page')), DM_PER);
        const got = sql.all<Row>(`SELECT * FROM messages WHERE ${pair} ORDER BY id DESC LIMIT ? OFFSET ?`, user.id, other.id, other.id, user.id, pg.per, pg.from).reverse();
        sql.run('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at = 0', now, user.id, other.id);
        readNotesFrom(sql, user.id, other.id, ['message', 'invite']);
        return json(200, { with: lite(other), relation, canSend, messages: got.map((r) => toMessage(r, user.id, sql)), ...(why ? { why } : {}), more: pg.page < pg.pages, total: pg.total, page: pg.page, pages: pg.pages, per: pg.per });
      }
      const rows = after
        ? sql.all<Row>(`SELECT * FROM messages WHERE ${pair} AND id > ? ORDER BY id ASC LIMIT 100`, user.id, other.id, other.id, user.id, after)
        : sql.all<Row>(`SELECT * FROM messages WHERE ${pair} AND id < ? ORDER BY id DESC LIMIT 50`, user.id, other.id, other.id, user.id, before || Number.MAX_SAFE_INTEGER).reverse();
      sql.run('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at = 0', now, user.id, other.id);
      readNotesFrom(sql, user.id, other.id, ['message', 'invite']);
      /* ?since=: messages in this thread deleted since then (ms), so an open thread drops them at once */
      const since = Number(url.searchParams.get('since')) || 0;
      const gone = since ? sql.all<{ id: number }>(`SELECT id FROM messages WHERE ${pair} AND deleted_at > ?`, user.id, other.id, other.id, user.id, since).map((r) => r.id) : undefined;
      return json(200, { with: lite(other), relation, canSend, messages: rows.map((r) => toMessage(r, user.id, sql)), ...(why ? { why } : {}), more: !after && rows.length === 50, now, ...(gone?.length ? { deleted: gone } : {}) });
    }
    if (method === 'DELETE') {
      if (limited(`dm-clear:${user.id}`, limit('social.dm-clear.count'), limit('social.dm-clear.ms'))) return json(429, { error: 'Slow down a little.' });
      const last = sql.get<{ id: number }>('SELECT MAX(id) id FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', user.id, other.id, other.id, user.id)?.id ?? 0;
      if (last > 0) {
        sql.run('INSERT INTO dm_cleared (user_id, other_id, before_id, at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, other_id) DO UPDATE SET before_id = MAX(before_id, excluded.before_id), at = excluded.at', user.id, other.id, last, now);
        /* nothing of it left unread for you, nor its bell notes */
        sql.run('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at = 0 AND id <= ?', now, user.id, other.id, last);
        readNotesFrom(sql, user.id, other.id, ['message', 'invite']);
      }
      socialChanged(user.id);
      return json(200, { ok: true });
    }
    if (method === 'POST') {
      if (relation === 'blocked') return json(403, { error: 'You blocked this player.' });
      if (isMuted(user)) return json(403, { error: MUTED_MSG });
      const b = await body(req);
      
      /* whispers: anyone online, friends or not (strangerRefusal); invites stay friends only */
      /* Who can invite me: Nobody (privacyChoices.ts); game invites were friends only already */
      if (b.invite && relation === 'friend' && choice(other, 'invitesFrom') === 'nobody') return json(403, { error: INVITES_OFF });
      if (relation !== 'friend') {
        if (b.invite) return json(403, { error: 'You can only invite friends.' });
        const why = strangerRefusal(ctx, user, other);
        if (why) return json(403, { error: why });
      }
      let text: string, kind = 'text', meta: string | null = null;
      if (b.invite && isBusy(other)) return json(403, { error: BUSY_MSG });
      if (b.invite) {
        const room = roomsByUser(ctx).get(user.id);
        if (!room) return json(409, { error: 'You’re not in a game.' });
        /* (a private hangout world: only when World would let them in) */
        const join = room.priv && !(room.code && ctx.privMay?.(room.code, other)) ? null : joinPath(room, true);
        if (!join) return json(409, { error: 'That game can’t be joined.' });
        if (limited(`invite:${user.id}:${other.id}`, limit('social.invite.count'), limit('social.invite.ms'))) return json(429, { error: 'You just invited them.' });
        text = `Join my game on ${room.map}`;
        kind = 'invite';
        meta = JSON.stringify({ map: room.map, join });
      } else {
        text = cleanText(b.text);
        if (!text) return json(400, { error: 'Say something.' });
        if (text.length > MAX_DM) return json(400, { error: `Messages are up to ${MAX_DM} characters.` });
        
      }
      /* whispers to someone who isn't a friend: game chat's link rule (server/chatGuard.ts), links from accounts under a
         day old; and a few new conversations an hour */
      if (relation !== 'friend' && kind === 'text') {
        if (now - user.created < LINK_AGE_MS && hasLink(text)) return json(400, { error: 'New accounts can’t send links yet.' });
        if (!sql.get('SELECT 1 FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) LIMIT 1', user.id, other.id, other.id, user.id) && limited(`dm-new:${user.id}`, limit('social.dm-new.count'), limit('social.dm-new.ms'))) {
          return json(429, { error: 'Too many new messages. Try again later.' });
        }
      }
      if (limited(`dm:${user.id}`, limit('social.dm.count'), limit('social.dm.ms')) || limited(`dm-hour:${user.id}`, limit('social.dm-hour.count'), limit('social.dm-hour.ms'))) return json(429, { error: 'Slow down a little.' });
      if (dmDayFull(sql, user.id, now)) return json(429, { error: DM_DAY_MSG });
      /* no messages or invites to an under-13 account from anyone (kidText.ts; privacyRefusal answers first) */
      if (!kidMayRead(sql, other, user.id, 'text')) return json(403, { error: KID_MSG.theirs });
      /* they ignore you: it's stored and shows as sent, but they never see it */
      const hidden = ignoring(sql, other.id, user.id) ? 1 : 0;
      const id = sql.run('INSERT INTO messages (id, from_id, to_id, body, at, kind, meta, hidden) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', nextId(sql, 'messages'), user.id, other.id, text, now, kind, meta, hidden).lastId;
      dmSent(sql, user.id, now);
      socialChanged(other.id);
      notify(sql, other.id, kind === 'invite' ? 'invite' : 'message', user.id, kind === 'invite' && meta ? JSON.parse(meta) : {});
      return json(200, { message: toMessage({ id, from_id: user.id, body: text, at: now, read_at: 0, kind, meta }, user.id, sql), ...(({})) });
    }
  }
  return json(404, { error: 'Not found.' });
}

/* Whispers to someone who isn't your friend: why not, or null. They must be online now (and show it) or have written
   to you first, and must not block you; new accounts wait a few minutes, as for in-game whispers (shared/chatRules.ts). */
function strangerRefusal(ctx: SocialCtx, user: UserRow, other: UserRow): string | null {
  const sql = ctx.db.sql;
  if (social(sql).blocked(other.id, user.id)) return MSG_SHUT;
  /* Who can message me: Friends (privacyChoices.ts), before anything that would say whether they're online. "They
     wrote to you first" counts here only for a message they typed that still stands (not an invite, not deleted, not
     before they deleted the conversation), so a group invite or a taken-back line never lets a stranger in. The
     refusal reads as a block does. */
  if (choice(other, 'messagesFrom') !== 'everyone') {
    const cut = clearedBefore(sql, other.id, user.id);
    return sql.get("SELECT 1 FROM messages WHERE from_id = ? AND to_id = ? AND kind = 'text' AND deleted_at = 0 AND hidden = 0 AND id > ? LIMIT 1", other.id, user.id, cut) ? null : MSG_SHUT;
  }
  const wrote = !!sql.get('SELECT 1 FROM messages WHERE from_id = ? AND to_id = ? AND hidden = 0 LIMIT 1', other.id, user.id);
  if (wrote) return null;
  if (Date.now() - user.created < WHISPER_AGE_MS) return 'New accounts can message only friends for a few minutes.';
  if (presenceOf(other, roomsByUser(ctx), true).state === 'offline') return 'They’re offline. Only friends get messages then.';
  return null;
}

export function sendGroupInvite(db: Db, user: UserRow, name: string, join: string, title = ''): { status: number; error: string } | null {
  const sql = db.sql;
  const other = db.userByName(name);
  /* an under-13 account gets invites only from friends (kidText.ts); to anyone else it is a name nobody has */
  if (!other || other.id === user.id || !kidMayRead(sql, other, user.id, 'invite')) return { status: 404, error: 'No player by that name.' };
  const friend = relationOf(sql, user.id, other.id) === 'friend';
  if (!friend) {
    const s = social(sql);
    if (s.blocked(other.id, user.id) || s.blocked(user.id, other.id)) return { status: 403, error: INVITE_SHUT };
  }
  /* Who can invite me (privacyChoices.ts), after blocks so a block keeps its own answer */
  /* (to a stranger the refusal reads as a block's, so it never says which; a friend may be told invites are off) */
  const inv = choice(other, 'invitesFrom');
  if (inv === 'nobody') return { status: 403, error: friend ? INVITES_OFF : INVITE_SHUT };
  if (inv === 'friends' && !friend) return { status: 403, error: INVITE_SHUT };
  const busyQuiet = isBusy(other) && (!showsOnline(other) || friendsOnlyFrom(sql, other, user.id));
  if (isBusy(other) && !busyQuiet) return { status: 403, error: BUSY_MSG };
  if (!friend) {
    if (Date.now() - user.created < WHISPER_AGE_MS) return { status: 403, error: 'New accounts can invite friends only for a few minutes.' };
    if (!isMuted(user) && limited(`ginvite-new:${user.id}`, limit('social.ginvite-new.count'), limit('social.ginvite-new.ms'))) return { status: 429, error: 'You’ve invited a lot of players. Try again later.' };
  }
  if (isMuted(user)) return { status: 403, error: MUTED_MSG };
  if (limited(`invite:${user.id}:${other.id}`, limit('social.invite.count.2'), limit('social.invite.ms.2'))) return { status: 429, error: 'You just invited them.' };
  if (limited(`dm:${user.id}`, limit('social.dm.count.2'), limit('social.dm.ms.2'))) return { status: 429, error: 'Slow down a little.' };
  const now = Date.now();
  if (dmDayFull(sql, user.id, now)) return { status: 429, error: DM_DAY_MSG };
  const meta = JSON.stringify({ map: title, join, group: true });
  const hidden = busyQuiet || ignoring(sql, other.id, user.id) ? 1 : 0;
  sql.run('INSERT INTO messages (id, from_id, to_id, body, at, kind, meta, hidden) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', nextId(sql, 'messages'), user.id, other.id, title ? `Join ${title}` : 'Join my group', now, 'invite', meta, hidden);
  dmSent(sql, user.id, now);
  if (busyQuiet) return null;
  socialChanged(other.id);
  notify(sql, other.id, 'invite', user.id, { map: title, join, group: true });
  return null;
}
