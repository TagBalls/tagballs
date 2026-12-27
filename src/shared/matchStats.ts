import type { RankedBlock, RankedMineLine } from './rankedMatch';

/* timeline entry kinds: [tick since the start, kind, a, b]
   GRAB a grabbed; CAP a capped for team b; DROP carrier a popped (b popped them, or -1) and the flag went home;
   RET a returned carrier b; POP a popped b (neither carrying); HAND a handed the flag to b; SCORE team a scored b */
export const EV = { GRAB: 0, CAP: 1, DROP: 2, RET: 3, POP: 4, HAND: 5, SCORE: 6 } as const;
export type MatchEvent = [number, number, number, number];

/* the stats a match keeps per player, in this order on the wire to the match page (compact rows) */
export const MATCH_COLS = [
  'score', 'off', 'def', 'sup', 'captures', 'assists', 'grabs', 'flaccids', 'drops', 'hold', 'handoffs', 'goodHandoffs',
  'tags', 'pops', 'returns', 'prevent', 'blocks', 'support', 'kept', 'powerups', 'play',
] as const;
export type MatchCol = (typeof MATCH_COLS)[number];

export interface MatchPlayer {
  /* the id in the game (timeline entries use it) */
  id: number;
  name: string;
  /* account name for a profile link (missing for guests, bots and anyone with stats off) */
  user?: string;
  team: number;
  bot?: 1;
  /* MATCH_COLS in order; hold, prevent, support and play are in seconds */
  s: number[];
  x?: number[];
}

export interface MatchDetail {
  id: number;
  ended: number;
  map: string;
  mapId: string;
  mode: string;
  red: number;
  blue: number;
  winner: number;
  secs: number;
  private: boolean;
  players: MatchPlayer[];
  /* empty for games saved before the timeline was kept */
  events: MatchEvent[];
  /* names of people in the timeline who aren't in the table (left early): id → [name, team] */
  gone?: Record<number, [string, number]>;
  /* a ranked match: its block (everyone's rating change), and the signed-in player's own line (shared/rankedMatch.ts) */
  ranked?: RankedBlock;
  rankedMine?: RankedMineLine;
}

/* stats with a leaderboard (server/matchStats.ts statLeaders): column, label, kind ('n' count, 't' ticks) */
export const BOARD_STATS = [
  ['captures', 'Caps', 'n'], ['assists', 'Assists', 'n'], ['grabs', 'Grabs', 'n'], ['hold', 'Hold', 't'],
  ['tags', 'Tags', 'n'], ['returns', 'Returns', 'n'], ['prevent', 'Prevent', 't'], ['handoffs', 'Handoffs', 'n'],
  ['good_handoffs', 'Good handoffs', 'n'], ['blocks', 'Blocks', 'n'], ['support', 'Support', 't'], ['kept', 'Kept flags', 'n'],
] as const;
export type BoardStat = (typeof BOARD_STATS)[number][0];
export const isBoardStat = (s: unknown): s is BoardStat => BOARD_STATS.some((b) => b[0] === s);
/* per-minute boards need this much play in the period (minutes) */
export const PER_MIN_MIN = 30;
