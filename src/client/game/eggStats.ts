/* Eggball's scoreboard cells (server egg.rs egg_count_give, stats.rs stats_json): a live stats row carries takeaways,
   turnovers and the side's hold in seconds at 18 to 20 in an Eggball game; the end's stats carry them as ticks. The
   table reads usage at 21, worked out here, and -1 for a value the room never counted (an older room): shown as a dash,
   never as 0. Pure (scripts/egg-stats-test.ts). */
import { TICK_RATE } from '../../shared/constants';
import type { PlayerStats } from '../../shared/protocol';

export const EGG_TAKEAWAYS = 18, EGG_TURNOVERS = 19, EGG_TEAM_HOLD = 20, EGG_USAGE = 21;
/* the end rows' blocks and support, after the Eggball cells */
export const END_BLOCKS = 22, END_SUPPORT = 23;

/* usage, a whole percent: your hold of your side's while you played (0 when your side never had it) */
const usagePct = (hold: number, team: number) => (team > 0 ? Math.round((100 * hold) / team) : 0);

/* a live row's cell, Eggball's included: rows from an older room have no cell 18 */
export function eggLiveCell(row: readonly number[] | undefined, i: number, egg: boolean): number {
  if (!row) return 0;
  const counted = row.length > EGG_TEAM_HOLD;
  if (egg && !counted && (i === 17 || (i >= EGG_TAKEAWAYS && i <= EGG_USAGE))) return -1;
  if (i === EGG_USAGE) return usagePct(row[7] ?? 0, row[EGG_TEAM_HOLD] ?? 0);
  return row[i] ?? 0;
}

/* the end screen's Eggball cells from a player's end stats (assists, takeaways, turnovers, team hold in seconds, usage) */
export function eggEndCells(st: PlayerStats): number[] {
  if (st.turnovers === undefined) return [-1, -1, -1, -1, -1];
  const team = st.teamHoldTicks ?? 0;
  return [st.assists ?? 0, st.takeaways ?? 0, st.turnovers, Math.floor(team / TICK_RATE), usagePct(st.holdTicks, team)];
}

