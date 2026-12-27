import type { Sql } from './db';

/* `id` as the published map a draft of `userId`'s may update, or null (not a published map, or someone else's) */
export function ownMapId(sql: Sql, userId: number, id: unknown): string | null {
  if (typeof id !== 'string' || !id.startsWith('u-')) return null;
  return sql.get('SELECT 1 FROM maps WHERE id = ? AND author_id = ?', id, userId) ? id : null;
}

export function draftKey(sql: Sql, doc: string): string {
  return ownPublished(sql, doc) ?? doc;
}

function ownPublished(sql: Sql, doc: string): string | null {
  return sql.get<{ published: string }>('SELECT d.published FROM map_drafts d JOIN maps m ON m.id = d.published AND m.author_id = d.user_id WHERE d.id = ?', doc)?.published ?? null;
}

/* drafts already pointing at someone else's map: let go (on every start; cheap, and a no-op once clean) */
export function dropForeignPublished(sql: Sql): number {
  return sql.run('UPDATE map_drafts SET published = NULL WHERE published IS NOT NULL AND NOT EXISTS (SELECT 1 FROM maps m WHERE m.id = map_drafts.published AND m.author_id = map_drafts.user_id)').changes;
}
