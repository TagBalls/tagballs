/* The map picker's list building (ui/MapBrowser.tsx, the one picker a host uses everywhere: creating a game, changing
   the map or course mid-game, a group's game). No React here, so scripts/map-pick-test.ts runs it in Node.
   - the mode: a custom game plays any map of its mode (shared/maps poolOk holds public games only), so the list is the
     mode's maps (the server's `mode`, map_rank.queue) and nothing else; the queue lines fold into their map kind
   - the request: one indexed page of GET /api/maps (server/mapSearch.ts) or, for gravity's All, GET /api/courses
     (server/courseList.ts: Easy first, levels, your best), so a page costs the same at 100 maps or 100,000
   - your own maps in the search: the ones that match the words lead page 1 of All (unlisted and private ones too)
   - Pick for me: a good map for the mode and the number of people, from the server's own order (below) */
import type { MapDef } from '../../shared/map';
import { type Queue } from '../../shared/maps/queues';
import { SIZES, floorOf as floorTiles } from '../../shared/mapSearch';
import type { CourseLevel } from '../../shared/courses';

/* the modes a map list can filter by (the queue lines fold into their map kind) */
export type PickMode = 'ctf' | 'nf' | 'rally' | 'gravity' | 'egg' | 'race' | 'hang' | 'infect' | 'trails' | 'knock' | 'disc' | 'mini';
export const PICK_MODES: PickMode[] = ['ctf', 'nf', 'rally', 'gravity', 'egg', 'race', 'hang', 'infect', 'trails', 'knock', 'disc', 'mini'];
export function pickModeOf(q: Queue | string | null | undefined): PickMode | null {
  if (!q || q === 'any') return null;
  if (q === 'duel') return 'ctf';
  if (q === 'ofm') return 'nf';
  if (q === 'egg6') return 'egg';
  if (q === 'boost') return 'mini';
  return (PICK_MODES as string[]).includes(q) ? (q as PickMode) : null;
}

export type Show = 'all' | 'recent' | 'mine' | 'favs' | 'lists';
export type Size = 'small' | 'medium' | 'large' | 'huge';
export const SIZE_LIST: Size[] = ['small', 'medium', 'large', 'huge'];
/* Best: trending (best match while there are words); gravity's own list: Easy first */
export type Order = 'best' | 'top' | 'plays' | 'new' | 'name';
export const ORDERS: Order[] = ['best', 'top', 'plays', 'new', 'name'];

/* a map's size class by its floor tiles, counted and cut as the server does (shared/mapSearch.ts floorOf and SIZES:
   map_rank.floor, size:small and the rest), kept per map */
const FLOOR = new WeakMap<object, number>();
function floorOf(def: Pick<MapDef, 'tiles'>): number {
  let n = FLOOR.get(def);
  if (n === undefined) FLOOR.set(def, (n = floorTiles(def.tiles ?? [])));
  return n;
}
export function sizeOf(def: Pick<MapDef, 'tiles'>): Size {
  /* (a card of a map over 20,000 cells is a scaled-down preview, server/mapIndex.ts cardOf: Huge) */
  if ((def as { preview?: boolean }).preview) return 'huge';
  const f = floorOf(def);
  return (SIZE_LIST.find((s) => f >= SIZES[s][0] && f < SIZES[s][1]) ?? 'huge');
}
/* the sizes that suit this many people in a two-team game. The rule, from the maps themselves: every map in the 4 v 4
   Quick Play rotation is Medium (557 to 707 floor tiles), so 3 v 3 and 4 v 4 play Medium; 1 v 1 and 2 v 2 add Small;
   5 v 5 and 6 v 6 add Large; bigger games Large and Huge */
function sizesFor(people: number): Size[] {
  const side = Math.ceil(Math.max(1, people) / 2);
  return side <= 2 ? ['small', 'medium'] : side <= 4 ? ['medium'] : side <= 6 ? ['medium', 'large'] : ['large', 'huge'];
}
/* the modes where a map's size decides how many people it suits (a course is run alone; a mini-game sets its own) */
const TEAM_MODES = new Set<PickMode>(['ctf', 'nf', 'rally', 'egg', 'infect', 'trails', 'knock', 'disc']);
export const sizeMatters = (mode: PickMode | null) => !!mode && TEAM_MODES.has(mode);
/* the people a game on this setup has: bots fill the seats (team size a side), else the people in the room */
export function peopleOf(teamSize: number, bots: boolean, humans: number): number {
  return bots ? Math.max(2, teamSize * 2) : Math.max(2, humans);
}

/* ---- the request ---- */
interface PickState {
  mode: PickMode | null;
  show: Show;
  size: Size | null;
  level: CourseLevel | null;
  order: Order;
  q: string;
  page: number;
  per: number;
}
const SORT_OF: Record<Order, string> = { best: 'trending', top: 'top', plays: 'plays', new: 'new', name: 'name' };
/* gravity's list (GET /api/courses) for All and Favorites: its own orders */
const COURSE_SORT: Record<Order, string> = { best: 'level', top: 'popular', plays: 'popular', new: 'new', name: 'name' };
export const usesCourses = (s: Pick<PickState, 'mode' | 'show'>) => s.mode === 'gravity' && (s.show === 'all' || s.show === 'favs');
/* the one GET a list page makes (the path after /api); null: nothing to ask (Lists, read in full by the caller) */
export function pickUrl(s: PickState): string | null {
  if (s.show === 'lists') return null;
  const words = s.q.trim();
  if (usesCourses(s)) {
    const p = new URLSearchParams({ tab: s.show === 'favs' ? 'favs' : 'all', sort: COURSE_SORT[s.order], page: String(s.page) });
    if (s.level) p.set('level', String(s.level));
    if (words) p.set('q', words);
    return `/courses?${p}`;
  }
  const p = new URLSearchParams({ limit: String(s.per) });
  /* best match while there are words, the order picked otherwise */
  p.set('sort', words && s.order === 'best' ? 'match' : SORT_OF[s.order]);
  /* (the size as the search's own operator: an indexed range on map_rank.floor) */
  const q = [words.replace(/\bsize:\S*/g, '').trim(), s.size && sizeMatters(s.mode) ? `size:${s.size}` : ''].filter(Boolean).join(' ');
  if (q) p.set('q', q);
  /* Best without words: the Quick Play rotation's maps (proven ones) lead */
  if (!words && s.order === 'best' && s.show === 'all') p.set('lead', 'rotation');
  if (s.show === 'mine') p.set('filter', 'mine');
  else if (s.show === 'favs') p.set('filter', 'favs');
  else if (s.show === 'recent') p.set('recent', '1');
  if (s.mode) p.set('mode', s.mode);
  if (s.page > 1) p.set('cursor', String((s.page - 1) * s.per));
  return `/maps?${p}`;
}

/* ---- your own maps in the search ---- */
/* how well a name matches the words: 0 the whole name, 1 its start, 2 a word's start, 3 inside it; -1 not at all */
function nameRank(name: string, q: string): number {
  const n = name.toLowerCase().trim(), w = q.toLowerCase().trim();
  if (!w) return 3;
  if (n === w) return 0;
  if (n.startsWith(w)) return 1;
  if (n.split(/[\s\-_.]+/).some((x) => x.startsWith(w))) return 2;
  return n.includes(w) ? 3 : -1;
}
/* the maps that match by name, best first, then in the order given */
function byName<T extends { name: string }>(list: readonly T[], q: string): T[] {
  return list.map((m, i) => ({ m, i, r: nameRank(m.name, q) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.m);
}
/* page 1 of All while searching: your own maps that match by name lead (unlisted and private ones too, which All
   doesn't list), at most `max`, best match first, the page's own after them, none twice */
export function withOwn<T extends { id: string; name: string; visibility?: string }>(page: readonly T[], own: readonly T[], q: string, max = 4): T[] {
  if (!q.trim()) return [...page];
  const lead = byName(own, q).slice(0, max);
  const ids = new Set(lead.map((m) => m.id));
  return [...lead, ...page.filter((m) => !ids.has(m.id))];
}

/* ---- Pick for me ---- */
export interface PickCard { id: string; name: string; tiles: string[]; builtin?: boolean; up?: number; down?: number; plays?: number; topRated?: true }
/* any real numbers: votes, games played or Top rated's mark */
export const hasNumbers = (cards: readonly PickCard[]) => cards.some((c) => (c.up ?? 0) + (c.down ?? 0) > 0 || (c.plays ?? 0) > 0 || !!c.topRated);
/* how many of the best to choose among */
const PICK_FROM = 6;
/* The pick: `cards` in the server's Top rated order for the mode (GET /api/maps?sort=top: map_rank.top, Top rated's
   score from likes and ratings, maps without one after, then games played); with no numbers at all, `rotation` (the
   mode's Quick Play rotation, GET /api/maps?sort=rotation) in its order, else built-in maps first. Of those, the ones
   whose size suits the people (sizesFor; all of them when none does or size doesn't matter), the first PICK_FROM, one
   at random, never `current` or one in `skip` (the ones offered already) while another is left. Null: no maps. */
export function pickForMe(o: { cards: readonly PickCard[]; rotation?: readonly PickCard[]; mode: PickMode | null; people: number; current?: string; skip?: readonly string[]; rnd?: () => number }): { id: string; name: string; from: 'top' | 'rotation' | 'any' } | null {
  const rnd = o.rnd ?? Math.random;
  const numbers = hasNumbers(o.cards);
  const from: 'top' | 'rotation' | 'any' = numbers ? 'top' : o.rotation?.length ? 'rotation' : 'any';
  let list = numbers ? [...o.cards] : o.rotation?.length ? [...o.rotation] : [...o.cards].sort((a, b) => Number(!!b.builtin) - Number(!!a.builtin));
  if (!list.length) return null;
  if (sizeMatters(o.mode)) {
    const ok = new Set(sizesFor(o.people));
    const fit = list.filter((c) => ok.has(sizeOf(c)));
    if (fit.length) list = fit;
  }
  const best = list.slice(0, PICK_FROM);
  const skip = new Set(o.skip ?? []);
  let pool = best.filter((c) => c.id !== o.current && !skip.has(c.id));
  if (!pool.length) pool = list.filter((c) => c.id !== o.current && !skip.has(c.id));
  if (!pool.length) pool = best.filter((c) => c.id !== o.current);
  if (!pool.length) pool = best;
  const c = pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))];
  return { id: c.id, name: c.name, from };
}
