/* Exact hit tests for things that pop you, shared by the server, prediction and the renderer, so a pop happens on
 the frame your ball's edge meets the outline you see, never before and never after. */
import { PHYS } from './constants';

/* The spike outline relative to its center, in tiles: alternating tips and valleys. The renderer draws this. */
export const SPIKE_OUTLINE: [number, number][] = (() => {
  const n = PHYS.spikePoints, out: [number, number][] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const r = i % 2 ? PHYS.spikeInner : PHYS.spikeOuter;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
})();

/* Does a ball of radius r at (x, y) touch the spike centered at (sx, sy)? */
export function spikeTouch(x: number, y: number, r: number, sx: number, sy: number) {
  /* a circle through the star's tips, as in the reference game: the ball meets two tips at once before it could
     reach a valley, so this matches the drawn outline to within half a pixel */
  const dx = x - sx, dy = y - sy;
  return dx * dx + dy * dy < (r + PHYS.spikeOuter) ** 2;
}

/* Does a ball touch the closed gate tile at (tx, ty)? `diag` (a wall corner, 7 9 1 3): a gate corner, only its
   triangle counts. `inset`: a room's own phys.gateInset (portalSit.ts), else the build's. */
export function gateTouch(x: number, y: number, r: number, tx: number, ty: number, diag?: string, inset: number = PHYS.gateInset) {
  const rr = r - inset;
  const nx = Math.max(tx, Math.min(x, tx + 1)), ny = Math.max(ty, Math.min(y, ty + 1));
  const dx = x - nx, dy = y - ny;
  if (dx * dx + dy * dy >= rr * rr) return false;
  if (!diag) return true;
  /* the triangle's corners; inside it, or near enough to one of its sides */
  const T = DIAG_TRI[diag];
  if (!T) return true;
  const px = x - tx, py = y - ty;
  let inside = true;
  for (let i = 0; i < 3; i++) {
    const [ax, ay] = T[i], [bx, by] = T[(i + 1) % 3];
    const ex = bx - ax, ey = by - ay;
    /* the corners run clockwise on screen (y down): inside is to the right of each side */
    if (ex * (py - ay) - ey * (px - ax) < 0) inside = false;
    const l2 = ex * ex + ey * ey;
    const k = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l2));
    const qx = ax + ex * k - px, qy = ay + ey * k - py;
    if (qx * qx + qy * qy < rr * rr) return true;
  }
  return inside;
}
/* the solid triangle of each corner shape, in tile coordinates, clockwise */
const DIAG_TRI: Record<string, [number, number][]> = { '7': [[0, 0], [1, 0], [0, 1]], '9': [[0, 0], [1, 0], [1, 1]], '3': [[1, 0], [1, 1], [0, 1]], '1': [[0, 0], [1, 1], [0, 1]] };

/* A ball moved from (x0, y0) to (x1, y1) this tick and now touches something. Returns the first point along that
 path where it touches, to within a hundredth of a pixel, so the pop is drawn at the contact and not inside. */
export function firstTouch(x0: number, y0: number, x1: number, y1: number, hit: (x: number, y: number) => boolean): [number, number] {
  if (hit(x0, y0)) return [x0, y0];
  let lo = 0, hi = 1;
  for (let i = 0; i < 14; i++) {
    const m = (lo + hi) / 2;
    if (hit(x0 + (x1 - x0) * m, y0 + (y1 - y0) * m)) hi = m;
    else lo = m;
  }
  return [x0 + (x1 - x0) * hi, y0 + (y1 - y0) * hi];
}
