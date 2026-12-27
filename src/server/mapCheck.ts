/* World's map checks, run off World (a check can take seconds of CPU and World answers every API call):
   - daily-check: one seed step of today's generated maps (dailyGen.ts checkStepSliced), asked step by step;
   - quality-check: every built-in map's quality score, with World's edits to them (mapQuality.ts), kept in the
     object's own SQLite by map content and scorer version, so a restart scores only maps that changed.
   One Worker: GameRooms by those names answer them (worker.ts sets GameRoom.helperPaths). Three Workers: MapCheck
   objects in the helpers Worker (helpersWorker.ts), reached through World's MAP_CHECK binding. Either way the kept
   scores are a cache: a new home starts empty and scores every map once (about 2.4 s of CPU, off World). */
import { checkStepSliced } from './dailyGen';
import { builtinScoresCached, type QualityStore } from './mapQuality';
import { setBuiltinOverrides } from '../shared/maps';
import type { MapDef } from '../shared/map';
import { IN_JSON, jsonList } from './sqlChunks';

export async function mapCheckFetch(u: URL, req: Request, sql: SqlStorage): Promise<Response | null> {
  /* from home base: every built-in map's quality score, with its edits to them (mapQuality.ts), so it never scores them */
  if (u.pathname === '/__internal/builtin-quality' && req.method === 'POST') {
    const b = (await req.json().catch(() => ({}))) as { overrides?: Record<string, MapDef> };
    if (b.overrides && typeof b.overrides === 'object') setBuiltinOverrides(b.overrides);
    /* (kept scores, and a map a turn for the rest: other objects sharing this isolate keep going meanwhile) */
    const r = await builtinScoresCached(qualityStore(sql));
    return Response.json({ scores: r.scores, scored: r.scored, kept: r.kept });
  }
  /* from home base: check one seed step of today's generated map (dailyGen.ts), so its CPU is spent here, not there */
  if (u.pathname === '/__internal/daily-check') {
    const r = Number(u.searchParams.get('r'));
    /* (in slices: other objects sharing this isolate keep going meanwhile) */
    return Response.json(Number.isInteger(r) && r >= 0 && r < 16 ? await checkStepSliced(u.searchParams.get('id') ?? '', r) : { ok: false, none: true });
  }
  return null;
}

/* The built-in maps' quality scores kept by the helper object (quality-check: mapQuality.ts
   builtinScoresCached): key (scorer version and map content hash) to score; a run drops the keys it didn't use */
function qualityStore(sql: SqlStorage): QualityStore {
  sql.exec('CREATE TABLE IF NOT EXISTS quality_scores (k TEXT PRIMARY KEY, score REAL NOT NULL, run INTEGER NOT NULL)');
  const run = Date.now();
  return {
    get(keys) {
      const out = new Map<string, number>();
      for (const row of sql.exec(`SELECT k, score FROM quality_scores WHERE k IN ${IN_JSON}`, jsonList(keys)).toArray()) out.set(String(row.k), Number(row.score));
      return out;
    },
    keep(rows, used) {
      for (const [k, score] of rows) sql.exec('INSERT OR REPLACE INTO quality_scores (k, score, run) VALUES (?, ?, ?)', k, score, run);
      sql.exec(`UPDATE quality_scores SET run = ? WHERE k IN ${IN_JSON}`, run, jsonList(used));
      sql.exec('DELETE FROM quality_scores WHERE run <> ?', run);
    },
  };
}
