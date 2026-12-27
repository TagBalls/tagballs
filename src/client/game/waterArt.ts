import { PHYS } from '../../shared/constants';
import type { ParsedMap } from '../../shared/map';
import { SplashWatch, WATER_TILE, hasWater, waterDepthAt, type Splash, type Wet } from '../../shared/water';
import { waterSfx } from './sound';

const isW = (m: ParsedMap, x: number, y: number) => m.grid[y]?.[x] === WATER_TILE;
/* how strong a tile's colour is, by its depth (0.6 Shallow, 1 Normal, 1.5 Deep) */
const depthA = (k: number) => (k < 0.8 ? 0.72 : k > 1.2 ? 1.25 : 1);

/* the palette: a light pack's water is a brighter, softer blue */
function cols(light: boolean) {
  return light
    ? { body: [58, 150, 225], deep: [28, 104, 190], rim: 'rgba(255,255,255,0.75)', glint: 'rgba(255,255,255,0.8)', line: 'rgba(255,255,255,0.95)', drop: '#e6f5ff', drop2: '#7cc4f2', tint: 'rgba(40,140,230,', foam: 'rgba(255,255,255,' }
    : { body: [36, 120, 210], deep: [18, 70, 160], rim: 'rgba(170,220,255,0.55)', glint: 'rgba(200,235,255,0.55)', line: 'rgba(205,238,255,0.9)', drop: '#d4eeff', drop2: '#5aaef0', tint: 'rgba(40,130,230,', foam: 'rgba(215,240,255,' };
}
const rgba = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

/* ---------- the static tile ---------- */

export function drawWaterTile(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, fine: boolean, tp: boolean, light: boolean, side: boolean) {
  const C = cols(light);
  if (tp) {
    g.fillStyle = light ? 'rgba(60,140,215,0.6)' : 'rgba(40,110,200,0.6)';
    g.fillRect(x, y, 1, 1);
    return;
  }
  const a = depthA(waterDepthAt(m, x, y));
  if (side) {
    /* side view: deeper water is darker; the top tile of a column has the surface */
    let under = 0;
    while (under < 6 && isW(m, x, y - under - 1)) under++;
    const sh = Math.min(1, under / 5);
    g.fillStyle = rgba([C.body[0] - (C.body[0] - C.deep[0]) * sh, C.body[1] - (C.body[1] - C.deep[1]) * sh, C.body[2] - (C.body[2] - C.deep[2]) * sh], Math.min(0.95, 0.78 * a));
    g.fillRect(x, y, 1, 1);
    if (!isW(m, x, y - 1)) {
      g.fillStyle = C.rim;
      g.fillRect(x, y, 1, 0.07);
    }
    return;
  }
  g.fillStyle = rgba(C.body, Math.min(0.95, 0.8 * a));
  g.fillRect(x, y, 1, 1);
  /* deeper in the middle of a pool: a darker core where every side is water */
  if (isW(m, x - 1, y) && isW(m, x + 1, y) && isW(m, x, y - 1) && isW(m, x, y + 1)) {
    g.fillStyle = rgba(C.deep, 0.12 * a);
    g.fillRect(x, y, 1, 1);
  }
  /* a pale rim where the water meets dry ground */
  g.fillStyle = C.rim;
  const e = 0.05;
  if (!isW(m, x, y - 1)) g.fillRect(x, y, 1, e);
  if (!isW(m, x, y + 1)) g.fillRect(x, y + 1 - e, 1, e);
  if (!isW(m, x - 1, y)) g.fillRect(x, y, e, 1);
  if (!isW(m, x + 1, y)) g.fillRect(x + 1 - e, y, e, 1);
  if (!fine) return;
  /* still ripple marks: a soft arc on about every third tile, placed by the tile, so a pool doesn't read as a grid */
  let h = (x * 73856093) ^ (y * 19349663);
  h = (h * 1103515245 + 12345) & 0x7fffffff;
  if (h % 3) return;
  h = (h * 1103515245 + 12345) & 0x7fffffff;
  g.strokeStyle = light ? 'rgba(255,255,255,0.3)' : 'rgba(190,225,255,0.18)';
  g.lineWidth = 0.035;
  g.lineCap = 'round';
  const px = 0.25 + ((h % 100) / 100) * 0.5, py = 0.3 + (((h >> 8) % 100) / 100) * 0.4;
  g.beginPath();
  g.arc(x + px, y + py, 0.18, Math.PI * 1.2, Math.PI * 1.8);
  g.stroke();
}

/* ---------- the moving surface ---------- */

/* each map's water cells, and which are a surface (side view: nothing above) */
const cellsOf = new WeakMap<ParsedMap, { x: number; y: number; top: boolean }[]>();
function waterCells(m: ParsedMap) {
  let c = cellsOf.get(m);
  if (!c) {
    c = [];
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (isW(m, x, y)) c.push({ x, y, top: !isW(m, x, y - 1) });
    cellsOf.set(m, c);
  }
  return c;
}

/* Light glints drifting across the water and, in side view, a rolling surface line. Slow and soft enough to read as
   water at game speed without pulling the eye. */
export function drawWaterMotion(g: CanvasRenderingContext2D, m: ParsedMap, t: number, light: boolean, side: boolean, inView: (x: number, y: number) => boolean) {
  if (!hasWater(m)) return;
  const C = cols(light);
  g.save();
  g.lineCap = 'round';
  if (side) {
    /* the surface: one wavy line along each run of surface tiles */
    g.strokeStyle = C.line;
    g.lineWidth = 0.05;
    g.beginPath();
    for (const c of waterCells(m)) {
      if (!c.top || !inView(c.x + 0.5, c.y + 0.5)) continue;
      for (let i = 0; i <= 4; i++) {
        const px = c.x + i / 4;
        const py = c.y + 0.035 + 0.03 * Math.sin(px * 5.2 + t * 2.4) + 0.015 * Math.sin(px * 11 - t * 3.7);
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
    }
    g.stroke();
  }
  /* glints: a short bright dash per tile that slides back and forth and pulses */
  g.strokeStyle = C.glint;
  g.lineWidth = 0.03;
  for (const c of waterCells(m)) {
    if (!inView(c.x + 0.5, c.y + 0.5)) continue;
    const ph = (c.x * 1.7 + c.y * 2.3) % (Math.PI * 2);
    const a = 0.5 + 0.5 * Math.sin(t * 1.3 + ph);
    if (a < 0.25) continue;
    g.globalAlpha = (a - 0.25) / 0.75;
    const ox = 0.3 + 0.22 * Math.sin(t * 0.7 + ph * 1.3), oy = side ? 0.35 + 0.3 * ((ph / 6.28) % 1) : 0.25 + 0.5 * ((ph / 6.28) % 1);
    g.beginPath();
    g.moveTo(c.x + ox, c.y + oy);
    g.lineTo(c.x + ox + 0.22, c.y + oy);
    g.stroke();
  }
  g.restore();
}

/* ---------- splashes, ripples and wakes ---------- */

interface Drop { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; c: number }
interface Ripple { x: number; y: number; r0: number; grow: number; life: number; max: number; a: number; flat: boolean }
interface Puff { x: number; y: number; life: number; max: number }

export interface WaterFrame {
  /* the map being drawn (its layer's view for a ball on another layer) */
  m: ParsedMap;
  view: (fl: number) => ParsedMap;
  side: boolean;
  balls: readonly { id: number; x: number; y: number; vx: number; vy: number; z: number; fl?: number; flags: number }[];
  alive: (b: { flags: number }) => boolean;
  /* the camera (for how loud a splash is) */
  cam: { x: number; y: number };
  /* moving art allowed (effects on, not Low quality); low: fewer drops */
  fx: boolean;
  low: boolean;
  light: boolean;
  /* whether a ball has a cosmetic trail (it hisses out in a puff of steam) */
  trail: (id: number) => boolean;
}

export class WaterFx {
  private watch = new SplashWatch();
  private drops: Drop[] = [];
  private ripples: Ripple[] = [];
  private puffs: Puff[] = [];
  private wakeAt = new Map<number, number>();
  /* the splashes of the last frame (tests read them) */
  last: Splash[] = [];

  /* a ball's wetness (0 to 1) as of the last frame, and its water's depth */
  wetOf(id: number): Wet | undefined {
    return this.watch.wet.get(id);
  }

  update(F: WaterFrame, dt: number) {
    this.last = [];
    if (!hasWater(F.m)) {
      if (this.drops.length || this.ripples.length) this.clear();
      return;
    }
    const balls = F.balls.map((b) => ({ id: b.id, x: b.x, y: b.y, vx: b.vx, vy: b.vy, z: b.z, fl: b.fl, alive: F.alive(b) }));
    const splashes = this.watch.update(F.m, F.side, balls, F.view);
    this.last = splashes;
    for (const s of splashes) {
      const d = Math.hypot(s.x - F.cam.x, s.y - F.cam.y);
      waterSfx.splash(s.strength, Math.max(0, 1 - d / 18));
      if (F.fx) this.burst(s, F);
    }
    if (F.fx) {
      /* moving through water: rings spread from you, closer together the faster you go (a wake) */
      const now = performance.now();
      for (const b of F.balls) {
        const w = this.watch.wet.get(b.id);
        if (!w || !F.alive(b)) continue;
        const sp = Math.hypot(b.vx, b.vy);
        if (sp < 1.2) continue;
        /* side view: only at the surface, where there's a surface to ripple */
        if (F.side && (w.wet > 0.98 || !w.top)) continue;
        const gap = 260 - Math.min(170, sp * 22);
        if (now - (this.wakeAt.get(b.id) ?? 0) < gap) continue;
        this.wakeAt.set(b.id, now);
        const R = PHYS.ballRadius;
        if (F.side) {
          const sy = b.y + R - w.wet * 2 * R;
          this.ripples.push({ x: b.x - Math.sign(b.vx) * R * 0.6, y: sy, r0: R * 0.5, grow: 1.6, life: 0, max: 0.6, a: 0.7, flat: true });
        } else {
          this.ripples.push({ x: b.x - (b.vx / sp) * R * 0.7, y: b.y - (b.vy / sp) * R * 0.7, r0: R * 0.85, grow: 1.1 + sp * 0.06, life: 0, max: F.low ? 0.5 : 0.8, a: Math.min(0.75, 0.3 + sp * 0.06), flat: false });
          /* and a little white foam peeling off each side, fast */
          if (sp > 4 && !F.low) for (const side of [-1, 1]) {
            const nx = -b.vy / sp, ny = b.vx / sp;
            this.drops.push({ x: b.x + nx * side * R * 0.9, y: b.y + ny * side * R * 0.9, vx: nx * side * 1.2 - b.vx * 0.15, vy: ny * side * 1.2 - b.vy * 0.15, life: 0, max: 0.3, size: 0.035, c: 1 });
          }
        }
      }
      if (this.ripples.length > 240) this.ripples.splice(0, this.ripples.length - 240);
      if (this.drops.length > 500) this.drops.splice(0, this.drops.length - 500);
    }
    /* move what's in flight */
    for (const p of this.drops) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (F.side) p.vy += 16 * dt;
      else {
        p.vx *= 1 - 3 * dt;
        p.vy *= 1 - 3 * dt;
      }
    }
    this.drops = this.drops.filter((p) => p.life < p.max);
    for (const r of this.ripples) r.life += dt;
    this.ripples = this.ripples.filter((r) => r.life < r.max);
    for (const p of this.puffs) {
      p.life += dt;
      p.y -= dt * 0.8;
    }
    this.puffs = this.puffs.filter((p) => p.life < p.max);
  }

  /* going in: a ring of drops thrown up and out, a crown of rings, bigger for a harder hit */
  private burst(s: Splash, F: WaterFrame) {
    const k = s.strength, R = PHYS.ballRadius;
    const n = Math.round((F.low ? 5 : 10) + (F.low ? 8 : 22) * k);
    const sp0 = 1.5 + 6 * k;
    if (F.side) {
      /* side view: drops leap up out of the surface and fall back, thrown the way you were going */
      const w = this.watch.wet.get(s.id);
      const sy = s.y + R - (w?.wet ?? 0.3) * 2 * R;
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
        const v = sp0 * (0.5 + Math.random() * 0.8) + 2;
        this.drops.push({ x: s.x + (Math.random() - 0.5) * R * 1.6, y: sy, vx: Math.cos(a) * v * 0.7 + s.vx * 0.15, vy: Math.sin(a) * v * (0.8 + k * 0.6), life: 0, max: 0.45 + Math.random() * 0.4 + k * 0.3, size: 0.04 + Math.random() * 0.05 + k * 0.03, c: i % 3 ? 0 : 1 });
      }
      this.ripples.push({ x: s.x, y: sy, r0: R, grow: 2 + k * 3, life: 0, max: 0.7, a: 0.85, flat: true });
      this.ripples.push({ x: s.x, y: sy, r0: R * 0.6, grow: 1.2 + k * 2, life: 0, max: 0.9, a: 0.6, flat: true });
    } else {
      /* top-down: drops thrown out all round, a few more ahead of you, and rings spreading on the water */
      const ux = s.speed > 0 ? s.vx / s.speed : 0, uy = s.speed > 0 ? s.vy / s.speed : 0;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const ahead = Math.max(0, Math.cos(a) * ux + Math.sin(a) * uy);
        const v = (sp0 + 2) * (0.5 + Math.random() * 0.7) * (1 + ahead * 0.6);
        this.drops.push({ x: s.x + Math.cos(a) * R * 0.9, y: s.y + Math.sin(a) * R * 0.9, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.35 + Math.random() * 0.3 + k * 0.3, size: 0.045 + Math.random() * 0.06 + k * 0.04, c: i % 3 ? 0 : 1 });
      }
      this.ripples.push({ x: s.x, y: s.y, r0: R, grow: 1.5 + k * 2.5, life: 0, max: 0.6 + k * 0.3, a: 0.9, flat: false });
      if (k > 0.25) this.ripples.push({ x: s.x, y: s.y, r0: R * 0.7, grow: 1 + k * 1.8, life: 0, max: 0.85 + k * 0.3, a: 0.6, flat: false });
    }
    /* a cosmetic trail hisses out: a little steam */
    if (F.trail(s.id)) for (let i = 0; i < 3; i++) this.puffs.push({ x: s.x + (i - 1) * 0.25, y: s.y - 0.1 - i * 0.05, life: 0, max: 0.55 + i * 0.1 });
  }

  /* on the water, under the balls: ripples */
  drawUnder(g: CanvasRenderingContext2D, light: boolean) {
    if (!this.ripples.length) return;
    const C = cols(light);
    g.save();
    for (const r of this.ripples) {
      const k = r.life / r.max, e = 1 - (1 - k) * (1 - k);
      const rad = r.r0 + r.grow * e;
      g.globalAlpha = r.a * (1 - k);
      g.strokeStyle = C.foam + '0.9)';
      g.lineWidth = 0.05 * (1 - k * 0.6);
      g.beginPath();
      if (r.flat) g.ellipse(r.x, r.y, rad, rad * 0.14, 0, 0, Math.PI * 2);
      else g.arc(r.x, r.y, rad, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }

  /* over the balls: drops and steam */
  drawOver(g: CanvasRenderingContext2D, light: boolean) {
    if (!this.drops.length && !this.puffs.length) return;
    const C = cols(light);
    g.save();
    for (const p of this.drops) {
      const k = p.life / p.max;
      g.globalAlpha = Math.min(1, 1.6 * (1 - k));
      g.fillStyle = p.c ? C.drop : C.drop2;
      g.beginPath();
      g.arc(p.x, p.y, p.size * (1 - k * 0.4), 0, Math.PI * 2);
      g.fill();
    }
    for (const p of this.puffs) {
      const k = p.life / p.max;
      g.globalAlpha = 0.35 * (1 - k);
      g.fillStyle = '#e8eef2';
      g.beginPath();
      g.arc(p.x, p.y, 0.12 + k * 0.25, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  clear() {
    this.drops = [];
    this.ripples = [];
    this.puffs = [];
    this.wakeAt.clear();
    this.watch.reset();
  }
}

/* ---------- a wet ball ---------- */

/* A ball in water: a light blue tint and its waterline. Top-down the water stands round it in a bright ring that
   wobbles; in side view the part under the surface is tinted, with the surface line across it. r: its drawn radius. */
export function drawBallWet(g: CanvasRenderingContext2D, x: number, y: number, r: number, w: Wet, t: number, light: boolean, side: boolean, id: number) {
  const C = cols(light);
  g.save();
  if (side) {
    const sy = w.wet >= 0.999 ? y - r : y + r - w.wet * 2 * r;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = C.tint + (0.22 + 0.12 * Math.min(1, w.k)) + ')';
    g.fillRect(x - r, sy, r * 2, y + r - sy);
    g.restore();
    if (w.wet < 0.999) {
      /* the line, a little wider than the ball, rocking gently */
      g.save();
      g.strokeStyle = C.line;
      g.lineWidth = 0.045;
      g.lineCap = 'round';
      const wob = 0.025 * Math.sin(t * 3 + id);
      const half = Math.sqrt(Math.max(0, r * r - (sy - y) ** 2)) + 0.1;
      g.beginPath();
      g.moveTo(x - half, sy - wob);
      g.quadraticCurveTo(x, sy + wob * 2, x + half, sy + wob);
      g.stroke();
      g.restore();
    }
    return;
  }
  /* top-down */
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = C.tint + (0.16 + 0.08 * Math.min(1.5, w.k)) + ')';
  g.fill();
  /* the waterline: a bright ring hugging the ball, with a slow wobble */
  g.strokeStyle = C.foam + '0.75)';
  g.lineWidth = 0.05;
  g.beginPath();
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const rr = r + 0.03 + 0.022 * Math.sin(a * 5 + t * 4 + id);
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.stroke();
  /* and the water it pushes aside, a soft darker band just outside */
  g.strokeStyle = rgba(C.deep, 0.3);
  g.lineWidth = 0.06;
  g.beginPath();
  g.arc(x, y, r + 0.1, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}
