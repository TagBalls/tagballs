/* Eggball's egg: a painted egg (cream shell, a zigzag band and dots), drawn loose on the field, on its holder's ball,
 and as a marker at the screen's edge when it's out of view. All drawn here; no images. Units are tiles. */
import { DISC, EGG } from '../../shared/simData/eggball';
import type { SplatMark } from './splats';
import { noteFlight, type AnswerMark } from './eggBoatArt';

/* Who holds it, and whose pass is live (an enemy catching it now would pop the thrower): that team's color, or ''. */
export interface EggDraw {
  holder: number;
  hot: string;
  /* the thrower slowed by their throw, and how far it has worn off (0 to 1) */
  slow?: { id: number; k: number };
  /* a bank shot is on (the throw came off a wall): how much of its window is left, 1 to 0; 0 when it isn't */
  bank?: number;
  /* Frisbee: it's a disc. stall: the holder's time left to throw, 1 to 0; side: the color of the team a loose disc
     belongs to after a turnover ('' anyone's) */
  disc?: { stall: number; side: string; locked?: boolean };
  /* overtime's answer (eggAnswer.tsx): the end zone the answering team must catch a Raptor Boat in */
  answer?: AnswerMark;
  /* Eggball's second half (eggPlay.tsx eggGoalTags): a tag over the end zone a side scores in now, for a few seconds */
  goals?: { x: number; y: number; team: number; text: string }[];
}

/* the end zone tag: a pill with its text and an arrow down at the zone, kept on screen (at an edge when the zone is off it) */
export function drawGoalTag(g: CanvasRenderingContext2D, W: number, H: number, px: number, py: number, text: string, color: string, dpr: number) {
  g.save();
  g.font = `700 ${Math.round(15 * dpr)}px system-ui, sans-serif`;
  const w = g.measureText(text).width + 20 * dpr, h = 26 * dpr, m = 12 * dpr, arrow = 10 * dpr;
  const x = Math.max(m + w / 2, Math.min(W - m - w / 2, px)), y = Math.max(m + h, Math.min(H - m - arrow, py - arrow));
  g.fillStyle = color;
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.lineWidth = 2 * dpr;
  g.beginPath();
  g.roundRect(x - w / 2, y - h, w, h, h / 2);
  g.moveTo(x - arrow * 0.8, y);
  g.lineTo(x, y + arrow);
  g.lineTo(x + arrow * 0.8, y);
  g.closePath();
  g.stroke();
  g.fill();
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y - h / 2);
  g.restore();
}

const SHELL = '#fbf1da';
const SHELL_DARK = '#d9c49b';
const BAND = '#f08a3c';
const DOTS = '#3fa596';
const INK = 'rgba(58,40,22,0.75)';

/* Basketball (shared/eggball.ts HOOP): the egg is drawn as a ball (set each frame by eggPlay.tsx eggDraw) */
let ballLook = false;
export const setBallLook = (on: boolean) => void (ballLook = on);

/* a basketball: orange with its seams, turned by `ang` */
function drawBasketball(g: CanvasRenderingContext2D, x: number, y: number, ang: number, s: number) {
  const r = EGG.radius * 1.1 * s;
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  const grad = g.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#ffb067');
  grad.addColorStop(0.7, '#e8701f');
  grad.addColorStop(1, '#a8460c');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(40,18,4,0.85)';
  g.lineWidth = Math.max(0.018, r * 0.09);
  g.beginPath();
  g.moveTo(-r, 0);
  g.lineTo(r, 0);
  g.moveTo(0, -r);
  g.lineTo(0, r);
  g.stroke();
  g.beginPath();
  g.arc(-r * 1.25, 0, r * 0.95, -0.8, 0.8);
  g.stroke();
  g.beginPath();
  g.arc(r * 1.25, 0, r * 0.95, Math.PI - 0.8, Math.PI + 0.8);
  g.stroke();
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

/* The egg, pointy end along `ang` (radians, 0 = up the screen), `s` times its real size. */
export function drawEgg(g: CanvasRenderingContext2D, x: number, y: number, ang = 0, s = 1) {
  if (ballLook) return drawBasketball(g, x, y, ang, s);
  const rx = EGG.radius * 0.92 * s, top = EGG.radius * 1.32 * s, bot = EGG.radius * 0.98 * s;
  const shift = (top - bot) / 2;
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.translate(0, shift);
  const shape = () => {
    g.beginPath();
    g.ellipse(0, 0, rx, bot, 0, 0, Math.PI);
    g.ellipse(0, 0, rx, top, 0, Math.PI, Math.PI * 2);
    g.closePath();
  };
  shape();
  const grad = g.createRadialGradient(-rx * 0.35, -top * 0.45, rx * 0.1, 0, 0, top * 1.05);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.55, SHELL);
  grad.addColorStop(1, SHELL_DARK);
  g.fillStyle = grad;
  g.fill();
  g.save();
  shape();
  g.clip();
  /* the band: a zigzag stripe a little below the middle */
  const w = rx * 1.2, bh = rx * 0.3, by = -top * 0.05, teeth = 5;
  g.fillStyle = BAND;
  g.beginPath();
  g.moveTo(-w, by - bh);
  for (let i = 0; i <= teeth * 2; i++) g.lineTo(-w + (i * w) / teeth, by - bh + (i % 2 ? bh * 0.7 : 0));
  for (let i = teeth * 2; i >= 0; i--) g.lineTo(-w + (i * w) / teeth, by + bh * 0.4 + (i % 2 ? bh * 0.7 : 0));
  g.closePath();
  g.fill();
  /* dots above and below */
  g.fillStyle = DOTS;
  for (const [dx, dy] of [[-0.42, -0.55], [0.08, -0.72], [0.48, -0.42], [-0.3, 0.55], [0.32, 0.6]] as const) {
    g.beginPath();
    g.arc(dx * rx, dy * top, rx * 0.13, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  shape();
  g.strokeStyle = INK;
  g.lineWidth = 0.035 * Math.max(0.6, s);
  g.stroke();
  /* a shine */
  g.strokeStyle = 'rgba(255,255,255,0.8)';
  g.lineWidth = 0.04 * s;
  g.lineCap = 'round';
  g.beginPath();
  g.ellipse(0, 0, rx * 0.62, top * 0.68, 0, Math.PI * 1.12, Math.PI * 1.42);
  g.stroke();
  g.restore();
}

/* rolling angle per egg position, so a loose egg tumbles as it moves */
let tumble = 0, lastX = 0, lastY = 0;
/* where the egg was over the last moment while a bank shot is on, for its trail (tiles, performance.now ms) */
const trail: { x: number; y: number; t: number }[] = [];
const BANK_GOLD = '#ffd23f';
const TRAIL_MS = 320;

/* A bank shot on: a gold trail behind the egg that bends round the wall it came off, and a gold ring, both fading as
   the window runs out. `k`: how much of the window is left. */
function drawBankTrail(g: CanvasRenderingContext2D, b: { x: number; y: number }, k: number, now: number) {
  const last = trail[trail.length - 1];
  /* a jump (the server's egg far from the guess, or a new throw): start the trail again */
  if (last && Math.hypot(b.x - last.x, b.y - last.y) > 2) trail.length = 0;
  if (!last || now - last.t > 8) trail.push({ x: b.x, y: b.y, t: now });
  while (trail.length && now - trail[0].t > TRAIL_MS) trail.shift();
  const a = 0.35 + 0.65 * k;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  /* tapered: a wide faint line over the whole trail, narrower brighter ones over its newer parts (each one path, so
     the see-through strokes don't stack up where segments meet) */
  for (const [age, width, alpha] of [[1, 0.6, 0.4], [0.6, 1.1, 0.5], [0.3, 1.6, 0.75]] as const) {
    const pts = trail.filter((p) => now - p.t <= TRAIL_MS * age);
    if (!pts.length) continue;
    g.strokeStyle = hexA(BANK_GOLD, alpha * a);
    g.lineWidth = EGG.radius * width;
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (const p of pts) g.lineTo(p.x, p.y);
    g.lineTo(b.x, b.y);
    g.stroke();
  }
  const r = EGG.radius * (1.9 + 0.25 * Math.sin(now / 70));
  g.strokeStyle = hexA(BANK_GOLD, 0.9 * a);
  g.lineWidth = 0.045;
  g.beginPath();
  g.arc(b.x, b.y, r, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

/* A loose egg: its shadow, a glow in the thrower's color while a pass is live, a gold trail while a bank shot is on,
   and the egg turned along its flight. */
export function drawLooseEgg(g: CanvasRenderingContext2D, b: { x: number; y: number; vx: number; vy: number }, draw: EggDraw | undefined, now: number) {
  if (draw?.disc) return drawLooseDisc(g, b, draw, now);
  /* (its flight, for a Raptor Boat's path: eggBoatArt.ts) */
  noteFlight(b, now);
  const sp = Math.hypot(b.vx, b.vy);
  const moved = Math.hypot(b.x - lastX, b.y - lastY);
  if (moved < 2) tumble += moved * 2.2;
  lastX = b.x;
  lastY = b.y;
  g.fillStyle = 'rgba(0,0,0,0.28)';
  g.beginPath();
  g.ellipse(b.x + 0.05, b.y + 0.16, EGG.radius * 1.05, EGG.radius * 0.7, 0, 0, Math.PI * 2);
  g.fill();
  if (draw?.hot) {
    const pulse = 0.55 + 0.25 * Math.sin(now / 90);
    const r = EGG.radius * 2.1;
    const glow = g.createRadialGradient(b.x, b.y, EGG.radius * 0.6, b.x, b.y, r);
    glow.addColorStop(0, hexA(draw.hot, 0.45 * pulse));
    glow.addColorStop(1, hexA(draw.hot, 0));
    g.fillStyle = glow;
    g.beginPath();
    g.arc(b.x, b.y, r, 0, Math.PI * 2);
    g.fill();
  }
  if (draw?.bank) drawBankTrail(g, b, draw.bank, now);
  else trail.length = 0;
  /* fast: pointy end first along the flight, with a short streak; slow: lying where it rolled */
  if (!draw?.bank && sp > 3) {
    const ux = b.vx / sp, uy = b.vy / sp, len = Math.min(1.4, sp * 0.06);
    const streak = g.createLinearGradient(b.x, b.y, b.x - ux * len, b.y - uy * len);
    streak.addColorStop(0, 'rgba(255,246,225,0.5)');
    streak.addColorStop(1, 'rgba(255,246,225,0)');
    g.strokeStyle = streak;
    g.lineWidth = EGG.radius * 1.4;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(b.x, b.y);
    g.lineTo(b.x - ux * len, b.y - uy * len);
    g.stroke();
  }
  const ang = sp > 3 ? Math.atan2(b.vy, b.vx) + Math.PI / 2 + Math.sin(tumble) * 0.35 : tumble;
  drawEgg(g, b.x, b.y, ang, 1);
}

/* The egg on its holder's ball, tucked on the upper right, with a soft ring so the holder stands out from afar. */
export function drawHeldEgg(g: CanvasRenderingContext2D, x: number, y: number, ballR: number, team: string, now: number, k = 1, disc?: EggDraw['disc'], noEgg = false) {
  if (disc) return drawHeldDisc(g, x, y, ballR, team, now, k, disc.stall);
  const ring = 0.5 + 0.2 * Math.sin(now / 160);
  g.strokeStyle = hexA('#fff4d6', ring);
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(x, y, (ballR + 0.12) * k, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = hexA(team, 0.5);
  g.lineWidth = 0.03;
  g.beginPath();
  g.arc(x, y, (ballR + 0.19) * k, 0, Math.PI * 2);
  g.stroke();
  /* (noEgg: it's on its way here, drawn by eggHandoff.ts) */
  if (!noEgg) drawEgg(g, x + ballR * 0.62 * k, y - ballR * 0.6 * k, 0.38, 0.95 * k);
}
/* where drawHeldEgg puts the egg on a ball at (x, y) */
export const heldEggSpot = (x: number, y: number, ballR: number, k = 1) => ({ x: x + ballR * 0.62 * k, y: y - ballR * 0.6 * k });

/* a change of hands on Low quality, or a kickoff (eggHandoff.ts): a ring flashing out round the new holder, k 0 to 1 */
export function drawEggFlash(g: CanvasRenderingContext2D, x: number, y: number, ballR: number, k: number) {
  g.strokeStyle = hexA('#fff4d6', 0.9 * (1 - k));
  g.lineWidth = 0.08 * (1 - k) + 0.02;
  g.beginPath();
  g.arc(x, y, ballR + 0.1 + 0.45 * k, 0, Math.PI * 2);
  g.stroke();
}

/* Off screen: a marker on the edge pointing at it (screen pixels). `color` is the holder's team, or the shell when loose. */
export function drawEggPointer(g: CanvasRenderingContext2D, W: number, H: number, px: number, py: number, color: string, dpr: number) {
  if (px > 0 && px < W && py > 0 && py < H) return;
  const edge = 30 * dpr, cx = W / 2, cy = H / 2;
  const ang = Math.atan2(py - cy, px - cx);
  const k = Math.min((W / 2 - edge) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - edge) / Math.abs(Math.sin(ang) || 1e-6));
  const ex = cx + Math.cos(ang) * k, ey = cy + Math.sin(ang) * k;
  g.save();
  g.translate(ex, ey);
  g.save();
  g.rotate(ang);
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(20 * dpr, 0);
  g.lineTo(11 * dpr, -7 * dpr);
  g.lineTo(11 * dpr, 7 * dpr);
  g.closePath();
  g.fill();
  g.restore();
  g.fillStyle = 'rgba(12,14,22,0.75)';
  g.beginPath();
  g.arc(0, 0, 11 * dpr, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 2 * dpr;
  g.stroke();
  /* the egg itself, in pixels: 1 tile = 26 px here */
  g.scale(26 * dpr, 26 * dpr);
  drawEgg(g, 0, 0, 0, 0.95);
  g.restore();
}

/* A thrown egg smashed on a wall: white spread flat along the wall, the yolk in it, drops flung back off the wall and
   a few bits of shell. (x, y): where it hit; (nx, ny): the wall's outward normal; speed in tiles/s. Built once as
   Path2D shapes in tiles (drawn like a pop's splat by splats.ts); `simple`: one soft blob. */
export function makeEggSplat(x: number, y: number, nx: number, ny: number, speed: number, simple = false): SplatMark {
  const k = Math.max(0.55, Math.min(1, speed / 12));
  const tx = -ny, ty = nx;
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  /* a blob around (cx, cy): `along` wide on the wall, `out` deep off it, with a ragged edge */
  const blob = (p: Path2D, cx: number, cy: number, along: number, out: number, n: number, jag: number) => {
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, r = 1 + rnd(-jag, jag);
      const u = Math.cos(a) * along * r, v = Math.sin(a) * out * r;
      pts.push([cx + tx * u + nx * v, cy + ty * u + ny * v]);
    }
    const mid = (i: number) => [(pts[i][0] + pts[(i + 1) % n][0]) / 2, (pts[i][1] + pts[(i + 1) % n][1]) / 2];
    const m0 = mid(n - 1);
    p.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) {
      const m = mid(i);
      p.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]);
    }
    p.closePath();
  };
  const cx = x + nx * 0.06, cy = y + ny * 0.06;
  const white = new Path2D(), yolk = new Path2D(), shine = new Path2D();
  if (simple) {
    blob(white, cx, cy, 0.42 * k, 0.24 * k, 10, 0.1);
    blob(yolk, cx + nx * 0.06, cy + ny * 0.06, 0.13 * k, 0.11 * k, 8, 0.1);
    return { ops: [{ path: white, color: 'rgba(255,250,236,0.9)' }, { path: yolk, color: '#f7b52c' }] };
  }
  blob(white, cx, cy, 0.75 * k, 0.4 * k, 14, 0.28);
  /* drops: flung back off the wall in a fan, and a run of spatter along it */
  for (let i = 0; i < 7; i++) {
    const a = rnd(-1.1, 1.1), d = rnd(0.45, 1.2) * k, r = rnd(0.04, 0.09);
    const dx = nx * Math.cos(a) + tx * Math.sin(a), dy = ny * Math.cos(a) + ty * Math.sin(a);
    white.moveTo(cx + dx * d + r, cy + dy * d);
    white.arc(cx + dx * d, cy + dy * d, r, 0, Math.PI * 2);
  }
  for (const side of [-1, 1]) {
    const d = rnd(0.8, 1.1) * k;
    blob(white, cx + tx * d * side + nx * 0.04, cy + ty * d * side + ny * 0.04, 0.18 * k, 0.09 * k, 8, 0.25);
  }
  const yx = cx + tx * rnd(-0.1, 0.1) + nx * 0.08 * k, yy = cy + ty * rnd(-0.1, 0.1) + ny * 0.08 * k;
  blob(yolk, yx, yy, 0.22 * k, 0.18 * k, 10, 0.18);
  /* a drip of yolk running off it */
  blob(yolk, yx + nx * 0.2 * k + tx * 0.08, yy + ny * 0.2 * k + ty * 0.08, 0.05, 0.08 * k, 7, 0.2);
  shine.moveTo(yx - tx * 0.06 + nx * 0.05 + 0.035, yy - ty * 0.06 + ny * 0.05);
  shine.arc(yx - tx * 0.06 + nx * 0.05, yy - ty * 0.06 + ny * 0.05, 0.035, 0, Math.PI * 2);
  /* bits of shell, with the band's orange on one */
  const shell = new Path2D(), band = new Path2D();
  for (let i = 0; i < 4; i++) {
    const a = rnd(-1.3, 1.3), d = rnd(0.25, 0.7) * k, s = rnd(0.05, 0.08);
    const px = cx + (nx * Math.cos(a) + tx * Math.sin(a)) * d, py = cy + (ny * Math.cos(a) + ty * Math.sin(a)) * d;
    const r0 = rnd(0, Math.PI * 2), p = i === 0 ? band : shell;
    p.moveTo(px + Math.cos(r0) * s, py + Math.sin(r0) * s);
    p.lineTo(px + Math.cos(r0 + 2.3) * s * 0.8, py + Math.sin(r0 + 2.3) * s * 0.8);
    p.lineTo(px + Math.cos(r0 + 4.1) * s, py + Math.sin(r0 + 4.1) * s);
    p.closePath();
  }
  return {
    ops: [
      { path: white, color: 'rgba(255,250,236,0.92)' },
      { path: white, color: 'rgba(214,196,160,0.55)', stroke: 0.02 },
      { path: yolk, color: '#f7b52c' },
      { path: yolk, color: 'rgba(196,112,20,0.6)', stroke: 0.02 },
      { path: shine, color: 'rgba(255,255,255,0.75)' },
      { path: shell, color: SHELL },
      { path: shell, color: INK, stroke: 0.015 },
      { path: band, color: BAND },
    ],
  };
}

/* Just after a throw: a faint broken ring around the thrower that closes and fades as the slow wears off (k: 0 at
   the throw, 1 when it's over). */
export function drawThrowSlow(g: CanvasRenderingContext2D, x: number, y: number, ballR: number, k: number, now: number) {
  const a = 0.5 * (1 - k);
  if (a <= 0.02) return;
  g.save();
  g.strokeStyle = hexA(SHELL, a);
  g.lineWidth = 0.04;
  g.lineCap = 'round';
  const r = ballR + 0.13, gap = 0.9 * (1 - k) + 0.15, spin = now / 700;
  for (let i = 0; i < 3; i++) {
    const s0 = spin + (i * Math.PI * 2) / 3;
    g.beginPath();
    g.arc(x, y, r, s0, s0 + (Math.PI * 2) / 3 - gap);
    g.stroke();
  }
  g.restore();
}

function hexA(hex: string, a: number) {
  if (!hex.startsWith('#') || hex.length < 7) return hex;
  const n = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

/* ---------- Frisbee: the disc ---------- */

const DISC_FACE = '#ffe066';
const DISC_RIM = '#f0a020';
let discSpin = 0;

/* A flying disc seen from above: a bright face, a thick rim, a ring and a stripe that spins. */
export function drawDisc(g: CanvasRenderingContext2D, x: number, y: number, spin: number, s = 1) {
  const r = DISC.radius * 1.25 * s;
  g.fillStyle = DISC_RIM;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  const face = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r * 0.86);
  face.addColorStop(0, '#fff7c7');
  face.addColorStop(1, DISC_FACE);
  g.fillStyle = face;
  g.beginPath();
  g.arc(x, y, r * 0.84, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(176,104,10,0.55)';
  g.lineWidth = r * 0.12;
  g.beginPath();
  g.arc(x, y, r * 0.52, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = 'rgba(176,104,10,0.7)';
  g.lineWidth = r * 0.16;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(x, y, r * 0.52, spin, spin + 1.1);
  g.stroke();
  g.strokeStyle = 'rgba(60,36,6,0.55)';
  g.lineWidth = 0.025;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
}

function drawLooseDisc(g: CanvasRenderingContext2D, b: { x: number; y: number; vx: number; vy: number }, draw: EggDraw, now: number) {
  const sp = Math.hypot(b.vx, b.vy);
  discSpin += 0.25 + Math.min(1, sp / 10) * 0.6;
  const up = sp > 0.5;
  /* a shadow that sits further off while it flies */
  g.fillStyle = 'rgba(0,0,0,0.26)';
  g.beginPath();
  g.ellipse(b.x + (up ? 0.12 : 0.04), b.y + (up ? 0.26 : 0.1), DISC.radius * 1.2, DISC.radius * 0.8, 0, 0, Math.PI * 2);
  g.fill();
  if (draw.hot && up) {
    const pulse = 0.55 + 0.25 * Math.sin(now / 90);
    const r = DISC.radius * 2.4;
    const glow = g.createRadialGradient(b.x, b.y, DISC.radius * 0.6, b.x, b.y, r);
    glow.addColorStop(0, hexA(draw.hot, 0.45 * pulse));
    glow.addColorStop(1, hexA(draw.hot, 0));
    g.fillStyle = glow;
    g.beginPath();
    g.arc(b.x, b.y, r, 0, Math.PI * 2);
    g.fill();
  }
  if (up && sp > 3) {
    const ux = b.vx / sp, uy = b.vy / sp, len = Math.min(1.6, sp * 0.07);
    const streak = g.createLinearGradient(b.x, b.y, b.x - ux * len, b.y - uy * len);
    streak.addColorStop(0, 'rgba(255,236,150,0.5)');
    streak.addColorStop(1, 'rgba(255,236,150,0)');
    g.strokeStyle = streak;
    g.lineWidth = DISC.radius * 1.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(b.x, b.y);
    g.lineTo(b.x - ux * len, b.y - uy * len);
    g.stroke();
  }
  /* on the ground after a turnover: a ring in the color of the team it belongs to */
  if (!up && draw.disc?.side) {
    const k = 0.6 + 0.3 * Math.sin(now / 200);
    g.strokeStyle = hexA(draw.disc.side, k);
    g.lineWidth = 0.06;
    g.beginPath();
    g.arc(b.x, b.y, DISC.radius * 2.2, 0, Math.PI * 2);
    g.stroke();
  }
  /* (not yours to pick up: dimmed, under a slash across its ring) */
  if (!up && draw.disc?.locked) g.globalAlpha *= 0.55;
  drawDisc(g, b.x, b.y, up ? discSpin : 0.6, up ? 1.08 : 1);
  if (!up && draw.disc?.locked) {
    g.globalAlpha /= 0.55;
    const r = DISC.radius * 2.2, d = r * Math.SQRT1_2;
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 0.07;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(b.x - d, b.y - d);
    g.lineTo(b.x + d, b.y + d);
    g.stroke();
  }
}

/* The disc in its holder's hands: by the ball, with the stall count as a ring that runs down (red near the end). */
function drawHeldDisc(g: CanvasRenderingContext2D, x: number, y: number, ballR: number, team: string, now: number, k: number, stall: number) {
  const r = (ballR + 0.16) * k;
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 0.08;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  if (stall > 0) {
    const warn = stall < 0.34;
    g.strokeStyle = warn ? `rgba(255,90,70,${0.75 + 0.25 * Math.sin(now / 60)})` : hexA(team, 0.95);
    g.lineWidth = 0.08;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * stall);
    g.stroke();
  }
  drawDisc(g, x + ballR * 0.66 * k, y - ballR * 0.62 * k, 0.6, 0.95 * k);
}
