import type { Sql } from './db';

/* the active, credited editor rows on published maps; m is the map, d its maker's draft, s the share */
const CREDITED = `map_shares s JOIN map_drafts d ON d.id = s.doc JOIN maps m ON m.id = d.published
  WHERE d.user_id = m.author_id AND s.owner_id = m.author_id AND s.status = 'active' AND s.role = 'editor' AND s.edited IS NOT NULL`;

/* the published maps a player is a credited co-editor of, as a subquery with one parameter (their id) */
export const CO_EDITED = `SELECT d.published FROM ${CREDITED} AND s.user_id = ?`;

export function coEditorsSchema(sql: Sql) {
  try {
    sql.exec('ALTER TABLE map_shares ADD COLUMN edited INTEGER');
  } catch {
    return;
  }
  /* new column: editors who saved a version before (map_versions.by_id) count as having edited */
  try {
    sql.run(`UPDATE map_shares SET edited = (SELECT MIN(v.at) FROM map_versions v JOIN map_drafts d ON d.id = map_shares.doc
      WHERE v.by_id = map_shares.user_id AND (v.map_id = d.id OR v.map_id = d.published)) WHERE role = 'editor' AND edited IS NULL`);
  } catch {
    /* a fresh database: nothing to carry over */
  }
}

interface CoEditor { id: number; name: string; display: string | null }

/* a map's credited editors, first to edit first */
export function mapEditors(sql: Sql, mapId: string): CoEditor[] {
  if (!mapId.startsWith('u-')) return [];
  return sql
    .all<{ id: number; name: string; display_name: string | null }>(
      `SELECT u.id, u.name, u.display_name, MIN(s.edited) e FROM ${CREDITED.replace('WHERE', 'JOIN users u ON u.id = s.user_id WHERE')} AND m.id = ? GROUP BY u.id ORDER BY e, u.id LIMIT 12`,
      mapId,
    )
    .map((r) => ({ id: r.id, name: r.name, display: r.display_name || null }));
}
export const editorIdsOf = (sql: Sql, mapId: string) => mapEditors(sql, mapId).map((e) => e.id);
/* names as shown (display name, else account name) */
export const editorNamesOf = (sql: Sql, mapId: string) => mapEditors(sql, mapId).map((e) => e.display || e.name);

/* several maps' credited editors' names at once (lists, rotation, rooms); maps without any are left out */
export function editorsFor(sql: Sql, mapIds: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const id of new Set(mapIds)) {
    if (!id.startsWith('u-')) continue;
    const names = editorNamesOf(sql, id);
    if (names.length) out.set(id, names);
  }
  return out;
}

/* the map search index names credited editors: re-index the map a draft publishes to (or a player's maps) */
export function reindexDoc(sql: Sql, doc: string) {
  try {
    sql.run('INSERT OR IGNORE INTO map_dirty (id) SELECT published FROM map_drafts WHERE id = ? AND published IS NOT NULL', doc);
  } catch {
    /* no index yet */
  }
}
export function reindexUser(sql: Sql, userId: number) {
  try {
    sql.run('INSERT OR IGNORE INTO map_dirty (id) SELECT d.published FROM map_shares s JOIN map_drafts d ON d.id = s.doc WHERE s.user_id = ? AND d.published IS NOT NULL', userId);
  } catch {
    /* no index yet */
  }
}

export function markEdited(sql: Sql, doc: string, userIds: readonly number[], now = Date.now()): number[] {
  const fresh: number[] = [];
  for (const id of new Set(userIds)) {
    if (!Number.isInteger(id)) continue;
    if (sql.run("UPDATE map_shares SET edited = ? WHERE doc = ? AND user_id = ? AND status = 'active' AND role = 'editor' AND edited IS NULL", now, doc, id).changes) fresh.push(id);
  }
  if (fresh.length) reindexDoc(sql, doc);
  return fresh;
}
