/* Cannon art shared by the cannon piece (pieceArt.ts, `V` and free cannons) and the cannonball launcher
   (contraptionArt.ts): a cast barrel (cascabel knob, tapered tube with reinforcing bands, a muzzle swell and the bore),
   a shaded iron cannonball, the muzzle flash and the smoke. Everything is drawn in the barrel's own frame (x along its
   aim, the canvas in tiles), lit from the top left of the screen whichever way it points. Gradients are made once per
   canvas and shape and reused (they live in the drawing's own frame, so they turn and scale with it): no allocation per
   frame. Every size here is a fixed number or clamped by the caller, so nothing can grow past its cannon. */

const TAU = Math.PI * 2;

/* a barrel's shape in its own frame: breech at x0, muzzle face at x1, half widths at the breech (w0), the neck (w1)
   and the muzzle swell (ring, ringLen long), band centers, the knob's radius, the bore's half height */
interface BarrelShape { x0: number; x1: number; w0: number; w1: number; ring: number; ringLen: number; bands: number[]; knob: number; bore: number }
export const PIECE_BARREL: BarrelShape = { x0: 0.02, x1: 1.27, w0: 0.27, w1: 0.2, ring: 0.29, ringLen: 0.2, bands: [0.38, 0.78], knob: 0.13, bore: 0.17 };
/* the launcher's (at its usual cannonball, r 0.45: contraptionArt.ts scales the whole gun for another size) */
export const LAUNCH_BARREL: BarrelShape = { x0: -0.72, x1: 1.0, w0: 0.45, w1: 0.33, ring: 0.44, ringLen: 0.22, bands: [-0.34, 0.2], knob: 0.15, bore: 0.31 };

interface Kit { tube: CanvasGradient; ring: CanvasGradient; band: CanvasGradient; knob: CanvasGradient; outline: Path2D; tubeP: Path2D; ringP: Path2D }
const kits = new WeakMap<CanvasRenderingContext2D, Map<BarrelShape, Kit>>();
const unit = new WeakMap<CanvasRenderingContext2D, { ball: CanvasGradient; flash: CanvasGradient; smoke: CanvasGradient; spark: CanvasGradient }>();

function kitOf(g: CanvasRenderingContext2D, s: BarrelShape): Kit {
  let m = kits.get(g);
  if (!m) kits.set(g, (m = new Map()));
  let k = m.get(s);
  if (k) return k;
  const W = s.ring;
  /* round steel: dark rim, a bright band near the lit edge, falling off to the shadowed side */
  const tube = g.createLinearGradient(0, -W, 0, W);
  tube.addColorStop(0, '#2a3144');
  tube.addColorStop(0.16, '#8792ad');
  tube.addColorStop(0.3, '#dfe6f4');
  tube.addColorStop(0.46, '#9aa5bf');
  tube.addColorStop(0.78, '#4b5571');
  tube.addColorStop(1, '#1b2030');
  const ring = g.createLinearGradient(0, -W, 0, W);
  ring.addColorStop(0, '#3a4258');
  ring.addColorStop(0.25, '#f2f5fb');
  ring.addColorStop(0.5, '#a3adc4');
  ring.addColorStop(1, '#262c3c');
  const band = g.createLinearGradient(0, -W, 0, W);
  band.addColorStop(0, '#1d2230');
  band.addColorStop(0.3, '#7f8aa5');
  band.addColorStop(1, '#151a26');
  const knob = g.createRadialGradient(s.x0 - s.knob * 0.9, -s.knob * 0.45, s.knob * 0.1, s.x0 - s.knob * 0.6, 0, s.knob * 1.2);
  knob.addColorStop(0, '#e6ecf7');
  knob.addColorStop(0.5, '#7a85a0');
  knob.addColorStop(1, '#232838');
  const tubeP = new Path2D();
  const neck = s.x1 - s.ringLen;
  /* the breech's rounded back, the taper to the neck */
  tubeP.moveTo(s.x0 + 0.06, -s.w0);
  tubeP.lineTo(neck, -s.w1);
  tubeP.lineTo(neck, s.w1);
  tubeP.lineTo(s.x0 + 0.06, s.w0);
  tubeP.quadraticCurveTo(s.x0 - 0.06, s.w0 * 0.9, s.x0 - 0.06, 0);
  tubeP.quadraticCurveTo(s.x0 - 0.06, -s.w0 * 0.9, s.x0 + 0.06, -s.w0);
  tubeP.closePath();
  const ringP = new Path2D();
  /* the muzzle swell: a short flare to the face */
  ringP.moveTo(neck - 0.02, -s.w1 - 0.02);
  ringP.lineTo(neck + s.ringLen * 0.35, -s.ring);
  ringP.lineTo(s.x1, -s.ring);
  ringP.lineTo(s.x1, s.ring);
  ringP.lineTo(neck + s.ringLen * 0.35, s.ring);
  ringP.lineTo(neck - 0.02, s.w1 + 0.02);
  ringP.closePath();
  const outline = new Path2D();
  outline.addPath(tubeP);
  outline.addPath(ringP);
  outline.moveTo(s.x0 - 0.04 + s.knob, 0);
  outline.arc(s.x0 - 0.04 - s.knob * 0.55, 0, s.knob, 0, TAU);
  k = { tube, ring, band, knob, outline, tubeP, ringP };
  m.set(s, k);
  return k;
}
function unitOf(g: CanvasRenderingContext2D) {
  let u = unit.get(g);
  if (u) return u;
  const ball = g.createRadialGradient(-0.38, -0.42, 0.04, -0.1, -0.1, 1.05);
  ball.addColorStop(0, '#c9d0dc');
  ball.addColorStop(0.22, '#69717f');
  ball.addColorStop(0.65, '#2a2f38');
  ball.addColorStop(1, '#0d1015');
  const flash = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  flash.addColorStop(0, 'rgba(255,252,230,1)');
  flash.addColorStop(0.35, 'rgba(255,214,110,0.9)');
  flash.addColorStop(0.7, 'rgba(255,130,40,0.55)');
  flash.addColorStop(1, 'rgba(255,90,20,0)');
  const smoke = g.createRadialGradient(-0.25, -0.3, 0.05, 0, 0, 1);
  /* (pale in the middle, grey toward the edge, so it reads on light floors too) */
  smoke.addColorStop(0, 'rgba(240,241,245,0.95)');
  smoke.addColorStop(0.6, 'rgba(158,163,175,0.75)');
  smoke.addColorStop(1, 'rgba(110,116,130,0)');
  const spark = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  spark.addColorStop(0, 'rgba(255,255,235,1)');
  spark.addColorStop(0.4, 'rgba(255,190,70,0.85)');
  spark.addColorStop(1, 'rgba(255,110,30,0)');
  unit.set(g, (u = { ball, flash, smoke, spark }));
  return u;
}

/* Turns the canvas into a barrel's frame at (x, y) pointing `ang` radians, lit from the screen's top left: pointing
   left, it's mirrored across its own axis (it's symmetric), so the lit edge stays on top. Call inside save/restore. */
export function barrelFrame(g: CanvasRenderingContext2D, x: number, y: number, ang: number) {
  g.translate(x, y);
  g.rotate(ang);
  if (Math.cos(ang) < -0.02) g.scale(1, -1);
}
/* the soft shadow a barrel casts, in its frame (ang: its aim, for the shadow's way across the floor) */
export function barrelShadow(g: CanvasRenderingContext2D, s: BarrelShape, ang: number, lift = 0.09) {
  const k = kitOf(g, s);
  const c = Math.cos(ang), si = Math.sin(ang), flip = c < -0.02 ? -1 : 1;
  /* the world's down-right offset, in the barrel's frame */
  const dx = lift * 0.6, dy = lift;
  g.save();
  g.translate(dx * c + dy * si, (-dx * si + dy * c) * flip);
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.fill(k.outline);
  g.restore();
}
/* The barrel itself, in its frame. tint: bands and the muzzle's lip in that color (a team's); glow 0 to 1: the bore
   lit from inside (charging), color glowColor; loaded: a cannonball (or the ball inside, ballColor) in the mouth, 0 to
   1 how far it has slid in. */
export function drawBarrel(g: CanvasRenderingContext2D, s: BarrelShape, o: { tint?: string | null; glow?: number; glowColor?: string; loaded?: number; ballColor?: string | null } = {}) {
  const k = kitOf(g, s);
  const neck = s.x1 - s.ringLen;
  g.lineJoin = 'round';
  /* the cascabel: the knob at the back */
  g.fillStyle = k.knob;
  g.beginPath();
  g.arc(s.x0 - 0.04 - s.knob * 0.55, 0, s.knob, 0, TAU);
  g.fill();
  g.strokeStyle = '#121620';
  g.lineWidth = 0.035;
  g.stroke();
  /* the tube */
  g.fillStyle = k.tube;
  g.fill(k.tubeP);
  g.strokeStyle = '#121620';
  g.lineWidth = 0.04;
  g.stroke(k.tubeP);
  /* a long highlight down the lit side */
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = 0.025;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(s.x0 + 0.1, -s.w0 * 0.52);
  g.lineTo(neck - 0.06, -s.w1 * 0.52);
  g.stroke();
  /* reinforcing bands (the breech one the widest) */
  const at = (x: number) => s.w0 + ((s.w1 - s.w0) * (x - s.x0)) / (neck - s.x0);
  const bands = [s.x0 + 0.1, ...s.bands];
  bands.forEach((bx, i) => {
    const w = at(bx) + 0.035, bw = i === 0 ? 0.11 : 0.075;
    g.fillStyle = o.tint ?? k.band;
    g.fillRect(bx - bw / 2, -w, bw, w * 2);
    g.strokeStyle = '#121620';
    g.lineWidth = 0.025;
    g.strokeRect(bx - bw / 2, -w, bw, w * 2);
    g.fillStyle = 'rgba(255,255,255,0.4)';
    g.fillRect(bx - bw / 2 + 0.012, -w + 0.02, bw - 0.024, w * 0.45);
  });
  /* the muzzle swell and its lip */
  g.fillStyle = k.ring;
  g.fill(k.ringP);
  g.strokeStyle = '#121620';
  g.lineWidth = 0.04;
  g.stroke(k.ringP);
  if (o.tint) {
    g.fillStyle = o.tint;
    g.fillRect(s.x1 - 0.07, -s.ring, 0.07, s.ring * 2);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(s.x1 - 0.06, -s.ring + 0.03, 0.05, s.ring * 0.6);
  }
  /* the bore: seen edge on, a dark slot in the face */
  g.fillStyle = '#05070b';
  g.beginPath();
  g.ellipse(s.x1, 0, Math.max(0.04, s.bore * 0.24), s.bore, 0, 0, TAU);
  g.fill();
  const glow = Math.max(0, Math.min(1, o.glow ?? 0));
  if (glow > 0) {
    g.save();
    g.globalAlpha *= 0.35 + 0.65 * glow;
    g.fillStyle = o.glowColor ?? '#ffb347';
    g.beginPath();
    g.ellipse(s.x1, 0, Math.max(0.03, s.bore * 0.16), s.bore * 0.8, 0, 0, TAU);
    g.fill();
    g.restore();
  }
  const ld = Math.max(0, Math.min(1, o.loaded ?? 0));
  if (ld > 0) {
    /* the shot in the mouth: a cap of it showing past the face */
    const r = s.bore * 0.92, cx = s.x1 - r + 0.17 * ld - 0.02;
    g.save();
    g.beginPath();
    g.rect(s.x1 - 0.02, -s.ring, s.ring, s.ring * 2);
    g.clip();
    if (o.ballColor) {
      g.fillStyle = o.ballColor;
      g.beginPath();
      g.arc(cx, 0, r, 0, TAU);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.5)';
      g.beginPath();
      g.arc(cx + r * 0.72, -r * 0.4, r * 0.18, 0, TAU);
      g.fill();
    } else ballAt(g, cx, 0, r);
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 0.025;
    g.beginPath();
    g.arc(cx, 0, r, -Math.PI / 2, Math.PI / 2);
    g.stroke();
    g.restore();
  }
}
/* a shaded iron ball of radius r at (x, y), lit from the top left (no shadow) */
function ballAt(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const u = unitOf(g);
  g.save();
  g.translate(x, y);
  g.scale(r, r);
  g.fillStyle = u.ball;
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
}
/* A cannonball on the floor or in flight: a soft shadow, the shaded sphere, a dark rim and a glint. (A sphere looks
   the same turned any way, so it's drawn in the world's frame: the light stays top left.) */
export function drawCannonball(g: CanvasRenderingContext2D, x: number, y: number, r: number, shadowOnly = false) {
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath();
  g.ellipse(x + r * 0.22, y + r * 0.3, r * 1.02, r * 0.9, 0, 0, TAU);
  g.fill();
  if (shadowOnly) return;
  ballAt(g, x, y, r);
  g.strokeStyle = 'rgba(0,0,0,0.65)';
  g.lineWidth = Math.min(0.05, r * 0.1);
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.beginPath();
  g.arc(x - r * 0.38, y - r * 0.42, r * 0.13, 0, TAU);
  g.fill();
}
/* the muzzle flash at (x, y) firing along ang: a hot core and a burst pointing out of the barrel; size s (tiles),
   k 1 at the moment of the shot fading to 0 */
export function drawMuzzleFlash(g: CanvasRenderingContext2D, x: number, y: number, ang: number, s: number, k: number) {
  if (k <= 0) return;
  const u = unitOf(g);
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.scale(s, s);
  g.globalAlpha *= Math.min(1, k * 1.4);
  g.fillStyle = u.flash;
  g.beginPath();
  /* a seven point burst, its long point straight out */
  for (let i = 0; i < 14; i++) {
    const t = (i / 14) * TAU, r = i % 2 ? 0.42 : i === 0 ? 1.7 : i === 2 || i === 12 ? 1.15 : 0.8;
    if (i) g.lineTo(Math.cos(t) * r + 0.25, Math.sin(t) * r);
    else g.moveTo(Math.cos(t) * r + 0.25, Math.sin(t) * r);
  }
  g.closePath();
  g.fill();
  g.fillStyle = 'rgba(255,255,240,0.95)';
  g.beginPath();
  g.ellipse(0.2, 0, 0.42, 0.28, 0, 0, TAU);
  g.fill();
  g.restore();
}
/* The smoke from a shot `age` s ago, out of the muzzle at (x, y) along ang (k: how big the shot was, 0 to 1): six puffs
   pushed out and spreading, growing and fading over SMOKE s. A pure function of the age: nothing is kept. */
export const SMOKE = 0.7;
export function drawSmoke(g: CanvasRenderingContext2D, x: number, y: number, ang: number, age: number, k: number, size = 1) {
  if (age < 0 || age >= SMOKE) return;
  const u = unitOf(g), f = age / SMOKE, ux = Math.cos(ang), uy = Math.sin(ang);
  const kk = Math.max(0, Math.min(1, k));
  for (let j = 0; j < 6; j++) {
    const spread = (j - 2.5) * 0.32, push = (0.25 + 0.9 * (1 - (1 - f) ** 2.5) * (0.7 + 0.5 * kk)) * (0.8 + ((j * 37) % 5) * 0.08);
    const cs = Math.cos(spread), sn = Math.sin(spread);
    const px = x + (ux * cs - uy * sn) * push * size, py = y + (uy * cs + ux * sn) * push * size - f * 0.25 * size;
    const r = (0.14 + f * (0.32 + 0.12 * kk)) * size * (0.85 + (j % 3) * 0.1);
    g.save();
    g.globalAlpha *= 0.7 * (1 - f) * (1 - f * 0.4);
    g.translate(px, py);
    g.scale(r, r);
    g.fillStyle = u.smoke;
    g.beginPath();
    g.arc(0, 0, 1, 0, TAU);
    g.fill();
    g.restore();
  }
}
/* a fizzing fuse spark at (x, y), size s, k 0 to 1 how bright; flicker 0 to 1 (a fixed value with Reduce effects) */
export function drawSpark(g: CanvasRenderingContext2D, x: number, y: number, s: number, k: number, flicker: number) {
  if (k <= 0) return;
  const u = unitOf(g), r = s * (0.6 + 0.4 * flicker) * (0.5 + 0.5 * k);
  g.save();
  g.translate(x, y);
  g.scale(r, r);
  g.globalAlpha *= Math.min(1, 0.4 + k);
  g.fillStyle = u.spark;
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fill();
  g.restore();
}
