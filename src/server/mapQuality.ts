/* The map list's quality scores (shared/mapQuality.ts): every entry gets `quality`, and the hot and top sorts leave out
 maps under DRAFT_QUALITY. Published maps are scored once per saved version (cached by id and update time); built-in
 ones are cached by the shared scorer. */
import { DRAFT_QUALITY, QUALITY_VERSION, mapQuality, type QDef } from '../shared/mapQuality';
import type { MapDef } from '../shared/map';
import { BUILTIN_BY_ID } from '../shared/maps';
import type { Db } from './db';

/* the sorts that rank by votes, plays lately or likes */
export const QUALITY_SORTS = new Set(['hot', 'trending', 'hotnew', 'top', 'likes', 'ratio']);

const published = new Map<string, { updated: number; score: number }>();

const seeded = new Map<string, { def: MapDef; score: number }>();
export function seedBuiltinQuality(scores: Record<string, number>) {
  for (const [id, score] of Object.entries(scores)) {
    const def = BUILTIN_BY_ID[id];
    if (def && Number.isFinite(score)) seeded.set(id, { def, score });
  }
}

/* A map's score key: the scorer's version and a hash of everything the scorer reads (QDef's fields), so a stored
   score is used only for the same map content scored the same way */
function qualityKey(def: QDef): string {
  const s = JSON.stringify([def.tiles, def.mode, def.spawnZones, def.gravity, def.wallMat, def.shapes, def.drawn, def.layers, def.holdWin, def.goal]);
  /* (two FNV-1a passes with different seeds: 64 bits, plenty for a few hundred maps) */
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `${QUALITY_VERSION}:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}:${s.length}`;
}

export interface QualityStore {
  get(keys: string[]): Map<string, number>;
  keep(rows: [string, number][], used: string[]): void;
}
/* (async: a map that has to be scored is scored a turn at a time, as builtinScoresSliced, so the rooms sharing the
   helper's isolate keep their ticks; the kept ones cost nothing) */
export async function builtinScoresCached(store: QualityStore, wait: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<{ scores: Record<string, number>; scored: number; kept: number }> {
  const entries = Object.entries(BUILTIN_BY_ID).map(([id, def]) => ({ id, def, key: qualityKey(def) }));
  const have = store.get(entries.map((e) => e.key));
  const scores: Record<string, number> = {};
  const fresh: [string, number][] = [];
  for (const e of entries) {
    const hit = have.get(e.key);
    if (hit !== undefined && Number.isFinite(hit)) scores[e.id] = hit;
    else {
      scores[e.id] = mapQuality(e.def).score;
      fresh.push([e.key, scores[e.id]]);
      await wait();
    }
  }
  store.keep(fresh, entries.map((e) => e.key));
  return { scores, scored: fresh.length, kept: entries.length - fresh.length };
}

export function qualityOf(db: Db, m: { id: string; tiles?: unknown; updated?: unknown }): number {
  const b = BUILTIN_BY_ID[m.id];
  if (b) {
    const s = seeded.get(m.id);
    return s && s.def === b ? s.score : mapQuality(b).score;
  }
  const hit = published.get(m.id);
  if (hit && hit.updated === m.updated) return hit.score;
  let def = Array.isArray(m.tiles) ? (m as unknown as MapDef) : null;
  let updated = typeof m.updated === 'number' ? m.updated : 0;
  if (!def) {
    const row = db.sql.get<{ def: string; updated: number }>('SELECT def, updated FROM maps WHERE id = ?', m.id);
    if (!row) return 0;
    def = JSON.parse(row.def) as MapDef;
    updated = row.updated;
  }
  const score = mapQuality(def).score;
  published.set(m.id, { updated, score });
  return score;
}

export function warmBuiltinQuality(later: (f: () => void) => void = (f) => void setTimeout(f, 0)) {
  const list = Object.values(BUILTIN_BY_ID).filter((d) => seeded.get(d.id)?.def !== d);
  let i = 0;
  const step = () => {
    if (i >= list.length) return;
    mapQuality(list[i++]);
    later(step);
  };
  later(step);
}

/* `own`: the viewer's own maps, which always list, so a map you just published shows up in every sort for you */
export function withQuality<T extends { id: string }>(db: Db, maps: T[], sort: string | null, own?: Set<string>): (T & { quality: number })[] {
  const out = maps.map((m) => ({ ...m, quality: qualityOf(db, m) }));
  return sort && QUALITY_SORTS.has(sort) ? out.filter((m) => m.quality >= DRAFT_QUALITY || !!own?.has(m.id)) : out;
}
