/* Easing by time, not by frame (hi-refresh, shared/clientPerfLive.ts PEEK_PER_SEC): a blend that took `k` of the way
   each frame at 60 Hz takes 1 - (1 - k)^(dt * 60) of it over `dt` seconds, so it runs the same at 60, 120 and 240 Hz
   and at an uneven rate (scripts/frame-ease-test.ts). */
const ease60 = (k: number, dt: number) => 1 - Math.pow(1 - k, dt * 60);
/* the stair peek's spot moving to the next stair up (render.ts drawStairPreview): a fifth of the way a 60th of a second */
export const peekEase = (dt: number) => ease60(0.2, dt);
