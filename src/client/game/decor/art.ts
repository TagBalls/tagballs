import { BAND_A, type DecorPal } from './pal';
import type { DecorProp, DecorThemeId } from './gen';

type G = CanvasRenderingContext2D;
import { LIVE2 } from './kit2';
const TAU = Math.PI * 2;
/* a color at no opacity (a glow's edge fades out over whatever is under it) */
export const clear = (hex: string) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},0)`;
const rect = (g: G, c: string, x: number, y: number, w: number, h: number) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
const line = (g: G, c: string, w: number, pts: number[]) => {
  g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.stroke();
};
const ell = (g: G, c: string, x: number, y: number, rx: number, ry: number) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); };
export const glow = (g: G, P: DecorPal, x: number, y: number, r: number, k = 1) => {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  gr.addColorStop(0, P.warm);
  gr.addColorStop(1, clear(P.warm));
  g.globalAlpha = P.glowA * k * 2.2;
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  g.globalAlpha = 1;
};
/* a rope hanging between two points (sag in tiles) */
const sagPt = (x0: number, y0: number, x1: number, y1: number, sag: number, t: number): [number, number] => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + Math.sin(Math.PI * t) * sag];
const rope = (g: G, c: string, w: number, x0: number, y0: number, x1: number, y1: number, sag: number) => {
  g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(x0, y0);
  g.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + sag * 2, x1, y1); g.stroke();
};

function lamp(g: G, P: DecorPal, p: DecorProp, T: DecorThemeId) {
  const { x, y } = p;
  if (T === 'cave') {
    /* a miner's lantern on a short post */
    line(g, P.wood, 0.1, [x, y, x, y - 1.3]);
    line(g, P.wood, 0.07, [x, y - 1.25, x + 0.3, y - 1.25]);
    glow(g, P, x + 0.3, y - 0.95, 1.3);
    rect(g, P.ink, x + 0.17, y - 1.12, 0.26, 0.32);
    rect(g, P.warm, x + 0.21, y - 1.06, 0.18, 0.2);
    return;
  }
  const h = 2.5, bend = p.s < 0.5 ? 1 : -1;
  ell(g, P.warm, x, y - 0.02, 0.9, 0.12);
  glow(g, P, x + bend * 0.32, y - h + 0.2, 1.7);
  line(g, P.ink, 0.1, [x, y, x, y - h + 0.2]);
  rect(g, P.ink, x - 0.14, y - 0.18, 0.28, 0.18);
  g.strokeStyle = P.ink; g.lineWidth = 0.07; g.beginPath(); g.moveTo(x, y - h + 0.25); g.quadraticCurveTo(x, y - h, x + bend * 0.32, y - h + 0.05); g.stroke();
  g.fillStyle = P.ink; g.beginPath(); g.moveTo(x + bend * 0.32 - 0.18, y - h + 0.24); g.lineTo(x + bend * 0.32 + 0.18, y - h + 0.24); g.lineTo(x + bend * 0.32 + 0.1, y - h + 0.06); g.lineTo(x + bend * 0.32 - 0.1, y - h + 0.06); g.fill();
  ell(g, P.warm, x + bend * 0.32, y - h + 0.27, 0.1, 0.05);
}

export function staticProp(g: G, P: DecorPal, p: DecorProp, T: DecorThemeId, moving: boolean) {
  const { x, y, w, h, s } = p;
  switch (p.k) {
    case 'lamp': return lamp(g, P, p, T);
    case 'bench': {
      const l = x - w / 2 + 0.15, r = x + w / 2 - 0.15;
      rect(g, P.wood, l, y - 0.45, r - l, 0.09);
      rect(g, P.wood, l, y - 0.72, r - l, 0.07);
      line(g, P.ink, 0.07, [l + 0.12, y, l + 0.12, y - 0.8, r - 0.12, y - 0.8, r - 0.12, y]);
      return;
    }
    case 'chair': {
      const d = s < 0.5 ? 1 : -1;
      rect(g, P.wood, x - 0.25, y - 0.46, 0.5, 0.07);
      line(g, P.wood, 0.06, [x - 0.2 * d, y, x - 0.2 * d, y - 0.95]);
      line(g, P.wood, 0.06, [x + 0.2 * d, y, x + 0.2 * d, y - 0.45]);
      return;
    }
    case 'sign': {
      line(g, P.wood, 0.08, [x, y, x, y - 1.5]);
      const d = s < 0.5 ? 1 : -1;
      g.fillStyle = P.cloth; g.beginPath(); g.moveTo(x - 0.35 * d, y - 1.45); g.lineTo(x + 0.35 * d, y - 1.45); g.lineTo(x + 0.5 * d, y - 1.27); g.lineTo(x + 0.35 * d, y - 1.1); g.lineTo(x - 0.35 * d, y - 1.1); g.fill();
      line(g, P.ink, 0.03, [x - 0.22 * d, y - 1.3, x + 0.22 * d, y - 1.3]);
      return;
    }
    case 'fence': case 'railing': {
      const l = x - w / 2 + 0.05, r = x + w / 2 - 0.05, top = y - (p.k === 'fence' ? 0.75 : 0.65);
      const c = p.k === 'fence' ? P.wood : P.metal;
      line(g, c, 0.05, [l, top + 0.1, r, top + 0.1]);
      if (p.k === 'fence') line(g, c, 0.05, [l, y - 0.3, r, y - 0.3]);
      for (let k = l + 0.05; k <= r; k += p.k === 'fence' ? 0.3 : 0.45) line(g, c, p.k === 'fence' ? 0.08 : 0.04, [k, y, k, top]);
      return;
    }
    case 'crate': {
      const z = 0.55 + s * 0.15;
      rect(g, P.wood, x - z / 2, y - z, z, z);
      g.strokeStyle = P.ink; g.lineWidth = 0.04; g.strokeRect(x - z / 2 + 0.04, y - z + 0.04, z - 0.08, z - 0.08);
      line(g, P.ink, 0.04, [x - z / 2 + 0.06, y - 0.06, x + z / 2 - 0.06, y - z + 0.06]);
      return;
    }
    case 'barrel': {
      const bw = 0.48, bh = 0.68;
      g.fillStyle = P.wood; g.beginPath(); g.ellipse(x, y - bh / 2, bw / 2, bh / 2, 0, 0, TAU); g.fill();
      rect(g, P.wood, x - bw / 2 + 0.02, y - bh + 0.08, bw - 0.04, bh - 0.16);
      line(g, P.metal, 0.04, [x - bw / 2 + 0.02, y - 0.18, x + bw / 2 - 0.02, y - 0.18]);
      line(g, P.metal, 0.04, [x - bw / 2 + 0.02, y - bh + 0.18, x + bw / 2 - 0.02, y - bh + 0.18]);
      return;
    }
    case 'pot': {
      g.fillStyle = P.stone; g.beginPath(); g.moveTo(x - 0.24, y - 0.42); g.lineTo(x + 0.24, y - 0.42); g.lineTo(x + 0.17, y); g.lineTo(x - 0.17, y); g.fill();
      for (let k = 0; k < 5; k++) { const a = -Math.PI / 2 + (k - 2) * 0.5; ell(g, k % 2 ? P.leaf : P.leaf2, x + Math.cos(a) * 0.22, y - 0.55 + Math.sin(a) * 0.24, 0.13, 0.08); }
      return;
    }
    case 'grass': {
      for (let k = 0; k < 4; k++) { const bx = x - 0.3 + k * 0.2 + s * 0.05, hh = 0.18 + ((s * 7 + k * 0.37) % 1) * 0.2; line(g, k % 2 ? P.leaf : P.leaf2, 0.04, [bx, y, bx + (k - 1.5) * 0.04, y - hh]); }
      return;
    }
    case 'flower': {
      line(g, P.leaf, 0.035, [x, y, x + 0.03, y - 0.42]);
      for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU + s; ell(g, P.bloom, x + 0.03 + Math.cos(a) * 0.08, y - 0.45 + Math.sin(a) * 0.08, 0.06, 0.06); }
      ell(g, P.warm, x + 0.03, y - 0.45, 0.04, 0.04);
      return;
    }
    case 'puddle': { g.globalAlpha = 0.6; ell(g, P.hi, x, y - 0.03, 0.55 + s * 0.3, 0.05); g.globalAlpha = 1; return; }
    case 'door': {
      rect(g, P.ink, x - 0.42, y - 1.85, 0.84, 1.85);
      rect(g, P.wood, x - 0.34, y - 1.77, 0.68, 1.77);
      rect(g, P.warm, x - 0.18, y - 1.6, 0.36, 0.3);
      ell(g, P.ink, x + (s < 0.5 ? 0.22 : -0.22), y - 0.9, 0.04, 0.04);
      return;
    }
    case 'mushroom': {
      const z = 0.6 + s * 0.5;
      rect(g, P.cloth, x - 0.05 * z, y - 0.35 * z, 0.1 * z, 0.35 * z);
      g.fillStyle = s < 0.5 ? P.bloom : P.stone; g.beginPath(); g.ellipse(x, y - 0.35 * z, 0.26 * z, 0.18 * z, 0, Math.PI, TAU); g.fill();
      return;
    }
    case 'stalagmite': {
      /* (a rounded tip: never a spike) */
      const z = 0.5 + s * 0.6;
      g.fillStyle = P.far2; g.beginPath(); g.moveTo(x - 0.28 * z, y); g.quadraticCurveTo(x - 0.05, y - 0.7 * z, x - 0.06 * z, y - 0.84 * z); g.quadraticCurveTo(x, y - 0.92 * z, x + 0.06 * z, y - 0.84 * z); g.quadraticCurveTo(x + 0.05, y - 0.7 * z, x + 0.28 * z, y); g.fill();
      return;
    }
    case 'stalactite': {
      /* rounded lumps of rock under the ceiling, with a drip: blunt, so never read as spikes */
      const z = Math.min(0.55, Math.max(0.3, h * 0.5));
      ell(g, P.far2, x - 0.18, y, 0.26, z * 0.55);
      ell(g, P.far2, x + 0.14, y, 0.22, z);
      ell(g, P.far2, x + 0.14, y + z + 0.12, 0.045, 0.06);
      return;
    }
    case 'crystal': {
      g.globalAlpha = 0.85;
      for (let k = 0; k < 3; k++) {
        const a = (k - 1) * 0.45 + (s - 0.5) * 0.3, len = 0.32 + ((s * 5 + k) % 1) * 0.3;
        g.fillStyle = k === 1 ? P.hi : P.stone;
        g.beginPath(); g.moveTo(x - 0.06, y); g.lineTo(x + Math.sin(a) * len - 0.04, y - Math.cos(a) * len); g.lineTo(x + Math.sin(a) * (len + 0.08), y - Math.cos(a) * (len + 0.08)); g.lineTo(x + 0.06, y); g.fill();
      }
      g.globalAlpha = 1;
      return;
    }
    case 'scaffold': {
      const l = x - 0.6, r = x + 0.6;
      line(g, P.metal, 0.05, [l, y, l, y - h]);
      line(g, P.metal, 0.05, [r, y, r, y - h]);
      for (let k = 0; k + 1.5 <= h; k += 1.5) {
        line(g, P.metal, 0.03, [l, y - k, r, y - k - 1.5]);
        rect(g, P.wood, l - 0.05, y - k - 1.5, 1.3, 0.07);
      }
      return;
    }
    case 'shelf': {
      const l = x - w / 2 + 0.1, r = x + w / 2 - 0.1;
      rect(g, P.wood, l, y - h, r - l, h);
      rect(g, P.base, l + 0.07, y - h + 0.07, r - l - 0.14, h - 0.14);
      for (let row = 0; row < 3; row++) {
        const by = y - h + 0.07 + ((h - 0.14) / 3) * (row + 1);
        rect(g, P.wood, l, by - 0.05, r - l, 0.06);
        for (let bx = l + 0.1; bx < r - 0.12; bx += 0.12) {
          const hh = 0.32 + ((bx * 13.7 + row * 3.1 + s * 9) % 1) * 0.22;
          rect(g, [P.cloth, P.stone, P.leaf, P.wood][Math.floor((bx * 7 + row) % 4)], bx, by - 0.05 - hh, 0.09, hh);
        }
      }
      return;
    }
    case 'vine': case 'ivy': {
      const len = moving && p.k === 'vine' ? h * 0.6 : h;
      vineStrand(g, P, x, y, len, s, 0, p.k === 'ivy');
      return;
    }
    case 'lantern': if (!moving) hanging(g, P, x, y, 0); return;
    case 'banner': {
      line(g, P.ink, 0.04, [x - 0.4, y + 0.12, x + 0.4, y + 0.12]);
      g.fillStyle = P.cloth; g.beginPath(); g.moveTo(x - 0.32, y + 0.12); g.lineTo(x + 0.32, y + 0.12); g.lineTo(x + 0.32, y + 1.4); g.lineTo(x, y + 1.2); g.lineTo(x - 0.32, y + 1.4); g.fill();
      ell(g, P.base, x, y + 0.55, 0.13, 0.13);
      return;
    }
    case 'bunting': {
      const x1 = p.x2!, y1 = p.y2!, sag = 0.45;
      rope(g, P.ink, 0.03, x, y, x1, y1, sag);
      const n = Math.max(2, Math.floor((x1 - x) / 0.6));
      const cols = [P.cloth, P.bloom, P.leaf2];
      for (let k = 1; k < n; k++) {
        const [fx, fy] = sagPt(x, y, x1, y1, sag, k / n);
        /* square cloth flags (a pointed pennant reads as a spike) */
        rect(g, cols[k % 3], fx - 0.13, fy, 0.26, 0.28);
      }
      return;
    }
    case 'cable': rope(g, P.ink, 0.035, x, y, p.x2!, p.y2!, 0.35); return;
    case 'bird': if (!moving) bird(g, P, x, y, s < 0.5 ? 1 : -1, 0); return;
    case 'pipe': {
      const x1 = p.x2!, y1 = p.y2!;
      line(g, P.metal, 0.22, [x, y, x1, y1]);
      line(g, P.hi, 0.04, x === x1 ? [x - 0.06, y, x1 - 0.06, y1] : [x, y - 0.06, x1, y1 - 0.06]);
      const L = Math.hypot(x1 - x, y1 - y);
      for (let k = 0.8; k < L; k += 1.8) { const t = k / L; rect(g, P.ink, x + (x1 - x) * t - 0.15, y + (y1 - y) * t - 0.15, 0.3, 0.3); }
      return;
    }
    case 'vent': {
      rect(g, P.metal, x - 0.45, y - 0.3, 0.9, 0.6);
      for (let k = 0; k < 4; k++) rect(g, P.ink, x - 0.37, y - 0.22 + k * 0.13, 0.74, 0.05);
      return;
    }
    case 'window': {
      const ww = 1.1, wh = 1.4;
      rect(g, P.ink, x - ww / 2 - 0.06, y - wh / 2 - 0.06, ww + 0.12, wh + 0.12);
      const lit = s < (P.light ? 0.3 : 0.65);
      rect(g, lit ? P.warm : P.far, x - ww / 2, y - wh / 2, ww, wh);
      if (lit) glow(g, P, x, y, 1.2, 0.6);
      line(g, P.ink, 0.06, [x, y - wh / 2, x, y + wh / 2]);
      line(g, P.ink, 0.06, [x - ww / 2, y, x + ww / 2, y]);
      rect(g, P.ink, x - ww / 2 - 0.12, y + wh / 2 + 0.02, ww + 0.24, 0.08);
      return;
    }
    case 'frame': {
      rect(g, P.wood, x - 0.55, y - 0.4, 1.1, 0.8);
      rect(g, P.far, x - 0.45, y - 0.3, 0.9, 0.6);
      g.fillStyle = P.far2; g.beginPath(); g.moveTo(x - 0.45, y + 0.3); g.lineTo(x - 0.1, y - 0.05); g.lineTo(x + 0.12, y + 0.12); g.lineTo(x + 0.3, y - 0.02); g.lineTo(x + 0.45, y + 0.3); g.fill();
      return;
    }
    case 'awning': {
      const l = x - 0.75, r = x + 0.75;
      for (let k = 0; k < 6; k++) {
        g.fillStyle = k % 2 ? P.cloth : P.base;
        const a = l + (k / 6) * (r - l), b = l + ((k + 1) / 6) * (r - l);
        g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.lineTo(b + 0.05, y + 0.4); g.lineTo(a + 0.05, y + 0.4); g.fill();
      }
      return;
    }
    case 'chimney': {
      rect(g, P.stone, x - 0.3, y - 1.5, 0.6, 1.5);
      rect(g, P.ink, x - 0.38, y - 1.62, 0.76, 0.14);
      for (let k = 0; k < 4; k++) line(g, P.ink, 0.02, [x - 0.3, y - 0.35 - k * 0.32, x + 0.3, y - 0.35 - k * 0.32]);
      return;
    }
    case 'tower': {
      const c = P.far2;
      line(g, c, 0.08, [x - 0.8, y, x - 0.65, y - 2]);
      line(g, c, 0.08, [x + 0.8, y, x + 0.65, y - 2]);
      line(g, c, 0.04, [x - 0.75, y - 0.3, x + 0.7, y - 1.7, x - 0.7, y - 1.7, x + 0.75, y - 0.3]);
      g.fillStyle = c; g.beginPath(); g.moveTo(x - 0.9, y - 2); g.lineTo(x + 0.9, y - 2); g.lineTo(x + 0.9, y - 3.1); g.lineTo(x, y - 3.5); g.lineTo(x - 0.9, y - 3.1); g.fill();
      line(g, P.far, 0.04, [x - 0.9, y - 2.5, x + 0.9, y - 2.5]);
      return;
    }
    case 'cloud': {
      g.globalAlpha = P.light ? 0.75 : 0.25;
      const c = P.hi;
      for (let k = 0; k < 4; k++) ell(g, c, x - w / 2 + 0.5 + (k / 3) * (w - 1), y + (k % 2 ? 0.05 : -0.12), 0.45 + ((s * 3 + k) % 1) * 0.35, 0.3 + (k % 2) * 0.1);
      g.globalAlpha = 1;
      return;
    }
    case 'star': if (!P.light) { g.globalAlpha = 0.35 + s * 0.4; ell(g, P.hi, x, y, 0.035 + s * 0.03, 0.035 + s * 0.03); g.globalAlpha = 1; } return;
    case 'moon': {
      ell(g, P.light ? P.hi : P.warm, x, y, 0.7, 0.7);
      ell(g, P.base, x + 0.28, y - 0.15, 0.6, 0.6);
      return;
    }
    default: return;
  }
}

function vineStrand(g: G, P: DecorPal, x: number, y: number, len: number, s: number, sway: number, ivy: boolean) {
  const n = Math.max(2, Math.round(len / 0.3));
  let px = x, py = y;
  g.strokeStyle = P.leaf; g.lineWidth = 0.05; g.beginPath(); g.moveTo(px, py);
  const pts: [number, number][] = [];
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    px = x + (Math.sin(t * 5 + s * 7) - Math.sin(s * 7)) * 0.09 + sway * t * t * len; py = y + t * len;
    g.lineTo(px, py);
    pts.push([px, py]);
  }
  g.stroke();
  for (let k = 0; k < pts.length; k++) {
    const [lx, ly] = pts[k], d = k % 2 ? 1 : -1;
    ell(g, k % 3 ? P.leaf : P.leaf2, lx + d * 0.1, ly - 0.03, ivy ? 0.12 : 0.09, ivy ? 0.09 : 0.06);
  }
}
function hanging(g: G, P: DecorPal, x: number, y: number, a: number) {
  const L = 0.9, bx = x + Math.sin(a) * L, by = y + Math.cos(a) * L;
  line(g, P.ink, 0.03, [x, y, bx, by]);
  glow(g, P, bx, by + 0.22, 1.1, 0.8);
  rect(g, P.ink, bx - 0.16, by, 0.32, 0.06);
  rect(g, P.warm, bx - 0.12, by + 0.06, 0.24, 0.32);
  rect(g, P.ink, bx - 0.16, by + 0.38, 0.32, 0.06);
}
function bird(g: G, P: DecorPal, x: number, y: number, d: number, lift: number) {
  const by = y - 0.14 - lift;
  ell(g, P.ink, x, by, 0.14, 0.1);
  ell(g, P.ink, x + d * 0.12, by - 0.1, 0.07, 0.07);
  g.fillStyle = P.ink; g.beginPath(); g.moveTo(x - d * 0.1, by); g.lineTo(x - d * 0.26, by - 0.05); g.lineTo(x - d * 0.22, by + 0.05); g.fill();
}

/* the far bands: a skyline (city, works) or hills (garden, cave), two bands, only on sky cells (clip) */
export function band(g: G, P: DecorPal, p: DecorProp, rx0: number, rx1: number) {
  /* (its own span of open sky: from p.x to p.x2, the band's height over the horizon) */
  const x0 = Math.max(rx0, p.x), x1 = Math.min(rx1, p.x2!);
  if (x1 <= x0) return;
  g.save();
  g.beginPath(); g.rect(p.x, p.y - p.h, p.x2! - p.x, p.h); g.clip();
  const hz = p.y, city = p.k === 'skyline';
  for (const [c, hMax, seed, step] of [[P.far, p.h, 0.13, 2.2], [P.far2, p.h * 0.55, 0.71, 1.6]] as const) {
    /* faded into the floor over its first and last 4 tiles, so a span's ends never read as an edge */
    const fade = Math.min(4, (p.x2! - p.x) / 3), gr = g.createLinearGradient(p.x, 0, p.x2!, 0), L = p.x2! - p.x;
    gr.addColorStop(0, P.base); gr.addColorStop(fade / L, c); gr.addColorStop(1 - fade / L, c); gr.addColorStop(1, P.base);
    g.fillStyle = gr;
    g.globalAlpha = BAND_A;
    g.beginPath(); g.moveTo(x0 - 1, hz + 1);
    if (city) {
      let x = Math.floor((x0 - 3) / step) * step;
      while (x < x1 + 3) {
        const r = Math.abs(Math.sin(x * 12.9898 + seed * 78.233 + p.s * 10) * 43758.5453) % 1;
        const bw = step * (0.7 + r * 0.9), bh = hMax * (0.25 + r * 0.6);
        g.lineTo(x, hz - bh); g.lineTo(x + bw, hz - bh);
        if (r > 0.7) { g.lineTo(x + bw * 0.5, hz - bh); g.lineTo(x + bw * 0.5, hz - bh - 0.9); g.lineTo(x + bw * 0.55, hz - bh - 0.9); g.lineTo(x + bw * 0.55, hz - bh); }
        x += bw;
      }
    } else for (let x = x0 - 1; x <= x1 + 1; x += 0.5) g.lineTo(x, hz - hMax * (0.35 + 0.25 * Math.sin(x * 0.11 + seed * 9 + p.s * 6) + 0.12 * Math.sin(x * 0.37 + seed * 3)));
    g.lineTo(x1 + 1, hz + 1); g.closePath(); g.fill();
    g.globalAlpha = 1;
  }
  /* a few lit windows in the far city on a dark pack */
  if (city && !P.light) {
    g.globalAlpha = 0.5;
    for (let x = Math.ceil(x0); x < x1; x += 1) {
      const r = Math.abs(Math.sin(x * 4.1 + p.s * 33) * 9973.3) % 1;
      if (r < 0.28) rect(g, P.warm, x + 0.2, hz - 1 - r * 10, 0.16, 0.2);
    }
    g.globalAlpha = 1;
  }
  g.restore();
}

export function drawStaticProps(g: G, P: DecorPal, T: DecorThemeId, props: readonly DecorProp[], inRegion: (p: DecorProp) => boolean, x0: number, x1: number, moving: (p: DecorProp) => boolean) {
  for (const p of props) {
    if (!inRegion(p)) continue;
    if (p.k === 'skyline' || p.k === 'hills') band(g, P, p, x0, x1);
    else staticProp(g, P, p, T, moving(p));
  }
}

/* the moving part of a live prop at time t (seconds): slow, rare and seeded by the prop, so every player sees the same */
export function drawLiveProp(g: G, P: DecorPal, T: DecorThemeId, p: DecorProp, t: number) {
  const { x, y, s } = p;
  switch (p.k) {
    case 'lamp': {
      /* now and then (every 9 to 21 s) a lamp dims for half a second, softly, never off */
      const per = 9 + s * 12, ph = (t + s * per) % per;
      if (ph > 0.5) return;
      const k = Math.sin((ph / 0.5) * Math.PI) * (0.55 + 0.45 * Math.abs(Math.sin(ph * 31)));
      g.globalAlpha = 0.45 * k;
      const hx = T === 'cave' ? x + 0.3 : x + (s < 0.5 ? 1 : -1) * 0.32, hy = T === 'cave' ? y - 0.95 : y - 2.3;
      ell(g, P.base, hx, hy, T === 'cave' ? 0.9 : 1.2, T === 'cave' ? 0.9 : 1.2);
      g.globalAlpha = 1;
      return;
    }
    case 'chimney': {
      for (let k = 0; k < 3; k++) {
        const ph = ((t / 7 + s + k / 3) % 1);
        g.globalAlpha = 0.22 * Math.sin(ph * Math.PI);
        ell(g, P.light ? P.far2 : P.hi, x + ph * 0.9 + Math.sin(ph * 5 + s * 9) * 0.15, y - 1.75 - ph * 2.4, 0.18 + ph * 0.35, 0.15 + ph * 0.28);
      }
      g.globalAlpha = 1;
      return;
    }
    case 'vine': {
      /* the lower part of the strand, from where the still part ends (vineStrand's wobble at its end) */
      vineStrand(g, P, x + (Math.sin(5 + s * 7) - Math.sin(s * 7)) * 0.09, y + p.h * 0.6, p.h * 0.4, s, Math.sin(t * 0.7 + s * 9) * 0.12, false);
      return;
    }
    case 'lantern': hanging(g, P, x, y, Math.sin(t * 0.6 + s * 7) * 0.06); return;
    case 'bird': {
      /* sits, and hops (turning round) once every 8 to 17 s */
      const per = 8 + s * 9, n = Math.floor((t + s * per) / per), ph = (t + s * per) % per;
      const d = ((n + Math.floor(s * 2)) % 2 ? 1 : -1);
      bird(g, P, x, y, d, ph < 0.4 ? Math.sin((ph / 0.4) * Math.PI) * 0.16 : 0);
      return;
    }
    default: LIVE2[p.k]?.(g, P, s, t); return;
  }
}
