/* Tracks and kinematic movers: things that move by the game clock alone.

 A track (MapDef.tracks) is a path through waypoints in tile coordinates, straight between them or smoothed into a
 curve (smooth: a Catmull-Rom spline, flattened here to a polyline). It runs as a loop (loop: back to its first point
 and round again) or ping-pong (to its last point and back), at its speed in tiles per second. Anything that rides a
 track (shared/traps.ts: saws, lasers, platforms, moving floors) sits at a share `at` of its length from the start
 and moves with the track's clock, so riders on one track keep their spacing.

 Everything here is a pure function of the tick (and, for a track wired to a button, of the button's switch ticks,
 which ride the existing 'feat' events), with + - * / and sqrt only (and cad.ts's own trig where an angle is needed),
 so the server, prediction and every screen get the same bits and nothing new goes on the wire.

 A wired track (a button linked to the cell of its first point, MapDef.links) runs only while the button is held
 (wire 'run', the default) or stops while it's held (wire 'stop'). Its clock is kept in its feature's state:
 s = 2 * B + run, u = the tick it last switched, B = the clock (ticks travelled) at that tick. trackClock reads it.

 Kinematic movers (kinematic planck bodies placed every tick at their pose for that tick, with the velocity that takes
 them to the next tick's pose, so they push balls like a moving wall) are built and driven by moverBodies.ts
 (makeKinematic, driveKinematic: kept apart so this module has no physics engine in it); circleBoxDepth is for crushing (a ball squeezed into a mover by more than CRUSH_DEPTH pops). The
 physics contraptions helper reuses these for motorized spinners. */
import { TICK_RATE } from './constants';
import { dcos, dsin } from './cad';

export interface Track {
  id: string;
  pts: [number, number][];
  /* a closed loop; else ping-pong */
  loop?: boolean;
  /* tiles per second (TRACK_SPEED) */
  speed?: number;
  /* a curve through the points rather than straight lines */
  smooth?: boolean;
  /* wired to a button: runs while it's held ('run', the default), or stops while it's held ('stop') */
  wire?: 'run' | 'stop';
  /* multi-layer maps: the layer its riders are on (missing = the ground) */
  layer?: number;
}
export const TRACK_MAX = 48;
export const TRACK_PTS = 48;
export const TRACK_SPEED = { lo: 0.25, hi: 10, dflt: 2 } as const;
/* the inspector's speed presets (tiles per second); any value in range is kept */
export const TRACK_SPEEDS = [0.5, 1, 2, 3, 4, 6] as const;
/* positions snap to 1/64 tile, as free objects' do */
const snap = (v: number) => Math.round(v * 64) / 64;
const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/* MapDef.tracks as saved: valid ids (unique), 2 to TRACK_PTS points inside the map, a speed in range. */
export function cleanTracks(v: unknown, w: number, h: number, layers = 0): Track[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Track[] = [];
  const ids = new Set<string>();
  for (const raw of v) {
    if (out.length >= TRACK_MAX) break;
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Record<string, unknown>;
    if (!Array.isArray(t.pts)) continue;
    const pts: [number, number][] = [];
    for (const p of t.pts.slice(0, TRACK_PTS)) {
      if (!Array.isArray(p) || !fin(p[0]) || !fin(p[1])) continue;
      pts.push([snap(Math.max(0, Math.min(w, p[0]))), snap(Math.max(0, Math.min(h, p[1])))]);
    }
    if (pts.length < 2) continue;
    let id = typeof t.id === 'string' && /^[a-z0-9]{1,12}$/i.test(t.id) ? t.id : '';
    if (!id || ids.has(id)) {
      let n = out.length;
      while (ids.has(`t${n}`)) n++;
      id = `t${n}`;
    }
    ids.add(id);
    const o: Track = { id, pts };
    if (t.loop === true) o.loop = true;
    if (fin(t.speed) && t.speed !== TRACK_SPEED.dflt) o.speed = Math.round(Math.max(TRACK_SPEED.lo, Math.min(TRACK_SPEED.hi, t.speed)) * 100) / 100;
    if (t.smooth === true) o.smooth = true;
    if (t.wire === 'stop') o.wire = 'stop';
    if (Number.isInteger(t.layer) && (t.layer as number) > 0 && (t.layer as number) <= layers) o.layer = t.layer as number;
    out.push(o);
  }
  return out.length ? out : undefined;
}

/* ---------- resolved tracks ---------- */

export interface RTrack {
  i: number;
  id: string;
  /* the polyline (a loop's ends at its first point again) and the distance along it at each point */
  xs: number[];
  ys: number[];
  cum: number[];
  len: number;
  loop: boolean;
  speed: number;
  wire: 'run' | 'stop';
  l: number;
  /* its feature (map.ts 'track', on the cell of its first point): wired when a button is linked to it */
  feat?: number;
  wired?: boolean;
}
/* how many straight pieces each span of a smooth track is flattened into */
const SMOOTH_STEPS = 12;
export function resolveTrack(t: Track, i: number): RTrack {
  const p = t.pts;
  const n = p.length;
  let xs: number[] = [], ys: number[] = [];
  const loop = !!t.loop;
  if (t.smooth && n >= 3) {
    /* uniform Catmull-Rom through every point; a loop wraps round, an open track repeats its end points */
    const at = (k: number) => (loop ? p[((k % n) + n) % n] : p[Math.max(0, Math.min(n - 1, k))]);
    const spans = loop ? n : n - 1;
    for (let s = 0; s < spans; s++) {
      const [p0, p1, p2, p3] = [at(s - 1), at(s), at(s + 1), at(s + 2)];
      for (let j = 0; j < SMOOTH_STEPS; j++) {
        const u = j / SMOOTH_STEPS, u2 = u * u, u3 = u2 * u;
        const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (-a + 3 * b - 3 * c + d) * u3);
        xs.push(f(p0[0], p1[0], p2[0], p3[0]));
        ys.push(f(p0[1], p1[1], p2[1], p3[1]));
      }
    }
    const last = loop ? p[0] : p[n - 1];
    xs.push(last[0]);
    ys.push(last[1]);
  } else {
    xs = p.map((q) => q[0]);
    ys = p.map((q) => q[1]);
    if (loop) {
      xs.push(p[0][0]);
      ys.push(p[0][1]);
    }
  }
  const cum = [0];
  for (let k = 1; k < xs.length; k++) cum.push(cum[k - 1] + Math.sqrt((xs[k] - xs[k - 1]) ** 2 + (ys[k] - ys[k - 1]) ** 2));
  return { i, id: t.id, xs, ys, cum, len: cum[cum.length - 1], loop, speed: t.speed ?? TRACK_SPEED.dflt, wire: t.wire === 'stop' ? 'stop' : 'run', l: t.layer ?? 0 };
}

/* a feature's state as the room keeps it (and prediction's latest from the server) */
export interface FeatS { s: number; u: number }

/* Ticks travelled by tick `tick`: the tick itself, unless the track is wired (then its feature's state says). */
function trackClock(rt: RTrack, tick: number, st?: FeatS): number {
  if (!rt.wired) return tick;
  const s = st?.s ?? (rt.wire === 'stop' ? 1 : 0), u = st?.u ?? 0;
  const run = s & 1, base = (s - run) / 2;
  return run ? base + (tick - u) : base;
}

/* the point a distance s along the track (a loop wraps; ping-pong goes there and back) */
export function pathAt(rt: RTrack, s: number): [number, number] {
  const L = rt.len;
  if (!(L > 1e-9)) return [rt.xs[0], rt.ys[0]];
  let d: number;
  if (rt.loop) d = ((s % L) + L) % L;
  else {
    const q = ((s % (2 * L)) + 2 * L) % (2 * L);
    d = q > L ? 2 * L - q : q;
  }
  const c = rt.cum;
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (c[m] <= d) lo = m;
    else hi = m;
  }
  const seg = c[hi] - c[lo];
  const k = seg > 1e-12 ? (d - c[lo]) / seg : 0;
  return [rt.xs[lo] + (rt.xs[hi] - rt.xs[lo]) * k, rt.ys[lo] + (rt.ys[hi] - rt.ys[lo]) * k];
}
/* Where a rider is at a tick. A track can carry any number of riders, each with its own start, way and speed:
   at: where it starts, a share (0 to 1) of the way along (a loop's whole lap; ping-pong: start to end);
   rev: it starts off backward (toward the start; round a loop the other way);
   spd: its own speed in tiles a second (missing: the track's). Riders share the track's clock (and its button). */
export function riderAt(rt: RTrack, at: number, tick: number, st?: FeatS, rev?: boolean, spd?: number): [number, number] {
  return pathAt(rt, riderDist(rt, at, tick, st, rev, spd));
}
/* the distance along the track's path a rider has come by a tick (before a loop wraps or ping-pong turns) */
function riderDist(rt: RTrack, at: number, tick: number, st?: FeatS, rev?: boolean, spd?: number): number {
  return ((rev ? -1 : 1) * (spd ?? rt.speed) * trackClock(rt, tick, st)) / TICK_RATE + at * rt.len;
}
/* The way a rider is going at a tick (a unit vector along the path), for arrows: from where it is to a hair on. */
export function riderWay(rt: RTrack, at: number, tick: number, st?: FeatS, rev?: boolean, spd?: number): [number, number] {
  const d = riderDist(rt, at, tick, st, rev, spd), e = (rev ? -1 : 1) * Math.min(0.05, rt.len / 100 || 0.05);
  const [x0, y0] = pathAt(rt, d), [x1, y1] = pathAt(rt, d + e);
  const n = Math.hypot(x1 - x0, y1 - y0);
  return n > 1e-9 ? [(x1 - x0) / n, (y1 - y0) / n] : [1, 0];
}
/* "Spread evenly": n riders spaced the same time apart round the track's cycle. Round a loop: shares i / n, all one
   way. Ping-pong (there and back is the cycle): the ones past half way start at the mirror share, going back. */
export function spreadRiders(n: number, loop: boolean, rev = false): { at: number; rev: boolean }[] {
  const out: { at: number; rev: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    const k = i / Math.max(1, n);
    if (loop) out.push({ at: Math.round(k * 1000) / 1000, rev });
    else {
      const q = k * 2;
      out.push(q <= 1 ? { at: Math.round(q * 1000) / 1000, rev } : { at: Math.round((2 - q) * 1000) / 1000, rev: !rev });
    }
  }
  return out;
}

/* ---------- kinematic movers ---------- */

/* How deep a circle (centre (px, py) in the box's frame, radius r) is in a box of half sizes hw, hh: below 0, apart. */
export function circleBoxDepth(px: number, py: number, hw: number, hh: number, r: number): number {
  const qx = Math.max(-hw, Math.min(hw, px)), qy = Math.max(-hh, Math.min(hh, py));
  const dx = px - qx, dy = py - qy;
  if (dx === 0 && dy === 0) return r + Math.min(hw - Math.abs(px), hh - Math.abs(py));
  return r - Math.sqrt(dx * dx + dy * dy);
}
/* a ball squeezed into a solid mover by more than this (tiles) pops: one pushed freely stays within the solver's slop */
export const CRUSH_DEPTH = 0.16;
/* a unit vector for an angle in degrees, with our own trig (right angles come out exact) */
export function unitOf(deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [Math.round(dcos(a) * 1e12) / 1e12, Math.round(dsin(a) * 1e12) / 1e12];
}
