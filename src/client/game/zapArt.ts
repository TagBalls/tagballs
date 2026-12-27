import { PHYS } from '../../shared/constants';

interface ZapBall { id: number; x: number; y: number }

const withA = (c: string, a: number) => {
  if (!/^#[0-9a-f]{6}/i.test(c)) return c;
  const n = parseInt(c.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const easeOut = (k: number) => 1 - (1 - k) ** 3;

/* ---------- Shock ---------- */

const ZAP_MS = 480;
const zaps: { id: number; x: number; y: number; hit: number[]; at: number; seed: number }[] = [];
export function addZap(id: number, x: number, y: number, hit: number[]) {
  zaps.push({ id, x, y, hit, at: performance.now(), seed: (Math.random() * 1e9) >>> 0 });
  if (zaps.length > 8) zaps.shift();
}

/* one jagged bolt from a to b: kinks off the straight line, biggest in the middle, and maybe a short fork */
function bolt(g: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, rnd: () => number, fork: boolean) {
  const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const n = Math.max(4, Math.round(len * 2.2));
  const pts: [number, number][] = [[ax, ay]];
  for (let i = 1; i < n; i++) {
    const k = i / n, off = (rnd() - 0.5) * 0.55 * Math.sin(k * Math.PI) * Math.min(1, len / 2);
    pts.push([ax + dx * k + nx * off, ay + dy * k + ny * off]);
  }
  pts.push([bx, by]);
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
  if (fork && pts.length > 3) {
    const f = pts[1 + Math.floor(rnd() * (pts.length - 2))];
    const a = Math.atan2(dy, dx) + (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd() * 0.5), l = 0.35 + rnd() * 0.4;
    g.moveTo(f[0], f[1]);
    g.lineTo(f[0] + Math.cos(a) * l * 0.5 + (rnd() - 0.5) * 0.12, f[1] + Math.sin(a) * l * 0.5 + (rnd() - 0.5) * 0.12);
    g.lineTo(f[0] + Math.cos(a) * l, f[1] + Math.sin(a) * l);
  }
  g.stroke();
}

export function drawZaps(g: CanvasRenderingContext2D, balls: readonly ZapBall[], quiet: boolean) {
  const now = performance.now();
  for (let i = zaps.length - 1; i >= 0; i--) if (now - zaps[i].at > ZAP_MS) zaps.splice(i, 1);
  if (!zaps.length) return;
  const at = (id: number) => balls.find((b) => b.id === id);
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const z of zaps) {
    const k = (now - z.at) / ZAP_MS;
    const from = at(z.id) ?? z;
    /* struck again every 45 ms (low effects: one still bolt each) */
    let h = (z.seed + (quiet ? 0 : Math.floor((now - z.at) / 45)) * 2654435761) >>> 0;
    const rnd = () => ((h = (Math.imul(h, 1103515245) + 12345) >>> 0) >>> 8) / 16777216;
    const a = 1 - k * k;
    for (const id of z.hit) {
      const to = at(id);
      if (!to) continue;
      for (const [col, w] of (quiet ? [['#fff6a8', 0.05]] : [['rgba(255,230,70,0.35)', 0.2], ['#ffe94a', 0.08], ['#ffffff', 0.035]]) as [string, number][]) {
        g.globalAlpha = a;
        g.strokeStyle = col;
        g.lineWidth = w;
        const save = h;
        bolt(g, from.x, from.y, to.x, to.y, rnd, !quiet);
        h = save;
      }
      rnd();
      /* a hot spot where it lands */
      if (!quiet) {
        g.globalAlpha = a * 0.8;
        g.fillStyle = '#fffbe0';
        g.beginPath();
        g.arc(to.x, to.y, PHYS.ballRadius * (0.35 + 0.25 * rnd()), 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  g.restore();
}

/* ---------- Blink ---------- */

const BLINK_MS = 520, IMPLODE_MS = 200, SCALE_MS = 140;
const blinks: { id: number; x0: number; y0: number; x1: number; y1: number; color: string; at: number }[] = [];
export function addBlink(id: number, x0: number, y0: number, x1: number, y1: number, color: string) {
  blinks.push({ id, x0, y0, x1, y1, color, at: performance.now() });
  if (blinks.length > 12) blinks.shift();
}
/* how big to draw this ball just after it blinked in: 70% up to 100% over SCALE_MS (drawing only) */
export function blinkScale(id: number, quiet: boolean) {
  if (quiet || !blinks.length) return 1;
  const now = performance.now();
  for (let i = blinks.length - 1; i >= 0; i--) {
    const b = blinks[i];
    if (b.id !== id) continue;
    const k = (now - b.at) / SCALE_MS;
    return k >= 1 ? 1 : 0.7 + 0.3 * easeOut(Math.max(0, k));
  }
  return 1;
}
export function drawBlinks(g: CanvasRenderingContext2D, quiet: boolean) {
  const now = performance.now();
  for (let i = blinks.length - 1; i >= 0; i--) if (now - blinks[i].at > BLINK_MS) blinks.splice(i, 1);
  if (!blinks.length) return;
  const R = PHYS.ballRadius;
  g.save();
  g.lineCap = 'round';
  for (const b of blinks) {
    const ms = now - b.at, k = ms / BLINK_MS;
    /* landing: a ring running out, and one at the start (where you were) */
    g.globalAlpha = (1 - k) * 0.95;
    g.strokeStyle = b.color;
    g.lineWidth = 0.1 * (1 - k * 0.6);
    g.beginPath();
    g.arc(b.x1, b.y1, R * (1 + 1.7 * easeOut(k)), 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = (1 - k) * 0.6;
    g.lineWidth = 0.07 * (1 - k * 0.6);
    g.beginPath();
    g.arc(b.x0, b.y0, R * (1 + 1.2 * easeOut(k)), 0, Math.PI * 2);
    g.stroke();
    if (quiet) continue;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 0.03;
    g.beginPath();
    g.arc(b.x1, b.y1, R * (0.9 + 1.1 * easeOut(k)), 0, Math.PI * 2);
    g.stroke();
    const dx = b.x1 - b.x0, dy = b.y1 - b.y0, len = Math.hypot(dx, dy) || 1;
    /* the path: a ball-wide streak (a dash's blur, start to end), a bright core line, and full-size ghost copies
       about every half tile, the ones nearer the start fading first */
    const pk = Math.min(1, ms / (BLINK_MS * 0.85));
    const grad = g.createLinearGradient(b.x0, b.y0, b.x1, b.y1);
    grad.addColorStop(0, withA(b.color, 0.05));
    grad.addColorStop(1, withA(b.color, 0.55));
    g.globalAlpha = 1 - pk;
    g.strokeStyle = grad;
    g.lineWidth = R * 1.6;
    g.beginPath();
    g.moveTo(b.x0, b.y0);
    g.lineTo(b.x1, b.y1);
    g.stroke();
    const core = g.createLinearGradient(b.x0, b.y0, b.x1, b.y1);
    core.addColorStop(0, 'rgba(255,255,255,0)');
    core.addColorStop(1, 'rgba(255,255,255,0.9)');
    g.strokeStyle = core;
    g.lineWidth = 0.06;
    g.beginPath();
    g.moveTo(b.x0, b.y0);
    g.lineTo(b.x1, b.y1);
    g.stroke();
    const n = Math.max(3, Math.round(len * 2));
    for (let i = 1; i < n; i++) {
      const f = i / n, a = Math.max(0, 1 - pk * 1.5 + f * 0.5) * (0.18 + 0.5 * f);
      if (a <= 0) continue;
      g.globalAlpha = a;
      g.fillStyle = b.color;
      g.beginPath();
      g.arc(b.x0 + dx * f, b.y0 + dy * f, R * (0.75 + 0.25 * f), 0, Math.PI * 2);
      g.fill();
    }
    /* the start: the ball's afterimage shrinking into a bright point, sparks pulled in after it */
    if (ms < IMPLODE_MS) {
      const ik = ms / IMPLODE_MS;
      g.globalAlpha = 0.75 * (1 - ik);
      g.fillStyle = b.color;
      g.beginPath();
      g.arc(b.x0, b.y0, R * (1 - easeOut(ik)) + 0.01, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1 - ik * 0.6;
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(b.x0, b.y0, R * (0.12 + 0.25 * Math.sin(ik * Math.PI)), 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 0.035;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.4, r = R * 2.3 * (1 - easeOut(ik)) + R * 0.15;
        g.globalAlpha = 0.9 * (1 - ik);
        g.beginPath();
        g.moveTo(b.x0 + Math.cos(a) * r, b.y0 + Math.sin(a) * r);
        g.lineTo(b.x0 + Math.cos(a) * (r + 0.14), b.y0 + Math.sin(a) * (r + 0.14));
        g.stroke();
      }
    }
    /* the landing: four-point sparkles flung out */
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + len * 0.7, r = R * (1 + 1.9 * easeOut(k)), s = 0.075 * (1 - k);
      const x = b.x1 + Math.cos(a) * r, y = b.y1 + Math.sin(a) * r;
      g.globalAlpha = 1 - k;
      g.beginPath();
      g.moveTo(x, y - s * 1.6);
      g.lineTo(x + s * 0.4, y - s * 0.4);
      g.lineTo(x + s * 1.6, y);
      g.lineTo(x + s * 0.4, y + s * 0.4);
      g.lineTo(x, y + s * 1.6);
      g.lineTo(x - s * 0.4, y + s * 0.4);
      g.lineTo(x - s * 1.6, y);
      g.lineTo(x - s * 0.4, y - s * 0.4);
      g.closePath();
      g.fill();
    }
  }
  g.restore();
}

/* The Blink preview, on your own screen while you hold Blink: a faint ghost of your ball where a Blink pressed now
   would land you (client.ts blinkPreview: the physics' own rule, walls and all), moving as you do. A dashed ring that
   turns slowly (t: seconds; 0 holds it still, as with fewer effects) with a soft fill and a center dot. */
export function drawBlinkPreview(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, t: number) {
  g.save();
  g.globalAlpha = 0.12;
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha = 0.6;
  g.strokeStyle = color;
  g.lineWidth = 0.05;
  g.setLineDash([0.16, 0.1]);
  g.lineDashOffset = -t * 0.35;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  g.globalAlpha = 0.5;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(x, y, r * 0.12, 0, Math.PI * 2);
  g.fill();
  g.restore();
}
