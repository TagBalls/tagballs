/* The showboat clock over a ball. The rule itself (when a carrier is showboating, SHOWBOAT CAP and DENIED) is shared
   with the server in src/shared/showboat.ts and re-exported here, so client imports keep working. */
import { SHOWBOAT, fmtShowboat } from '../../shared/showboat';

export * from '../../shared/showboat';

/* Whether the clock shows at `ms` parked, and how opaque: null before SHOWBOAT.show, then a short fade in
   (none with fewer effects). Live play, replays and spectators all draw through drawShowboat, so one rule. */
function showboatClock(ms: number, reduce: boolean): { alpha: number } | null {
  if (ms < SHOWBOAT.show) return null;
  return { alpha: reduce ? 1 : Math.min(1, (ms - SHOWBOAT.show) / SHOWBOAT.showFade) };
}

/* The clock over a ball, in screen pixels: a small dark pill whose bottom center is at (x, y), gold "Showboat 0:07"
   with even-width digits so it doesn't jiggle as it counts. Every 10 s it gives a little pulse (not with fewer
   effects). */
export function drawShowboat(g: CanvasRenderingContext2D, x: number, y: number, ms: number, dpr: number, reduce: boolean) {
  const shown = showboatClock(ms, reduce);
  if (!shown) return;
  const label = 'Showboat';
  const time = fmtShowboat(ms);
  const s = dpr;
  const labelFont = `600 ${10 * s}px "Inter Variable", system-ui, sans-serif`;
  const timeFont = `800 ${11 * s}px "Inter Variable", system-ui, sans-serif`;
  g.save();
  g.font = timeFont;
  const digitW = Math.max(...'0123456789'.split('').map((c) => g.measureText(c).width));
  const colonW = g.measureText(':').width;
  const timeW = [...time].reduce((a, c) => a + (c === ':' ? colonW : digitW), 0);
  g.font = labelFont;
  const labelW = g.measureText(label).width;
  const padX = 7 * s, gap = 4 * s, h = 16 * s;
  const w = padX * 2 + labelW + gap + timeW;
  /* (fade in: showboatClock) then a pop each 10 s */
  let alpha = shown.alpha, scale = 1, glow = 0;
  if (!reduce) {
    const into = (ms % 10000) / 450;
    if (ms >= 10000 && into < 1) {
      const k = Math.sin(into * Math.PI);
      scale = 1 + 0.16 * k;
      glow = k;
    }
  }
  g.globalAlpha = alpha;
  g.translate(x, y - h / 2);
  g.scale(scale, scale);
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, h / 2);
  g.shadowColor = glow ? `rgba(255,210,63,${0.7 * glow})` : 'rgba(0,0,0,0.45)';
  g.shadowBlur = (glow ? 12 * glow : 4) * s;
  g.shadowOffsetY = glow ? 0 : 1 * s;
  g.fillStyle = 'rgba(20,17,8,0.86)';
  g.fill();
  g.shadowColor = 'transparent';
  g.shadowBlur = 0;
  g.shadowOffsetY = 0;
  g.lineWidth = 1 * s;
  g.strokeStyle = `rgba(255,210,63,${0.5 + 0.4 * glow})`;
  g.stroke();
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  let cx = -w / 2 + padX;
  const cy = 0.5 * s;
  g.font = labelFont;
  g.fillStyle = '#f3d98a';
  g.fillText(label, cx, cy);
  cx += labelW + gap;
  g.font = timeFont;
  g.fillStyle = '#ffd23f';
  g.textAlign = 'center';
  for (const c of time) {
    const cw = c === ':' ? colonW : digitW;
    g.fillText(c, cx + cw / 2, c === ':' ? cy - 0.5 * s : cy);
    cx += cw;
  }
  g.restore();
}
