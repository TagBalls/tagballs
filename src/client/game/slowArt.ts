/* Art for Slow-mo (constants.ts POWER.slow*), drawn in tile units. render.ts calls drawSlowed for each slowed ball and
 drawSlowWaves over the balls; Play.tsx adds a wave from the event (prediction's for your own, the server's for others).
 The wave: a time bubble swells out to the Slow-mo's reach with clock ticks round its edge and ripples behind it, then
 fades. A slowed ball: a cool indigo tint, a ring of clock ticks turning slowly round it, and faint afterimages trailing
 behind it, all fading as the slow wears off. Fewer effects: no ripples or afterimages. */
import { POWER } from '../../shared/constants';

export const SLOW_COLOR = '#6f7dff';
const withA = (a: number, rgb = '111,125,255') => `rgba(${rgb},${a})`;
const easeOut = (k: number) => 1 - (1 - k) ** 3;

/* ---------- the wave ---------- */

const GROW_MS = 420, WAVE_MS = 1150;
const waves: { x: number; y: number; at: number }[] = [];
export function addSlowWave(x: number, y: number) {
  waves.push({ x, y, at: performance.now() });
  if (waves.length > 6) waves.shift();
}

export function drawSlowWaves(g: CanvasRenderingContext2D, quiet: boolean) {
  const now = performance.now();
  for (let i = waves.length - 1; i >= 0; i--) if (now - waves[i].at > WAVE_MS) waves.splice(i, 1);
  if (!waves.length) return;
  const R = POWER.slowRadius;
  g.save();
  for (const w of waves) {
    const ms = now - w.at;
    const r = R * easeOut(Math.min(1, ms / GROW_MS));
    /* full while it grows, then fading out */
    const a = ms < GROW_MS ? 1 : 1 - (ms - GROW_MS) / (WAVE_MS - GROW_MS);
    /* the bubble: clear in the middle, tinted toward its edge */
    const gr = g.createRadialGradient(w.x, w.y, r * 0.35, w.x, w.y, r);
    gr.addColorStop(0, withA(0));
    gr.addColorStop(0.8, withA(0.12 * a));
    gr.addColorStop(1, withA(0.3 * a));
    g.fillStyle = gr;
    g.beginPath();
    g.arc(w.x, w.y, r, 0, Math.PI * 2);
    g.fill();
    /* its edge, a soft wide glow under a thin bright line */
    g.strokeStyle = withA(0.35 * a);
    g.lineWidth = 0.22;
    g.beginPath();
    g.arc(w.x, w.y, r, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = withA(0.95 * a, '205,212,255');
    g.lineWidth = 0.05;
    g.stroke();
    /* clock ticks round the edge, turning slowly the wrong way (time running backward) */
    const turn = -ms / 1400;
    g.lineCap = 'round';
    for (let i = 0; i < 24; i++) {
      const an = turn + (i / 24) * Math.PI * 2, big = i % 6 === 0;
      const r0 = r - (big ? 0.42 : 0.24), c = Math.cos(an), s = Math.sin(an);
      g.strokeStyle = withA((big ? 0.9 : 0.55) * a, '225,230,255');
      g.lineWidth = big ? 0.07 : 0.04;
      g.beginPath();
      g.moveTo(w.x + c * r0, w.y + s * r0);
      g.lineTo(w.x + c * (r - 0.08), w.y + s * (r - 0.08));
      g.stroke();
    }
    if (quiet) continue;
    /* ripples following the edge out, a beat behind each other */
    for (const lag of [0.18, 0.36]) {
      const k = Math.max(0, Math.min(1, (ms / GROW_MS - lag) / (1 - lag)));
      if (k <= 0) continue;
      g.strokeStyle = withA(0.45 * a * (1 - k * 0.5));
      g.lineWidth = 0.05;
      g.beginPath();
      g.arc(w.x, w.y, Math.max(0, R * easeOut(k) * (1 - lag * 0.6)), 0, Math.PI * 2);
      g.stroke();
    }
  }
  g.restore();
}

/* ---------- a slowed ball ---------- */

/* left: ticks of slow still to go */
export function drawSlowed(g: CanvasRenderingContext2D, x: number, y: number, R: number, left: number, vx: number, vy: number, t: number, quiet: boolean) {
  /* in at once, out over the last half second */
  const a = Math.min(1, left / 30);
  g.save();
  /* afterimages: ghost rims trailing behind, as if the ball were a beat behind itself */
  const sp = Math.hypot(vx, vy);
  if (!quiet && sp > 0.4) {
    const ux = vx / sp, uy = vy / sp, step = Math.min(0.42, 0.12 + sp * 0.07);
    for (let i = 1; i <= 3; i++) {
      g.strokeStyle = withA(0.5 * a * (1 - i / 4), '160,170,255');
      g.lineWidth = 0.05;
      g.beginPath();
      g.arc(x - ux * step * i, y - uy * step * i, R * (1 - i * 0.05), 0, Math.PI * 2);
      g.stroke();
    }
  }
  /* an indigo halo just outside the ball, so it reads on either team's color */
  const halo = g.createRadialGradient(x, y, R * 0.98, x, y, R * 1.45);
  halo.addColorStop(0, withA(0.55 * a));
  halo.addColorStop(1, withA(0));
  g.fillStyle = halo;
  g.beginPath();
  g.arc(x, y, R * 1.45, 0, Math.PI * 2);
  g.arc(x, y, R * 0.98, 0, Math.PI * 2, true);
  g.fill();
  /* a pale, washed-out look over the ball (like a slowed film), cooler toward the rim */
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.clip();
  const gr = g.createRadialGradient(x, y, R * 0.2, x, y, R);
  gr.addColorStop(0, withA(0.32 * a, '215,218,255'));
  gr.addColorStop(1, withA(0.6 * a, '120,130,255'));
  g.fillStyle = gr;
  g.fillRect(x - R, y - R, R * 2, R * 2);
  g.restore();
  /* clock ticks round it, turning slowly, and one hand sweeping */
  g.save();
  g.lineCap = 'round';
  const turn = quiet ? 0 : t * 0.5;
  for (let i = 0; i < 12; i++) {
    const an = turn + (i / 12) * Math.PI * 2, c = Math.cos(an), s = Math.sin(an), big = i % 3 === 0;
    g.strokeStyle = withA((big ? 0.95 : 0.6) * a, '215,222,255');
    g.lineWidth = big ? 0.05 : 0.035;
    g.beginPath();
    g.moveTo(x + c * R * 1.1, y + s * R * 1.1);
    g.lineTo(x + c * R * (big ? 1.3 : 1.22), y + s * R * (big ? 1.3 : 1.22));
    g.stroke();
  }
  /* the hand shows how much slow is left: a full turn at the start, back to 12 as it wears off */
  const left01 = Math.min(1, left / POWER.slowTicks);
  g.strokeStyle = withA(0.85 * a, '235,238,255');
  g.lineWidth = 0.06;
  g.beginPath();
  g.arc(x, y, R * 1.2, -Math.PI / 2, -Math.PI / 2 + left01 * Math.PI * 2);
  g.stroke();
  g.restore();
}

/* Slow-mo ready on Space: a small clock face inside the rim, its hand turning slowly */
export function drawSlowReady(g: CanvasRenderingContext2D, x: number, y: number, R: number, t: number) {
  g.save();
  g.lineCap = 'round';
  g.strokeStyle = withA(0.85);
  g.lineWidth = 0.04;
  g.beginPath();
  g.arc(x, y, R * 0.82, 0, Math.PI * 2);
  g.stroke();
  for (let i = 0; i < 4; i++) {
    const an = (i / 4) * Math.PI * 2, c = Math.cos(an), s = Math.sin(an);
    g.beginPath();
    g.moveTo(x + c * R * 0.66, y + s * R * 0.66);
    g.lineTo(x + c * R * 0.78, y + s * R * 0.78);
    g.stroke();
  }
  const an = t * 0.9 - Math.PI / 2;
  g.strokeStyle = withA(0.95, '225,230,255');
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + Math.cos(an) * R * 0.55, y + Math.sin(an) * R * 0.55);
  g.stroke();
  g.restore();
}
