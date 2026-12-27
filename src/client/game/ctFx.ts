import { CT, bodyOf, contraptionsOf, nearBody, outlineAt, partsOf, turnOf, type CtPose } from '../../shared/simData/contraptions';
import { isDiagChar, isSolidChar, type ParsedMap } from '../../shared/map';
import { glassSfx } from './sound';

interface Shard { x: number; y: number; vx: number; vy: number; a: number; w: number; s: number; life: number; max: number; bounces: number }
interface Crack { x: number; y: number; r: number; seed: number }
interface Pane { broken: boolean; cracks: Crack[]; shimmer: number; flash?: { x: number; y: number; t: number }; lastCrack: number }
interface Ball { id: number; x: number; y: number; vx: number; vy: number }

export class CtFx {
  private map: ParsedMap | null = null;
  private panes = new Map<number, Pane>();
  private shards: Shard[] = [];
  private seen = false;

  /* each frame: what changed since the last (dt in seconds); near(x, y) 0 to 1, how loud something there sounds */
  update(m: ParsedMap, poses: CtPose[] | undefined, balls: readonly Ball[], dt: number, o: { reduce: boolean; low: boolean; near: (x: number, y: number) => number }) {
    if (m !== this.map) {
      this.map = m;
      this.panes.clear();
      this.shards = [];
      this.seen = false;
    }
    const list = contraptionsOf(m);
    if (!poses || poses.length !== list.length) return;
    const now = performance.now() / 1000;
    list.forEach((c, i) => {
      if (CT[c.kind].fam !== 'glass') return;
      const p = poses[i];
      const broken = !!p.broken;
      let pane = this.panes.get(i);
      if (!pane) this.panes.set(i, (pane = { broken, cracks: [], shimmer: 0, lastCrack: 0 }));
      const parts = partsOf(bodyOf(c));
      /* the ball nearest the pane, and where on the pane it is */
      let nb: Ball | null = null, nd = Infinity;
      for (const b of balls) {
        const d = Math.hypot(b.x - c.x, b.y - c.y);
        if (d < nd) { nd = d; nb = b; }
      }
      if (this.seen && broken && !pane.broken) {
        /* it broke: a flash, shards, the sound */
        const hit = nb ? nearestOn(parts, c.x, c.y, c.angle, nb.x, nb.y) : [c.x, c.y] as [number, number];
        pane.flash = { x: hit[0], y: hit[1], t: now };
        pane.cracks = [];
        if (!o.reduce) this.burst(parts, c.x, c.y, c.angle, hit, nb, o.low ? 8 : 22);
        glassSfx.shatter(o.near(hit[0], hit[1]));
      } else if (this.seen && !broken && pane.broken) {
        pane.shimmer = o.reduce ? 0 : 1;
        pane.cracks = [];
        glassSfx.regrow(o.near(c.x, c.y));
      } else if (!broken && nb && now - pane.lastCrack > 0.3) {
        /* a hard knock that didn't break it: a crack where it hit */
        const sp = Math.hypot(nb.vx, nb.vy), hitAt = c.hit ?? CT.glass.dflt.hit!;
        if (sp > hitAt * 0.4 && nearBody(parts, c.x, c.y, c.angle, nb.x, nb.y, 0.55)) {
          const at = nearestOn(parts, c.x, c.y, c.angle, nb.x, nb.y);
          if (!pane.cracks.some((k) => Math.hypot(k.x - at[0], k.y - at[1]) < 0.35) && pane.cracks.length < 8) {
            pane.cracks.push({ x: at[0], y: at[1], r: 0.25 + Math.min(0.35, (sp / hitAt) * 0.3), seed: Math.random() * 1000 });
            pane.lastCrack = now;
            glassSfx.crack(o.near(at[0], at[1]));
          }
        }
      }
      pane.broken = broken;
      if (pane.shimmer > 0) pane.shimmer = Math.max(0, pane.shimmer - dt * 2);
    });
    this.seen = true;
    /* shards fly, fall (gravity maps) and bounce off the floor a couple of times */
    const g = m.gravity;
    for (const s of this.shards) {
      s.life -= dt;
      if (g) s.vy += g * dt;
      else { s.vx *= 1 - 2.5 * dt; s.vy *= 1 - 2.5 * dt; }
      const nx = s.x + s.vx * dt, ny = s.y + s.vy * dt;
      if (g && s.vy > 0 && solid(m, nx, ny) && s.bounces < 2) {
        s.vy = -s.vy * 0.35;
        s.vx *= 0.6;
        s.bounces++;
      } else {
        s.x = nx;
        s.y = ny;
      }
      s.a += s.s * dt;
    }
    this.shards = this.shards.filter((s) => s.life > 0);
  }

  private burst(parts: ReturnType<typeof partsOf>, x: number, y: number, deg: number, hit: [number, number], b: Ball | null, n: number) {
    const o = outlineAt(parts, x, y, deg);
    const ring = o.rings[0];
    let dx = b ? b.vx : hit[0] - x, dy = b ? b.vy : hit[1] - y;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    for (let i = 0; i < n; i++) {
      /* from somewhere on the pane, most near the hit */
      let sx = hit[0], sy = hit[1];
      if (ring && Math.random() < 0.5) {
        const a = ring[Math.floor(Math.random() * ring.length)], c = ring[Math.floor(Math.random() * ring.length)];
        const k = Math.random();
        sx = a[0] + (c[0] - a[0]) * k;
        sy = a[1] + (c[1] - a[1]) * k;
      }
      const sp = 2 + Math.random() * 6, spread = (Math.random() - 0.5) * 1.6;
      const [co, si] = turnOf((spread * 180) / Math.PI);
      const vx = (dx * co - dy * si) * sp, vy = (dx * si + dy * co) * sp - (this.map?.gravity ? 2 + Math.random() * 3 : 0);
      const max = 0.7 + Math.random() * 0.7;
      this.shards.push({ x: sx, y: sy, vx, vy, a: Math.random() * Math.PI * 2, w: 0.08 + Math.random() * 0.16, s: (Math.random() - 0.5) * 18, life: max, max, bounces: 0 });
    }
  }

  /* over the contraptions: cracks on intact panes, the regrow shimmer, the break flash and the shards */
  draw(g: CanvasRenderingContext2D, poses: CtPose[] | undefined) {
    const m = this.map;
    if (!m || !poses) return;
    const list = contraptionsOf(m);
    const now = performance.now() / 1000;
    for (const [i, pane] of this.panes) {
      const c = list[i];
      if (!c) continue;
      if (!pane.broken && pane.cracks.length) {
        g.save();
        g.strokeStyle = 'rgba(235,250,255,0.85)';
        g.lineWidth = 0.025;
        for (const k of pane.cracks) crackStar(g, k);
        g.restore();
      }
      if (pane.shimmer > 0) {
        const o = outlineAt(partsOf(bodyOf(c)), c.x, c.y, c.angle);
        g.save();
        g.beginPath();
        for (const r of o.rings) { r.forEach((q, j) => (j ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath(); }
        g.clip();
        g.fillStyle = `rgba(255,255,255,${0.5 * pane.shimmer})`;
        g.fill();
        /* a bright band sweeping across */
        const [co, si] = turnOf(c.angle), k = (1 - pane.shimmer) * 4 - 2;
        g.strokeStyle = `rgba(255,255,255,${0.9 * pane.shimmer})`;
        g.lineWidth = 0.25;
        g.beginPath();
        g.moveTo(c.x + co * k - si * 2, c.y + si * k + co * 2);
        g.lineTo(c.x + co * k + si * 2, c.y + si * k - co * 2);
        g.stroke();
        g.restore();
      }
      if (pane.flash && now - pane.flash.t < 0.2) {
        const k = (now - pane.flash.t) / 0.2;
        g.save();
        const gr = g.createRadialGradient(pane.flash.x, pane.flash.y, 0, pane.flash.x, pane.flash.y, 0.3 + 1.2 * k);
        gr.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - k)})`);
        gr.addColorStop(1, 'rgba(200,240,255,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(pane.flash.x, pane.flash.y, 0.3 + 1.2 * k, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
    if (!this.shards.length) return;
    g.save();
    for (const s of this.shards) {
      const k = Math.max(0, s.life / s.max);
      g.save();
      g.translate(s.x, s.y);
      g.rotate(s.a);
      g.globalAlpha = Math.min(1, k * 1.6);
      g.fillStyle = 'rgba(190,235,255,0.75)';
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 0.015;
      g.beginPath();
      g.moveTo(-s.w, -s.w * 0.4);
      g.lineTo(s.w, -s.w * 0.1);
      g.lineTo(-s.w * 0.2, s.w * 0.7);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    }
    g.restore();
  }
    }

/* a crack star: a few jagged lines out from the hit, and a ring of short links */
function crackStar(g: CanvasRenderingContext2D, k: Crack) {
  let s = k.seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  g.beginPath();
  const n = 6;
  const ends: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.6;
    let x = k.x, y = k.y;
    g.moveTo(x, y);
    const L = k.r * (0.6 + rnd() * 0.6);
    for (let j = 1; j <= 3; j++) {
      const aa = a + (rnd() - 0.5) * 0.5;
      x = k.x + Math.cos(aa) * (L * j) / 3;
      y = k.y + Math.sin(aa) * (L * j) / 3;
      g.lineTo(x, y);
    }
    ends.push([k.x + Math.cos(a) * L * 0.45, k.y + Math.sin(a) * L * 0.45]);
  }
  ends.forEach((p, i) => {
    const q = ends[(i + 1) % ends.length];
    g.moveTo(p[0], p[1]);
    g.lineTo(q[0], q[1]);
  });
  g.stroke();
}
/* the nearest point of a body's outline (at x, y turned deg) to (px, py) */
function nearestOn(parts: ReturnType<typeof partsOf>, x: number, y: number, deg: number, px: number, py: number): [number, number] {
  const o = outlineAt(parts, x, y, deg);
  let best: [number, number] = [x, y], bd = Infinity;
  for (const r of o.rings) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L2)) : 0;
    const qx = a[0] + dx * t, qy = a[1] + dy * t, d = (qx - px) ** 2 + (qy - py) ** 2;
    if (d < bd) { bd = d; best = [qx, qy]; }
  }
  return best;
}
const solid = (m: ParsedMap, x: number, y: number) => {
  const c = m.grid[Math.floor(y)]?.[Math.floor(x)];
  return c !== undefined && (isSolidChar(c) || isDiagChar(c));
};
