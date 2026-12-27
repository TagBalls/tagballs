/* The course picker's memory in this browser (pages/Courses.tsx, pages/CoursePlay.tsx, shared/courses.ts):
   - bests: your finishes played here alone (Play alone runs in this tab and nothing in-tab is ever sent: a time
     the servers did not take is yours only and never on a board). Kept by map; a guest's stay on the device: there is
     no guest-to-account merge in the site, so signing in does not move them.
   - the picker's view (filter, order, search, page, scroll), for coming back to it as you left it.
   - a run of courses back to back: the filter it picks from, what it played and its clears (this tab only).
   - each course's level as the list said it (this tab only), for the bar over a course played alone: the level is
     the code's (shared/maps/courses.ts), and loading every map to read it is too much for that page.
   The game's end card (game/ owned) asks coursesBack() for its "Back to courses" and courseRunNext() for the run's next
   course, so nothing outside this file reads these keys. Every read and write survives storage being off. */
import type { CourseLevel, CourseSort, CourseTab } from '../../shared/courses';

const BESTS = 'tb:courseBests';
const VIEW = 'tb:courses.view';
const FROM = 'tb:courses.from';
const RUN = 'tb:courses.run';
const LEVELS = 'tb:courses.levels';
const BESTS_MAX = 400;

const read = <T,>(s: Storage | null, k: string): T | null => {
  try {
    const v = s?.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
};
const write = (s: Storage | null, k: string, v: unknown) => {
  try {
    if (v === null) s?.removeItem(k);
    else s?.setItem(k, JSON.stringify(v));
  } catch {
    /* storage off or full: this browser just won't remember */
  }
};
const local = () => (typeof localStorage === 'undefined' ? null : localStorage);
const tab = () => (typeof sessionStorage === 'undefined' ? null : sessionStorage);

/* ---------- your finishes here ---------- */

export type LocalBests = Record<string, { ticks: number; at: number }>;
export const localBests = (): LocalBests => read<LocalBests>(local(), BESTS) ?? {};
/* a finish in this tab: kept if it's your first or best here; answers whether it was */
export function saveLocalBest(mapId: string, ticks: number, now = Date.now()): boolean {
  if (!mapId || !Number.isFinite(ticks) || ticks <= 0) return false;
  const all = localBests();
  const had = all[mapId];
  if (had && had.ticks <= ticks) return false;
  all[mapId] = { ticks: Math.round(ticks), at: now };
  const keys = Object.keys(all);
  /* (the oldest go past the cap) */
  if (keys.length > BESTS_MAX) for (const k of keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - BESTS_MAX)) delete all[k];
  write(local(), BESTS, all);
  return true;
}

/* ---------- the picker's view ---------- */

interface CourseView { tab: CourseTab; sort: CourseSort; q: string; page: number; scroll: number; level?: CourseLevel | null }
export const savedView = (): CourseView | null => read<CourseView>(tab(), VIEW);
export const saveView = (v: CourseView) => write(tab(), VIEW, v);

/* a game started from the picker: which map, so its end card can offer the way back */
export const markFrom = (mapId: string) => write(tab(), FROM, { mapId, at: Date.now() });

/* ---------- a run of courses back to back ---------- */

export interface CourseRun { tab: CourseTab; sort: CourseSort; q: string; ids: string[]; played: string[]; clears: number; next: string | null; finished: string | null }
export const courseRun = (): CourseRun | null => read<CourseRun>(tab(), RUN);
export const saveRun = (r: CourseRun | null) => write(tab(), RUN, r);

/* ---------- each course's level, as the list said ---------- */

/* (only first-party courses have one, a few dozen ids, so no cap is needed) */
export function noteLevels(list: readonly { id: string; level?: CourseLevel }[]) {
  const all = read<Record<string, CourseLevel>>(tab(), LEVELS) ?? {};
  let changed = false;
  for (const c of list) if (c.level && all[c.id] !== c.level) (all[c.id] = c.level), (changed = true);
  if (changed) write(tab(), LEVELS, all);
}
export const levelOf = (id: string): CourseLevel | null => read<Record<string, CourseLevel>>(tab(), LEVELS)?.[id] ?? null;

/* ---------- for the game's end card (grav-feel) ---------- */

/* "Back to courses": the picker's address when this game came from it (mapId: the game's map, if known), else null */
export function coursesBack(mapId?: string | null): string | null {
  const f = read<{ mapId: string; at: number }>(tab(), FROM);
  if (!f || (mapId && f.mapId !== mapId)) return null;
  return '/courses';
}
/* the run's next course page, when a run of courses is on and has one */
export function courseRunNext(): string | null {
  const r = courseRun();
  return r?.next ? `/course/${encodeURIComponent(r.next)}` : null;
}
