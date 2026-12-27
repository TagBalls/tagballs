import { EGG } from '../../shared/simData/eggball';
import { TICK_RATE } from '../../shared/constants';

type Pos = { x: number; y: number };
type AimWho = 'mate' | 'enemy' | 'none';
export interface AimBall { id: number; x: number; y: number; vx: number; vy: number; team: number }
export interface AimReach { who: AimWho; id: number; at: Pos | null; tick: number }
export interface AimLead { id: number; at: Pos; from: Pos; ticks: number }

/* others are moved on at their present speed for at most this long (seconds), then held: a guess past a second and a
   half is mostly wrong anyway */
const MOVE_ON_S = 1.5;
/* a lead is shown for a teammate moving at least this fast (tiles/s) whose lead point is this far from them (tiles) */
const LEAD_MIN_SPEED = 1.2;
const LEAD_MIN_SHIFT = 0.35;
/* the teammate you aim at when the pass reaches nobody: lead point within this angle of the aim (radians, 20 degrees) */
const LEAD_CONE = 0.35;

/* the first ball the flight reaches: `pts[k]` is the egg k ticks after the throw (k 0: where it starts) */
export function aimReach(pts: readonly Pos[], balls: readonly AimBall[], team: number, reach = EGG.catchDist): AimReach {
  const r2 = reach * reach;
  for (let k = 0; k < pts.length; k++) {
    const t = Math.min(k / TICK_RATE, MOVE_ON_S), p = pts[k];
    let best = -1, bd = r2;
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      const dx = b.x + b.vx * t - p.x, dy = b.y + b.vy * t - p.y, d = dx * dx + dy * dy;
      if (d <= bd) [best, bd] = [i, d];
    }
    if (best >= 0) {
      const b = balls[best];
      return { who: b.team === team ? 'mate' : 'enemy', id: b.id, at: { x: p.x, y: p.y }, tick: k };
    }
  }
  return { who: 'none', id: 0, at: null, tick: -1 };
}

/* how far a straight throw has gone from where it starts after k ticks (tiles), k 0 to n: the room's free flight
   (tb2.c: v = v / (1 + dt c) each tick, then x += dt v), no walls */
let table: Float64Array | null = null;
function flightReach(n = 180): Float64Array {
  if (table && table.length > n) return table;
  const t = new Float64Array(n + 1), dt = 1 / TICK_RATE;
  let v = EGG.throwSpeed, x = 0;
  for (let k = 1; k <= n; k++) {
    v = v / (1 + dt * EGG.damping);
    x += dt * v;
    t[k] = x;
  }
  return (table = t);
}

/* where to aim so a straight throw from `me` meets `mate` (moving at its present speed, MOVE_ON_S at most): the first
   tick the throw (from EGG.throwOffset out) has gone as far as the teammate will be then. null: out of the throw's
   reach within `n` ticks */
function leadPoint(me: Pos, mate: AimBall, n = 150): { at: Pos; ticks: number } | null {
  const reach = flightReach(n);
  for (let k = 1; k <= n; k++) {
    const t = Math.min(k / TICK_RATE, MOVE_ON_S);
    const at = { x: mate.x + mate.vx * t, y: mate.y + mate.vy * t };
    if (EGG.throwOffset + reach[k] >= Math.hypot(at.x - me.x, at.y - me.y)) return { at, ticks: k };
  }
  return null;
}

/* the lead shown this frame: for the teammate the pass reaches, else the one whose lead point is nearest the aim
   within LEAD_CONE; none for a teammate standing still or barely moving */
export function aimLead(me: Pos, d: readonly [number, number], balls: readonly AimBall[], team: number, reached: AimReach): AimLead | null {
  const aim = Math.atan2(d[1], d[0]);
  let best: AimLead | null = null, bestA = LEAD_CONE;
  for (const b of balls) {
    if (b.team !== team || Math.hypot(b.vx, b.vy) < LEAD_MIN_SPEED) continue;
    if (reached.who === 'mate' && b.id !== reached.id) continue;
    const l = leadPoint(me, b);
    if (!l || Math.hypot(l.at.x - b.x, l.at.y - b.y) < LEAD_MIN_SHIFT) continue;
    let da = Math.abs(Math.atan2(l.at.y - me.y, l.at.x - me.x) - aim);
    if (da > Math.PI) da = 2 * Math.PI - da;
    if (reached.who === 'mate' || da < bestA) {
      best = { id: b.id, at: l.at, from: { x: b.x, y: b.y }, ticks: l.ticks };
      bestA = da;
    }
  }
  return best;
}
