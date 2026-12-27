export const LOW_LATENCY_CANVAS = true;
export const PIT_CACHE = true;
export const INPUT_NOW = true;
export const FRAME_TIMES = true;
/* SUBPIXEL_CAMERA: while the camera moves, the frame is drawn at the camera's exact position instead of snapped to whole
   pixels (game/render.ts subpixelShift), so the view moves smoothly instead of in whole-pixel steps; still, it's back
   on whole pixels. globalThis.__TB_SUBPIXEL = false before the page loads turns it off to compare. */
export const SUBPIXEL_CAMERA = (globalThis as { __TB_SUBPIXEL?: boolean }).__TB_SUBPIXEL ?? true;
const FLOOR_ONLY_LIVE = true;
export const FLOOR_ONLY = (globalThis as { __TB_FLOOR_ONLY?: boolean }).__TB_FLOOR_ONLY ?? FLOOR_ONLY_LIVE;
