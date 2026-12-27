/* A player's showboats over every saved game (showboatTrack.ts measures them, records.ts saves them): the longest,
   how many showboat caps (and the longest one), and how many showboats they denied. One row per player, added to
   after each game that counts for their stats (not with stats off, not a custom-rules game), like game_players. */
import type { Sql } from './db';

interface ShowboatTotals { longest: number; caps: number; denies: number; bestCap: number }

export function showboatSchema(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS showboat_stats (
    user_id INTEGER PRIMARY KEY,
    longest INTEGER NOT NULL DEFAULT 0,
    caps INTEGER NOT NULL DEFAULT 0,
    denies INTEGER NOT NULL DEFAULT 0,
    best_cap INTEGER NOT NULL DEFAULT 0
  )`);
}

export function showboatTotals(sql: Sql, userId: number): ShowboatTotals {
  const r = sql.get<{ longest: number; caps: number; denies: number; best_cap: number }>('SELECT longest, caps, denies, best_cap FROM showboat_stats WHERE user_id = ?', userId);
  return { longest: r?.longest ?? 0, caps: r?.caps ?? 0, denies: r?.denies ?? 0, bestCap: r?.best_cap ?? 0 };
}

/* one game's showboats (ms) added to the player's totals */
export function addShowboats(sql: Sql, userId: number, g: { longest: number; caps: number[]; denies: number[] }) {
  const best = g.caps.length ? Math.max(...g.caps) : 0;
  sql.run(
    `INSERT INTO showboat_stats (user_id, longest, caps, denies, best_cap) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET longest = MAX(longest, excluded.longest), caps = caps + excluded.caps,
     denies = denies + excluded.denies, best_cap = MAX(best_cap, excluded.best_cap)`,
    userId, Math.round(g.longest), g.caps.length, g.denies.length, Math.round(best),
  );
}

export function deleteShowboatsOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM showboat_stats WHERE user_id = ?', userId);
}
