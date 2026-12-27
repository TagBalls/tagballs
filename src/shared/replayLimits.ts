import { MAP_BYTES_LIMIT } from './mapLimits';

/* the init message's bytes: the map (a map endpoint's body cap, shared/mapLimits.ts MAP_BYTES_LIMIT) and room for the
   rest (players, every feature's state, the room) */
export const INIT_BYTES_MAX = MAP_BYTES_LIMIT + 1_000_000;
/* any later message's bytes (the largest real ones are players lists of 64 balls, some tens of KB) */
export const MSG_BYTES_MAX = 1_000_000;

/* What the viewer keeps from one message, counted against the decode cap: one for the message, and one for each
   event, player, stats row, feature or shape angle in it. */
export function msgWork(m: unknown): number {
  if (!m || typeof m !== 'object') return 1;
  const o = m as Record<string, unknown>;
  const n = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  switch (o.t) {
    case 'init': return 1 + n(o.players) + n(o.feats);
    case 'ev': return 1 + n(o.ev);
    case 'players': return 1 + n(o.players);
    case 'stats': return 1 + n(o.s);
    case 'shp': return 1 + (n(o.a) >> 1);
    default: return 1;
  }
}

/* A players list as the viewer reads it: by id, the last entry for an id winning; anything not an object is skipped. */
export function playersOf<P extends { id: number }>(list: unknown): Map<number, P> {
  const out = new Map<number, P>();
  if (Array.isArray(list)) for (const p of list) if (p && typeof p === 'object') out.set((p as P).id, p as P);
  return out;
}
