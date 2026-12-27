/* Rating tiers. Everyone starts at 1000 (low Gold) and is Unranked for their first PLACEMENT_GAMES rated games, the
   same count the Rating board asks for (db.ts leaders). Champion is about 375 points above the start: rare in a
   team game where each result moves you 24 points or less. */
import { FLAG_KIND_NAME } from './captureLive';
export const START_RATING = 1000;
export const PLACEMENT_GAMES = 10;

export type RatedQueue = 'ctf' | 'nf' | 'duel' | 'ofm' | 'egg';
export const RATED_QUEUES: RatedQueue[] = ['ctf', 'nf', 'duel', 'ofm', 'egg'];
/* (the two flag boards by their map kind, as everywhere a flag map is named: "Capture the flag" and "Neutral flag",
   shared/captureLive.ts; the rating rules stay per kind) */
const flagBoard = (k: 'ctf' | 'nf') => FLAG_KIND_NAME[k];
export const RATED_QUEUE_LABEL: Record<RatedQueue, string> = { ctf: flagBoard('ctf'), nf: flagBoard('nf'), duel: 'Duels', ofm: 'OFM', egg: 'Eggball' };
export const isRatedQueue = (q: unknown): q is RatedQueue => typeof q === 'string' && (RATED_QUEUES as string[]).includes(q);
/* the rating a public game counts for: a Duel room's games are duels; otherwise the map's mode (capture the flag or
   neutral flag, not on gravity). Other modes have no rating: null. */
export function ratedQueueOf(o: { queue?: string; mode: string; gravity?: boolean }): RatedQueue | null {
  if (o.gravity) return null;
  if (o.queue === 'duel') return o.mode === 'ctf' || o.mode === 'nf' ? 'duel' : null;
  /* an OFM room's games: its neutral flag maps won by hold time */
  if (o.queue === 'ofm') return o.mode === 'nf' ? 'ofm' : null;
  /* the ranked Eggball room's games (6 v 6); casual Eggball has no rating */
  if (o.queue === 'egg6') return o.mode === 'egg' ? 'egg' : null;
  return o.mode === 'ctf' ? 'ctf' : o.mode === 'nf' ? 'nf' : null;
}

export type TierId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'champion';
export interface Tier { id: TierId; name: string; min: number; color: string }

/* lowest first */
export const TIERS: Tier[] = [
  { id: 'bronze', name: 'Bronze', min: -Infinity, color: '#d08a57' },
  { id: 'silver', name: 'Silver', min: 850, color: '#c4cdd8' },
  { id: 'gold', name: 'Gold', min: 975, color: '#ffc93c' },
  { id: 'platinum', name: 'Platinum', min: 1100, color: '#5fe0cf' },
  { id: 'diamond', name: 'Diamond', min: 1225, color: '#86a8ff' },
  { id: 'champion', name: 'Champion', min: 1375, color: '#ff6fb5' },
];

export const tierFor = (rating: number): Tier => {
  let t = TIERS[0];
  for (const x of TIERS) if (rating >= x.min) t = x;
  return t;
};

/* null while still in placement */
export const tierOf = (rating: number, rated: number): Tier | null => (rated >= PLACEMENT_GAMES ? tierFor(rating) : null);

/* "Promoted to Gold", "Dropped to Silver", "Placed in Gold", or nothing */
export function tierChange(before: number, after: number, gamesBefore: number, gamesAfter: number): string | null {
  const a = tierOf(before, gamesBefore), b = tierOf(after, gamesAfter);
  if (!b) return null;
  if (!a) return `Placed in ${b.name}`;
  if (a.id === b.id) return null;
  return TIERS.indexOf(b) > TIERS.indexOf(a) ? `Promoted to ${b.name}` : `Dropped to ${b.name}`;
}

/* what the card and profile show: rating, tier (null before placement), board place, placement progress */
export interface RankInfo { rating: number; rated: number; tier: TierId | null; rank: number | null; queue?: RatedQueue }
/* one queue on the profile: its rank, and wins over its last ROLLING rated games */
export interface QueueRank extends RankInfo {
  queue: RatedQueue;
  rolling: { games: number; wins: number };
  /* ranked seasons (shared/rankedSeason.ts): the season running now (0 the preseason), and this queue's season for
     the player once they've played it */
  seasonNow?: number;
  season?: import('./rankedSeason').SeasonRank;
}

/* ---------- teams (server/teams.ts) ----------
   Each team has its own Elo from scrims: start 1000, K 32 with the two teams' ratings, a forfeit at half K for the
   side that showed, a draw scores half. Teams are Unranked for their first TEAM_PLACEMENT scrims (the Teams board's
   cutoff). Team K is close to a new player's, so the player tier cutoffs fit as they are. */
export const TEAM_PLACEMENT = 5;
export const TEAM_K = 32;

export const teamTierOf = (rating: number, rated: number): Tier | null => (rated >= TEAM_PLACEMENT ? tierFor(rating) : null);

/* Standard Elo for one result. score: 1 when a won, 0.5 a draw, 0 when b won. Returns both new ratings. */
export function eloPair(a: number, b: number, score: number, k: number): [number, number] {
  const expect = 1 / (1 + 10 ** ((b - a) / 400));
  const d = k * (score - expect);
  return [a + d, b - d];
}
