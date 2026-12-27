/* Alignment guides for dragged pieces (free objects, contraptions): while one moves, a line shows when its middle
   lines up with another piece's or the map's middle, and a free (Alt) drag snaps onto it. */
type Pt = [number, number];
export interface Guides { x: number | null; y: number | null }

/* `p` lined up against `others` (within tol tiles); `snap` pulls it onto the nearest line */
export function alignTo(p: Pt, others: Pt[], tol: number, snap: boolean): { p: Pt; g: Guides } {
  const out: Pt = [p[0], p[1]];
  const g: Guides = { x: null, y: null };
  for (const ax of [0, 1] as const) {
    let best: number | null = null, bd = tol;
    for (const o of others) {
      const d = Math.abs(o[ax] - p[ax]);
      if (d <= bd + 1e-9) { bd = d; best = o[ax]; }
    }
    if (best === null) continue;
    if (snap) out[ax] = best;
    if (Math.abs(out[ax] - best) < 1e-6) g[ax === 0 ? 'x' : 'y'] = best;
  }
  return { p: out, g };
}

/* the guide lines across the map, in tile units */
export function drawGuides(g: CanvasRenderingContext2D, px: number, w: number, h: number, gd: Guides | null) {
  if (!gd || (gd.x === null && gd.y === null)) return;
  g.save();
  g.strokeStyle = 'rgba(255, 92, 205, 0.9)';
  g.lineWidth = Math.max(0.03, 1.25 * px);
  g.setLineDash([6 * px, 4 * px]);
  g.beginPath();
  if (gd.x !== null) { g.moveTo(gd.x, 0); g.lineTo(gd.x, h); }
  if (gd.y !== null) { g.moveTo(0, gd.y); g.lineTo(w, gd.y); }
  g.stroke();
  g.restore();
}
