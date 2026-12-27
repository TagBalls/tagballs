/* Map ratings and rankings: votes, plays and admin picks, for built-in and published maps alike. A few hundred maps,
 so everything is worked out in memory from a handful of grouped queries. */
import { type Db } from './db';
import { favTotal, isFav } from './lists';

export const MAP_SORTS = ['hot', 'trending', 'hotnew', 'top', 'likes', 'ratio', 'plays', 'playsweek', 'new', 'rotation', 'picks', 'favs'] as const;
export type MapSort = (typeof MAP_SORTS)[number];
export const isMapSort = (s: string | null): s is MapSort => !!s && (MAP_SORTS as readonly string[]).includes(s);

/* What every map list and map GET carries. */
export interface MapRating {
  up: number;
  down: number;
  score: number;
  /* the signed-in player's vote: 1, -1, 2 for meh; 0 for none or signed out */
  myVote: -1 | 0 | 1 | 2;
  /* how many said meh */
  meh?: number;
  plays: number;
  featured: boolean;
  /* how many players favorited it, and whether the signed-in player did */
  favs: number;
  myFav: boolean;
  /* plays in the last 7 days (map lists) */
  week?: number;
  /* among the top TRENDING_BADGE by trending right now (map search) */
  trending?: boolean;
}

export interface RankedMap extends MapRating {
  hot: number;
  /* plays lately (decayed the same way as hot, without votes) */
  trend: number;
  wilson: number;
  pickedAt: number;
  lastPlayed: number;
  /* plays in the last 7 days; favorites in the last 7 days; recent votes (net, decayed like hot) */
  week: number;
  favWeek: number;
  voteHeat: number;
  /* Bayesian like share (BAYES), and how many rated it */
  bayes: number;
  rated: number;
}

/* ---------- trending, hot new, top rated (tests: scripts/map-sorts-test.ts) ----------
   Trending: what's rising now. Recent plays (map_stats heat: plays decaying with HEAT_TAU, 3 days), plus recent votes
   and favorites, each worth a few plays, times a boost for maps published in the last NEW_DAYS that fades to nothing
   as they age (a new map rising fast beats an old favorite with the same numbers).
   Top rated: a Bayesian like share, (likes + meh/2 + BAYES.m × BAYES.prior) / (ratings + BAYES.m); under BAYES.min
   ratings a map ranks below every rated one. */
export const NEW_DAYS = 14;
/* the Trending badge: the top TRENDING_BADGE maps by trendScore, if at least TRENDING_MIN (a few plays' worth) */
export const TRENDING_BADGE = 10;
const TREND = { vote: 4, fav: 3, newBoost: 1 };
export const BAYES = { m: 10, prior: 0.5, min: 3 };
function trendScore(r: Pick<RankedMap, 'trend' | 'voteHeat' | 'favWeek'> | undefined, created: number, builtin: boolean, now = Date.now()) {
  if (!r) return 0;
  const base = r.trend + TREND.vote * Math.max(0, r.voteHeat) + TREND.fav * r.favWeek;
  const age = now - created;
  const fresh = !builtin && created > 0 && age >= 0 && age < NEW_DAYS * 864e5 ? 1 - age / (NEW_DAYS * 864e5) : 0;
  return base * (1 + TREND.newBoost * fresh);
}
const isNewMap = (created: number | undefined, builtin: boolean, now = Date.now()) => !builtin && !!created && now - created < NEW_DAYS * 864e5;

/* Lower bound of the 95% Wilson interval on the share of upvotes: few votes rank below many votes at the same share. */
export function wilson(up: number, down: number, z = 1.96) {
  const n = up + down;
  if (!n) return 0;
  const p = up / n;
  const z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n);
}

export function poolRatings(db: Db, ids: readonly string[]): Map<string, Pick<RankedMap, 'up' | 'down' | 'plays' | 'featured' | 'favs' | 'rated' | 'bayes'>> {
  const out = new Map<string, Pick<RankedMap, 'up' | 'down' | 'plays' | 'featured' | 'favs' | 'rated' | 'bayes'>>();
  const picked = new Set(db.picks().map((p) => p.map_id));
  for (const id of new Set(ids)) {
    const t = db.voteTotal(id);
    const up = Number(t.up), down = Number(t.down);
    const plays = Number(db.mapStat(id)?.plays ?? 0);
    const favs = Number(favTotal(db.sql, id));
    const featured = picked.has(id);
    if (!up && !down && !Number(t.meh) && !plays && !featured && !favs) continue;
    out.set(id, { up, down, plays, featured, favs, rated: up + down, bayes: (up + BAYES.m * BAYES.prior) / (up + down + BAYES.m) });
  }
  return out;
}

export const emptyRating = (): MapRating => ({ up: 0, down: 0, score: 0, myVote: 0, plays: 0, featured: false, favs: 0, myFav: false });

/* One map's rating, cheaply. */
export function ratingOf(db: Db, mapId: string, userId: number | null): MapRating {
  const t = db.voteTotal(mapId);
  const mine = userId === null ? 0 : db.voteOf(mapId, userId);
  return {
    up: t.up, down: t.down, meh: t.meh ?? 0, score: t.up - t.down, myVote: mine === 2 ? 2 : mine > 0 ? 1 : mine < 0 ? -1 : 0,
    plays: db.mapStat(mapId)?.plays ?? 0, featured: db.picks().some((p) => p.map_id === mapId),
    favs: favTotal(db.sql, mapId), myFav: userId !== null && isFav(db.sql, mapId, userId),
  };
}

/* Orders maps for a sort. `created` is 0 for built-in maps, so "new" lists published maps first, newest first, then
   built-in ones in their usual order. "picks" keeps only picked maps, latest pick first. */
export function rank<T extends { id: string; created?: number; builtin?: boolean }>(maps: T[], ratings: Map<string, RankedMap>, sort: MapSort, rotation?: Set<string>, now = Date.now()): T[] {
  const r = (m: T) => ratings.get(m.id);
  const num = (m: T, k: 'hot' | 'trend' | 'wilson' | 'score' | 'plays' | 'pickedAt' | 'lastPlayed' | 'up' | 'favs') => r(m)?.[k] ?? 0;
  /* like share, once a map has 3 or more votes; fewer votes rank below, by how many */
  const ratio = (m: T) => {
    const up = r(m)?.up ?? 0, n = up + (r(m)?.down ?? 0);
    return n >= 3 ? up / n : -1 + n * 0.01;
  };
  const by = (...keys: ((m: T) => number)[]) => (a: T, b: T) => {
    for (const k of keys) {
      const d = k(b) - k(a);
      if (d) return d;
    }
    return 0;
  };
  const list = sort === 'picks' ? maps.filter((m) => r(m)?.featured) : sort === 'rotation' ? maps.filter((m) => rotation?.has(m.id)) : sort === 'hotnew' ? maps.filter((m) => isNewMap(m.created, !!m.builtin, now)) : [...maps];
  /* the Bayesian share, once rated BAYES.min times; fewer ratings rank below, by how many */
  const bayes = (m: T) => ((r(m)?.rated ?? 0) >= BAYES.min ? r(m)!.bayes : -1 + (r(m)?.rated ?? 0) * 0.01);
  const week = (m: T) => r(m)?.week ?? 0;
  const score = (m: T) => num(m, 'score'), wil = (m: T) => num(m, 'wilson'), plays = (m: T) => num(m, 'plays');
  switch (sort) {
    case 'hot': return list.sort(by((m) => num(m, 'hot'), wil, plays));
    case 'top': return list.sort(by(bayes, score, plays));
    case 'new': return list.sort(by((m) => m.created ?? 0));
    case 'plays': return list.sort(by(plays, (m) => num(m, 'lastPlayed'), wil));
    case 'picks': return list.sort(by((m) => num(m, 'pickedAt')));
    case 'trending': return list.sort(by((m) => trendScore(r(m), m.created ?? 0, !!m.builtin, now), week, plays, wil));
    /* new maps: plays this week and all time, and their rating */
    case 'hotnew': return list.sort(by((m) => week(m) * 2 + plays(m) + 10 * Math.max(0, bayes(m)), (m) => m.created ?? 0));
    case 'playsweek': return list.sort(by(week, plays, wil));
    case 'likes': return list.sort(by((m) => num(m, 'up'), wil, plays));
    case 'ratio': return list.sort(by(ratio, (m) => num(m, 'up'), plays));
    case 'rotation': return list.sort(by(plays, wil));
    case 'favs': return list.sort(by((m) => num(m, 'favs'), wil, plays));
  }
}

/* Strips the ranking internals for the API. */
export const publicRating = (r: RankedMap | undefined): MapRating =>
  r ? { up: r.up, down: r.down, score: r.score, myVote: r.myVote, plays: r.plays, featured: r.featured, favs: r.favs, myFav: r.myFav, ...(r.week ? { week: r.week } : {}) } : emptyRating();
