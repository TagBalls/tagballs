/* The game page's numbers that change every second or faster (frame rate, Auto's quality, the game clock), kept here
   for the small parts that show them (pages/Play.tsx HudClock, NetStatLive), so the whole page doesn't render again
   each time (shared/clientPerfLive.ts REACT_QUIET). Before, each change set the page's own state: the whole HUD
   rendered once or twice a second, ten times a second in a game's last ten seconds. */
import { useSyncExternalStore } from 'react';

export class HudTicks {
  fps = 0;
  /* the last second's refreshes skipped and its slowest frame, ms (game/framePacing.ts) */
  skips = 0;
  worst = 0;
  quality = 'high';
  /* Auto's "fewer effects" step is on (clientPerfLive BANNER_TRIM reads it) */
  trim = false;
  clock = 0;
  /* once a second, so what reads the client itself (ping) refreshes too */
  beat = 0;
  private ls = new Set<() => void>();
  private ver = 0;
  set(p: { fps?: number; skips?: number; worst?: number; quality?: string; trim?: boolean; clock?: number; beat?: boolean }) {
    let ch = !!p.beat;
    if (p.beat) this.beat++;
    if (p.fps !== undefined && p.fps !== this.fps) (this.fps = p.fps), (ch = true);
    if (p.skips !== undefined && p.skips !== this.skips) (this.skips = p.skips), (ch = true);
    if (p.worst !== undefined) this.worst = p.worst;
    if (p.quality !== undefined && p.quality !== this.quality) (this.quality = p.quality), (ch = true);
    if (p.trim !== undefined && p.trim !== this.trim) (this.trim = p.trim), (ch = true);
    if (p.clock !== undefined && p.clock !== this.clock) (this.clock = p.clock), (ch = true);
    if (ch) {
      this.ver++;
      this.ls.forEach((l) => l());
    }
  }
  subscribe = (l: () => void) => {
    this.ls.add(l);
    return () => void this.ls.delete(l);
  };
  version = () => this.ver;
}

/* re-renders the caller when any of the numbers changes */
export function useHudTicks(h: HudTicks) {
  useSyncExternalStore(h.subscribe, h.version);
  return h;
}
