/* Art for the team mechanics (shared/teamMech.ts), in tile units: Grapple ropes, bodyguard shield links, slings
 winding up, the shuffle storm's warning ring, and swap pads. render.ts calls these; Low effects draws them plain. */
import { TEAM_MECH } from '../../shared/constants';
import { BF_ALIVE } from '../../shared/protocol';
import type { GameState } from '../../shared/protocol';
import { EXTRA_PU_COLOR } from './powerArt';

interface TBall { id: number; x: number; y: number; flags: number }
export interface TeamView {
  hooks?: GameState['hooks'];
  guards?: number[];
  slings?: GameState['slings'];
  shuffleAt?: number;
}
const ROPE = EXTRA_PU_COLOR.grapple ?? '#e6c07b';
/* the swap pads' own color: a cool violet, apart from portals' and both teams' */
const PAD_COLOR = '#b98cff';

const rgba = (hex: string, a: number) => {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/* Under the balls: Grapple ropes and the bodyguards' shield links. Over them (drawTeamOver): slings and the shuffle. */
export function drawTeamUnder(g: CanvasRenderingContext2D, balls: readonly TBall[], v: TeamView, color: (id: number) => string, o: { quiet: boolean; now: number; hidden?: (id: number) => boolean; hookAt?: (h: readonly number[]) => [number, number] | null }) {
  if (!v.hooks?.length && !v.guards?.length) return;
  const at = new Map<number, TBall>();
  for (const b of balls) if (b.flags & BF_ALIVE && !o.hidden?.(b.id)) at.set(b.id, b);
  g.save();
  g.lineCap = 'round';
  for (const e of v.hooks ?? []) {
    const b = at.get(e.id), h0 = e.h;
    if (!b || !h0) continue;
    /* a hook on a crate (shared/contraptions.ts) runs to that point of the crate where it is now */
    const live = h0.length >= 7 && h0[4] > 0 ? o.hookAt?.(h0) : null;
    const h = live ? [live[0], live[1], h0[2], h0[3]] : h0;
    const d = Math.hypot(h[0] - b.x, h[1] - b.y);
    const taut = Math.max(0, Math.min(1, (d - (h[2] - TEAM_MECH.grapple.slack)) / TEAM_MECH.grapple.slack));
    /* the rope: a dark edge, then the rope color, brighter and thinner when taut */
    g.strokeStyle = 'rgba(10,12,20,0.7)';
    g.lineWidth = 0.1 - 0.03 * taut;
    g.beginPath();
    g.moveTo(b.x, b.y);
    g.lineTo(h[0], h[1]);
    g.stroke();
    g.strokeStyle = taut > 0.5 && !o.quiet ? '#fff1cf' : ROPE;
    g.lineWidth = 0.055 - 0.02 * taut;
    g.stroke();
    /* the hook in the wall: a small claw */
    g.fillStyle = ROPE;
    g.strokeStyle = 'rgba(10,12,20,0.8)';
    g.lineWidth = 0.03;
    g.beginPath();
    g.arc(h[0], h[1], 0.09, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    void color;
  }
  const guards = v.guards ?? [];
  for (let i = 0; i + 1 < guards.length; i += 2) {
    const c = at.get(guards[i]), w = at.get(guards[i + 1]);
    if (!c || !w) continue;
    const col = color(c.id);
    /* a shield link: a dashed line in the team's color, a soft ring round the carrier and a shield on the guard */
    g.strokeStyle = rgba('#ffffff', 0.85);
    g.lineWidth = 0.05;
    if (!o.quiet) {
      g.setLineDash([0.18, 0.12]);
      g.lineDashOffset = -o.now / 260;
    }
    g.beginPath();
    g.moveTo(w.x, w.y);
    g.lineTo(c.x, c.y);
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = rgba(/^#/.test(col) ? col : '#ffffff', 0.75);
    g.lineWidth = 0.04;
    g.beginPath();
    g.arc(c.x, c.y, 0.62 + (o.quiet ? 0 : 0.03 * Math.sin(o.now / 180)), 0, Math.PI * 2);
    g.stroke();
    drawShield(g, w.x, w.y - 0.72, 0.17, col);
  }
  g.restore();
}

/* a small heater shield, centered on (x, y) */
function drawShield(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  g.beginPath();
  g.moveTo(x - r, y - r * 0.8);
  g.lineTo(x + r, y - r * 0.8);
  g.lineTo(x + r, y);
  g.quadraticCurveTo(x + r, y + r * 0.8, x, y + r * 1.15);
  g.quadraticCurveTo(x - r, y + r * 0.8, x - r, y);
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 0.035;
  g.stroke();
}

/* Over the balls: a sling winding up (an arrow the way the ball will fly, growing until it goes) and the shuffle
   storm's warning (a ring closing in on every ball, pulsing, for the 2 s before). tick: the tick shown now. */
export function drawTeamOver(g: CanvasRenderingContext2D, balls: readonly TBall[], v: TeamView, tick: number, o: { quiet: boolean; hidden?: (id: number) => boolean }) {
  const slings = (v.slings ?? []).filter((s) => s.at > tick - 2);
  const warn = v.shuffleAt && v.shuffleAt > tick && v.shuffleAt - tick <= TEAM_MECH.shuffle.warn ? (v.shuffleAt - tick) / TEAM_MECH.shuffle.warn : -1;
  if (!slings.length && warn < 0) return;
  const at = new Map<number, TBall>();
  for (const b of balls) if (b.flags & BF_ALIVE && !o.hidden?.(b.id)) at.set(b.id, b);
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const s of slings) {
    const b = at.get(s.id);
    if (!b) continue;
    const k = 1 - Math.max(0, Math.min(1, (s.at - tick) / TEAM_MECH.sling.windup));
    const len = 0.7 + 1.1 * k, x0 = b.x + s.nx * 0.55, y0 = b.y + s.ny * 0.55;
    const x1 = x0 + s.nx * len, y1 = y0 + s.ny * len;
    g.strokeStyle = rgba('#fff3b0', 0.55 + 0.45 * k);
    g.lineWidth = 0.09;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.moveTo(x1 - s.nx * 0.3 - s.ny * 0.22, y1 - s.ny * 0.3 + s.nx * 0.22);
    g.lineTo(x1, y1);
    g.lineTo(x1 - s.nx * 0.3 + s.ny * 0.22, y1 - s.ny * 0.3 - s.nx * 0.22);
    g.stroke();
  }
  if (warn >= 0) {
    /* the ring shrinks onto each ball as the shuffle comes, and blinks faster near the end */
    const blink = o.quiet ? 1 : 0.55 + 0.45 * Math.sin((1 - warn) * Math.PI * (4 + 8 * (1 - warn)));
    for (const b of at.values()) {
      g.strokeStyle = rgba('#d6b8ff', 0.85 * blink);
      g.lineWidth = 0.07;
      g.beginPath();
      g.arc(b.x, b.y, 0.6 + 1.2 * warn, 0, Math.PI * 2);
      g.stroke();
    }
  }
  g.restore();
}

/* A swap pad: a round plate with two arrows chasing each other; `busy` glows it (someone is on it or on its pair);
   `on` is false while the pair rests; `paired` false shows it dim (nothing to swap with). */
export function drawSwapPad(g: CanvasRenderingContext2D, x: number, y: number, o: { on: boolean; busy: number; paired: boolean; t: number }) {
  g.save();
  const a = o.paired ? (o.on ? 1 : 0.45) : 0.35;
  if (o.busy > 0 && o.on) {
    const gr = g.createRadialGradient(x, y, 0.1, x, y, 0.75);
    gr.addColorStop(0, rgba(PAD_COLOR, 0.55 * o.busy));
    gr.addColorStop(1, rgba(PAD_COLOR, 0));
    g.fillStyle = gr;
    g.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
  }
  g.fillStyle = rgba('#1c1630', 0.55 * a + 0.2);
  g.beginPath();
  g.arc(x, y, 0.4, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = rgba(PAD_COLOR, a);
  g.lineWidth = 0.06;
  g.stroke();
  /* two arcs with arrowheads, turning slowly while it's ready */
  const spin = o.on ? o.t * 1.2 : 0;
  g.lineWidth = 0.055;
  g.lineCap = 'round';
  for (const k of [0, Math.PI]) {
    const a0 = spin + k, a1 = a0 + Math.PI * 0.7, r = 0.24;
    g.beginPath();
    g.arc(x, y, r, a0, a1);
    g.stroke();
    const hx = x + Math.cos(a1) * r, hy = y + Math.sin(a1) * r;
    const tx = -Math.sin(a1), ty = Math.cos(a1);
    g.beginPath();
    g.moveTo(hx - tx * 0.09 + Math.cos(a1) * 0.06, hy - ty * 0.09 + Math.sin(a1) * 0.06);
    g.lineTo(hx + tx * 0.02, hy + ty * 0.02);
    g.lineTo(hx - tx * 0.09 - Math.cos(a1) * 0.06, hy - ty * 0.09 - Math.sin(a1) * 0.06);
    g.stroke();
  }
  g.restore();
}
