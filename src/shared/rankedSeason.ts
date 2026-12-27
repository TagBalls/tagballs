import { START_RATING, tierFor, type Tier } from './ranks';

export const SEASON_PLACEMENT = 5;
/* how much of the gap from START_RATING a new season keeps */
const SEASON_CARRY = 0.5;

/* where a season rating starts from the queue rating at that moment */
export const seasonSeed = (queueRating: number) => START_RATING + (queueRating - START_RATING) * SEASON_CARRY;

/* null while still in placement */
export const seasonTierOf = (rating: number, rated: number): Tier | null => (rated >= SEASON_PLACEMENT ? tierFor(rating) : null);

export const seasonLabel = (n: number) => (n > 0 ? `Season ${n}` : 'Preseason');

/* one queue's season on the profile and the end screen */
export interface SeasonRank {
  season: number;
  rating: number;
  rated: number;
  wins: number;
  peak: number;
  tier: Tier['id'] | null;
  /* place on the season board, once placed */
  rank: number | null;
}
