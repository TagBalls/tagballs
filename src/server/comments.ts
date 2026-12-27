import { limit } from './limits';
import type { Sql, UserRow } from './db';
import { nextId } from './ids';
import { limited } from './auth';
import { blockedText } from './wordfilter';
import { notify } from './notify';
import { kidMayRead } from './kidText';
import { hasLink, LINK_AGE_MS } from '../shared/chatRules';
import { commentReportId } from './reportIds';

const COMMENT_MAX = limit('comments.COMMENT_MAX');

export function commentsSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS map_comments (id INTEGER PRIMARY KEY, map_id TEXT NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_comments_map ON map_comments(map_id, id)');
}

interface MapComment {
  id: number;
  body: string;
  at: number;
  user: { name: string; displayName: string | null; flair: string | null };
  /* the viewer may remove it */
  mine: boolean;
}

export function listComments(sql: Sql, mapId: string, viewer: UserRow | null, canModerate: boolean): MapComment[] {
  if (viewer && !canModerate && !kidMayRead(sql, viewer, -1, 'text')) return [];
  const rows = sql.all<{ id: number; body: string; at: number; user_id: number; name: string; display_name: string | null; flair: string | null }>(
    `SELECT c.id, c.body, c.at, c.user_id, u.name, u.display_name, u.flair FROM map_comments c JOIN users u ON u.id = c.user_id
     WHERE c.map_id = ? ${viewer ? `AND c.user_id NOT IN (SELECT ignored_id FROM ignores WHERE user_id = ?)
       AND c.user_id NOT IN (SELECT blocked_id FROM blocks WHERE user_id = ?) AND c.user_id NOT IN (SELECT user_id FROM blocks WHERE blocked_id = ?)` : ''}
     ORDER BY c.id DESC LIMIT 200`,
    ...(viewer ? [mapId, viewer.id, viewer.id, viewer.id] : [mapId]),
  );
  return rows.map((r) => ({
    id: r.id, body: r.body, at: r.at,
    user: { name: r.name, displayName: r.display_name, flair: r.flair },
    mine: !!viewer && (r.user_id === viewer.id || canModerate),
  }));
}

/* Returns an error message, or the new comment's id. */
export function addComment(sql: Sql, mapId: string, mapName: string, makerId: number | null, user: UserRow, text: unknown): string | number {
  const body = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, COMMENT_MAX);
  if (!body) return 'Write something first.';
  if ((user.muted_until ?? 0) > Date.now()) return 'You’re muted for now.';
  if (blockedText(body)) return 'That comment can’t be posted.';
  if (Date.now() - user.created < LINK_AGE_MS && hasLink(body)) return 'New accounts can’t post links yet.';
  if (limited(`comment:${user.id}`, limit('comments.comment.count'), limit('comments.comment.ms')) || limited(`comments:${user.id}`, limit('comments.comments.count'), limit('comments.comments.ms'))) return 'Slow down a little.';
  const id = sql.run('INSERT INTO map_comments (id, map_id, user_id, body, at) VALUES (?, ?, ?, ?, ?)', nextId(sql, 'map_comments'), mapId, user.id, body, Date.now()).lastId;
  if (makerId && makerId !== user.id && !blockedEitherWay(sql, makerId, user.id) && kidMayRead(sql, makerId, user.id, 'text')) notify(sql, makerId, 'notice', user.id, { text: `${user.display_name || user.name} commented on ${mapName}: “${body.slice(0, 80)}${body.length > 80 ? '…' : ''}”` });
  return id;
}

const blockedEitherWay = (sql: Sql, a: number, b: number) =>
  !!sql.get('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', a, b, b, a);

/* Someone reports a comment on this map they can see (not their own): a copy goes to the moderators' queue. Returns an
   error, or null. */
export function reportComment(sql: Sql, mapId: string, id: number, user: UserRow, reason: unknown): { status: number; error: string } | null {
  const c = sql.get<{ user_id: number; body: string; at: number; name: string }>(
    'SELECT c.user_id, c.body, c.at, u.name FROM map_comments c JOIN users u ON u.id = c.user_id WHERE c.id = ? AND c.map_id = ?', id, mapId,
  );
  if (!c) return { status: 404, error: 'That comment is gone.' };
  if (c.user_id === user.id) return { status: 400, error: 'That’s your comment.' };
  if (limited(`report:${user.id}`, limit('comments.report.count'), limit('comments.report.ms'))) return { status: 429, error: 'Too many reports. Try again later.' };
  sql.run(
    "INSERT OR IGNORE INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'comment')",
    commentReportId(id), user.id, user.name, c.user_id, c.name, c.body, c.at, String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), Date.now(),
  );
  return null;
}

export function removeComment(sql: Sql, id: number, user: UserRow, makerOf: (mapId: string) => number | null, isAdmin: boolean) {
  const c = sql.get<{ map_id: string; user_id: number }>('SELECT map_id, user_id FROM map_comments WHERE id = ?', id);
  if (!c) return false;
  if (c.user_id !== user.id && !isAdmin && makerOf(c.map_id) !== user.id) return false;
  sql.run('DELETE FROM map_comments WHERE id = ?', id);
  return true;
}

export const commentCount = (sql: Sql, mapId: string) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_comments WHERE map_id = ?', mapId)?.n ?? 0;
