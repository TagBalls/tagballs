/* Art for the gravity pieces (shared/pieces.ts): low-gravity and gravity flip zones, grind rails, kickers and magnet
   walls. pieceArt.ts calls in: the static parts go in the map layer, the motion (drifting motes and arrows, rail
   sparks, a magnet's field) each frame, and none of that with Fewer effects. Like the other gravity pieces, zones,
   rails and kickers are drawn faded on a top-down map (where they do nothing), so the editor shows where they are. */
import { FLIP_CHAR, KICKER_CHAR, LOWG_CHAR, MAGNET_CHAR, PIECE, RAIL_CHAR, kickerDir, kickerPts, pieceK, railOf, type KickerPiece, type RailPiece } from '../../shared/simData/pieces';
import { PHYS } from '../../shared/constants';
import { isDiagChar, isSolidChar, type ParsedMap } from '../../shared/map';
import type { BallView } from './client';
import type { PieceLiveOpts } from './pieceArt';

interface Art {
  /* zone cells: x, y, and for a low-gravity one its share */
  low: [number, number, number][];
  flip: [number, number][];
  rails: RailPiece[];
  kickers: KickerPiece[];
  /* magnet cells, and which of their sides face open floor (bits: 1 up, 2 right, 4 down, 8 left) */
  mags: [number, number, number][];
}
const cache = new WeakMap<ParsedMap, Art | null>();
function artOf(m: ParsedMap): Art | null {
  if (cache.has(m)) return cache.get(m)!;
  const a: Art = { low: [], flip: [], rails: [], kickers: [], mags: [] };
  const open = (x: number, y: number) => { const c = m.grid[y]?.[x]; return c !== undefined && !isSolidChar(c) && !isDiagChar(c); };
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const c = m.grid[y][x];
    if (c === LOWG_CHAR) a.low.push([x, y, pieceK(m.def, x, y, c)]);
    else if (c === FLIP_CHAR) a.flip.push([x, y]);
    else if (c === RAIL_CHAR) a.rails.push(railOf(m, x, y));
    else if (c === KICKER_CHAR) a.kickers.push({ x, y, dir: kickerDir(m.def, x, y) });
    else if (c === MAGNET_CHAR) a.mags.push([x, y, (open(x, y - 1) ? 1 : 0) | (open(x + 1, y) ? 2 : 0) | (open(x, y + 1) ? 4 : 0) | (open(x - 1, y) ? 8 : 0)]);
  }
  const out = a.low.length || a.flip.length || a.rails.length || a.kickers.length || a.mags.length ? a : null;
  cache.set(m, out);
  return out;
}

const LOW = '150,125,255', LOW_HI = '205,195,255', FLIP = '255,85,170', FLIP_HI = '255,170,215';
const RAIL = '#6f7c9c', RAIL_TOP = '#f2f6ff', RAIL_DARK = '#2a3245';
const MAG = '#2a3144', MAG_RED = '#e8394d', MAG_STEEL = '#c9d2e3';
const TAU = Math.PI * 2;
/* a steady random number in [0, 1) for a tile and a salt */
const hash = (x: number, y: number, k = 0) => {
  let h = (x * 73856093) ^ (y * 19349663) ^ (k * 83492791);
  h = (h * 1103515245 + 12345) & 0x7fffffff;
  return h / 0x7fffffff;
};
const inBox = (x: number, y: number, X0: number, Y0: number, X1: number, Y1: number, pad = 1) => x >= X0 - pad && x <= X1 + pad && y >= Y0 - pad && y <= Y1 + pad;

/* ---------- the map layer ---------- */
export function drawGravityStatic(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number, fine: boolean) {
  const a = artOf(m);
  if (!a) return;
  const faded = !m.gravity;
  const same = (x: number, y: number, c: string) => m.grid[y]?.[x] === c;
  g.save();
  if (faded) g.globalAlpha = 0.45;
  /* low gravity: a soft violet wash (deeper the lighter it is), specks hanging in it, and its edge picked out */
  for (const [x, y, k] of a.low) {
    if (!inBox(x, y, X0, Y0, X1, Y1)) continue;
    g.fillStyle = `rgba(${LOW},${(0.1 + (1 - k) * 0.12).toFixed(3)})`;
    g.fillRect(x, y, 1, 1);
    if (fine) {
      g.fillStyle = `rgba(${LOW_HI},0.35)`;
      for (let i = 0; i < 3; i++) {
        g.beginPath();
        g.arc(x + 0.12 + hash(x, y, i) * 0.76, y + 0.12 + hash(x, y, i + 7) * 0.76, 0.025 + hash(x, y, i + 3) * 0.02, 0, TAU);
        g.fill();
      }
    }
    edge(g, x, y, (dx, dy) => same(x + dx, y + dy, LOWG_CHAR), `rgba(${LOW},0.6)`);
  }
  /* gravity flip: a pink wash with an up arrow in each tile, so you can read which way you'll fall */
  for (const [x, y] of a.flip) {
    if (!inBox(x, y, X0, Y0, X1, Y1)) continue;
    g.fillStyle = `rgba(${FLIP},0.14)`;
    g.fillRect(x, y, 1, 1);
    g.strokeStyle = `rgba(${FLIP_HI},0.5)`;
    g.lineWidth = 0.07;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(x + 0.5, y + 0.78); g.lineTo(x + 0.5, y + 0.24);
    g.moveTo(x + 0.3, y + 0.44); g.lineTo(x + 0.5, y + 0.24); g.lineTo(x + 0.7, y + 0.44);
    g.stroke();
    edge(g, x, y, (dx, dy) => same(x + dx, y + dy, FLIP_CHAR), `rgba(${FLIP},0.65)`);
  }
  /* kickers: a solid orange wedge under the curve, its riding face rimmed */
  for (const k of a.kickers) {
    if (!inBox(k.x, k.y, X0, Y0, X1, Y1)) continue;
    const { pts } = kickerPts(k, 12);
    const foot = pts[0], back = pts[pts.length - 1];
    g.beginPath();
    g.moveTo(foot[0], foot[1]);
    for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
    /* along the floor (or ceiling) back to the foot */
    g.lineTo(back[0] + (foot[0] - back[0]), back[1]);
    g.closePath();
    const ceil = k.dir === 1 || k.dir === 3;
    const grad = g.createLinearGradient(0, k.y + (ceil ? 1 : 0.5), 0, k.y + (ceil ? 0.5 : 1));
    grad.addColorStop(0, '#ffab40');
    grad.addColorStop(1, '#c8610f');
    g.fillStyle = grad;
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 0.04;
    g.stroke();
    if (fine) {
      /* slats across the face */
      g.strokeStyle = 'rgba(120,50,0,0.35)';
      g.lineWidth = 0.025;
      g.beginPath();
      for (let i = 3; i < pts.length - 1; i += 3) {
        g.moveTo(pts[i][0], pts[i][1]);
        g.lineTo(pts[i][0], back[1]);
      }
      g.stroke();
    }
    g.strokeStyle = '#ffe2b0';
    g.lineWidth = 0.06;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1, -1)) g.lineTo(p[0], p[1]);
    g.stroke();
  }
  for (const r of a.rails) {
    if (Math.max(r.ax, r.bx) < X0 - 1 || Math.min(r.ax, r.bx) > X1 + 1 || Math.max(r.ay, r.by) < Y0 - 1 || Math.min(r.ay, r.by) > Y1 + 1) continue;
    drawRail(g, m, r);
  }
  g.restore();
  drawMagnets(g, m, a, X0, Y0, X1, Y1, fine);
}
function drawRail(g: CanvasRenderingContext2D, m: ParsedMap, r: RailPiece) {
  {
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(0,0,0,0.32)';
    g.lineWidth = 0.14;
    g.beginPath();
    g.moveTo(r.ax + 0.05, r.ay + 0.1); g.lineTo(r.bx + 0.05, r.by + 0.1);
    g.stroke();
    /* posts: down to the floor when it's within four tiles, else a short bracket */
    g.strokeStyle = '#5a6684';
    g.lineWidth = 0.07;
    g.beginPath();
    if (r.post) for (let t = 1; t < r.len; t += 2) {
      const px = r.ax + r.ux * t, py = r.ay + r.uy * t;
      let fy = -1;
      for (let yy = Math.floor(py + 0.1); yy <= py + 4; yy++) if (isSolidChar(m.grid[yy]?.[Math.floor(px)] ?? '#')) { fy = yy; break; }
      g.moveTo(px, py + 0.05);
      g.lineTo(px, fy > 0 ? fy : py + 0.35);
    }
    g.stroke();
    g.strokeStyle = RAIL;
    g.lineWidth = 0.16;
    g.beginPath();
    g.moveTo(r.ax, r.ay + 0.06); g.lineTo(r.bx, r.by + 0.06);
    g.stroke();
    g.strokeStyle = RAIL_TOP;
    g.lineWidth = 0.06;
    g.beginPath();
    g.moveTo(r.ax, r.ay); g.lineTo(r.bx, r.by);
    g.stroke();
    g.fillStyle = RAIL_DARK;
    for (const [ex, ey] of [[r.ax, r.ay], [r.bx, r.by]]) {
      g.beginPath();
      g.arc(ex, ey + 0.03, 0.07, 0, TAU);
      g.fill();
    }
  }
}
function drawMagnets(g: CanvasRenderingContext2D, m: ParsedMap, a: Art, X0: number, Y0: number, X1: number, Y1: number, fine: boolean) {
  void m;
  /* magnet walls: a dark steel block with a red and steel pole stripe along each face that looks onto floor, and a
     horseshoe in the middle (drawn on any map: they work top-down too) */
  for (const [x, y, sides] of a.mags) {
    if (!inBox(x, y, X0, Y0, X1, Y1)) continue;
    g.fillStyle = MAG;
    g.fillRect(x, y, 1, 1);
    const band = 0.14;
    for (const [bit, rx, ry, rw, rh] of [[1, x, y, 1, band], [2, x + 1 - band, y, band, 1], [4, x, y + 1 - band, 1, band], [8, x, y, band, 1]] as const) {
      if (!(sides & bit)) continue;
      /* alternating red and steel, like a magnet's poles */
      const n = 4;
      for (let i = 0; i < n; i++) {
        g.fillStyle = i % 2 ? MAG_STEEL : MAG_RED;
        if (rw > rh) g.fillRect(rx + (i * rw) / n, ry, rw / n, rh);
        else g.fillRect(rx, ry + (i * rh) / n, rw, rh / n);
      }
    }
    if (fine) {
      g.lineWidth = 0.09;
      g.lineCap = 'butt';
      g.strokeStyle = MAG_RED;
      g.beginPath();
      g.arc(x + 0.5, y + 0.46, 0.17, 0, Math.PI);
      g.stroke();
      g.beginPath();
      g.moveTo(x + 0.33, y + 0.46); g.lineTo(x + 0.33, y + 0.3);
      g.moveTo(x + 0.67, y + 0.46); g.lineTo(x + 0.67, y + 0.3);
      g.stroke();
      g.strokeStyle = MAG_STEEL;
      g.beginPath();
      g.moveTo(x + 0.33, y + 0.3); g.lineTo(x + 0.33, y + 0.22);
      g.moveTo(x + 0.67, y + 0.3); g.lineTo(x + 0.67, y + 0.22);
      g.stroke();
    }
  }
}
/* a zone's outline: each side whose neighbour isn't the same zone */
function edge(g: CanvasRenderingContext2D, x: number, y: number, same: (dx: number, dy: number) => boolean, color: string) {
  g.fillStyle = color;
  const w = 0.05;
  if (!same(0, -1)) g.fillRect(x, y, 1, w);
  if (!same(0, 1)) g.fillRect(x, y + 1 - w, 1, w);
  if (!same(-1, 0)) g.fillRect(x, y, w, 1);
  if (!same(1, 0)) g.fillRect(x + 1 - w, y, w, 1);
}

/* ---------- each frame (under the balls) ---------- */
export function drawGravityUnder(g: CanvasRenderingContext2D, m: ParsedMap, balls: BallView[], o: PieceLiveOpts) {
  const a = artOf(m);
  if (!a || o.quiet) return;
  const t = o.now / 1000;
  if (m.gravity) {
    /* low gravity: specks drifting slowly up and swaying, one in every other tile */
    g.fillStyle = `rgba(${LOW_HI},0.55)`;
    for (const [x, y] of a.low) {
      if ((x + y) & 1 || !o.inView(x + 0.5, y + 0.5, 1)) continue;
      const ph = hash(x, y, 11), f = (t * 0.18 + ph) % 1;
      const px = x + 0.2 + hash(x, y, 12) * 0.6 + Math.sin(t * 1.3 + ph * 9) * 0.12, py = y + 1 - f;
      g.globalAlpha = Math.sin(f * Math.PI) * 0.9;
      g.beginPath();
      g.arc(px, py, 0.045, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
    /* gravity flip: small arrows rising through the zone */
    g.strokeStyle = `rgba(${FLIP_HI},0.6)`;
    g.lineWidth = 0.05;
    g.lineCap = 'round';
    g.beginPath();
    for (const [x, y] of a.flip) {
      if ((x * 3 + y) % 3 || !o.inView(x + 0.5, y + 0.5, 1)) continue;
      const f = (t * 0.7 + hash(x, y, 5)) % 1, px = x + 0.25 + hash(x, y, 6) * 0.5, py = y + 1 - f;
      g.moveTo(px - 0.1, py + 0.1); g.lineTo(px, py); g.lineTo(px + 0.1, py + 0.1);
    }
    g.stroke();
    /* rails: sparks off every ball grinding one fast, thrown back the way it came */
    if (a.rails.length) for (const b of balls) {
      if (b.cannon || !o.inView(b.x, b.y, 2)) continue;
      for (const r of a.rails) {
        const along = (b.x - r.ax) * r.ux + (b.y - r.ay) * r.uy;
        if (along < 0 || along > r.len) continue;
        const h = (b.x - r.ax) * r.nx + (b.y - r.ay) * r.ny - PHYS.ballRadius;
        const vt = b.vx * r.ux + b.vy * r.uy;
        if (Math.abs(h) > 0.06 || Math.abs(vt) < PIECE.railMin) continue;
        const cx = b.x - r.nx * PHYS.ballRadius, cy = b.y - r.ny * PHYS.ballRadius, s = -Math.sign(vt);
        const n = Math.min(6, 2 + Math.floor(Math.abs(vt) / 3));
        g.strokeStyle = 'rgba(255,200,90,0.85)';
        g.lineWidth = 0.035;
        g.beginPath();
        for (let i = 0; i < n; i++) {
          const k = hash(Math.floor(o.now / 50), i, b.id), len = 0.15 + k * 0.3, up = 0.1 + hash(i, Math.floor(o.now / 50), 3) * 0.5;
          g.moveTo(cx, cy);
          g.lineTo(cx + (r.ux * s + r.nx * up) * len, cy + (r.uy * s + r.ny * up) * len);
        }
        g.stroke();
        break;
      }
    }
  }
  /* magnets: a faint field line sliding in toward each open face */
  if (a.mags.length) {
    const f = 1 - ((t * 0.9) % 1), d = 0.1 + f * 1.4;
    g.strokeStyle = `rgba(232,57,77,${(0.28 * (1 - f)).toFixed(3)})`;
    g.lineWidth = 0.04;
    g.beginPath();
    for (const [x, y, sides] of a.mags) {
      if (!o.inView(x + 0.5, y + 0.5, 2)) continue;
      if (sides & 1) { g.moveTo(x + 0.1, y - d); g.lineTo(x + 0.9, y - d); }
      if (sides & 4) { g.moveTo(x + 0.1, y + 1 + d); g.lineTo(x + 0.9, y + 1 + d); }
      if (sides & 8) { g.moveTo(x - d, y + 0.1); g.lineTo(x - d, y + 0.9); }
      if (sides & 2) { g.moveTo(x + 1 + d, y + 0.1); g.lineTo(x + 1 + d, y + 0.9); }
    }
    g.stroke();
  }
}
