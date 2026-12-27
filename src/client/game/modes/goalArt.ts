/* Reach the goal's art (shared/goal.ts), in tile space: a goal is a checkered finish pad with a glowing rim and a
 pennant on a post at its middle; a coin is a gold disc with a shine. The game (game/modes/goal.ts) and the editor
 (editor/markTool.tsx) draw them the same way. */
import type { GoalBox } from '../../../shared/goal';

const GOAL_GREEN = '#5fe08a';
const COIN_GOLD = '#ffcf3d';

/* t: ms for the glow's pulse (0 still); done: you've finished here (gold rim) */
export function drawGoalBox(g: CanvasRenderingContext2D, b: GoalBox, t = 0, done = false) {
  const w = b.x1 - b.x0, h = b.y1 - b.y0;
  const pulse = t ? 0.75 + 0.25 * Math.sin(t / 260) : 0.9;
  const rim = done ? '255,214,90' : '95,224,138';
  g.save();
  /* the glow round it */
  g.fillStyle = `rgba(${rim},0.16)`;
  g.fillRect(b.x0 - 0.12, b.y0 - 0.12, w + 0.24, h + 0.24);
  /* the checks, a quarter tile each, clipped to the pad */
  g.beginPath();
  g.rect(b.x0, b.y0, w, h);
  g.clip();
  const s = 0.25;
  g.fillStyle = 'rgba(245,247,240,0.55)';
  g.fillRect(b.x0, b.y0, w, h);
  g.fillStyle = 'rgba(16,22,30,0.55)';
  const nx = Math.ceil(w / s), ny = Math.ceil(h / s);
  for (let y = 0; y < ny; y++) for (let x = (y % 2); x < nx; x += 2) g.fillRect(b.x0 + x * s, b.y0 + y * s, s, s);
  g.restore();
  g.save();
  g.strokeStyle = `rgba(${rim},${pulse})`;
  g.lineWidth = 0.09;
  g.strokeRect(b.x0 + 0.045, b.y0 + 0.045, w - 0.09, h - 0.09);
  /* the post and its pennant, standing on the pad's middle */
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const ph = Math.min(1.1, Math.max(0.6, Math.min(w, h) * 0.8));
  g.strokeStyle = '#f2f4f8';
  g.lineWidth = 0.07;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx, cy + ph * 0.45);
  g.lineTo(cx, cy - ph * 0.55);
  g.stroke();
  const wave = t ? Math.sin(t / 200) * 0.05 : 0;
  g.fillStyle = done ? '#ffd65a' : GOAL_GREEN;
  g.beginPath();
  g.moveTo(cx + 0.03, cy - ph * 0.55);
  g.quadraticCurveTo(cx + ph * 0.3, cy - ph * 0.5 + wave, cx + ph * 0.55, cy - ph * 0.38 + wave);
  g.quadraticCurveTo(cx + ph * 0.3, cy - ph * 0.26 - wave, cx + 0.03, cy - ph * 0.2);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(11,16,32,0.6)';
  g.lineWidth = 0.03;
  g.stroke();
  g.restore();
}

/* a coin at (x, y); t: ms for its spin (0 still); taken: a faint outline where it was */
export function drawCoin(g: CanvasRenderingContext2D, x: number, y: number, t = 0, taken = false) {
  const r = 0.27;
  g.save();
  if (taken) {
    g.strokeStyle = 'rgba(255,207,61,0.22)';
    g.lineWidth = 0.04;
    g.setLineDash([0.08, 0.07]);
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
    g.restore();
    return;
  }
  /* the spin: the coin narrows and widens */
  const sx = t ? 0.55 + 0.45 * Math.abs(Math.cos(t / 420 + x * 1.7 + y)) : 1;
  g.translate(x, y);
  g.scale(sx, 1);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.beginPath();
  g.arc(0.03, 0.05, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#c8901a';
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = COIN_GOLD;
  g.beginPath();
  g.arc(0, 0, r * 0.78, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255,248,214,0.85)';
  g.beginPath();
  g.ellipse(-r * 0.25, -r * 0.3, r * 0.22, r * 0.12, -0.6, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#a8740f';
  g.lineWidth = 0.035;
  g.beginPath();
  g.moveTo(0, -r * 0.42);
  g.lineTo(0, r * 0.42);
  g.stroke();
  g.restore();
}
