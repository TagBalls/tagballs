/* The 3D view's pixel ratio (view3d.ts resize), kept apart from three.js so a unit test loads it
   (scripts/auto-3d-order-test.ts). Low: 0.6 of the page's size, at most 1280 x 720 pixels (slow-frames). Medium: at most
   1.5x device pixels; High: at most 2x. Auto's 1x pixels step: 1x, as the 2D canvas (V3D_PIXELS, render-3d-lag: it was
   Medium's 1.5x, and on a 5K screen most of a 3D frame's graphics work is per pixel). Auto's size steps scale it all. */
import { V3D_PIXELS } from '../../../shared/clientPerfLive';

export function ratio3d(q: 'high' | 'medium' | 'low', dpr: number, w: number, h: number, autoPixels: boolean, scale: number): number {
  if (q === 'low') return Math.min(0.6, Math.sqrt((1280 * 720) / (w * h))) * scale;
  const most = V3D_PIXELS && autoPixels ? 1 : q === 'medium' ? 1.5 : 2;
  return Math.min(dpr || 1, most) * scale;
}
