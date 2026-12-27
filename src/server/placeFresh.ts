
export const HOSTS_HOT_MS = 10_000;
/* Node room boxes', the Rust test room's and Backup places' reads while idle */
export const HOSTS_IDLE_MS = 30_000;
/* Dedicated processes' reads while idle: the longest sweep whose bound (healthAgeBound) stays under PLACE_FRESH_MS */
const PROC_IDLE_MS = 12_000;
export const PLACE_FRESH_MS = 20_000;

/* the Dedicated processes' sweep */
export function procSweep(hot: boolean): number {
  return hot ? HOSTS_HOT_MS : PROC_IDLE_MS;
}
/* may a placement go by an answer asked at goodAt (the one rule: rustNow, rustHealthFor, rustLikely) */
export function placeFreshAt(goodAt: number | undefined, now: number): boolean {
  return goodAt !== undefined && now - goodAt <= PLACE_FRESH_MS;
}
/* the most a waiting-line or joiner game is held for a read already out (an idle site's first request), end to end,
   from its first player's hold: the hold's end runs the pass that places or refuses it */
export const PLACE_HOLD_MS = 2_000;
/* a line or joiner placement that may be held (the caller's players: none spent): World sets `held` when it gives no
   room because the game is held */
export type HoldAsk = { held?: boolean };
/* is a read worth holding for: the process's last read landed (good) within PLACE_HOLD_MS, or it was never read since
   World started (lastMs undefined); a failed or timed-out last read is Infinity */
export function placeHoldQuick(lastMs: number | undefined): boolean {
  return lastMs === undefined || lastMs < PLACE_HOLD_MS;
}
