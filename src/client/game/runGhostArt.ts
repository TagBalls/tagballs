/* Run ghosts (game/runHud.tsx runGhostView): the record's and your best run's balls, translucent rings with a soft
 fill and a small label, drawn under the live balls. Coordinates are tiles (the renderer's world transform). */
import { PHYS } from '../../shared/constants';
import type { RunGhostDraw } from './runHud';

export function drawRunGhosts(ctx: CanvasRenderingContext2D, ghosts: readonly RunGhostDraw[] | undefined, now: number) {
  if (!ghosts?.length) return;
  const R = PHYS.ballRadius;
  ctx.save();
  for (const g of ghosts) {
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = g.color;
    ctx.beginPath();
    ctx.arc(g.x, g.y, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = g.color;
    ctx.lineWidth = 0.05;
    ctx.setLineDash([0.12, 0.08]);
    ctx.lineDashOffset = -(now / 600) % 0.4;
    ctx.beginPath();
    ctx.arc(g.x, g.y, R - 0.02, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.8;
    ctx.font = '600 0.26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(g.label, g.x, g.y - R - 0.08);
  }
  ctx.restore();
}
