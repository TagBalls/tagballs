/* Zoom while playing the map in the editor (Play here, editor/playHere.tsx). The wheel, a pinch and the - / = keys move
   the view from the game's normal view (t = 0) out to the whole map (t = 1); Fit jumps between the two. Only Play here
   passes it to the game page (pages/Play.tsx LocalPlay.testZoom): real games, practice, the tutorial and the Sandbox
   never see it, so a wider view stays out of every game that counts (game/fairView.ts).
   t is kept for the editor session (this module), so leaving and coming back finds the same view.
   scripts/editor-test-zoom-test.ts, scripts/editor-pieces-e2e.mjs. */
import { viewScale } from '../game/fairView';

let t = 0;
const subs = new Set<() => void>();
export const testZoomT = () => t;
export function setTestZoomT(v: number) {
  const n = Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
  if (n === t) return;
  t = n;
  subs.forEach((f) => f());
}
export const onTestZoom = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
/* one wheel notch or key press: an eighth of the way */
export const TEST_ZOOM_STEP = 0.125;
/* a wheel event's step: a mouse notch (about 100) an eighth; a trackpad's or pinch's small deltas in proportion */
export const wheelStep = (deltaY: number, pinch: boolean) => Math.max(-TEST_ZOOM_STEP, Math.min(TEST_ZOOM_STEP, (deltaY * (pinch ? 3 : 1) * TEST_ZOOM_STEP) / 100));

/* The renderer's zoom (render.ts Renderer.zoom) for the editor's test play: `base` is the zoom the game would use
   (viewZoomFor: 1, or a side-view map's own), w × h the canvas in css px, mw × mh the map in tiles. t = 0 is base;
   t = 1 shows the whole map (as the whole-map view does, a little margin); between, an even blend in log space.
   A map that already fits at base stays at base. */
export function testZoomOf(base: number, w: number, h: number, mw: number, mh: number, tt: number): number {
  if (!(tt > 0) || !(w > 0) || !(h > 0) || !(mw > 0) || !(mh > 0)) return base;
  const s1 = viewScale(w, h, 1);
  const fit = Math.min(w / (mw * s1), h / (mh * s1)) * 0.94;
  if (fit >= base) return base;
  return base * Math.pow(fit / base, Math.min(1, tt));
}
