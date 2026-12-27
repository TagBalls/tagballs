import { TICK_RATE } from './constants';
import type { MapDef } from './map';
import { readObjects } from './objects';
import { TILT } from './minis/tilt';

/* the push presets, a multiple of Tilt maze's push (TILT.accel, tiles/s²): Gentle, Normal, Steep, Very steep */
export const TILT_PUSHES = [0.5, 1, 1.5, 2] as const;
export const TILT_PUSH_NAMES = ['Gentle', 'Normal', 'Steep', 'Very steep'] as const;
type TiltWay = 'arrow' | 'cycle' | 'roll';
export const TILT_WAYS: readonly TiltWay[] = ['arrow', 'cycle', 'roll'];
export const TILT_WAY_NAMES: Record<TiltWay, string> = { arrow: 'Its arrow', cycle: 'Turns each press', roll: 'Way you roll in' };

export const TILT_SW = {
  /* ticks from the press to the tilt (and from a toggle off to level again) */
  lead: Math.round(0.2 * TICK_RATE),
  /* seconds: default and longest tilt, default and longest rest */
  secs: 6,
  maxSecs: 30,
  cd: 2,
  maxCd: 30,
  /* how close a ball's centre comes to press it (tiles) */
  reach: 0.6,
  /* the Tilt item: seconds, and its push (a multiple of TILT.accel) */
  item: { secs: 4, k: 1.25 },
} as const;

/* a switch as the game reads it: where, its layer, its arrow (degrees), push (tiles/s²), ticks (0: toggle), rest ticks */
export interface TiltPad { x: number; y: number; l: number; ang: number; a: number; secs: number; cd: number; way: TiltWay }
export function tiltPadSettings(params: Record<string, unknown> | undefined): { k: number; secs: number; cd: number; way: TiltWay } {
  const p = params ?? {};
  const k = typeof p.k === 'number' && (TILT_PUSHES as readonly number[]).includes(p.k) ? p.k : 1;
  const secs = typeof p.secs === 'number' && Number.isInteger(p.secs) && p.secs >= 0 && p.secs <= TILT_SW.maxSecs ? p.secs : TILT_SW.secs;
  const cd = typeof p.cd === 'number' && Number.isInteger(p.cd) && p.cd >= 0 && p.cd <= TILT_SW.maxCd ? p.cd : TILT_SW.cd;
  const way = TILT_WAYS.includes(p.way as TiltWay) ? (p.way as TiltWay) : 'arrow';
  return { k, secs, cd, way };
}
/* params as saved: known keys, defaults left out */
export function cleanTiltParams(q: Record<string, unknown>): Record<string, number | string> {
  const s = tiltPadSettings(q), out: Record<string, number | string> = {};
  if (typeof q.k === 'number') {
    const k = TILT_PUSHES.reduce((b, v) => (Math.abs(v - (q.k as number)) < Math.abs(b - (q.k as number)) ? v : b), 1 as number);
    if (k !== 1) out.k = k;
  }
  if (typeof q.secs === 'number' && Number.isFinite(q.secs)) {
    const v = Math.max(0, Math.min(TILT_SW.maxSecs, Math.round(q.secs)));
    if (v !== TILT_SW.secs) out.secs = v;
  }
  if (typeof q.cd === 'number' && Number.isFinite(q.cd)) {
    const v = Math.max(0, Math.min(TILT_SW.maxCd, Math.round(q.cd)));
    if (v !== TILT_SW.cd) out.cd = v;
  }
  if (s.way !== 'arrow') out.way = s.way;
  return out;
}
/* the map's switches, in object order (their index is the wire's) */
const padCache = new WeakMap<object, TiltPad[]>();
export function tiltPadsOf(def: Pick<MapDef, 'objects' | 'tiles' | 'layers'> | null | undefined): TiltPad[] {
  if (!def?.objects?.length) return [];
  const hit = padCache.get(def.objects);
  if (hit) return hit;
  const out: TiltPad[] = [];
  padCache.set(def.objects, out);
  for (const o of readObjects(def)) {
    if (o.kind !== 'tilt') continue;
    const s = tiltPadSettings(o.params);
    out.push({ x: o.x, y: o.y, l: o.layer ?? 0, ang: o.angle, a: TILT.accel * s.k, secs: Math.round(s.secs * TICK_RATE), cd: Math.round(s.cd * TICK_RATE), way: s.way });
  }
  return out;
}

/* The floor's tilt (GameState.tiltSw): the way (a unit vector), the push (tiles/s²), the tick it starts, the tick it
   ends (0: until the switch is pressed again), the switch (its index; -1: a Tilt item) and who did it. A tilt that
   replaced one still on keeps that one's push (px, py, pa, until pto, 0: no end) until its own starts, so the floor
   never goes level for the creak and nobody's prediction is caught out. */
export interface TiltNow { x: number; y: number; a: number; from: number; to: number; pad: number; by: number; px?: number; py?: number; pa?: number; pto?: number }
export const tiltOn = (t: TiltNow | null | undefined, tick: number): boolean => !!t && tick >= t.from && (t.to === 0 || tick < t.to);
/* from the wire (the browser checks what it's sent) */
export function cleanTiltNow(v: unknown): TiltNow | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (k: string) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : NaN);
  const t: TiltNow = { x: n('x'), y: n('y'), a: n('a'), from: n('from'), to: n('to'), pad: n('pad'), by: n('by') };
  if (Object.values(t).some((x) => Number.isNaN(x)) || Math.abs(t.a) > 50) return null;
  const pa = n('pa');
  if (!Number.isNaN(pa) && Math.abs(pa) <= 50 && pa) {
    t.pa = pa;
    t.px = Number.isNaN(n('px')) ? 0 : n('px');
    t.py = Number.isNaN(n('py')) ? 0 : n('py');
    t.pto = Number.isNaN(n('pto')) ? 0 : n('pto');
  }
  return t;
}
