/* Tilt maze (mini-game, shared/minis/groupF.ts): the floor tilts one way and then another on a fixed beat, so every
 ball is pushed that way as if rolling downhill. Worked out from the tick alone (MapDef.tilt: every how many seconds,
 and the order of the ways), so the server and prediction push the very same way on the very same tick
 (shared/physics.ts stepWorld). A map without `tilt` never tilts. */
import { TICK_RATE } from '../constants';
import type { MapDef } from '../map';

export const TILT = {
  /* the push, tiles/s²: under a ball's own acceleration, so you can fight it but not for free */
  accel: 2.6,
  /* seconds between turns (a map may set its own), and the warning before each */
  every: 5,
  warn: Math.round(1.2 * TICK_RATE),
  order: 'dlur',
} as const;

const WAY: Record<string, [number, number]> = { d: [0, 1], u: [0, -1], l: [-1, 0], r: [1, 0] };

/* the map's tilt as saved: every 3 to 15 s, an order of d, l, u and r (1 to 8 letters) */
export function cleanTilt(v: unknown): MapDef['tilt'] {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as { every?: unknown; order?: unknown };
  const every = typeof o.every === 'number' && Number.isFinite(o.every) ? Math.max(3, Math.min(15, Math.round(o.every))) : TILT.every;
  const order = typeof o.order === 'string' ? o.order.toLowerCase().replace(/[^dlur]/g, '').slice(0, 8) : '';
  return { every, ...(order && order !== TILT.order ? { order } : {}) };
}

/* the way the floor tilts at this tick, the next way, and the tick it turns */
export function tiltAt(def: Pick<MapDef, 'tilt'>, tick: number): { way: string; dir: [number, number]; next: string; turns: number } | null {
  const t = def.tilt;
  if (!t) return null;
  const order = t.order || TILT.order;
  const span = Math.max(1, Math.round((t.every || TILT.every) * TICK_RATE));
  const n = Math.floor(Math.max(0, tick) / span);
  const way = order[n % order.length], next = order[(n + 1) % order.length];
  return { way, dir: WAY[way] ?? [0, 1], next, turns: (n + 1) * span };
}
