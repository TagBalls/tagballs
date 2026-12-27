/* Boost's art (shared/boost.ts): pads on the floor (a small round one and a big ringed one, dim and refilling while
 taken) and the flame behind a boosting ball. Drawn in tile space by render.ts; the 3D view gets the pads through its
 floor picture and draws its own flame (view3d). */
type G = CanvasRenderingContext2D;

export interface BoostPadDraw { x: number; y: number; big: boolean; up: boolean; /* 0 just taken to 1 back */ fill: number }

const AMBER = '#ffb23d', HOT = '#ff7a1a';

export function drawBoostPad(g: G, p: BoostPadDraw, t: number, reduce: boolean) {
  const R = p.big ? 0.92 : 0.5;
  g.save();
  /* the pad's dish */
  g.globalAlpha = p.up ? 1 : 0.45;
  g.fillStyle = 'rgba(20,14,6,0.55)';
  g.beginPath();
  g.arc(p.x, p.y, R, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = p.big ? 0.09 : 0.06;
  g.strokeStyle = p.up ? HOT : 'rgba(255,170,90,0.5)';
  g.stroke();
  if (p.up) {
    /* the charge in it: a glowing core, pulsing */
    const k = reduce ? 0.85 : 0.8 + 0.2 * Math.sin(t * 5 + p.x * 1.7);
    const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, R * 0.85);
    gr.addColorStop(0, '#fff3c4');
    gr.addColorStop(0.45, AMBER);
    gr.addColorStop(1, 'rgba(255,122,26,0)');
    g.globalAlpha = k;
    g.fillStyle = gr;
    g.beginPath();
    g.arc(p.x, p.y, R * 0.85, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
    /* chevrons pointing up (big pads: a ring of four) */
    g.strokeStyle = 'rgba(255,248,225,0.9)';
    g.lineWidth = 0.07;
    g.lineCap = 'round';
    const n = p.big ? 4 : 1;
    for (let i = 0; i < n; i++) {
      const a = p.big ? (i * Math.PI) / 2 + (reduce ? 0 : t * 0.8) : -Math.PI / 2;
      const cx = p.x + (p.big ? Math.cos(a) * R * 0.55 : 0), cy = p.y + (p.big ? Math.sin(a) * R * 0.55 : 0.05);
      const ux = Math.cos(a), uy = Math.sin(a), s = p.big ? 0.16 : 0.18;
      g.beginPath();
      g.moveTo(cx - uy * s - ux * s * 0.6, cy + ux * s - uy * s * 0.6);
      g.lineTo(cx + ux * s * 0.4, cy + uy * s * 0.4);
      g.lineTo(cx + uy * s - ux * s * 0.6, cy - ux * s - uy * s * 0.6);
      g.stroke();
    }
  } else {
    /* refilling: an arc round the rim */
    g.globalAlpha = 0.9;
    g.strokeStyle = AMBER;
    g.lineWidth = 0.07;
    g.beginPath();
    g.arc(p.x, p.y, R * 0.78, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, p.fill)));
    g.stroke();
  }
  g.restore();
}

/* the flame out of the back of a boosting ball (radius r), opposite its motion */
export function drawBoostFlame(g: G, x: number, y: number, vx: number, vy: number, r: number, t: number, reduce: boolean) {
  const sp = Math.hypot(vx, vy);
  if (sp < 0.3) return;
  const ux = -vx / sp, uy = -vy / sp;
  const flick = reduce ? 1 : 0.85 + 0.15 * Math.sin(t * 40 + x * 3) + 0.08 * Math.sin(t * 67);
  const len = r * (1.5 + Math.min(1, sp / 11) * 1.4) * flick;
  const bx = x + ux * r * 0.55, by = y + uy * r * 0.55;
  const tx = bx + ux * len, ty = by + uy * len;
  const w = r * 0.78;
  g.save();
  const gr = g.createLinearGradient(bx, by, tx, ty);
  gr.addColorStop(0, 'rgba(255,250,220,0.95)');
  gr.addColorStop(0.3, 'rgba(255,190,70,0.9)');
  gr.addColorStop(0.75, 'rgba(255,100,30,0.55)');
  gr.addColorStop(1, 'rgba(255,60,20,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.moveTo(bx - uy * w, by + ux * w);
  g.quadraticCurveTo(bx + ux * len * 0.45 - uy * w * 0.8, by + uy * len * 0.45 + ux * w * 0.8, tx, ty);
  g.quadraticCurveTo(bx + ux * len * 0.45 + uy * w * 0.8, by + uy * len * 0.45 - ux * w * 0.8, bx + uy * w, by - ux * w);
  g.closePath();
  g.fill();
  /* a hot core */
  g.fillStyle = 'rgba(255,255,240,0.8)';
  g.beginPath();
  g.ellipse(bx + ux * len * 0.18, by + uy * len * 0.18, len * 0.2, w * 0.35, Math.atan2(uy, ux), 0, Math.PI * 2);
  g.fill();
  g.restore();
}
