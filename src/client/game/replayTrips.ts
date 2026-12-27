import { TICK_RATE } from '../../shared/constants';
import type { Feature } from '../../shared/map';
import { BF_ALIVE, type GameEvent } from '../../shared/protocol';

type PortalEv = Extract<GameEvent, { k: 'portal' }>;
interface TripBall { x: number; y: number; vx: number; vy: number; flags: number; layer?: number }
interface TripFrame { tick: number; balls: ReadonlyMap<number, TripBall> }

const TRIP = {
  /* tiles from an entrance's middle a ball can be on the frame before its trip: touching it (its radius and the ball's),
     plus how far it rolls between frames */
  inReach: 1.1,
  /* tiles from an exit's landing point a ball can be on the frame after: on it, or a tile beside it when the exit is
     covered (diagonal 1.42), plus how far it rolls between frames */
  outReach: 1.6,
  /* a jump shorter than this is rolling, not a trip */
  minJump: 2,
  /* frames further apart than this (a gap in the file) say nothing about how a ball got there */
  maxGap: 8,
};

/* the points a portal sends a ball to, with the portal there (as portalTrip.ts reads them) */
function exitsOf(f: Feature, features: readonly Feature[]): { x: number; y: number; pair: number; l: number }[] {
  if (f.exits?.length) return f.exits.map((e) => ({ x: e.to[0] + 0.5, y: e.to[1] + 0.5, pair: e.pair ?? -1, l: e.toLayer ?? 0 }));
  const l = f.toLayer ?? f.layer ?? 0;
  if (f.toAt) return [{ x: f.toAt[0], y: f.toAt[1], pair: f.pair ?? -1, l }];
  if (f.to) return [{ x: f.to[0] + 0.5, y: f.to[1] + 0.5, pair: f.pair ?? -1, l }];
  const p = f.pair !== undefined ? features[f.pair] : undefined;
  return p ? [{ x: p.cx, y: p.cy, pair: p.i, l: p.layer ?? 0 }] : [];
}

const layerOf = (b: TripBall) => (b.layer ?? 0) & 7;

/* Every portal trip in the frames, as the room's 'portal' events, at the tick the viewer switches the ball across (the
   middle of the two frames: lerpBalls). */
function derivePortalTrips(frames: readonly TripFrame[], features: readonly Feature[]): { tick: number; ev: PortalEv }[] {
  const portals = features.filter((f) => f.type === 'portal').map((f) => ({ f, outs: exitsOf(f, features) })).filter((p) => p.outs.length);
  const out: { tick: number; ev: PortalEv }[] = [];
  if (!portals.length) return out;
  for (let k = 1; k < frames.length; k++) {
    const a = frames[k - 1], b = frames[k], gap = b.tick - a.tick;
    if (gap <= 0 || gap > TRIP.maxGap) continue;
    const secs = gap / TICK_RATE;
    for (const [id, sb] of b.balls) {
      const sa = a.balls.get(id);
      if (!sa || !(sa.flags & BF_ALIVE) || !(sb.flags & BF_ALIVE)) continue;
      if (Math.hypot(sb.x - sa.x, sb.y - sa.y) < TRIP.minJump) continue;
      const rin = TRIP.inReach + Math.hypot(sa.vx, sa.vy) * secs, rout = TRIP.outReach + Math.hypot(sb.vx, sb.vy) * secs;
      let best: { from: number; to: number } | null = null, bd = Infinity;
      for (const { f, outs } of portals) {
        if ((f.layer ?? 0) !== layerOf(sa) || Math.hypot(sa.x - f.cx, sa.y - f.cy) > rin) continue;
        /* (still at the entrance: not gone through it) */
        if ((f.layer ?? 0) === layerOf(sb) && Math.hypot(sb.x - f.cx, sb.y - f.cy) <= rin) continue;
        for (const o of outs) {
          if (o.l !== layerOf(sb)) continue;
          const d = Math.hypot(sb.x - o.x, sb.y - o.y);
          if (d <= rout && d < bd) {
            bd = d;
            best = { from: f.i, to: o.pair };
          }
        }
      }
      if (best) out.push({ tick: a.tick + Math.ceil(gap / 2), ev: { k: 'portal', id, from: best.from, to: best.to } });
    }
  }
  return out;
}

/* the derived events (seen, not heard) */
const DERIVED = new WeakSet<object>();
export const isDerived = (ev: object) => DERIVED.has(ev);

/* The events the viewer plays effects from: the file's own; when it has no portal event at all, with the trips its
   frames show merged in by tick. The same list for the same replay (cached). */
const cache = new WeakMap<object, readonly { tick: number; ev: GameEvent }[]>();
export function fxEvents<E extends { tick: number; ev: GameEvent }>(r: { events: E[]; frames: readonly TripFrame[]; map: { features: readonly Feature[] } }): readonly { tick: number; ev: GameEvent }[] {
  const had = cache.get(r);
  if (had) return had;
  let list: readonly { tick: number; ev: GameEvent }[] = r.events;
  if (!r.events.some((e) => e.ev?.k === 'portal')) {
    const trips = derivePortalTrips(r.frames, r.map.features);
    if (trips.length) {
      for (const t of trips) DERIVED.add(t.ev);
      const m: { tick: number; ev: GameEvent }[] = [];
      let i = 0, j = 0;
      while (i < r.events.length || j < trips.length) {
        if (j >= trips.length || (i < r.events.length && r.events[i].tick <= trips[j].tick)) m.push(r.events[i++]);
        else m.push(trips[j++]);
      }
      list = m;
    }
  }
  cache.set(r, list);
  return list;
}
