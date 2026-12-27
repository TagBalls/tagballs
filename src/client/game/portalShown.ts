import type { Feature } from '../../shared/map';

type Feats = readonly ({ s: number; u?: number } | undefined)[];

/* what a portal is now: ready, resting itself, shut by its exit's rest, or an exit only */
export const PORTAL_OPEN = 0, PORTAL_RESTING = 1, PORTAL_BLOCKED = 2, PORTAL_EXIT = 3;

/* (a feature with no state yet counts as ready, as render.ts draws it) */
function upAt(feats: Feats, p: number | undefined): boolean {
  return p === undefined || (feats[p]?.s ?? 1) !== 0;
}

export function portalState(f: Feature, feats: Feats): number {
  if (!f.to && !f.exits?.length && !f.route) return PORTAL_EXIT;
  if (!upAt(feats, f.i)) return PORTAL_RESTING;
  if (f.route) return PORTAL_OPEN;
  const ex = f.exits;
  if (ex?.length) {
    for (let k = 0; k < ex.length; k++) if (upAt(feats, ex[k].pair)) return PORTAL_OPEN;
    return PORTAL_BLOCKED;
  }
  return upAt(feats, f.pair) ? PORTAL_OPEN : PORTAL_BLOCKED;
}

/* The tick a portal takes a ball again, from the room's own end ticks (feat `u`) the page has: the later of its own
   rest's end and the end of the rest that shuts it from its exit (plain trip: its pair's; weighted: the earliest end
   among its exits, all resting). 0: open now. Infinity: never (an exit only) or a rest with no known end.
   `own` false: the exit's part only (the exit of a trip seen here shows no ring for its own rest, portalTimer.ts).
   A routed trip re-rests an exit that rests already (portalroute.rs), so an entrance's own rest can end before its
   exit's: the ring must run to the later one, or it shows ready seconds early. The ring and the lit look both use it. */
function endOf(feats: Feats, p: number | undefined): number {
  if (upAt(feats, p)) return 0;
  return feats[p!]?.u || Infinity;
}
export function portalReadyAt(f: Feature, feats: Feats, own = true): number {
  if (!f.to && !f.exits?.length && !f.route) return Infinity;
  const me = own ? endOf(feats, f.i) : 0;
  if (f.route) return me;
  const ex = f.exits;
  let by: number;
  if (ex?.length) {
    by = Infinity;
    for (let k = 0; k < ex.length; k++) {
      const e = endOf(feats, ex[k].pair);
      if (e < by) by = e;
    }
  } else by = endOf(feats, f.pair);
  return me > by ? me : by;
}

