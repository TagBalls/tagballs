import { DECOR_Q, type DecorItem } from '../../../shared/mapArt';
import { KIT_BY_ID } from '../../../shared/decorKit';
import { band, clear, glow, staticProp } from './art';
import type { DecorProp, DecorThemeId } from './gen';
import type { DecorPal } from './pal';
import { KIT_DRAW2 } from './kit2';

type G = CanvasRenderingContext2D;
/* (mark: paint on the floor, light on a dark pack and dark on a light one) */
type M = 'ink' | 'far' | 'far2' | 'hi' | 'warm' | 'wood' | 'leaf' | 'leaf2' | 'stone' | 'metal' | 'bloom' | 'cloth' | 'base' | 'mark';
const TAU = Math.PI * 2, PI = Math.PI;

/* the drawing words a prop is written in (tile units, a material name for each color) */
export class Pen {
  constructor(public g: G, public P: DecorPal) {}
  c(m: M) { return m === 'mark' ? (this.P.light ? this.P.ink : this.P.hi) : (this.P[m] as string); }
  r(m: M, x: number, y: number, w: number, h: number) { this.g.fillStyle = this.c(m); this.g.fillRect(x, y, w, h); }
  rr(m: M, x: number, y: number, w: number, h: number, rad: number) { const g = this.g; g.fillStyle = this.c(m); g.beginPath(); g.roundRect(x, y, w, h, Math.min(rad, w / 2, h / 2)); g.fill(); }
  e(m: M, x: number, y: number, rx: number, ry: number, rot = 0) { const g = this.g; g.fillStyle = this.c(m); g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); g.fill(); }
  /* the top half of an ellipse standing on y */
  dome(m: M, x: number, y: number, rx: number, ry: number) { const g = this.g; g.fillStyle = this.c(m); g.beginPath(); g.ellipse(x, y, rx, ry, 0, PI, TAU); g.closePath(); g.fill(); }
  ring(m: M, lw: number, x: number, y: number, rx: number, ry: number) { const g = this.g; g.strokeStyle = this.c(m); g.lineWidth = lw; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.stroke(); }
  arc(m: M, lw: number, x: number, y: number, r: number, a0: number, a1: number) { const g = this.g; g.strokeStyle = this.c(m); g.lineWidth = lw; g.beginPath(); g.arc(x, y, r, a0, a1); g.stroke(); }
  pie(m: M, x: number, y: number, rx: number, ry: number, a0: number, a1: number) { const g = this.g; g.fillStyle = this.c(m); g.beginPath(); g.moveTo(x, y); g.ellipse(x, y, rx, ry, 0, a0, a1); g.closePath(); g.fill(); }
  l(m: M, lw: number, ...pts: number[]) { const g = this.g; g.strokeStyle = this.c(m); g.lineWidth = lw; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.stroke(); g.lineCap = 'butt'; g.lineJoin = 'miter'; }
  q(m: M, lw: number, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number) { const g = this.g; g.strokeStyle = this.c(m); g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke(); g.lineCap = 'butt'; }
  p(m: M, ...pts: number[]) { const g = this.g; g.fillStyle = this.c(m); g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); g.fill(); }
  sr(m: M, lw: number, x: number, y: number, w: number, h: number) { const g = this.g; g.strokeStyle = this.c(m); g.lineWidth = lw; g.strokeRect(x, y, w, h); }
  /* a rounded mound from x0 to x1 standing on y, h tall (tree tiers, drifts: never a point) */
  mound(m: M, x0: number, x1: number, y: number, h: number) { const g = this.g; g.fillStyle = this.c(m); g.beginPath(); g.moveTo(x0, y); g.bezierCurveTo(x0 + (x1 - x0) * 0.2, y - h * 1.1, x1 - (x1 - x0) * 0.2, y - h * 1.1, x1, y); g.closePath(); g.fill(); }
  /* an arch: a block w x h standing on 0 with a round-topped opening iw x ih */
  arch(m: M, w: number, h: number, iw: number, ih: number, round = true) {
    const g = this.g, hw = w / 2, iw2 = iw / 2, top = round ? Math.min(hw, h * 0.45) : 0, itop = Math.min(iw2, ih * 0.6);
    g.fillStyle = this.c(m); g.beginPath();
    g.moveTo(-hw, 0); g.lineTo(-hw, -h + top);
    if (round) g.ellipse(0, -h + top, hw, top, 0, PI, TAU); else g.lineTo(hw, -h);
    g.lineTo(hw, 0); g.lineTo(iw2, 0); g.lineTo(iw2, -ih + itop); g.ellipse(0, -ih + itop, iw2, itop, 0, 0, PI, true); g.lineTo(-iw2, 0); g.closePath(); g.fill();
  }
  a(k: number) { this.g.globalAlpha = k; }
  glow(x: number, y: number, r: number, k = 1) { glow(this.g, this.P, x, y, r, k); }
  /* a soft cloud of one color (nebulae, pools of light) */
  haze(m: M, x: number, y: number, r: number, k: number) {
    const g = this.g, c = this.c(m), gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, c); gr.addColorStop(1, clear(c));
    g.globalAlpha = k; g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); g.globalAlpha = 1;
  }
  /* words, centred on x, y, at most size tall and maxW wide (drawn at 20 px and scaled: tiny font sizes round badly) */
  t(m: M, text: string, x: number, y: number, size: number, maxW = 9) {
    const g = this.g;
    g.save(); g.font = 'bold 20px system-ui, sans-serif';
    const w = g.measureText(text).width || 1, k = Math.min(size / 20, maxW / w);
    g.translate(x, y); g.scale(k, k); g.fillStyle = this.c(m); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 0, 1);
    g.restore();
  }
}
/* a stable 0 to 1 for a prop's small variations (by index) */
const h1 = (i: number) => Math.abs(Math.sin(i * 12.9898 + 4.1414) * 43758.5453) % 1;

type Draw = (D: Pen, text: string) => void;
const KIT_DRAW: Record<string, Draw> = {
  ...KIT_DRAW2,
  /* ---- city ---- */
  building: (D) => { D.r('far2', -2, -6, 4, 6); D.r('ink', -2.1, -6.1, 4.2, 0.2); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) D.r((i * 3 + j) % 4 ? 'far' : 'warm', -1.55 + j * 1.15, -5.4 + i * 1.15, 0.8, 0.75); D.r('ink', -0.45, -1.3, 0.9, 1.3); D.r('ink', -2, -0.15, 4, 0.15); },
  shop: (D) => { D.r('stone', -1.5, -2.2, 3, 2.2); for (let k = 0; k < 6; k++) D.p(k % 2 ? 'cloth' : 'base', -1.5 + k * 0.5, -2.6, -1 + k * 0.5, -2.6, -0.95 + k * 0.5, -2.15, -1.45 + k * 0.5, -2.15); D.r('warm', -1.3, -1.75, 1.5, 1.05); D.l('ink', 0.05, -0.55, -1.75, -0.55, -0.7); D.r('wood', 0.5, -1.75, 0.75, 1.75); D.e('ink', 0.65, -0.85, 0.04, 0.04); },
  hydrant: (D) => { D.rr('metal', -0.17, -0.62, 0.34, 0.62, 0.06); D.e('metal', 0, -0.62, 0.17, 0.13); D.r('metal', -0.25, -0.44, 0.5, 0.13); D.r('ink', -0.22, -0.06, 0.44, 0.06); D.e('ink', 0, -0.37, 0.05, 0.05); },
  bin: (D) => { D.p('metal', -0.26, -0.75, 0.26, -0.75, 0.21, 0, -0.21, 0); D.r('ink', -0.3, -0.85, 0.6, 0.1); D.l('ink', 0.025, -0.09, -0.65, -0.08, -0.1); D.l('ink', 0.025, 0.09, -0.65, 0.08, -0.1); },
  busstop: (D) => { D.l('ink', 0.07, -1, 0, -1, -2.1); D.l('ink', 0.07, 1, 0, 1, -2.1); D.r('ink', -1.1, -2.2, 2.2, 0.13); D.a(0.35); D.r('hi', -0.92, -2.02, 0.95, 1.5); D.a(1); D.r('wood', 0.05, -0.52, 0.85, 0.08); D.l('ink', 0.04, 0.15, -0.45, 0.15, 0); D.l('ink', 0.04, 0.8, -0.45, 0.8, 0); },
  car: (D) => { D.p('cloth', -1.5, -0.28, -1.45, -0.65, -0.85, -0.72, -0.45, -1.15, 0.6, -1.15, 1.0, -0.72, 1.45, -0.64, 1.5, -0.28); D.p('far', -0.38, -0.76, -0.2, -1.05, 0.12, -1.05, 0.12, -0.76); D.p('far', 0.28, -0.76, 0.28, -1.05, 0.55, -1.05, 0.82, -0.76); for (const x of [-0.85, 0.85]) { D.e('ink', x, -0.24, 0.24, 0.24); D.e('metal', x, -0.24, 0.1, 0.1); } },
  mailbox: (D) => { D.r('wood', -0.05, -0.75, 0.1, 0.75); D.rr('metal', -0.28, -1.15, 0.56, 0.42, 0.18); D.r('ink', -0.18, -0.98, 0.36, 0.04); },
  /* ---- garden ---- */
  oak: (D) => { D.p('wood', -0.2, 0, -0.12, -1.6, 0.12, -1.6, 0.2, 0); D.l('wood', 0.08, 0, -1.4, -0.5, -2.1); D.l('wood', 0.08, 0, -1.5, 0.55, -2.2); D.e('leaf', 0, -2.45, 1.25, 0.95); D.e('leaf', -0.75, -2.1, 0.72, 0.58); D.e('leaf', 0.8, -2.15, 0.68, 0.58); D.e('leaf2', -0.3, -2.85, 0.7, 0.52); D.e('leaf2', 0.45, -2.6, 0.55, 0.45); },
  pine: (D) => { D.r('wood', -0.08, -0.5, 0.16, 0.5); for (let i = 0; i < 3; i++) D.mound(i % 2 ? 'leaf2' : 'leaf', -0.8 + i * 0.17, 0.8 - i * 0.17, -0.4 - i * 0.75, 1.05); },
  bush: (D) => { D.e('leaf', -0.4, -0.36, 0.4, 0.34); D.e('leaf', 0.36, -0.35, 0.42, 0.34); D.e('leaf2', 0, -0.52, 0.45, 0.36); },
  hedge: (D) => { D.rr('leaf', -1, -0.95, 2, 0.95, 0.3); for (let k = 0; k < 6; k++) D.e('leaf2', -0.75 + k * 0.3, -0.55 - h1(k) * 0.25, 0.1, 0.08); },
  tuft: (D) => { D.l('leaf', 0.035, -0.12, 0, -0.17, -0.2); D.l('leaf2', 0.035, 0, 0, 0.02, -0.24); D.l('leaf', 0.035, 0.12, 0, 0.17, -0.19); },
  pebble: (D) => { D.e('stone', 0, -0.07, 0.17, 0.07); D.a(0.5); D.e('hi', -0.05, -0.1, 0.06, 0.02); D.a(1); },
  log: (D) => { D.rr('wood', -0.7, -0.45, 1.4, 0.45, 0.2); D.e('cloth', 0.5, -0.225, 0.17, 0.21); D.ring('ink', 0.02, 0.5, -0.225, 0.08, 0.1); },
  stump: (D) => { D.p('wood', -0.36, 0, -0.28, -0.42, 0.28, -0.42, 0.36, 0); D.e('cloth', 0, -0.42, 0.28, 0.07); D.ring('ink', 0.015, 0, -0.42, 0.14, 0.035); },
  well: (D) => { D.r('stone', -0.75, -0.7, 1.5, 0.7); D.l('far2', 0.025, -0.75, -0.35, 0.75, -0.35); D.l('wood', 0.08, -0.6, -0.7, -0.6, -1.5); D.l('wood', 0.08, 0.6, -0.7, 0.6, -1.5); D.p('wood', -0.85, -1.48, 0, -1.8, 0.85, -1.48); D.l('ink', 0.02, 0, -1.48, 0, -1.08); D.r('metal', -0.1, -1.08, 0.2, 0.18); },
  sunflower: (D) => { D.l('leaf', 0.05, 0, 0, 0.02, -1.4); D.e('leaf2', -0.15, -0.6, 0.15, 0.06, -0.3); D.e('leaf2', 0.17, -0.9, 0.15, 0.06, 0.3); for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU; D.e('bloom', Math.cos(a) * 0.18, -1.5 + Math.sin(a) * 0.18, 0.08, 0.08); } D.e('wood', 0, -1.5, 0.13, 0.13); },
  trellis: (D) => { D.l('wood', 0.08, -0.7, 0, -0.7, -1.4); D.l('wood', 0.08, 0.7, 0, 0.7, -1.4); D.arc('wood', 0.08, 0, -1.4, 0.7, PI, TAU); for (let k = 0; k < 9; k++) { const a = PI + (k / 8) * PI; D.e(k % 2 ? 'leaf' : 'leaf2', Math.cos(a) * 0.7, -1.4 + Math.sin(a) * 0.7, 0.13, 0.09, a); } for (const [x, y] of [[-0.7, -0.5], [0.7, -0.9], [-0.7, -1.1], [0.7, -0.3]]) D.e('leaf', x, y, 0.13, 0.09); D.e('bloom', -0.45, -1.95, 0.06, 0.06); D.e('bloom', 0.5, -1.85, 0.06, 0.06); },
  /* ---- cave ---- */
  cavearch: (D) => { D.arch('far2', 6, 4, 3.4, 2.6); for (const [x, y, r] of [[-2.4, -0.5, 0.5], [2.5, -0.8, 0.45], [-2.2, -2.6, 0.4], [2.1, -2.9, 0.35], [0, -3.6, 0.3]]) D.e('far', x, y, r, r * 0.7); },
  rock: (D) => { D.e('stone', 0, -0.3, 0.58, 0.3); D.e('stone', -0.22, -0.4, 0.32, 0.26); D.a(0.4); D.e('hi', -0.2, -0.52, 0.15, 0.05); D.a(1); },
  boulder: (D) => { D.e('stone', 0, -0.65, 0.98, 0.65); D.a(0.35); D.e('ink', 0.35, -0.42, 0.5, 0.3); D.e('hi', -0.35, -1.0, 0.3, 0.1); D.a(1); },
  minecart: (D) => { D.p('metal', -0.7, -0.95, 0.7, -0.95, 0.55, -0.25, -0.55, -0.25); D.r('ink', -0.72, -0.98, 1.44, 0.08); D.e('stone', -0.2, -0.98, 0.22, 0.11); D.e('stone', 0.2, -0.98, 0.2, 0.09); for (const x of [-0.4, 0.4]) D.e('ink', x, -0.14, 0.13, 0.13); },
  rails: (D) => { D.l('metal', 0.05, -1.5, -0.25, 1.5, -0.25); for (let i = 0; i < 8; i++) D.r('wood', -1.45 + i * 0.4, -0.2, 0.12, 0.2); },
  torch: (D) => { D.r('wood', -0.04, -0.75, 0.08, 0.75); D.glow(0, -0.9, 1.1, 0.8); D.e('warm', 0, -0.88, 0.1, 0.15); D.e('hi', 0, -0.85, 0.05, 0.07); },
  roots: (D) => { for (let i = 0; i < 5; i++) { const x = -0.55 + i * 0.27, len = 0.8 + h1(i) * 0.75; D.q('wood', 0.05 - i * 0.004, x, 0, x + (h1(i + 9) - 0.5) * 0.5, len * 0.5, x + (h1(i + 3) - 0.5) * 0.3, len); } },
  geode: (D) => { D.e('stone', 0, 0, 0.4, 0.35); D.e('far2', 0, 0.02, 0.28, 0.23); D.e('bloom', 0, 0.04, 0.17, 0.13); D.a(0.6); D.e('hi', -0.06, -0.02, 0.06, 0.05); D.a(1); },
  /* ---- works ---- */
  gear: (D) => { const g = D.g; for (let k = 0; k < 8; k++) { g.save(); g.rotate((k * PI) / 4); D.r('metal', -0.12, -0.7, 0.24, 0.25); g.restore(); } D.e('metal', 0, 0, 0.52, 0.52); D.ring('ink', 0.03, 0, 0, 0.36, 0.36); D.e('ink', 0, 0, 0.16, 0.16); },
  girder: (D) => { D.r('metal', -2, -0.3, 4, 0.08); D.r('metal', -2, 0.22, 4, 0.08); const z: number[] = []; for (let x = -2, k = 0; x <= 2.01; x += 0.5, k++) z.push(x, k % 2 ? 0.22 : -0.22); D.l('metal', 0.05, ...z); },
  crane: (D) => { D.l('far2', 0.07, -1.9, 0, -1.9, -5.6); D.l('far2', 0.07, -1.3, 0, -1.3, -5.6); for (let y = 0; y > -5.4; y -= 0.6) D.l('far2', 0.03, -1.9, y, -1.3, y - 0.6); D.r('far2', -2.5, -5.75, 5, 0.18); D.l('far2', 0.03, -1.6, -5.75, -1.6, -6, 2.4, -5.75); D.r('ink', -2.2, -5.3, 0.9, 0.55); D.l('ink', 0.02, 2.0, -5.6, 2.0, -3.6); D.arc('metal', 0.06, 2.0, -3.45, 0.15, 0, PI); D.r('stone', -2.5, -5.55, 0.55, 0.4); },
  tank: (D) => { D.r('metal', -1, -2, 2, 2); D.e('metal', 0, -2, 1, 0.2); D.a(0.5); D.ring('hi', 0.03, 0, -2, 0.9, 0.15); D.a(1); D.l('ink', 0.04, -1, -1.3, 1, -1.3); D.l('ink', 0.04, -1, -0.6, 1, -0.6); D.l('ink', 0.03, 0.7, 0, 0.7, -2); D.l('ink', 0.03, 0.9, 0, 0.9, -2); for (let y = -0.2; y > -2; y -= 0.3) D.l('ink', 0.02, 0.7, y, 0.9, y); },
  bolt: (D) => { const pts: number[] = []; for (let k = 0; k < 6; k++) pts.push(Math.cos((k * PI) / 3) * 0.11, Math.sin((k * PI) / 3) * 0.11); D.p('metal', ...pts); D.e('ink', 0, 0, 0.04, 0.04); },
  hook: (D) => { D.l('ink', 0.04, 0, 0, 0, 1.5); D.r('metal', -0.08, 1.45, 0.16, 0.12); D.arc('metal', 0.08, 0, 1.75, 0.18, -0.2, PI); },
  stack: (D) => { D.p('far2', -0.6, 0, -0.4, -5, 0.4, -5, 0.6, 0); D.r('far', -0.45, -4.6, 0.9, 0.18); D.r('far', -0.49, -3.6, 0.98, 0.18); D.r('ink', -0.45, -5, 0.9, 0.1); },
  ladder: (D) => { D.l('wood', 0.06, -0.35, 0, -0.35, -3); D.l('wood', 0.06, 0.35, 0, 0.35, -3); for (let i = 0; i < 7; i++) D.l('wood', 0.05, -0.35, -0.3 - i * 0.42, 0.35, -0.3 - i * 0.42); },
  pallet: (D) => { D.r('wood', -0.65, -0.35, 1.3, 0.08); D.r('wood', -0.65, -0.08, 1.3, 0.08); for (const x of [-0.6, -0.1, 0.4]) D.r('ink', x, -0.27, 0.2, 0.19); },
  /* ---- hall ---- */
  column: (D) => { D.r('stone', -0.45, -0.25, 0.9, 0.25); D.r('stone', -0.32, -3.72, 0.64, 3.5); for (const x of [-0.15, 0, 0.15]) D.l('far', 0.03, x, -3.6, x, -0.35); D.r('stone', -0.45, -4, 0.9, 0.3); },
  statue: (D) => { D.r('stone', -0.6, -0.8, 1.2, 0.8); D.r('far', -0.5, -0.7, 1, 0.6); D.p('stone', -0.3, -0.8, -0.25, -1.9, 0.25, -1.9, 0.3, -0.8); D.l('stone', 0.1, -0.25, -1.8, -0.45, -1.3); D.l('stone', 0.1, 0.25, -1.8, 0.4, -2.45); D.e('stone', 0, -2.15, 0.2, 0.22); },
  clock: (D) => { D.e('wood', 0, 0, 0.5, 0.5); D.e('base', 0, 0, 0.42, 0.42); for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU; D.l('ink', 0.03, Math.cos(a) * 0.32, Math.sin(a) * 0.32, Math.cos(a) * 0.38, Math.sin(a) * 0.38); } D.l('ink', 0.05, 0, 0, 0, -0.28); D.l('ink', 0.05, 0, 0, 0.2, 0.05); },
  chandelier: (D) => { D.l('ink', 0.03, 0, 0, 0, 0.9); D.q('metal', 0.06, -0.9, 0.9, 0, 1.3, 0.9, 0.9); for (let i = 0; i < 5; i++) { const x = -0.9 + i * 0.45, t = i / 4, y = 0.9 + 0.8 * t * (1 - t); D.glow(x, y - 0.32, 0.5, 0.5); D.r('cloth', x - 0.04, y - 0.25, 0.08, 0.25); D.e('warm', x, y - 0.31, 0.04, 0.07); } },
  curtain: (D) => { D.l('ink', 0.06, -1.1, 0.05, 1.1, 0.05); D.p('cloth', -1.05, 0.08, -0.35, 0.08, -0.5, 1.4, -0.7, 3, -1.05, 3); D.p('cloth', 1.05, 0.08, 0.35, 0.08, 0.5, 1.4, 0.7, 3, 1.05, 3); for (const s of [-1, 1]) { D.l('far2', 0.03, s * 0.85, 0.1, s * 0.85, 3); D.l('far2', 0.03, s * 0.62, 0.1, s * 0.72, 1.4, s * 0.9, 3); D.e('bloom', s * 0.6, 1.45, 0.08, 0.05); } },
  piano: (D) => { D.r('wood', -1.25, -1.6, 2.5, 0.12); D.r('wood', -1.2, -1.5, 2.4, 0.9); D.r('hi', -1.1, -0.86, 2.2, 0.12); for (let x = -1; x < 1.1; x += 0.2) D.l('ink', 0.015, x, -0.86, x, -0.74); D.r('wood', -1.1, -0.6, 0.12, 0.6); D.r('wood', 0.98, -0.6, 0.12, 0.6); D.r('ink', -0.2, -1.35, 0.4, 0.25); },
  trophy: (D) => { D.r('wood', -0.22, -0.15, 0.44, 0.15); D.r('bloom', -0.04, -0.48, 0.08, 0.33); D.p('bloom', -0.25, -0.88, 0.25, -0.88, 0.14, -0.5, -0.14, -0.5); D.ring('bloom', 0.04, -0.25, -0.72, 0.06, 0.1); D.ring('bloom', 0.04, 0.25, -0.72, 0.06, 0.1); },
  vase: (D) => { D.p('stone', -0.12, 0, -0.22, -0.35, -0.12, -0.65, -0.1, -0.8, 0.1, -0.8, 0.12, -0.65, 0.22, -0.35, 0.12, 0); D.r('cloth', -0.2, -0.42, 0.4, 0.06); },
  /* ---- beach ---- */
  palm: (D) => { const pts: number[] = []; for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(0.5 * t * t, -3.2 * t); } D.l('wood', 0.2, ...pts); for (let i = 1; i < 8; i++) { const t = i / 8; D.l('far2', 0.03, 0.5 * t * t - 0.1, -3.2 * t, 0.5 * t * t + 0.1, -3.2 * t); } for (const [ex, ey, cy, m] of [[-1.2, -2.5, -3.7, 'leaf'], [-0.5, -2.3, -3.4, 'leaf2'], [1.25, -2.4, -3.6, 'leaf'], [1.05, -3.0, -3.85, 'leaf2'], [-0.9, -3.4, -3.8, 'leaf2']] as const) D.q(m, 0.15, 0.5, -3.25, (0.5 + ex) / 2, cy, ex, ey); D.e('wood', 0.42, -3.1, 0.09, 0.09); D.e('wood', 0.6, -3.12, 0.08, 0.08); },
  umbrella: (D) => { D.l('ink', 0.05, 0.05, 0, -0.05, -2); for (let k = 0; k < 4; k++) D.pie(k % 2 ? 'cloth' : 'bloom', 0, -1.5, 1, 0.65, PI + (k * PI) / 4, PI + ((k + 1) * PI) / 4); D.a(0.6); D.l('ink', 0.02, -1, -1.5, 1, -1.5); D.a(1); },
  shell: (D) => { D.pie('bloom', 0, -0.03, 0.2, 0.2, PI, TAU); for (let k = 1; k < 5; k++) { const a = PI + (k / 5) * PI; D.l('far2', 0.015, 0, -0.03, Math.cos(a) * 0.18, -0.03 + Math.sin(a) * 0.18); } D.r('bloom', -0.05, -0.06, 0.1, 0.06); },
  sandcastle: (D) => { D.r('cloth', -0.8, -0.6, 1.6, 0.6); D.r('cloth', -0.75, -1.05, 0.42, 0.5); D.r('cloth', 0.33, -1.05, 0.42, 0.5); for (const x of [-0.75, -0.6, -0.45, 0.33, 0.48, 0.63]) D.r('cloth', x, -1.17, 0.1, 0.12); D.dome('far', 0, 0, 0.18, 0.3); },
  wave: (D) => { const a: number[] = [], b: number[] = []; for (let x = -2; x <= 2.001; x += 0.1) { a.push(x, -0.1 + Math.sin(x * 2.4) * 0.18); b.push(x, 0.22 + Math.sin(x * 2.4 + 1.3) * 0.14); } D.a(0.7); D.l('hi', 0.07, ...a); D.a(0.4); D.l('hi', 0.05, ...b); D.a(1); },
  surfboard: (D) => { D.e('cloth', 0, -1.05, 0.22, 1.03); D.l('base', 0.03, 0, -0.12, 0, -1.98); },
  lifebuoy: (D) => { D.ring('cloth', 0.16, 0, 0, 0.3, 0.3); for (let k = 0; k < 4; k++) D.arc('hi', 0.16, 0, 0, 0.3, (k * PI) / 2 - 0.25, (k * PI) / 2 + 0.25); D.ring('ink', 0.02, 0, 0, 0.39, 0.39); },
  deckchair: (D) => { D.l('wood', 0.06, 0.45, 0, -0.15, -0.95); D.l('wood', 0.06, -0.5, 0, 0.15, -0.5); D.p('cloth', -0.13, -0.9, 0.0, -0.95, 0.42, -0.42, 0.3, -0.36); D.l('wood', 0.05, -0.45, -0.25, 0.4, -0.25); },
  ship: (D) => { D.p('wood', -4, -1.4, 4, -1.4, 3.2, 0, -3.3, 0); D.l('ink', 0.07, -4, -1.4, 4, -1.4); D.l('far2', 0.05, -3.6, -0.5, 3.5, -0.5); for (let x = -2.5; x < 3; x += 1) D.e('far', x, -0.9, 0.12, 0.12); D.r('far2', -1.8, -2.2, 2, 0.8); D.r('warm', -1.5, -1.95, 0.4, 0.3); D.r('warm', -0.7, -1.95, 0.4, 0.3); D.l('ink', 0.08, 1.4, -1.4, 1.4, -3.2); D.p('cloth', 1.5, -3.1, 2.4, -2.9, 2.75, -1.6, 1.5, -1.6); },
  pier: (D) => { D.r('wood', -2, -1.6, 4, 0.18); for (const x of [-1.85, -0.65, 0.55, 1.7]) D.r('wood', x, -1.45, 0.14, 1.45); D.l('ink', 0.03, -1.8, -1.4, -0.6, -0.3); D.l('ink', 0.03, 0.6, -1.4, 1.75, -0.3); },
  /* ---- snow ---- */
  snowman: (D) => { D.e('hi', 0, -0.4, 0.42, 0.4); D.e('hi', 0, -1.05, 0.32, 0.3); D.e('hi', 0, -1.55, 0.22, 0.22); D.l('wood', 0.04, -0.3, -1.1, -0.7, -1.35); D.l('wood', 0.04, 0.3, -1.1, 0.7, -1.35); D.r('ink', -0.14, -1.98, 0.28, 0.22); D.r('ink', -0.22, -1.78, 0.44, 0.05); for (const y of [-1.15, -0.95, -0.6]) D.e('ink', 0, y, 0.035, 0.035); D.e('ink', -0.08, -1.6, 0.03, 0.03); D.e('ink', 0.08, -1.6, 0.03, 0.03); D.e('warm', 0.12, -1.52, 0.09, 0.035); },
  snowpine: (D) => { D.r('wood', -0.08, -0.5, 0.16, 0.5); for (let i = 0; i < 3; i++) { D.mound('leaf', -0.8 + i * 0.17, 0.8 - i * 0.17, -0.4 - i * 0.75, 1.05); D.mound('hi', -0.45 + i * 0.12, 0.45 - i * 0.12, -0.4 - i * 0.75 - 0.55, 0.5); } },
  igloo: (D) => { D.dome('hi', 0, 0, 1.3, 1.45); D.a(0.45); for (const y of [-0.45, -0.9]) D.l('stone', 0.03, -Math.sqrt(1 - (y / 1.45) ** 2) * 1.3, y, Math.sqrt(1 - (y / 1.45) ** 2) * 1.3, y); D.a(1); D.dome('hi', 0.75, 0, 0.5, 0.6); D.dome('far2', 0.8, 0, 0.28, 0.42); },
  drift: (D) => { D.mound('hi', -1, 1, 0, 0.48); D.a(0.4); D.mound('base', -0.4, 0.9, 0, 0.18); D.a(1); },
  sled: (D) => { D.q('wood', 0.05, -0.6, -0.05, 0.4, -0.02, 0.6, -0.3); D.r('wood', -0.5, -0.42, 1, 0.1); for (const x of [-0.35, 0.3]) D.l('wood', 0.04, x, -0.32, x, -0.05); },
  cabin: (D) => { D.r('wood', -1.5, -1.9, 3, 1.9); for (let y = -1.6; y < 0; y += 0.3) D.l('ink', 0.02, -1.5, y, 1.5, y); D.r('stone', 0.8, -2.75, 0.32, 0.7); D.p('far2', -1.8, -1.8, 0, -2.9, 1.8, -1.8); D.l('hi', 0.14, -1.75, -1.88, 0, -2.95, 1.75, -1.88); D.glow(-0.7, -1.05, 1, 0.5); D.r('warm', -1, -1.3, 0.6, 0.5); D.r('ink', 0.4, -1.3, 0.6, 1.3); },
  /* ---- space ---- */
  planet: (D) => { D.a(0.7); D.g.save(); D.g.beginPath(); D.g.rect(-1.4, -1, 2.8, 0.95); D.g.clip(); D.ring('hi', 0.06, 0, 0, 1.25, 0.3); D.g.restore(); D.a(1); D.e('stone', 0, 0, 0.75, 0.75); D.a(0.5); D.e('far2', 0.22, 0.18, 0.5, 0.5); D.a(1); D.l('far', 0.06, -0.7, -0.15, 0.7, -0.15); D.a(0.7); D.g.save(); D.g.beginPath(); D.g.rect(-1.4, 0.0, 2.8, 1); D.g.clip(); D.ring('hi', 0.06, 0, 0, 1.25, 0.3); D.g.restore(); D.a(1); },
  rocket: (D) => { const g = D.g; g.fillStyle = D.c('metal'); g.beginPath(); g.moveTo(-0.4, -0.6); g.lineTo(-0.4, -3); g.quadraticCurveTo(-0.38, -3.95, 0, -4.15); g.quadraticCurveTo(0.38, -3.95, 0.4, -3); g.lineTo(0.4, -0.6); g.closePath(); g.fill(); D.p('cloth', -0.4, -1.6, -0.78, -0.75, -0.78, -0.2, -0.4, -0.6); D.p('cloth', 0.4, -1.6, 0.78, -0.75, 0.78, -0.2, 0.4, -0.6); D.e('far', 0, -2.6, 0.2, 0.2); D.ring('ink', 0.04, 0, -2.6, 0.2, 0.2); D.p('ink', -0.25, -0.6, 0.25, -0.6, 0.32, -0.3, -0.32, -0.3); D.glow(0, -0.15, 0.6, 0.5); },
  satellite: (D) => { D.r('metal', -0.25, -0.3, 0.5, 0.6); for (const x of [-0.9, 0.35]) { D.r('far2', x, -0.2, 0.55, 0.4); D.l('ink', 0.02, x + 0.275, -0.2, x + 0.275, 0.2); D.l('ink', 0.02, x, 0, x + 0.55, 0); } D.l('ink', 0.03, 0, -0.3, 0, -0.45); D.e('hi', 0, -0.45, 0.13, 0.05); },
  asteroid: (D) => { const pts: number[] = []; for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU, r = 0.47 + h1(k) * 0.1; pts.push(Math.cos(a) * r * 1.1, Math.sin(a) * r * 0.95); } D.p('stone', ...pts); D.e('far2', -0.15, -0.1, 0.12, 0.1); D.e('far2', 0.2, 0.15, 0.09, 0.07); D.e('far2', 0.1, -0.25, 0.06, 0.05); },
  dish: (D) => { D.p('metal', -0.3, 0, 0.3, 0, 0.1, -1.2, -0.1, -1.2); const g = D.g; g.fillStyle = D.c('stone'); g.beginPath(); g.ellipse(0, -1.55, 0.95, 0.4, -0.5, 0, PI); g.closePath(); g.fill(); D.l('ink', 0.04, 0, -1.4, 0.35, -2.2); D.e('ink', 0.37, -2.24, 0.07, 0.07); },
  nebula: (D) => { D.haze('bloom', -1.2, -0.4, 1.6, 0.35); D.haze('leaf2', 0.9, 0.3, 1.7, 0.3); D.haze('hi', 0.2, -0.6, 1.2, 0.35); D.haze('cloth', 1.6, -0.9, 1, 0.3); D.haze('far2', -1.8, 0.8, 1.1, 0.3); },
  dome: (D) => { D.dome('metal', 0, -0.2, 1.45, 1.3); D.r('ink', -1.5, -0.2, 3, 0.2); for (const x of [-0.8, -0.3, 0.2, 0.7]) D.e('warm', x, -0.62, 0.09, 0.09); D.l('ink', 0.03, 0.5, -1.35, 0.62, -1.6); },
  starfield: (D) => { for (let i = 0; i < 16; i++) { const x = -1.4 + h1(i) * 2.8, y = -0.9 + h1(i + 40) * 1.8, r = 0.02 + h1(i + 80) * 0.05; D.a(0.4 + h1(i + 7) * 0.5); D.e(i % 5 ? 'hi' : 'warm', x, y, r, r); } D.a(1); },
  /* ---- farm ---- */
  barn: (D) => { D.r('wood', -1.8, -2.3, 3.6, 2.3); D.p('far2', -2, -2.2, -1.5, -3.1, 0, -3.6, 1.5, -3.1, 2, -2.2); D.r('ink', -0.7, -1.6, 1.4, 1.6); D.l('wood', 0.06, -0.7, -1.6, 0.7, 0); D.l('wood', 0.06, 0.7, -1.6, -0.7, 0); D.sr('wood', 0.06, -0.7, -1.6, 1.4, 1.6); D.r('ink', -0.3, -2.95, 0.6, 0.45); D.l('hi', 0.04, -1.8, -2.3, 1.8, -2.3); },
  hay: (D) => { D.e('cloth', 0, -0.45, 0.45, 0.45); D.ring('wood', 0.03, 0, -0.45, 0.3, 0.3); D.ring('wood', 0.03, 0, -0.45, 0.15, 0.15); },
  silo: (D) => { D.r('stone', -0.7, -4.3, 1.4, 4.3); D.dome('metal', 0, -4.3, 0.7, 0.7); for (let y = -0.8; y > -4.3; y -= 0.8) D.l('far', 0.03, -0.7, y, 0.7, y); D.l('ink', 0.03, 0.45, 0, 0.45, -4.2); D.l('ink', 0.03, 0.6, 0, 0.6, -4.2); },
  windmill: (D) => { const g = D.g; D.p('stone', -0.6, 0, -0.35, -3.4, 0.35, -3.4, 0.6, 0); D.r('ink', -0.15, -0.6, 0.3, 0.6); D.r('wood', -0.4, -3.65, 0.8, 0.3); for (let k = 0; k < 4; k++) { g.save(); g.translate(0, -3.5); g.rotate(PI / 4 + (k * PI) / 2); D.r('cloth', 0.12, -0.15, 1.28, 0.3); D.l('ink', 0.02, 0.12, 0, 1.4, 0); g.restore(); } D.e('ink', 0, -3.5, 0.1, 0.1); },
  scarecrow: (D) => { D.l('wood', 0.07, 0, 0, 0, -1.6); D.l('wood', 0.06, -0.55, -1.2, 0.55, -1.2); D.p('cloth', -0.3, -1.3, 0.3, -1.3, 0.25, -0.7, -0.25, -0.7); D.r('cloth', -0.55, -1.28, 0.3, 0.15); D.r('cloth', 0.25, -1.28, 0.3, 0.15); D.e('cloth', 0, -1.48, 0.16, 0.17); D.p('wood', -0.28, -1.6, 0.28, -1.6, 0.12, -1.85, -0.12, -1.85); },
  corn: (D) => { for (let i = 0; i < 5; i++) { const x = -0.8 + i * 0.4; D.l('leaf', 0.05, x, 0, x + 0.03, -1.25); D.q('leaf2', 0.04, x, -0.5, x + 0.15, -0.8, x + 0.3, -0.65); D.q('leaf2', 0.04, x, -0.8, x - 0.15, -1.1, x - 0.28, -0.95); D.e('bloom', x + 0.07, -0.9, 0.05, 0.12); } },
  tractor: (D) => { D.r('leaf', -0.3, -1, 1.4, 0.5); D.sr('far2', 0.06, -0.75, -1.6, 0.6, 0.9); D.r('far', -0.7, -1.55, 0.5, 0.8); D.l('ink', 0.06, 0.6, -1, 0.6, -1.45); for (const [x, r] of [[-0.6, 0.6], [0.85, 0.32]]) { D.e('ink', x, -r, r, r); D.e('metal', x, -r, r * 0.42, r * 0.42); } },
  trough: (D) => { D.p('wood', -0.6, -0.5, 0.6, -0.5, 0.45, -0.1, -0.45, -0.1); D.l('wood', 0.05, -0.4, -0.1, -0.45, 0); D.l('wood', 0.05, 0.4, -0.1, 0.45, 0); D.l('hi', 0.04, -0.55, -0.45, 0.55, -0.45); },
  pumpkin: (D) => { D.e('bloom', -0.15, -0.25, 0.18, 0.25); D.e('bloom', 0.15, -0.25, 0.18, 0.25); D.e('cloth', 0, -0.26, 0.17, 0.26); D.r('leaf', -0.03, -0.55, 0.06, 0.08); },
  farmgate: (D) => { D.r('wood', -1, -1, 0.12, 1); D.r('wood', 0.88, -1, 0.12, 1); for (const y of [-0.85, -0.5, -0.15]) D.l('wood', 0.07, -0.9, y, 0.9, y); D.l('wood', 0.06, -0.9, -0.15, 0.9, -0.85); },
  /* ---- sport ---- */
  stand: (D) => { for (let i = 0; i < 5; i++) D.r('stone', -4 + i * 0.3, -0.6 * (i + 1), 8 - i * 0.6, 0.6); for (let i = 0; i < 5; i++) for (let x = -3.8 + i * 0.3; x < 3.8 - i * 0.3; x += 0.4) D.r('far2', x, -0.6 * (i + 1) + 0.12, 0.22, 0.14); D.l('ink', 0.05, -4, -0.6, 4, -0.6); D.r('ink', -4, -3, 8, 0.08); },
  scoreboard: (D, t) => { D.r('ink', -1.0, 0.5, 0.12, 0.4); D.r('ink', 0.88, 0.5, 0.12, 0.4); D.r('ink', -1.5, -0.9, 3, 1.4); D.r('far', -1.35, -0.75, 2.7, 1.1); D.t('warm', t || '0 : 0', 0, -0.2, 0.75, 2.5); },
  floodlight: (D) => { D.p('metal', -0.08, 0, -0.05, -4.2, 0.05, -4.2, 0.08, 0); D.glow(0, -4.6, 1.6, 0.5); D.r('ink', -0.8, -5, 1.6, 0.8); for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) D.e('warm', -0.6 + i * 0.4, -4.8 + j * 0.4, 0.13, 0.13); },
  cone: (D) => { D.p('cloth', -0.24, -0.05, -0.08, -0.58, 0.08, -0.58, 0.24, -0.05); D.e('cloth', 0, -0.58, 0.08, 0.03); D.p('hi', -0.17, -0.27, -0.12, -0.4, 0.12, -0.4, 0.17, -0.27); D.r('ink', -0.28, -0.06, 0.56, 0.06); },
  podium: (D) => { D.r('stone', -0.4, -1.2, 0.8, 1.2); D.r('stone', -1.2, -0.85, 0.8, 0.85); D.r('stone', 0.4, -0.6, 0.8, 0.6); D.l('far2', 0.03, -0.4, -1.2, -0.4, 0); D.l('far2', 0.03, 0.4, -0.6, 0.4, 0); D.t('ink', '1', 0, -0.8, 0.45); D.t('ink', '2', -0.8, -0.5, 0.4); D.t('ink', '3', 0.8, -0.32, 0.35); },
  /* ---- castle ---- */
  keep: (D) => { D.r('stone', -0.9, -4.6, 1.8, 4.6); for (let k = 0; k < 4; k++) D.r('stone', -1 + k * 0.55, -5, 0.35, 0.42); D.r('stone', -1, -4.65, 2, 0.12); for (const y of [-3.8, -2.6]) D.rr('ink', -0.07, y, 0.14, 0.55, 0.07); D.arch('ink', 0.7, 1.05, 0, 0); D.a(0.35); for (let y = -4.2; y < 0; y += 0.6) D.l('far2', 0.02, -0.9, y, 0.9, y); D.a(1); },
  rampart: (D) => { D.r('stone', -2, -1.6, 4, 1.6); for (let k = 0; k < 6; k++) D.r('stone', -2 + k * 0.71, -2, 0.45, 0.42); D.a(0.35); for (let y = -1.3; y < 0; y += 0.4) D.l('far2', 0.02, -2, y, 2, y); D.a(1); },
  gatehouse: (D) => { D.arch('stone', 3.2, 3.2, 1.5, 2.1, false); for (let k = 0; k < 5; k++) D.r('stone', -1.6 + k * 0.7, -3.6, 0.42, 0.42); D.a(0.35); for (let y = -2.7; y < 0; y += 0.5) { D.l('far2', 0.02, -1.6, y, -0.75, y); D.l('far2', 0.02, 0.75, y, 1.6, y); } D.a(1); D.rr('ink', -1.25, -2.8, 0.14, 0.5, 0.07); D.rr('ink', 1.11, -2.8, 0.14, 0.5, 0.07); },
  sconce: (D) => { D.r('metal', -0.06, 0.05, 0.12, 0.3); D.p('metal', -0.14, 0.05, 0.14, 0.05, 0.08, 0.2, -0.08, 0.2); D.glow(0, -0.15, 0.9, 0.8); D.e('warm', 0, -0.12, 0.08, 0.14); },
  shield: (D) => { const g = D.g; g.fillStyle = D.c('metal'); g.beginPath(); g.moveTo(-0.38, -0.48); g.lineTo(0.38, -0.48); g.lineTo(0.38, 0); g.ellipse(0, 0, 0.38, 0.48, 0, 0, PI); g.closePath(); g.fill(); D.r('bloom', -0.06, -0.45, 0.12, 0.88); D.r('bloom', -0.35, -0.16, 0.7, 0.12); },
  throne: (D) => { D.rr('cloth', -0.45, -1.9, 0.9, 1.2, 0.2); D.r('wood', -0.55, -0.76, 1.1, 0.18); D.r('wood', -0.5, -0.6, 0.12, 0.6); D.r('wood', 0.38, -0.6, 0.12, 0.6); D.r('wood', -0.6, -1.05, 0.15, 0.3); D.r('wood', 0.45, -1.05, 0.15, 0.3); D.e('bloom', 0, -1.6, 0.08, 0.08); },
  chest: (D) => { D.r('wood', -0.5, -0.45, 1, 0.45); D.dome('wood', 0, -0.45, 0.5, 0.25); D.r('metal', -0.35, -0.7, 0.08, 0.7); D.r('metal', 0.27, -0.7, 0.08, 0.7); D.r('metal', -0.06, -0.52, 0.12, 0.13); D.l('ink', 0.02, -0.5, -0.45, 0.5, -0.45); },
  archwin: (D) => { D.g.save(); D.g.translate(0, 0.8); D.arch('ink', 1, 1.6, 0, 0); D.g.restore(); D.glow(0, 0, 1.1, 0.5); D.g.save(); D.g.translate(0, 0.72); D.arch('warm', 0.8, 1.42, 0, 0); D.g.restore(); D.l('ink', 0.05, 0, -0.7, 0, 0.72); D.l('ink', 0.05, -0.4, 0.05, 0.4, 0.05); },
  /* ---- shapes ---- */
  block: (D) => { D.r('stone', -0.5, -0.5, 1, 1); D.l('hi', 0.04, -0.46, 0.46, -0.46, -0.46, 0.46, -0.46); D.l('ink', 0.04, -0.46, 0.46, 0.46, 0.46, 0.46, -0.46); },
  beam: (D) => { D.r('metal', -2, -0.2, 4, 0.4); D.a(0.6); D.l('hi', 0.03, -1.95, -0.14, 1.95, -0.14); D.a(1); for (let x = -1.75; x < 2; x += 0.5) D.e('ink', x, 0.02, 0.04, 0.04); },
  arch: (D) => { D.arch('stone', 3, 2, 1.8, 1.4); D.a(0.4); D.l('far2', 0.03, -1.5, -0.7, -0.9, -0.7); D.l('far2', 0.03, 0.9, -0.7, 1.5, -0.7); D.a(1); },
  tube: (D) => { D.r('metal', -1.5, -0.16, 3, 0.32); for (const x of [-1.5, -0.075, 1.35]) D.r('ink', x, -0.2, 0.15, 0.4); D.a(0.6); D.l('hi', 0.04, -1.35, -0.08, 1.35, -0.08); D.a(1); },
  stripes: (D) => { const g = D.g; g.save(); g.beginPath(); g.rect(-1.5, -0.5, 3, 1); g.clip(); D.r('base', -1.5, -0.5, 3, 1); for (let x = -2.5; x < 1.6; x += 0.5) D.p('cloth', x, 0.5, x + 0.25, 0.5, x + 1.25, -0.5, x + 1, -0.5); g.restore(); },
  board: (D, t) => { D.rr('wood', -1, -0.5, 2, 1, 0.1); D.rr('cloth', -0.9, -0.4, 1.8, 0.8, 0.06); D.t('ink', t || 'Hi', 0, 0, 0.5, 1.7); },
  disc: (D) => { D.e('stone', 0, 0, 0.5, 0.5); D.a(0.3); D.e('hi', -0.15, -0.15, 0.2, 0.2); D.a(1); },
  stairs: (D) => { D.p('stone', -1, 0, -1, -0.5, -0.5, -0.5, -0.5, -1, 0, -1, 0, -1.5, 0.5, -1.5, 0.5, -2, 1, -2, 1, 0); D.a(0.6); D.l('hi', 0.04, -1, -0.5, -0.5, -0.5, -0.5, -1, 0, -1, 0, -1.5, 0.5, -1.5, 0.5, -2, 1, -2); D.a(1); },
  hex: (D) => { const a: number[] = [], b: number[] = []; for (let k = 0; k < 6; k++) { a.push(Math.cos((k * PI) / 3) * 0.5, Math.sin((k * PI) / 3) * 0.433 / 0.866); b.push(Math.cos((k * PI) / 3) * 0.34, Math.sin((k * PI) / 3) * 0.3 / 0.866); } D.p('stone', ...a); D.p('far', ...b); },
  paint: (D) => { D.a(0.55); D.r('mark', -2, -0.075, 4, 0.15); D.a(1); },
  chevrons: (D) => { D.a(0.5); for (const x of [-0.6, 0, 0.6]) D.l('mark', 0.12, x - 0.2, -0.35, x + 0.15, 0, x - 0.2, 0.35); D.a(1); },
  arrow: (D) => { D.a(0.55); D.r('mark', -0.7, -0.12, 0.8, 0.24); D.p('mark', 0.1, -0.42, 0.68, 0, 0.1, 0.42); D.a(1); },
  /* ---- top-down ---- */
  rug: (D) => { D.r('cloth', -1.5, -1, 3, 2); D.sr('bloom', 0.08, -1.3, -0.8, 2.6, 1.6); D.p('base', 0, -0.45, 0.6, 0, 0, 0.45, -0.6, 0); D.p('cloth', 0, -0.25, 0.32, 0, 0, 0.25, -0.32, 0); },
  ruground: (D) => { D.e('cloth', 0, 0, 1, 1); D.ring('bloom', 0.07, 0, 0, 0.8, 0.8); D.ring('bloom', 0.05, 0, 0, 0.45, 0.45); D.e('base', 0, 0, 0.2, 0.2); },
  tiles: (D) => { D.a(0.75); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) D.r((i + j) % 2 ? 'far' : 'stone', -1 + i * 0.5, -1 + j * 0.5, 0.5, 0.5); D.a(1); },
  cratetop: (D) => { D.r('wood', -0.5, -0.5, 1, 1); D.sr('ink', 0.05, -0.43, -0.43, 0.86, 0.86); D.l('ink', 0.05, -0.4, -0.4, 0.4, 0.4); D.l('ink', 0.05, -0.4, 0.4, 0.4, -0.4); },
  treetop: (D) => { D.a(0.45); D.e('far2', 0.12, 0.12, 1.15, 1.15); D.a(1); for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + 0.3; D.e('leaf', Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0.55, 0.55); } D.e('leaf2', -0.1, -0.1, 0.7, 0.7); D.a(0.25); D.e('hi', -0.35, -0.35, 0.3, 0.3); D.a(1); },
  bushtop: (D) => { D.e('leaf', 0, 0, 0.55, 0.55); D.e('leaf2', -0.15, -0.12, 0.3, 0.3); D.e('leaf2', 0.2, 0.15, 0.22, 0.22); },
  rocktop: (D) => { D.p('stone', -0.45, -0.1, -0.25, -0.38, 0.2, -0.4, 0.48, -0.08, 0.35, 0.35, -0.2, 0.38); D.a(0.4); D.p('hi', -0.25, -0.36, 0.18, -0.38, 0.05, -0.05, -0.3, -0.08); D.a(1); },
  pond: (D) => { D.e('stone', 0, 0, 1.5, 1); D.e('far2', 0, 0, 1.33, 0.84); D.a(0.35); D.ring('hi', 0.03, -0.3, -0.1, 0.4, 0.25); D.ring('hi', 0.03, -0.3, -0.1, 0.7, 0.42); D.a(1); D.e('leaf', 0.6, 0.25, 0.22, 0.17); D.e('leaf2', 0.2, 0.45, 0.16, 0.12); D.e('bloom', 0.62, 0.22, 0.05, 0.05); },
  puddletop: (D) => { D.a(0.35); D.e('hi', 0, 0, 0.8, 0.5); D.a(0.25); D.e('hi', 0.3, 0.12, 0.35, 0.2); D.a(1); },
  number: (D, t) => { D.a(0.6); D.t('mark', t || '1', 0, 0, 1.1, 1); D.a(1); },
  conetop: (D) => { D.r('ink', -0.3, -0.3, 0.6, 0.6); D.e('cloth', 0, 0, 0.22, 0.22); D.ring('hi', 0.05, 0, 0, 0.13, 0.13); D.e('cloth', 0, 0, 0.06, 0.06); },
  benchtop: (D) => { for (let i = 0; i < 3; i++) D.r('wood', -1, -0.38 + i * 0.27, 2, 0.2); D.r('ink', -0.9, -0.4, 0.1, 0.8); D.r('ink', 0.8, -0.4, 0.1, 0.8); },
  lightpool: (D) => { D.glow(0, 0, 1.5, 1.2); D.a(0.6); D.e('warm', 0, 0, 0.12, 0.12); D.a(1); },
  pennants: (D) => { D.l('ink', 0.03, -1.5, -0.2, 1.5, -0.2); for (let k = 0; k < 6; k++) D.r((['cloth', 'bloom', 'leaf2'] as const)[k % 3], -1.4 + k * 0.5, -0.2, 0.3, 0.42); },
  roof: (D) => { D.r('far2', -1.5, -1.2, 3, 1.2); D.r('far', -1.5, 0, 3, 1.2); for (const y of [-0.8, -0.4, 0.4, 0.8]) D.l('ink', 0.02, -1.5, y, 1.5, y); D.l('ink', 0.08, -1.5, 0, 1.5, 0); D.r('stone', 0.7, -0.9, 0.35, 0.35); },
  bed: (D) => { D.r('wood', -1, -0.5, 2, 1); D.r('far2', -0.9, -0.4, 1.8, 0.8); for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) D.e((['bloom', 'cloth', 'leaf2'] as const)[(i + j) % 3], -0.75 + i * 0.3, -0.25 + j * 0.25, 0.08, 0.08); },
  umbrellatop: (D) => { for (let k = 0; k < 8; k++) D.pie(k % 2 ? 'cloth' : 'bloom', 0, 0, 0.9, 0.9, (k * PI) / 4, ((k + 1) * PI) / 4); D.e('ink', 0, 0, 0.06, 0.06); },
  fountain: (D) => { D.e('stone', 0, 0, 1.2, 1.2); D.e('far2', 0, 0, 1.02, 1.02); D.a(0.4); D.ring('hi', 0.03, 0, 0, 0.62, 0.62); D.ring('hi', 0.03, 0, 0, 0.82, 0.82); D.a(1); D.e('stone', 0, 0, 0.3, 0.3); D.a(0.6); D.e('hi', 0, 0, 0.12, 0.12); D.a(1); },
  court: (D) => { D.a(0.5); D.sr('mark', 0.06, -2.9, -1.9, 5.8, 3.8); D.l('mark', 0.06, 0, -1.9, 0, 1.9); D.ring('mark', 0.06, 0, 0, 0.6, 0.6); D.arc('mark', 0.06, -2.9, 0, 1, -PI / 2, PI / 2); D.arc('mark', 0.06, 2.9, 0, 1, PI / 2, (3 * PI) / 2); D.a(1); },
  crosswalk: (D) => { D.a(0.5); for (let i = 0; i < 5; i++) D.r('mark', -1, -1.5 + i * 0.6, 2, 0.3); D.a(1); },
  stones: (D) => { for (let i = 0; i < 4; i++) D.e('stone', -0.9 + i * 0.6, (i % 2 ? 0.1 : -0.1), 0.25, 0.2); },
  leaves: (D) => { for (let i = 0; i < 7; i++) D.e((['leaf', 'leaf2', 'bloom'] as const)[i % 3], -0.35 + h1(i) * 0.7, -0.35 + h1(i + 20) * 0.7, 0.12, 0.06, h1(i + 5) * PI); },
};

/* the 38 Auto kinds as placed by hand: the anchor they're drawn at in art.ts, and their fixed spans */
const OLD_SPAN: Record<string, (k: { w: number; h: number }) => Partial<DecorProp>> = {
  bunting: (k) => ({ x: -k.w / 2, x2: k.w / 2, y: 0, y2: 0 }), cable: (k) => ({ x: -k.w / 2, x2: k.w / 2, y: 0, y2: 0 }),
  pipe: (k) => ({ x: -k.w / 2, x2: k.w / 2, y: 0, y2: 0 }), skyline: (k) => ({ x: -k.w / 2, x2: k.w / 2, y: 0 }), hills: (k) => ({ x: -k.w / 2, x2: k.w / 2, y: 0 }),
  stalactite: () => ({ y: 0.4 }), crystal: () => ({ y: 0 }), cloud: (k) => ({ w: k.w - 0.6 }),
};
/* one kind at its anchor (0, 0) in tiles; the caller has set the transform */
export function drawKind(g: G, P: DecorPal, id: string, text: string, T: DecorThemeId, moving = false) {
  const f = KIT_DRAW[id];
  if (f) return f(new Pen(g, P), text);
  const k = KIT_BY_ID[id];
  if (!k) return;
  const p: DecorProp = { k: id as DecorProp['k'], x: 0, y: 0, w: k.w, h: k.h, s: 0.3, ...(OLD_SPAN[id]?.(k) ?? {}) };
  if (id === 'skyline' || id === 'hills') band(g, P, p, p.x, p.x2!);
  else staticProp(g, P, p, T, moving);
}
/* the item's whole transform (tiles) as set on g, after the map's own */
export function withItem(g: G, it: DecorItem, f: () => void) {
  g.save();
  const k = it[3] / 100, r = (it[4] * Math.PI) / 180;
  g.translate(it[1] / DECOR_Q, it[2] / DECOR_Q);
  if (r) g.rotate(r);
  g.scale(it[5] & 1 ? -k : k, k);
  f();
  g.restore();
}
