import { limit } from './limits';
import { avatarOfRow } from '../shared/avatars';
import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import { IN_JSON, chunkedAll, jsonList } from './sqlChunks';
import { atomic } from './sqlAtomic';
import { keyTaken, sharesWithLed } from './groupNames';
import { limited, randomToken } from './auth';
import { isPlus } from './store';
import { ageMarkOf, ageUnanswered, isKid, pendingDelete, profileHidden } from './privacy';
import { KID_BAND } from '../shared/age';
import { AGE_ASKED, KID_LIMITS_LIVE } from '../shared/privacyLive';
import { isBanned, isMuted } from './moderation';
import { can } from './staff';
import { choice, settingsOf } from './privacyChoices';
import { blockedAmong } from './friendsShown';
import { groupsShown } from '../shared/profileGroups';
import { hiddenOnlineFrom, onlineIds, presenceOfUsers, type PresenceRoom } from './social';
import { levelForXp } from '../shared/protocol';
import { FLAIR_BY_ID } from '../shared/flairs';
import { TEAM_COLOR_BY_ID } from '../shared/teams';
import { errLine, type LineParams, type ServerCode } from '../i18n/server';
import { networkOf } from '../shared/network';
import { readCapped } from './readCapped';
import { pageOf, parsePage } from '../shared/paging';
import { CHAT_TABLES, chatLeft, chatSlowChanged, chatOwnerUnmuted, chatRoute, chatUnreadOf, communityChatSchema, communityOfUsers, deleteChatOf, forgetChatMember, forgetChatOfCommunity } from './communityChat';
import type { Presence, SocialUser } from '../shared/social';
import { POST_TABLES, communityPostsSchema, deletePostsOf, postsOff, postsRoute } from './communityPosts';
import { erasePostRecords } from './communityPostKept';
import { LOG_PER, communityLogSchema, deleteLogOf, logPage } from './communityLog';
import { COMMUNITY_HOME_ON } from '../shared/communityHomeLive';
import {
  ABOUT_MAX, ASKS_PER_PLAYER, COMMUNITIES_ON, COMMUNITY_LANGS, COMMUNITY_MAX, COMMUNITY_REGIONS, CREATE_AGE_MS, CREATE_LEVEL, DECLINED_MS, INVITES_MAX, LEAVE_COOLDOWN_MS, LIST_PER,
  MEMBERS_PER, REMOVED_MS, RENAME_MS, REQUESTS_MAX, SLOW_STEPS, aboutProblem, cleanAbout, cleanName, cleanTag, isJoinMode, mayDo, nameKey, nameProblem, officersMax, slowFloor, slowOf, classicGameblem,
  type CommunityLang, type CommunityList, type CommunityLite, type CommunityMember, type CommunityPower, type CommunityRegion, type CommunityRole, type CommunityTag,
  type CommunityView, type Emblem, type JoinMode, type MemberPage, type MyCommunity,
} from '../shared/communities';

const DAY = 86_400_000;
import { communityReportId } from './reportIds';

interface CRow {
  id: number;
  name: string;
  name_key: string | null;
  tag: string;
  tag_key: string | null;
  about: string;
  mode: JoinMode;
  lang: CommunityLang;
  region: CommunityRegion;
  color: string;
  flair: string | null;
  owner_id: number | null;
  members: number;
  link: string;
  created: number;
  renamed: number;
  hidden: number;
  disbanded: number;
  /* (communities-big) members on in the last 7 days as of active_at; slow mode seconds; 1 while a disband's rows remain */
  active: number;
  active_at: number;
  slow: number;
  cleanup: number;
}
interface MRow {
  community_id: number;
  user_id: number;
  role: CommunityRole;
  joined: number;
  /* the shown name in lower case (memberKey), for the list's order and the search */
  name_key: string;
}

export function communitiesSchema(sql: Sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS communities (id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT UNIQUE, tag TEXT NOT NULL, tag_key TEXT UNIQUE, about TEXT NOT NULL DEFAULT '',
     mode TEXT NOT NULL, lang TEXT NOT NULL, region TEXT NOT NULL, color TEXT NOT NULL, flair TEXT, owner_id INTEGER, members INTEGER NOT NULL DEFAULT 0, link TEXT NOT NULL,
     created INTEGER NOT NULL, renamed INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, disbanded INTEGER NOT NULL DEFAULT 0)`,
  );
  sql.exec('CREATE INDEX IF NOT EXISTS communities_live ON communities(disbanded, hidden, members)');
  sql.exec('CREATE TABLE IF NOT EXISTS community_members (community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (community_id, user_id))');
  /* one community per account, kept by the database itself */
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS community_members_user ON community_members(user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS community_requests (community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (community_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS community_requests_user ON community_requests(user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS community_invites (community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, by_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY (community_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS community_invites_user ON community_invites(user_id)');
  /* when someone last left (the cooldown), and who was removed from where until when */
  sql.exec('CREATE TABLE IF NOT EXISTS community_left (user_id INTEGER PRIMARY KEY, community_id INTEGER NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS community_removed (community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (community_id, user_id))');
  /* an ask turned down: not asked again before `until` (DECLINED_MS) */
  sql.exec('CREATE TABLE IF NOT EXISTS community_declined (community_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (community_id, user_id))');
  communityChatSchema(sql);
  communityPostsSchema(sql);
  communityLogSchema(sql);
  sql.exec('CREATE TABLE IF NOT EXISTS community_names (name_key TEXT PRIMARY KEY, community_id INTEGER NOT NULL, until INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_names_c ON community_names(community_id)');
  bigSchema(sql);
}

/* added for big communities (communities-big; additive, safe to run again): a member's shown name for the list's order
   and the search, the 7-day count as a stored number, slow mode, a disband's clean-up flag, and the indexes every
   request path reads by (no request scans the members of a community) */
function bigSchema(sql: Sql) {
  for (const [t, col] of [
    ['community_members', "name_key TEXT NOT NULL DEFAULT ''"],
    ['communities', 'active INTEGER NOT NULL DEFAULT 0'],
    ['communities', 'active_at INTEGER NOT NULL DEFAULT 0'],
    ['communities', 'slow INTEGER NOT NULL DEFAULT 0'],
    ['communities', 'cleanup INTEGER NOT NULL DEFAULT 0'],
  ]) {
    try {
      sql.exec(`ALTER TABLE ${t} ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  /* the list: by role, then name (a cursor walks it); the search: by name across roles; the hand-over: by joined */
  sql.exec('CREATE INDEX IF NOT EXISTS community_members_list ON community_members(community_id, role, name_key, user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_members_name ON community_members(community_id, name_key, user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS community_members_joined ON community_members(community_id, joined, user_id)');
  /* the list of communities by each sort, live ones first */
  sql.exec('CREATE INDEX IF NOT EXISTS communities_active ON communities(disbanded, hidden, active, members, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS communities_size ON communities(disbanded, hidden, members, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS communities_new ON communities(disbanded, hidden, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS communities_cleanup ON communities(cleanup) WHERE cleanup = 1');
  sql.exec('CREATE INDEX IF NOT EXISTS communities_stale_size ON communities(disbanded, active_at, members)');
  sql.exec('DROP INDEX IF EXISTS communities_stale');
  sql.exec('CREATE INDEX IF NOT EXISTS communities_owner ON communities(owner_id) WHERE owner_id IS NOT NULL');
  /* the rows still without a name key (from before it; empty once filled), so the fill never walks every member */
  sql.exec("CREATE INDEX IF NOT EXISTS community_members_nokey ON community_members(user_id) WHERE name_key = ''");
  /* a community never counted (from before the stored 7-day count, or made while older code ran) sorts by its size
     until activeStep or a list showing it counts it (by communities_stale: none once all are counted) */
  sql.run('UPDATE communities SET active = members WHERE disbanded = 0 AND active_at = 0 AND active != members');
}
/* member rows from before name_key: their name, 500 at a time (communities were 50 at most, so a few steps); once per
   World start, on its first community request (the users table has every column by then) */
const keysFilled = new WeakSet<Sql>();
function fillKeys(sql: Sql) {
  if (keysFilled.has(sql)) return;
  keysFilled.add(sql);
  for (let i = 0; i < 400; i++) {
    const rows = sql.all<{ rowid: number; name: string; display_name: string | null }>(
      "SELECT m.rowid, u.name, u.display_name FROM community_members m JOIN users u ON u.id = m.user_id WHERE m.name_key = '' LIMIT 500",
    );
    for (const r of rows) sql.run('UPDATE community_members SET name_key = ? WHERE rowid = ?', memberKey(r), r.rowid);
    if (rows.length < 500) break;
  }
}
/* every member row's key checked again against its account's name, KEY_SWEEP rows a step by rowid (one range of the
   table's own key, each account by its primary key), at most one step every CLEAN_GAP_MS, once over the table per World
   start: a rename made while older code ran (after a rollback) left its row's key behind, and this heals it. Renames
   under this code move the key at once (communityNameChanged). */
const KEY_SWEEP = 2000;
const sweeps = new WeakMap<Sql, { rowid: number; at: number }>();
function keySweep(sql: Sql, now: number, force = false): number {
  const s = sweeps.get(sql) ?? { rowid: 0, at: 0 };
  if (s.rowid < 0 || (!force && now - s.at < CLEAN_GAP_MS)) return 0;
  const rows = sql.all<{ rowid: number; name_key: string; name: string | null; display_name: string | null }>(
    'SELECT m.rowid, m.name_key, u.name, u.display_name FROM community_members m LEFT JOIN users u ON u.id = m.user_id WHERE m.rowid > ? ORDER BY m.rowid LIMIT ?', s.rowid, KEY_SWEEP,
  );
  let fixed = 0;
  for (const r of rows) {
    if (r.name === null) continue;
    const k = memberKey({ name: r.name, display_name: r.display_name });
    if (k !== r.name_key) fixed += sql.run('UPDATE community_members SET name_key = ? WHERE rowid = ?', k, r.rowid).changes;
  }
  sweeps.set(sql, { rowid: rows.length < KEY_SWEEP ? -1 : rows[rows.length - 1].rowid, at: now });
  return fixed;
}
/* the name a member is listed and found by: the shown name (display name, else the account name), lower case */
const memberKey = (u: { name: string; display_name: string | null }) => (u.display_name || u.name).toLowerCase();
export function communityNameChanged(sql: Sql, userId: number) {
  const u = sql.get<{ name: string; display_name: string | null }>('SELECT name, display_name FROM users WHERE id = ?', userId);
  if (u) sql.run('UPDATE community_members SET name_key = ? WHERE user_id = ?', memberKey(u), userId);
}

/* ---------- reads ---------- */

const byId = (sql: Sql, id: number) => sql.get<CRow>('SELECT * FROM communities WHERE id = ? AND disbanded = 0', id);
/* the account's member row in a live community (a row of a disbanded one waiting for cleanStep is none) */
const memberRow = (sql: Sql, userId: number) =>
  sql.get<MRow>('SELECT m.* FROM community_members m JOIN communities c ON c.id = m.community_id AND c.disbanded = 0 WHERE m.user_id = ?', userId);
const memberIn = (sql: Sql, cid: number, userId: number) => sql.get<MRow>('SELECT * FROM community_members WHERE community_id = ? AND user_id = ?', cid, userId);
const staffOf = (sql: Sql, cid: number) =>
  sql.all<MRow>("SELECT * FROM community_members WHERE community_id = ? AND role IN ('owner', 'officer') ORDER BY role = 'officer', name_key, user_id", cid);
const usersByIds = (sql: Sql, ids: number[]) => new Map(ids.length ? chunkedAll<UserRow>(sql, ids, (q) => `SELECT * FROM users WHERE id IN ${q}`).map((u) => [u.id, u]) : []);
/* the stored count, read fresh (it moves inside the request's own writes) */
const countOf = (sql: Sql, cid: number) => sql.get<{ members: number }>('SELECT members FROM communities WHERE id = ?', cid)?.members ?? 0;
const isFriend = (sql: Sql, a: number, b: number) => !!sql.get('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?', a, b);
/* Members waiting to be deleted (privacy.ts pendingDelete: "already gone for others") are in no total, page, search or
   list. They are read from the accounts' side: users_delete_at is a partial index of the accounts waiting (a few), each
   joined to its one member row by the primary key, so the cost is the site's accounts waiting, never a community's
   size, and it is read fresh on each request that shows members. */
interface HRow { user_id: number; role: CommunityRole; name_key: string }
const hiddenIn = (sql: Sql, cid: number) =>
  sql.all<HRow>('SELECT m.user_id, m.role, m.name_key FROM users u CROSS JOIN community_members m WHERE u.delete_at > 0 AND m.community_id = ? AND m.user_id = u.id ORDER BY m.name_key, m.user_id', cid);
/* how many each community has (the list's cards): one pass over the same few accounts */
const hiddenCounts = (sql: Sql) =>
  new Map(sql.all<{ id: number; n: number }>('SELECT m.community_id id, COUNT(*) n FROM users u CROSS JOIN community_members m WHERE u.delete_at > 0 AND m.user_id = u.id GROUP BY m.community_id').map((r) => [r.id, r.n]));
/* the member count anyone sees: the stored count less the members waiting to be deleted */
const shownCount = (c: CRow, hidden: number) => Math.max(0, c.members - hidden);

const lite = (u: UserRow): SocialUser => ({
  name: u.name,
  displayName: u.display_name || null,
  flair: u.flair === 'plus' && !isPlus(u) ? null : u.flair,
  level: levelForXp(u.xp),
  plus: isPlus(u) || undefined,
  av: avatarOfRow(u),
});
const emblemOf = (c: CRow): Emblem => ({ color: TEAM_COLOR_BY_ID[c.color] ?? '#2f8fe0', flair: c.flair });
function liteOf(c: CRow, active: number, hidden = 0): CommunityLite {
  return { id: c.id, name: c.name, tag: c.tag, emblem: emblemOf(c), about: c.about, mode: c.mode, lang: c.lang, region: c.region, members: shownCount(c, hidden), active, created: c.created };
}
/* members on in the last 7 days: a stored number (communities.active), counted again at most every ACTIVE_MS per
   community (one pass over its members by the primary key, joined to last_seen: at 10,000 members about 10,000 index
   steps). Counted by activeStep, from World's alarm and Node's timer, never by a list read; a community's own page
   counts it only while it is small (PAGE_COUNT_MAX members: a few thousand index steps at most, once an hour) */
const ACTIVE_MS = 3_600_000;
const PAGE_COUNT_MAX = 2000;
function activeOf(sql: Sql, c: CRow, now: number): number {
  if (now - c.active_at < ACTIVE_MS || c.members > PAGE_COUNT_MAX) return c.active;
  return refreshActive(sql, c.id, now);
}
function refreshActive(sql: Sql, cid: number, now: number): number {
  const since = Math.floor(now - 7 * DAY);
  /* (less the members waiting to be deleted who were on: the few accounts waiting, by users_delete_at) */
  const n = Math.max(0, sql.get<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM community_members m JOIN last_seen s ON s.user_id = m.user_id WHERE m.community_id = ? AND s.at > ?)
     - (SELECT COUNT(*) FROM users u CROSS JOIN community_members m CROSS JOIN last_seen s WHERE u.delete_at > 0 AND m.community_id = ? AND m.user_id = u.id AND s.user_id = u.id AND s.at > ?) n`,
    cid, since, cid, since,
  )?.n ?? 0);
  sql.run('UPDATE communities SET active = ?, active_at = ? WHERE id = ?', n, now, cid);
  return n;
}
const ACTIVE_BUDGET = 10_000;
const ACTIVE_PICK = 50;
export function activeStep(sql: Sql, now: number, budget = ACTIVE_BUDGET): number {
  if (!COMMUNITIES_ON) return 0;
  let n = 0;
  const never = sql.all<{ id: number; members: number }>('SELECT id, members FROM communities WHERE disbanded = 0 AND active_at = 0 ORDER BY members DESC LIMIT ?', ACTIVE_PICK);
  const stale = never.length < ACTIVE_PICK
    ? sql.all<{ id: number; members: number }>('SELECT id, members FROM communities WHERE disbanded = 0 AND active_at > 0 AND active_at < ? ORDER BY active_at LIMIT ?', now - ACTIVE_MS, ACTIVE_PICK - never.length)
    : [];
  for (const r of [...never, ...stale]) {
    if (budget <= 0) break;
    refreshActive(sql, r.id, now);
    budget -= Math.max(1, r.members);
    n++;
  }
  if (n) clearLists();
  return n;
}
/* a list read counts at most this many member rows itself: only cards it shows that were never counted (communities
   from before the stored number), smallest cost first; the rest show their size until the step reaches them */
const LIST_COUNT_BUDGET = 2000;

/* the [TAG] beside each of these accounts (their community, when it is live and shown), with how it is joined (the tags
   route leaves invite-only ones to their members and staff); one statement per 90 ids */
function communityTagsOf(sql: Sql, userIds: number[]): Map<number, CommunityTag & { mode: JoinMode }> {
  if (!COMMUNITIES_ON || !userIds.length) return new Map();
  const rows = chunkedAll<{ user_id: number; id: number; tag: string; name: string; color: string; mode: JoinMode }>(
    sql, userIds, (q) => `SELECT m.user_id, c.id, c.tag, c.name, c.color, c.mode FROM community_members m JOIN communities c ON c.id = m.community_id WHERE m.user_id IN ${q} AND c.disbanded = 0 AND c.hidden = 0`,
  );
  return new Map(rows.map((r) => [r.user_id, { id: r.id, tag: r.tag, name: r.name, color: TEAM_COLOR_BY_ID[r.color] ?? '#2f8fe0', mode: r.mode }]));
}

/* ---------- changes every path shares ---------- */

function takeOut(sql: Sql, c: CRow, userId: number, now: number, cool: boolean) {
  const m = memberIn(sql, c.id, userId);
  if (!m) return;
  const left = atomic(sql, () => {
    if (!sql.run('DELETE FROM community_members WHERE community_id = ? AND user_id = ?', c.id, userId).changes) return null;
    sql.run('UPDATE communities SET members = members - 1 WHERE id = ? AND members > 0', c.id);
    return countOf(sql, c.id);
  });
  if (left === null) return;
  /* the chat goes at once (communityChat.ts keeps who is in which in memory), and so do "on now" and its grouping */
  chatLeft(sql, c.id, userId);
  onlineMoved(sql, c.id, userId, false);
  if (cool) sql.run('INSERT INTO community_left (user_id, community_id, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET community_id = excluded.community_id, at = excluded.at', userId, c.id, now);
  if (!left) return disband(sql, c.id);
  if (m.role !== 'member') newLink(sql, c.id);
  if (m.role === 'owner') {
    const next = successor(sql, c.id);
    if (!next) return disband(sql, c.id);
    sql.run("UPDATE community_members SET role = 'owner' WHERE community_id = ? AND user_id = ?", c.id, next);
    sql.run('UPDATE communities SET owner_id = ? WHERE id = ?', next, c.id);
    chatOwnerUnmuted(sql, c.id, next);
  }
}
const SUCCESSOR_STEP = 500;
function successor(sql: Sql, cid: number): number | null {
  const officers = sql.all<{ user_id: number; joined: number }>("SELECT user_id, joined FROM community_members WHERE community_id = ? AND role = 'officer'", cid)
    .sort((a, b) => a.joined - b.joined || a.user_id - b.user_id);
  const ou = usersByIds(sql, officers.map((o) => o.user_id));
  const o = officers.find((x) => canOwn(ou.get(x.user_id)));
  if (o) return o.user_id;
  let at = -1, uid = 0;
  for (;;) {
    const rows = sql.all<{ user_id: number; joined: number }>(
      "SELECT user_id, joined FROM community_members WHERE community_id = ? AND (joined, user_id) > (?, ?) AND role = 'member' ORDER BY joined, user_id LIMIT ?", cid, at, uid, SUCCESSOR_STEP,
    );
    if (!rows.length) return null;
    const us = usersByIds(sql, rows.map((r) => r.user_id));
    const hit = rows.find((r) => canOwn(us.get(r.user_id)));
    if (hit) return hit.user_id;
    if (rows.length < SUCCESSOR_STEP) return null;
    at = rows[rows.length - 1].joined;
    uid = rows[rows.length - 1].user_id;
  }
}
/* who can be handed a community: an account that can act (not banned, muted, waiting to be deleted or under 13) */
const canOwn = (u: UserRow | undefined) => !!u && !isBanned(u) && !isMuted(u) && !pendingDelete(u) && !isKid(u);
/* disbanded: in one transaction the row frees the name and tag, and its member rows go (one statement by the primary
   key's prefix: at 10,000 members a few tens of ms, once), with its asks and invites (at most REQUESTS_MAX and
   INVITES_MAX rows). So no member row of a disbanded community outlives this request: older code after a rollback
   (which reads member rows without the community) sees nobody in it at any moment. Its chat and the other rows go in
   cleanStep's bounded steps, the first one now (nothing reads those without a member row). */
function disband(sql: Sql, id: number) {
  const now = Date.now();
  atomic(sql, () => {
    sql.run("UPDATE communities SET disbanded = ?, name_key = NULL, tag_key = NULL, owner_id = NULL, members = 0, link = '', cleanup = 1 WHERE id = ?", now, id);
    sql.run('DELETE FROM community_members WHERE community_id = ?', id);
    sql.run('DELETE FROM community_requests WHERE community_id = ?', id);
    sql.run('DELETE FROM community_invites WHERE community_id = ?', id);
  });
  forgetChatOfCommunity(sql, id);
  onlineGone(sql, id);
  cleanPending = true;
  cleanStep(sql, now, true);
}
/* a disbanded community's remaining rows, CLEAN_BATCH at a time across its tables; safe to run twice (each step deletes
   what is still there, then clears the flag when nothing is left). Runs at a disband and then on later community
   requests at most every CLEAN_GAP_MS until no community is waiting. (community_members first: none since disband
   deletes them itself, but rows a crash or an older clean-up left still go.) The list is built on each call, not at
   load, so no import order of communityChat.ts can meet CHAT_TABLES before it exists. */
const CLEAN_BATCH = 2000;
const CLEAN_GAP_MS = 2000;
const cleanTables = (sql: Sql) => ['community_members', ...CHAT_TABLES, ...(postsOff(sql) ? [] : POST_TABLES), 'community_log', 'community_names', 'community_requests', 'community_invites', 'community_removed', 'community_declined'];
let cleanPending = true;
let cleanAt = 0;
function cleanStep(sql: Sql, now: number, force = false): number {
  if (!force && (!cleanPending || now - cleanAt < CLEAN_GAP_MS)) return 0;
  cleanAt = now;
  const c = sql.get<{ id: number }>('SELECT id FROM communities WHERE cleanup = 1 LIMIT 1');
  if (!c) {
    cleanPending = false;
    return 0;
  }
  let budget = CLEAN_BATCH;
  for (const t of cleanTables(sql)) {
    if (budget <= 0) break;
    budget -= sql.run(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE community_id = ? LIMIT ?)`, c.id, budget).changes;
  }
  if (budget > 0) sql.run('UPDATE communities SET cleanup = 0 WHERE id = ?', c.id);
  return CLEAN_BATCH - budget;
}
const newLink = (sql: Sql, id: number) => sql.run('UPDATE communities SET link = ? WHERE id = ?', randomToken(8), id);
/* the member row and the stored count in one transaction; the count moves only while under COMMUNITY_MAX, so a rush of
   joins stops at the cap exactly. 'gone': the account is gone or waiting to be deleted (no member row ever names one);
   'full'; 'member': already in one (the unique index) */
function addMember(sql: Sql, c: CRow, user: UserRow, role: CommunityRole, now: number): true | 'gone' | 'full' | 'member' {
  const st: { why: 'gone' | 'full' | null } = { why: null };
  try {
    atomic(sql, () => {
      /* a row left from a disbanded community waiting for its clean-up */
      sql.run('DELETE FROM community_members WHERE user_id = ? AND EXISTS (SELECT 1 FROM communities c WHERE c.id = community_members.community_id AND c.disbanded > 0)', user.id);
      if (!sql.run('UPDATE communities SET members = members + 1 WHERE id = ? AND disbanded = 0 AND members < ?', c.id, COMMUNITY_MAX).changes) {
        st.why = 'full';
        throw new Error('full');
      }
      const r = sql.run(
        'INSERT INTO community_members (community_id, user_id, role, joined, name_key) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND delete_at = 0)',
        c.id, user.id, role, now, memberKey(user), user.id,
      );
      if (!r.changes) {
        st.why = 'gone';
        throw new Error('gone');
      }
    });
  } catch (e) {
    if (st.why) return st.why;
    /* (the one-community-per-account index: in another one already) */
    if (/UNIQUE constraint/i.test(String((e as Error)?.message))) return 'member';
    throw e;
  }
  forgetChatMember(sql, user.id);
  onlineMoved(sql, c.id, user.id, true);
  /* their other asks and invites are done with: one community at a time */
  sql.run('DELETE FROM community_requests WHERE user_id = ?', user.id);
  sql.run('DELETE FROM community_invites WHERE user_id = ?', user.id);
  return true;
}

/* out of their community (handing it over) with their asks and invites gone */
function outOfAll(sql: Sql, userId: number) {
  const m = memberRow(sql, userId);
  if (m) {
    const c = byId(sql, m.community_id);
    if (c) takeOut(sql, c, userId, Date.now(), false);
  }
  /* (and a row left from a disbanded community waiting for its clean-up) */
  sql.run('DELETE FROM community_members WHERE user_id = ?', userId);
  forgetChatMember(sql, userId);
  sql.run('DELETE FROM community_requests WHERE user_id = ?', userId);
  clearLists();
}
/* answered Under 13 (privacy.ts): never a member (decision 9), never asked or invited */
export function kidLeavesCommunities(sql: Sql, userId: number) {
  outOfAll(sql, userId);
  sql.run('DELETE FROM community_invites WHERE user_id = ?', userId);
}
/* account deleted: out of their community (handing it over), and every row naming them */
export function deleteCommunitiesOf(sql: Sql, userId: number) {
  outOfAll(sql, userId);
  deleteChatOf(sql, userId);
  deletePostsOf(sql, userId);
  erasePostRecords(sql, userId, Date.now());
  deleteLogOf(sql, userId);
  sql.run('DELETE FROM community_invites WHERE user_id = ? OR by_id = ?', userId, userId);
  sql.run('DELETE FROM community_declined WHERE user_id = ?', userId);
  sql.run('DELETE FROM community_left WHERE user_id = ?', userId);
  sql.run('DELETE FROM community_removed WHERE user_id = ?', userId);
  sql.run('UPDATE communities SET owner_id = NULL WHERE owner_id = ? AND owner_id IS NOT NULL', userId);
}

/* ---------- the routes ---------- */

interface CommunityCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  presence(): PresenceRoom[];
  isAdmin(u: UserRow): boolean;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
/* a refusal by code (i18n/en/server.ts), in the page's language there */
const no = (status: number, c: ServerCode, p?: LineParams) => {
  const e = errLine(c, p);
  return json(status, { error: e.msg, code: e.c, params: e.p });
};
const hoursLeft = (ms: number) => Math.max(1, Math.ceil(ms / 3_600_000));
const daysLeft = (ms: number) => Math.max(1, Math.ceil(ms / DAY));
/* a limit counted n at a time (limited counts one a call) */
const spend = (key: string, n: number, max: number, ms: number) => {
  let over = false;
  for (let i = 0; i < n; i++) over = limited(key, max, ms) || over;
  return over;
};

/* the list, kept a minute per query in World's memory (a list read is one statement over the live communities) */
const listCache = new Map<string, { at: number; v: CommunityList }>();
const totalCache = new Map<string, { at: number; n: number }>();
const clearLists = () => {
  listCache.clear();
  totalCache.clear();
};

/* whether this account may make one now, and why not */
function makeCheck(u: UserRow, sql: Sql, now: number): MyCommunity['why'] | undefined {
  if (isKid(u)) return 'kid';
  if (ageUnanswered(u)) return 'answer';
  if (memberRow(sql, u.id)) return 'member';
  if (now - u.created < CREATE_AGE_MS) return 'age';
  if (levelForXp(u.xp) < CREATE_LEVEL) return 'level';
  return undefined;
}
/* can this account join any community right now (null) or the code saying why not */
function joinBlock(sql: Sql, u: UserRow, c: CRow, now: number): [ServerCode, LineParams?] | null {
  if (isKid(u)) return ['community.kid'];
  if (ageUnanswered(u)) return ['community.ageAsk'];
  if (memberRow(sql, u.id)) return ['community.member'];
  const left = sql.get<{ at: number }>('SELECT at FROM community_left WHERE user_id = ?', u.id);
  if (left && now - left.at < LEAVE_COOLDOWN_MS) return ['community.cooldown', { n: hoursLeft(LEAVE_COOLDOWN_MS - (now - left.at)) }];
  const rm = sql.get<{ until: number }>('SELECT until FROM community_removed WHERE community_id = ? AND user_id = ?', c.id, u.id);
  if (rm && rm.until > now) return ['community.removed', { n: daysLeft(rm.until - now) }];
  if (c.members >= COMMUNITY_MAX) return ['community.full', { max: COMMUNITY_MAX }];
  /* (at most officersMax + 1 rows by the list index, each two primary-key lookups in blocks) */
  if (sql.get("SELECT 1 FROM community_members m WHERE m.community_id = ? AND m.role IN ('owner', 'officer') AND (EXISTS (SELECT 1 FROM blocks WHERE user_id = m.user_id AND blocked_id = ?) OR EXISTS (SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = m.user_id)) LIMIT 1", c.id, u.id, u.id)) return ['community.blocked'];
  return null;
}
/* the refusals the door shows as words; the rest (age question, a block) keep the button and answer on the click */
/* a join that did not land: full (a rush past the cap), already in one, or the account gone */
const joinNo = (r: 'gone' | 'full' | 'member') =>
  r === 'full' ? no(400, 'community.full', { max: COMMUNITY_MAX }) : r === 'member' ? no(400, 'community.member') : no(401, 'community.signIn');
const DOOR_OF: Partial<Record<ServerCode, CommunityView['door']>> = {
  'community.kid': 'kid', 'community.member': 'elsewhere', 'community.full': 'full', 'community.cooldown': 'cooldown', 'community.removed': 'cooldown',
};

/* ---------- who is on, and the member list a page ---------- */

/* the site's online accounts grouped by community, from memory (social.ts onlineIds; each account's community from the
   chat's memory, unknown ones in one statement per 90 ids, once): rebuilt at most every ONLINE_CACHE_MS, so its cost is
   the site's online count, never a community's size */
const ONLINE_CACHE_MS = 15_000;
/* members on now named on the community home (COMMUNITY_HOME_ON); 3 on the older page */
const NOW_SHOWN = 12;
/* who is on in one community is read for at most this many of them (bounded at any size) */
const ONLINE_READ = 1000;
let groups: { sql: Sql; at: number; by: Map<number, number[]> } | null = null;
function onlineGroups(ctx: CommunityCtx, now: number): Map<number, number[]> {
  const sql = ctx.db.sql;
  if (groups && groups.sql === sql && now - groups.at < ONLINE_CACHE_MS) return groups.by;
  const ids = onlineIds(() => ctx.presence()).slice(0, 200_000);
  const of = communityOfUsers(sql, ids);
  const by = new Map<number, number[]>();
  for (const id of ids) {
    const c = of.get(id);
    if (!c) continue;
    const l = by.get(c);
    if (l) l.push(id);
    else by.set(c, [id]);
  }
  groups = { sql, at: now, by };
  return by;
}
/* a member row written or taken out, in memory at once: one who left or was removed goes from that community's "on
   now" and from the grouping (no read again), so they are named nowhere from the next request on; a joiner goes into
   the grouping whether on or not (onlineOf keeps only who shows online) and shows in "on now" when it is next read
   (within ONLINE_CACHE_MS) */
function onlineMoved(sql: Sql, cid: number, userId: number, joined: boolean) {
  const hit = onCache.get(cid);
  if (!joined && hit?.sql === sql) hit.rows = hit.rows.filter((r) => r.m.user_id !== userId);
  if (!groups || groups.sql !== sql) return;
  const l = groups.by.get(cid) ?? [];
  const i = l.indexOf(userId);
  if (joined && i < 0) groups.by.set(cid, [...l, userId]);
  else if (!joined && i >= 0) groups.by.set(cid, l.filter((x) => x !== userId));
}
/* disbanded: nobody of it is on now */
function onlineGone(sql: Sql, cid: number) {
  if (onCache.get(cid)?.sql === sql) onCache.delete(cid);
  if (groups?.sql === sql) groups.by.delete(cid);
}
interface OnRow { m: MRow; u: UserRow; p: Presence }
/* one community's members on now (not hidden, showing online), by name: its online ids' member rows and accounts, one
   statement each (IN_JSON), kept ONLINE_CACHE_MS */
const onCache = new Map<number, { sql: Sql; at: number; rows: OnRow[] }>();
function onlineOf(ctx: CommunityCtx, cid: number, now: number): OnRow[] {
  const sql = ctx.db.sql;
  const hit = onCache.get(cid);
  if (hit && hit.sql === sql && now - hit.at < ONLINE_CACHE_MS) return hit.rows;
  const ids = (onlineGroups(ctx, now).get(cid) ?? []).slice(0, ONLINE_READ);
  let rows: OnRow[] = [];
  if (ids.length) {
    const ms = sql.all<MRow>(`SELECT * FROM community_members WHERE community_id = ? AND user_id IN ${IN_JSON}`, cid, jsonList(ids));
    const us = new Map(sql.all<UserRow>(`SELECT * FROM users WHERE id IN ${IN_JSON}`, jsonList(ms.map((m) => m.user_id))).map((u) => [u.id, u]));
    const shown = ms.filter((m) => us.has(m.user_id) && !profileHidden(us.get(m.user_id)!));
    /* as a friend sees it: this cache is shared by every viewer; onlineFor drops who this viewer may not see on */
    const pres = presenceOfUsers({ db: ctx.db, user: ctx.user, isAdmin: (u) => ctx.isAdmin(u), presence: () => ctx.presence() }, shown.map((m) => us.get(m.user_id)!), true);
    rows = shown.map((m, i) => ({ m, u: us.get(m.user_id)!, p: pres[i] })).filter((r) => r.p.state !== 'offline');
    rows.sort((a, b) => (a.m.name_key < b.m.name_key ? -1 : a.m.name_key > b.m.name_key ? 1 : a.m.user_id - b.m.user_id));
  }
  if (onCache.size > 500) onCache.clear();
  onCache.set(cid, { sql, at: now, rows });
  return rows;
}
/* one community's members on now as this viewer may see them (Who can see when I'm online: Friends, a friends read for
   each member with that choice) */
const onlineFor = (ctx: CommunityCtx, cid: number, now: number): OnRow[] =>
  onlineOf(ctx, cid, now).filter((r) => !hiddenOnlineFrom(ctx.db.sql, r.u, ctx.user?.id));
const memberOut = (m: MRow, u: UserRow, p?: Presence): CommunityMember => ({ ...lite(u), role: m.role, joined: m.joined, ...(p ? { presence: p } : {}) });

const SEARCH_MAX = 1000;
const REST = "FROM community_members WHERE community_id = ? AND role = 'member'";
type Key = { name_key: string; user_id: number };
const keyLess = (a: Key, b: Key) => a.name_key < b.name_key || (a.name_key === b.name_key && a.user_id < b.user_id);
/* how many of `hk` (sorted) come before `k` */
function before(hk: readonly Key[], k: Key) {
  let lo = 0, hi = hk.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keyLess(hk[mid], k)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/* the raw offset r of the t-th shown row in an ordered range where the rows `hk` (sorted) are not shown: r - (hidden
   rows before row r) = t. Each step is one offset read and moves r up by the hidden rows found before it, so at most
   hk.length + 1 reads. The row at r may itself be hidden: the first shown row from r on is then the t-th. */
function rawAt(t: number, hk: readonly Key[], rowAt: (r: number) => Key | undefined): { r: number; row: Key | undefined } {
  let r = t;
  let row = rowAt(r);
  for (let i = 0; row && hk.length && i <= hk.length; i++) {
    const want = t + before(hk, row);
    if (want === r) break;
    r = want;
    row = rowAt(r);
  }
  return { r, row };
}
function memberPage(ctx: CommunityCtx, c: CRow, page0: number, after: string, q: string, now: number, hid: HRow[] = hiddenIn(ctx.db.sql, c.id)): MemberPage {
  void now;
  const sql = ctx.db.sql;
  const per = MEMBERS_PER;
  const hidIds = new Set(hid.map((h) => h.user_id));
  const out: { m: MRow; u: UserRow }[] = [];
  const push = (m: MRow, u: UserRow | undefined) => u && !hidIds.has(m.user_id) && !profileHidden(u) && out.push({ m, u });

  if (q) {
    const key = q.toLowerCase();
    const hi = `${key}￿`;
    const exact = ctx.db.userByName(q);
    const em = exact && !profileHidden(exact) ? memberIn(sql, c.id, exact.id) : undefined;
    const extra = em && !em.name_key.startsWith(key) ? 1 : 0;
    const hk = hid.filter((h) => h.name_key >= key && h.name_key < hi);
    const RANGE = 'FROM community_members WHERE community_id = ? AND name_key >= ? AND name_key < ?';
    const matches = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM (SELECT 1 ${RANGE} LIMIT ${SEARCH_MAX + hk.length})`, c.id, key, hi)?.n ?? 0;
    const total = Math.min(SEARCH_MAX, Math.max(0, matches - hk.length) + extra);
    const info = pageOf(total, page0, per);
    if (extra && info.page === 1) push(em!, exact!);
    const t = Math.max(0, info.from - (info.page === 1 ? 0 : extra));
    const { r } = rawAt(t, hk, (k) => sql.get<Key>(`SELECT name_key, user_id ${RANGE} ORDER BY name_key, user_id LIMIT 1 OFFSET ?`, c.id, key, hi, k));
    const rows = sql.all<MRow>(`SELECT * ${RANGE} ORDER BY name_key, user_id LIMIT ? OFFSET ?`, c.id, key, hi, per - out.length + hk.length, r);
    const us = usersByIds(sql, rows.map((x) => x.user_id));
    for (const m of rows) if (out.length < per) push(m, us.get(m.user_id));
    return finish(ctx, out, undefined, total, info.page);
  }

  const total = shownCount(c, hid.length);
  const info = pageOf(total, page0, per);
  const hr = hid.filter((h) => h.role === 'member');
  let next: string | undefined;
  /* the rest after (key, id) until the page is full: one range read, long enough for the hidden ones it may skip */
  const walk = (key: string, id: number) => {
    const at = () => `r${id}.${key}`;
    const lim = per - out.length + hr.length + 1;
    const rows = sql.all<MRow>(`SELECT * ${REST} AND (name_key, user_id) > (?, ?) ORDER BY name_key, user_id LIMIT ?`, c.id, key, id, lim);
    const us = usersByIds(sql, rows.map((r) => r.user_id));
    for (const m of rows) {
      if (out.length >= per) return void (next = at());
      push(m, us.get(m.user_id));
      key = m.name_key;
      id = m.user_id;
    }
    if (rows.length === lim) next = at();
  };
  const top = staffOf(sql, c.id).filter((m) => !hidIds.has(m.user_id));
  const cur = /^r(\d{1,15})\.(.*)$/s.exec(after);
  if (cur) {
    walk(cur[2], Number(cur[1]));
  } else if (info.from < top.length) {
    const slice = top.slice(info.from, info.from + per);
    const us = usersByIds(sql, slice.map((m) => m.user_id));
    for (const m of slice) push(m, us.get(m.user_id));
    if (info.from + per < top.length) next = undefined;
    else if (out.length < per) walk('', 0);
    else next = 'r0.';
  } else {
    /* the t-th shown member of the rest: an index-only offset, corrected for the hidden ones before it */
    const t = info.from - top.length;
    const { row } = rawAt(t, hr, (k) => sql.get<Key>(`SELECT name_key, user_id ${REST} ORDER BY name_key, user_id LIMIT 1 OFFSET ?`, c.id, k));
    if (row) walk(row.name_key, row.user_id - 1);
  }
  return finish(ctx, out, next, total, info.page);
}
/* each row's presence, from memory (who is on, offline, or hiding it), and the answer */
function finish(ctx: CommunityCtx, out: { m: MRow; u: UserRow }[], next: string | undefined, total: number, page: number): MemberPage {
  const pres = out.length ? presenceOfUsers({ db: ctx.db, user: ctx.user, isAdmin: (u) => ctx.isAdmin(u), presence: () => ctx.presence() }, out.map((r) => r.u)) : [];
  return { rows: out.map((r, i) => memberOut(r.m, r.u, pres[i])), ...(next ? { next } : {}), total, page };
}

function view(ctx: CommunityCtx, c: CRow, now: number): CommunityView {
  const { db, user } = ctx;
  const sql = db.sql;
  const me = user ? memberIn(sql, c.id, user.id) : undefined;
  const staff = !!user && can(sql, user, 'moderate');
  const seeRoster = c.mode !== 'invite' || !!me || staff;
  const hid = hiddenIn(sql, c.id);
  const v: CommunityView = { ...liteOf(c, activeOf(sql, c, now), hid.length), roster: null, you: me ? { role: me.role, joined: me.joined, ...chatUnreadOf(sql, c.id, me.user_id, me.joined) } : null, door: 'out' };
  if (seeRoster) {
    const page = memberPage(ctx, c, 1, '', '', now, hid);
    v.roster = page.rows;
    if (page.next) v.rosterNext = page.next;
    /* who is on, the page's own strip: a count and up to 3 names, playing first (onlineOf, kept ONLINE_CACHE_MS and
       dropped on any member write); the list itself stays in its fixed order */
    const on = onlineFor(ctx, c.id, now);
    const playing = on.filter((r) => r.p.state === 'game');
    v.online = on.length;
    v.playing = playing.length;
    /* (the home's Now section, while COMMUNITY_HOME_ON: up to NOW_SHOWN) */
    v.now = [...playing, ...on.filter((r) => r.p.state !== 'game')].slice(0, COMMUNITY_HOME_ON ? NOW_SHOWN : 3).map((r) => memberOut(r.m, r.u, r.p));
    const st = staffOf(sql, c.id);
    const su = usersByIds(sql, st.map((m) => m.user_id));
    /* (a hidden account is named nowhere: not here either) */
    v.staff = Object.fromEntries(st.filter((m) => su.has(m.user_id) && !profileHidden(su.get(m.user_id)!)).map((m) => [su.get(m.user_id)!.name, m.role]));
  }
  const slow = slowOf(c.slow, c.members);
  if (slow) v.slow = slow;
  if (me) v.door = 'member';
  else if (user) {
    const b0 = joinBlock(sql, user, c, now)?.[0];
    const block = b0 ? DOOR_OF[b0] : undefined;
    const invited = !!sql.get('SELECT 1 FROM community_invites WHERE community_id = ? AND user_id = ?', c.id, user.id);
    const asked = !!sql.get('SELECT 1 FROM community_requests WHERE community_id = ? AND user_id = ?', c.id, user.id);
    v.door = block
      ? block
      : invited ? 'invited' : asked ? 'asked' : c.mode === 'open' ? 'join' : c.mode === 'request' ? 'ask' : 'closed';
  }
  if (me && (mayDo(me.role, 'answer') || mayDo(me.role, 'invite'))) {
    /* (both capped: REQUESTS_MAX and INVITES_MAX rows) */
    const rq = sql.all<{ user_id: number; at: number }>('SELECT user_id, at FROM community_requests WHERE community_id = ? ORDER BY at LIMIT ?', c.id, REQUESTS_MAX);
    const iv = sql.all<{ user_id: number }>('SELECT user_id FROM community_invites WHERE community_id = ? ORDER BY at LIMIT ?', c.id, INVITES_MAX);
    const more = usersByIds(sql, [...rq.map((r) => r.user_id), ...iv.map((r) => r.user_id)]);
    v.requests = rq.filter((r) => more.has(r.user_id)).map((r) => ({ ...lite(more.get(r.user_id)!), at: r.at }));
    v.invites = iv.filter((r) => more.has(r.user_id)).map((r) => lite(more.get(r.user_id)!));
    v.link = `/communities/${c.id}?join=${c.link}`;
    /* their friends already in (the Invite place leaves them out): one row per friend, by the primary key; a friend
       waiting to be deleted is named nowhere, here too */
    v.friendsIn = sql.all<{ name: string }>(
      'SELECT u.name FROM friends f JOIN community_members m ON m.community_id = ? AND m.user_id = f.friend_id JOIN users u ON u.id = f.friend_id WHERE f.user_id = ? AND u.delete_at = 0', c.id, user!.id,
    ).map((r) => r.name);
  }
  if (me?.role === 'owner' && c.renamed) v.renameAt = c.renamed + RENAME_MS;
  if (staff && c.hidden) v.hidden = true;
  return v;
}

function mine(sql: Sql, u: UserRow, now: number): MyCommunity {
  const m = memberRow(sql, u.id);
  const c = m ? byId(sql, m.community_id) : undefined;
  const inv = sql.all<CRow & { by_id: number | null }>('SELECT c.*, i.by_id FROM community_invites i JOIN communities c ON c.id = i.community_id WHERE i.user_id = ? AND c.disbanded = 0 AND c.hidden = 0 ORDER BY i.at DESC', u.id);
  const by = usersByIds(sql, inv.map((r) => r.by_id).filter((x): x is number => x !== null));
  const invHidden = inv.length ? hiddenCounts(sql) : new Map<number, number>();
  const left = sql.get<{ at: number }>('SELECT at FROM community_left WHERE user_id = ?', u.id);
  const why = makeCheck(u, sql, now);
  return {
    community: c ? liteOf(c, activeOf(sql, c, now), hiddenIn(sql, c.id).length) : null,
    role: c && m ? m.role : null,
    /* (an invite's card: its 7-day count as stored, or counted now if it has none yet; its size as the list shows it) */
    invites: inv.map((r) => ({ ...liteOf(r, r.active_at ? r.active : activeOf(sql, r, now), invHidden.get(r.id) ?? 0), by: r.by_id !== null ? by.get(r.by_id)?.name ?? null : null })),
    asks: sql.all<{ community_id: number }>('SELECT r.community_id FROM community_requests r JOIN communities c ON c.id = r.community_id AND c.disbanded = 0 WHERE r.user_id = ?', u.id).map((r) => r.community_id),
    cooldown: left && now - left.at < LEAVE_COOLDOWN_MS ? left.at + LEAVE_COOLDOWN_MS : 0,
    canCreate: !why,
    ...(why ? { why } : {}),
  };
}

function list(sql: Sql, url: URL, now: number): CommunityList {
  const q = cleanName(url.searchParams.get('q')).slice(0, 24);
  const sort = url.searchParams.get('sort') === 'new' ? 'new' : url.searchParams.get('sort') === 'size' ? 'size' : 'active';
  const lang = COMMUNITY_LANGS.includes(url.searchParams.get('lang') as CommunityLang) ? url.searchParams.get('lang')! : '';
  const region = COMMUNITY_REGIONS.includes(url.searchParams.get('region') as CommunityRegion) ? url.searchParams.get('region')! : '';
  const page = Math.max(1, Math.min(200, Math.floor(Number(url.searchParams.get('page')) || 1)));
  const key = `${q.toLowerCase()}|${sort}|${lang}|${region}|${page}`;
  const hit = listCache.get(key);
  if (hit && now - hit.at < 60_000) return hit.v;
  const where = ['c.disbanded = 0', 'c.hidden = 0', 'c.members > 0'];
  const args: unknown[] = [];
  if (q.length >= 2) {
    /* (a search of marks alone, "__" or "%%", finds nothing rather than everything) */
    if (!nameKey(q)) return { rows: [], total: 0, page, per: LIST_PER };
    where.push("(c.name_key LIKE ? ESCAPE '\\' OR c.tag_key = ?)");
    args.push(`%${nameKey(q).replace(/[\\%_]/g, (x) => `\\${x}`)}%`, nameKey(q));
  }
  if (lang) (where.push('c.lang = ?'), args.push(lang));
  if (region) (where.push('c.region = ?'), args.push(region));
  const w = where.join(' AND ');
  /* the total once a minute per search and filters (not per page): one pass over the live communities' index */
  const tkey = `${q.toLowerCase()}|${lang}|${region}`;
  let th = totalCache.get(tkey);
  if (!th || now - th.at >= 60_000) {
    th = { at: now, n: sql.get<{ n: number }>(`SELECT COUNT(*) n FROM communities c WHERE ${w}`, ...args)?.n ?? 0 };
    if (totalCache.size > 200) totalCache.clear();
    totalCache.set(tkey, th);
  }
  const total = th.n;
  /* each sort by stored numbers on its own index (communities_active, _size, _new): members are never counted here */
  const order =
    sort === 'new' ? 'c.created DESC'
    : sort === 'size' ? 'c.members DESC, c.created DESC'
    /* real activity first: members on in the last 7 days (stored, ACTIVE_MS), then size */
    : 'c.active DESC, c.members DESC, c.created DESC';
  /* the page from stored numbers alone. A card on it never counted yet is counted now within LIST_COUNT_BUDGET member
     rows (a 10,000-member one waits for the step), and the page read again so the Active order holds its numbers */
  const pageSql = `SELECT c.* FROM communities c WHERE ${w} ORDER BY ${order} LIMIT ${LIST_PER} OFFSET ${(page - 1) * LIST_PER}`;
  let left = LIST_COUNT_BUDGET;
  const countShown = (rs: CRow[]) => {
    let n = 0;
    for (const r of rs.filter((x) => !x.active_at).sort((x, y) => x.members - y.members)) {
      const cost = Math.max(1, r.members);
      if (cost > left) break;
      left -= cost;
      r.active = refreshActive(sql, r.id, now);
      r.active_at = now;
      n++;
    }
    return n;
  };
  let rows = sql.all<CRow>(pageSql, ...args);
  if (rows.some((r) => !r.active_at) && countShown(rows) && sort === 'active') countShown((rows = sql.all<CRow>(pageSql, ...args)));
  const hc = hiddenCounts(sql);
  const v: CommunityList = { rows: rows.map((r) => liteOf(r, r.active, hc.get(r.id) ?? 0)), total, page, per: LIST_PER };
  if (listCache.size > 200) listCache.clear();
  listCache.set(key, { at: now, v });
  return v;
}

const NAME_HOLD_MS = 90 * 86_400_000;
function holdName(sql: Sql, cid: number, oldKey: string, newKey: string, now: number) {
  sql.run('DELETE FROM community_names WHERE community_id = ? AND (name_key = ? OR until <= ?)', cid, newKey, now);
  sql.run('INSERT INTO community_names (name_key, community_id, until) VALUES (?, ?, ?) ON CONFLICT(name_key) DO UPDATE SET community_id = excluded.community_id, until = excluded.until', oldKey, cid, now + NAME_HOLD_MS);
}
/* the fields a create or an edit sends, checked; a refusal's code, or the clean values */
function fields(sql: Sql, b: Record<string, any>, u: UserRow, c: CRow | null, now: number): [ServerCode, LineParams?] | Partial<CRow> {
  const out: Partial<CRow> = {};
  const has = (k: string) => !c || b[k] !== undefined;
  if (has('name') || has('tag')) {
    const name = has('name') ? cleanName(b.name) : c!.name;
    const tag = has('tag') ? cleanTag(b.tag) : c!.tag;
    const changed = !c || name !== c.name || tag !== c.tag;
    if (changed) {
      if (c && c.renamed && now - c.renamed < RENAME_MS) return ['community.renameSoon', { n: daysLeft(RENAME_MS - (now - c.renamed)) }];
      const np = nameProblem(name);
      if (np) return [np === 'name' ? 'community.name' : 'community.nameWord'];
      const tp = classicGameblem(tag);
      if (tp) return [tp === 'tag' ? 'community.tag' : 'community.tagWord'];
      const nk = nameKey(name), tk = nameKey(tag);
      /* one key space with clans and teams (groupNames.ts): another community's name, tag or old name held, a live
         clan's or one held for a clan, a live team's name and tag unless you captain that team */
      const self = { kind: 'community' as const, id: c?.id ?? 0 };
      if ((!c || nk !== c.name_key) && keyTaken(sql, { kind: 'name', key: nk, self, leader: u.id, now })) return ['community.nameTaken'];
      if ((!c || tk !== c.tag_key) && keyTaken(sql, { kind: 'tag', key: tk, lc: tag.toLowerCase(), self, leader: u.id, now })) return ['community.tagTaken'];
      Object.assign(out, { name, tag, name_key: nk, tag_key: tk }, c ? { renamed: now } : {});
    }
  }
  if (has('about')) {
    const about = cleanAbout(b.about);
    const ap = aboutProblem(about);
    if (ap) return ap === 'about' ? ['community.about', { max: ABOUT_MAX }] : ap === 'aboutLink' ? ['community.aboutLink'] : ['community.nameWord'];
    out.about = about;
  }
  if (has('mode')) {
    if (!isJoinMode(b.mode)) return ['community.bad'];
    out.mode = b.mode;
  }
  if (has('lang')) out.lang = COMMUNITY_LANGS.includes(b.lang) ? b.lang : 'other';
  if (has('region')) out.region = COMMUNITY_REGIONS.includes(b.region) ? b.region : 'any';
  if (has('emblem')) {
    const e = (b.emblem ?? {}) as { color?: unknown; flair?: unknown };
    if (typeof e.color !== 'string' || !TEAM_COLOR_BY_ID[e.color]) return ['community.emblem'];
    const flair = e.flair === null || e.flair === undefined || e.flair === '' ? null : String(e.flair);
    if (flair !== null) {
      const owned = !!FLAIR_BY_ID[flair] && (
        !!sql.get('SELECT 1 FROM flairs WHERE user_id = ? AND flair = ?', u.id, flair)
        || !!sql.get('SELECT 1 FROM owned_items WHERE user_id = ? AND item_id = ?', u.id, `flair.${flair}`)
        || (flair === 'plus' && isPlus(u))
        /* (already on it: an edit keeps the emblem it has) */
        || (!!c && c.flair === flair));
      if (!owned) return ['community.emblem'];
    }
    out.color = e.color;
    out.flair = flair;
  }
  return out;
}

export async function communitiesRoute(ctx0: CommunityCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  if (!COMMUNITIES_ON) return null;
  const isAdminPath = false;
  if (path !== '/api/communities' && !path.startsWith('/api/communities/')) return null;
  let ctx = ctx0;
  const { db } = ctx;
  const sql = db.sql;
  const now = Date.now();
  const method = req.method;
  let b: Record<string, any> = {};
  if (method === 'POST') {
    /* read in pieces up to the cap (readCapped.ts): an oversized body is refused without sitting in memory whole */
    let text = '';
    try {
      text = await readCapped(req, 4000, () => new Error('too large'));
    } catch {
      return json(413, { error: 'Too large.' });
    }
    try {
      b = JSON.parse(text || '{}') ?? {};
      if (typeof b !== 'object' || Array.isArray(b)) b = {};
    } catch {
      b = {};
    }
    /* the account as it is now: a deletion, ban or age answer may have run during the await */
    if (ctx.user) {
      const fresh = db.userById(ctx.user.id);
      if (!fresh || pendingDelete(fresh)) return no(401, 'community.signIn');
      if (isBanned(fresh)) return no(403, 'community.banned');
      ctx = { ...ctx, user: fresh };
    }
  }
  const user = ctx.user;
  /* (from here to each write, no await: one request at a time in World, so a check and its write can't be split) */
  /* a disbanded community's rows still to go: one bounded step at most every CLEAN_GAP_MS */
  fillKeys(sql);
  cleanStep(sql, now);
  keySweep(sql, now);

  

  /* the posts (communityPosts.ts, while COMMUNITY_HOME_ON): nothing else answers these paths */
  const po = /^\/api\/communities\/(\d{1,15})\/posts(?:\/(\d{1,15})\/(reply|replies|react|pin|delete|report))?$/.exec(path);
  const kidMark = !!po && !user && method === 'GET' && KID_LIMITS_LIVE && AGE_ASKED && /(?:^|;\s*)tb_age=/.test(req.headers.get('cookie') ?? '') && (await ageMarkOf(sql, req.headers, now)) === KID_BAND;
  if (po) return postsRoute(kidMark ? { ...ctx, kidMark } : ctx, method, { cid: Number(po[1]), post: po[2] ? Number(po[2]) : undefined, act: po[3] as 'reply' | undefined }, b, url, now);

  /* the chat (communityChat.ts): its open check answers from memory, before any read of the community */
  const ch = /^\/api\/communities\/(\d{1,15})\/(chat|mute)(?:\/(?:(\d{1,15})\/(report|remove)|(by)))?$/.exec(path);
  if (ch) {
    if (ch[2] === 'mute' && (ch[3] || ch[5])) return null;
    const cid = Number(ch[1]);
    const p = { cid, kind: ch[5] ? 'by' as const : ch[2] as 'chat' | 'mute', line: ch[3] ? Number(ch[3]) : undefined, act: ch[4] as 'report' | 'remove' | undefined };
    return chatRoute(ctx, method, p, b, url, now);
  }

  if (path === '/api/communities' && method === 'GET') {
    if (limited(`clist:${user?.id ?? networkOf(ctx.ip)}`, limit('communities.clist.count'), limit('communities.clist.ms'))) return no(429, 'community.slow');
    return json(200, list(sql, url, now));
  }
  if (path === '/api/communities/tags' && method === 'GET') {
    const names = String(url.searchParams.get('names') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50);
    /* counted by names asked, not calls, so a name list can't be read for tags in bulk: so many a minute and a day for
       one account (or one network signed out), and a day for one network signed out, so a shared address doesn't
       stop tags for its players (a Players page is 50, a profile 1) */
    const who = user?.id ?? `n${networkOf(ctx.ip)}`;
    if (spend(`ctags:${who}`, names.length, limit('communities.ctags.count'), 60_000) || spend(`ctagsd:${who}`, names.length, limit('communities.ctagsd.count'), DAY) || (!user && spend(`ctagsn:${networkOf(ctx.ip)}`, names.length, limit('communities.ctagsn.count'), DAY))) return no(429, 'community.slow');
    const us = names.length ? chunkedAll<UserRow>(sql, names, (q) => `SELECT * FROM users WHERE name IN ${q}`) : [];
    const viewer = user?.id ?? 0;
    const blocked = user && us.length ? blockedAmong(sql, user.id, us.filter((u) => u.id !== viewer).map((u) => u.name)) : new Set<string>();
    const shown = us.filter((u) => !profileHidden(u) && (u.id === viewer || (groupsShown(settingsOf(u)) && !blocked.has(u.name))));
    const tags = communityTagsOf(sql, shown.map((u) => u.id));
    const mineIn = user ? memberRow(sql, user.id)?.community_id : undefined;
    let staff: boolean | undefined;
    const out: Record<string, CommunityTag> = {};
    for (const u of shown) {
      const t = tags.get(u.id);
      if (!t) continue;
      if (t.mode === 'invite' && u.id !== viewer && t.id !== mineIn && !(staff ??= !!user && can(sql, user, 'moderate'))) continue;
      out[u.name] = { id: t.id, tag: t.tag, name: t.name, color: t.color };
    }
    return json(200, { tags: out });
  }
  if (path === '/api/communities/mine' && method === 'GET') {
    if (!user) return json(200, { community: null, role: null, invites: [], asks: [], cooldown: 0, canCreate: false } satisfies MyCommunity);
    return json(200, mine(sql, user, now));
  }
  if (path === '/api/communities' && method === 'POST') {
    if (!user) return no(401, 'community.signIn');
    const why = makeCheck(user, sql, now);
    if (why === 'kid') return no(403, 'community.kid');
    if (why === 'answer') return no(403, 'community.ageAsk');
    if (why === 'member') return no(400, 'community.member');
    if (isMuted(user)) return no(403, 'community.muted');
    if (why) return no(403, 'community.young', { level: CREATE_LEVEL });
    const f = fields(sql, { mode: 'open', lang: 'en', region: 'any', about: '', ...b }, user, null, now);
    if (Array.isArray(f)) return no(400, f[0], f[1]);
    if (limited(`cmake:${user.id}`, limit('communities.cmake.count'), DAY) || limited(`cmake-net:${networkOf(ctx.ip)}`, limit('communities.cmake-net.count'), DAY)) return no(429, 'community.made', { max: 2 });
    const id = sql.run(
      'INSERT INTO communities (id, name, name_key, tag, tag_key, about, mode, lang, region, color, flair, owner_id, members, link, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)',
      nextId(sql, 'communities'), f.name, f.name_key, f.tag, f.tag_key, f.about ?? '', f.mode, f.lang, f.region, f.color, f.flair ?? null, user.id, randomToken(8), now,
    ).lastId;
    addMember(sql, byId(sql, id)!, user, 'owner', now);
    /* (counted at once: a new one has its 7-day number from the start, one member) */
    refreshActive(sql, id, now);
    clearLists();
    return json(200, { id });
  }

  /* a community's address by its name (/community/<name>, shared/communityPath.ts): its id, by the unique name key; a hidden one only
     for its members and staff, as its page */
  if (path === '/api/communities/named' && method === 'GET') {
    if (limited(`cview:${user?.id ?? `n${networkOf(ctx.ip)}`}`, limit('communities.cview.count'), limit('communities.cview.ms')) || limited(`cviewn:${networkOf(ctx.ip)}`, limit('communities.cviewn.count'), limit('communities.cviewn.ms'))) return no(429, 'community.slow');
    const key = nameKey(String(url.searchParams.get('name') ?? '').slice(0, 40));
    /* (a renamed community's old name for NAME_HOLD_MS: its id, and the page puts the new address in the bar) */
    const hit = !key ? undefined : sql.get<{ id: number; hidden: number }>('SELECT id, hidden FROM communities WHERE name_key = ? AND disbanded = 0', key)
      ?? sql.get<{ id: number; hidden: number }>('SELECT c.id, c.hidden FROM community_names n JOIN communities c ON c.id = n.community_id WHERE n.name_key = ? AND n.until > ? AND c.disbanded = 0', key, now);
    if (!hit || (hit.hidden && !(user && (memberIn(sql, hit.id, user.id) || can(sql, user, 'moderate'))))) return no(404, 'community.notFound');
    return json(200, { id: hit.id });
  }
  const m = /^\/api\/communities\/(\d{1,15})(?:\/([a-z]+))?$/.exec(path);
  if (!m) return null;
  const c = byId(sql, Number(m[1]));
  const staff = !!user && can(sql, user, 'moderate');
  const me = user && c ? sql.get<MRow>('SELECT * FROM community_members WHERE community_id = ? AND user_id = ?', c.id, user.id) : undefined;
  /* a hidden one is there only for its members and staff */
  if (!c || (c.hidden && !me && !staff)) return no(404, 'community.notFound');
  const action = m[2] ?? '';
  if (!action) {
    if (method !== 'GET') return null;
    /* each read is a few statements and a pass over who is on: N a minute per account (or network), N per network */
    if (limited(`cview:${user?.id ?? `n${networkOf(ctx.ip)}`}`, limit('communities.cview.count.2'), limit('communities.cview.ms.2')) || limited(`cviewn:${networkOf(ctx.ip)}`, limit('communities.cviewn.count.2'), limit('communities.cviewn.ms.2'))) return no(429, 'community.slow');
    return json(200, { community: view(ctx, c, now) });
  }
  if (action === 'log' && method === 'GET' && COMMUNITY_HOME_ON) {
    if (!(me?.role === 'owner' || staff)) return no(403, 'community.role');
    if (limited(`clog:${user!.id}`, limit('communities.clog.count'), limit('communities.clog.ms'))) return no(429, 'community.slow');
    const rows = logPage(sql, c.id, Math.floor(Number(url.searchParams.get('before'))) || Number.MAX_SAFE_INTEGER);
    const page = rows.slice(0, LOG_PER);
    const who = usersByIds(sql, [...new Set(page.flatMap((r) => [r.by_id, r.target_id]).filter((x): x is number => !!x))]);
    /* (a hidden account, under 13 or waiting to be deleted, is named nowhere: not here, and its words are not shown) */
    const gone = (id: number | null) => !!id && (!who.has(id) || profileHidden(who.get(id)!));
    const nameOf = (id: number | null) => (id && !gone(id) && who.get(id)?.name) || null;
    return json(200, { entries: page.map((r) => ({ id: r.id, at: r.at, action: r.action, by: nameOf(r.by_id), who: nameOf(r.target_id), ref: r.ref, text: gone(r.target_id) ? '' : r.detail })), ...(rows.length > LOG_PER ? { next: page[page.length - 1].id } : {}) });
  }
  if (action === 'members' && method === 'GET') {
    /* an invite-only one's members: members and staff only (as the page) */
    if (c.mode === 'invite' && !me && !staff) return no(403, 'community.closed');
    if (limited(`cmem:${user?.id ?? `n${networkOf(ctx.ip)}`}`, limit('communities.cmem.count'), limit('communities.cmem.ms')) || limited(`cmemn:${networkOf(ctx.ip)}`, limit('communities.cmemn.count'), limit('communities.cmemn.ms'))) return no(429, 'community.slow');
    const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 24);
    const after = String(url.searchParams.get('after') ?? '').slice(0, 80);
    return json(200, memberPage(ctx, c, parsePage(url.searchParams.get('page')), after, q, now));
  }
  if (method !== 'POST') return null;
  if (!user) return no(401, 'community.signIn');
  if (limited(`cact:${user.id}`, limit('communities.cact.count'), limit('communities.cact.ms'))) return no(429, 'community.slow');
  /* `lists`: the write changed what a list card shows (members, name, tag, about, mode, emblem): the cached lists go */
  const ok = (lists = false) => {
    if (lists) clearLists();
    const fresh = byId(sql, c.id);
    return json(200, { community: fresh ? view(ctx, fresh, now) : null });
  };
  const allowed = (p: CommunityPower) => mayDo(me?.role, p);
  const target = () => {
    const u = db.userByName(String(b.name ?? '').trim());
    if (!u || profileHidden(u)) return null;
    return { u, m: sql.get<MRow>('SELECT * FROM community_members WHERE community_id = ? AND user_id = ?', c.id, u.id) };
  };

  switch (action) {
    case 'join': {
      if (me) return no(400, 'community.member');
      const block = joinBlock(sql, user, c, now);
      if (block) return no(block[0] === 'community.kid' || block[0] === 'community.ageAsk' ? 403 : 400, block[0], block[1]);
      const code = typeof b.code === 'string' ? b.code : '';
      const invited = !!sql.get('SELECT 1 FROM community_invites WHERE community_id = ? AND user_id = ?', c.id, user.id);
      if (code && code !== c.link) return no(400, 'community.link');
      if (code || invited || c.mode === 'open') {
        if (limited(`cjoin:${user.id}`, limit('communities.cjoin.count'), DAY)) return no(429, 'community.slow');
        const r = addMember(sql, c, user, 'member', now);
        if (r !== true) return joinNo(r);
        return ok(true);
      }
      if (c.mode === 'invite') return no(403, 'community.closed');
      if (sql.get('SELECT 1 FROM community_requests WHERE community_id = ? AND user_id = ?', c.id, user.id)) return ok();
      const declined = sql.get<{ until: number }>('SELECT until FROM community_declined WHERE community_id = ? AND user_id = ?', c.id, user.id);
      if (declined && declined.until > now) return no(400, 'community.declined', { n: daysLeft(declined.until - now) });
      if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM community_requests r JOIN communities c ON c.id = r.community_id AND c.disbanded = 0 WHERE r.user_id = ?', user.id)?.n ?? 0) >= ASKS_PER_PLAYER) return no(400, 'community.asks', { max: ASKS_PER_PLAYER });
      /* (at most REQUESTS_MAX rows by the primary key's prefix) */
      if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM community_requests WHERE community_id = ?', c.id)?.n ?? 0) >= REQUESTS_MAX) return no(400, 'community.requestsFull');
      if (limited(`cask:${user.id}`, limit('communities.cask.count'), DAY)) return no(429, 'community.slow');
      sql.run('INSERT INTO community_requests (community_id, user_id, at) VALUES (?, ?, ?)', c.id, user.id, now);
      return ok();
    }
    case 'cancel':
      sql.run('DELETE FROM community_requests WHERE community_id = ? AND user_id = ?', c.id, user.id);
      return ok();
    case 'reply': {
      if (!sql.get('SELECT 1 FROM community_invites WHERE community_id = ? AND user_id = ?', c.id, user.id)) return no(404, 'community.notFound');
      if (!b.accept) {
        sql.run('DELETE FROM community_invites WHERE community_id = ? AND user_id = ?', c.id, user.id);
        return ok();
      }
      const block = joinBlock(sql, user, c, now);
      if (block) return no(block[0] === 'community.kid' || block[0] === 'community.ageAsk' ? 403 : 400, block[0], block[1]);
      const r = addMember(sql, c, user, 'member', now);
      if (r !== true) return joinNo(r);
      return ok(true);
    }
    case 'leave': {
      if (!me) return no(400, 'community.notMember');
      if (me.role === 'owner' && c.members > 1) return no(400, 'community.ownerLeave');
      takeOut(sql, c, user.id, now, true);
      return ok(true);
    }
    case 'answer': {
      if (!allowed('answer')) return no(403, 'community.role');
      const x = target();
      if (!x || !sql.get('SELECT 1 FROM community_requests WHERE community_id = ? AND user_id = ?', c.id, x.u.id)) return no(404, 'community.noPlayer');
      if (!b.accept) {
        sql.run('DELETE FROM community_requests WHERE community_id = ? AND user_id = ?', c.id, x.u.id);
        sql.run('INSERT INTO community_declined (community_id, user_id, until) VALUES (?, ?, ?) ON CONFLICT(community_id, user_id) DO UPDATE SET until = excluded.until', c.id, x.u.id, now + DECLINED_MS);
        return ok();
      }
      const block = joinBlock(sql, x.u, c, now);
      if (block) {
        if (block[0] !== 'community.full') sql.run('DELETE FROM community_requests WHERE community_id = ? AND user_id = ?', c.id, x.u.id);
        return no(400, block[0] === 'community.full' ? 'community.full' : 'community.theyCant', block[0] === 'community.full' ? { max: COMMUNITY_MAX } : undefined);
      }
      const r = addMember(sql, c, x.u, 'member', now);
      if (r === 'full') return no(400, 'community.full', { max: COMMUNITY_MAX });
      if (r !== true) return no(400, 'community.theyCant');
      return ok(true);
    }
    case 'invite': {
      if (!allowed('invite')) return no(403, 'community.role');
      const x = target();
      if (!x || x.u.id === user.id) return no(404, 'community.noPlayer');
      if (x.m) return no(400, 'community.already');
      if (!isFriend(sql, user.id, x.u.id)) return no(403, 'community.friendsOnly');
      /* (under 13, in a community, or Who can invite me: Nobody, privacyChoices.ts: the same answer) */
      if (isKid(x.u) || choice(x.u, 'invitesFrom') === 'nobody' || memberRow(sql, x.u.id)) return no(400, 'community.theyCant');
      const xb = joinBlock(sql, x.u, c, now)?.[0];
      if (xb === 'community.ageAsk' || xb === 'community.blocked') return no(400, 'community.theyCant');
      if (sql.get('SELECT 1 FROM community_invites WHERE community_id = ? AND user_id = ?', c.id, x.u.id)) return ok();
      if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM community_invites WHERE community_id = ?', c.id)?.n ?? 0) >= INVITES_MAX) return no(400, 'community.invitesFull', { max: INVITES_MAX });
      if (limited(`cinv:${user.id}`, limit('communities.cinv.count'), DAY) || limited(`cinv1:${c.id}:${x.u.id}`, limit('communities.cinv1.count'), DAY)) return no(429, 'community.slow');
      sql.run('INSERT INTO community_invites (community_id, user_id, by_id, at) VALUES (?, ?, ?, ?)', c.id, x.u.id, user.id, now);
      return ok();
    }
    case 'uninvite': {
      if (!allowed('invite')) return no(403, 'community.role');
      const x = target();
      if (x) sql.run('DELETE FROM community_invites WHERE community_id = ? AND user_id = ?', c.id, x.u.id);
      return ok();
    }
    case 'remove': {
      const x = target();
      if (!x || !x.m) return no(404, 'community.notMember');
      if (x.u.id === user.id || x.m.role === 'owner') return no(403, 'community.role');
      if (!allowed(x.m.role === 'officer' ? 'removeOfficer' : 'remove')) return no(403, 'community.role');
      takeOut(sql, c, x.u.id, now, false);
      sql.run('INSERT INTO community_removed (community_id, user_id, until) VALUES (?, ?, ?) ON CONFLICT(community_id, user_id) DO UPDATE SET until = excluded.until', c.id, x.u.id, now + REMOVED_MS);
      return ok(true);
    }
    case 'role': {
      if (!allowed('officers')) return no(403, 'community.role');
      const x = target();
      if (!x || !x.m || x.m.role === 'owner') return no(404, 'community.notMember');
      const role = b.role === 'officer' ? 'officer' : b.role === 'member' ? 'member' : null;
      if (!role) return no(400, 'community.bad');
      /* officers: 5 plus one per 100 members, up to 50 (counted by the list index: at most that many rows) */
      const cap = officersMax(c.members);
      if (role === 'officer' && x.m.role !== 'officer' && (sql.get<{ n: number }>("SELECT COUNT(*) n FROM community_members WHERE community_id = ? AND role = 'officer'", c.id)?.n ?? 0) >= cap) {
        return no(400, 'community.officersFull', { max: cap });
      }
      sql.run('UPDATE community_members SET role = ? WHERE community_id = ? AND user_id = ?', role, c.id, x.u.id);
      /* an officer made a member no longer sees the link: a new one */
      if (x.m.role === 'officer' && role === 'member') newLink(sql, c.id);
      return ok();
    }
    case 'owner': {
      if (!allowed('transfer')) return no(403, 'community.role');
      const x = target();
      if (!x || !x.m || x.u.id === user.id) return no(404, 'community.notMember');
      if (!canOwn(x.u)) return no(400, 'community.theyCant');
      if (sharesWithLed(sql, { kind: 'community', id: c.id }, user.id, { name: c.name_key, tag: c.tag_key, lc: c.tag.toLowerCase() })) return no(400, 'community.sharedKey');
      sql.run("UPDATE community_members SET role = 'officer' WHERE community_id = ? AND user_id = ?", c.id, user.id);
      sql.run("UPDATE community_members SET role = 'owner' WHERE community_id = ? AND user_id = ?", c.id, x.u.id);
      sql.run('UPDATE communities SET owner_id = ? WHERE id = ?', x.u.id, c.id);
      chatOwnerUnmuted(sql, c.id, x.u.id);
      return ok();
    }
    case 'edit': {
      if (!allowed('edit')) return no(403, 'community.role');
      if ((b.name !== undefined || b.tag !== undefined || b.about !== undefined) && isMuted(user)) return no(403, 'community.muted');
      const f = fields(sql, b, user, c, now);
      if (Array.isArray(f)) return no(400, f[0], f[1]);
      const keys = Object.keys(f) as (keyof CRow)[];
      if (keys.length) sql.run(`UPDATE communities SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => f[k] ?? null), c.id);
      if (f.name_key && c.name_key && f.name_key !== c.name_key) holdName(sql, c.id, c.name_key, f.name_key, now);
      if (f.tag_key && c.tag_key && f.tag_key !== c.tag_key) holdName(sql, c.id, `t:${c.tag_key}`, `t:${f.tag_key}`, now);
      return ok(keys.length > 0);
    }
    case 'slow': {
      /* the chat's slow mode: officers pick a step; never under the size's floor */
      if (!allowed('answer')) return no(403, 'community.role');
      const sec = Math.floor(Number(b.seconds));
      if (!SLOW_STEPS.includes(sec as never) || sec < slowFloor(c.members)) return no(400, 'community.bad');
      sql.run('UPDATE communities SET slow = ? WHERE id = ?', sec, c.id);
      chatSlowChanged(sql, c.id);
      return ok();
    }
    case 'link': {
      if (!allowed('link')) return no(403, 'community.role');
      if (limited(`clink:${c.id}`, limit('communities.clink.count'), limit('communities.clink.ms'))) return no(429, 'community.slow');
      sql.run('UPDATE communities SET link = ? WHERE id = ?', randomToken(8), c.id);
      return ok();
    }
    case 'disband': {
      if (!allowed('disband')) return no(403, 'community.role');
      disband(sql, c.id);
      return ok(true);
    }
    case 'report': {
      if (me?.role === 'owner') return no(400, 'community.reportOwn');
      if (limited(`report:${user.id}`, limit('communities.report.count'), limit('communities.report.ms'))) return no(429, 'community.slow');
      const owner = c.owner_id !== null ? sql.get<{ id: number; name: string }>('SELECT id, name FROM users WHERE id = ?', c.owner_id) : undefined;
      sql.run(
        /* one open report per reporter; after staff resolved it, a new one opens it again with what the page says now */
        `INSERT INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'community')
         ON CONFLICT(message_id, reporter_id) DO UPDATE SET sender_id = excluded.sender_id, sender = excluded.sender, body = excluded.body, reason = excluded.reason, at = excluded.at, resolved = 0
         WHERE message_reports.resolved != 0`,
        communityReportId(c.id), user.id, user.name, owner?.id ?? 0, owner?.name ?? '', `${c.name} [${c.tag}]: ${c.about}`.slice(0, 300), c.created, String(b.reason ?? '').slice(0, 200), now,
      );
      return json(200, { ok: true });
    }
  }
  return null;
}

/* ---------- staff ---------- */

