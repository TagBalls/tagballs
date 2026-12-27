import type { Amb, Ray } from './cozy';
import type { DecorPal } from './pal';

type G = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
const rgba = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

/* a path worn where balls roll: one wide soft stroke along cell centres, a touch off the floor */
export function drawWorn(g: G, P: DecorPal, pts: number[]) {
  if (pts.length < 4) return;
  g.save();
  g.strokeStyle = P.light ? rgba(P.far2, 0.1) : rgba(P.hi, 0.045);
  g.lineWidth = 0.9;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.stroke();
  g.restore();
}

/* a soft shaft of light from a ceiling, leaning a little, fading to nothing */
export function drawRay(g: G, P: DecorPal, r: Ray) {
  const lean = 0.25 + r.s * 0.25, w = 0.7 + r.s * 0.5;
  const gr = g.createLinearGradient(r.x, r.y, r.x + lean * r.len, r.y + r.len);
  gr.addColorStop(0, rgba(P.warm, P.light ? 0.12 : 0.09));
  gr.addColorStop(1, rgba(P.warm, 0));
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(r.x - w / 2, r.y);
  g.lineTo(r.x + w / 2, r.y);
  g.lineTo(r.x + w / 2 + lean * r.len + 0.3, r.y + r.len);
  g.lineTo(r.x - w / 2 + lean * r.len - 0.3, r.y + r.len);
  g.closePath();
  g.fill();
}

/* one moving speck at time t (seconds): slow, seeded, within about a tile of its spot */
export function drawAmb(g: G, P: DecorPal, a: Amb, t: number) {
  const s = a.s;
  if (a.f === 'drift') {
    const per = 7 + s * 6, ph = ((t + s * per) % per) / per;
    const x = a.x + Math.sin(t * 0.6 + s * 9) * 0.6, y = a.y - 0.9 + ph * 1.8;
    g.globalAlpha = Math.sin(ph * Math.PI) * (a.c === 3 ? 0.25 : 0.5);
    g.fillStyle = a.c === 0 ? P.hi : a.c === 1 ? (s < 0.5 ? P.wood : P.bloom) : a.c === 2 ? P.bloom : P.hi;
    g.beginPath();
    if (a.c === 1 || a.c === 2) g.ellipse(x, y, 0.09, 0.045, t * 1.3 + s * 6, 0, TAU);
    else g.arc(x, y, a.c === 3 ? 0.03 : 0.06, 0, TAU);
    g.fill();
  } else if (a.f === 'fly') {
    /* fireflies: dark packs only (dusk), a soft blink */
    if (P.light) return;
    const x = a.x + Math.sin(t * 0.4 + s * 7) * 0.7, y = a.y + Math.sin(t * 0.53 + s * 3) * 0.4;
    const k = 0.5 + 0.5 * Math.sin(t * 2 + s * 11);
    g.globalAlpha = 0.18 * k;
    g.fillStyle = P.warm;
    g.beginPath(); g.arc(x, y, 0.16, 0, TAU); g.fill();
    g.globalAlpha = 0.6 * k;
    g.beginPath(); g.arc(x, y, 0.045, 0, TAU); g.fill();
  } else {
    /* three blades leaning with a slow breeze */
    const b = Math.sin(t * 1.1 + s * 6) * 0.07;
    g.globalAlpha = 0.6;
    g.strokeStyle = P.leaf2;
    g.lineWidth = 0.035;
    g.lineCap = 'round';
    g.beginPath();
    for (const dx of [-0.12, 0.02, 0.14]) { g.moveTo(a.x + dx, a.y); g.quadraticCurveTo(a.x + dx + b * 0.5, a.y - 0.2, a.x + dx + b + dx * 0.4, a.y - 0.34); }
    g.stroke();
    g.lineCap = 'butt';
  }
  g.globalAlpha = 1;
}
