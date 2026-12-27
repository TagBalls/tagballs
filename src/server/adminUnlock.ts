import type { Sql, UserRow } from './db';
import { MAX_DEGREE } from '../shared/protocol';

export const unlocksAllById = (sql: Sql, userId: number) =>
  false;

/* the degree that unlocks are checked against; a prestiged account keeps every degree unlock (prestige.ts) */
export const unlockLevel = (u: Pick<UserRow, 'admin' | 'name' | 'settings'> & { prestige?: number | null }, level: number) =>
  ((u.prestige ?? 0) > 0 ? Math.max(level, MAX_DEGREE) : level);
