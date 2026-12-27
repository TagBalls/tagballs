/* The Raptor Boat moment and overtime's answer on the field (game/eggAnswer.tsx says when). All drawn here with the
   canvas, no images; units are tiles. Nothing runs while nothing is on: the flight note is a few sums a frame while the
   egg is loose, the moment draws for RAPTOR_MS after one, the end zone mark only while a team answers.
   - The moment (High only): the pass's path from the throw, round the wall it came off, to the catcher, drawn on then
     fading; the bank point flashing on the wall (a ring and rays); a burst in the scoring team's color at the catch.
   - The answer: the end zone the answering team scores in, tinted in its color with a gold edge (High: pulsing;
     Medium: still; Low: not drawn). */

const GOLD = '#ffd23f';
const RAPTOR_MS = 1100;

type Pt = { x: number; y: number };

function hexA(hex: string, a: number) {
  if (!hex.startsWith('#') || hex.length < 7) return hex;
  const n = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

/* the loose egg's flight as drawn (eggArt.ts drawLooseEgg): a point every 0.12 tiles, the last 1.8 s, at most 64; a jump
   or a gap (it was held, or off the field) starts a new one */
const flight: (Pt & { t: number })[] = [];
export function noteFlight(b: Pt, now: number) {
  const last = flight[flight.length - 1];
  if (last && (now - last.t > 400 || Math.hypot(b.x - last.x, b.y - last.y) > 2.5)) flight.length = 0;
  const end = flight[flight.length - 1];
  if (!end || Math.hypot(b.x - end.x, b.y - end.y) >= 0.12) flight.push({ x: b.x, y: b.y, t: now });
  while (flight.length > 64 || (flight.length && now - flight[0].t > 1800)) flight.shift();
}

/* the sharpest turn along a path (over 0.5 rad): where it came off the wall */
function bankPoint(path: readonly Pt[]): Pt | null {
  let best = 0.5, at: Pt | null = null;
  for (let i = 1; i < path.length - 1; i++) {
    const ax = path[i].x - path[i - 1].x, ay = path[i].y - path[i - 1].y, bx = path[i + 1].x - path[i].x, by = path[i + 1].y - path[i].y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 1e-6 || lb < 1e-6) continue;
    const turn = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb))));
    if (turn > best) {
      best = turn;
      at = path[i];
    }
  }
  return at;
}

let moment: { at: number; path: Pt[]; bank: Pt | null; end: Pt; color: string } | null = null;

/* a Raptor Boat was just caught at `end` by the team of `color` (High quality only: the caller checks) */
export function startRaptorFx(end: Pt, color: string, now: number) {
  const path: Pt[] = flight.filter((p) => now - p.t < 1700).map((p) => ({ x: p.x, y: p.y }));
  path.push({ x: end.x, y: end.y });
  moment = { at: now, path, bank: bankPoint(path), end: { x: end.x, y: end.y }, color };
}
export const raptorFxOn = () => moment !== null;
/* (tests and the screenshot script) */
export const raptorFxNow = () => moment;

const easeOut = (u: number) => 1 - (1 - u) * (1 - u);

export function drawRaptorFx(g: CanvasRenderingContext2D, now: number) {
  const m = moment;
  if (!m) return;
  const u = (now - m.at) / RAPTOR_MS;
  if (u >= 1 || u < 0) {
    moment = null;
    return;
  }
  const fade = 1 - u;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  /* the pass's path: drawn on over the first quarter, then fading and thinning */
  const shown = Math.max(2, Math.ceil(m.path.length * Math.min(1, u / 0.25)));
  if (m.path.length > 1) {
    for (const [w, col, a] of [[0.34, GOLD, 0.35], [0.16, GOLD, 0.85], [0.07, m.color, 1]] as const) {
      g.strokeStyle = hexA(col, a * fade);
      g.lineWidth = w * (0.6 + 0.4 * fade);
      g.beginPath();
      g.moveTo(m.path[0].x, m.path[0].y);
      for (let i = 1; i < shown && i < m.path.length; i++) g.lineTo(m.path[i].x, m.path[i].y);
      g.stroke();
    }
  }
  /* the bank point flashing on the wall: a white core, a gold ring, eight rays */
  if (m.bank) {
    const e = easeOut(Math.min(1, u * 1.6));
    const { x, y } = m.bank;
    if (u < 0.45) {
      g.fillStyle = hexA('#ffffff', 0.9 * (1 - u / 0.45));
      g.beginPath();
      g.arc(x, y, 0.38 * (1 - u / 0.45) + 0.08, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = hexA(GOLD, fade);
    g.lineWidth = 0.08 * fade + 0.02;
    g.beginPath();
    g.arc(x, y, 0.25 + 1.5 * e, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4 + 0.39;
      const r0 = 0.3 + 1.1 * e, r1 = r0 + 0.45 * fade;
      g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
      g.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
    }
    g.stroke();
  }
  /* the catch: a burst in the team's color */
  const e2 = easeOut(Math.min(1, u * 1.3));
  g.strokeStyle = hexA(m.color, 0.85 * fade);
  g.lineWidth = 0.1 * fade + 0.02;
  g.beginPath();
  g.arc(m.end.x, m.end.y, 0.55 + 1.9 * e2, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = hexA(GOLD, 0.7 * fade);
  g.lineWidth = 0.05;
  g.beginPath();
  g.arc(m.end.x, m.end.y, 0.4 + 1.2 * e2, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

/* the end zone an answering team must catch its Raptor Boat in: its tiles and their outer edges (made once a map and
   team, game/eggAnswer.tsx) */
export interface AnswerMark {
  color: string;
  cells: readonly Pt[];
  /* outer edges as x0, y0, x1, y1 */
  edges: readonly (readonly [number, number, number, number])[];
}

export function answerMarkOf(cells: readonly Pt[], color: string): AnswerMark {
  const has = new Set(cells.map((c) => `${c.x},${c.y}`));
  const edges: [number, number, number, number][] = [];
  for (const { x, y } of cells) {
    if (!has.has(`${x},${y - 1}`)) edges.push([x, y, x + 1, y]);
    if (!has.has(`${x},${y + 1}`)) edges.push([x, y + 1, x + 1, y + 1]);
    if (!has.has(`${x - 1},${y}`)) edges.push([x, y, x, y + 1]);
    if (!has.has(`${x + 1},${y}`)) edges.push([x + 1, y, x + 1, y + 1]);
  }
  return { color, cells, edges };
}

export function drawAnswerZone(g: CanvasRenderingContext2D, m: AnswerMark, now: number, pulse: boolean) {
  const a = pulse ? 0.6 + 0.3 * Math.sin(now / 170) : 0.7;
  g.save();
  g.fillStyle = hexA(m.color, 0.22 * a);
  g.beginPath();
  for (const c of m.cells) g.rect(c.x, c.y, 1, 1);
  g.fill();
  g.strokeStyle = hexA(GOLD, a);
  g.lineWidth = 0.09;
  g.lineCap = 'round';
  g.beginPath();
  for (const [x0, y0, x1, y1] of m.edges) {
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
  }
  g.stroke();
  g.restore();
}
