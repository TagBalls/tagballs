import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { mapQuality } from '../shared/mapQuality';
import { MINI_BY_ID } from '../shared/minis';
import { wilson } from './mapRank';
import { logStaff } from './staff';

const PARTY_POOL = {
  /* map quality (shared/mapQuality.ts) */
  quality: 50,
  /* votes (likes and dislikes) and the Wilson lower bound on the like share */
  votes: 5,
  wilson: 0.45,
  /* at most this many community maps in the pool, best liked first */
  max: 30,
} as const;

const ready = new WeakSet<Sql>();
function schema(sql: Sql) {
  if (ready.has(sql)) return;
  sql.exec('CREATE TABLE IF NOT EXISTS party_veto (map_id TEXT PRIMARY KEY, by INTEGER, at INTEGER NOT NULL)');
  ready.add(sql);
}

interface PartyMapRow {
  id: string;
  name: string;
  author: string;
  game: string;
  gameName: string;
  quality: number;
  up: number;
  down: number;
  wilson: number;
  /* good enough (quality, votes, likes) */
  qualifies: boolean;
  veto: boolean;
  /* in the pool now: qualifies, not vetoed, within the best PARTY_POOL.max */
  inPool: boolean;
}

/* every public mini-game map for a finished game, with how it stands */
export function partyCandidates(db: Db): PartyMapRow[] {
  schema(db.sql);
  const vetoed = new Set(db.sql.all<{ map_id: string }>('SELECT map_id FROM party_veto').map((r) => r.map_id));
  const rows: PartyMapRow[] = [];
  for (const r of db.sql.all<{ id: string; name: string; author: string; def: string }>("SELECT id, name, author, def FROM maps WHERE json_extract(def, '$.mode') = 'mini' AND COALESCE(visibility, 'public') = 'public' ORDER BY updated DESC LIMIT 500")) {
    let def: MapDef;
    try {
      def = JSON.parse(r.def) as MapDef;
    } catch {
      continue;
    }
    const game = def.mini ? MINI_BY_ID[def.mini] : undefined;
    if (!game || game.hidden) continue;
    const t = db.voteTotal(r.id);
    const w = wilson(t.up, t.down);
    const quality = mapQuality(def).score;
    const qualifies = quality >= PARTY_POOL.quality && t.up + t.down >= PARTY_POOL.votes && w >= PARTY_POOL.wilson;
    rows.push({ id: r.id, name: r.name, author: r.author, game: game.id, gameName: game.name, quality, up: t.up, down: t.down, wilson: Math.round(w * 1000) / 1000, qualifies, veto: vetoed.has(r.id), inPool: false });
  }
  const pool = rows.filter((x) => x.qualifies && !x.veto).sort((a, b) => b.wilson - a.wilson || b.up - a.up).slice(0, PARTY_POOL.max);
  for (const x of pool) x.inPool = true;
  return rows.sort((a, b) => Number(b.inPool) - Number(a.inPool) || Number(b.qualifies) - Number(a.qualifies) || b.wilson - a.wilson);
}

export function setPartyVeto(db: Db, user: Pick<UserRow, 'id' | 'admin' | 'name'>, id: string, on: boolean): boolean {
  schema(db.sql);
  const row = db.mapById(id);
  if (!row) return false;
  if (on) db.sql.run('INSERT OR REPLACE INTO party_veto (map_id, by, at) VALUES (?, ?, ?)', id, user.id, Date.now());
  else db.sql.run('DELETE FROM party_veto WHERE map_id = ?', id);
  let name = id;
  try {
    name = (JSON.parse(row.def) as MapDef).name ?? id;
  } catch {
    /* the id will do */
  }
  logStaff(db.sql, user, on ? 'party veto' : 'party unveto', { kind: 'map', ref: id, name });
  return true;
}
