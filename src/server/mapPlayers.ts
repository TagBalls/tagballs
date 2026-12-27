/* Players per map (the Maps page's numbers, mapPlaces.ts): map_players holds one row per map and signed-in player who
   finished a game on it (WITHOUT ROWID, keyed by both). The score job (mapScores.ts refreshMapRanks) adds the pairs from
   the game records written since its last run (the game_players ended index; all of them once, the first time) and
   adds the pairs that were new to map_rank.players (every map is counted once, after the first fill). A pair leaves
   only with its account (dropMapPlayer, which takes it off the count too), so the sum stays exact: a run costs the new game records, never a recount, and no list or map page
   ever counts anyone.
   Guests and players with stats off have no game record, so they are not counted. */
import type { Db, Sql } from './db';

const MAP_PLAYERS_SINCE_KEY = 'map_players_since';
const made = new WeakSet<object>();
export function mapPlayersSchema(sql: Sql) {
  if (made.has(sql)) return;
  made.add(sql);
  sql.exec('CREATE TABLE IF NOT EXISTS map_players (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (map_id, user_id)) WITHOUT ROWID');
}

/* Adds the pairs from game records that ended since the last call (a minute's overlap: a pair already there writes
   nothing and counts nothing), every record the first time (one statement). Answers how many new players each map got,
   so a 5-minute run adds them to map_rank.players without counting anyone again; null after the first fill (the run
   that follows it is a full one and counts every map). */
export function syncMapPlayers(db: Db, now: number): Map<string, number> | null {
  const sql = db.sql;
  mapPlayersSchema(sql);
  const since = Number(db.setting(MAP_PLAYERS_SINCE_KEY) ?? -1);
  const added = new Map<string, number>();
  try {
    if (since < 0) sql.run('INSERT OR IGNORE INTO map_players (map_id, user_id) SELECT g.map_id, gp.user_id FROM game_players gp JOIN games g ON g.id = gp.game_id');
    else {
      const rows = sql.all<{ map_id: string; user_id: number }>('SELECT DISTINCT g.map_id, gp.user_id FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.ended >= ?', since - 60_000);
      for (const r of rows) if (sql.run('INSERT OR IGNORE INTO map_players (map_id, user_id) VALUES (?, ?)', r.map_id, r.user_id).changes) added.set(r.map_id, (added.get(r.map_id) ?? 0) + 1);
    }
  } catch {
    /* (no game records yet) */
    return added;
  }
  db.setSetting(MAP_PLAYERS_SINCE_KEY, String(now));
  return since < 0 ? null : added;
}

/* players per map, counted (a full run) */
export function playersFor(db: Db): Map<string, number> {
  mapPlayersSchema(db.sql);
  const out = new Map<string, number>();
  for (const r of db.sql.all<{ map_id: string; n: number }>('SELECT map_id, COUNT(*) n FROM map_players GROUP BY map_id')) out.set(r.map_id, r.n);
  return out;
}

/* A deleted account (db.ts deleteUser): its pairs go, and each map it played counts one player fewer. Rare, so the two
   statements walk the table rather than keep a second index on user_id for every game's write. */
export function dropMapPlayer(sql: Sql, userId: number) {
  try {
    sql.run('UPDATE map_rank SET players = MAX(0, players - 1) WHERE id IN (SELECT map_id FROM map_players WHERE user_id = ?)', userId);
    sql.run('DELETE FROM map_players WHERE user_id = ?', userId);
  } catch {
    /* (no table yet) */
  }
}
