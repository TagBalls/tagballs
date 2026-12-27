/* Race records (shared/modes.ts): each signed-in player's best lap and best race on each map, saved with the game
 (records.ts recordGame, the same path on Node and on Cloudflare's World). Best race counts only for a plain race of
 the default laps; best lap counts in a race or a time trial on standard rules (ModeResult.recOk). Read by
 GET /api/race/<map id>: the top times and yours. */
import { TICK_RATE } from '../shared/constants';
import type { ModeResult } from '../shared/modes';
import type { Sql } from './db';

/* a best race only counts over this many laps (the default) */
const RECORD_LAPS = 3;
/* faster than this is a broken course, not a record */
const MIN_LAP = 2 * TICK_RATE;

const ready = new WeakSet<Sql>();
function raceSchema(sql: Sql) {
  if (ready.has(sql)) return;
  sql.exec('CREATE TABLE IF NOT EXISTS race_records (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, kind TEXT NOT NULL, ticks INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (map_id, user_id, kind))');
  sql.exec('CREATE INDEX IF NOT EXISTS race_records_board ON race_records(map_id, kind, ticks)');
  ready.add(sql);
}

function keep(sql: Sql, mapId: string, userId: number, kind: 'lap' | 'race', ticks: number, now: number) {
  const old = sql.get<{ ticks: number }>('SELECT ticks FROM race_records WHERE map_id = ? AND user_id = ? AND kind = ?', mapId, userId, kind);
  if (old && old.ticks <= ticks) return;
  sql.run('INSERT OR REPLACE INTO race_records (map_id, user_id, kind, ticks, at) VALUES (?, ?, ?, ?, ?)', mapId, userId, kind, ticks, now);
}

/* a finished race's times, for its signed-in runners */
export function saveRaceRuns(sql: Sql, mapId: string, r: ModeResult | undefined, now: number) {
  if (!r || r.k !== 'race' || !r.recOk) return;
  raceSchema(sql);
  for (const row of r.rows) {
    if (!row.userId) continue;
    if (row.best !== undefined && row.best >= MIN_LAP) keep(sql, mapId, row.userId, 'lap', row.best, now);
    if (row.time !== undefined && r.style === 0 && r.laps === RECORD_LAPS && row.time >= MIN_LAP * RECORD_LAPS) keep(sql, mapId, row.userId, 'race', row.time, now);
  }
}

interface RaceTime { ticks: number; name: string; at: number }
export interface RaceBoard { lap: RaceTime[]; race: RaceTime[]; mine?: { lap?: number; race?: number } }

export function raceBoard(sql: Sql, mapId: string, viewer: number | null): RaceBoard {
  raceSchema(sql);
  const top = (kind: string) => sql.all<{ ticks: number; name: string; display_name: string | null; at: number }>(
    'SELECT r.ticks, r.at, u.name, u.display_name FROM race_records r JOIN users u ON u.id = r.user_id WHERE r.map_id = ? AND r.kind = ? ORDER BY r.ticks, r.at LIMIT 10',
    mapId, kind,
  ).map((x) => ({ ticks: x.ticks, name: x.display_name || x.name, at: x.at }));
  const out: RaceBoard = { lap: top('lap'), race: top('race') };
  if (viewer) {
    const mine = sql.all<{ kind: string; ticks: number }>('SELECT kind, ticks FROM race_records WHERE map_id = ? AND user_id = ?', mapId, viewer);
    out.mine = Object.fromEntries(mine.map((m) => [m.kind, m.ticks]));
  }
  return out;
}
