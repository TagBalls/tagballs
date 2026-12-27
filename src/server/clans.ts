import { limit } from './limits';
import { avatarOfRow } from '../shared/avatars';
import type { Db, Sql, UserRow } from './db';
import { nextId } from './ids';
import { IN_JSON, chunkedAll, jsonList } from './sqlChunks';
import { atomic } from './sqlAtomic';
import { limited, randomToken } from './auth';
import { isPlus } from './store';
import { ageUnanswered, isKid, pendingDelete, profileHidden } from './privacy';
import { isBanned, isMuted } from './moderation';
import { can } from './staff';
import { onlineIds, presenceOfUsers, type PresenceRoom } from './social';
import { HIDE_MASK, blockedAmong, mayShowFriend } from './friendsShown';
import { keyTaken, sharesWithLed } from './groupNames';
import { levelForXp } from '../shared/protocol';
import { TEAM_COLOR_BY_ID } from '../shared/teams';
import { networkOf } from '../shared/network';
import { readCapped } from './readCapped';
import { parsePage, pageOf } from '../shared/paging';
import type { SocialUser } from '../shared/social';
import {
  ABOUT_MAX, ASKS_PER_PLAYER, CLANS_ON, CLAN_MAX, CLAN_TEAMS_MAX, CREATE_AGE_MS, CREATE_LEVEL, DECLINED_MS, INVITES_MAX, LEAVE_COOLDOWN_MS, LINK_JOINS_PER_HOUR, LIST_PER, MEMBERS_PER,
  NAME_HOLD_MS, OFFICER_REMOVES_PER_DAY, RANK, REMOVED_MS, RENAME_MS, REQUESTS_MAX, aboutProblem, clanHref, clanNameProblem, cleanAbout, cleanName, cleanTag, isClanMode, mayDo, nameKey,
  officersMax, slugKey, classicGameblem, CREATES_PER_DAY, INVITES_PER_DAY,
  type ClanList, type ClanLite, type ClanMember, type ClanMemberPage, type ClanMode, type ClanPower, type ClanRole, type ClanTag, type ClanTeam, type ClanView, type MyClan,
} from '../shared/clans';

const DAY = 86_400_000;
import { clanReportId } from './reportIds';

interface CRow {
  id: number;
  name: string;
  name_key: string | null;
  tag: string;
  tag_key: string | null;
  about: string;
  mode: ClanMode;
  owner_id: number | null;
  members: number;
  link: string;
  created: number;
  renamed: number;
  disbanded: number;
  active: number;
  active_at: number;
}
interface MRow {
  clan_id: number;
  user_id: number;
  role: ClanRole;
  pos: number;
  name_key: string;
  joined: number;
}

export function clansSchema(sql: Sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS clans (id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT UNIQUE, tag TEXT NOT NULL, tag_key TEXT UNIQUE, about TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL,
     owner_id INTEGER, members INTEGER NOT NULL DEFAULT 0, link TEXT NOT NULL, created INTEGER NOT NULL, renamed INTEGER NOT NULL DEFAULT 0, disbanded INTEGER NOT NULL DEFAULT 0,
     active INTEGER NOT NULL DEFAULT 0, active_at INTEGER NOT NULL DEFAULT 0)`,
  );
  sql.exec('CREATE INDEX IF NOT EXISTS clans_list ON clans(disbanded, members, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS clans_owner ON clans(owner_id) WHERE owner_id IS NOT NULL');
  sql.exec('CREATE TABLE IF NOT EXISTS clan_members (clan_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL, pos INTEGER NOT NULL, name_key TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (clan_id, user_id))');
  /* one clan per account, kept by the database itself */
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS clan_members_user ON clan_members(user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_members_list ON clan_members(clan_id, pos, name_key, user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_members_joined ON clan_members(clan_id, joined, user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS clan_requests (clan_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (clan_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_requests_user ON clan_requests(user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_requests_at ON clan_requests(clan_id, at)');
  sql.exec('CREATE TABLE IF NOT EXISTS clan_invites (clan_id INTEGER NOT NULL, user_id INTEGER NOT NULL, by_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY (clan_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_invites_user ON clan_invites(user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_invites_by ON clan_invites(by_id) WHERE by_id IS NOT NULL');
  sql.exec('CREATE TABLE IF NOT EXISTS clan_left (user_id INTEGER PRIMARY KEY, clan_id INTEGER NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS clan_removed (clan_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (clan_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_removed_user ON clan_removed(user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS clan_declined (clan_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (clan_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_declined_user ON clan_declined(user_id)');
  /* a team in a clan (one clan a team), who put it there */
  sql.exec('CREATE TABLE IF NOT EXISTS clan_teams (team_id INTEGER PRIMARY KEY, clan_id INTEGER NOT NULL, by_id INTEGER, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_teams_clan ON clan_teams(clan_id, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_teams_by ON clan_teams(by_id) WHERE by_id IS NOT NULL');
  /* old names and tags held NAME_HOLD_MS ('n:<key>' a name, 't:<key>' a tag), and the clan they were */
  sql.exec('CREATE TABLE IF NOT EXISTS clan_names (key TEXT PRIMARY KEY, clan_id INTEGER NOT NULL, until INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_names_until ON clan_names(until)');
  /* the limits that must outlast a restart (countHit): one row per kind and account or clan, gone once its window ends */
  sql.exec('CREATE TABLE IF NOT EXISTS clan_limits (kind TEXT NOT NULL, user_id INTEGER NOT NULL DEFAULT 0, clan_id INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (kind, user_id, clan_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_limits_until ON clan_limits(until)');
  sql.exec('DROP INDEX IF EXISTS clan_limits_user');
  sql.exec('CREATE INDEX IF NOT EXISTS clan_limits_by_user ON clan_limits(user_id)');
}

function countHit(sql: Sql, kind: 'make' | 'remove' | 'link' | 'invite', ids: { user?: number; clan?: number }, max: number, ms: number, now: number): boolean {
  sql.run('DELETE FROM clan_limits WHERE rowid IN (SELECT rowid FROM clan_limits WHERE until <= ? ORDER BY until LIMIT 50)', now);
  const uid = ids.user ?? 0, cid = ids.clan ?? 0;
  const r = sql.get<{ n: number; until: number }>('SELECT n, until FROM clan_limits WHERE kind = ? AND user_id = ? AND clan_id = ?', kind, uid, cid);
  if (r && r.until > now && r.n >= max) return true;
  if (r && r.until > now) sql.run('UPDATE clan_limits SET n = n + 1 WHERE kind = ? AND user_id = ? AND clan_id = ?', kind, uid, cid);
  else sql.run('INSERT INTO clan_limits (kind, user_id, clan_id, n, until) VALUES (?, ?, ?, 1, ?) ON CONFLICT(kind, user_id, clan_id) DO UPDATE SET n = 1, until = excluded.until', kind, uid, cid, now + ms);
  return false;
}

/* the name a member is listed by: the shown name, lower case */
const memberKey = (u: { name: string; display_name: string | null }) => (u.display_name || u.name).toLowerCase();
export function clanNameChanged(sql: Sql, userId: number) {
  const u = sql.get<{ name: string; display_name: string | null }>('SELECT name, display_name FROM users WHERE id = ?', userId);
  if (u) sql.run('UPDATE clan_members SET name_key = ? WHERE user_id = ?', memberKey(u), userId);
}

/* ---------- reads ---------- */

const byId = (sql: Sql, id: number) => sql.get<CRow>('SELECT * FROM clans WHERE id = ? AND disbanded = 0', id);
const memberRow = (sql: Sql, userId: number) => sql.get<MRow>('SELECT * FROM clan_members WHERE user_id = ?', userId);
const memberIn = (sql: Sql, cid: number, userId: number) => sql.get<MRow>('SELECT * FROM clan_members WHERE clan_id = ? AND user_id = ?', cid, userId);
const usersByIds = (sql: Sql, ids: number[]) => new Map(ids.length ? chunkedAll<UserRow>(sql, ids, (q) => `SELECT * FROM users WHERE id IN ${q}`).map((u) => [u.id, u]) : []);
const isFriend = (sql: Sql, a: number, b: number) => !!sql.get('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?', a, b);
/* members waiting to be deleted: from the accounts' side (users_delete_at, the few waiting), each by the primary key */
const pendingIn = (sql: Sql, cid: number) =>
  sql.get<{ n: number }>('SELECT COUNT(*) n FROM users u CROSS JOIN clan_members m WHERE u.delete_at > 0 AND m.clan_id = ? AND m.user_id = u.id', cid)?.n ?? 0;
const teamCount = (sql: Sql, cid: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM clan_teams WHERE clan_id = ?', cid)?.n ?? 0;

const lite = (u: UserRow): SocialUser => ({
  name: u.name,
  displayName: u.display_name || null,
  flair: u.flair === 'plus' && !isPlus(u) ? null : u.flair,
  level: levelForXp(u.xp),
  plus: isPlus(u) || undefined,
  av: avatarOfRow(u),
});
const liteOf = (sql: Sql, c: CRow, pending = 0, teams = teamCount(sql, c.id)): ClanLite => ({
  id: c.id, name: c.name, tag: c.tag, about: c.about, mode: c.mode, members: Math.max(0, c.members - pending), active: c.active, teams, created: c.created,
});

const ACTIVE_MS = 600_000;
function refreshActive(sql: Sql, c: CRow, now: number, force = false) {
  if (!force && now - c.active_at < ACTIVE_MS) return;
  const n = sql.get<{ n: number }>(
    `SELECT COUNT(*) n FROM clan_members m JOIN last_seen s ON s.user_id = m.user_id JOIN users u ON u.id = m.user_id WHERE m.clan_id = ? AND s.at > ? AND u.delete_at = 0
     AND NOT EXISTS (SELECT 1 FROM friend_hide h WHERE h.id = m.user_id AND (h.why & ?) != 0)`,
    c.id, Math.floor(now - 7 * DAY), HIDE_MASK,
  )?.n ?? 0;
  sql.run('UPDATE clans SET active = ?, active_at = ? WHERE id = ?', n, now, c.id);
  c.active = n;
  c.active_at = now;
}

/* the [TAG] beside each of these accounts (their live clan); one statement per 90 ids */
function clanTagsOf(sql: Sql, userIds: number[]): Map<number, ClanTag> {
  if (!CLANS_ON || !userIds.length) return new Map();
  const rows = chunkedAll<{ user_id: number; tag: string; name: string }>(
    sql, userIds, (q) => `SELECT m.user_id, c.tag, c.name FROM clan_members m JOIN clans c ON c.id = m.clan_id WHERE m.user_id IN ${q} AND c.disbanded = 0`,
  );
  return new Map(rows.map((r) => [r.user_id, { tag: r.tag, name: r.name }]));
}

/* ---------- changes every path shares ---------- */

const newLink = (sql: Sql, id: number) => sql.run('UPDATE clans SET link = ? WHERE id = ?', randomToken(8), id);
const canOwn = (u: UserRow | undefined) => !!u && !isBanned(u) && !isMuted(u) && !pendingDelete(u) && !isKid(u);
const canInherit = (u: UserRow | undefined) => !!u && !isBanned(u) && !pendingDelete(u) && !isKid(u);

function dropInvitesBy(sql: Sql, userId: number, cid?: number) {
  if (cid === undefined) sql.run('DELETE FROM clan_invites WHERE by_id = ?', userId);
  else sql.run('DELETE FROM clan_invites WHERE by_id = ? AND clan_id = ?', userId, cid);
}
const SENDER_OK = 'JOIN clan_members m ON m.clan_id = i.clan_id AND m.user_id = i.by_id AND m.pos < 2 JOIN users s ON s.id = i.by_id AND COALESCE(s.banned_until, 0) <= ? AND COALESCE(s.delete_at, 0) = 0';
const inviteLive = (sql: Sql, cid: number, userId: number) =>
  !!sql.get(`SELECT 1 FROM clan_invites i ${SENDER_OK} WHERE i.clan_id = ? AND i.user_id = ?`, Date.now(), cid, userId);

/* the member row and the stored count in one transaction; the count moves only while under CLAN_MAX */
function addMember(sql: Sql, c: CRow, user: UserRow, role: ClanRole, now: number): true | 'gone' | 'full' | 'member' {
  const st: { why: 'gone' | 'full' | null } = { why: null };
  try {
    atomic(sql, () => {
      if (!sql.run('UPDATE clans SET members = members + 1 WHERE id = ? AND disbanded = 0 AND members < ?', c.id, CLAN_MAX).changes) {
        st.why = 'full';
        throw new Error('full');
      }
      const r = sql.run(
        'INSERT INTO clan_members (clan_id, user_id, role, pos, name_key, joined) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND delete_at = 0)',
        c.id, user.id, role, RANK[role], memberKey(user), now, user.id,
      );
      if (!r.changes) {
        st.why = 'gone';
        throw new Error('gone');
      }
    });
  } catch (e) {
    if (st.why) return st.why;
    if (/UNIQUE constraint/i.test(String((e as Error)?.message))) return 'member';
    throw e;
  }
  /* their other asks and invites are done with: one clan at a time */
  sql.run('DELETE FROM clan_requests WHERE user_id = ?', user.id);
  sql.run('DELETE FROM clan_invites WHERE user_id = ?', user.id);
  dropOnline(c.id);
  return true;
}

const noteLeft = (sql: Sql, userId: number, cid: number, now: number) =>
  sql.run('INSERT INTO clan_left (user_id, clan_id, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET clan_id = excluded.clan_id, at = excluded.at', userId, cid, now);

function takeOut(sql: Sql, c: CRow, userId: number, now: number, cool: boolean) {
  const m = memberIn(sql, c.id, userId);
  if (!m) return;
  const left = atomic(sql, () => {
    if (!sql.run('DELETE FROM clan_members WHERE clan_id = ? AND user_id = ?', c.id, userId).changes) return null;
    sql.run('UPDATE clans SET members = members - 1 WHERE id = ? AND members > 0', c.id);
    sql.run('DELETE FROM clan_teams WHERE clan_id = ? AND team_id IN (SELECT team_id FROM team_members WHERE user_id = ?)', c.id, userId);
    return sql.get<{ members: number }>('SELECT members FROM clans WHERE id = ?', c.id)?.members ?? 0;
  });
  if (left === null) return;
  dropOnline(c.id);
  if (cool) noteLeft(sql, userId, c.id, now);
  if (m.role !== 'member') dropInvitesBy(sql, userId, c.id);
  if (!left) return disband(sql, c, now);
  if (m.role !== 'member') newLink(sql, c.id);
  if (m.role === 'owner') {
    const next = successor(sql, c.id);
    if (!next) return disband(sql, c, now);
    sql.run("UPDATE clan_members SET role = 'owner', pos = 0 WHERE clan_id = ? AND user_id = ?", c.id, next);
    sql.run('UPDATE clans SET owner_id = ? WHERE id = ?', next, c.id);
  }
}
/* the longest-standing officer who may inherit, else the longest-standing member who may (canInherit: muted is fine;
   at most CLAN_MAX rows, 500 a step by the joined index); nobody: null */
function successor(sql: Sql, cid: number): number | null {
  const officers = sql.all<{ user_id: number; joined: number }>("SELECT user_id, joined FROM clan_members WHERE clan_id = ? AND pos = 1", cid).sort((a, b) => a.joined - b.joined || a.user_id - b.user_id);
  const ou = usersByIds(sql, officers.map((o) => o.user_id));
  const o = officers.find((x) => canInherit(ou.get(x.user_id)));
  if (o) return o.user_id;
  let at = -1, uid = 0;
  for (let step = 0; step < 4; step++) {
    const rows = sql.all<{ user_id: number; joined: number }>(
      'SELECT user_id, joined FROM clan_members WHERE clan_id = ? AND (joined, user_id) > (?, ?) AND pos = 2 ORDER BY joined, user_id LIMIT 500', cid, at, uid,
    );
    if (!rows.length) return null;
    const us = usersByIds(sql, rows.map((r) => r.user_id));
    const hit = rows.find((r) => canInherit(us.get(r.user_id)));
    if (hit) return hit.user_id;
    if (rows.length < 500) return null;
    at = rows[rows.length - 1].joined;
    uid = rows[rows.length - 1].user_id;
  }
  return null;
}
/* old keys held NAME_HOLD_MS for this clan (nobody else takes them; its old address finds it) */
function holdKeys(sql: Sql, cid: number, nk: string | null, tk: string | null, now: number) {
  for (const k of [nk ? `n:${nk}` : '', tk ? `t:${tk}` : '']) {
    if (k) sql.run('INSERT INTO clan_names (key, clan_id, until) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET clan_id = excluded.clan_id, until = excluded.until', k, cid, now + NAME_HOLD_MS);
  }
}
/* disbanded: one transaction (members at most CLAN_MAX, asks REQUESTS_MAX, invites INVITES_MAX, teams CLAN_TEAMS_MAX
   rows; the removed and declined lists of this clan by the primary key's prefix) */
function disband(sql: Sql, c: CRow, now: number) {
  atomic(sql, () => {
    const cur = sql.get<{ name_key: string | null; tag_key: string | null; owner_id: number | null }>('SELECT name_key, tag_key, owner_id FROM clans WHERE id = ?', c.id);
    holdKeys(sql, c.id, cur?.name_key ?? null, cur?.tag_key ?? null, now);
    if (cur?.owner_id) noteLeft(sql, cur.owner_id, c.id, now);
    sql.run("UPDATE clans SET disbanded = ?, name_key = NULL, tag_key = NULL, owner_id = NULL, members = 0, link = '' WHERE id = ?", now, c.id);
    for (const t of ['clan_members', 'clan_requests', 'clan_invites', 'clan_teams', 'clan_removed', 'clan_declined']) sql.run(`DELETE FROM ${t} WHERE clan_id = ?`, c.id);
  });
  dropOnline(c.id);
  clearLists();
}

/* every team of this clan that no longer qualifies comes out: disbanded, or with a member outside the clan (at most
   CLAN_TEAMS_MAX teams of at most 8 members, each by primary keys) */
function pruneTeams(sql: Sql, cid: number) {
  sql.run(
    `DELETE FROM clan_teams WHERE clan_id = ? AND (
       NOT EXISTS (SELECT 1 FROM teams x WHERE x.id = clan_teams.team_id AND x.disbanded = 0)
       OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = clan_teams.team_id AND NOT EXISTS (SELECT 1 FROM clan_members cm WHERE cm.clan_id = clan_teams.clan_id AND cm.user_id = tm.user_id)))`,
    cid,
  );
}
export function clanTeamCheck(sql: Sql, teamId: number) {
  const ct = sql.get<{ clan_id: number }>('SELECT clan_id FROM clan_teams WHERE team_id = ?', teamId);
  if (ct && !teamFits(sql, ct.clan_id, teamId)) {
    sql.run('DELETE FROM clan_teams WHERE team_id = ?', teamId);
    clearLists();
  }
}
/* does this team qualify for this clan: live, and every member in the clan */
const teamFits = (sql: Sql, cid: number, teamId: number) =>
  !!sql.get('SELECT 1 FROM teams WHERE id = ? AND disbanded = 0', teamId)
  && !sql.get('SELECT 1 FROM team_members tm WHERE tm.team_id = ? AND NOT EXISTS (SELECT 1 FROM clan_members cm WHERE cm.clan_id = ? AND cm.user_id = tm.user_id) LIMIT 1', teamId, cid);

function outOfClan(sql: Sql, userId: number) {
  const m = memberRow(sql, userId);
  if (m) {
    const c = byId(sql, m.clan_id);
    if (c) takeOut(sql, c, userId, Date.now(), false);
  }
  sql.run('DELETE FROM clan_members WHERE user_id = ?', userId);
  sql.run('DELETE FROM clan_requests WHERE user_id = ?', userId);
  sql.run('DELETE FROM clan_invites WHERE user_id = ?', userId);
  clearLists();
}
/* answered Under 13 (privacy.ts): never a member, never asked or invited */
export function kidLeavesClans(sql: Sql, userId: number) {
  outOfClan(sql, userId);
}
/* account deleted (db.ts deleteUser): out of their clan (handing it over), and every row naming them (each by an index) */
export function deleteClansOf(sql: Sql, userId: number) {
  outOfClan(sql, userId);
  dropInvitesBy(sql, userId);
  sql.run('DELETE FROM clan_declined WHERE user_id = ?', userId);
  sql.run('DELETE FROM clan_limits WHERE user_id = ?', userId);
  sql.run('DELETE FROM clan_left WHERE user_id = ?', userId);
  sql.run('DELETE FROM clan_removed WHERE user_id = ?', userId);
  sql.run('UPDATE clan_teams SET by_id = NULL WHERE by_id = ?', userId);
  sql.run('UPDATE clans SET owner_id = NULL WHERE owner_id = ?', userId);
}

/* ---------- who is on ---------- */

/* members on now who show online to everyone (friendsShown.ts mayShowFriend, the one rule): the site's online ids
   (memory) crossed with the clan's member ids (at most CLAN_MAX ints by the index), then the few in both checked as the
   friends list shows them (presenceOfUsers); the same for every viewer, kept ONLINE_MS */
const ONLINE_MS = 15_000;
const onCache = new Map<number, { at: number; n: number }>();
const dropOnline = (cid: number) => void onCache.delete(cid);
function onlineCount(ctx: ClanCtx, cid: number, now: number): number {
  const hit = onCache.get(cid);
  if (hit && now - hit.at < ONLINE_MS) return hit.n;
  const sql = ctx.db.sql;
  const on = new Set(onlineIds(() => ctx.presence()));
  let n = 0;
  if (on.size) {
    const ids = sql.all<{ user_id: number }>('SELECT user_id FROM clan_members WHERE clan_id = ?', cid).map((r) => r.user_id).filter((id) => on.has(id));
    if (ids.length) {
      const us = sql.all<UserRow>(`SELECT * FROM users WHERE id IN ${IN_JSON}`, jsonList(ids)).filter((u) => mayShowFriend(u));
      n = presenceOfUsers({ db: ctx.db, user: ctx.user, isAdmin: (u) => ctx.isAdmin(u), presence: () => ctx.presence() }, us).filter((p) => p.state !== 'offline').length;
    }
  }
  if (onCache.size > 2000) onCache.clear();
  onCache.set(cid, { at: now, n });
  return n;
}

function memberPage(ctx: ClanCtx, c: CRow, page0: number, pending = pendingIn(ctx.db.sql, c.id)): ClanMemberPage {
  const sql = ctx.db.sql;
  const total = Math.max(0, c.members - pending);
  const info = pageOf(total, page0, MEMBERS_PER);
  const rows = sql.all<MRow>(
    'SELECT m.* FROM clan_members m CROSS JOIN users u WHERE m.clan_id = ? AND u.id = m.user_id AND u.delete_at = 0 ORDER BY m.pos, m.name_key, m.user_id LIMIT ? OFFSET ?',
    c.id, MEMBERS_PER, info.from,
  );
  const us = usersByIds(sql, rows.map((r) => r.user_id));
  const shown = rows.filter((m) => us.has(m.user_id) && !profileHidden(us.get(m.user_id)!));
  const pres = shown.length ? presenceOfUsers({ db: ctx.db, user: ctx.user, isAdmin: (u) => ctx.isAdmin(u), presence: () => ctx.presence() }, shown.map((m) => us.get(m.user_id)!)) : [];
  const blocked = ctx.user && shown.length ? blockedAmong(sql, ctx.user.id, shown.map((m) => us.get(m.user_id)!.name)) : new Set<string>();
  return {
    rows: shown.map((m, i): ClanMember => {
      const u = us.get(m.user_id)!;
      return { ...lite(u), role: m.role, joined: m.joined, ...(blocked.has(u.name) ? {} : { presence: pres[i] }) };
    }),
    total, page: info.page,
  };
}

function teamsOf(sql: Sql, cid: number): ClanTeam[] {
  pruneTeams(sql, cid);
  return sql.all<{ id: number; name: string; tag: string; color: string; rating: number; n: number }>(
    `SELECT t.id, t.name, t.tag, t.color, t.rating, (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id = t.id) n
     FROM clan_teams ct JOIN teams t ON t.id = ct.team_id WHERE ct.clan_id = ? ORDER BY t.rating DESC, t.id LIMIT ?`,
    cid, CLAN_TEAMS_MAX,
  ).map((r) => ({ id: r.id, name: r.name, tag: r.tag, color: TEAM_COLOR_BY_ID[r.color] ?? '#2f8fe0', rating: Math.round(r.rating), members: r.n }));
}

/* the search side's answer for /clan/<address> (seo.ts): a live clan by its address or an old name it holds, else null
   (the Worker serves a real 404); two key reads */
export function clanSeo(sql: Sql, slug: string): { name: string; tag: string } | null {
  const k = slugKey(slug.slice(0, 120));
  if (!k) return null;
  const c = sql.get<{ name: string; tag: string }>('SELECT name, tag FROM clans WHERE name_key = ? AND disbanded = 0', k)
    ?? sql.get<{ name: string; tag: string }>('SELECT c.name, c.tag FROM clan_names n JOIN clans c ON c.id = n.clan_id WHERE n.key = ? AND n.until > ? AND c.disbanded = 0', `n:${k}`, Date.now());
  return c ?? null;
}

/* ---------- the routes ---------- */

interface ClanCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  presence(): PresenceRoom[];
  isAdmin(u: UserRow): boolean;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
/* a refusal: plain English (English first; the translation pass moves these to i18n), with a code for the page and tests */
const no = (status: number, code: string, error: string) => json(status, { error, code });
const hoursLeft = (ms: number) => Math.max(1, Math.ceil(ms / 3_600_000));
const daysLeft = (ms: number) => Math.max(1, Math.ceil(ms / DAY));
const spend = (key: string, n: number, max: number, ms: number) => {
  let over = false;
  for (let i = 0; i < n; i++) over = limited(key, max, ms) || over;
  return over;
};

/* the list, kept a minute per query (one statement on clans_list) */
const listCache = new Map<string, { at: number; v: ClanList }>();
const clearLists = () => listCache.clear();

function makeCheck(u: UserRow, sql: Sql, now: number): MyClan['why'] | undefined {
  if (isKid(u)) return 'kid';
  if (ageUnanswered(u)) return 'answer';
  if (memberRow(sql, u.id)) return 'member';
  const left = sql.get<{ at: number }>('SELECT at FROM clan_left WHERE user_id = ?', u.id);
  if (left && now - left.at < LEAVE_COOLDOWN_MS) return 'cooldown';
  if (now - u.created < CREATE_AGE_MS) return 'age';
  if (levelForXp(u.xp) < CREATE_LEVEL) return 'level';
  return undefined;
}
type Block = [status: number, code: string, msg: string];
/* can this account join this clan now (null) or why not */
function joinBlock(sql: Sql, u: UserRow, c: CRow, now: number): Block | null {
  if (isKid(u)) return [403, 'kid', 'Clans are for players 13 and over.'];
  if (ageUnanswered(u)) return [403, 'ageAsk', 'Answer the age question in Account first.'];
  if (memberRow(sql, u.id)) return [400, 'member', 'You are in a clan already. Leave it first.'];
  /* (this clan's 7 days first: the more telling answer) */
  const rm = sql.get<{ until: number }>('SELECT until FROM clan_removed WHERE clan_id = ? AND user_id = ?', c.id, u.id);
  if (rm && rm.until > now) return [400, 'removed', `You were removed. Try again in ${daysLeft(rm.until - now)} days.`];
  const left = sql.get<{ at: number }>('SELECT at FROM clan_left WHERE user_id = ?', u.id);
  if (left && now - left.at < LEAVE_COOLDOWN_MS) return [400, 'cooldown', `You left a clan. Join one in ${hoursLeft(LEAVE_COOLDOWN_MS - (now - left.at))} h.`];
  if (c.members >= CLAN_MAX) return [400, 'full', `This clan is full (${CLAN_MAX}).`];
  if (sql.get('SELECT 1 FROM clan_members m WHERE m.clan_id = ? AND m.pos < 2 AND (EXISTS (SELECT 1 FROM blocks WHERE user_id = m.user_id AND blocked_id = ?) OR EXISTS (SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = m.user_id)) LIMIT 1', c.id, u.id, u.id)) {
    return [400, 'blocked', 'You can’t join this clan.'];
  }
  return null;
}
const DOOR: Record<string, ClanView['door']> = { kid: 'kid', member: 'elsewhere', full: 'full', cooldown: 'cooldown', removed: 'cooldown' };
const joinNo = (r: 'gone' | 'full' | 'member') =>
  r === 'full' ? no(400, 'full', `This clan is full (${CLAN_MAX}).`) : r === 'member' ? no(400, 'member', 'You are in a clan already. Leave it first.') : no(401, 'signIn', 'Sign in first.');

function view(ctx: ClanCtx, c: CRow, now: number): ClanView {
  const { db, user } = ctx;
  const sql = db.sql;
  const me = user ? memberIn(sql, c.id, user.id) : undefined;
  const staff = !!user && can(sql, user, 'moderate');
  refreshActive(sql, c, now);
  const pending = pendingIn(sql, c.id);
  const teamsList = teamsOf(sql, c.id);
  const page = memberPage(ctx, c, 1, pending);
  const v: ClanView = {
    ...liteOf(sql, c, pending, teamsList.length),
    roster: page.rows,
    rosterTotal: page.total,
    teamsList,
    online: onlineCount(ctx, c.id, now),
    you: me ? { role: me.role, joined: me.joined } : null,
    door: 'out',
  };
  if (me) v.door = 'member';
  else if (user) {
    const b = joinBlock(sql, user, c, now);
    const invited = inviteLive(sql, c.id, user.id);
    const asked = !!sql.get('SELECT 1 FROM clan_requests WHERE clan_id = ? AND user_id = ?', c.id, user.id);
    v.door = b && DOOR[b[1]] ? DOOR[b[1]] : invited ? 'invited' : asked ? 'asked' : c.mode === 'ask' ? 'ask' : 'closed';
  }
  if (me && mayDo(me.role, 'answer')) {
    /* the 50 oldest asks and every invite (INVITES_MAX) */
    const rq = sql.all<{ user_id: number; at: number }>('SELECT user_id, at FROM clan_requests WHERE clan_id = ? ORDER BY at LIMIT 50', c.id);
    const iv = sql.all<{ user_id: number }>('SELECT user_id FROM clan_invites WHERE clan_id = ? ORDER BY at LIMIT ?', c.id, INVITES_MAX);
    const more = usersByIds(sql, [...rq.map((r) => r.user_id), ...iv.map((r) => r.user_id)]);
    v.requests = rq.filter((r) => more.has(r.user_id) && !profileHidden(more.get(r.user_id))).map((r) => ({ ...lite(more.get(r.user_id)!), at: r.at }));
    v.invites = iv.filter((r) => more.has(r.user_id) && !profileHidden(more.get(r.user_id))).map((r) => lite(more.get(r.user_id)!));
    v.link = `${clanHref(c.name)}?join=${c.link}`;
  }
  if (me && user) {
    /* your teams that could go in: you captain it (at most 3), it is live, in no clan, and all its members are in this one */
    const mine = sql.all<{ id: number; name: string; tag: string }>(
      "SELECT t.id, t.name, t.tag FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.user_id = ? AND tm.role = 'captain' AND t.disbanded = 0 AND NOT EXISTS (SELECT 1 FROM clan_teams ct WHERE ct.team_id = t.id)",
      user.id,
    );
    const fit = mine.filter((t) => teamFits(sql, c.id, t.id));
    if (fit.length && teamsList.length < CLAN_TEAMS_MAX) v.attachable = fit;
  }
  if (me?.role === 'owner' && c.renamed) v.renameAt = c.renamed + RENAME_MS;
  if (staff) v.staff = true;
  return v;
}

function mine(sql: Sql, u: UserRow, now: number): MyClan {
  const m = memberRow(sql, u.id);
  const c = m ? byId(sql, m.clan_id) : undefined;
  const inv = sql.all<CRow & { by_id: number | null }>(
    `SELECT c.*, i.by_id FROM clan_invites i JOIN clans c ON c.id = i.clan_id ${SENDER_OK} WHERE i.user_id = ? AND c.disbanded = 0 ORDER BY i.at DESC LIMIT 20`,
    now, u.id,
  );
  const by = usersByIds(sql, inv.map((r) => r.by_id).filter((x): x is number => x !== null));
  const left = sql.get<{ at: number }>('SELECT at FROM clan_left WHERE user_id = ?', u.id);
  const why = makeCheck(u, sql, now);
  return {
    clan: c ? liteOf(sql, c, pendingIn(sql, c.id)) : null,
    role: c && m ? m.role : null,
    invites: inv.map((r) => {
      const b = r.by_id !== null ? by.get(r.by_id) : undefined;
      return { ...liteOf(sql, r), by: b && !profileHidden(b) ? b.name : null };
    }),
    cooldown: left && now - left.at < LEAVE_COOLDOWN_MS ? left.at + LEAVE_COOLDOWN_MS : 0,
    canCreate: !why,
    ...(why ? { why } : {}),
  };
}

function list(sql: Sql, url: URL, now: number): ClanList {
  const q = cleanName(url.searchParams.get('q')).slice(0, 24);
  const page = Math.max(1, Math.min(200, Math.floor(Number(url.searchParams.get('page')) || 1)));
  const key = `${q.toLowerCase()}|${page}`;
  const hit = listCache.get(key);
  if (hit && now - hit.at < 60_000) return hit.v;
  const where = ['c.disbanded = 0', 'c.members > 0'];
  const args: unknown[] = [];
  if (q.length >= 2) {
    const k = nameKey(q);
    if (!k) return { rows: [], total: 0, page, per: LIST_PER };
    where.push("(c.name_key LIKE ? ESCAPE '\\' OR c.tag_key = ?)");
    args.push(`%${k.replace(/[\\%_]/g, (x) => `\\${x}`)}%`, k);
  }
  const w = where.join(' AND ');
  const total = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM clans c WHERE ${w}`, ...args)?.n ?? 0;
  const rows = sql.all<CRow>(`SELECT c.* FROM clans c WHERE ${w} ORDER BY c.members DESC, c.created DESC LIMIT ${LIST_PER} OFFSET ${(page - 1) * LIST_PER}`, ...args);
  const v: ClanList = { rows: rows.map((r) => liteOf(sql, r)), total, page, per: LIST_PER };
  if (listCache.size > 200) listCache.clear();
  listCache.set(key, { at: now, v });
  return v;
}

/* the fields a create or an edit sends, checked: a refusal, or the clean values */
function fields(sql: Sql, b: Record<string, unknown>, u: UserRow, c: CRow | null, now: number): Block | Partial<CRow> {
  const out: Partial<CRow> = {};
  const has = (k: string) => !c || b[k] !== undefined;
  for (const k of ['name', 'tag', 'about', 'mode']) if (b[k] !== undefined && b[k] !== null && typeof b[k] !== 'string') return [400, 'bad', `Send ${k} as text.`];
  if (has('name') || has('tag')) {
    const name = has('name') ? cleanName(b.name) : c!.name;
    const tag = has('tag') ? cleanTag(b.tag) : c!.tag;
    if (!c || name !== c.name || tag !== c.tag) {
      if (c && c.renamed && now - c.renamed < RENAME_MS) return [400, 'renameSoon', `You can change the name or tag again in ${daysLeft(RENAME_MS - (now - c.renamed))} days.`];
      const np = clanNameProblem(name);
      if (np) return [400, np === 'name' ? 'name' : 'nameWord', np === 'name' ? 'Names are 3 to 24 letters, numbers, spaces and . \' & -' : 'Pick another name.'];
      const tp = classicGameblem(tag);
      if (tp) return [400, tp, tp === 'tag' ? 'Tags are 2 to 5 letters or numbers.' : 'Pick another tag.'];
      const nk = nameKey(name), tk = nameKey(tag);
      /* one key space with communities and teams (groupNames.ts): live and held keys; a community you own or a team you
         captain doesn't stop you */
      const self = { kind: 'clan' as const, id: c?.id ?? 0 };
      if ((!c || nk !== c.name_key) && keyTaken(sql, { kind: 'name', key: nk, self, leader: u.id, now })) return [400, 'nameTaken', 'That name is taken.'];
      if ((!c || tk !== c.tag_key) && keyTaken(sql, { kind: 'tag', key: tk, lc: tag.toLowerCase(), self, leader: u.id, now })) return [400, 'tagTaken', 'That tag is taken.'];
      Object.assign(out, { name, tag, name_key: nk, tag_key: tk }, c ? { renamed: now } : {});
    }
  }
  if (has('about')) {
    const about = cleanAbout(b.about);
    const ap = aboutProblem(about);
    if (ap) return [400, ap, ap === 'about' ? `Keep the description to ${ABOUT_MAX} characters.` : ap === 'aboutLink' ? 'No links in the description.' : 'Pick other words.'];
    out.about = about;
  }
  if (has('mode')) {
    if (!isClanMode(b.mode)) return [400, 'bad', 'Pick how people get in.'];
    out.mode = b.mode;
  }
  return out;
}

export async function clansRoute(ctx0: ClanCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  if (!CLANS_ON) return null;
  const isAdminPath = false;
  if (path !== '/api/clans' && !path.startsWith('/api/clans/')) return null;
  let ctx = ctx0;
  const { db } = ctx;
  const sql = db.sql;
  const now = Date.now();
  const method = req.method;
  let b: Record<string, unknown> = {};
  if (method === 'POST') {
    let text = '';
    try {
      text = await readCapped(req, 4000, () => new Error('too large'));
    } catch {
      return json(413, { error: 'Too large.' });
    }
    try {
      const v = JSON.parse(text || '{}');
      b = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      b = {};
    }
    /* the account as it is now: a deletion, ban or age answer may have run during the await */
    if (ctx.user) {
      const fresh = db.userById(ctx.user.id);
      if (!fresh || pendingDelete(fresh)) return no(401, 'signIn', 'Sign in first.');
      if (isBanned(fresh)) return no(403, 'banned', 'Banned accounts can’t do that.');
      ctx = { ...ctx, user: fresh };
    }
  }
  const user = ctx.user;
  
  const net = networkOf(ctx.ip);

  if (path === '/api/clans' && method === 'GET') {
    if (limited(`klist:${user?.id ?? net}`, limit('clans.klist.count'), limit('clans.klist.ms'))) return no(429, 'slow', 'Slow down a little.');
    return json(200, list(sql, url, now));
  }
  if (path === '/api/clans/tags' && method === 'GET') {
    const names = String(url.searchParams.get('names') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50);
    const who = user?.id ?? `n${net}`;
    if (spend(`ktags:${who}`, names.length, 600, 60_000) || spend(`ktagsd:${who}`, names.length, 5000, DAY) || (!user && spend(`ktagsn:${net}`, names.length, 20_000, DAY))) return no(429, 'slow', 'Slow down a little.');
    const us = names.length ? chunkedAll<UserRow>(sql, names, (q) => `SELECT * FROM users WHERE name IN ${q}`) : [];
    const shown = us.filter((u) => !profileHidden(u));
    const tags = clanTagsOf(sql, shown.map((u) => u.id));
    const out: Record<string, ClanTag> = {};
    for (const u of shown) {
      const t = tags.get(u.id);
      if (t) out[u.name] = t;
    }
    return json(200, { tags: out });
  }
  if (path === '/api/clans/mine' && method === 'GET') {
    if (!user) return json(200, { clan: null, role: null, invites: [], cooldown: 0, canCreate: false } satisfies MyClan);
    return json(200, mine(sql, user, now));
  }
  if (path === '/api/clans' && method === 'POST') {
    if (!user) return no(401, 'signIn', 'Sign in first.');
    const why = makeCheck(user, sql, now);
    if (why === 'kid') return no(403, 'kid', 'Clans are for players 13 and over.');
    if (why === 'answer') return no(403, 'ageAsk', 'Answer the age question in Account first.');
    if (why === 'member') return no(400, 'member', 'You are in a clan already. Leave it first.');
    if (why === 'cooldown') return no(400, 'cooldown', `You left a clan. Make one in ${hoursLeft(LEAVE_COOLDOWN_MS - (now - (sql.get<{ at: number }>('SELECT at FROM clan_left WHERE user_id = ?', user.id)?.at ?? now)))} h.`);
    if (isMuted(user)) return no(403, 'muted', 'Muted accounts can’t make a clan.');
    if (why) return no(403, 'young', `Making a clan needs an account 3 days old at level ${CREATE_LEVEL}.`);
    const f = fields(sql, { mode: 'ask', about: '', ...b }, user, null, now);
    if (Array.isArray(f)) return no(f[0], f[1], f[2]);
    if (limited(`kmake-net:${net}`, limit('clans.kmake-net.count'), DAY) || countHit(sql, 'make', { user: user.id }, CREATES_PER_DAY, DAY, now)) return no(429, 'made', 'Two clans a day at most.');
    sql.run('DELETE FROM clan_names WHERE until < ?', now);
    const id = sql.run(
      'INSERT INTO clans (id, name, name_key, tag, tag_key, about, mode, owner_id, members, link, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)',
      nextId(sql, 'clans'), f.name, f.name_key, f.tag, f.tag_key, f.about ?? '', f.mode, user.id, randomToken(8), now,
    ).lastId;
    const r = addMember(sql, byId(sql, id)!, user, 'owner', now);
    if (r !== true) {
      /* (cannot happen after makeCheck with no await between; kept so a failed one never stays as an empty clan) */
      disband(sql, byId(sql, id)!, now);
      return joinNo(r);
    }
    clearLists();
    return json(200, { id, name: f.name });
  }

  const n = /^\/api\/clans\/n\/([^/]{1,120})$/.exec(path);
  const m = n ? null : /^\/api\/clans\/(\d{1,15})(?:\/([a-z]+))?$/.exec(path);
  if (!n && !m) return null;
  let c: CRow | undefined;
  if (n) {
    if (method !== 'GET') return null;
    const k = slugKey(n[1]);
    c = k ? sql.get<CRow>('SELECT * FROM clans WHERE name_key = ? AND disbanded = 0', k) : undefined;
    if (!c && k) {
      const held = sql.get<{ clan_id: number }>('SELECT clan_id FROM clan_names WHERE key = ? AND until > ?', `n:${k}`, now);
      if (held) c = byId(sql, held.clan_id);
    }
  } else c = byId(sql, Number(m![1]));
  if (!c) return no(404, 'notFound', 'No clan here.');
  const action = m?.[2] ?? '';
  if (!action) {
    if (method !== 'GET') return null;
    if (limited(`kview:${user?.id ?? `n${net}`}`, limit('clans.kview.count'), limit('clans.kview.ms')) || limited(`kviewn:${net}`, limit('clans.kviewn.count'), limit('clans.kviewn.ms'))) return no(429, 'slow', 'Slow down a little.');
    return json(200, { clan: view(ctx, c, now) });
  }
  const me = user ? memberIn(sql, c.id, user.id) : undefined;
  if (action === 'members' && method === 'GET') {
    if (limited(`kmem:${user?.id ?? `n${net}`}`, limit('clans.kmem.count'), limit('clans.kmem.ms')) || limited(`kmemn:${net}`, limit('clans.kmemn.count'), limit('clans.kmemn.ms'))) return no(429, 'slow', 'Slow down a little.');
    return json(200, memberPage(ctx, c, parsePage(url.searchParams.get('page'))));
  }
  if (method !== 'POST') return null;
  if (!user) return no(401, 'signIn', 'Sign in first.');
  if (limited(`kact:${user.id}`, limit('clans.kact.count'), limit('clans.kact.ms'))) return no(429, 'slow', 'Slow down a little.');
  const cid = c.id;
  const ok = (lists = false) => {
    if (lists) clearLists();
    const fresh = byId(sql, cid);
    return json(200, { clan: fresh ? view(ctx, fresh, now) : null });
  };
  const allowed = (p: ClanPower) => mayDo(me?.role, p);
  const target = () => {
    if (typeof b.name !== 'string') return null;
    const u = db.userByName(b.name.trim());
    if (!u || profileHidden(u)) return null;
    return { u, m: memberIn(sql, cid, u.id) };
  };
  const refuse = (x: Block) => no(x[0], x[1], x[2]);
  const role = () => no(403, 'role', 'Your role in the clan can’t do that.');

  switch (action) {
    case 'join': {
      if (me) return no(400, 'member', 'You are in a clan already. Leave it first.');
      const block = joinBlock(sql, user, c, now);
      if (block) return refuse(block);
      const code = typeof b.code === 'string' ? b.code : '';
      if (code && code !== c.link) return no(400, 'link', 'That invite link is old. Ask for a new one.');
      const invited = inviteLive(sql, cid, user.id);
      if (code || invited) {
        if (limited(`kjoin:${user.id}`, limit('clans.kjoin.count'), DAY)) return no(429, 'slow', 'Slow down a little.');
        if (!invited && countHit(sql, 'link', { clan: cid }, LINK_JOINS_PER_HOUR, 3_600_000, now)) return no(429, 'linkBusy', 'Too many joins by link this hour. Try again later.');
        const r = addMember(sql, c, user, 'member', now);
        return r === true ? ok(true) : joinNo(r);
      }
      if (c.mode === 'invite') return no(403, 'closed', 'This clan is invite only.');
      if (sql.get('SELECT 1 FROM clan_requests WHERE clan_id = ? AND user_id = ?', cid, user.id)) return ok();
      const declined = sql.get<{ until: number }>('SELECT until FROM clan_declined WHERE clan_id = ? AND user_id = ?', cid, user.id);
      if (declined && declined.until > now) return no(400, 'declined', `Ask again in ${daysLeft(declined.until - now)} days.`);
      if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM clan_requests WHERE user_id = ?', user.id)?.n ?? 0) >= ASKS_PER_PLAYER) return no(400, 'asks', `You have ${ASKS_PER_PLAYER} asks waiting. Wait for an answer first.`);
      if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM clan_requests WHERE clan_id = ?', cid)?.n ?? 0) >= REQUESTS_MAX) return no(400, 'requestsFull', 'This clan has too many asks waiting. Try later.');
      if (limited(`kask:${user.id}`, limit('clans.kask.count'), DAY)) return no(429, 'slow', 'Slow down a little.');
      sql.run('INSERT INTO clan_requests (clan_id, user_id, at) VALUES (?, ?, ?)', cid, user.id, now);
      return ok();
    }
    case 'cancel':
      sql.run('DELETE FROM clan_requests WHERE clan_id = ? AND user_id = ?', cid, user.id);
      return ok();
    case 'reply': {
      if (!sql.get('SELECT 1 FROM clan_invites WHERE clan_id = ? AND user_id = ?', cid, user.id)) return no(404, 'notFound', 'No invite here.');
      if (b.accept && !inviteLive(sql, cid, user.id)) {
        sql.run('DELETE FROM clan_invites WHERE clan_id = ? AND user_id = ?', cid, user.id);
        return no(404, 'notFound', 'No invite here.');
      }
      if (!b.accept) {
        sql.run('DELETE FROM clan_invites WHERE clan_id = ? AND user_id = ?', cid, user.id);
        return ok();
      }
      const block = joinBlock(sql, user, c, now);
      if (block) return refuse(block);
      const r = addMember(sql, c, user, 'member', now);
      return r === true ? ok(true) : joinNo(r);
    }
    case 'leave': {
      if (!me) return no(400, 'notMember', 'You aren’t in this clan.');
      if (me.role === 'owner' && c.members > 1) return no(400, 'ownerLeave', 'Hand the clan to someone first.');
      takeOut(sql, c, user.id, now, true);
      return ok(true);
    }
    case 'answer': {
      if (!allowed('answer')) return role();
      const x = target();
      if (!x || !sql.get('SELECT 1 FROM clan_requests WHERE clan_id = ? AND user_id = ?', cid, x.u.id)) return no(404, 'noPlayer', 'No ask from them.');
      if (!b.accept) {
        sql.run('DELETE FROM clan_requests WHERE clan_id = ? AND user_id = ?', cid, x.u.id);
        sql.run('INSERT INTO clan_declined (clan_id, user_id, until) VALUES (?, ?, ?) ON CONFLICT(clan_id, user_id) DO UPDATE SET until = excluded.until', cid, x.u.id, now + DECLINED_MS);
        return ok();
      }
      const block = joinBlock(sql, x.u, c, now);
      if (block) {
        if (block[1] !== 'full') sql.run('DELETE FROM clan_requests WHERE clan_id = ? AND user_id = ?', cid, x.u.id);
        return block[1] === 'full' ? refuse(block) : no(400, 'theyCant', 'They can’t join right now.');
      }
      const r = addMember(sql, c, x.u, 'member', now);
      if (r === 'full') return joinNo(r);
      if (r !== true) return no(400, 'theyCant', 'They can’t join right now.');
      return ok(true);
    }
    case 'invite': {
      if (!allowed('invite')) return role();
      const x = target();
      if (!x || x.u.id === user.id) return no(404, 'noPlayer', 'No player by that name.');
      if (x.m) return no(400, 'already', 'They are in this clan already.');
      if (!isFriend(sql, user.id, x.u.id)) return no(403, 'friendsOnly', 'You can invite friends by name. Send others the link.');
      const blockedMe = !!sql.get('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', user.id, x.u.id, x.u.id, user.id);
      const xb = joinBlock(sql, x.u, c, now);
      if (isKid(x.u) || blockedMe || (xb && xb[1] !== 'full')) return no(400, 'theyCant', 'They can’t join right now.');
      if (xb) return refuse(xb);
      if (sql.get('SELECT 1 FROM clan_invites WHERE clan_id = ? AND user_id = ?', cid, x.u.id)) return ok();
      if ((sql.get<{ n: number }>('SELECT COUNT(*) n FROM clan_invites WHERE clan_id = ?', cid)?.n ?? 0) >= INVITES_MAX) return no(400, 'invitesFull', `${INVITES_MAX} invites are waiting. Take some back first.`);
      if (limited(`kinv1:${cid}:${x.u.id}`, limit('clans.kinv1.count'), DAY) || countHit(sql, 'invite', { user: user.id }, INVITES_PER_DAY, DAY, now)) return no(429, 'slow', 'Slow down a little.');
      sql.run('INSERT INTO clan_invites (clan_id, user_id, by_id, at) VALUES (?, ?, ?, ?)', cid, x.u.id, user.id, now);
      return ok();
    }
    case 'uninvite': {
      if (!allowed('invite')) return role();
      const x = target();
      if (x) sql.run('DELETE FROM clan_invites WHERE clan_id = ? AND user_id = ?', cid, x.u.id);
      return ok();
    }
    case 'remove': {
      const x = target();
      if (!x || !x.m) return no(404, 'notMember', 'They aren’t in this clan.');
      if (x.u.id === user.id || x.m.role === 'owner') return role();
      if (!allowed(x.m.role === 'officer' ? 'removeOfficer' : 'remove')) return role();
      if (me!.role === 'officer' && countHit(sql, 'remove', { user: user.id }, OFFICER_REMOVES_PER_DAY, DAY, now)) return no(429, 'removes', `Officers remove up to ${OFFICER_REMOVES_PER_DAY} a day.`);
      takeOut(sql, c, x.u.id, now, true);
      sql.run('INSERT INTO clan_removed (clan_id, user_id, until) VALUES (?, ?, ?) ON CONFLICT(clan_id, user_id) DO UPDATE SET until = excluded.until', cid, x.u.id, now + REMOVED_MS);
      return ok(true);
    }
    case 'role': {
      if (!allowed('officers')) return role();
      const x = target();
      if (!x || !x.m || x.m.role === 'owner') return no(404, 'notMember', 'They aren’t in this clan.');
      const to = b.role === 'officer' ? 'officer' : b.role === 'member' ? 'member' : null;
      if (!to) return no(400, 'bad', 'Pick a role.');
      const cap = officersMax(c.members);
      if (to === 'officer' && x.m.role !== 'officer' && (sql.get<{ n: number }>('SELECT COUNT(*) n FROM clan_members WHERE clan_id = ? AND pos = 1', cid)?.n ?? 0) >= cap) {
        return no(400, 'officersFull', `A clan this size has up to ${cap} officers.`);
      }
      sql.run('UPDATE clan_members SET role = ?, pos = ? WHERE clan_id = ? AND user_id = ?', to, RANK[to], cid, x.u.id);
      if (x.m.role === 'officer' && to === 'member') {
        newLink(sql, cid);
        dropInvitesBy(sql, x.u.id, cid);
      }
      return ok();
    }
    case 'owner': {
      if (!allowed('transfer')) return role();
      if (b.confirm !== true) return no(400, 'confirm', 'Confirm on the page first.');
      const x = target();
      if (!x || !x.m || x.u.id === user.id) return no(404, 'notMember', 'They aren’t in this clan.');
      if (!canOwn(x.u)) return no(400, 'theyCant', 'They can’t take the clan right now.');
      if (sharesWithLed(sql, { kind: 'clan', id: cid }, user.id, { name: c.name_key, tag: c.tag_key, lc: c.tag.toLowerCase() })) return no(400, 'sharedKey', 'A community or team you lead shares this name or tag. Change one first.');
      atomic(sql, () => {
        sql.run("UPDATE clan_members SET role = 'officer', pos = 1 WHERE clan_id = ? AND user_id = ?", cid, user.id);
        sql.run("UPDATE clan_members SET role = 'owner', pos = 0 WHERE clan_id = ? AND user_id = ?", cid, x.u.id);
        sql.run('UPDATE clans SET owner_id = ? WHERE id = ?', x.u.id, cid);
      });
      return ok();
    }
    case 'edit': {
      if (!allowed('edit')) return role();
      if ((b.name !== undefined || b.tag !== undefined || b.about !== undefined) && isMuted(user)) return no(403, 'muted', 'Muted accounts can’t change the clan’s words.');
      const f = fields(sql, b, user, c, now);
      if (Array.isArray(f)) return refuse(f);
      const keys = Object.keys(f) as (keyof CRow)[];
      if (!keys.length) return ok();
      atomic(sql, () => {
        if (f.name_key !== undefined) holdKeys(sql, cid, f.name_key !== c.name_key ? c.name_key : null, f.tag_key !== c.tag_key ? c.tag_key : null, now);
        sql.run(`UPDATE clans SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => f[k] ?? null), cid);
      });
      return ok(true);
    }
    case 'link': {
      if (!allowed('link')) return role();
      if (limited(`klink:${cid}`, limit('clans.klink.count'), limit('clans.klink.ms'))) return no(429, 'slow', 'Slow down a little.');
      newLink(sql, cid);
      return ok();
    }
    case 'disband': {
      if (!allowed('disband')) return role();
      if (typeof b.confirm !== 'string' || cleanTag(b.confirm) !== c.tag) return no(400, 'confirm', 'Type the clan’s tag to disband it.');
      disband(sql, c, now);
      return ok(true);
    }
    case 'team':
    case 'unteam': {
      const tid = typeof b.team === 'number' && Number.isInteger(b.team) ? b.team : 0;
      const t = tid ? sql.get<{ id: number; disbanded: number }>('SELECT id, disbanded FROM teams WHERE id = ?', tid) : undefined;
      if (!t) return no(404, 'noTeam', 'No team here.');
      const captain = !!sql.get("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role = 'captain'", tid, user.id);
      if (action === 'unteam') {
        if (!captain && !allowed('teams')) return role();
        sql.run('DELETE FROM clan_teams WHERE clan_id = ? AND team_id = ?', cid, tid);
        return ok(true);
      }
      if (!me) return no(400, 'notMember', 'You aren’t in this clan.');
      if (!captain) return no(403, 'captain', 'Only the team’s captain can put it in a clan.');
      if (t.disbanded) return no(404, 'noTeam', 'No team here.');
      if (sql.get('SELECT 1 FROM clan_teams WHERE team_id = ?', tid)) return no(400, 'teamIn', 'That team is in a clan already.');
      if (!teamFits(sql, cid, tid)) return no(400, 'teamOutside', 'Everyone on the team has to be in the clan.');
      pruneTeams(sql, cid);
      if (teamCount(sql, cid) >= CLAN_TEAMS_MAX) return no(400, 'teamsFull', `A clan holds up to ${CLAN_TEAMS_MAX} teams.`);
      sql.run('INSERT INTO clan_teams (team_id, clan_id, by_id, at) VALUES (?, ?, ?, ?)', tid, cid, user.id, now);
      return ok(true);
    }
    case 'report': {
      if (me?.role === 'owner') return no(400, 'reportOwn', 'You can’t report your own clan.');
      if (limited(`report:${user.id}`, limit('clans.report.count'), limit('clans.report.ms'))) return no(429, 'slow', 'Slow down a little.');
      const owner = c.owner_id !== null ? sql.get<{ id: number; name: string }>('SELECT id, name FROM users WHERE id = ?', c.owner_id) : undefined;
      sql.run(
        `INSERT INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'clan')
         ON CONFLICT(message_id, reporter_id) DO UPDATE SET sender_id = excluded.sender_id, sender = excluded.sender, body = excluded.body, reason = excluded.reason, at = excluded.at, resolved = 0
         WHERE message_reports.resolved != 0`,
        clanReportId(cid), user.id, user.name, owner?.id ?? 0, owner?.name ?? '', `${c.name} [${c.tag}]: ${c.about}`.slice(0, 300), c.created, String(typeof b.reason === 'string' ? b.reason : '').slice(0, 200), now,
      );
      return json(200, { ok: true });
    }
  }
  return null;
}

/* ---------- staff ---------- */

