import { useSyncExternalStore } from 'react';
import { type RankedFamily, type RankedSummary } from '../../shared/ranked';
import type { WaitView } from '../../shared/waiting';
import type { LookGame } from './lookGame';

/* the ranked games on, Capture first (World forms them in that order) */
export const rankedGamesOnPage = (): RankedFamily[] => ['capture', ...([]), ...([])];
/* more than Capture: the page shows a game choice */
export const rankedChoice = () => rankedGamesOnPage().length > 1;
/* the joiner's game and its ranked game */
export const rankedOfLook = (g: LookGame): RankedFamily => (g === 'egg' ? 'egg' : g === 'duel' ? 'duel' : 'capture');

const KEY = 'tb:rkGames';
let picked: RankedFamily[] | null = null;
const subs = new Set<() => void>();
/* the kept pick, only games that are on, at least one (Capture at first) */
export function rankedPicked(): RankedFamily[] {
  if (picked) return picked;
  const on = rankedGamesOnPage();
  let kept: unknown = null;
  try {
    kept = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    kept = null;
  }
  const list = Array.isArray(kept) ? on.filter((g) => kept.includes(g)) : [];
  picked = list.length ? list : ['capture'];
  return picked;
}
function setRankedPicked(next: readonly RankedFamily[]) {
  const on = rankedGamesOnPage();
  const list = on.filter((g) => next.includes(g));
  if (!list.length) return;
  picked = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage blocked: kept for this page only */
  }
  for (const f of subs) f();
}
/* one game on or off; the last one picked stays */
export const toggleRanked = (g: RankedFamily) => setRankedPicked(rankedPicked().includes(g) ? rankedPicked().filter((x) => x !== g) : [...rankedPicked(), g]);
export const useRankedPicked = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), rankedPicked, rankedPicked);
/* the join's `games` (only with a choice on the page: "capture,duel") */
export const gamesParam = (games: readonly RankedFamily[] = rankedPicked()) => (rankedChoice() ? games.join(',') : undefined);
/* one game's summary by region from the poll: Capture's `rs`, Eggball's and Duel's `rsg` */
export const summaryOfGame = (w: Pick<WaitView, 'rs' | 'rsg'> | null | undefined, g: RankedFamily): Record<string, RankedSummary> | undefined => (g === 'capture' ? w?.rs : w?.rsg?.[g]);
