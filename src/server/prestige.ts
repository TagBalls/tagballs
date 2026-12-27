import { MAX_DEGREE, levelForXp, xpForLevel } from '../shared/protocol';
import type { Sql, UserRow } from './db';

export function prestigeSchema(sql: Sql) {
  for (const col of ['prestige', 'prestige_xp']) {
    try {
      sql.exec(`ALTER TABLE users ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE TABLE IF NOT EXISTS prestige_log (user_id INTEGER NOT NULL, n INTEGER NOT NULL, xp INTEGER NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS prestige_log_user ON prestige_log(user_id, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS users_degree ON users(prestige, xp)');
}

type PrestigeRow = Pick<UserRow, 'id' | 'xp'> & { prestige?: number | null; prestige_xp?: number | null };

/* where the circle starts again */
const PRESTIGE_START_XP = xpForLevel(1);
export const prestigeOf = (u: { prestige?: number | null } | null | undefined) => Math.max(0, Number(u?.prestige ?? 0) || 0);
const canPrestige = (u: Pick<UserRow, 'xp'>) => levelForXp(u.xp) >= MAX_DEGREE;

/* Restarts the degree at 1. An error, or the new count. One statement does the check and the change, so two clicks
   (or two tabs) can't prestige twice from one 360°. */
export function prestige(sql: Sql, userId: number, now = Date.now()): { error: string } | { prestige: number; xp: number } {
  const u = sql.get<PrestigeRow>('SELECT id, xp, prestige, prestige_xp FROM users WHERE id = ?', userId);
  if (!u) return { error: 'No such player.' };
  if (!canPrestige(u)) return { error: `Prestige opens at ${MAX_DEGREE}°.` };
  const r = sql.run(
    'UPDATE users SET prestige = prestige + 1, prestige_xp = prestige_xp + (xp - ?), xp = ? WHERE id = ? AND xp = ? AND xp >= ?',
    PRESTIGE_START_XP, PRESTIGE_START_XP, userId, u.xp, xpForLevel(MAX_DEGREE),
  );
  if (!r.changes) return { error: 'Try again.' };
  const n = prestigeOf(u) + 1;
  sql.run('INSERT INTO prestige_log (user_id, n, xp, at) VALUES (?, ?, ?, ?)', userId, n, u.xp, now);
  console.log(`prestige: user ${userId} to ${n} (had ${u.xp} XP)`);
  return { prestige: n, xp: PRESTIGE_START_XP };
}

