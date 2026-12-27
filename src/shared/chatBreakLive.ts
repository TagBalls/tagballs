import { TICK_RATE } from './constants';

/* (scripts/chill-test.ts sets globalThis.TAGBALLS_CHAT_BREAK to test it either way) */
export const CHAT_BREAK_LIVE: boolean = (globalThis as { TAGBALLS_CHAT_BREAK?: boolean }).TAGBALLS_CHAT_BREAK ?? true;
export const REVOTE_MAX = 2;
/* one More time: as long as the first break (room.ts CHILL_CAP) */
export const MORE_TICKS = 180 * TICK_RATE;
export const CHAT_BREAK_TOTAL = 15 * 60 * TICK_RATE;
export const STAY_TOTAL = 30 * 60 * TICK_RATE;
/* closer than this to the total: no more time */
const MORE_MIN = 30 * TICK_RATE;

/* What the state's chill carries for these (all optional, so either side can be older) */
type ChatBreakView = { on: boolean; go?: boolean; revotes?: number; capAt?: number; step?: number };

/* why a Revote can't happen now ('' if it can). open: the map vote is still open; noVote: this end screen had none */
export function revoteWhy(c: ChatBreakView, o: { open: boolean; noVote: boolean }): string {
  if (!c.on) return 'Revote is for stay and chat.';
  if (c.go) return 'Starting already.';
  if (o.noVote) return 'No map vote this time.';
  if ((c.revotes ?? 0) >= REVOTE_MAX) return 'No revotes left.';
  if (o.open) return 'Vote still open.';
  return '';
}
/* why More time can't happen now ('' if it can); phaseEnds: when the break ends now */
export function moreWhy(c: ChatBreakView, phaseEnds: number): string {
  if (!c.on) return 'More time is for stay and chat.';
  if (c.go) return 'Starting already.';
  if (c.capAt !== undefined && c.capAt - phaseEnds < MORE_MIN) return `At the ${(c.step ? STAY_TOTAL : CHAT_BREAK_TOTAL) / TICK_RATE / 60} minute limit.`;
  return '';
}
