/* The path a boost streak follows: the last `len` tiles of a ball's position history (render.ts trailFade keeps 320 ms
   of it), newest first, written into `out` as x,y pairs (reused, no new list a frame). A streak drawn along this keeps
   the old leg where the ball was after a wall bounce; drawn along minus the current velocity it swung to the new
   heading in one frame. If the history is shorter than `len`, the last leg runs on straight along its own direction,
   so the length is as before. Returns the number of points. */
type Pt = { x: number; y: number };
export function streakPath(h: Pt[] | undefined, x: number, y: number, vx: number, vy: number, len: number, out: number[]): number {
  out[0] = x;
  out[1] = y;
  let n = 1, left = len, px = x, py = y, dx = 0, dy = 0, have = false;
  if (h) {
    for (let i = h.length - 1; i >= 0 && left > 1e-6; i--) {
      const sx = h[i].x - px, sy = h[i].y - py, d = Math.hypot(sx, sy);
      if (d < 1e-6) continue;
      dx = sx / d;
      dy = sy / d;
      have = true;
      const t = Math.min(d, left);
      px += dx * t;
      py += dy * t;
      left -= t;
      out[n * 2] = px;
      out[n * 2 + 1] = py;
      n++;
    }
  }
  if (left > 1e-6) {
    if (!have) {
      const sp = Math.hypot(vx, vy) || 1;
      dx = -vx / sp;
      dy = -vy / sp;
    }
    out[n * 2] = px + dx * left;
    out[n * 2 + 1] = py + dy * left;
    n++;
  }
  return n;
}
