import { PHYS, POWER } from '../../shared/constants';
import { BF_ALIVE } from '../../shared/protocol';

const DASH_MS = 220;
/* how far back the streak reaches */
const TRAIL_MS = 130;
/* snapshots further apart (ticks) read no dash */
const MAX_GAP = 4;
/* a dash not reached by the drawn clock by then starts anyway */
const WAIT_MS = 300;
/* a drawn jump past this (tiles in a frame: a portal, a respawn) ends the look */
const JUMP = 2.5;
const CAP = 16;

interface DashBall { flags: number; dcd?: number; vx: number; vy: number }
interface DashSnap { tick: number; balls: Map<number, DashBall> }

/* ticks since `cur` dashed, `gap` ticks after `prev`; -1: no dash */
function dashSince(prev: DashBall | undefined, cur: DashBall, gap: number): number {
  if (!prev || gap < 1 || gap > MAX_GAP || !(prev.flags & BF_ALIVE) || !(cur.flags & BF_ALIVE)) return -1;
  const cd = POWER.dashCooldown, d0 = prev.dcd ?? 0, d1 = cur.dcd ?? 0;
  /* (the room counts the rest down in the dash's own tick or the next: one tick of slack) */
  if (d0 > gap || d1 > cd || d1 < cd - gap - 1) return -1;
  return Math.max(0, cd - d1 - 1);
}

/* the predictor's rest from one step to the next: a dash pressed this step */
const stepDashed = (last: number, cd: number) => cd > last && cd <= POWER.dashCooldown && cd >= POWER.dashCooldown - 1;

/* the dashes the client found, for the renderer (one game client a page) */
type Pending = { id: number; tick: number; own: boolean; ux: number; uy: number; at: number };
const pending: Pending[] = [];
const unit = (x: number, y: number) => { const l = Math.hypot(x, y); return l > 1e-6 ? [x / l, y / l] : [0, 0]; };
function note(id: number, tick: number, own: boolean, vx: number, vy: number) {
  const [ux, uy] = unit(vx, vy);
  pending.push({ id, tick, own, ux, uy, at: performance.now() });
  if (pending.length > CAP) pending.shift();
}

/* client.ts onSnapshot: every ball that dashed since the last snapshot but `skip` (yours while prediction draws it) */
export function dashSnap(prev: DashSnap | undefined, cur: DashSnap, skip: number) {
  if (!prev) return;
  const gap = cur.tick - prev.tick;
  for (const [id, b] of cur.balls) {
    if (id === skip) continue;
    const ago = dashSince(prev.balls.get(id), b, gap);
    if (ago >= 0) note(id, cur.tick - ago, false, b.vx, b.vy);
  }
}
let own = { id: 0, cd: 0 };
/* client.ts afterStep (no replays): your ball's dash rest as the predictor has it after this step; alive false resets */
export function dashStep(id: number, cd: number, vx: number, vy: number, alive = true) {
  if (!alive || own.id !== id) {
    own = { id, cd: alive ? cd : 0 };
    return;
  }
  if (stepDashed(own.cd, cd)) note(id, -Infinity, true, vx, vy);
  own.cd = cd;
}

type Pt = { x: number; y: number };
type Fx = { id: number; t0: number; x0: number; y0: number; ux: number; uy: number; color: string; pts: (Pt & { t: number })[]; seed: number };
interface DashDraw {
  now: number;
  renderTick: number;
  /* the ball as drawn this frame (alive), else undefined */
  ball: (id: number) => Pt | undefined;
  color: (id: number) => string;
  low: boolean;
  /* reduce effects or reduce motion: the afterimages only */
  calm: boolean;
  high: boolean;
}
const easeOut = (k: number) => 1 - (1 - k) ** 3;

export class DashFx {
  /* off: the old look (the control in dash-fx-e2e) */
  off = false;
  /* a dash's start, for its sound (Play.tsx) */
  onStart?: (id: number, x: number, y: number) => void;
  readonly fx: Fx[] = [];
  /* (tests) dashes started and frames drawn with a streak */
  started = 0;
  drawn = 0;
  private full = false;

  /* anything to start or draw (render.ts asks before it builds the frame's input) */
  get busy() {
    return pending.length > 0 || this.fx.length > 0;
  }
  clear() {
    this.fx.length = 0;
    pending.length = 0;
  }

  /* each frame under the balls, in tile units: starts the dashes due, records where their balls are drawn, draws them */
  draw(g: CanvasRenderingContext2D, o: DashDraw) {
    if (this.off) {
      pending.length = 0;
      this.fx.length = 0;
      return;
    }
    const now = o.now;
    for (let i = 0; i < pending.length; i++) {
      const p = pending[i];
      if (!p.own && o.renderTick < p.tick && now - p.at < WAIT_MS) continue;
      pending.splice(i--, 1);
      const b = o.ball(p.id);
      if (!b || this.fx.some((f) => f.id === p.id && now - f.t0 < DASH_MS * 0.6)) continue;
      this.fx.push({ id: p.id, t0: now, x0: b.x, y0: b.y, ux: p.ux, uy: p.uy, color: o.color(p.id), pts: [{ x: b.x, y: b.y, t: now }], seed: (p.id * 7919 + this.started) >>> 0 });
      if (this.fx.length > CAP) this.fx.shift();
      this.started++;
      this.onStart?.(p.id, b.x, b.y);
    }
    this.full = !o.low && !o.calm;
    if (!this.fx.length) return;
    const R = PHYS.ballRadius;
    let any = false;
    g.save();
    for (let i = 0; i < this.fx.length; i++) {
      const f = this.fx[i], k = (now - f.t0) / DASH_MS, b = o.ball(f.id), last = f.pts[f.pts.length - 1];
      if (k >= 1 || !b || Math.hypot(b.x - last.x, b.y - last.y) > JUMP) {
        this.fx.splice(i--, 1);
        continue;
      }
      if (now > last.t) f.pts.push({ x: b.x, y: b.y, t: now });
      while (f.pts.length > 2 && now - f.pts[1].t > TRAIL_MS) f.pts.shift();
      const pts = f.pts, fade = 1 - k;
      const len = pathLen(pts);
      if (this.full) {
        /* the ring and the dust where it began */
        g.globalAlpha = 0.7 * fade;
        g.strokeStyle = f.color;
        g.lineWidth = 0.08 * fade + 0.02;
        g.beginPath();
        g.arc(f.x0, f.y0, R * (0.8 + 1.1 * easeOut(k)), 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = '#e8e8e8';
        const n = o.high ? 6 : 4, back = Math.atan2(-f.uy, -f.ux);
        for (let j = 0; j < n; j++) {
          const a = back + ((j / (n - 1)) * 2 - 1) * 1.25 + (((f.seed >> j) & 3) - 1.5) * 0.08, r = R * (0.7 + 0.9 * easeOut(k)) * (0.8 + ((f.seed >> (j + 3)) & 3) * 0.1);
          g.globalAlpha = 0.45 * fade;
          g.beginPath();
          g.arc(f.x0 + Math.cos(a) * r, f.y0 + Math.sin(a) * r, 0.06 + 0.04 * (1 - k), 0, Math.PI * 2);
          g.fill();
        }
        /* the smear: tapered from the ball back along where it was drawn */
        if (len > R * 0.3) {
          g.globalAlpha = 0.38 * fade;
          g.fillStyle = f.color;
          smear(g, pts, len, R * 0.92);
        }
      }
      if (len > R * 0.3 && o.low) {
        /* Low: two plain afterimages, one fill */
        g.fillStyle = f.color;
        g.globalAlpha = 0.34 * fade;
        g.beginPath();
        for (let j = 1; j <= 2; j++) {
          const p = along(pts, len, len * (1 - j * 0.4));
          g.moveTo(p.x + R, p.y);
          g.arc(p.x, p.y, R * (1 - j * 0.08), 0, Math.PI * 2);
        }
        g.fill();
        any = true;
      } else if (len > R * 0.3) {
        /* afterimages along the path */
        g.fillStyle = f.color;
        for (let j = 1; j <= 3; j++) {
          const p = along(pts, len, len * (1 - j * 0.3));
          g.globalAlpha = (0.5 - j * 0.12) * fade;
          g.beginPath();
          g.arc(p.x, p.y, R * (1 - j * 0.06), 0, Math.PI * 2);
          g.fill();
        }
        any = true;
      }
    }
    g.restore();
    if (any) this.drawn++;
  }

  /* the ball stretched along its dash this frame (Medium and High, 2D): its angle and how much; undefined: none */
  stretch(id: number, now: number): { a: number; s: number } | undefined {
    if (!this.full || !this.fx.length) return undefined;
    for (const f of this.fx) {
      if (f.id !== id) continue;
      const k = (now - f.t0) / (DASH_MS * 0.7);
      if (k >= 1 || (!f.ux && !f.uy)) return undefined;
      return { a: Math.atan2(f.uy, f.ux), s: 0.22 * (1 - k) * (1 - k) };
    }
    return undefined;
  }
}

function pathLen(pts: Pt[]) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return l;
}
/* the place `at` tiles along the path from its oldest point */
function along(pts: Pt[], len: number, at: number): Pt {
  let l = 0;
  for (let i = 1; i < pts.length; i++) {
    const s = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (l + s >= at && s > 0) {
      const t = (at - l) / s;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
    }
    l += s;
  }
  return pts[pts.length - 1];
}
/* one filled shape: width w at the newest point, narrowing to a point at the oldest */
function smear(g: CanvasRenderingContext2D, pts: Pt[], len: number, w: number) {
  const left: Pt[] = [], right: Pt[] = [];
  let l = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    const h = w * Math.pow(l / len, 0.8);
    left.push({ x: pts[i].x - (dy / d) * h, y: pts[i].y + (dx / d) * h });
    right.push({ x: pts[i].x + (dy / d) * h, y: pts[i].y - (dx / d) * h });
  }
  g.beginPath();
  g.moveTo(left[0].x, left[0].y);
  for (let i = 1; i < left.length; i++) g.lineTo(left[i].x, left[i].y);
  for (let i = right.length - 1; i >= 0; i--) g.lineTo(right[i].x, right[i].y);
  g.closePath();
  g.fill();
}
