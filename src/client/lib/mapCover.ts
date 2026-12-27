import { isSolidChar, isVoidChar, type ParsedMap } from '../../shared/map';

/* `cover` (Home's map cards): fill a w x h box instead of fitting the whole map in it, so a long side-view map is a
   picture of part of it rather than a thin strip. The scale fills the box (at least COVER_MIN_PX a tile, where the
   static layer draws its detail); the frame is the window with the most going on: floor meeting wall (ledges,
   platforms, corners) and the map's pieces, with some open floor and some wall in it (never a slab of wall or of empty
   air), nearest where the game starts (the flags, else the spawns) among the good ones. Pure, for tests. */
const COVER_MIN_PX = 6;
export function coverFrame(m: Pick<ParsedMap, 'w' | 'h' | 'grid' | 'flags' | 'spawns' | 'features'>, w: number, h: number) {
  const px = Math.max(w / m.w, h / m.h, COVER_MIN_PX);
  const vw = Math.min(m.w, Math.ceil(w / px)), vh = Math.min(m.h, Math.ceil(h / px));
  const pts = m.flags.length ? m.flags : Object.values(m.spawns).flat();
  const fx = pts.length ? pts.reduce((a, f) => a + f.cx, 0) / pts.length : m.w / 2;
  const fy = pts.length ? pts.reduce((a, f) => a + f.cy, 0) / pts.length : m.h / 2;
  const isOpen = (x: number, y: number) => {
    const c = m.grid[y]?.[x];
    return c !== undefined && !isSolidChar(c) && !isVoidChar(c);
  };
  /* summed-area tables (any window's count in four reads): open floor, and "busy" cells: floor beside a wall, and the
     pieces (each worth a few cells) */
  const W = m.w + 1, H = m.h + 1;
  const openT = new Float64Array(W * H), busyT = new Float64Array(W * H);
  const busy = new Float64Array(m.w * m.h);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    if (isOpen(x, y) && (!isOpen(x + 1, y) || !isOpen(x - 1, y) || !isOpen(x, y + 1) || !isOpen(x, y - 1))) busy[y * m.w + x] = 1;
  }
  for (const f of m.features) {
    const x = Math.floor(f.cx), y = Math.floor(f.cy);
    if (x >= 0 && y >= 0 && x < m.w && y < m.h) busy[y * m.w + x] += 4;
  }
  for (let y = 0; y < m.h; y++) {
    let o = 0, b = 0;
    for (let x = 0; x < m.w; x++) {
      o += isOpen(x, y) ? 1 : 0;
      b += busy[y * m.w + x];
      openT[(y + 1) * W + x + 1] = openT[y * W + x + 1] + o;
      busyT[(y + 1) * W + x + 1] = busyT[y * W + x + 1] + b;
    }
  }
  const sum = (t: Float64Array, x0: number, y0: number) => t[(y0 + vh) * W + x0 + vw] - t[y0 * W + x0 + vw] - t[(y0 + vh) * W + x0] + t[y0 * W + x0];
  const step = Math.max(1, Math.round(Math.min(vw, vh) / 8));
  const wins: { x0: number; y0: number; v: number }[] = [];
  let top = 0;
  for (let y0 = 0; y0 <= m.h - vh; y0 += step) {
    for (let x0 = 0; x0 <= m.w - vw; x0 += step) {
      const open = sum(openT, x0, y0) / (vw * vh);
      /* (mostly wall or mostly air: a poor picture) */
      const v = sum(busyT, x0, y0) * (open < 0.2 || open > 0.92 ? 0.25 : 1);
      wins.push({ x0, y0, v });
      top = Math.max(top, v);
    }
  }
  const far = Math.hypot(m.w, m.h) || 1;
  let best = { x0: 0, y0: 0, score: -Infinity };
  for (const k of wins) {
    const score = (top > 0 ? k.v / top : 0) - 0.35 * (Math.hypot(k.x0 + vw / 2 - fx, k.y0 + vh / 2 - fy) / far);
    if (score > best.score) best = { x0: k.x0, y0: k.y0, score };
  }
  return { px, x0: best.x0, y0: best.y0 };
}
