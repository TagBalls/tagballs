import type { Feature } from '../../shared/map';
import type { GameEvent } from '../../shared/protocol';

const PORTAL_HEAR = {
  /* tiles: past this a trip is silent (where()'s default, as the others' one-shots) */
  reach: 20,
  /* the exit's sound against the entrance's at the same distance */
  out: 0.6,
};

interface Trip { id: number; ax: number; ay: number; bx: number; by: number }

/* The trip an event is, or null: the entrance's middle and the point it sends the ball to (the room's own landing
   spot: a free portal's exact point, or the middle of the tile it leads to; a portal with several exits, the one whose
   portal the event names, else the one nearest where the ball is now). */
export function portalTrip(ev: GameEvent, features: readonly Feature[] | undefined, ballAt?: { x: number; y: number } | null): Trip | null {
  if (ev.k !== 'portal' || !features) return null;
  const f = features[ev.from];
  if (!f || f.type !== 'portal') return null;
  let to: [number, number] | null = null;
  if (f.exits?.length) {
    /* (a routed portal's event says its exit, x: portalroute.rs) */
    const said = typeof ev.x === 'number' && ev.x >= 0 ? f.exits[ev.x] : undefined;
    const named = said ?? (ev.to >= 0 ? f.exits.find((e) => e.pair === ev.to) : undefined);
    let best = named ?? f.exits[0];
    if (!named && ballAt) {
      let d = Infinity;
      for (const e of f.exits) {
        const k = (e.to[0] + 0.5 - ballAt.x) ** 2 + (e.to[1] + 0.5 - ballAt.y) ** 2;
        if (k < d) { d = k; best = e; }
      }
    }
    to = [best.to[0] + 0.5, best.to[1] + 0.5];
  } else if (f.toAt) to = [f.toAt[0], f.toAt[1]];
  else if (f.to) to = [f.to[0] + 0.5, f.to[1] + 0.5];
  else if (ev.to >= 0 && features[ev.to]) to = [features[ev.to].cx, features[ev.to].cy];
  if (!to) to = [f.cx, f.cy];
  return { id: ev.id, ax: f.cx, ay: f.cy, bx: to[0], by: to[1] };
}

/* how loud and where each end is heard: `at` is sfxMore.ts where() (or whereFrom with a listener, for tests) */
export function portalHeard(t: Trip, at: (x: number, y: number, reach: number) => { g: number; pan: number }) {
  const a = at(t.ax, t.ay, PORTAL_HEAR.reach), b = at(t.bx, t.by, PORTAL_HEAR.reach);
  return { in: a, out: { g: b.g * PORTAL_HEAR.out, pan: b.pan } };
}
