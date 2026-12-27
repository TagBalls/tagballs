
export const WEEKLY = {
  /* maps a week in the capture the flag queue */
  size: 14,
  /* favorites considered, and how many of them play each week */
  favorites: 6,
  favPerWeek: 4,
  /* how far ahead the Later list looks for a map's next week */
  laterWeeks: 26,
} as const;

const WEEK_MS = 7 * 864e5;
/* 1970-01-05 was a Monday */
const EPOCH = Date.UTC(1970, 0, 5);
export const weekOf = (now: number) => Math.floor((now - EPOCH) / WEEK_MS);
export const weekStart = (w: number) => EPOCH + w * WEEK_MS;

const mod = (a: number, n: number) => ((a % n) + n) % n;
/* FNV-1a, for a map order that doesn't move when other maps join or leave */
function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/* This week's maps from `pool` (in pool order), given the favorites (best first) and the week number. */
export function weekPick(pool: readonly string[], favorites: readonly string[], week: number, o: { size: number; favorites: number; favPerWeek: number } = WEEKLY): string[] {
  const all = [...new Set(pool)];
  /* a small pool plays whole: nothing to rotate */
  if (all.length <= o.size + 2) return all;
  const favs = [...new Set(favorites)].filter((id) => all.includes(id)).slice(0, o.favorites);
  const rest = all.filter((id) => !favs.includes(id)).sort((a, b) => hash(a) - hash(b) || (a < b ? -1 : a > b ? 1 : 0));
  const pick = new Set<string>();
  const nf = Math.min(o.favPerWeek, favs.length);
  for (let i = 0; i < nf; i++) pick.add(favs[mod(week * nf + i, favs.length)]);
  const take = Math.min(o.size - pick.size, rest.length);
  for (let i = 0; i < take; i++) pick.add(rest[mod(week * take + i, rest.length)]);
  return all.filter((id) => pick.has(id));
}

/* The first week from `from` (up to WEEKLY.laterWeeks on) each map plays, for the Later list; null: not within that. */
export function nextWeeks(pool: readonly string[], favorites: readonly string[], from: number, ids: readonly string[] = pool): Map<string, number | null> {
  const out = new Map<string, number | null>(ids.map((id) => [id, null]));
  let left = ids.length;
  for (let w = from; w < from + WEEKLY.laterWeeks && left > 0; w++) {
    for (const id of weekPick(pool, favorites, w)) {
      if (out.get(id) === null) {
        out.set(id, w);
        left--;
      }
    }
  }
  return out;
}

/* What GET /api/rotation/week answers (server/weeklyRotation.ts weekRoute, Maps page This week tab, Home card) */
export interface WeekMap {
  id: string;
  name: string;
  author?: string;
  /* credited co-editors (server/coEditors.ts) */
  editors?: string[];
  mode: string;
  /* one of the pool's favorites */
  fav?: boolean;
  /* a map editor put it in, or it joined the rotation after the week was set */
  pinned?: boolean;
  added?: boolean;
}
export interface WeekView {
  on: boolean;
  week: number;
  starts: number;
  ends: number;
  now: WeekMap[];
  next: WeekMap[];
  /* the other pool maps and the Monday they're back (null: not in the next WEEKLY.laterWeeks weeks) */
  later: (WeekMap & { back: number | null })[];
  /* map editors: this week's and next week's pins */
  pins?: { now: { in: string[]; out: string[] }; next: { in: string[]; out: string[] } };
}
