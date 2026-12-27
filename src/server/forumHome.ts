import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import type { ForumLog, ForumNotify, ForumReport, ForumUnnotify, ForumWho, WhoAnswer } from './forum';
import { dropForumNotes, notify } from './notify';
import { bannedFrom, userFrom } from './auth';
import { can, isAdminUser, logStaff, rolesOf } from './staff';
import { isKid, profileHidden } from './privacy';
import { forumReportId } from '../shared/forums';
import { avatarOfRow } from '../shared/avatars';

const HIDE_MAX = 2000;

export function forumWhoOf(db: Db, headers: Headers): WhoAnswer {
  const u = userFrom(db, headers);
  if (!u) return bannedFrom(db, headers) ? { banned: true } : { none: true };
  const sql = db.sql;
  const admin = isAdminUser(u);
  const staff = admin ? 'admin' : rolesOf(sql, u.id).includes('mod') ? 'mod' : undefined;
  const hide = sql.all<{ id: number }>('SELECT blocked_id id FROM blocks WHERE user_id = ? UNION SELECT ignored_id id FROM ignores WHERE user_id = ? LIMIT ?', u.id, u.id, HIDE_MAX).map((r) => r.id);
  const who: ForumWho = {
    id: u.id, name: u.name, displayName: u.display_name || null, flair: u.flair ?? null, ...(staff ? { staff } : {}),
    created: u.created, mutedUntil: u.muted_until ?? 0, bannedUntil: u.banned_until ?? 0, kid: isKid(u), mod: can(sql, u, 'moderate'), admin, hide,
    /* their ball, the look chats and the players list show (an under-13 account none, as on the Leaderboards) */
    ...(isKid(u) ? {} : { av: avatarOfRow(u) }),
  };
  return { who };
}

export function forumReportIn(db: Db, r: ForumReport): boolean {
  const reporter = db.userById(r.reporterId);
  if (!reporter || !Number.isInteger(r.postId)) return false;
  const sender = r.senderId > 0 ? db.userById(r.senderId)?.name ?? 'Deleted account' : 'Deleted account';
  db.sql.run(
    "INSERT OR IGNORE INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'forum')",
    forumReportId(r.postId), reporter.id, reporter.name, Math.max(0, r.senderId), sender, String(r.body).slice(0, 6000), r.sent, String(r.reason).slice(0, 200), r.at,
  );
  return true;
}

/* the staff log, as the forum asked: only from someone World also says may moderate */
export function forumLogIn(db: Db, e: ForumLog): boolean {
  if (!/^forum [a-z ]+$/.test(e.action)) return false;
  /* the forum's own one-off changes (the sections' first set-up moving threads): logged as TagBalls */
  if (e.actorId === 0 && e.action === 'forum move') {
    logStaff(db.sql, { id: 0, admin: 1, name: 'TagBalls' }, e.action, { kind: 'site', name: 'Forums' }, { detail: String(e.detail).slice(0, 300), reason: String(e.reason).slice(0, 200) }, 'admin');
    return true;
  }
  const actor = db.userById(e.actorId);
  if (!actor || !can(db.sql, actor, 'moderate')) return false;
  const target = e.targetId ? db.userById(e.targetId) : undefined;
  const name = target?.name ?? (e.targetId === null ? 'TagBalls' : 'Deleted account');
  logStaff(db.sql, actor, e.action, { kind: 'user', ref: name, name, userId: target?.id ?? null }, { detail: String(e.detail).slice(0, 300), reason: String(e.reason).slice(0, 200) }, isAdminUser(actor) ? 'admin' : 'mod');
  return true;
}

/* ---------- erasures still to send to another Worker ---------- */

export function eraseOutboxSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS erase_outbox (user_id INTEGER NOT NULL, target TEXT NOT NULL, at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, target))');
  /* when the next try is due (ms; 0: now): a failed send waits longer each time (eraseBackoff) */
  try {
    sql.exec('ALTER TABLE erase_outbox ADD COLUMN next_at INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
}
/* (privacy.ts eraseRest queues one: INSERT OR IGNORE INTO erase_outbox (user_id, target, at) VALUES (id, 'forum', now)) */

/* after `tries` failed sends: 1 minute, doubling, at most N hours */
const eraseBackoff = (tries: number) => Math.min(6 * 3_600_000, 60_000 * 2 ** Math.max(0, tries - 1));
const ERASE_WARN_TRIES = limit('forumHome.ERASE_WARN_TRIES');
const ERASE_BUDGET_MS = 3000;

/* World's alarm, last of its jobs: queued erases sent, oldest first, each due; a confirmed one leaves the queue. The
   first failure stops the run (the forum is down: the rest would fail too) and backs that row off. At most `budgetMs`
   in all. Returns what was sent, what is left, and how many rows have failed ERASE_WARN_TRIES times or more. */
export async function flushErase(sql: Sql, send: ((userId: number) => Promise<boolean>) | undefined, now = () => Date.now(), budgetMs = ERASE_BUDGET_MS, max = 50): Promise<{ sent: number; left: number; stuck: number }> {
  if (!send) return { sent: 0, left: 0, stuck: 0 };
  let rows: { user_id: number; tries: number }[] = [];
  const t0 = now();
  try {
    rows = sql.all<{ user_id: number; tries: number }>("SELECT user_id, tries FROM erase_outbox WHERE target = 'forum' AND next_at <= ? ORDER BY at LIMIT ?", t0, max);
  } catch {
    return { sent: 0, left: 0, stuck: 0 };
  }
  let sent = 0;
  for (const r of rows) {
    if (now() - t0 >= budgetMs) break;
    const ok = await send(r.user_id).catch(() => false);
    if (ok) {
      sql.run("DELETE FROM erase_outbox WHERE user_id = ? AND target = 'forum'", r.user_id);
      sent++;
      continue;
    }
    sql.run("UPDATE erase_outbox SET tries = tries + 1, next_at = ? WHERE user_id = ? AND target = 'forum'", now() + eraseBackoff(r.tries + 1), r.user_id);
    break;
  }
  const left = sql.get<{ n: number }>('SELECT COUNT(*) n FROM erase_outbox')?.n ?? 0;
  const stuck = sql.get<{ n: number }>('SELECT COUNT(*) n FROM erase_outbox WHERE tries >= ?', ERASE_WARN_TRIES)?.n ?? 0;
  return { sent, left, stuck };
}


interface ProfileActivity {
  forum?: { posts: number; thanks: number };
  devComments?: number;
  /* the player hid them (Settings: Show my forum activity on my profile): only they see this, and are told so */
  onlyYou?: true;
}
/* (Settings, the account's settings JSON: on unless set to false) */
const showsForumActivity = (u: { settings?: string | null }) => {
  try {
    return JSON.parse(u.settings || '{}').forumOnProfile !== false;
  } catch {
    return true;
  }
};
/* What the profile line shows this viewer, enforced here, not in the page: the forums are for signed-in accounts 13 and
   older, so nothing for anyone else; a hidden profile (under 13, leaving) shows nothing to others; a player who turned
   the switch off shows nothing to others and "Only you see this" to themselves. The forum's numbers come through
   `forumStats` (World's cached call; a failure leaves them out, never the page). */
export async function profileActivity(db: Db, viewer: UserRow | null, target: UserRow, forumStats: ((uid: number) => Promise<{ posts: number; thanks: number } | null>) | null): Promise<ProfileActivity> {
  if (!viewer || isKid(viewer)) return {};
  const self = viewer.id === target.id;
  if (!self && (profileHidden(target) || !showsForumActivity(target))) return {};
  const devComments = db.sql.get<{ n: number }>("SELECT COUNT(*) n FROM dev_comments WHERE user_id = ? AND state = ''", target.id)?.n ?? 0;
  const forum = forumStats ? await forumStats(target.id).catch(() => null) : null;
  return { ...(forum ? { forum } : {}), devComments, ...(self && !showsForumActivity(target) ? { onlyYou: true as const } : {}) };
}

/* ---------- bell notices for forum posts ---------- */

/* (Settings > Notifications, "Forum replies": on unless false) */
const forumNotesOn = (u: { settings?: string | null }) => {
  try {
    return JSON.parse(u.settings || '{}').forumNotes !== false;
  } catch {
    return true;
  }
};
/* a new forum post's notices (forum.ts tellOf): one bell row per thread while unread, counting up (notify.ts); never
   for someone who blocked or ignores the writer (notify.ts), turned forum notices off, is under 13 or is leaving */
export function forumNotifyIn(db: Db, n: ForumNotify): number {
  if (!Number.isInteger(n.threadId) || !Array.isArray(n.to)) return 0;
  const actor = n.actorId > 0 ? db.userById(n.actorId) : undefined;
  if (n.actorId > 0 && !actor) return 0;
  /* taken back at or after this post was made (it was on its way when the thread or post went out of sight): nobody,
     or staff alone */
  const at = Number.isFinite(n.at) ? n.at : Date.now();
  let staffOnly = !!n.staffOnly;
  for (const t of db.sql.all<{ post_id: number | null; staff_keep: number }>('SELECT post_id, staff_keep FROM forum_takebacks WHERE thread_id = ? AND at >= ?', n.threadId, at)) {
    if (t.post_id !== null && t.post_id !== n.postId) continue;
    if (!t.staff_keep) return 0;
    staffOnly = true;
  }
  let sent = 0;
  for (const r of n.to.slice(0, 200)) {
    const u = Number.isInteger(r.uid) ? db.userById(r.uid) : undefined;
    if (!u || isKid(u) || profileHidden(u) || !forumNotesOn(u)) continue;
    /* a post in a hidden thread: staff alone can open it */
    if (staffOnly && !can(db.sql, u, 'moderate')) continue;
    const why = r.why === 'mention' || r.why === 'reply' ? r.why : 'follow';
    notify(db.sql, u.id, 'forum', actor?.id ?? null, { thread: n.threadId, title: String(n.title).slice(0, 100), text: String(n.snippet).slice(0, 80), why, join: `/forum/p/${Number(n.postId)}`, ...(staffOnly ? { staff: 1 } : {}) });
    sent++;
  }
  return sent;
}

/* the forum took something out of sight (a thread hidden or deleted, a post hidden or taken down): its notices go from
   the bells of everyone who can no longer open it (staff keep theirs while it's only hidden) */
export function forumUnnotifyIn(db: Db, u: ForumUnnotify): number {
  if (!Number.isInteger(u.threadId)) return 0;
  const postId = u.postId !== undefined && Number.isInteger(u.postId) ? u.postId : null;
  /* the tombstone (two days: a notice is on its way for seconds at most) */
  const now = Date.now();
  db.sql.run('DELETE FROM forum_takebacks WHERE at < ?', now - 2 * 86_400_000);
  db.sql.run('INSERT INTO forum_takebacks (thread_id, post_id, staff_keep, at) VALUES (?, ?, ?, ?)', u.threadId, postId, u.staffKeep ? 1 : 0, Number.isFinite(u.at) ? u.at : now);
  return dropForumNotes(db.sql, u.threadId, postId, (uid) => {
    if (!u.staffKeep) return false;
    const user = db.userById(uid);
    return !!user && can(db.sql, user, 'moderate');
  });
}
