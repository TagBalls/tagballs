import type { Sql } from './db';

type StreakOutcome = 'win' | 'loss' | 'left' | 'draw';
/* now: wins in a row after this game; best: the most ever; ended: the streak this game ended (2 or more) */
export interface StreakView { now: number; best: number; ended?: number }

export function streaksSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS win_streaks (user_id INTEGER PRIMARY KEY, cur INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0)');
}

export function streakOf(sql: Sql, userId: number): StreakView {
  const r = sql.get<{ cur: number; best: number }>('SELECT cur, best FROM win_streaks WHERE user_id = ?', userId);
  return { now: r?.cur ?? 0, best: r?.best ?? 0 };
}

/* one game's outcome for one account; answers the streak after it */
export function noteStreak(sql: Sql, userId: number, outcome: StreakOutcome, now = Date.now()): StreakView {
  const was = streakOf(sql, userId);
  if (outcome === 'draw') return was;
  if (outcome === 'win') {
    const cur = was.now + 1, best = Math.max(was.best, cur);
    sql.run('INSERT INTO win_streaks (user_id, cur, best, updated) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET cur = excluded.cur, best = excluded.best, updated = excluded.updated', userId, cur, best, now);
    return { now: cur, best };
  }
  if (was.now > 0) sql.run('UPDATE win_streaks SET cur = 0, updated = ? WHERE user_id = ?', now, userId);
  return { now: 0, best: was.best, ...(was.now >= 2 ? { ended: was.now } : {}) };
}

/* an account is going */
export function deleteStreaksOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM win_streaks WHERE user_id = ?', userId);
}
