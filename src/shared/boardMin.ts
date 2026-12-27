export const BOARD_MIN = {
  /* Win rate: rated games among the player's last ROLLING (db.ts) */
  winrate: 100,
  /* every all-time stat board (Score, Captures, Wins, Games, More stats): rated games */
  allTime: 100,
  ranked: 100,
  rankedSeason: 20,
} as const;

/* the floor of a Leaders or More stats board, or 0 for none (the Rating, Degree and Teams boards keep their own rules) */
export function boardMinOf(stat: string, period: string): number {
  if (stat === 'winrate') return BOARD_MIN.winrate;
  if (stat === 'rating' || stat === 'degree' || stat === 'teams') return 0;
  return period === 'all' ? BOARD_MIN.allTime : 0;
}

/* games still to play before a board takes you (0: on it, or no floor) */
export const gamesToPlace = (games: number, min: number) => Math.max(0, Math.ceil(min) - Math.max(0, Math.floor(games)));
