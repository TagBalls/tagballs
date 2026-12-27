import type { Sql } from './db';
import { ROLLING_K } from '../shared/winTarget';

/* the player's newest ROLLING_K saved games' results, newest first: the profile's Rolling 300 (history.ts statTables,
   the same rows and order). One indexed read of up to ROLLING_K rows (gp_user), for the player's own profile and their
   end screen when they picked a target */
export function lastResults(sql: Sql, userId: number, k = ROLLING_K): number[] {
  return sql.all<{ result: number }>(
    `SELECT gp.result FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ? ORDER BY gp.ended DESC, gp.game_id DESC LIMIT ${Math.max(0, Math.floor(k))}`,
    userId,
  ).map((r) => r.result);
}
