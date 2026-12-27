export const PING_SPLIT_LIVE = true;
export const SERVER_BEHIND_WINDOW_MS = 10_000;
const SERVER_BEHIND_SHOW_MS = 80;
const SERVER_BEHIND_BIG_MS = 150;
/* waits: the pings the room held (when, how long, ms); the "Server behind" to show now, or 0 */
export function serverBehindShown(waits: readonly { at: number; ms: number }[], now: number): number {
  let n = 0, most = 0;
  for (const w of waits) {
    if (now - w.at > SERVER_BEHIND_WINDOW_MS) continue;
    if (w.ms > most) most = w.ms;
    if (w.ms >= SERVER_BEHIND_SHOW_MS) n++;
  }
  return n >= 2 || most >= SERVER_BEHIND_BIG_MS ? most : 0;
}
/* one pong's split: `w` the room's word on how long it may have held it (ms), `floor` the best round trip lately; the
   wait counted is at most `w` and never more than this round trip's excess over the floor */
export function splitPing(rtt: number, w: number | undefined, floor: number): { net: number; waited: number } {
  const waited = PING_SPLIT_LIVE && typeof w === 'number' && w > 0 ? Math.round(Math.min(w, Math.max(0, rtt - floor))) : 0;
  return { net: rtt - waited, waited };
}
