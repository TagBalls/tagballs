/* Art for the Heavy powerup (constants.ts POWER.heavyTicks), drawn in tile units. render.ts (and the 3D views over their
 projected balls) call drawHeavyBall for each ball holding one or heavy now; powerArt.ts draws the orb's icon.
 Ready (held, Space up): a thin rim in Heavy's color clamped at four points, and the heavy left as an arc just outside
 the ball. Heavy now: the Heavy ability's iron rim and rivets (abilityArt.ts), an iron-dark wash inside, a glow in
 Heavy's color round it, and a thud ring the moment it turns on. Fewer effects: no glow pulse or thud ring. */
import { POWER } from '../../shared/constants';

export const HEAVY_COLOR = '#b8b23c';
const withA = (a: number, rgb = '184,178,60') => `rgba(${rgb},${a})`;

/* when each ball last turned heavy, for its thud ring */
const onAt = new Map<number, { on: boolean; at: number }>();
const THUD_MS = 320;

/* The orb's icon, centered on 0,0, about 0.4 across: a kettlebell, its handle over a round body */
export function drawHeavyIcon(g: CanvasRenderingContext2D, color: string) {
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 0.055;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(-0.085, -0.04);
  g.lineTo(-0.1, -0.15);
  g.quadraticCurveTo(-0.1, -0.21, -0.04, -0.21);
  g.lineTo(0.04, -0.21);
  g.quadraticCurveTo(0.1, -0.21, 0.1, -0.15);
  g.lineTo(0.085, -0.04);
  g.stroke();
  g.beginPath();
  g.arc(0, 0.06, 0.15, 0, Math.PI * 2);
  g.fill();
  /* a flat foot and a shine on the body */
  g.fillRect(-0.1, 0.17, 0.2, 0.04);
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.beginPath();
  g.ellipse(-0.05, 0.01, 0.035, 0.055, -0.5, 0, Math.PI * 2);
  g.fill();
}

/* A ball holding a Heavy: left, ticks of heavy still to spend; on, heavy now */
export function drawHeavyBall(g: CanvasRenderingContext2D, id: number, x: number, y: number, R: number, left: number, on: boolean, t: number, quiet: boolean) {
  const now = performance.now();
  const mem = onAt.get(id);
  if (!mem || mem.on !== on) onAt.set(id, { on, at: on ? now : mem?.at ?? 0 });
  if (onAt.size > 64) for (const k of onAt.keys()) if (k !== id) { onAt.delete(k); break; }
  const k = Math.max(0, Math.min(1, left / POWER.heavyTicks));
  const s = R / 0.475;
  g.save();
  g.lineCap = 'round';
  if (on) {
    /* the glow round it, pulsing a little */
    const pulse = quiet ? 1 : 0.85 + 0.15 * Math.sin(t * 9);
    const halo = g.createRadialGradient(x, y, R * 0.98, x, y, R * 1.55);
    halo.addColorStop(0, withA(0.6 * pulse));
    halo.addColorStop(1, withA(0));
    g.fillStyle = halo;
    g.beginPath();
    g.arc(x, y, R * 1.55, 0, Math.PI * 2);
    g.arc(x, y, R * 0.98, 0, Math.PI * 2, true);
    g.fill();
    /* iron-dark inside, darkest at the rim */
    g.save();
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.clip();
    const gr = g.createRadialGradient(x - R * 0.3, y - R * 0.3, R * 0.1, x, y, R);
    gr.addColorStop(0, 'rgba(40,44,56,0.05)');
    gr.addColorStop(1, 'rgba(24,26,36,0.6)');
    g.fillStyle = gr;
    g.fillRect(x - R, y - R, R * 2, R * 2);
    g.restore();
    /* the Heavy ability's iron rim and rivets */
    const rr = R - 0.03 * s;
    g.strokeStyle = 'rgba(40,44,56,0.92)';
    g.lineWidth = 0.11 * s;
    g.beginPath();
    g.arc(x, y, rr, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = '#9aa2b4';
    g.lineWidth = 0.04 * s;
    g.stroke();
    g.fillStyle = '#d7dbe6';
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      g.beginPath();
      g.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr, 0.03 * s, 0, Math.PI * 2);
      g.fill();
    }
    /* the thud ring as it turns on */
    const ms = now - (onAt.get(id)?.at ?? 0);
    if (!quiet && ms < THUD_MS) {
      const q = ms / THUD_MS;
      g.strokeStyle = withA(0.8 * (1 - q));
      g.lineWidth = 0.08 * (1 - q) + 0.02;
      g.beginPath();
      g.arc(x, y, R * (1.05 + 0.7 * q), 0, Math.PI * 2);
      g.stroke();
    }
  } else {
    /* ready: a thin rim clamped at four points */
    g.strokeStyle = withA(0.85);
    g.lineWidth = 0.035 * s;
    g.beginPath();
    g.arc(x, y, Math.max(0, R - 0.03 * s), 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 0.09 * s;
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      g.beginPath();
      g.arc(x, y, Math.max(0, R - 0.04 * s), a - 0.16, a + 0.16);
      g.stroke();
    }
  }
  /* the heavy left: an arc just outside the ball from the top, over a faint full track */
  const ar = R + 0.1 * s;
  g.lineWidth = 0.05 * s;
  g.strokeStyle = 'rgba(16,18,26,0.45)';
  g.beginPath();
  g.arc(x, y, ar, 0, Math.PI * 2);
  g.stroke();
  if (k > 0) {
    g.strokeStyle = k < 0.25 && !quiet && Math.sin(t * 14) > 0 ? '#fff7c0' : withA(0.95);
    g.beginPath();
    g.arc(x, y, ar, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2);
    g.stroke();
  }
  g.restore();
}
