/* Art for tethers and Swap (shared/tether.ts, shared/swap.ts), drawn in tile units under and over the balls.
 A rope is in its team's color with a dark edge so it reads over any floor at speed. Slack, it hangs (gravity maps) or
 lies in a soft curve (top-down) and is at its thickest; stretched, it straightens, thins and brightens, and at full
 stretch it glows. Low effects: a plain straight line, no glow or sag animation. */
import { TETHER } from '../../shared/constants';
import { BF_ALIVE } from '../../shared/protocol';

interface RopeBall { id: number; x: number; y: number; flags: number }

const mix = (hex: string, to: number, k: number) => {
  if (!/^#[0-9a-f]{6}/i.test(hex)) return hex;
  const n = parseInt(hex.slice(1, 7), 16);
  const ch = (s: number) => Math.round(((n >> s) & 255) + (to - ((n >> s) & 255)) * k);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
};

/* how stretched a rope this long is: 0 slack, 1 at full stretch */
const ropeTension = (d: number) => Math.max(0, Math.min(1, (d - TETHER.rest) / (TETHER.max - TETHER.rest)));

export function drawTethers(g: CanvasRenderingContext2D, balls: readonly RopeBall[], pairs: readonly number[], color: (id: number) => string, o: { quiet: boolean; gravity: boolean; now: number; hidden?: (id: number) => boolean }) {
  if (pairs.length < 2) return;
  const at = new Map<number, RopeBall>();
  for (const b of balls) if (b.flags & BF_ALIVE && !o.hidden?.(b.id)) at.set(b.id, b);
  g.save();
  g.lineCap = 'round';
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const a = at.get(pairs[i]), b = at.get(pairs[i + 1]);
    if (!a || !b) continue;
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d < 1e-3 || d > TETHER.snap) continue;
    const k = ropeTension(d);
    const base = color(a.id);
    const width = 0.11 - 0.065 * k;
    /* the sag: slack rope hangs (gravity) or bows to one side (top-down), less the tighter it is */
    const slack = Math.max(0, TETHER.rest - d) / TETHER.rest;
    const sag = o.quiet ? 0 : (0.12 + 0.5 * slack) * (1 - k);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const cx = o.gravity ? mx : mx - (dy / d) * sag, cy = o.gravity ? my + sag : my + (dx / d) * sag;
    const path = () => {
      g.beginPath();
      g.moveTo(a.x, a.y);
      if (sag > 0.005) g.quadraticCurveTo(cx, cy, b.x, b.y);
      else g.lineTo(b.x, b.y);
    };
    /* full stretch: a soft glow, so a taut rope reads at a glance */
    if (!o.quiet && k > 0.85) {
      g.globalAlpha = 0.35 * (k - 0.85) / 0.15 * (0.75 + 0.25 * Math.sin(o.now / 70));
      g.strokeStyle = mix(base, 255, 0.4);
      g.lineWidth = width + 0.14;
      path();
      g.stroke();
    }
    g.globalAlpha = 0.85;
    g.strokeStyle = 'rgba(10,12,20,0.75)';
    g.lineWidth = width + 0.05;
    path();
    g.stroke();
    g.globalAlpha = 1;
    g.strokeStyle = mix(base, 255, 0.15 + 0.45 * k);
    g.lineWidth = width;
    path();
    g.stroke();
  }
  g.restore();
}

/* Swap: a bright line between the two spots that fades out, and a ring at each end (render.ts adds the rings) */
const swaps: { ax: number; ay: number; bx: number; by: number; ca: string; cb: string; at: number }[] = [];
const SWAP_MS = 380;
export function addSwapLine(ax: number, ay: number, bx: number, by: number, ca: string, cb: string) {
  swaps.push({ ax, ay, bx, by, ca, cb, at: performance.now() });
  if (swaps.length > 8) swaps.shift();
}
export function drawSwapLines(g: CanvasRenderingContext2D, quiet: boolean) {
  const now = performance.now();
  for (let i = swaps.length - 1; i >= 0; i--) if (now - swaps[i].at > SWAP_MS) swaps.splice(i, 1);
  if (!swaps.length) return;
  g.save();
  g.lineCap = 'round';
  for (const s of swaps) {
    const k = (now - s.at) / SWAP_MS;
    const grad = g.createLinearGradient(s.ax, s.ay, s.bx, s.by);
    grad.addColorStop(0, s.ca);
    grad.addColorStop(1, s.cb);
    g.globalAlpha = quiet ? 0.6 * (1 - k) : 0.95 * (1 - k * k);
    g.strokeStyle = grad;
    g.lineWidth = quiet ? 0.06 : 0.16 * (1 - k * 0.7);
    if (!quiet) g.setLineDash([0.3, 0.16]);
    g.lineDashOffset = -k * 2;
    g.beginPath();
    g.moveTo(s.ax, s.ay);
    g.lineTo(s.bx, s.by);
    g.stroke();
  }
  g.restore();
}
