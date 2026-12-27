export const RANKED_SEASON_LIVE: boolean = (globalThis as { __TB_RANKED_SEASON?: boolean }).__TB_RANKED_SEASON ?? true;
export const SEASON_CHART_MAX = 200;
export const SEASONS_MAX = 40;

/* (pts: whole ratings, oldest first; first: the game number of pts[0] this season, 1 unless older games were cut;
   peak: the season's highest rating once placed) */
/* (tiers: with the ranked tiers, each point's tier as shown after that game and the rule it was stored under, one
   character a point, shared/rankedTiers.ts chartTierCode; the chart marks a promotion or a drop from them) */
export interface SeasonChart { pts: number[]; first: number; peak: number; tiers?: string }
export interface SeasonPast { season: number; rating: number; tier: string; peak: number; place: number }

/* the point the peak mark sits on: the last point at the peak, or -1 when the peak is not among the points drawn (it
   was reached in a game older than the cap, or today for a viewer who is not shown today) */
export const peakIndex = (c: SeasonChart) => c.pts.lastIndexOf(c.peak);
