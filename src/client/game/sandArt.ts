/* Sand's art (shared/sand.ts): the tile, and the grains. render.ts calls in. Everything here is cosmetic and the
 client's own: grains never touch the game, so nothing about them is synced.

 Top-down a ball ploughing through sand throws a spray of grains out behind it, leaves a track (a dented furrow with a
 little pile of sand along each edge) that fades over a few seconds, and a bomb blasts a crater with a ring of sand
 round it. In side view (gravity maps) the grains are kicked up and fall back, and a ball sits a little sunk in, sand
 over its lower part. Cheap: the grains and marks are fixed-size pools of flat arrays (fewer on Low quality), only balls
 on screen make any, and with Reduce effects (or Low) there are no grains or marks at all; the tile stays. */
import { PHYS } from '../../shared/constants';
import type { ParsedMap } from '../../shared/map';
import { SAND_PAL, SAND_TILE, hasSand, sandColorAt, sandDepthAt, sandSide, sandTop } from '../../shared/sand';

const isS = (m: ParsedMap, x: number, y: number) => m.grid[y]?.[x] === SAND_TILE;
const rgb = (c: number[], k = 1) => `rgb(${Math.round(c[0] * k)},${Math.round(c[1] * k)},${Math.round(c[2] * k)})`;
const mix = (a: number[], b: number[], k: number) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const hash = (x: number, y: number, i: number) => {
  let h = (x * 73856093) ^ (y * 19349663) ^ (i * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/* ---------- the static tile ---------- */

export function drawSandTile(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number, fine: boolean, tp: boolean, side: boolean) {
  const P = SAND_PAL[sandColorAt(m.def, x, y)];
  const k = sandDepthAt(m.def, x, y);
  /* deeper sand is a shade darker */
  const base = mix(P.base, P.dark, Math.max(0, Math.min(1, (k - 0.6) / 0.9)) * 0.45);
  g.fillStyle = rgb(base);
  g.fillRect(x, y, 1, 1);
  if (tp) return;
  const e = 0.06;
  if (side) {
    /* side view: faint layers, and the crest where the bank meets the air */
    if (fine) {
      g.fillStyle = rgb(P.dark);
      g.globalAlpha = 0.25;
      g.fillRect(x, y + 0.3 + hash(x, y, 9) * 0.1, 1, 0.025);
      g.fillRect(x, y + 0.72 + hash(x, y, 10) * 0.1, 1, 0.025);
      g.globalAlpha = 1;
    }
    if (!isS(m, x, y - 1)) {
      g.fillStyle = rgb(P.light);
      g.fillRect(x, y, 1, e);
    }
  } else {
    /* top-down: a darker soft edge where the sand meets other floor */
    g.fillStyle = rgb(P.dark);
    g.globalAlpha = 0.5;
    if (!isS(m, x, y - 1)) g.fillRect(x, y, 1, e);
    if (!isS(m, x, y + 1)) g.fillRect(x, y + 1 - e, 1, e);
    if (!isS(m, x - 1, y)) g.fillRect(x, y, e, 1);
    if (!isS(m, x + 1, y)) g.fillRect(x + 1 - e, y, e, 1);
    g.globalAlpha = 1;
  }
  if (!fine) return;
  /* grains: a speckle of lighter and darker specks, placed by the tile, so a patch doesn't read as a grid */
  for (let i = 0; i < 14; i++) {
    const gx = hash(x, y, i), gy = hash(y, x, i + 50), s = 0.025 + hash(x, i, y) * 0.03;
    g.fillStyle = rgb(P.grain[i % P.grain.length]);
    g.fillRect(x + gx * (1 - s), y + gy * (1 - s), s, s);
  }
  /* and a soft wind ripple on about every other tile (top-down) */
  if (!side && hash(x, y, 77) < 0.5) {
    g.strokeStyle = rgb(P.light);
    g.globalAlpha = 0.45;
    g.lineWidth = 0.03;
    g.beginPath();
    const py = y + 0.3 + hash(x, y, 78) * 0.4;
    g.moveTo(x + 0.15, py);
    g.quadraticCurveTo(x + 0.5, py - 0.08, x + 0.85, py);
    g.stroke();
    g.globalAlpha = 1;
  }
}

/* ---------- grains, tracks and craters ---------- */

export interface SandFrame {
  m: ParsedMap;
  view: (fl: number) => ParsedMap;
  side: boolean;
  balls: readonly { id: number; x: number; y: number; vx: number; vy: number; z: number; fl?: number; flags: number }[];
  alive: (b: { flags: number }) => boolean;
  inView: (x: number, y: number, pad?: number) => boolean;
  /* grains and marks allowed (effects on, not Low quality) */
  fx: boolean;
  /* performance.now() */
  now: number;
}

/* pools: a grain is x, y, vx, vy, age, life, size, color (an index into COLS); a mark x, y, angle, born (ms), life
   (ms), kind (0 dent, 1 pile, 2 crater, 3 crater rim), size, color */
const G = 8, M = 8;
const GRAINS = 700, MARKS = 900;
/* every palette's grain colors, flat: color c of palette p is COLS[p * 6 + c] (0-3 its grains, 4 dark, 5 light) */
const COLS = SAND_PAL.flatMap((p) => [...p.grain.map((c) => rgb(c)), rgb(p.dark), rgb(p.light)]);
const R = PHYS.ballRadius;

export class SandFx {
  private g = new Float32Array(GRAINS * G);
  private gn = 0;
  private mk = new Float32Array(MARKS * M);
  /* the next mark slot (a ring: the oldest goes first) */
  private mi = 0;
  private marks = 0;
  /* per ball: grains owed (fractions carry over), and where its last track mark was */
  private owe = new Map<number, number>();
  private lastAt = new Map<number, { x: number; y: number }>();
  /* per ball: how sunk in sand it is this frame (for its look), and the sand's color */
  private sunk = new Map<number, { s: number; col: number }>();
  private t = 0;

  /* how sunk in sand a ball is as of the last frame (0 when it isn't), and the color */
  sunkOf(id: number) {
    return this.sunk.get(id);
  }
  get grains() {
    return this.gn;
  }

  update(F: SandFrame, dt: number) {
    this.t = F.now;
    if (!hasSand(F.m)) {
      if (this.gn || this.marks || this.sunk.size) this.clear();
      return;
    }
    this.sunk.clear();
    for (const b of F.balls) {
      if (!F.alive(b) || b.z > 0) continue;
      const v = F.view(b.fl ?? 0);
      const s = F.side ? sandSide(v, b.x, b.y, R) : sandTop(v, b.x, b.y);
      if (s.sunk <= 0) {
        this.lastAt.delete(b.id);
        continue;
      }
      const col = sandColorAt(v.def, b.x, F.side ? b.y + R * 0.5 : b.y);
      this.sunk.set(b.id, { s: s.sunk, col });
      if (!F.fx || !F.inView(b.x, b.y, 2)) continue;
      const sp = Math.hypot(b.vx, b.vy);
      if (sp < 0.8) continue;
      const ux = b.vx / sp, uy = b.vy / sp;
      /* the spray: grains a second in proportion to speed, more in deep sand */
      const owe = (this.owe.get(b.id) ?? 0) + dt * sp * (F.side ? 7 : 9) * (0.6 + 0.4 * s.k);
      let n = Math.floor(owe);
      this.owe.set(b.id, owe - n);
      n = Math.min(n, 12);
      for (let i = 0; i < n; i++) {
        const j = Math.random() - 0.5;
        if (F.side) {
          /* kicked up out of the surface behind the ball, and falling back */
          const sy = b.y + R - Math.min(1, s.sunk) * 2 * R;
          this.grain(b.x - ux * R * 0.6 + j * R, sy, -b.vx * (0.25 + Math.random() * 0.3) + j * 1.5, -(1.5 + Math.random() * 3) - sp * 0.15, 0.35 + Math.random() * 0.4, 0.03 + Math.random() * 0.035, col * 6 + ((Math.random() * 4) | 0));
        } else {
          /* thrown out behind and to the sides */
          const nx = -uy, ny = ux, side = Math.random() < 0.5 ? -1 : 1;
          const out = 0.6 + Math.random() * 1.6;
          this.grain(b.x - ux * R * 0.8 + nx * j * R, b.y - uy * R * 0.8 + ny * j * R, -ux * sp * (0.15 + Math.random() * 0.3) + nx * side * out, -uy * sp * (0.15 + Math.random() * 0.3) + ny * side * out, 0.25 + Math.random() * 0.35, 0.025 + Math.random() * 0.035, col * 6 + ((Math.random() * 4) | 0));
        }
      }
      /* the track: a dent every so often, with a little pile either side (side view: along the surface) */
      const last = this.lastAt.get(b.id);
      const gap = 0.16;
      if (!last) this.lastAt.set(b.id, { x: b.x, y: b.y });
      else if (Math.hypot(b.x - last.x, b.y - last.y) >= gap) {
        this.lastAt.set(b.id, { x: b.x, y: b.y });
        const a = Math.atan2(uy, ux);
        const life = 5000 + 1500 * s.k;
        if (F.side) {
          const sy = b.y + R - Math.min(1, s.sunk) * 2 * R;
          this.mark(b.x, sy, 0, life * 0.6, 0, 0.32, col);
        } else {
          this.mark(b.x, b.y, a, life, 0, R * 0.95, col);
          if (Math.random() < 0.6) {
            const nx = -uy, ny = ux, d = R * 1.05;
            this.mark(b.x + nx * d, b.y + ny * d, a, life, 1, 0.09 + Math.random() * 0.05, col);
            this.mark(b.x - nx * d, b.y - ny * d, a, life, 1, 0.09 + Math.random() * 0.05, col);
          }
        }
      }
    }
    /* grains fly and land */
    const g = this.g;
    let w = 0;
    for (let i = 0; i < this.gn; i++) {
      const o = i * G;
      g[o + 4] += dt;
      if (g[o + 4] >= g[o + 5]) continue;
      g[o] += g[o + 2] * dt;
      g[o + 1] += g[o + 3] * dt;
      if (F.side) g[o + 3] += 16 * dt;
      else {
        const k = Math.max(0, 1 - 5 * dt);
        g[o + 2] *= k;
        g[o + 3] *= k;
      }
      if (w !== i) g.copyWithin(w * G, o, o + G);
      w++;
    }
    this.gn = w;
  }

  private grain(x: number, y: number, vx: number, vy: number, life: number, size: number, col: number) {
    if (this.gn >= GRAINS) return;
    const o = this.gn++ * G, g = this.g;
    g[o] = x; g[o + 1] = y; g[o + 2] = vx; g[o + 3] = vy; g[o + 4] = 0; g[o + 5] = life; g[o + 6] = size; g[o + 7] = col;
  }
  private mark(x: number, y: number, a: number, life: number, kind: number, size: number, col: number) {
    const o = this.mi * M, k = this.mk;
    k[o] = x; k[o + 1] = y; k[o + 2] = a; k[o + 3] = this.t; k[o + 4] = life; k[o + 5] = kind; k[o + 6] = size; k[o + 7] = col;
    this.mi = (this.mi + 1) % MARKS;
    this.marks = Math.min(MARKS, this.marks + 1);
  }

  /* A bomb went off at (x, y): if there's sand there, a crater ringed with thrown sand, and a burst of grains. */
  /* grains false (render.ts FX_FAR, a blast far outside the view): the crater without the thrown sand */
  blast(m: ParsedMap, x: number, y: number, side: boolean, fx: boolean, grains = true) {
    if (!fx || !hasSand(m)) return;
    /* the sand nearest the middle (a few tiles round) */
    let sx = -1, sy = -1, best = 9;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const cx = Math.floor(x) + dx, cy = Math.floor(y) + dy;
      if (!isS(m, cx, cy)) continue;
      const d = Math.hypot(cx + 0.5 - x, cy + 0.5 - y);
      if (d < best) { best = d; sx = cx; sy = cy; }
    }
    if (sx < 0) return;
    const col = sandColorAt(m.def, sx, sy);
    if (side) {
      /* find the surface above that sand, and throw a fan of grains up out of it */
      let top = sy;
      while (isS(m, sx, top - 1)) top--;
      if (grains) for (let i = 0; i < 70; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, v = 3 + Math.random() * 7;
        this.grain(x + (Math.random() - 0.5) * 1.2, top, Math.cos(a) * v, Math.sin(a) * v, 0.6 + Math.random() * 0.6, 0.035 + Math.random() * 0.045, col * 6 + ((Math.random() * 4) | 0));
      }
      this.mark(x, top, 0, 9000, 0, 1.2, col);
      return;
    }
    if (grains) for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 7;
      this.grain(x + Math.cos(a) * 0.3, y + Math.sin(a) * 0.3, Math.cos(a) * v, Math.sin(a) * v, 0.35 + Math.random() * 0.4, 0.03 + Math.random() * 0.05, col * 6 + ((Math.random() * 4) | 0));
    }
    this.mark(x, y, 0, 10000, 2, 1.25, col);
    this.mark(x, y, 0, 10000, 3, 1.6, col);
  }

  /* on the sand, under the balls: tracks, piles and craters */
  drawUnder(g: CanvasRenderingContext2D, inView: (x: number, y: number, pad?: number) => boolean, side: boolean) {
    if (!this.marks) return;
    const k = this.mk, now = this.t;
    g.save();
    for (let i = 0; i < this.marks; i++) {
      const o = i * M, age = now - k[o + 3];
      if (age < 0 || age >= k[o + 4] || !inView(k[o], k[o + 1], 2)) continue;
      const fade = 1 - age / k[o + 4], x = k[o], y = k[o + 1], s = k[o + 6], c = k[o + 7] * 6, kind = k[o + 5];
      if (side) {
        /* a dip in the surface line: a dark scoop */
        g.globalAlpha = 0.45 * fade;
        g.fillStyle = COLS[c + 4];
        g.beginPath();
        g.ellipse(x, y, s, s * 0.22, 0, 0, Math.PI);
        g.fill();
        continue;
      }
      if (kind === 0) {
        /* a dent: a dark smudge along the way the ball went */
        g.globalAlpha = 0.32 * fade;
        g.fillStyle = COLS[c + 4];
        g.beginPath();
        g.ellipse(x, y, s * 0.55, s, k[o + 2] + Math.PI / 2, 0, Math.PI * 2);
        g.fill();
      } else if (kind === 1) {
        /* a pile: a light lump with a shadow under it */
        g.globalAlpha = 0.6 * fade;
        g.fillStyle = COLS[c + 4];
        g.beginPath();
        g.arc(x + 0.02, y + 0.03, s, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = COLS[c + 5];
        g.beginPath();
        g.arc(x, y, s, 0, Math.PI * 2);
        g.fill();
      } else if (kind === 2) {
        /* a crater: dark in the middle, fading out */
        g.globalAlpha = 0.5 * fade;
        const gr = g.createRadialGradient(x, y, 0, x, y, s);
        gr.addColorStop(0, COLS[c + 4]);
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.arc(x, y, s, 0, Math.PI * 2);
        g.fill();
      } else {
        /* the crater's rim of thrown sand */
        g.globalAlpha = 0.7 * fade;
        g.strokeStyle = COLS[c + 5];
        g.lineWidth = 0.22;
        g.beginPath();
        g.arc(x, y, s, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.restore();
  }

  /* over the balls: the flying grains */
  drawOver(g: CanvasRenderingContext2D) {
    if (!this.gn) return;
    const a = this.g;
    g.save();
    for (let i = 0; i < this.gn; i++) {
      const o = i * G, f = a[o + 4] / a[o + 5], s = a[o + 6];
      g.globalAlpha = Math.min(1, 1.8 * (1 - f));
      g.fillStyle = COLS[a[o + 7]];
      g.fillRect(a[o] - s / 2, a[o + 1] - s / 2, s, s);
    }
    g.restore();
  }

  clear() {
    this.gn = 0;
    this.marks = 0;
    this.mi = 0;
    this.owe.clear();
    this.lastAt.clear();
    this.sunk.clear();
  }
}

/* ---------- a sandy ball ---------- */

/* A ball in sand. Side view: sunk a little, with the sand over its lower part and a grainy line where it meets the
   ball. Top-down: sand heaped round it in a soft ring. r: its drawn radius. */
export function drawBallSand(g: CanvasRenderingContext2D, x: number, y: number, r: number, sunk: number, col: number, side: boolean) {
  const P = SAND_PAL[col] ?? SAND_PAL[0];
  g.save();
  if (side) {
    /* (deeper than that, climbing a dune or buried by a fall, the top of the ball still shows, so you never lose it) */
    const sy = y + r - Math.min(0.6, sunk) * 2 * r;
    g.beginPath();
    g.arc(x, y, r + 0.01, 0, Math.PI * 2);
    g.clip();
    g.globalAlpha = sunk > 0.6 ? 0.85 : 1;
    g.fillStyle = rgb(P.base);
    g.fillRect(x - r - 0.02, sy, r * 2 + 0.04, y + r - sy + 0.02);
    g.fillStyle = rgb(P.light);
    g.fillRect(x - r - 0.02, sy, r * 2 + 0.04, 0.04);
    g.restore();
    return;
  }
  g.strokeStyle = rgb(P.light);
  g.globalAlpha = 0.55;
  g.lineWidth = 0.07;
  g.beginPath();
  g.arc(x, y, r + 0.05, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = rgb(P.dark);
  g.globalAlpha = 0.35;
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(x, y, r + 0.11, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}
