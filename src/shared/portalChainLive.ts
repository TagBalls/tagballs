import type { Feature } from './map';

const PORTAL_CHAIN_LIVE = true;
/* tests flip it (scripts/portal-chain-test.ts) */
export const PORTAL_CHAIN = { on: PORTAL_CHAIN_LIVE };

/* the portal a trip that lands at (x, y) on `layer` comes out of: the entrance's pair if it has one, else a portal whose
   middle is within half a tile of the landing (a one-way trip that lands on a portal); -1: none */
export function portalLockAt(features: readonly Feature[], pair: number | undefined, x: number, y: number, layer: number): number {
  if (pair !== undefined) return pair;
  let best = -1, bd = 0.25;
  for (const f of features) {
    if (f.type !== 'portal' || (f.layer ?? 0) !== layer) continue;
    const d = (f.cx - x) ** 2 + (f.cy - y) ** 2;
    if (d < bd) { bd = d; best = f.i; }
  }
  return best;
}
