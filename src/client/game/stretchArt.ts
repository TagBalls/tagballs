/* The art of stretchy walls (shared/stretch.ts): elastic bands that bend round the balls sunk in them and twang when
 they let go, and the strands a top-down sticky wall pulls out of a ball leaving it, which snap at the zone's edge.
 render.ts calls in each frame; the sounds play from here, so every view that draws a game (play, replays, the
 tutorial, the sandbox) sounds the same. The band's bend follows the physics' own sums (bandTouch, stickyNear), from
 the drawn positions. Fewer effects keeps the bend and the strands and drops the twang's wobble and the snap's bits. */
import { PHYS, isBigBall } from '../../shared/constants';
import { EGG, EGG_ID } from '../../shared/simData/eggball';
import type { ParsedMap } from '../../shared/map';
import { layerView } from '../../shared/mapLayers';
import { objIndexOf, railPoints, type RObj } from '../../shared/objects';
import { BF_ALIVE } from '../../shared/protocol';
import { sizeOf } from '../../shared/simData/powers';
import { bandFrame, bandGeo, bandTouch, bandsNear, stickyHold, stickyIndex, stickyNear, type BandTouch } from '../../shared/stretch';
import type { BallView } from './client';
import { stretchSfx } from './sound';
import { restBuild, restGet, restStore, tileScale } from './restPic';

/* a ball's radius as drawn */
const viewRadius = (b: Pick<BallView, 'id' | 'flags'>) => (isBigBall(b.id) ? PHYS.puckRadius : b.id === EGG_ID ? EGG.radius : PHYS.ballRadius * sizeOf(b.flags));

/* ---------- the band's look ---------- */
const BAND_DARK = '#3a1026', BAND_CORE = '#ff5f8f', BAND_HI = 'rgba(255,220,232,0.55)';
const POST = '#c9d2e3', POST_DARK = '#2a3144';

/* its line drawn every tenth of a tile or so, with how far along each point is */
interface Dense { x: Float64Array; y: Float64Array; s: Float64Array; len: number }
const denseCache = new WeakMap<RObj, Dense>();
function dense(r: RObj): Dense {
  const hit = denseCache.get(r);
  if (hit) return hit;
  const pts = railPoints(r);
  const xs: number[] = [], ys: number[] = [], ss: number[] = [];
  let at = 0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1], L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(L / 0.08));
    for (let i = 0; i < n; i++) {
      xs.push(ax + ((bx - ax) * i) / n);
      ys.push(ay + ((by - ay) * i) / n);
      ss.push(at + (L * i) / n);
    }
    at += L;
  }
  const e = pts[pts.length - 1];
  xs.push(e[0]);
  ys.push(e[1]);
  ss.push(at);
  const d = { x: Float64Array.from(xs), y: Float64Array.from(ys), s: Float64Array.from(ss), len: at };
  denseCache.set(r, d);
  return d;
}

/* how much a push at s0 moves the point at s: 1 there, easing off to nothing `wide` away, and never past the band's
   anchored ends (straight in from each end, as a stretched band is) */
function bump(s: number, s0: number, wide: number, len: number) {
  const u = Math.max(0, 1 - Math.abs(s - s0) / wide);
  const smooth = u * u * (3 - 2 * u);
  const v = s < s0 ? (s0 > 1e-6 ? s / s0 : 0) : len - s0 > 1e-6 ? (len - s) / (len - s0) : 0;
  return Math.min(smooth, v);
}

function strokeBand(g: CanvasRenderingContext2D, xs: ArrayLike<number>, ys: ArrayLike<number>, n: number) {
  const path = () => {
    g.beginPath();
    g.moveTo(xs[0], ys[0]);
    for (let i = 1; i < n; i++) g.lineTo(xs[i], ys[i]);
  };
  g.lineCap = 'round';
  g.lineJoin = 'round';
  path();
  g.strokeStyle = BAND_DARK;
  g.lineWidth = 0.17;
  g.stroke();
  g.strokeStyle = BAND_CORE;
  g.lineWidth = 0.1;
  g.stroke();
  g.strokeStyle = BAND_HI;
  g.lineWidth = 0.03;
  g.stroke();
}
function post(g: CanvasRenderingContext2D, x: number, y: number) {
  g.fillStyle = POST_DARK;
  g.beginPath();
  g.arc(x, y, 0.13, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = POST;
  g.beginPath();
  g.arc(x, y, 0.085, 0, Math.PI * 2);
  g.fill();
}

/* The map layer's part (objectArt.ts drawObjectsStatic): a one-sided band's frame and pocket, the end posts, and the band
   at rest unless a game draws it live (the editor's view). */
export function drawBandStatic(g: CanvasRenderingContext2D, r: RObj, live: boolean) {
  const gb = bandGeo(r);
  if (gb.pts.length < 2) return;
  if (gb.side) {
    const fr = bandFrame(gb);
    /* the pocket: a faint well behind the band */
    g.fillStyle = 'rgba(255,95,143,0.08)';
    g.beginPath();
    fr.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
    /* the frame: a dark bar round the back */
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = POST_DARK;
    g.lineWidth = 0.16;
    g.beginPath();
    fr.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    g.strokeStyle = 'rgba(201,210,227,0.55)';
    g.lineWidth = 0.05;
    g.stroke();
  }
  if (!live) {
    const d = dense(r);
    strokeBand(g, d.x, d.y, d.x.length);
  }
  post(g, gb.pts[0][0], gb.pts[0][1]);
  const e = gb.pts[gb.pts.length - 1];
  post(g, e[0], e[1]);
}
/* the editor's palette icon: a band pulled into a V by a ball */
export function drawBandIcon(g: CanvasRenderingContext2D, x: number, y: number) {
  strokeBand(g, [x - 0.45, x, x + 0.45], [y - 0.1, y + 0.18, y - 0.1], 3);
  post(g, x - 0.45, y - 0.1);
  post(g, x + 0.45, y - 0.1);
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.beginPath();
  g.arc(x, y - 0.06, 0.17, 0, Math.PI * 2);
  g.fill();
}

/* ---------- each frame ---------- */

export interface StretchFrame {
  m: ParsedMap;
  layered: boolean;
  /* the layer drawn */
  layer: number;
  balls: BallView[];
  cam: { x: number; y: number };
  /* effects on (twangs wobble, snaps fly) */
  fx: boolean;
  /* ms */
  now: number;
}
interface Touch extends BandTouch { b: BallView }
interface Twang { r: RObj; s: number; amp: number; ox: number; oy: number; t0: number }
interface Snap { qx: number; qy: number; bx: number; by: number; nx: number; ny: number; hold: boolean; t0: number }
const TWANG_HZ = 9, TWANG_TAU = 0.28, SNAP_MS = 260;
/* (clientPerfLive.ts REST_PICS) each band's picture at rest, and the box in tiles its line, outline and posts stay inside */
const bandPics = restStore();
const BAND_BOX: [number, number, number, number] = [0, 0, 0, 0];
function bandBox(d: Dense) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < d.x.length; i++) {
    x0 = Math.min(x0, d.x[i]);
    y0 = Math.min(y0, d.y[i]);
    x1 = Math.max(x1, d.x[i]);
    y1 = Math.max(y1, d.y[i]);
  }
  BAND_BOX[0] = x0 - 0.3;
  BAND_BOX[1] = y0 - 0.3;
  BAND_BOX[2] = x1 + 0.3;
  BAND_BOX[3] = y1 + 0.3;
  return BAND_BOX;
}
const NEAR: RObj[] = [];

export class StretchFx {
  /* this frame's balls in each band */
  private touch = new Map<RObj, Touch[]>();
  /* each ball's deepest stretch of each band it's in ("id:band"), and its speed then, for the twang when it leaves */
  private held = new Map<string, { r: RObj; p: number; s: number; ox: number; oy: number; x: number; y: number }>();
  private twangs: Twang[] = [];
  /* each ball's sticky wall as of the last frame */
  private stuck = new Map<number, { gap: number; nx: number; ny: number; qx: number; qy: number; hold: boolean; x: number; y: number; rad: number }>();
  private snaps: Snap[] = [];
  private zone = PHYS.stickyZone;

  clear() {
    this.touch.clear();
    this.held.clear();
    this.twangs = [];
    this.stuck.clear();
    this.snaps = [];
  }

  update(F: StretchFrame) {
    this.touch.clear();
    const ix = objIndexOf(F.m);
    const seen = new Set<string>();
    const near = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x - F.cam.x, y - F.cam.y) / 18);
    const t = F.now / 1000;
    const alive = (b: BallView) => isBigBall(b.id) || b.id === EGG_ID || !!(b.flags & BF_ALIVE);
    /* bands: who's in which, and who just left (a twang) */
    if (ix?.band.length) {
      for (const b of F.balls) {
        if (!alive(b) || b.cannon) continue;
        const fl = b.fl ?? 0, rad = viewRadius(b);
        for (const r of bandsNear(ix, b.x, b.y, fl, NEAR)) {
          const g = bandGeo(r);
          const tc = bandTouch(g, b.x, b.y, rad);
          if (!tc) continue;
          const key = `${b.id}:${r.i}`;
          seen.add(key);
          let list = this.touch.get(r);
          if (!list) this.touch.set(r, (list = []));
          list.push({ ...tc, b });
          const h = this.held.get(key);
          if (!h || tc.p >= h.p) this.held.set(key, { r, p: tc.p, s: tc.s, ox: tc.ox, oy: tc.oy, x: b.x, y: b.y });
        }
      }
      for (const [key, h] of this.held) {
        if (seen.has(key)) continue;
        this.held.delete(key);
        const g = bandGeo(h.r);
        const k = Math.min(1, h.p / g.depth);
        if (h.p < 0.03) continue;
        stretchSfx.twang(k, near(h.x, h.y));
        if (F.fx) this.twangs.push({ r: h.r, s: h.s, amp: Math.min(0.32, 0.12 + h.p * 0.35), ox: h.ox, oy: h.oy, t0: t });
      }
      this.twangs = this.twangs.filter((w) => t - w.t0 < TWANG_TAU * 4);
    } else if (this.held.size || this.twangs.length) {
      this.held.clear();
      this.twangs = [];
    }
    /* sticky walls (top-down maps only): who's being held, and who just snapped free */
    if (F.m.gravity > 0) {
      if (this.stuck.size) this.stuck.clear();
      return;
    }
    const now = new Set<number>();
    for (const b of F.balls) {
      if (isBigBall(b.id) || b.id === EGG_ID || !(b.flags & BF_ALIVE) || b.cannon) continue;
      const v = F.layered ? layerView(F.m, b.fl ?? 0) : F.m;
      const sx = stickyIndex(v);
      if (!sx) continue;
      const rad = viewRadius(b);
      const sn = stickyNear(sx, b.x, b.y, rad, this.zone);
      const was = this.stuck.get(b.id);
      if (sn) {
        now.add(b.id);
        this.stuck.set(b.id, { gap: sn.gap, nx: sn.nx, ny: sn.ny, qx: sn.qx, qy: sn.qy, hold: sn.hold, x: b.x, y: b.y, rad });
        continue;
      }
      /* out of the zone: if it was well into the stretch and is moving away, the strands snap */
      if (was && was.gap > this.zone * 0.4 && -(b.vx * was.nx + b.vy * was.ny) > 0.2) {
        stretchSfx.snap(Math.min(1, Math.hypot(b.vx, b.vy) / 6), near(b.x, b.y));
        if (F.fx) this.snaps.push({ qx: was.qx, qy: was.qy, bx: b.x - was.nx * rad, by: b.y - was.ny * rad, nx: was.nx, ny: was.ny, hold: was.hold, t0: F.now });
      }
    }
    for (const id of [...this.stuck.keys()]) if (!now.has(id)) this.stuck.delete(id);
    this.snaps = this.snaps.filter((s) => F.now - s.t0 < SNAP_MS);
  }

  /* Each band in view on the layer drawn, bent round the balls in it and wobbling from its twangs. */
  /* (pics: REST_PICS, a band no ball is in and no twang shakes drawn from its picture) */
  drawBands(g: CanvasRenderingContext2D, F: StretchFrame, inView: (x: number, y: number, pad?: number) => boolean, pics = false) {
    const ix = objIndexOf(F.m);
    if (!ix?.band.length) return;
    const t = F.now / 1000, S = pics ? tileScale(g) : 0;
    for (const r of ix.band) {
      if (r.l !== F.layer) continue;
      const gb = bandGeo(r);
      if (gb.pts.length < 2) continue;
      const d = dense(r);
      const mid = gb.pts[Math.floor(gb.pts.length / 2)];
      if (!inView(mid[0], mid[1], d.len / 2 + 2)) continue;
      const n = d.x.length;
      if (S > 0 && !this.touch.get(r)?.length && !(F.fx && this.shaking(r))) {
        const rp = restGet(g, bandPics, r, S, 0, 0, 0, 0);
        if (rp === 1) continue;
        if (rp === 2 && restBuild(g, bandPics, r, ...bandBox(d), (cg) => {
          strokeBand(cg, d.x, d.y, n);
          post(cg, gb.pts[0][0], gb.pts[0][1]);
          const e = gb.pts[gb.pts.length - 1];
          post(cg, e[0], e[1]);
        })) continue;
      }
      const xs = Float64Array.from(d.x), ys = Float64Array.from(d.y);
      const touches = this.touch.get(r) ?? [];
      for (const tc of touches) {
        /* pushed in: the band goes through the far side of the ball, easing back to its line either side */
        const wide = Math.max(1.1, tc.rad * 1.6 + tc.p * 2.2);
        for (let i = 0; i < n; i++) {
          const k = bump(d.s[i], tc.s, wide, d.len);
          if (k <= 0) continue;
          xs[i] -= tc.ox * tc.p * k;
          ys[i] -= tc.oy * tc.p * k;
        }
        /* and never through the ball: points inside it go to its surface */
        const R = tc.rad + 0.04;
        for (let i = 0; i < n; i++) {
          const dx = xs[i] - tc.b.x, dy = ys[i] - tc.b.y, dd = Math.hypot(dx, dy);
          if (dd < R && Math.abs(d.s[i] - tc.s) < wide) {
            /* (a point right under the center: straight through, out the band's side) */
            const ux = dd > 1e-4 ? dx / dd : -tc.ox, uy = dd > 1e-4 ? dy / dd : -tc.oy;
            xs[i] = tc.b.x + ux * R;
            ys[i] = tc.b.y + uy * R;
          }
        }
      }
      if (F.fx) for (const w of this.twangs) {
        if (w.r !== r) continue;
        const e = t - w.t0;
        /* it springs back past its line, then rings down */
        const a = -w.amp * Math.exp(-e / TWANG_TAU) * Math.sin(e * TWANG_HZ * Math.PI * 2);
        for (let i = 0; i < n; i++) {
          const k = bump(d.s[i], w.s, 2.6, d.len);
          if (k <= 0) continue;
          xs[i] += w.ox * a * k;
          ys[i] += w.oy * a * k;
        }
      }
      strokeBand(g, xs, ys, n);
      post(g, gb.pts[0][0], gb.pts[0][1]);
      const e = gb.pts[gb.pts.length - 1];
      post(g, e[0], e[1]);
    }
  }

  /* (REST_PICS) a twang still rings on the band */
  private shaking(r: RObj) {
    for (let i = 0; i < this.twangs.length; i++) if (this.twangs[i].r === r) return true;
    return false;
  }

  /* Strands between each held ball and its sticky wall (thinner as they stretch), and the snaps' recoiling ends. */
  drawStrands(g: CanvasRenderingContext2D, F: StretchFrame) {
    if (!this.stuck.size && !this.snaps.length) return;
    g.save();
    g.lineCap = 'round';
    for (const [id, s] of this.stuck) {
      const b = F.balls.find((q) => q.id === id);
      if (!b || (F.layered && (b.fl ?? 0) !== F.layer) || s.gap < 0.012) continue;
      const w = stickyHold(s.gap, this.zone);
      const tx = -s.ny, ty = s.nx;
      /* honey for &, paler for $: a light core on a dark edge, so they read on the wall's own color */
      const core = s.hold ? '255,214,110' : '255,236,180', edge = s.hold ? '110,62,0' : '120,90,30';
      const k = Math.min(1, s.gap / this.zone);
      const a = 0.45 + 0.5 * w;
      const strands: [number, number, number, number, number, number, number][] = [];
      for (let i = 0; i < 5; i++) {
        const f = (i - 2) / 2;
        /* from the wall, spread along it (wider as they stretch), to the ball's face nearest it */
        const spread = 0.2 + k * 0.16;
        const ax = s.qx + tx * f * spread, ay = s.qy + ty * f * spread;
        const th = f * 0.6;
        const c = Math.cos(th), sn = Math.sin(th);
        const fx = s.nx * c - s.ny * sn, fy = s.nx * sn + s.ny * c;
        const bx = b.x + fx * s.rad, by = b.y + fy * s.rad;
        /* pinched in the middle, as goo is when it's pulled */
        const mx = (ax + bx) / 2 - tx * f * 0.06 * k, my = (ay + by) / 2 - ty * f * 0.06 * k;
        const lw = Math.max(0.02, (0.085 - k * 0.055) * (i === 2 ? 1.35 : 1));
        strands.push([ax, ay, mx, my, bx, by, lw]);
      }
      for (const pass of [0, 1]) {
        g.strokeStyle = pass ? `rgba(${core},${a.toFixed(3)})` : `rgba(${edge},${(a * 0.8).toFixed(3)})`;
        for (const [ax, ay, mx, my, bx, by, lw] of strands) {
          g.lineWidth = pass ? lw : lw + 0.035;
          g.beginPath();
          g.moveTo(ax, ay);
          g.quadraticCurveTo(mx, my, bx, by);
          g.stroke();
        }
      }
      /* the blob where they leave the wall */
      g.fillStyle = `rgba(${core},${(0.5 + 0.4 * w).toFixed(3)})`;
      g.beginPath();
      g.ellipse(s.qx, s.qy, 0.24 + k * 0.1, 0.07, Math.atan2(ty, tx), 0, Math.PI * 2);
      g.fill();
    }
    for (const sp of this.snaps) {
      if (!F.fx) break;
      const e = (F.now - sp.t0) / SNAP_MS, left = 1 - e;
      const col = sp.hold ? '255,214,110' : '255,236,180';
      const tx = -sp.ny, ty = sp.nx;
      g.strokeStyle = `rgba(${col},${(0.8 * left).toFixed(3)})`;
      g.lineWidth = 0.035;
      g.beginPath();
      for (let i = 0; i < 4; i++) {
        const f = (i - 1.5) / 1.5;
        /* the wall's half of each strand curls back to it; the ball's half flies off with it */
        const L = 0.32 * left;
        const ax = sp.qx + tx * f * 0.2, ay = sp.qy + ty * f * 0.2;
        g.moveTo(ax, ay);
        g.lineTo(ax - sp.nx * L + tx * f * 0.1 * e, ay - sp.ny * L + ty * f * 0.1 * e);
        const bx = sp.bx + tx * f * 0.15, by = sp.by + ty * f * 0.15;
        g.moveTo(bx, by);
        g.lineTo(bx + sp.nx * L * 0.7, by + sp.ny * L * 0.7);
      }
      g.stroke();
      /* a few drops flung off */
      g.fillStyle = `rgba(${col},${(0.9 * left).toFixed(3)})`;
      for (let i = 0; i < 3; i++) {
        const f = (i - 1) * 0.6;
        const x = (sp.qx + sp.bx) / 2 + tx * f * 0.3 - sp.nx * e * 0.25, y = (sp.qy + sp.by) / 2 + ty * f * 0.3 - sp.ny * e * 0.25;
        g.beginPath();
        g.arc(x, y, 0.035 * left + 0.01, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore();
  }
}
