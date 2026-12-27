/* The replay this browser kept of a game (game/replay.ts meta): same map, ended within a minute and a half. The Maps
   page's Recent tab (ui/recentPlays.tsx) and the ranked page's last games (pages/Ranked.tsx). Pure. */
import { TICK_RATE } from '../../shared/constants';

export function replayFor(p: { mapId: string; at: number }, list: readonly { id: string; mapId: string; date: number; ticks: number }[]) {
  if (!p.mapId) return undefined;
  let best: { id: string; d: number } | undefined;
  for (const r of list) {
    if (r.mapId !== p.mapId) continue;
    const d = Math.abs(r.date + (r.ticks / TICK_RATE) * 1000 - p.at);
    if (d < 90_000 && (!best || d < best.d)) best = { id: r.id, d };
  }
  return best?.id;
}
