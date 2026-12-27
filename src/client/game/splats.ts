/* Splat designs: the mark a ball leaves on the floor when it pops (SPLATS in unlocks.ts, splat items in the store).
 Each mark is built once, when the ball pops, as a few Path2D shapes in tile units at the pop's spot; every frame
 just fills them at the mark's fading alpha, so a floor full of splats stays cheap. All in the team color. With fewer
 effects or low quality every design becomes one small soft blob. */

interface SplatOp {
  path: Path2D;
  color: string;
  /* stroke width in tiles; fills when absent */
  stroke?: number;
}
export interface SplatMark {
  ops: SplatOp[];
  /* (SPLAT_POOL) a pooled mark: its ops are round the origin, placed here, turned by rot */
  ox?: number;
  oy?: number;
  rot?: number;
}

import { BoxPath } from './floorDirty';

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

function rgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [200, 200, 200];
}
const rgba = (c: [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mixc = (c: [number, number, number], d: [number, number, number], k: number): [number, number, number] => [
  Math.round(c[0] + (d[0] - c[0]) * k), Math.round(c[1] + (d[1] - c[1]) * k), Math.round(c[2] + (d[2] - c[2]) * k),
];
const BLACK: [number, number, number] = [0, 0, 0];

/* A closed organic outline around (x, y): n radii with some jitter, stretched by `stretch` along `ang`, joined with
   smooth curves through the midpoints. `mirror` makes it symmetric across the travel line (an ink blot). */
function blob(p: Path2D, x: number, y: number, r: number, n: number, jag: number, ang = 0, stretch = 1, mirror = false) {
  const rs: number[] = [];
  for (let i = 0; i < n; i++) rs.push(r * (1 + rnd(-jag, jag)));
  if (mirror) for (let i = 1; i < n / 2; i++) rs[n - i] = rs[i];
  const pts = rs.map((ri, i) => {
    const t = (i / n) * TAU;
    const lx = Math.cos(t) * ri * stretch, ly = Math.sin(t) * ri;
    return [x + lx * Math.cos(ang) - ly * Math.sin(ang), y + lx * Math.sin(ang) + ly * Math.cos(ang)] as const;
  });
  const mid = (a: readonly [number, number], b: readonly [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
  const m0 = mid(pts[n - 1], pts[0]);
  p.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const m = mid(pts[i], pts[(i + 1) % n]);
    p.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
  }
  p.closePath();
}
const dot = (p: Path2D, x: number, y: number, r: number) => {
  p.moveTo(x + r, y);
  p.arc(x, y, r, 0, TAU);
};
/* a tapered streak from (x, y) along `ang`: wide at the start, a point at the end */
function streak(p: Path2D, x: number, y: number, ang: number, len: number, w: number) {
  const nx = -Math.sin(ang), ny = Math.cos(ang);
  const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
  p.moveTo(x + nx * w, y + ny * w);
  p.quadraticCurveTo(x + Math.cos(ang) * len * 0.6 + nx * w * 0.5, y + Math.sin(ang) * len * 0.6 + ny * w * 0.5, ex, ey);
  p.quadraticCurveTo(x + Math.cos(ang) * len * 0.6 - nx * w * 0.5, y + Math.sin(ang) * len * 0.6 - ny * w * 0.5, x - nx * w, y - ny * w);
  p.closePath();
}

/* The mark for one pop. vx, vy: the ball's velocity when it popped (0 when unknown); spatter flies that way. */
export function makeSplat(x: number, y: number, color: string, style = 'classic', simple = false, vx = 0, vy = 0, extra = false): SplatMark {
  const c = rgb(color);
  const sp = Math.hypot(vx, vy);
  const moving = sp > 0.6;
  const ang = moving ? Math.atan2(vy, vx) : Math.random() * TAU;
  /* how hard the paint was thrown: more stretch and longer streaks at speed */
  const k = Math.min(1, sp / 7);
  const ops: SplatOp[] = [];
  const fill = (color: string) => {
    const path = new BoxPath();
    ops.push({ path, color });
    return path;
  };
  const line = (color: string, w: number) => {
    const path = new BoxPath();
    ops.push({ path, color, stroke: w });
    return path;
  };
  /* droplets thrown ahead (or all around when the ball wasn't moving) */
  const drops = (p: Path2D, n: number, r0: number, r1: number, s0: number, s1: number) => {
    for (let i = 0; i < n; i++) {
      const a = moving ? ang + rnd(-0.8, 0.8) : Math.random() * TAU;
      const d = rnd(r0, r1) * (moving ? 1 + k * 0.5 : 1);
      dot(p, x + Math.cos(a) * d, y + Math.sin(a) * d, rnd(s0, s1));
    }
  };

  if (simple) {
    const r = style === 'neon' || style === 'starburst' ? 0.26 : 0.3;
    blob(fill(rgba(style === 'scorch' ? mixc(c, BLACK, 0.75) : c, 0.9)), x, y, r, 10, 0.12, ang, 1 + k * 0.2);
    return { ops };
  }

  switch (style) {

  }

  /* classic: real paint. A soft halo, the organic blob stretched the way the ball was rolling, a few droplets and
     streaks thrown ahead of it. */
  const stretch = 1 + k * 0.45;
  blob(fill(rgba(c, 0.35)), x, y, 0.45, 18, 0.2, ang, stretch);
  const p = fill(rgba(c, 0.95));
  blob(p, x, y, 0.37, 18, 0.24, ang, stretch);
  drops(p, extra ? 14 : 7, 0.52, 0.95, 0.025, 0.07);
  for (let i = 0; i < (moving ? 3 : 2); i++) {
    const a = moving ? ang + rnd(-0.45, 0.45) : Math.random() * TAU;
    streak(p, x + Math.cos(a) * 0.3, y + Math.sin(a) * 0.3, a, rnd(0.3, 0.55) * (1 + k * 0.6), rnd(0.04, 0.06));
  }
  return { ops };
}

/* Draws a mark in tile units (the caller's transform), at `alpha` (it fades out over its life). */
export function drawSplatMark(ctx: CanvasRenderingContext2D, m: SplatMark, alpha: number) {
  if (alpha <= 0) return;
  const was = ctx.globalAlpha;
  ctx.globalAlpha = was * alpha;
  const placed = m.ox !== undefined;
  if (placed) {
    ctx.save();
    ctx.translate(m.ox!, m.oy!);
    if (m.rot) ctx.rotate(m.rot);
  }
  for (const op of m.ops) {
    if (op.stroke) {
      ctx.strokeStyle = op.color;
      ctx.lineWidth = op.stroke;
      ctx.stroke(op.path);
    } else {
      ctx.fillStyle = op.color;
      ctx.fill(op.path);
    }
  }
  if (placed) ctx.restore();
  ctx.globalAlpha = was;
}

/* ---------- the pool (shared/clientPerfLive.ts SPLAT_POOL) ----------
   Marks made ahead, round the origin, by color, design, simple or not, paint spatter or not, and the throw's speed band
   (still, or four bands up to top speed: the stretch and the drops' reach follow the speed); a moving pop turns its
   mark to the throw's direction when drawn. Each key keeps up to POOL_N; the pool refills in idle time after a take. */
const POOL_N = 6;
const pool = new Map<string, SplatMark[]>();
const poolKeys = new Set<string>();
let refillQueued = false;
const bandOf = (sp: number) => (sp <= 0.6 ? 0 : 1 + Math.min(3, Math.floor(Math.min(1, sp / 7) * 4)));
const speedOfBand = (b: number) => (b === 0 ? 0 : ((b - 0.5) / 4) * 7);
function refill() {
  refillQueued = false;
  let made = 0;
  for (const key of poolKeys) {
    let list = pool.get(key);
    if (!list) pool.set(key, (list = []));
    while (list.length < POOL_N && made < 3) {
      const [color, style, simple, extra, b] = key.split('|');
      list.push(makeSplat(0, 0, color, style, simple === '1', speedOfBand(Number(b)), 0, extra === '1'));
      made++;
    }
    if (made >= 3) break;
  }
  if (made >= 3) queueRefill();
}
function queueRefill() {
  if (refillQueued) return;
  refillQueued = true;
  if (typeof requestIdleCallback === 'function') requestIdleCallback(refill, { timeout: 1000 });
  else setTimeout(refill, 50);
}
/* a mark for a pop at (x, y): from the pool when it has one of the kind, else made now as makeSplat does */
export function pooledSplat(x: number, y: number, color: string, style = 'classic', simple = false, vx = 0, vy = 0, extra = false): SplatMark {
  const sp = Math.hypot(vx, vy), b = bandOf(sp);
  const key = `${color}|${style}|${simple ? 1 : 0}|${extra ? 1 : 0}|${b}`;
  poolKeys.add(key);
  const list = pool.get(key);
  queueRefill();
  if (!list || !list.length) return makeSplat(x, y, color, style, simple, vx, vy, extra);
  const base = list.pop()!;
  return { ops: base.ops, ox: x, oy: y, rot: b ? Math.atan2(vy, vx) : 0 };
}

  