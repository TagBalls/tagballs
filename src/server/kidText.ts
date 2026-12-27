import type { Sql, UserRow } from './db';
import { KID_BAND } from '../shared/age';
import { KID_LIMITS_LIVE } from '../shared/privacyLive';

type KidKind = 'line' | 'invite' | 'request' | 'text';

type Who = Pick<UserRow, 'id'> & { age_band?: string | null };

const kidOf = (sql: Sql, to: Who | number): number | null => {
  if (!KID_LIMITS_LIVE) return null;
  if (typeof to === 'number') return sql.get<{ age_band: string | null }>('SELECT age_band FROM users WHERE id = ?', to)?.age_band === KID_BAND ? to : null;
  return to.age_band === KID_BAND ? to.id : null;
};

/* May `authors`' words (and names) of this kind be stored or shown for `to`? Always yes for an account 13 or older, for
   the site's own lines (no author) and for the account itself. */
export function kidMayRead(sql: Sql, to: Who | number, authors: number | null | readonly (number | null)[], kind: KidKind): boolean {
  const kid = kidOf(sql, to);
  if (kid === null) return true;
  const ids = (Array.isArray(authors) ? authors : [authors]).filter((a): a is number => typeof a === 'number' && a !== kid);
  if (!ids.length) return true;
  if (kind === 'text') return false;
  if (kind === 'request') return true;
  return ids.every((a) => !!sql.get('SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ?', kid, a));
}

/* A name typed by `viewerId` that is an account hidden from them (privacy.ts profileHidden): an under-13 account they
   aren't friends with, or one waiting to be deleted. Routes that take a name answer as for a name nobody has. */
export const unseenBy = (sql: Sql, to: UserRow & { delete_at?: number }, viewerId: number) =>
  to.id !== viewerId && ((to.delete_at ?? 0) > 0 || !kidMayRead(sql, to, viewerId, 'line'));
