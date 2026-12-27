import type { Db, Sql } from './db';
import type { MapDef } from '../shared/map';
import { BUILTIN_BY_ID, setRemovedBuiltins } from '../shared/maps';

export const DELETED_MSG = 'This map was deleted.';

export function removedSchema(sql: Sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS builtin_removed (id TEXT PRIMARY KEY, by_id INTEGER NOT NULL, by_name TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'archived')");
  try {
    sql.exec("ALTER TABLE builtin_removed ADD COLUMN kind TEXT NOT NULL DEFAULT 'archived'");
  } catch {
    /* already there */
  }
  sql.exec('CREATE TABLE IF NOT EXISTS builtin_skips (map_id TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0)');
}

interface StateRow { id: string; kind: string; by_name: string; at: number }
const rowsOf = (sql: Sql) => sql.all<StateRow>('SELECT id, kind, by_name, at FROM builtin_removed ORDER BY at');

/* deleted ids and when, as World last read them (this process only: rooms and browsers just need "delisted") */
let deleted = new Map<string, number>();
export const isDeletedBuiltin = (id: string | null | undefined) => !!id && deleted.has(id);
export function applyStoredRemoved(sql: Sql) {
  const rows = rowsOf(sql);
  deleted = new Map(rows.filter((r) => r.kind === 'deleted').map((r) => [r.id, r.at]));
  setRemovedBuiltins(rows.map((r) => r.id));
}

/* a room for a deleted built-in map: refused (api.ts wraps opts.createRoom with this, so groups, cups, scrims, Endless
   and custom games all go through it) */
export function noDeletedRooms<A extends unknown[], R>(f: (def: MapDef, ...a: A) => R): (def: MapDef, ...a: A) => R {
  return (def, ...a) => {
    if (isDeletedBuiltin(def?.id)) throw new Error(DELETED_MSG);
    return f(def, ...a);
  };
}

/* a public game's skip vote passed on this map (rooms report every skip: worker.ts test-skip, index.ts) */
export function recordSkip(db: Db, id: string, now = Date.now()) {
  if (!BUILTIN_BY_ID[id]) return;
  db.sql.run('INSERT INTO builtin_skips (map_id, n, last) VALUES (?, 1, ?) ON CONFLICT(map_id) DO UPDATE SET n = n + 1, last = excluded.last', id, now);
}

