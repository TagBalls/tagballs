/* Mini-games, group I, in the browser (shared/minis/groupI.ts): Wisp. The spirit comes in each snapshot's tagged block
   (shared/minis/wisp.ts SNAP_WISP_MARK). It isn't predicted (the server decides a catch): it's drawn between the last
   samples, or carried on along its speed for a moment when the field is drawn ahead of them (prediction draws the
   present), with any jump eased out over a few frames. 2D: drawOver (a shadow on the floor, the orb lifted over it with
   a trail); the 3D views float it from glows() (view3d/glow3d.ts) and keep only the shadow on their floor. */
import { TICK_RATE } from '../../../shared/constants';
import { SNAP_WISP_MARK, WF_FADE, WF_GONE, WF_SLIP, WISP, blocked, readWispBlock, wispZ, type WispSnap } from '../../../shared/minis/wisp';
import type { BallSnap } from '../../../shared/protocol';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw, ModeGlow } from '../modes';
import { sfx } from '../sound';
import { more, where } from '../sfxMore';

/* the wisp's colours: a warm white core, a gold glow, a violet trail (none of them a team's) */
const WISP_COLORS = { core: '#fffbea', halo: '#ffd36b', trail: '#b98cff' } as const;
/* how far past the newest sample it's carried on (ticks) */
const COAST = 12;

type Sample = { tick: number; w: WispSnap };
type Spark = { x: number; y: number; vx: number; vy: number; at: number; life: number; c: string };

class WispClient implements ClientMode {
  private samples: Sample[] = [];
  /* where it's drawn now, and the eased-out error */
  private shown: { x: number; y: number } | null = null;
  private lastFrame = 0;
  private trail: { x: number; y: number; t: number }[] = [];
  private sparks: Spark[] = [];
  private lastN = -1;
  private lastGone = false;
  constructor(private c: GameClient) {}

  /* off screen: an arrow at the screen's edge toward it (render.ts, the egg's pointer); not while it's gone */
  pointer() {
    if (!this.shown || this.lastGone) return null;
    return { x: this.shown.x, y: this.shown.y, color: '#bff4ff' };
  }

  onSnap(tick: number, _balls: Map<number, BallSnap>, tags?: Map<number, Uint8Array>) {
    const w = readWispBlock(tags?.get(SNAP_WISP_MARK));
    if (!w) return;
    const last = this.samples[this.samples.length - 1];
    if (last && tick <= last.tick) return;
    this.samples.push({ tick, w });
    if (this.samples.length > 30) this.samples.shift();
    /* a catch: a burst where it was; it shows up again elsewhere */
    if (this.lastN >= 0 && w.n > this.lastN && this.shown) {
      this.burst(this.shown.x, this.shown.y, 34, true);
      /* (the catch's chime: sfxMore.ts, with the second wave of sounds) */
      if (typeof AudioContext !== 'undefined') {
        const at = where(this.shown.x, this.shown.y, 30);
        more.wisp(Math.max(0.5, at.g), at.pan);
      }
    }
    else if (w.flags & WF_FADE && !this.lastGone && this.shown) this.burst(this.shown.x, this.shown.y, 14, false);
    if (this.lastGone && !(w.flags & WF_GONE)) {
      this.burst(w.x, w.y, 12, false);
      if (typeof AudioContext !== 'undefined') sfx.powerup();
    }
    this.lastN = w.n;
    this.lastGone = (w.flags & WF_GONE) !== 0;
  }

  /* the newest state at a tick: between samples, or carried on from the newest for a moment */
  private at(rt: number): { x: number; y: number; w: WispSnap; tick: number } | null {
    const n = this.samples.length;
    if (!n) return null;
    let a = this.samples[0], b = a;
    for (let i = n - 1; i >= 0; i--) {
      if (this.samples[i].tick <= rt) {
        a = this.samples[i];
        b = this.samples[Math.min(n - 1, i + 1)];
        break;
      }
    }
    if (rt < this.samples[0].tick) a = b = this.samples[0];
    if (a !== b) {
      const k = Math.max(0, Math.min(1, (rt - a.tick) / (b.tick - a.tick)));
      const jump = Math.hypot(b.w.x - a.w.x, b.w.y - a.w.y) > 2 || (a.w.flags & WF_GONE) !== (b.w.flags & WF_GONE);
      if (jump) return k < 0.5 ? { x: a.w.x, y: a.w.y, w: a.w, tick: a.tick } : { x: b.w.x, y: b.w.y, w: b.w, tick: b.tick };
      return { x: a.w.x + (b.w.x - a.w.x) * k, y: a.w.y + (b.w.y - a.w.y) * k, w: k < 0.5 ? a.w : b.w, tick: rt };
    }
    const ahead = Math.max(0, Math.min(COAST, rt - a.tick)) / TICK_RATE;
    if (a.w.flags & WF_GONE || !ahead) return { x: a.w.x, y: a.w.y, w: a.w, tick: a.tick };
    const x = a.w.x + a.w.vx * ahead, y = a.w.y + a.w.vy * ahead;
    const m = this.c.map;
    /* (not into a wall, unless it's slipping through one) */
    if (m && !(a.w.flags & WF_SLIP) && blocked(m, x, y, 0)) return { x: a.w.x, y: a.w.y, w: a.w, tick: a.tick };
    return { x, y, w: a.w, tick: rt };
  }

  /* where to draw it this frame (eased toward the sample's place; jumps snap) */
  private cache: { rt: number; now: number; v: ReturnType<WispClient['viewNow']> } | null = null;
  private view(rt: number, now: number) {
    if (this.cache && this.cache.rt === rt && this.cache.now === now) return this.cache.v;
    const v = this.viewNow(rt, now);
    this.cache = { rt, now, v };
    return v;
  }
  private viewNow(rt: number, now: number) {
    const s = this.at(rt);
    if (!s) return null;
    const dt = this.lastFrame ? Math.min(100, now - this.lastFrame) : 16;
    this.lastFrame = now;
    const gone = (s.w.flags & WF_GONE) !== 0;
    if (gone || !this.shown || Math.hypot(s.x - this.shown.x, s.y - this.shown.y) > 2.5) this.shown = { x: s.x, y: s.y };
    else {
      const k = 1 - Math.exp(-dt / 45);
      this.shown = { x: this.shown.x + (s.x - this.shown.x) * k, y: this.shown.y + (s.y - this.shown.y) * k };
    }
    if (gone) this.trail = [];
    else {
      /* (kept by game tick, so a paused picture keeps its trail) */
      const lastT = this.trail[this.trail.length - 1];
      if (!lastT || rt > lastT.t) this.trail.push({ x: this.shown.x, y: this.shown.y, t: rt });
      while (this.trail.length && rt - this.trail[0].t > 24) this.trail.shift();
    }
    /* while gone: how far along its return is (0 to 1) */
    const left = gone ? Math.max(0, s.w.back - (rt - s.tick)) : 0;
    const total = s.w.flags & WF_FADE ? WISP.fade : WISP.hide;
    return { x: this.shown.x, y: this.shown.y, w: s.w, gone, back: gone ? 1 - Math.min(1, left / total) : 1 };
  }

  private burst(x: number, y: number, n: number, big: boolean) {
    const now = performance.now();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4, sp = (big ? 2.5 : 1.2) + Math.random() * (big ? 3.5 : 1.5);
      this.sparks.push({ x, y: y - WISP.z * 0.45, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, at: now, life: (big ? 650 : 420) + Math.random() * 250, c: i % 3 === 0 ? WISP_COLORS.trail : i % 3 === 1 ? WISP_COLORS.halo : WISP_COLORS.core });
    }
  }

  glows(renderTick: number, now: number): ModeGlow[] {
    const v = this.view(renderTick, now);
    if (!v) return [];
    const z = wispZ(renderTick);
    if (v.gone) return v.back > 0.35 ? [{ x: v.x, y: v.y, z, r: 0.08 + 0.12 * v.back, core: WISP_COLORS.core, halo: WISP_COLORS.trail, alpha: v.back * 0.6 }] : [];
    const alpha = v.w.flags & WF_SLIP ? 0.55 : 1;
    return [{ x: v.x, y: v.y, z, r: 0.27 + Math.min(v.w.level, WISP.levels) * 0.008, core: WISP_COLORS.core, halo: WISP_COLORS.halo, alpha, trail: this.trail.map((p) => ({ x: p.x, y: p.y, z: wispZ(p.t) })) }];
  }

  drawOver(g: CanvasRenderingContext2D, d: ModeDraw) {
    const v = this.view(d.renderTick, d.now);
    const now = performance.now();
    if (v && d.inView(v.x, v.y)) {
      const z = wispZ(d.renderTick);
      const lift = z * 0.45;
      if (v.gone) {
        /* gathering where it will show: a faint swirl that grows */
        if (!d.floor && v.back > 0.2) {
          const k = v.back;
          g.save();
          const cy = v.y - lift;
          const glow = g.createRadialGradient(v.x, cy, 0, v.x, cy, 1.1);
          glow.addColorStop(0, `rgba(255,236,190,${0.5 * k})`);
          glow.addColorStop(1, 'rgba(185,140,255,0)');
          g.fillStyle = glow;
          g.beginPath();
          g.arc(v.x, cy, 1.1, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = 0.35 + 0.55 * k;
          for (let i = 0; i < 6; i++) {
            const a = now / 240 + (i * Math.PI * 2) / 6, rr = 1.4 * (1 - k) + 0.3;
            g.fillStyle = i % 2 ? WISP_COLORS.trail : WISP_COLORS.halo;
            g.beginPath();
            g.arc(v.x + Math.cos(a) * rr, cy + Math.sin(a) * rr, 0.09, 0, Math.PI * 2);
            g.fill();
          }
          g.restore();
        }
      } else {
        const alpha = v.w.flags & WF_SLIP ? 0.5 : 1;
        /* its shadow on the floor */
        g.fillStyle = `rgba(0,0,0,${0.22 * alpha})`;
        g.beginPath();
        g.ellipse(v.x, v.y + 0.08, 0.34, 0.2, 0, 0, Math.PI * 2);
        g.fill();
        if (!d.floor) this.orb(g, v.x, v.y - lift, alpha, d.reduce, now, d.renderTick, v.w.level);
      }
    }
    if (!d.floor) this.drawSparks(g, now);
  }

  private orb(g: CanvasRenderingContext2D, x: number, y: number, alpha: number, reduce: boolean, now: number, rt: number, level: number) {
    g.save();
    g.globalAlpha = alpha;
    /* the trail: fading dots back along where it's been */
    const tr = this.trail;
    for (let i = 0; i < tr.length - 1; i++) {
      const k = i / tr.length;
      const p = tr[i];
      g.globalAlpha = alpha * k * 0.7;
      g.fillStyle = WISP_COLORS.trail;
      g.beginPath();
      g.arc(p.x, p.y - wispZ(rt) * 0.45, 0.08 + 0.22 * k, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = alpha;
    const flick = reduce ? 1 : 0.92 + 0.08 * Math.sin(now / 55) * Math.sin(now / 83);
    const R = (1.35 + Math.min(level, WISP.levels) * 0.04) * flick;
    const glow = g.createRadialGradient(x, y, 0, x, y, R);
    glow.addColorStop(0, 'rgba(255,246,214,1)');
    glow.addColorStop(0.25, 'rgba(255,211,107,0.7)');
    glow.addColorStop(0.6, 'rgba(185,140,255,0.25)');
    glow.addColorStop(1, 'rgba(185,140,255,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = WISP_COLORS.core;
    g.beginPath();
    g.arc(x, y, 0.25, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,211,107,0.9)';
    g.lineWidth = 0.05;
    g.stroke();
    /* two little motes circling it */
    if (!reduce) for (let i = 0; i < 2; i++) {
      const a = now / 210 + i * Math.PI;
      g.fillStyle = i ? WISP_COLORS.trail : WISP_COLORS.halo;
      g.beginPath();
      g.arc(x + Math.cos(a) * 0.5, y + Math.sin(a) * 0.28, 0.07, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  private drawSparks(g: CanvasRenderingContext2D, now: number) {
    if (!this.sparks.length) return;
    g.save();
    this.sparks = this.sparks.filter((s) => now - s.at < s.life);
    for (const s of this.sparks) {
      const t = (now - s.at) / 1000, k = 1 - (now - s.at) / s.life;
      const drag = 1 - Math.exp(-t * 3);
      g.globalAlpha = k;
      g.fillStyle = s.c;
      g.beginPath();
      g.arc(s.x + (s.vx * drag) / 3, s.y + (s.vy * drag) / 3, 0.05 + 0.07 * k, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
}

export const I_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  wisp: (c) => new WispClient(c),
};
