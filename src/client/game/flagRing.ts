import { PHYS } from '../../shared/constants';
const RING_R = PHYS.flagRadius;
const RING_DASH = [0.16, (2 * Math.PI * RING_R) / 8 - 0.16]; // 8 even periods round the circle (was 0.16 / 0.12)
const ringPulse = (t: number) => 0.5 + 0.5 * Math.sin(t * 3);
const ringRadius = (taken: boolean, t: number) => RING_R + (taken ? 0.05 * ringPulse(t) : 0);
const ringAlpha = (taken: boolean, t: number) => 0.45 + 0.35 * (taken ? ringPulse(t) : 0.5);

export function drawFlagRing(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, taken: boolean, t: number) {
  ctx.save();
  ctx.setLineDash(RING_DASH);
  ctx.lineDashOffset = taken ? -t * 0.4 : 0;
  ctx.globalAlpha *= ringAlpha(taken, t);
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.arc(x, y, ringRadius(taken, t), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
