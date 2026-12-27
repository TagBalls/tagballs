import type { Sql, UserRow } from './db';
import { blockedAmong, FriendsKept } from './friendsShown';
import { avatarOf } from '../shared/avatars';
import { isPlus } from './store';
import { PLACE_FACES, type PlaceFace } from '../shared/hangoutPlaces';

/* the friends an account may see, by name (World's FriendsKept; one per World, api.ts) */
export class ShownFriends {
  constructor(readonly kept = new FriendsKept()) {}
  names(sql: Sql, userId: number, now = Date.now()): ReadonlySet<string> {
    return this.kept.names(sql, userId, now);
  }
  /* (the first reviews' name for it) */
  of(sql: Sql, userId: number, now = Date.now()): ReadonlySet<string> {
    return this.names(sql, userId, now);
  }
}

/* of `names`, the friends this account may see and follow: shown (mayShowFriend) and not blocked either way */
export function followable(sql: Sql, shown: ReadonlySet<string>, user: UserRow, names: Iterable<string>): Set<string> {
  const fr = new Set<string>();
  for (const n of names) if (n !== user.name && shown.has(n)) fr.add(n);
  if (!fr.size) return fr;
  for (const n of blockedAmong(sql, user.id, fr)) fr.delete(n);
  return fr;
}

/* a face: the columns lite() reads and the three JSON fields avatarOfRow reads, pulled in SQL */
const FACE_SQL =
  "SELECT u.name AS name, u.display_name AS display_name, u.flair AS flair, u.plus_until AS plus_until, CASE WHEN json_valid(u.settings) THEN json_extract(u.settings, '$.avatar') END AS avatar, CASE WHEN json_valid(u.settings) THEN json_extract(u.settings, '$.ffaColor') END AS color, CASE WHEN json_valid(u.cosmetics) THEN json_extract(u.cosmetics, '$.skin') END AS skin FROM json_each(?) j JOIN users u ON u.name = j.value";
/* most faces one answer reads (six places and Your place, PLACE_FACES each) */
const FACES_MAX = 8 * PLACE_FACES;
type FaceRow = { name: string; display_name: string | null; flair: string | null; plus_until: number | null; avatar: unknown; color: unknown; skin: unknown };
export function facesOf(sql: Sql, names: readonly string[]): Map<string, PlaceFace> {
  const out = new Map<string, PlaceFace>();
  const list = [...new Set(names)].slice(0, FACES_MAX);
  if (!list.length) return out;
  try {
    for (const r of sql.all<FaceRow>(FACE_SQL, JSON.stringify(list)))
      out.set(r.name, { name: r.name, displayName: r.display_name || null, flair: r.flair === 'plus' && !isPlus({ plus_until: r.plus_until ?? 0 }) ? null : r.flair, av: avatarOf({ avatar: r.avatar, skin: r.skin, color: r.color }) });
  } catch {
    /* (a fresh database without the table yet) */
  }
  return out;
}

