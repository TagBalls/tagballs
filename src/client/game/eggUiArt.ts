/* Eggball's aids drawn on the field (eggUi.ts): the aim line while you hold the egg, and a teammate's call for a pass (a
   ring pulse on their ball; you holding the egg, a faint line from you to them). Tile space, under the balls
   (render.ts). Nothing is drawn, and nothing costs, without an aim or a call. */
import type { AimPath } from './eggUi';
import type { AimLead, AimReach } from './eggAim';

type Pos = { x: number; y: number };
/* what render.ts gets (DrawInput.eggUi): your line, the calls showing (k: 0 new to 1 gone), whether you hold the egg;
   with the line, who the pass reaches (color: that side's) and a moving teammate's lead point; mine: your team's color */
export interface EggUiDraw { aim?: AimPath | null; calls?: { id: number; k: number; color: string }[]; holding?: boolean; reach?: AimReach & { color: string }; lead?: AimLead; mine?: string; mates?: MateAim[] }
/* a teammate's aim (shared/teamAim.ts): their ball id, the angle (radians, eased), its opacity (0 to 1, fading in or out),
   whether they hold the egg, your team's color */
interface MateAim { id: number; a: number; k: number; carrier: boolean; color: string }

/* how a teammate's aim is drawn, tiles from the ball's center and opacity: off the egg a short faint line, the carrier's
   longer and stronger (their throw goes that way) */
const MATE_AIM = { from: 1.3, len: 1.3, lenCarrier: 2.4, alpha: 0.5, alphaCarrier: 0.9, width: 0.055, widthCarrier: 0.075 };

function poly(g: CanvasRenderingContext2D, pts: readonly Pos[]) {
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
}

export function drawAimLine(g: CanvasRenderingContext2D, a: AimPath, low: boolean, light: boolean, who: AimReach['who'] = 'none', mine?: string) {
  if (a.line.length < 2) return;
  const ink = who === 'mate' && mine ? mine : light ? 'rgba(70,48,24,0.8)' : 'rgba(251,241,218,0.82)';
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (who === 'enemy') g.setLineDash([0.22, 0.16]);
  if (!low) {
    /* (a dark edge so the line reads on any floor) */
    g.strokeStyle = light ? 'rgba(255,255,255,0.55)' : 'rgba(10,12,20,0.4)';
    g.lineWidth = 0.13;
    poly(g, a.line);
    g.stroke();
  }
  g.strokeStyle = ink;
  g.lineWidth = who === 'mate' ? 0.08 : 0.065;
  poly(g, a.line);
  g.stroke();
  g.setLineDash([]);
  const end = a.line[a.line.length - 1];
  if (a.hit) {
    g.beginPath();
    g.arc(end.x, end.y, 0.16, 0, Math.PI * 2);
    g.lineWidth = 0.05;
    g.stroke();
  }
  if (!low && a.bounce.length > 1) {
    g.globalAlpha = 0.45;
    g.setLineDash([0.18, 0.14]);
    g.lineWidth = 0.05;
    poly(g, a.bounce);
    g.stroke();
    g.setLineDash([]);
    const b = a.bounce[a.bounce.length - 1];
    g.beginPath();
    g.arc(b.x, b.y, 0.07, 0, Math.PI * 2);
    g.fillStyle = ink;
    g.fill();
  }
  g.restore();
}

/* a call: two rings growing out of the ball in the caller's team color, fading by k; `from` (you hold the egg): a faint
   dashed line from your ball toward them */
export function drawCallMark(g: CanvasRenderingContext2D, at: Pos, r: number, color: string, k: number, from: Pos | null, low: boolean) {
  g.save();
  g.strokeStyle = color;
  for (const lag of low ? [0] : [0, 0.3]) {
    const q = k - lag;
    if (q < 0 || q >= 1) continue;
    const e = 1 - (1 - q) * (1 - q);
    g.globalAlpha = (1 - q) * 0.9;
    g.lineWidth = 0.09 * (1 - q * 0.5);
    g.beginPath();
    g.arc(at.x, at.y, r + 0.12 + e * 0.75, 0, Math.PI * 2);
    g.stroke();
  }
  if (from) {
    const dx = at.x - from.x, dy = at.y - from.y, l = Math.hypot(dx, dy);
    if (l > r * 2.5) {
      const ux = dx / l, uy = dy / l;
      g.globalAlpha = 0.55 * (1 - k);
      g.lineWidth = 0.07;
      g.setLineDash([0.3, 0.22]);
      g.beginPath();
      g.moveTo(from.x + ux * r * 1.6, from.y + uy * r * 1.6);
      g.lineTo(at.x - ux * r * 1.6, at.y - uy * r * 1.6);
      g.stroke();
      g.setLineDash([]);
    }
  }
  g.restore();
}

/* who the pass reaches (eggAim.ts), on their ball and where the line meets them. A teammate: a solid ring in your color
   and a filled dot at the catch. An opponent: a broken ring in theirs and a cross at the catch. Low: the ring and the mark
   in one stroke each, no edge. `r`: the ball's radius */
export function drawAimReach(g: CanvasRenderingContext2D, ball: Pos, r: number, reach: AimReach & { color: string }, low: boolean, light: boolean) {
  if (reach.who === 'none' || !reach.at) return;
  const mate = reach.who === 'mate';
  const edge = light ? 'rgba(255,255,255,0.85)' : 'rgba(10,12,20,0.6)';
  const ring = (w: number, color: string) => {
    g.strokeStyle = color;
    g.lineWidth = w;
    g.beginPath();
    if (mate) g.arc(ball.x, ball.y, r + 0.16, 0, Math.PI * 2);
    else for (let i = 0; i < 6; i++) {
      const a0 = (i * Math.PI) / 3 + 0.18;
      g.moveTo(ball.x + Math.cos(a0) * (r + 0.16), ball.y + Math.sin(a0) * (r + 0.16));
      g.arc(ball.x, ball.y, r + 0.16, a0, a0 + Math.PI / 3 - 0.36);
    }
    g.stroke();
  };
  const at = reach.at, s = 0.17;
  const mark = (w: number, color: string) => {
    g.strokeStyle = color;
    g.fillStyle = color;
    g.lineWidth = w;
    g.beginPath();
    if (mate) {
      g.arc(at.x, at.y, 0.11 + w / 2, 0, Math.PI * 2);
      g.fill();
      return;
    }
    g.moveTo(at.x - s, at.y - s);
    g.lineTo(at.x + s, at.y + s);
    g.moveTo(at.x + s, at.y - s);
    g.lineTo(at.x - s, at.y + s);
    g.stroke();
  };
  g.save();
  g.lineCap = 'round';
  if (!low) {
    ring(0.15, edge);
    mark(0.12, edge);
  }
  ring(0.08, reach.color);
  mark(0.07, reach.color);
  g.restore();
}

/* a moving teammate's lead point: a hollow diamond where the pass meets them, and (not on Low) a dotted line from them to
   it. Your team's color */
export function drawAimLead(g: CanvasRenderingContext2D, lead: AimLead, color: string, low: boolean, light: boolean) {
  const { at, from } = lead, s = 0.2;
  g.save();
  g.lineJoin = 'round';
  g.lineCap = 'round';
  if (!low) {
    g.globalAlpha = 0.7;
    g.strokeStyle = color;
    g.lineWidth = 0.05;
    g.setLineDash([0.06, 0.14]);
    g.beginPath();
    g.moveTo(from.x, from.y);
    g.lineTo(at.x, at.y);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  const dia = () => {
    g.beginPath();
    g.moveTo(at.x, at.y - s);
    g.lineTo(at.x + s, at.y);
    g.lineTo(at.x, at.y + s);
    g.lineTo(at.x - s, at.y);
    g.closePath();
  };
  if (!low) {
    g.strokeStyle = light ? 'rgba(255,255,255,0.85)' : 'rgba(10,12,20,0.6)';
    g.lineWidth = 0.12;
    dia();
    g.stroke();
  }
  g.strokeStyle = color;
  g.lineWidth = 0.06;
  dia();
  g.stroke();
  g.restore();
}

/* a teammate's aim: a thin line out from their ball (`r` its radius) the way they point, in your team's color, fading by
   k; a small arrowhead at its end (not on Low). The carrier's longer and stronger. One stroke on Low */
export function drawMateAim(g: CanvasRenderingContext2D, at: Pos, r: number, m: MateAim, low: boolean, light: boolean) {
  const ux = Math.cos(m.a), uy = Math.sin(m.a);
  const s0 = r * MATE_AIM.from, s1 = s0 + (m.carrier ? MATE_AIM.lenCarrier : MATE_AIM.len);
  const x0 = at.x + ux * s0, y0 = at.y + uy * s0, x1 = at.x + ux * s1, y1 = at.y + uy * s1;
  const w = m.carrier ? MATE_AIM.widthCarrier : MATE_AIM.width;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.globalAlpha = m.k * (m.carrier ? MATE_AIM.alphaCarrier : MATE_AIM.alpha);
  const path = () => {
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    if (!low) {
      /* (an open arrowhead, 0.18 tiles back from the tip) */
      const h = 0.18, px = -uy, py = ux;
      g.moveTo(x1 - ux * h + px * h * 0.7, y1 - uy * h + py * h * 0.7);
      g.lineTo(x1, y1);
      g.lineTo(x1 - ux * h - px * h * 0.7, y1 - uy * h - py * h * 0.7);
    }
  };
  if (!low) {
    /* (a faint edge so it reads on any floor) */
    g.strokeStyle = light ? 'rgba(255,255,255,0.5)' : 'rgba(10,12,20,0.35)';
    g.lineWidth = w + 0.05;
    path();
    g.stroke();
  }
  g.strokeStyle = m.color;
  g.lineWidth = w;
  path();
  g.stroke();
  g.restore();
}
