
const COURSE_LEVELS = ['easy', 'medium', 'hard', 'expert', 'super'] as const;
export type CourseLevel = 1 | 2 | 3 | 4 | 5;
export const levelKey = (l: CourseLevel) => COURSE_LEVELS[l - 1];

/* the page's filters (one click deeper than the grid) and orders. uncleared: courses nobody has a solo clear on yet
   (server/courseList.ts), for players hunting first clears */
export const COURSE_TABS = ['all', 'builtin', 'community', 'new', 'popular', 'todo', 'uncleared', 'favs'] as const;
export type CourseTab = (typeof COURSE_TABS)[number];
/* (level, the default: Easy first, then by games played, maps without a level after) */
export const COURSE_SORTS = ['level', 'popular', 'new', 'name'] as const;
export type CourseSort = (typeof COURSE_SORTS)[number];
export const COURSE_PAGE = 24;
/* a page's cards may skip up to this many map ids the browser knows you cleared (a guest's, or runs on this device) */
export const SKIP_MAX = 200;
/* fewer players than this and a clear rate says nothing */
const CLEAR_RATE_MIN = 20;

/* One card's own numbers beside the map (the list's MapEntry): fin, solo finishers on any version (run_times, period
   all, size 1); best, your best solo time in ticks (signed in); timed, the map keeps times (shared/runs.ts timedOf);
   the built-in pack's length, par (seconds) and idea (shared/maps/courses.ts). players is the list's own count. */
export interface CourseExtra {
  timed: boolean;
  fin?: number;
  best?: number;
  length?: string;
  par?: number;
  idea?: string;
  level?: CourseLevel;
}

/* finishers out of players, as a whole percent; null without both counts or under CLEAR_RATE_MIN players */
export function clearRate(fin: number | undefined | null, players: number | undefined | null): number | null {
  if (typeof fin !== 'number' || typeof players !== 'number' || !Number.isFinite(fin) || !Number.isFinite(players)) return null;
  if (players < CLEAR_RATE_MIN || fin < 0) return null;
  return Math.round((Math.min(fin, players) * 100) / players);
}

export function nextCourse(ids: readonly string[], played: ReadonlySet<string>, cleared: ReadonlySet<string>, todo: boolean, rnd: () => number = Math.random, last?: string | null): { id: string; lap: boolean } | null {
  const pool = [...new Set(ids)].filter((id) => !todo || !cleared.has(id));
  if (!pool.length) return null;
  const fresh = pool.filter((id) => !played.has(id));
  const lap = !fresh.length;
  /* (a new lap never opens on the course just played, when there's another) */
  const from = lap ? (pool.length > 1 ? pool.filter((id) => id !== last) : pool) : fresh;
  return { id: from[Math.min(from.length - 1, Math.floor(rnd() * from.length))], lap };
}

export interface FeaturedCourse { id: string; name: string }
export const FEATURED_FALLBACK: FeaturedCourse = { id: 'pogo-park', name: 'Pogo Park' };
const FEATURED_NOT = 'freefall';
/* ids: the candidates in the line's order; counts: this week's finishers by id */
export function pickFeatured(ids: readonly string[], counts: Readonly<Record<string, number>>): string | null {
  const pool = ids.filter((id) => id !== FEATURED_NOT);
  const from = pool.length ? pool : [...ids];
  let best: string | null = null;
  for (const id of from) if ((counts[id] ?? 0) > 0 && (best === null || counts[id] > counts[best])) best = id;
  return best ?? (from.includes(FEATURED_FALLBACK.id) ? FEATURED_FALLBACK.id : from[0] ?? null);
}
/* The grid's own order on its first view (All, by popular, no search): the featured course first, then the ones you
   haven't cleared, then the cleared, each in the list's order; Freefall never first while another is there. byLevel
   (Easiest first): the same inside each level, Easy first, a map without a level last */
export function courseOrder<T extends { id: string; level?: CourseLevel }>(list: readonly T[], featured: string | null, cleared: ReadonlySet<string>, byLevel = false): T[] {
  const rank = (c: T) => (byLevel ? (c.level ?? 9) * 3 : 0) + (c.id === featured ? 0 : cleared.has(c.id) ? 2 : 1);
  const out = list.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
  if (out.length > 1 && out[0].id === FEATURED_NOT) [out[0], out[1]] = [out[1], out[0]];
  return out;
}
