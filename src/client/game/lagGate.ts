const LAG_HOLD_S = 3;
const LAG_START_MS = 20_000;
const LAG_GAP_MS = 30_000;
const LAG_SAME_MS = 45_000;
const LAG_COMPUTER = 'Your computer is dropping frames';

type LagGate = { lastAt: number; byText: Map<string, number>; map: unknown; mapAt: number };
export const lagGate = (): LagGate => ({ lastAt: -1e9, byText: new Map(), map: null, mapAt: -1e9 });

/* whether `raw` (held `n` seconds in a row) shows now; records it when it does. map: the game's map now (null before it
   loads; left out: no hold); a new one starts its LAG_START_MS */
export function lagShow(g: LagGate, raw: string, n: number, now: number, autoLowered: boolean, map?: unknown): boolean {
  if (map && map !== g.map) {
    g.map = map;
    g.mapAt = now;
  }
  if (!raw || n < LAG_HOLD_S) return false;
  if (raw === LAG_COMPUTER && (autoLowered || (map !== undefined && (!g.map || now - g.mapAt < LAG_START_MS)))) return false;
  if (now - g.lastAt < LAG_GAP_MS) return false;
  if (now - (g.byText.get(raw) ?? -1e9) < LAG_SAME_MS) return false;
  g.lastAt = now;
  g.byText.set(raw, now);
  return true;
}
