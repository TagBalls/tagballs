/* Item pads' art (shared/items.ts): the pad (a dark dish with a ring in the item's colour, its icon floating over it
   while it's up, a sweep showing it coming back, a double ring for a reload station), each item's icon, and the small
   badge over a ball holding one. Our own drawings, in tile units. Used by render.ts (pads, badges), the editor's
   object art (objectArt.ts) and the HUD (an icon on a canvas). */
import { ITEM_INFO, ITEM_UNLIMITED, itemOfCode, type ItemKind } from '../../shared/simData/items';

const TAU = Math.PI * 2;

/* an item's icon, `s` tiles across, centred on (x, y), in col (default: its own colour) */
export function drawItemIcon(g: CanvasRenderingContext2D, kind: ItemKind, x: number, y: number, s: number, col?: string) {
  const c = col ?? ITEM_INFO[kind].color;
  const u = s / 2;
  g.save();
  g.translate(x, y);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = c;
  g.fillStyle = c;
  g.lineWidth = u * 0.24;
  switch (kind) {
    case 'dash': {
      /* two chevrons and a speed line */
      for (const ox of [-0.42, 0.12]) {
        g.beginPath();
        g.moveTo((ox - 0.22) * u, -0.55 * u);
        g.lineTo((ox + 0.3) * u, 0);
        g.lineTo((ox - 0.22) * u, 0.55 * u);
        g.stroke();
      }
      g.globalAlpha *= 0.55;
      g.beginPath();
      g.moveTo(-0.95 * u, 0);
      g.lineTo(-0.7 * u, 0);
      g.stroke();
      break;
    }
    case 'blink': {
      /* a four-point spark inside a broken ring */
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * TAU) / 8 - Math.PI / 2, r = i % 2 ? 0.17 * u : 0.62 * u;
        if (i) g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
      g.lineWidth = u * 0.13;
      for (let i = 0; i < 4; i++) {
        g.beginPath();
        g.arc(0, 0, 0.86 * u, i * (TAU / 4) + 0.25, i * (TAU / 4) + TAU / 4 - 0.25);
        g.stroke();
      }
      break;
    }
    case 'hover': {
      /* a ball lifted over three rising waves */
      g.beginPath();
      g.arc(0, -0.36 * u, 0.3 * u, 0, TAU);
      g.fill();
      g.lineWidth = u * 0.15;
      for (const [yy, w] of [[0.18, 0.62], [0.46, 0.46], [0.72, 0.3]]) {
        g.beginPath();
        g.moveTo(-w * u, yy * u);
        g.quadraticCurveTo(0, (yy - 0.2) * u, w * u, yy * u);
        g.stroke();
      }
      break;
    }
    case 'bomb': {
      /* a round bomb with a lit fuse */
      g.beginPath();
      g.arc(-0.08 * u, 0.12 * u, 0.56 * u, 0, TAU);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.beginPath();
      g.arc(-0.28 * u, -0.08 * u, 0.14 * u, 0, TAU);
      g.fill();
      g.lineWidth = u * 0.13;
      g.beginPath();
      g.moveTo(0.28 * u, -0.32 * u);
      g.quadraticCurveTo(0.5 * u, -0.72 * u, 0.74 * u, -0.6 * u);
      g.stroke();
      g.fillStyle = '#fff3b0';
      g.beginPath();
      g.arc(0.78 * u, -0.62 * u, 0.12 * u, 0, TAU);
      g.fill();
      break;
    }
    case 'mine': {
      /* a dome with studs round it and a light on top */
      g.beginPath();
      g.arc(0, 0.2 * u, 0.62 * u, Math.PI, 0);
      g.closePath();
      g.fill();
      for (const a of [-2.6, -1.95, -1.2, -0.55]) {
        g.beginPath();
        g.arc(Math.cos(a) * 0.74 * u, 0.2 * u + Math.sin(a) * 0.74 * u, 0.1 * u, 0, TAU);
        g.fill();
      }
      g.fillRect(-0.78 * u, 0.2 * u, 1.56 * u, 0.18 * u);
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(0, -0.2 * u, 0.12 * u, 0, TAU);
      g.fill();
      break;
    }
    case 'tilt': {
      /* a floor on a slope with a ball rolling down it */
      g.lineWidth = u * 0.2;
      g.beginPath();
      g.moveTo(-0.85 * u, -0.1 * u);
      g.lineTo(0.85 * u, 0.55 * u);
      g.stroke();
      g.beginPath();
      g.arc(0.05 * u, -0.08 * u, 0.3 * u, 0, TAU);
      g.fill();
      g.lineWidth = u * 0.13;
      g.beginPath();
      g.moveTo(0.42 * u, -0.62 * u);
      g.lineTo(0.8 * u, -0.48 * u);
      g.lineTo(0.62 * u, -0.12 * u);
      g.stroke();
      break;
    }
  }
  g.restore();
}

/* the uses as a short label: a number, or ∞ */
export const usesLabel = (n: number) => (n >= ITEM_UNLIMITED ? '∞' : String(n));

interface PadLook { x: number; y: number; k: number; n: number; up: boolean; fill: number; station: boolean }

export function drawItemPad(g: CanvasRenderingContext2D, p: PadLook, t: number, quiet: boolean) {
  const kind = itemOfCode(p.k);
  if (!kind) return;
  const col = ITEM_INFO[kind].color;
  const R = 0.42;
  g.save();
  g.translate(p.x, p.y);
  /* the dish */
  const grd = g.createRadialGradient(0, 0, R * 0.15, 0, 0, R);
  grd.addColorStop(0, p.up ? '#2a3348' : '#1d2333');
  grd.addColorStop(1, '#121725');
  g.fillStyle = grd;
  g.beginPath();
  g.arc(0, 0, R, 0, TAU);
  g.fill();
  g.lineWidth = 0.06;
  g.strokeStyle = '#0a0d16';
  g.stroke();
  /* the ring: full while up, a sweep while it comes back */
  g.lineWidth = 0.07;
  g.strokeStyle = col;
  g.globalAlpha = p.up ? 0.75 + (quiet ? 0 : 0.25 * Math.sin(t * 4 + p.x)) : 0.85;
  g.beginPath();
  if (p.up) g.arc(0, 0, R - 0.06, 0, TAU);
  else g.arc(0, 0, R - 0.06, -Math.PI / 2, -Math.PI / 2 + TAU * p.fill);
  g.stroke();
  /* a reload station: a second, thin ring */
  if (p.station) {
    g.globalAlpha = 0.6;
    g.lineWidth = 0.025;
    g.beginPath();
    g.arc(0, 0, R + 0.06, 0, TAU);
    g.stroke();
  }
  g.globalAlpha = 1;
  /* the icon: lit while up */
  if (p.up) {
    g.globalAlpha = 0.35;
    g.fillStyle = col;
    g.beginPath();
    g.ellipse(0, 0.04, 0.2, 0.08, 0, 0, TAU);
    g.fill();
    g.globalAlpha = 1;
    drawItemIcon(g, kind, 0, -0.06, 0.44);
  } else {
    g.globalAlpha = 0.3;
    drawItemIcon(g, kind, 0, 0, 0.36, '#9aa3b5');
    g.globalAlpha = 1;
  }
  /* uses: a tag at the bottom right */
  const lab = usesLabel(p.n);
  g.font = `700 ${lab === '∞' ? 0.26 : 0.22}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#0d111c';
  g.beginPath();
  g.arc(0.3, 0.3, 0.14, 0, TAU);
  g.fill();
  g.strokeStyle = col;
  g.lineWidth = 0.03;
  g.stroke();
  g.fillStyle = p.up ? '#ffffff' : '#9aa3b5';
  g.fillText(lab, 0.3, 0.31);
  g.restore();
}

/* the badge over a ball holding an item: a small dark disc with its icon */
export function drawHeldItem(g: CanvasRenderingContext2D, x: number, y: number, k: number) {
  const kind = itemOfCode(k);
  if (!kind) return;
  g.save();
  g.fillStyle = 'rgba(10,14,24,0.82)';
  g.beginPath();
  g.arc(x, y, 0.17, 0, TAU);
  g.fill();
  g.strokeStyle = ITEM_INFO[kind].color;
  g.lineWidth = 0.025;
  g.stroke();
  drawItemIcon(g, kind, x, y, 0.22);
  g.restore();
}
