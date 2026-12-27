import { TICK_RATE } from '../../shared/constants';
import type { Feature } from '../../shared/map';
import { portalReadyAt } from './portalShown';

/* seconds: a shorter rest gets no timer */
const PORTAL_TIMER_MIN = 1.5;

/* feature index → the ready tick last seen and the whole wait, in ticks */
export type PortalWaits = Map<number, { u: number; total: number }>;

const cameOut = new Set<number>();
export function markPortalEntry(from: number, to: number) {
  cameOut.delete(from);
  if (to !== from) cameOut.add(to);
}
/* whether a resting portal shows its own ring (not the exit of a trip this page saw) */
const ownRing = (i: number) => !cameOut.has(i);

/* The tick a portal's ring runs to (portalShown.ts portalReadyAt), 0 when it is open, -1 for no ring: the exit of a
   trip seen here, while its own rest is the later one, shows none. render.ts draws by it; the tests ask it. */
export function portalRingAt(f: Feature, feats: readonly ({ s: number; u?: number } | undefined)[], at = portalReadyAt(f, feats)): number {
  if (at === 0) return 0;
  const st = feats[f.i];
  if (ownRing(f.i) || !st || st.s !== 0) return at;
  return portalReadyAt(f, feats, false) > (st.u || Infinity) ? at : -1;
}

/* (a new game or a rejoin, client.ts init: trips heard before are not this game's) */
export function clearPortalEntries() {
  cameOut.clear();
}

export function portalTimer(waits: PortalWaits, i: number, at: number, now: number) {
  if (!(at > now)) {
    waits.delete(i);
    cameOut.delete(i);
    return null;
  }
  if (at === Infinity) return null;
  let w = waits.get(i);
  if (!w || w.u !== at) waits.set(i, (w = { u: at, total: at - now }));
  if (w.total <= PORTAL_TIMER_MIN * TICK_RATE) return null;
  const left = at - now;
  return { secs: Math.ceil(left / TICK_RATE), k: Math.max(0, Math.min(1, 1 - left / w.total)) };
}

/* the ring, in tiles round (x, y) */
export function drawPortalRing(g: CanvasRenderingContext2D, x: number, y: number, k: number, color: string) {
  g.save();
  g.strokeStyle = color;
  g.globalAlpha = 0.8;
  g.lineWidth = 0.06;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(x, y, 0.46, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
  g.stroke();
  g.restore();
}

