
/* Top rated's rule (server/mapScores.ts TOP reads these): the prior's weight and the minimums before a map ranks */
export const TOP_RULE = { m: 10, minRatings: 5, minPlays: 10 };
/* Hot's weights: a like counts this many plays (a dislike takes as many off), a favorite this many */
export const HOT_RULE = { like: 5, fav: 3 };

/* Badges: a map in the first BADGE.top of a list, with a sample big enough to mean something; New for BADGE.newDays
   after it was published. The map page shows a map's place in each list down to PLACE_MAX. */
const BADGE = { top: 10, minWeek: 10, minRatings: 10, newDays: 14 };
export const PLACE_MAX = 100;
export type PlaceList = 'pop' | 'hot' | 'top';
export const PLACE_LISTS: readonly PlaceList[] = ['pop', 'hot', 'top'];
export const PLACE_NAME: Record<PlaceList, string> = { pop: 'Popular', hot: 'Hot', top: 'Top rated' };
export type Places = Partial<Record<PlaceList, number>>;

/* What a map card carries for these (server/mapSearch.ts cards), each only when there is one. week (plays in the last
   7 days) and the vote counts were there already. */
export interface MapListStats {
  /* games the 7 days before this week (today and the 6 UTC days before) */
  prev?: number;
  /* signed-in players who finished a game on it, ever */
  players?: number;
  /* Hot's score now, in plays (two significant digits): a map with any heat at all has it */
  heat?: number;
  /* in Popular's rising set: more this week than last (at least 3 plays) */
  rising?: true;
  /* meets Top rated's minimums */
  topRated?: true;
  /* its place in each list where that earns a badge */
  badges?: Places;
}

/* the fields a card or the map page has to work with */
export interface StatsOf extends MapListStats {
  plays?: number;
  week?: number;
  up?: number;
  down?: number;
  meh?: number;
  favs?: number;
  created?: number;
  updated?: number;
  builtin?: boolean;
}

/* ---------- numbers ---------- */

/* 1,234 (one formatter, made once; small numbers need none) */
let countFmt: Intl.NumberFormat | null = null;
export const fullCount = (n: number) => {
  const v = Math.round(n);
  return v < 1000 && v > -1000 ? String(v) : (countFmt ??= new Intl.NumberFormat('en-US')).format(v);
};
/* 999, 1.2k, 12k, 1.2M: never rounded up, so a number never reads bigger than it is */
export function fmtCount(n: number): string {
  const v = Math.max(0, Math.floor(n));
  if (v < 1000) return String(v);
  const unit = (d: number, s: string) => {
    const x = v / d;
    return x < 10 ? `${Math.floor(x * 10) / 10}${s}` : `${Math.floor(x)}${s}`;
  };
  return v < 1e6 ? unit(1e3, 'k') : v < 1e9 ? unit(1e6, 'M') : unit(1e9, 'B');
}
/* heat: whole from 10, one decimal from 1, two under that (an old map's heat fades towards 0 but never reaches it) */
const fmtHeat = (h: number) => (h >= 10 ? fmtCount(h) : h >= 1 ? (Math.floor(h * 10) / 10).toFixed(1) : h >= 0.01 ? (Math.floor(h * 100) / 100).toFixed(2) : 'under 0.01');
/* how many rated it (likes, meh and dislikes), and the liked share with meh as half, as Top rated counts them */
export const ratedOf = (m: Pick<StatsOf, 'up' | 'down' | 'meh'>) => (m.up ?? 0) + (m.down ?? 0) + (m.meh ?? 0);
export const likedPct = (m: Pick<StatsOf, 'up' | 'down' | 'meh'>) => {
  const n = ratedOf(m);
  return n ? Math.round((100 * ((m.up ?? 0) + (m.meh ?? 0) / 2)) / n) : 0;
};
/* the exact local date and time, in the viewer's own zone (one formatter, made once: a card list formats many) */
let exactFmt: Intl.DateTimeFormat | null = null;
let dayFmt: Intl.DateTimeFormat | null = null;
let yearFmt: Intl.DateTimeFormat | null = null;
export const exactDate = (t: number) => (exactFmt ??= new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })).format(t);
/* "just now", "5 min ago", "3 h ago", "2 days ago", then the date in the viewer's zone (shared/social.ts agoText's
   words, with its formatters made once) */
export function agoText(t: number, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  if (d < 7) return `${d} ${d === 1 ? 'day' : 'days'} ago`;
  return new Date(t).getFullYear() !== new Date(now).getFullYear()
    ? (yearFmt ??= new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })).format(t)
    : (dayFmt ??= new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })).format(t);
}
const plural = (n: number, one: string, many = `${one}s`) => `${fullCount(n)} ${n === 1 ? one : many}`;

/* ---------- badges ---------- */

/* whether a place earns its list's badge (the server asks, server/mapPlaces.ts) */
export function earnsBadge(list: PlaceList, place: number, m: { week?: number; rated?: number }): boolean {
  if (place < 1 || place > BADGE.top) return false;
  if (list === 'top') return (m.rated ?? 0) >= BADGE.minRatings;
  return (m.week ?? 0) >= BADGE.minWeek;
}
const isNewMap = (m: Pick<StatsOf, 'created' | 'builtin'>, now = Date.now()) => !m.builtin && !!m.created && now - m.created >= 0 && now - m.created < BADGE.newDays * 864e5;

type BadgeKey = PlaceList | 'new';
interface Badge { key: BadgeKey; label: string; why: string }
/* the badges a map has, best first: Top rated, Hot, Popular, New */
export function badgesOf(m: StatsOf, now = Date.now()): Badge[] {
  const out: Badge[] = [];
  const b = m.badges ?? {};
  if (b.top) out.push({ key: 'top', label: 'Top rated', why: `#${b.top} in Top rated: ${likedPct(m)}% liked, ${plural(ratedOf(m), 'rating')}` });
  if (b.hot) out.push({ key: 'hot', label: 'Hot', why: `#${b.hot} in Hot: ${plural(m.week ?? 0, 'play')} this week` });
  if (b.pop) out.push({ key: 'pop', label: 'Popular', why: `#${b.pop} in Popular: ${plural(m.week ?? 0, 'play')} this week, ${fullCount(m.prev ?? 0)} the week before` });
  if (isNewMap(m, now)) out.push({ key: 'new', label: 'New', why: `Published ${agoText(m.created!, now)}, ${exactDate(m.created!)}` });
  return out;
}

/* a card's marks: its status (Hidden, In rotation) first, then its badges, MAX_MARKS at most so cards stay clean */
const MAX_MARKS = 2;
export const capMarks = <T,>(status: T | null, badges: readonly T[]): T[] => [...(status ? [status] : []), ...badges].slice(0, MAX_MARKS);

/* ---------- each list's numbers ---------- */

type StatIcon = 'play' | 'up' | 'flame' | 'clock' | 'thumb' | 'heart' | 'people';
/* one number on a card: what it shows, the whole of it on hover, and the word a screen reader needs when the text alone
   is a bare number (hearts) */
export interface Stat { icon: StatIcon; text: string; full: string; muted?: boolean; sr?: string }

const playsStat = (n: number): Stat => (n > 0 ? { icon: 'play', text: `${fmtCount(n)} ${n === 1 ? 'play' : 'plays'}`, full: plural(n, 'play') } : { icon: 'play', text: 'No plays yet', full: 'No plays yet', muted: true });
const weekStat = (n: number): Stat => ({ icon: 'play', text: `${fmtCount(n)} this week`, full: `${plural(n, 'play')} in the last 7 days`, ...(n ? {} : { muted: true }) });
const heartStat = (n: number): Stat => ({ icon: 'heart', text: fmtCount(n), full: plural(n, 'favorite'), sr: n === 1 ? ' favorite' : ' favorites' });

/* The numbers a card shows on a list: the ones that list sorts by, then favorites (hearts) when it has any. At most
   three. `sort` is the list's (lib/api.ts MapSort); anything else shows plays. */
export function cardStats(sort: string | null | undefined, m: StatsOf, now = Date.now()): Stat[] {
  const out: Stat[] = [];
  const plays = m.plays ?? 0, week = m.week ?? 0;
  switch (sort) {
    case 'trending':
      if (m.rising) {
        out.push(weekStat(week));
        out.push({ icon: 'up', text: `from ${fmtCount(m.prev ?? 0)}`, full: `Up from ${plural(m.prev ?? 0, 'play')} the week before`, sr: ' last week' });
      } else out.push(playsStat(plays));
      break;
    case 'hot':
      if (m.heat) {
        out.push({ icon: 'flame', text: `${fmtHeat(m.heat)} heat`, full: `Heat ${m.heat}: worth ${fmtHeat(m.heat)} plays now (likes ×${HOT_RULE.like}, favorites ×${HOT_RULE.fav}, fading over days)` });
        if (week) out.push(weekStat(week));
      } else out.push(playsStat(plays));
      break;
    case 'new':
    case 'hotnew':
      if (m.created) out.push({ icon: 'clock', text: agoText(m.created, now), full: `Published ${exactDate(m.created)}` });
      if (plays) out.push(playsStat(plays));
      break;
    case 'updated': {
      const t = m.updated ?? m.created;
      if (t) out.push({ icon: 'clock', text: agoText(t, now), full: `Updated ${exactDate(t)}` });
      break;
    }
    case 'top': {
      const rated = ratedOf(m);
      if (m.topRated) {
        out.push({ icon: 'thumb', text: `${likedPct(m)}% liked`, full: `${likedPct(m)}% liked: ${plural(m.up ?? 0, 'like')}, ${fullCount(m.meh ?? 0)} meh, ${plural(m.down ?? 0, 'dislike')}` });
        out.push({ icon: 'people', text: `${fmtCount(rated)} ${rated === 1 ? 'rating' : 'ratings'}`, full: plural(rated, 'rating') });
      } else {
        /* (not ranked yet: these follow the ranked ones, most played first) */
        out.push(playsStat(plays));
        out.push(rated < TOP_RULE.minRatings
          ? { icon: 'thumb', text: `${rated} of ${TOP_RULE.minRatings} ratings`, full: `Top rated counts a map from ${TOP_RULE.minRatings} ratings and ${TOP_RULE.minPlays} plays`, muted: true }
          : { icon: 'thumb', text: `${plays} of ${TOP_RULE.minPlays} plays`, full: `Top rated counts a map from ${TOP_RULE.minRatings} ratings and ${TOP_RULE.minPlays} plays`, muted: true });
      }
      break;
    }
    case 'playsweek':
      out.push(weekStat(week));
      break;
    case 'likes':
      out.push({ icon: 'thumb', text: `${fmtCount(m.up ?? 0)} ${m.up === 1 ? 'like' : 'likes'}`, full: plural(m.up ?? 0, 'like') });
      break;
    case 'favs':
      out.push(heartStat(m.favs ?? 0));
      return out;
    default:
      out.push(playsStat(plays));
  }
  if (m.favs) out.push(heartStat(m.favs));
  return out.slice(0, 3);
}

/* a set count of plays with what they are (Home's row: " this week", " in 30 days"), then hearts */
export function playsLine(n: number, tail: string, favs = 0): Stat[] {
  const out: Stat[] = [n > 0 ? { icon: 'play', text: `${fmtCount(n)} ${n === 1 ? 'play' : 'plays'}${tail}`, full: `${plural(n, 'play')}${tail}` } : { icon: 'play', text: 'No plays yet', full: 'No plays yet', muted: true }];
  if (favs) out.push(heartStat(favs));
  return out;
}

/* ---------- each list's line under its title ---------- */

/* How a list is ranked, in plain words; and, when its first map doesn't meet its rule (nothing rising this week, no
   map rated enough yet), what the list falls back to instead, said as it is. `first` is the first map of the list's
   first page (undefined while loading or on later pages). */
export function listLine(sort: string | null | undefined, first?: StatsOf | null, dir?: 'asc' | 'desc' | null): string | null {
  switch (sort) {
    case 'trending':
      return first && !first.rising ? 'Nothing is rising this week yet. Most played of all time.' : 'Rising fastest this week against last week, then most played.';
    case 'hot':
      return first && !first.heat ? 'Nothing played in the last 3 weeks. Most played of all time.' : 'Played, liked and favorited most in the last few days.';
    case 'new':
      return dir === 'asc' ? 'Oldest first.' : 'Newest first.';
    case 'top':
      return first && !first.topRated
        ? `No map has ${TOP_RULE.minRatings} ratings and ${TOP_RULE.minPlays} plays yet. Most played first.`
        : `Best liked, weighed by how many rated it. From ${TOP_RULE.minRatings} ratings and ${TOP_RULE.minPlays} plays.`;
    case 'playsweek':
      return first && !first.week ? 'No games in the last 7 days. Most played of all time.' : 'Most games in the last 7 days.';
    case 'plays':
      return 'Most played of all time.';
    case 'likes':
      return 'Most likes.';
    case 'favs':
      return 'Most favorited.';
    case 'hotnew':
      return `Published in the last ${BADGE.newDays} days, by plays and rating.`;
    default:
      return null;
  }
}
