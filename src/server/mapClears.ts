import type { Db, Sql } from './db';
import { DELETED_MAKER, type ClearKind, type MapClear } from '../shared/mapPin';
import { IN_JSON, jsonList } from './sqlChunks';

/* what a room reports */
export interface ClearReport { hash: string; userId: number; kind: ClearKind; ticks: number }

const ready = new WeakSet<Sql>();
export function clearsSchema(sql: Sql) {
  if (ready.has(sql)) return;
  /* one row per map hash and player: their best time */
  sql.exec('CREATE TABLE IF NOT EXISTS map_clears (hash TEXT NOT NULL, user_id INTEGER NOT NULL, kind TEXT NOT NULL, ticks INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (hash, user_id))');
  ready.add(sql);
}

/* from a room: kept if it's the player's first or best on that hash */
export function saveClear(db: Db, c: ClearReport, now = Date.now()): boolean {
  if (!c || typeof c.hash !== 'string' || !/^[a-z0-9]{2,32}$/.test(c.hash) || !Number.isInteger(c.userId) || !Number.isInteger(c.ticks) || c.ticks < 0 || (c.kind !== 'cap' && c.kind !== 'finish')) return false;
  if (!db.userById(c.userId)) return false;
  clearsSchema(db.sql);
  const had = db.sql.get<{ ticks: number }>('SELECT ticks FROM map_clears WHERE hash = ? AND user_id = ?', c.hash, c.userId);
  if (had && had.ticks <= c.ticks) return true;
  db.sql.run('INSERT OR REPLACE INTO map_clears (hash, user_id, kind, ticks, at) VALUES (?, ?, ?, ?, ?)', c.hash, c.userId, c.kind, c.ticks, now);
  return true;
}

/* the best clear of `hash` by any of `who` (the publisher and co-editors), or null */
export function clearBy(db: Db, hash: string, who: number[]): MapClear | null {
  clearsSchema(db.sql);
  const ids = [...new Set(who.filter((x) => Number.isInteger(x)))];
  if (!ids.length) return null;
  const r = db.sql.get<{ uid: number; name: string; display_name: string | null; ticks: number; at: number; kind: ClearKind }>(
    `SELECT c.user_id uid, u.name, u.display_name, c.ticks, c.at, c.kind FROM map_clears c JOIN users u ON u.id = c.user_id WHERE c.hash = ? AND c.user_id IN ${IN_JSON} ORDER BY c.ticks, c.at LIMIT 1`,
    hash, jsonList(ids),
  );
  return r ? { by: r.display_name || r.name, ticks: r.ticks, at: r.at, kind: r.kind, uid: r.uid } : null;
}

/* who may clear for a publish: the publisher, the draft's editors and the map's editors (mapShares.ts) */
export function clearers(sql: Sql, userId: number, docs: (string | null | undefined)[]): number[] {
  const out = [userId];
  for (const d of docs) {
    if (!d) continue;
    try {
      for (const r of sql.all<{ user_id: number }>("SELECT s.user_id FROM map_shares s WHERE s.status = 'active' AND (s.doc = ? OR s.doc IN (SELECT md.id FROM map_drafts md JOIN maps mm ON mm.id = md.published AND mm.author_id = md.user_id WHERE md.published = ?))", d, d)) out.push(r.user_id);
    } catch {
      /* no shares table */
    }
  }
  return out;
}

/* the clear on a version, written when it's published */
export function stampClear(sql: Sql, mapId: string, c: MapClear) {
  const v = sql.get<{ id: number }>('SELECT id FROM map_versions WHERE map_id = ? ORDER BY id DESC LIMIT 1', mapId);
  if (v) sql.run('UPDATE map_versions SET clear_by = ?, clear_ticks = ?, clear_at = ?, clear_uid = ? WHERE id = ?', c.by, c.ticks, c.at, c.uid ?? null, v.id);
}

/* a version's clear as shown: its stamp, by the account's name now ("Deleted player" once it is gone; a stamp from
   before clear_uid keeps the name it was written with) */
export function versionClear(sql: Sql, versionId: number): MapClear | null {
  const r = sql.get<{ clear_by: string | null; clear_ticks: number | null; clear_at: number | null; clear_uid: number | null; name: string | null; display_name: string | null }>(
    'SELECT v.clear_by, v.clear_ticks, v.clear_at, v.clear_uid, u.name, u.display_name FROM map_versions v LEFT JOIN users u ON u.id = v.clear_uid WHERE v.id = ?', versionId,
  );
  if (!r?.clear_by) return null;
  const by = r.clear_uid === null ? r.clear_by : r.name ? r.display_name || r.name : DELETED_MAKER;
  return { by, ticks: r.clear_ticks ?? 0, at: r.clear_at ?? 0, kind: 'cap', ...(r.clear_uid !== null ? { uid: r.clear_uid } : {}) };
}
