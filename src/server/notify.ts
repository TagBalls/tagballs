import { socialChanged } from './socialBump';
import { nextId } from './ids';
import type { Sql, UserRow } from './db';
import { chunkedAll, chunkedRun } from './sqlChunks';
import { forgetOnRollback } from './sqlAtomic';
import type { Note, NoteKind, SocialUser } from '../shared/social';
import { teamNote } from './teams';
import { shareNote } from './mapShares';
import { kidMayRead } from './kidText';

const KEEP = 100;
/* Each player's notification count, known exactly after a count or a trim, so keeping the last KEEP deletes just the
   one oldest row by index instead of reading all of a player's rows on every notification (db-bench --mix). Any other
   delete forgets the player's count (the next notification counts again). Per database, in memory.
   No rollback can leave it a row out: a transaction (sqlAtomic.ts atomic) that is rolled back forgets every count of
   its database (forgetOnRollback below), and a Durable Object whose writes fail to commit is reset, memory with them,
   so the count and the table move together (scripts/world-lists-test.ts: a rolled-back notification). */
const counts = new WeakMap<Sql, Map<number, number>>();
const countsOf = (sql: Sql) => {
  let m = counts.get(sql);
  if (!m || m.size > 50_000) counts.set(sql, (m = new Map()));
  return m;
};

export function notesSchema(sql: Sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, actor_id INTEGER, data TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0)");
  sql.exec('CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, created)');
  sql.exec('CREATE INDEX IF NOT EXISTS notifications_unread ON notifications(user_id, read)');
  /* a forum thread's notices (forumHome.ts forumUnnotifyIn: taken back when the thread is hidden or a post removed) */
  sql.exec("CREATE INDEX IF NOT EXISTS notifications_forum_thread ON notifications(json_extract(data, '$.thread')) WHERE kind = 'forum'");
  /* what the forum took back lately (forumHome.ts): a notice for a post made before it, still on its way, is dropped */
  sql.exec('CREATE TABLE IF NOT EXISTS forum_takebacks (thread_id INTEGER NOT NULL, post_id INTEGER, staff_keep INTEGER NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS forum_takebacks_thread ON forum_takebacks(thread_id, at)');
}

export const forgetNoteCounts = (sql: Sql) => void counts.delete(sql);
forgetOnRollback(forgetNoteCounts);

export function deleteNotes(sql: Sql, id: number) {
  sql.run('DELETE FROM notifications WHERE user_id = ? OR actor_id = ?', id, id);
  counts.delete(sql);
}

/* they blocked or ignore the sender */
const blockedBy = (sql: Sql, userId: number, actorId: number) =>
  !!sql.get('SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ? UNION ALL SELECT 1 FROM ignores WHERE user_id = ? AND ignored_id = ?', userId, actorId, userId, actorId);

/* what each kind carries for the gate: messages, wall posts and forum posts quote typed words */
const noteGate = (kind: NoteKind) => (kind === 'request' ? 'request' : kind === 'invite' ? 'invite' : kind === 'message' || kind === 'wall' || kind === 'forum' ? 'text' : 'line');

/* A notification for userId. actorId: who caused it (null for site notices, e.g. { text: 'You were muted for 24 h' }).
   `authors`: other accounts the line names or quotes besides the actor (a site notice that says who clapped); every
   line passes kidText.ts's gate for them and the actor: dropped for an under-13 account, as for a block, unless they
   may reach it (friends; a friend request, made with the friend code), and never with a note. */
export function notify(sql: Sql, userId: number, kind: NoteKind, actorId: number | null, data: Record<string, unknown> = {}, authors: readonly number[] = []) {
  if (actorId !== null && (actorId === userId || blockedBy(sql, userId, actorId))) return;
  if (!kidMayRead(sql, userId, [actorId, ...authors], noteGate(kind))) return;
  if ('note' in data && !kidMayRead(sql, userId, [actorId, ...authors], 'text')) data = { ...data, note: '' };
  const now = Date.now();
  if (((kind === 'message' || kind === 'wall') && actorId !== null) || kind === 'forum') {
    const open = kind === 'forum'
      ? sql.get<{ id: number; data: string }>("SELECT id, data FROM notifications WHERE user_id = ? AND kind = 'forum' AND read = 0 AND json_extract(data, '$.thread') = ? ORDER BY id DESC LIMIT 1", userId, Number(data.thread))
      : sql.get<{ id: number; data: string }>('SELECT id, data FROM notifications WHERE user_id = ? AND kind = ? AND actor_id = ? AND read = 0 ORDER BY id DESC LIMIT 1', userId, kind, actorId);
    if (open) {
      let count = 1;
      try {
        count = Number(JSON.parse(open.data).count) || 1;
      } catch {
        /* treat as one */
      }
      sql.run('UPDATE notifications SET data = ?, created = ? WHERE id = ?', JSON.stringify({ ...data, count: count + 1 }), now, open.id);
      socialChanged(userId);
      return;
    }
    data = { ...data, count: 1 };
  }
  /* a request asked again replaces the old row */
  const known = countsOf(sql);
  if (kind === 'request' && actorId !== null && sql.run("DELETE FROM notifications WHERE user_id = ? AND kind = 'request' AND actor_id = ?", userId, actorId).changes) known.delete(userId);
  sql.run('INSERT INTO notifications (id, user_id, kind, actor_id, data, created) VALUES (?, ?, ?, ?, ?, ?)', nextId(sql, 'notifications'), userId, kind, actorId, JSON.stringify(data), now);
  /* keep the last KEEP (newest by created, then id) */
  const n = known.has(userId) ? known.get(userId)! + 1 : null;
  if (n !== null && n <= KEEP) known.set(userId, n);
  else if (n === KEEP + 1) {
    sql.run('DELETE FROM notifications WHERE id = (SELECT id FROM notifications WHERE user_id = ? ORDER BY created ASC, id ASC LIMIT 1)', userId);
    known.set(userId, KEEP);
  } else {
    sql.run(
      'DELETE FROM notifications WHERE user_id = ? AND id NOT IN (SELECT id FROM notifications WHERE user_id = ? ORDER BY created DESC, id DESC LIMIT ?)',
      userId, userId, KEEP,
    );
    known.set(userId, Math.min(KEEP, sql.get<{ n: number }>('SELECT COUNT(*) n FROM notifications WHERE user_id = ?', userId)?.n ?? 0));
  }
  socialChanged(userId);
}

/* Marks what one sender caused as read (a thread was read, a request answered). */
export function readNotesFrom(sql: Sql, userId: number, actorId: number, kinds: NoteKind[]) {
  chunkedRun(sql, kinds, (q) => `UPDATE notifications SET read = 1 WHERE user_id = ? AND actor_id = ? AND read = 0 AND kind IN ${q}`, { before: [userId, actorId] });
  socialChanged(userId);
}

export function dropForumNotes(sql: Sql, threadId: number, postId: number | null, keep: (userId: number) => boolean): number {
  let n = 0;
  for (const r of sql.all<{ id: number; user_id: number; data: string }>("SELECT id, user_id, data FROM notifications WHERE kind = 'forum' AND json_extract(data, '$.thread') = ?", threadId)) {
    if (postId !== null) {
      let join = '';
      try {
        join = String(JSON.parse(r.data).join ?? '');
      } catch {
        /* unreadable: treat as pointing at it */
      }
      if (join && join !== `/forum/p/${postId}`) continue;
    }
    if (keep(r.user_id)) {
      sql.run("UPDATE notifications SET data = json_set(data, '$.staff', 1) WHERE id = ?", r.id);
      continue;
    }
    sql.run('DELETE FROM notifications WHERE id = ?', r.id);
    counts.get(sql)?.delete(r.user_id);
    socialChanged(r.user_id);
    n++;
  }
  return n;
}

/* You blocked them: what they sent you goes. */
export function dropNotesFrom(sql: Sql, userId: number, actorId: number) {
  sql.run('DELETE FROM notifications WHERE user_id = ? AND actor_id = ?', userId, actorId);
  counts.get(sql)?.delete(userId);
  socialChanged(userId);
}

const STAFF_NOTE = "NOT (kind = 'forum' AND COALESCE(json_extract(data, '$.staff'), 0) = 1)";

export const unreadNotes = (sql: Sql, userId: number, staff = false) =>
  sql.get<{ n: number }>(`SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read = 0 AND (actor_id IS NULL OR actor_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?))${staff ? '' : ` AND ${STAFF_NOTE}`}`, userId, userId)?.n ?? 0;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* a notice from another account without what it quotes (comments.ts, teams.ts: `<who> ...: “<their words>”`) */
const unquoted = (t: string) => t.replace(/:?\s*“[\s\S]*$/, '').trimEnd().replace(/([^.!?])$/, '$1.');

export async function notesRoute(sql: Sql, user: UserRow, req: Request, path: string, lite: (u: UserRow) => SocialUser, staff = false): Promise<Response | null> {
  if (path === '/api/notifications' && req.method === 'GET') {
    const rows = sql.all<{ id: number; kind: string; actor_id: number | null; data: string; created: number; read: number }>(
      `SELECT id, kind, actor_id, data, created, read FROM notifications
       WHERE user_id = ? AND (actor_id IS NULL OR actor_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?))${staff ? '' : ` AND ${STAFF_NOTE}`}
       ORDER BY created DESC, id DESC LIMIT ?`,
      user.id, user.id, KEEP,
    );
    const ids = [...new Set(rows.map((r) => r.actor_id).filter((x): x is number => x !== null))];
    const actors = new Map(
      ids.length ? chunkedAll<UserRow>(sql, ids, (q) => `SELECT * FROM users WHERE id IN ${q}`).map((u) => [u.id, u]) : [],
    );
    const pending = new Set(sql.all<{ from_id: number }>('SELECT from_id FROM friend_requests WHERE to_id = ?', user.id).map((r) => r.from_id));
    const notes: Note[] = [];
    for (const r of rows) {
      const actor = r.actor_id !== null ? actors.get(r.actor_id) : undefined;
      /* the sender's account is gone */
      if (r.actor_id !== null && !actor) continue;
      const typedOk = kidMayRead(sql, user, r.actor_id, 'text');
      if (!typedOk && (r.kind === 'wall' || r.kind === 'forum')) continue;
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(r.data);
      } catch {
        /* empty */
      }
      const n: Note = { id: r.id, kind: r.kind as NoteKind, at: r.created, read: !!r.read, actor: actor ? lite(actor) : null };
      if (n.kind === 'message' || n.kind === 'wall' || n.kind === 'forum') n.count = Number(data.count) || 1;
      /* a forum post (forumHome.ts): the thread, a few words, why you hear of it, and the way to the post */
      if (n.kind === 'forum') {
        n.title = String(data.title ?? '').slice(0, 100);
        n.text = String(data.text ?? '').slice(0, 80);
        n.why = data.why === 'mention' || data.why === 'reply' ? data.why : 'follow';
        if (typeof data.join === 'string' && /^\/(?!\/)/.test(data.join)) n.join = data.join;
      }
      if (n.kind === 'wall') {
        n.text = String(data.text ?? '').slice(0, 80);
        if (typeof data.join === 'string' && /^\/(?!\/)/.test(data.join)) n.join = data.join;
      }
      if (n.kind === 'request') n.pending = pending.has(r.actor_id!);
      if (n.kind === 'invite' && typeof data.join === 'string' && /^\/(?!\/)/.test(data.join)) {
        n.join = data.join;
        n.map = String(data.map ?? '');
      }
      if (n.kind === 'call') {
        n.text = String(data.text ?? '').slice(0, 200);
        if (typeof data.join === 'string' && /^\/(?!\/)/.test(data.join)) n.join = data.join;
      }
      if (n.kind === 'notice') n.text = typedOk ? String(data.text ?? '').slice(0, 200) : unquoted(String(data.text ?? '')).slice(0, 200);
      if (n.kind === 'gift') {
        n.item = String(data.item ?? '').slice(0, 80);
        n.text = typedOk ? String(data.note ?? '').slice(0, 80) : '';
        if (typeof data.join === 'string' && /^\/(?!\/)/.test(data.join)) n.join = data.join;
        /* sent as private: only you see it */
        if (data.private === true) n.private = true;
        /* from their profile's wishlist (wishes.ts) */
        if (data.wish === true) n.wish = true;
        /* ♥ Thanks sent already (POST /api/notifications/<id>/thanks) */
        if (data.thanked === true) n.thanked = true;
      }
      if (n.kind === 'notice' && typeof data.flair === 'string') n.flair = data.flair.slice(0, 60);
      if (n.kind === 'notice' && typeof data.join === 'string' && /^\/(?!\/)/.test(data.join)) n.join = data.join;
      /* a reminder (reminders.ts): the event's time and the text with {when}, shown in the reader's own zone */
      if (n.kind === 'notice' && typeof data.when === 'number' && typeof data.tpl === 'string') {
        n.when = data.when;
        n.tpl = data.tpl.slice(0, 200);
      }
      if (data.team) n.team = teamNote(sql, user.id, data.team);
      /* an invite to work on someone's map (mapShares.ts) */
      if (data.share) n.share = shareNote(sql, user.id, data.share);
      notes.push(n);
    }
    return json(200, { notifications: notes, unread: notes.filter((n) => !n.read).length });
  }
  const thanks = /^\/api\/notifications\/(\d+)\/thanks$/.exec(path);
  if (thanks && req.method === 'POST') {
    const row = sql.get<{ id: number; actor_id: number | null; data: string }>("SELECT id, actor_id, data FROM notifications WHERE id = ? AND user_id = ? AND kind = 'gift'", Number(thanks[1]), user.id);
    if (!row || row.actor_id === null || !sql.get('SELECT 1 FROM users WHERE id = ?', row.actor_id)) return json(404, { error: 'Gift not found.' });
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(row.data);
    } catch {
      /* empty */
    }
    if (data.thanked === true) return json(200, { ok: true, already: true });
    sql.run('UPDATE notifications SET data = ?, read = 1 WHERE id = ?', JSON.stringify({ ...data, thanked: true }), row.id);
    notify(sql, row.actor_id, 'notice', user.id, { text: `${user.display_name || user.name} loved your gift` });
    socialChanged(user.id);
    return json(200, { ok: true });
  }
  if (path === '/api/notifications/read' && req.method === 'POST') {
    let ids: number[] | null = null;
    try {
      const b = JSON.parse((await req.text()) || '{}');
      if (Array.isArray(b?.ids)) ids = b.ids.map(Number).filter(Number.isInteger).slice(0, 200);
    } catch {
      /* all */
    }
    if (ids && ids.length) chunkedRun(sql, ids, (q) => `UPDATE notifications SET read = 1 WHERE user_id = ? AND id IN ${q}`, { before: [user.id] });
    else if (!ids) sql.run('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0', user.id);
    socialChanged(user.id);
    return json(200, { ok: true });
  }
  return null;
}
