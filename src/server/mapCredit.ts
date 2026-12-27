import type { Db, Sql } from './db';
import type { MapDef } from '../shared/map';

import { classicgameNameOwner } from './classicgame';
import { IMPORTER_SHARE } from '../shared/mapCredit';

const CREDIT = {
  /* the publisher's share of royalty plays on a credited map (shared/mapCredit.ts, so the publish box says the same) */
  importerShare: IMPORTER_SHARE,
  holdMaxPlays: 660,
} as const;

export function mapCreditSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS map_credit (map_id TEXT PRIMARY KEY, plays INTEGER NOT NULL DEFAULT 0, held INTEGER NOT NULL DEFAULT 0, claimed_by INTEGER, paid INTEGER NOT NULL DEFAULT 0)');
}

const nameKey = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, '');

/* The original author a map credits, when its royalties split: not a remix, a real name, and not the publisher. */
function creditOf(def: Pick<MapDef, 'source' | 'author'>): { name: string; url?: string } | null {
  const s = def.source;
  if (!s || typeof s.author !== 'string' || String(s.from ?? '').startsWith('Remix of')) return null;
  const name = s.author.trim();
  if (!nameKey(name) || nameKey(name) === 'unknown' || nameKey(name) === nameKey(def.author ?? '')) return null;
  return { name, url: s.url };
}

type Row = { map_id: string; plays: number; held: number; claimed_by: number | null; paid: number };
const rowOf = (sql: Sql, mapId: string): Row => sql.get<Row>('SELECT * FROM map_credit WHERE map_id = ?', mapId) ?? { map_id: mapId, plays: 0, held: 0, claimed_by: null, paid: 0 };
const save = (sql: Sql, r: Row) =>
  sql.run(
    'INSERT INTO map_credit (map_id, plays, held, claimed_by, paid) VALUES (?, ?, ?, ?, ?) ON CONFLICT(map_id) DO UPDATE SET plays = excluded.plays, held = excluded.held, claimed_by = excluded.claimed_by, paid = excluded.paid',
    r.map_id, r.plays, r.held, r.claimed_by, r.paid,
  );

function claimant(db: Db, r: Row, name: string): number | null {
  return r.claimed_by ?? classicgameNameOwner(db.sql, name);
}

function defOf(db: Db, mapId: string): (MapDef & { author_id: number | null }) | null {
  const row = db.mapById(mapId) as { def: string; author_id: number | null } | undefined;
  return row ? { ...(JSON.parse(row.def) as MapDef), author_id: row.author_id } : null;
}

/* pays out what's held for this map to its claimant */
function release(db: Db, r: Row, to: number, now: number) {
  if (r.held <= 0) return 0;
  const n = r.held;
  
  r.held = 0;
  r.paid += n;
  return n;
}

/* An admin links a map's credit to an account (the original author proved who they are), or clears the link. Pays
   anything held at once. Returns an error message, or null. */
export function linkCredit(db: Db, mapId: string, userId: number | null, now = Date.now()): string | null {
  const def = defOf(db, mapId);
  if (!def) return 'No such map.';
  if (!creditOf(def)) return 'This map doesn’t credit anyone else.';
  const r = rowOf(db.sql, mapId);
  r.claimed_by = userId;
  if (userId !== null) release(db, r, userId, now);
  save(db.sql, r);
  return null;
}

/* For the map page: who's credited, the split, and whether it's claimed (account name) or how much is held. */
interface CreditView { name: string; url?: string; keep: number; claimed: string | null; held: number }
export function creditView(db: Db, mapId: string): CreditView | null {
  const def = defOf(db, mapId);
  const c = def ? creditOf(def) : null;
  if (!c) return null;
  const r = rowOf(db.sql, mapId);
  const owner = claimant(db, r, c.name);
  return { name: c.name, url: c.url, keep: Math.round(CREDIT.importerShare * 100), claimed: owner !== null ? db.userById(owner)?.name ?? null : null, held: r.held };
}
