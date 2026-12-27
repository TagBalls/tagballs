/* Rocket and Spin dash (server-rs spinrocket.rs): their icons and what a ball holding one shows. Drawn only for a ball
   whose snapshot row says it holds one (BallSnap.sr), so a game without them pays nothing; plain paths, no gradients
   or shadows, so Low draws them as cheaply as High.
   - Rocket: a small flame behind the ball while it thrusts, opposite the way it is going (straight down when it hovers),
     and a fuel arc under the ball while the gauge is not full.
   - Spin dash: while charging, a seam across the ball turning at the body's own rate (the charge's, at most Box2D's
     quarter turn a step), two arcs spinning round it faster as the charge climbs, and a charge arc; after a launch,
     nothing. */
export const ROCKET_COLOR = '#ff5ad1';
export const SPIN_COLOR = '#2be38f';
/* (spinrocket.rs RK_FUEL, SP_FULL) */
const RK_FUEL = 150;
const SP_FULL = 72;
/* (spinrocket.rs spin_rate for the 0.475-tile ball: 3 * SP_VMAX / r at a full charge; the body's cap 15 pi rad/s) */
const SP_W = (3 * 12) / 0.475;
const W_CAP = 0.25 * Math.PI * 60;
/* each charging ball's seam angle and when it was last drawn (performance.now ms) */
const seam = new Map<number, { a: number; at: number }>();

/* the packed snapshot row (protocol.ts BallSnap.sr) */
function srRead(sr: number) {
  const chg = (sr >> 8) & 255, bits = (sr >> 16) & 255;
  return { fuel: sr & 255, chg: chg & 127, left: (chg & 128) !== 0, charges: bits & 3, burn: (bits & 4) !== 0, rest: bits >> 3 };
}

/* The Rocket icon, centered on 0,0, about 0.4 across: a body tilted up and right with fins and a flame */
export function drawRocketIcon(g: CanvasRenderingContext2D, color: string) {
  g.save();
  g.rotate(Math.PI / 4);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(0, -0.2);
  g.quadraticCurveTo(0.075, -0.1, 0.06, 0.07);
  g.lineTo(-0.06, 0.07);
  g.quadraticCurveTo(-0.075, -0.1, 0, -0.2);
  g.fill();
  /* fins */
  g.beginPath();
  g.moveTo(0.055, 0.0);
  g.lineTo(0.11, 0.1);
  g.lineTo(0.05, 0.08);
  g.moveTo(-0.055, 0.0);
  g.lineTo(-0.11, 0.1);
  g.lineTo(-0.05, 0.08);
  g.fill();
  /* the window */
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.beginPath();
  g.arc(0, -0.07, 0.025, 0, Math.PI * 2);
  g.fill();
  /* the flame */
  g.fillStyle = '#ffb347';
  g.beginPath();
  g.moveTo(-0.04, 0.09);
  g.quadraticCurveTo(0, 0.24, 0.04, 0.09);
  g.fill();
  g.restore();
}

/* The Spin dash icon: a spiral winding out to an arrowhead */
export function drawSpinIcon(g: CanvasRenderingContext2D, color: string) {
  g.save();
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 0.045;
  g.lineCap = 'round';
  g.beginPath();
  let ex = 0, ey = 0, ea = 0;
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 3.2, r = 0.02 + (i / 28) * 0.15;
    ex = Math.cos(a) * r;
    ey = Math.sin(a) * r;
    ea = a;
    if (i === 0) g.moveTo(ex, ey);
    else g.lineTo(ex, ey);
  }
  g.stroke();
  /* the arrowhead along the spiral's way */
  const tx = -Math.sin(ea), ty = Math.cos(ea);
  g.beginPath();
  g.moveTo(ex + tx * 0.08, ey + ty * 0.08);
  g.lineTo(ex - ty * 0.05, ey + tx * 0.05);
  g.lineTo(ex + ty * 0.05, ey - tx * 0.05);
  g.fill();
  g.restore();
}

/* A ball holding either: the flame, the gauge, the charge (x, y, R in world units as the renderer draws balls) */
export function drawSrBall(g: CanvasRenderingContext2D, id: number, x: number, y: number, R: number, sr: number, vx: number, vy: number, t: number, quiet: boolean) {
  const s = srRead(sr);
  if (s.chg === 0) seam.delete(id);
  g.save();
  g.lineCap = 'round';
  if (s.burn) {
    /* the flame: opposite the way it goes, straight down when it hardly moves */
    const sp = Math.hypot(vx, vy);
    const [dx, dy] = sp > 1 ? [-vx / sp, -vy / sp] : [0, 1];
    const len = R * (1.1 + (quiet ? 0 : 0.25 * Math.sin(t * 40)));
    const nx = -dy, ny = dx;
    const bx = x + dx * R * 0.85, by = y + dy * R * 0.85;
    g.fillStyle = '#ffb347';
    g.beginPath();
    g.moveTo(bx + nx * R * 0.45, by + ny * R * 0.45);
    g.quadraticCurveTo(bx + dx * len * 0.6 + nx * R * 0.3, by + dy * len * 0.6 + ny * R * 0.3, bx + dx * len, by + dy * len);
    g.quadraticCurveTo(bx + dx * len * 0.6 - nx * R * 0.3, by + dy * len * 0.6 - ny * R * 0.3, bx - nx * R * 0.45, by - ny * R * 0.45);
    g.fill();
    g.fillStyle = '#fff3c4';
    g.beginPath();
    g.moveTo(bx + nx * R * 0.2, by + ny * R * 0.2);
    g.lineTo(bx + dx * len * 0.55, by + dy * len * 0.55);
    g.lineTo(bx - nx * R * 0.2, by - ny * R * 0.2);
    g.fill();
  }
  if (s.fuel > 0 && s.fuel < RK_FUEL) {
    /* the gauge: an arc under the ball, its share of a half turn */
    g.lineWidth = R * 0.14;
    /* (its track, so an emptying gauge reads as one) */
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.beginPath();
    g.arc(x, y, R * 1.3, 0, Math.PI);
    g.stroke();
    g.strokeStyle = ROCKET_COLOR;
    g.beginPath();
    const k = s.fuel / RK_FUEL;
    g.arc(x, y, R * 1.3, Math.PI / 2 - (Math.PI * k) / 2, Math.PI / 2 + (Math.PI * k) / 2);
    g.stroke();
  }
  if (s.chg > 0) {
    /* the charge: two arcs whirling round it, quicker and brighter as it climbs, and the charge as a ring's share */
    const k = Math.min(1, s.chg / SP_FULL);
    /* the seam: a band across the ball with a dot at one end, turned by the spin since the last frame */
    const now = performance.now(), m = seam.get(id) ?? { a: 0, at: now };
    const w = Math.min(SP_W * k, W_CAP) * (s.left ? -1 : 1);
    m.a = quiet ? s.chg * 0.25 * (s.left ? -1 : 1) : (m.a + w * Math.min(0.1, (now - m.at) / 1000)) % (Math.PI * 2);
    m.at = now;
    seam.set(id, m);
    const cx = Math.cos(m.a) * R * 0.78, cy = Math.sin(m.a) * R * 0.78;
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = R * 0.2;
    g.beginPath();
    g.moveTo(x - cx, y - cy);
    g.lineTo(x + cx, y + cy);
    g.stroke();
    g.fillStyle = SPIN_COLOR;
    g.beginPath();
    g.arc(x + cx * 0.8, y + cy * 0.8, R * 0.2, 0, Math.PI * 2);
    g.fill();
    const turn = (s.left ? -1 : 1) * (quiet ? s.chg * 0.25 : t * (6 + 30 * k));
    g.strokeStyle = SPIN_COLOR;
    g.globalAlpha = 0.45 + 0.55 * k;
    g.lineWidth = R * 0.16;
    for (let i = 0; i < 2; i++) {
      const a = turn + i * Math.PI;
      g.beginPath();
      g.arc(x, y, R * 1.35, a, a + 1.1 + 0.6 * k);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.lineWidth = R * 0.1;
    g.beginPath();
    g.arc(x, y, R * 1.62, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
    g.stroke();
  }
  g.restore();
}
