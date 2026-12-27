import { charAt, diagOpensToVoid, isDiagChar, isSolidChar, isVoidChar, tileOutline, type ParsedMap } from '../../shared/map';
import { WALL_TRIMS, area2, parseStyle, parseTrim, trimOnEdge, trimStr, type Pt, type TrimSpec, type WallSide, type WallTex, type WallTrim } from '../../shared/wallShapes';

/* (Auto's layer and its Full set are the map maker's choice, decor/level.ts, not a player setting: the old decorFull
   setting is gone and a stored one is ignored) */
export const DECO = { styles: true, borders: false, low: false, decor: true };
export function setMapDeco(o: Partial<typeof DECO>) {
  let changed = false;
  for (const k of Object.keys(o) as (keyof typeof DECO)[]) {
    if (o[k] !== undefined && DECO[k] !== o[k]) { DECO[k] = o[k]!; changed = true; }
  }
  return changed;
}
export const decoKey = () => `${+DECO.styles}${+DECO.borders}${+DECO.low}${+DECO.decor}`;

interface DecoPal { wall: string; wallTop: string; wallShade: string; wallEdge: string }

/* ---------- pieces and drawn walls ---------- */

/* Adds every curved piece's and closed drawn wall's outline to the current path (moved by dx, dy). */
export function shapePath(g: CanvasRenderingContext2D, m: ParsedMap, dx = 0, dy = 0) {
  const poly = (pts: readonly Pt[]) => {
    g.moveTo(pts[0][0] + dx, pts[0][1] + dy);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0] + dx, pts[i][1] + dy);
    g.closePath();
  };
  for (const p of m.wallPieces ?? []) for (const pts of p.polys) poly(pts);
  /* (a CAD wall's holes wind against its outside, so the nonzero fill leaves them open; ghosts are drawn apart) */
  for (const d of m.drawn ?? []) if (d.closed && !d.ghost) {
    poly(d.pts);
    for (const h of d.holes ?? []) poly(h);
  }
}
/* a closed drawn wall's outline with its holes, as one path (fill or clip it even-odd) */
export function wallRingsPath(g: CanvasRenderingContext2D, d: { pts: readonly Pt[]; holes?: readonly Pt[][] }) {
  g.beginPath();
  for (const r of [d.pts, ...(d.holes ?? [])]) {
    g.moveTo(r[0][0], r[0][1]);
    for (let i = 1; i < r.length; i++) g.lineTo(r[i][0], r[i][1]);
    g.closePath();
  }
}

/* the drawn lines' look: a thin wall with round ends */
const LINE_W = 0.14;
export function drawnLinePath(g: CanvasRenderingContext2D, pts: readonly Pt[], closed = false) {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  if (closed) g.closePath();
}
/* Open drawn walls (lines), in the wall color or their texture's, edged like walls. */
export function drawDrawnLines(g: CanvasRenderingContext2D, m: ParsedMap, pal: DecoPal, matColor: (mat: string) => string | null) {
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const d of m.drawn ?? []) {
    if (d.closed || d.ghost) continue;
    drawnLinePath(g, d.pts);
    g.strokeStyle = pal.wallEdge;
    g.lineWidth = LINE_W + 0.08;
    g.stroke();
    const tex = DECO.styles ? parseStyle(d.style).tex : undefined;
    g.strokeStyle = (d.mat && matColor(d.mat)) || (tex ? TEX[tex].base : pal.wall);
    g.lineWidth = LINE_W;
    g.stroke();
    /* a material on some segments only: those segments in its color */
    if (d.em) {
      for (let i = 0; i + 1 < d.pts.length; i++) {
        const mt = d.em[i];
        if (!mt) continue;
        g.strokeStyle = matColor(mt) ?? pal.wall;
        g.beginPath();
        g.moveTo(d.pts[i][0], d.pts[i][1]);
        g.lineTo(d.pts[i + 1][0], d.pts[i + 1][1]);
        g.stroke();
      }
    }
  }
}

/* What CAD walls show on top: ghosts (no collision) faint and dashed, deadly edges as a red hot edge, one-way lines with
   arrows the way you may cross, and edges of a material of their own along closed walls. */
export function drawCadMarks(g: CanvasRenderingContext2D, m: ParsedMap, pal: DecoPal, matColor: (mat: string) => string | null) {
  for (const d of m.drawn ?? []) {
    if (!d.cad) continue;
    const rings = d.closed ? [d.pts, ...(d.holes ?? [])] : [d.pts];
    if (d.ghost) {
      g.save();
      g.globalAlpha = 0.38;
      g.fillStyle = (d.mat && matColor(d.mat)) || (d.style && DECO.styles && parseStyle(d.style).tex ? TEX[parseStyle(d.style).tex!].base : pal.wall);
      g.strokeStyle = g.fillStyle;
      if (d.closed) {
        wallRingsPath(g, d);
        g.fill('evenodd');
      } else {
        g.lineCap = 'round';
        g.lineWidth = LINE_W;
        drawnLinePath(g, d.pts);
        g.stroke();
      }
      g.globalAlpha = 0.7;
      g.setLineDash([0.18, 0.14]);
      g.lineWidth = 0.05;
      g.strokeStyle = 'rgba(255,255,255,0.75)';
      for (const r of rings) { drawnLinePath(g, r, !!d.closed); g.stroke(); }
      g.restore();
      continue;
    }
    if (d.closed && d.em) {
      g.save();
      g.lineWidth = 0.12;
      g.lineCap = 'round';
      for (let i = 0; i < d.pts.length; i++) {
        const mt = d.em[i];
        if (!mt) continue;
        const a = d.pts[i], b = d.pts[(i + 1) % d.pts.length];
        g.strokeStyle = matColor(mt) ?? pal.wall;
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.stroke();
      }
      g.restore();
    }
    if (d.deadly) {
      g.save();
      g.lineJoin = 'round';
      g.lineCap = 'round';
      const trace = (r: [number, number][]) => {
        g.beginPath();
        g.moveTo(r[0][0], r[0][1]);
        for (let i = 1; i < r.length; i++) g.lineTo(r[i][0], r[i][1]);
        if (d.closed) g.closePath();
      };
      for (const r of rings) {
        if (r.length < 2) continue;
        trace(r);
        g.strokeStyle = 'rgba(255,60,80,0.22)';
        g.lineWidth = 0.3;
        g.stroke();
        g.strokeStyle = '#ff4d5e';
        g.lineWidth = 0.11;
        g.stroke();
        g.strokeStyle = 'rgba(255,214,220,0.9)';
        g.lineWidth = 0.03;
        g.stroke();
      }
      g.restore();
    }
    if (d.ow && !d.closed) {
      /* arrows across the line, the way through */
      g.save();
      g.strokeStyle = 'rgba(255,236,150,0.95)';
      g.lineWidth = 0.06;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      let along = 0.3;
      for (let i = 0; i + 1 < d.pts.length; i++) {
        const a = d.pts[i], b = d.pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
        if (l < 1e-6) continue;
        const nx = (-dy / l) * d.ow, ny = (dx / l) * d.ow, ux = dx / l, uy = dy / l;
        for (; along < l; along += 0.6) {
          const cx = a[0] + ux * along, cy = a[1] + uy * along;
          g.beginPath();
          g.moveTo(cx - ux * 0.14 - nx * 0.04, cy - uy * 0.14 - ny * 0.04);
          g.lineTo(cx + nx * 0.14, cy + ny * 0.14);
          g.lineTo(cx + ux * 0.14 - nx * 0.04, cy + uy * 0.14 - ny * 0.04);
          g.stroke();
        }
        along -= l;
      }
      g.restore();
    }
  }
}

/* which piece covers each cell (its index + 1), per map */
const pieceCells = new WeakMap<ParsedMap, Int16Array>();
function pieceAt(m: ParsedMap, x: number, y: number) {
  let a = pieceCells.get(m);
  if (!a) {
    a = new Int16Array(m.w * m.h);
    (m.wallPieces ?? []).forEach((p, i) => {
      for (let j = 0; j < p.h; j++) for (let k = 0; k < p.w; k++) if (p.cover[j * p.w + k]) a![(p.y + j) * m.w + p.x + k] = i + 1;
    });
    pieceCells.set(m, a);
  }
  return a[y * m.w + x] - 1;
}

/* Sets the path to the wall inside one cell: its square, its corner triangle or its piece's shape (callers clip to the
   cell as well). False when the cell has no wall of its own. */
export function cellWallPath(g: CanvasRenderingContext2D, m: ParsedMap, x: number, y: number) {
  g.beginPath();
  const cov = m.cover?.[y * m.w + x] ?? 0;
  if (cov === 1) {
    const p = m.wallPieces![pieceAt(m, x, y)];
    if (!p) return false;
    for (const pts of p.polys) {
      g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.closePath();
    }
    return true;
  }
  if (cov === 2) return false;
  const c = m.grid[y][x];
  if (isVoidChar(c)) return false;
  const poly = tileOutline(c, x, y);
  if (!poly) return false;
  g.moveTo(poly[0][0], poly[0][1]);
  for (const q of poly.slice(1)) g.lineTo(q[0], q[1]);
  g.closePath();
  return true;
}

/* The lit and shaded faces of curved pieces and closed drawn walls, as the bevel on square walls: each edge lit when
   it looks up or left, shaded otherwise. Sides that sit against another wall get none. */
export function drawShapeBevel(g: CanvasRenderingContext2D, m: ParsedMap, pal: DecoPal) {
  const solidAt = (x: number, y: number) => {
    const c = charAt(m, x, y);
    return (isSolidChar(c) || isDiagChar(c)) && !(m.cover?.[y * m.w + x] === 2);
  };
  const one = (pts: readonly Pt[], open: (a: Pt, b: Pt) => boolean, clip = true) => {
    g.save();
    if (clip) {
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
      g.closePath();
      g.clip();
    }
    g.lineWidth = 0.26;
    g.lineCap = 'round';
    for (const want of [true, false]) {
      g.strokeStyle = want ? pal.wallTop : pal.wallShade;
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i] as Pt, b = pts[(i + 1) % pts.length] as Pt;
        if (lit(pts as Pt[], i) !== want || !open(a, b)) continue;
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
      }
      g.stroke();
    }
    g.restore();
  };
  for (const p of m.wallPieces ?? []) for (const pts of p.polys) {
    one(pts, (a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      const ox = (a[0] + b[0]) / 2 + (dy / l) * 0.05, oy = (a[1] + b[1]) / 2 - (dx / l) * 0.05;
      const cx = Math.floor(ox), cy = Math.floor(oy);
      /* against a wall outside the piece: no face */
      return !(cx < p.x || cy < p.y || cx >= p.x + p.w || cy >= p.y + p.h) ? true : !solidAt(cx, cy);
    });
  }
  for (const d of m.drawn ?? []) {
    if (!d.closed || d.ghost) continue;
    if (!d.holes) one(area2(d.pts) < 0 ? d.pts.slice().reverse() : d.pts, () => true);
    else {
      /* a wall with holes: clip to all of it; every ring has the wall on its right (outside clockwise, holes not) */
      g.save();
      wallRingsPath(g, d);
      g.clip('evenodd');
      for (const r of [d.pts, ...d.holes]) one(r, () => true, false);
      g.restore();
    }
  }
}

/* ---------- textures ---------- */

function hash(x: number, y: number, k = 0) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(k, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/* each texture's own colors: they mean the same on every pack, and stay mid-dark so walls read as walls */
const TEX: Record<WallTex, { base: string; line: string; hi: string; lo: string }> = {
  brick: { base: '#9a4630', line: '#4a2318', hi: '#b5583d', lo: '#7d3826' },
  stone: { base: '#767c86', line: '#3d4148', hi: '#8c939e', lo: '#666b74' },
  metal: { base: '#5d6b7c', line: '#2f3843', hi: '#8796a8', lo: '#4c5867' },
  hedge: { base: '#2f6a35', line: '#1d4522', hi: '#4c8f45', lo: '#3a7a3c' },
  ice: { base: '#8fc9e3', line: '#5d9fbf', hi: '#e6f6ff', lo: '#7ab7d4' },
  wood: { base: '#8e5b2e', line: '#55351a', hi: '#a8703c', lo: '#7a4c25' },
  slab: { base: '#a8977a', line: '#5e5341', hi: '#c2b293', lo: '#968668' },
  marble: { base: '#d6d2c9', line: '#8a8794', hi: '#eeebe4', lo: '#c4bfb4' },
};
export const texBase = (t: WallTex) => TEX[t].base;

/* Paints one cell [x, x+1] x [y, y+1] of a texture (the caller clips to the cell's wall). */
function paintTex(g: CanvasRenderingContext2D, tex: WallTex, x: number, y: number, detail: boolean) {
  const T = TEX[tex];
  g.fillStyle = T.base;
  g.fillRect(x, y, 1, 1);
  if (!detail) return;
  const line = (x0: number, y0: number, x1: number, y1: number) => { g.moveTo(x0, y0); g.lineTo(x1, y1); };
  switch (tex) {
    case 'brick': {
      /* rows a quarter tile tall, bricks half a tile long, every other row set over by a quarter */
      for (let r = 0; r < 4; r++) {
        const yy = y + r * 0.25, row = y * 4 + r, off = (row & 1) * 0.25;
        for (let bx = Math.floor((x - off) / 0.5) * 0.5 + off; bx < x + 1; bx += 0.5) {
          const v = hash(Math.round(bx * 2), row, 1);
          g.fillStyle = v < 0.33 ? T.lo : v > 0.75 ? T.hi : T.base;
          g.fillRect(bx, yy, 0.5, 0.25);
        }
      }
      g.strokeStyle = T.line;
      g.lineWidth = 0.035;
      g.beginPath();
      for (let r = 0; r < 4; r++) {
        const yy = y + r * 0.25, off = ((y * 4 + r) & 1) * 0.25;
        line(x, yy, x + 1, yy);
        for (let bx = Math.floor((x - off) / 0.5) * 0.5 + off; bx <= x + 1; bx += 0.5) line(bx, yy, bx, yy + 0.25);
      }
      g.stroke();
      break;
    }
    case 'stone': {
      /* half-tile blocks, rows set over by a quarter, each its own shade, lit along the top */
      for (let r = 0; r < 2; r++) {
        const yy = y + r * 0.5, row = y * 2 + r, off = (row & 1) * 0.25;
        for (let bx = Math.floor((x - off) / 0.5) * 0.5 + off; bx < x + 1; bx += 0.5) {
          const v = hash(Math.round(bx * 4), row, 2);
          g.fillStyle = v < 0.3 ? T.lo : v > 0.7 ? T.hi : T.base;
          g.fillRect(bx, yy, 0.5, 0.5);
          g.fillStyle = 'rgba(255,255,255,0.12)';
          g.fillRect(bx + 0.03, yy + 0.03, 0.44, 0.05);
        }
      }
      g.strokeStyle = T.line;
      g.lineWidth = 0.045;
      g.beginPath();
      for (let r = 0; r < 2; r++) {
        const yy = y + r * 0.5, off = ((y * 2 + r) & 1) * 0.25;
        line(x, yy, x + 1, yy);
        for (let bx = Math.floor((x - off) / 0.5) * 0.5 + off; bx <= x + 1; bx += 0.5) line(bx, yy, bx, yy + 0.5);
      }
      g.stroke();
      break;
    }
    case 'metal': {
      /* one plate per tile: brushed streaks, a seam round it and a bolt in each corner */
      g.strokeStyle = 'rgba(255,255,255,0.07)';
      g.lineWidth = 0.02;
      g.beginPath();
      for (let k = 1; k < 8; k++) line(x, y + k / 8, x + 1, y + k / 8);
      g.stroke();
      g.strokeStyle = T.line;
      g.lineWidth = 0.05;
      g.strokeRect(x, y, 1, 1);
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.lineWidth = 0.025;
      g.beginPath();
      line(x + 0.04, y + 0.05, x + 0.96, y + 0.05);
      line(x + 0.04, y + 0.05, x + 0.04, y + 0.96);
      g.stroke();
      for (const [bx, by] of [[0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86]]) {
        g.fillStyle = T.line;
        g.beginPath();
        g.arc(x + bx, y + by, 0.045, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = T.hi;
        g.beginPath();
        g.arc(x + bx - 0.012, y + by - 0.012, 0.018, 0, Math.PI * 2);
        g.fill();
      }
      break;
    }
    case 'hedge': {
      /* leaves from this cell and its neighbours, so clumps run over tile seams */
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const cx = x + i, cy = y + j;
        for (let k = 0; k < 9; k++) {
          const px = cx + hash(cx, cy, 10 + k), py = cy + hash(cx, cy, 30 + k);
          if (px < x - 0.2 || px > x + 1.2 || py < y - 0.2 || py > y + 1.2) continue;
          const v = hash(cx, cy, 50 + k);
          g.fillStyle = v < 0.35 ? T.line : v < 0.75 ? T.lo : T.hi;
          g.beginPath();
          g.ellipse(px, py, 0.13 + v * 0.06, 0.09 + v * 0.04, v * 6, 0, Math.PI * 2);
          g.fill();
        }
      }
      break;
    }
    case 'ice': {
      /* frosted diagonal streaks on a world grid, and a crack here and there */
      g.strokeStyle = 'rgba(255,255,255,0.45)';
      g.lineWidth = 0.03;
      g.beginPath();
      const s0 = Math.floor((x + y) / 0.45) * 0.45;
      for (let s = s0; s < x + y + 2; s += 0.45) line(s - y, y, s - y - 1, y + 1);
      g.stroke();
      if (hash(x, y, 7) < 0.4) {
        g.strokeStyle = T.line;
        g.lineWidth = 0.03;
        g.beginPath();
        const a = hash(x, y, 8), b = hash(x, y, 9);
        g.moveTo(x + 0.2 + a * 0.3, y + 0.15);
        g.lineTo(x + 0.45 + b * 0.2, y + 0.5);
        g.lineTo(x + 0.35 + a * 0.4, y + 0.85);
        g.stroke();
      }
      break;
    }
    case 'wood': {
      /* planks a third of a tile wide running across, butt joints staggered by row, a little grain */
      for (let r = 0; r < 3; r++) {
        const yy = y + r / 3, row = y * 3 + r, off = hash(0, row, 3) * 1.5;
        for (let bx = Math.floor((x - off) / 1.5) * 1.5 + off; bx < x + 1; bx += 1.5) {
          const v = hash(Math.round(bx * 2), row, 4);
          g.fillStyle = v < 0.33 ? T.lo : v > 0.7 ? T.hi : T.base;
          g.fillRect(bx, yy, 1.5, 1 / 3);
          g.strokeStyle = T.line;
          g.lineWidth = 0.035;
          g.beginPath();
          line(bx, yy, bx, yy + 1 / 3);
          g.stroke();
        }
        g.strokeStyle = 'rgba(40,20,5,0.25)';
        g.lineWidth = 0.015;
        g.beginPath();
        for (let k = 1; k < 3; k++) {
          const gy = yy + k / 9 + (hash(x, row, 20 + k) - 0.5) * 0.04;
          line(x, gy, x + 1, gy + (hash(x, row, 25 + k) - 0.5) * 0.05);
        }
        g.stroke();
      }
      g.strokeStyle = T.line;
      g.lineWidth = 0.03;
      g.beginPath();
      for (let r = 0; r <= 3; r++) line(x, y + r / 3, x + 1, y + r / 3);
      g.stroke();
      break;
    }
    case 'slab': {
      /* 2 x 2 slabs, rows set over by one tile: a big block of wall reads as a few stones, not a grid */
      const row = Math.floor(y / 2), off = (row & 1);
      const sx = Math.floor((x - off) / 2) * 2 + off, sy = row * 2;
      const v = hash(sx, sy, 5);
      g.fillStyle = v < 0.3 ? T.lo : v > 0.7 ? T.hi : T.base;
      g.fillRect(x, y, 1, 1);
      /* worn speckles, fixed to the slab */
      g.fillStyle = 'rgba(60,50,35,0.18)';
      for (let k = 0; k < 4; k++) {
        const px = sx + hash(sx, sy, 60 + k) * 2, py = sy + hash(sx, sy, 70 + k) * 2;
        if (px >= x - 0.1 && px <= x + 1.1 && py >= y - 0.1 && py <= y + 1.1) g.fillRect(px, py, 0.08, 0.06);
      }
      /* lit along the slab's top and left, shaded along its bottom and right, a joint all round */
      if (y === sy) { g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(x, y, 1, 0.07); }
      if (x === sx) { g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(x, y, 0.07, 1); }
      if (y === sy + 1) { g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(x, y + 0.93, 1, 0.07); }
      if (x === sx + 1) { g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(x + 0.93, y, 0.07, 1); }
      g.strokeStyle = T.line;
      g.lineWidth = 0.05;
      g.beginPath();
      if (y === sy) line(x, y, x + 1, y);
      if (x === sx) line(x, y, x, y + 1);
      g.stroke();
      break;
    }
    case 'marble': {
      /* soft veins from one curve family over the whole map, so a big wall is one piece of stone */
      g.lineCap = 'round';
      for (let v = 0; v < 3; v++) {
        const vy = (X: number) => v * 1.9 + 0.7 * Math.sin(X * 0.8 + v * 1.7) + 0.25 * Math.sin(X * 2.3 + v);
        g.strokeStyle = v === 1 ? 'rgba(110,105,125,0.45)' : 'rgba(130,125,140,0.3)';
        g.lineWidth = v === 1 ? 0.045 : 0.03;
        const k0 = Math.floor((y - 2 - vy(x)) / 6), k1 = Math.ceil((y + 2 - vy(x)) / 6);
        for (let k = k0; k <= k1; k++) {
          g.beginPath();
          for (let s = 0; s <= 8; s++) {
            const X = x - 0.05 + (s / 8) * 1.1;
            const Y = vy(X) + k * 6;
            if (s) g.lineTo(X, Y);
            else g.moveTo(X, Y);
          }
          g.stroke();
        }
      }
      break;
    }
  }
}

/* ---------- trims: bands along a wall's edge that join at every corner ---------- */

/* Points offset d into the wall from a run of edge points (the wall on each segment's right, y down, as map.ts winds
   its outlines). Each corner point sits on the bisector, so neighbouring bands meet exactly: outside corners, inside
   corners, slopes and curves alike. */
/* the points either side of an open run (its neighbours round the wall), so its ends mitre into the next edge */
type Ends = { prev?: Pt; next?: Pt };
let runEnds: Ends | null = null;
function offsetRun(pts: Pt[], closed: boolean, d: number): Pt[] {
  const n = pts.length;
  const nrmOf = (a: Pt, b: Pt): Pt => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  };
  const nrm = (i: number): Pt => nrmOf(pts[i], pts[(i + 1) % n]);
  const out: Pt[] = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    const prev = closed || i > 0 ? nrm((i - 1 + segs) % segs) : runEnds?.prev ? nrmOf(runEnds.prev, pts[0]) : null;
    const next = closed || i < n - 1 ? nrm(i % segs) : runEnds?.next ? nrmOf(pts[n - 1], runEnds.next) : null;
    const a = prev ?? next!, b = next ?? prev!;
    let mx = a[0] + b[0], my = a[1] + b[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { mx = b[0]; my = b[1]; } else { mx /= ml; my /= ml; }
    const cos = Math.max(0.3, mx * b[0] + my * b[1]);
    out.push([pts[i][0] + (mx * d) / cos, pts[i][1] + (my * d) / cos]);
  }
  return out;
}

/* One band between d0 and d1 into the wall, each segment its own quad (so each can take its own shade). */
function band(g: CanvasRenderingContext2D, pts: Pt[], closed: boolean, d0: number, d1: number, color: (i: number) => string) {
  const a = offsetRun(pts, closed, d0), b = offsetRun(pts, closed, d1);
  const segs = closed ? pts.length : pts.length - 1;
  let last = '';
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % pts.length;
    const c = color(i);
    if (c !== last) {
      if (last) g.fill();
      g.fillStyle = c;
      g.beginPath();
      last = c;
    }
    g.moveTo(a[i][0], a[i][1]);
    g.lineTo(a[j][0], a[j][1]);
    g.lineTo(b[j][0], b[j][1]);
    g.lineTo(b[i][0], b[i][1]);
    g.closePath();
  }
  if (last) g.fill();
}

/* does segment i face up or left (lit), as the bevels on walls do */
const lit = (pts: Pt[], i: number) => {
  const a = pts[i], b = pts[(i + 1) % pts.length];
  /* outward normal (dy, -dx): lit when it looks up-left */
  return (b[1] - a[1]) * -0.6 + -(b[0] - a[0]) * -0.8 > 0;
};

/* "#rrggbb" at alpha a */
const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
/* a run with extra points every `step` along it (for stripes, bricks and twists that alternate along a trim) */
function subdiv(pts: Pt[], closed: boolean, step: number): Pt[] {
  const out: Pt[] = [];
  const n = pts.length, segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.round(l / step));
    for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}
/* studs or rivets along the middle of a band d in, every `every` tiles and at each corner */
function studsAlong(g: CanvasRenderingContext2D, pts: Pt[], closed: boolean, d: number, every: number, r: number, color: string) {
  const mid = offsetRun(pts, closed, d);
  const n = pts.length, segs = closed ? n : n - 1;
  const studs: Pt[] = [];
  const turnAt = (i: number) => {
    if (!closed && (i === 0 || i === n - 1)) return true;
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
    return (u[0] * v[0] + u[1] * v[1]) / ((Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1])) || 1) < 0.8;
  };
  for (let i = 0; i < n; i++) if (turnAt(i)) studs.push(mid[i]);
  let carry = every / 2;
  for (let i = 0; i < segs; i++) {
    const a = mid[i], b = mid[(i + 1) % n];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = carry; t < l; t += every) {
      const p: Pt = [a[0] + ((b[0] - a[0]) * t) / l, a[1] + ((b[1] - a[1]) * t) / l];
      if (!studs.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < every * 0.6)) studs.push(p);
    }
    carry = (((carry - l) % every) + every) % every;
  }
  for (const [sx, sy] of studs) {
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.beginPath();
    g.arc(sx + r * 0.25, sy + r * 0.3, r * 1.2, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = color;
    g.beginPath();
    g.arc(sx, sy, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.beginPath();
    g.arc(sx - r * 0.3, sy - r * 0.3, r * 0.36, 0, Math.PI * 2);
    g.fill();
  }
}
const TRIM_DEF = Object.fromEntries(WALL_TRIMS.map((t) => [t.id, t])) as Record<WallTrim, (typeof WALL_TRIMS)[number]>;
/* team tints for a trim coloured "t": red on the left half of the map, blue on the right */
const TINT = { red: '#ff5a6e', blue: '#4aa8ff' };

/* Draws a trim along a run of edge points (the wall on the right of each segment). trim: an id, or a trim with its own
   width and colour. mapW: the map's width, for team-tinted trims. Looks only. */
function drawTrim(g: CanvasRenderingContext2D, trim: WallTrim | TrimSpec, pts: Pt[], closed: boolean, detail: boolean, mapW = 0, ends?: Ends) {
  if (pts.length < 2) return;
  runEnds = closed ? null : ends ?? null;
  try { trimBody(g, trim, pts, closed, detail, mapW); } finally { runEnds = null; }
}
function trimBody(g: CanvasRenderingContext2D, trim: WallTrim | TrimSpec, pts: Pt[], closed: boolean, detail: boolean, mapW: number) {
  const sp: TrimSpec = typeof trim === 'string' ? { id: trim } : trim;
  const def = TRIM_DEF[sp.id];
  if (!def) return;
  const k = sp.w !== undefined ? sp.w / def.w : 1, W = (d: number) => d * k;
  let col: string = sp.c ?? def.c;
  if (col === 't') col = pts.reduce((s, p) => s + p[0], 0) / pts.length < mapW / 2 ? TINT.red : TINT.blue;
  switch (sp.id) {
    case 'bevel':
      band(g, pts, closed, 0, W(0.17), (i) => (lit(pts, i) ? 'rgba(255,255,255,0.3)' : 'rgba(0,0,0,0.28)'));
      band(g, pts, closed, W(0.17), W(0.2), (i) => (lit(pts, i) ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.1)'));
      return;
    case 'stripe':
      band(g, pts, closed, W(0.06), W(0.16), () => col);
      band(g, pts, closed, W(0.16), W(0.19), () => 'rgba(0,0,0,0.35)');
      return;
    case 'rivets':
      /* a dark rim, then studs every half tile along the middle of it and one in each corner */
      band(g, pts, closed, W(0.05), W(0.08), () => 'rgba(0,0,0,0.3)');
      if (detail) studsAlong(g, pts, closed, W(0.2), 0.5, 0.05 * Math.min(2, k), col);
      return;
    case 'neon':
      if (detail) band(g, pts, closed, 0, W(0.26), () => rgba(col, 0.16));
      band(g, pts, closed, W(0.02), W(0.1), () => col);
      if (detail) band(g, pts, closed, W(0.045), W(0.07), () => 'rgba(255,255,255,0.75)');
      return;
    case 'glow':
      if (detail) band(g, pts, closed, W(0.06), W(0.24), () => rgba(col, 0.22));
      band(g, pts, closed, 0, W(0.07), () => rgba(col, 0.95));
      return;
    case 'rail':
      band(g, pts, closed, W(0.02), W(0.16), () => col);
      band(g, pts, closed, W(0.04), W(0.07), () => 'rgba(255,255,255,0.45)');
      band(g, pts, closed, W(0.13), W(0.16), () => 'rgba(0,0,0,0.35)');
      return;
    case 'pipe':
      band(g, pts, closed, W(0.03), W(0.17), () => col);
      band(g, pts, closed, W(0.06), W(0.09), () => 'rgba(255,255,255,0.35)');
      band(g, pts, closed, W(0.14), W(0.17), () => 'rgba(0,0,0,0.4)');
      if (detail) { const sd = subdiv(pts, closed, 1); band(g, sd, closed, W(0.03), W(0.17), (i) => (i % 2 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,0.12)')); }
      return;
    case 'gold':
      band(g, pts, closed, 0, W(0.12), () => col);
      band(g, pts, closed, W(0.02), W(0.045), () => 'rgba(255,248,220,0.7)');
      band(g, pts, closed, W(0.1), W(0.12), () => 'rgba(80,50,0,0.5)');
      return;
    case 'hazard': {
      if (!detail) { band(g, pts, closed, 0, W(0.2), () => col); return; }
      const sd = subdiv(pts, closed, 0.2);
      band(g, sd, closed, 0, W(0.2), (i) => (i % 2 ? '#1b1b1b' : col));
      return;
    }
    case 'moss': {
      band(g, pts, closed, 0, W(0.1), () => col);
      if (!detail) return;
      const sd = subdiv(pts, closed, 0.12);
      band(g, sd, closed, W(0.1), W(0.18), (i) => (i % 3 === 0 ? rgba(col, 0.9) : i % 3 === 1 ? rgba(col, 0.45) : 'rgba(0,0,0,0)'));
      return;
    }
    case 'brickcap': {
      const sd = detail ? subdiv(pts, closed, 0.5) : pts;
      band(g, sd, closed, 0, W(0.2), (i) => (detail && i % 2 ? rgba(col, 0.82) : col));
      band(g, pts, closed, W(0.2), W(0.23), () => 'rgba(0,0,0,0.35)');
      return;
    }
    case 'rope': {
      const sd = detail ? subdiv(pts, closed, 0.14) : pts;
      band(g, sd, closed, W(0.02), W(0.12), (i) => (detail && i % 2 ? rgba(col, 0.7) : col));
      return;
    }
    case 'studs':
      if (detail) studsAlong(g, pts, closed, W(0.12), 0.5, 0.075 * Math.min(2, k), col);
      else band(g, pts, closed, W(0.08), W(0.14), () => col);
      return;
  }
}

/* runs of edges sharing one trim (spec strings), from a per-edge list; null entries have none */
interface TrimRun { spec: string; pts: Pt[]; closed: boolean; prev?: Pt; next?: Pt }
function runsOf(pts: Pt[], closed: boolean, per: (string | null)[]): TrimRun[] {
  const n = per.length;
  if (!per.some(Boolean)) return [];
  if (closed && per.every((t) => t === per[0])) return [{ spec: per[0]!, pts, closed: true }];
  const out: TrimRun[] = [];
  /* start where the trim changes, so a run never wraps round the loop's first point */
  const start = closed ? Math.max(0, per.findIndex((t, i) => t !== per[(i - 1 + n) % n])) : 0;
  let cur: TrimRun | null = null;
  const np = pts.length;
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n, t = per[i];
    if (cur && cur.spec !== t) { cur.pts.push(pts[i]); cur.next = pts[(i + 1) % np]; out.push(cur); cur = null; }
    if (t && !cur) cur = { spec: t, pts: [], closed: false, ...(closed || i > 0 ? { prev: pts[(i - 1 + np) % np] } : {}) };
    if (cur) cur.pts.push(pts[i]);
  }
  if (cur) { const e = closed ? start : Math.min(n, np - 1); cur.pts.push(pts[e]); if (closed) cur.next = pts[(e + 1) % np]; out.push(cur); }
  return out;
}

/* The wall outline split at every tile line it crosses, so each piece lies in one cell: [a, b, the cell's index]. */
function unitSegs(m: ParsedMap, loop: { x: number; y: number }[]): [Pt, Pt, number][] {
  const out: [Pt, Pt, number][] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    const ts = new Set<number>([0, 1]);
    if (dx) for (let gx = Math.ceil(Math.min(a.x, b.x)); gx <= Math.floor(Math.max(a.x, b.x)); gx++) ts.add((gx - a.x) / dx);
    if (dy) for (let gy = Math.ceil(Math.min(a.y, b.y)); gy <= Math.floor(Math.max(a.y, b.y)); gy++) ts.add((gy - a.y) / dy);
    const list = [...ts].filter((t) => t >= 0 && t <= 1).sort((p, q) => p - q);
    for (let k = 0; k + 1 < list.length; k++) {
      if (list[k + 1] - list[k] < 1e-9) continue;
      const p: Pt = [a.x + dx * list[k], a.y + dy * list[k]], q: Pt = [a.x + dx * list[k + 1], a.y + dy * list[k + 1]];
      /* the cell just inside the wall from the piece's middle */
      const cx = Math.floor((p[0] + q[0]) / 2 + (-dy / l) * 0.02), cy = Math.floor((p[1] + q[1]) / 2 + (dx / l) * 0.02);
      out.push([p, q, cx >= 0 && cy >= 0 && cx < m.w && cy < m.h ? cy * m.w + cx : -1]);
    }
  }
  return out;
}

/* the side of its cell an outline piece is (the wall on its right): n e s w, or d for a slope or curve */
function sideOf(p: Pt, q: Pt): WallSide {
  const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, ox = dy / l, oy = -dx / l;
  if (Math.abs(ox) < 0.01) return oy < 0 ? 'n' : 's';
  if (Math.abs(oy) < 0.01) return ox > 0 ? 'e' : 'w';
  return 'd';
}
/* runs of the outline with one trim each (a cell's own trim, or its side's), per map */
const trimCache = new WeakMap<ParsedMap, TrimRun[]>();
function trimRuns(m: ParsedMap) {
  const hit = trimCache.get(m);
  if (hit) return hit;
  const styles = m.def.wallStyle ?? {};
  const parsed = new Map<number, ReturnType<typeof parseStyle>>();
  const styleAt = (k: number) => {
    let st = parsed.get(k);
    if (!st) { st = parseStyle(styles[`${k % m.w},${(k / m.w) | 0}`]); parsed.set(k, st); }
    return st;
  };
  const trimOf = (seg: [Pt, Pt, number]): string | null => {
    if (seg[2] < 0) return null;
    const st = styleAt(seg[2]);
    const side = st.edges ? st.edges[sideOf(seg[0], seg[1])] : undefined;
    if (side !== undefined) return side && trimOnEdge(side.on, seg[0], seg[1], false) ? trimStr(side) ?? null : null;
    return st.spec && trimOnEdge(st.spec.on, seg[0], seg[1], false) ? trimStr(st.spec) ?? null : null;
  };
  const out: TrimRun[] = [];
  for (const loop of m.loops) {
    const segs = unitSegs(m, loop);
    const tr = segs.map(trimOf);
    if (!tr.some(Boolean)) continue;
    const pts = segs.map((sg) => sg[0]);
    out.push(...runsOf(pts, true, tr));
  }
  trimCache.set(m, out);
  return out;
}
/* A closed drawn wall's trim runs: its own per-edge trims (et) over its style's trim, each kept only on the sides its
   trim is for (outer, holes, or edges facing a way); points wound with the wall on their right. */
function drawnTrimRuns(d: { pts: Pt[]; holes?: Pt[][]; et?: (string | 0)[]; style?: string }): TrimRun[] {
  const base = parseStyle(d.style).spec;
  const reversed = area2(d.pts) < 0;
  const pts = reversed ? d.pts.slice().reverse() : d.pts;
  const n = pts.length;
  const keep = (v: string | null, a: Pt, b: Pt, hole: boolean) => { if (!v) return null; const t = parseTrim(v); return t && trimOnEdge(t.on, a, b, hole) ? v : null; };
  const baseStr = base ? trimStr(base) ?? null : null;
  const per: (string | null)[] = [];
  for (let j = 0; j < n; j++) {
    const v = d.et ? d.et[reversed ? (n - 2 - j + n) % n : j] : 0;
    per.push(keep(v === '-' ? null : v ? v : baseStr, pts[j], pts[(j + 1) % n], false));
  }
  const out = runsOf(pts, true, per);
  /* holes: the style's trim, wound with the wall on their right too */
  if (baseStr) for (const h0 of d.holes ?? []) {
    const h = area2(h0) > 0 ? h0.slice().reverse() : h0;
    out.push(...runsOf(h, true, h.map((p, j) => keep(baseStr, p, h[(j + 1) % h.length], true))));
  }
  return out;
}

/* Paints the map maker's wall styles in the region: 'tex', the textures per cell (clipped to its wall), or 'trim', the
   trims along the wall's edge (drawn last, over bevels, edges and materials). The caller has clipped to the walls. */
export function drawWallStyles(g: CanvasRenderingContext2D, m: ParsedMap, X0: number, Y0: number, X1: number, Y1: number, fine: boolean, part: 'tex' | 'trim') {
  if (!DECO.styles) return;
  const detail = fine && !DECO.low;
  const styles = m.def.wallStyle;
  if (styles && part === 'tex') {
    for (const [k, v] of Object.entries(styles)) {
      const { tex } = parseStyle(v);
      if (!tex) continue;
      const [x, y] = k.split(',').map(Number);
      if (!(x >= X0 && x < X1 && y >= Y0 && y < Y1) || y >= m.h || x >= m.w) continue;
      g.save();
      g.beginPath();
      g.rect(x, y, 1, 1);
      g.clip();
      if (cellWallPath(g, m, x, y)) {
        g.clip();
        paintTex(g, tex, x, y, detail);
      }
      g.restore();
    }
  }
  if (styles && part === 'trim') {
    for (const r of trimRuns(m)) {
      if (!r.pts.some((p) => p[0] >= X0 - 1 && p[0] <= X1 + 1 && p[1] >= Y0 - 1 && p[1] <= Y1 + 1)) continue;
      const sp = parseTrim(r.spec);
      if (sp) drawTrim(g, sp, r.pts, r.closed, detail, m.w, r);
    }
  }
  /* closed drawn walls with a style of their own, or trims on some of their edges */
  for (const d of m.drawn ?? []) {
    if (!d.closed || (!d.style && !d.et) || d.ghost) continue;
    const { tex, spec } = parseStyle(d.style);
    const trim = spec || d.et;
    const rev = area2(d.pts) < 0;
    const pts = rev ? d.pts.slice().reverse() : d.pts;
    g.save();
    if (d.holes) {
      wallRingsPath(g, d);
      g.clip('evenodd');
    } else {
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
      g.closePath();
      g.clip();
    }
    if (tex && part === 'tex') {
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      for (let y = Math.max(Y0, Math.floor(Math.min(...ys))); y < Math.min(Y1, Math.ceil(Math.max(...ys))); y++) {
        for (let x = Math.max(X0, Math.floor(Math.min(...xs))); x < Math.min(X1, Math.ceil(Math.max(...xs))); x++) paintTex(g, tex, x, y, detail);
      }
    }
    if (trim && part === 'trim') {
      for (const r of drawnTrimRuns(d)) { const sp = parseTrim(r.spec); if (sp) drawTrim(g, sp, r.pts, r.closed, detail, m.w, r); }
    }
    g.restore();
  }
}

/* ---------- the outer border (Map borders setting) ---------- */

/* The edge between the map's walls and what lies outside the arena (empty space, or past the map's edge), as runs of
   points with the wall on their right, per map. Curved pieces follow their curve. */
const borderCache = new WeakMap<ParsedMap, { pts: Pt[]; closed: boolean }[]>();
function outerRuns(m: ParsedMap) {
  const hit = borderCache.get(m);
  if (hit) return hit;
  const out = (x: number, y: number) => x < 0 || y < 0 || x >= m.w || y >= m.h || isVoidChar(m.grid[y][x]);
  const edges: [Pt, Pt][] = [];
  const SIDE: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    const cov = m.cover?.[y * m.w + x] ?? 0;
    if (cov) continue;
    const c = charAt(m, x, y);
    if (isVoidChar(c) || !(isSolidChar(c) || isDiagChar(c))) continue;
    const poly = tileOutline(c, x, y)!;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (a[0] !== b[0] && a[1] !== b[1]) {
        /* a corner piece's slope: outside when its open half faces empty space */
        if (diagOpensToVoid(m, x, y)) edges.push([a as Pt, b as Pt]);
        continue;
      }
      /* which side this is: the neighbour across it */
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      const s = SIDE.findIndex(([dx, dy]) => Math.abs(mx - (x + 0.5 + dx * 0.5)) < 1e-9 && Math.abs(my - (y + 0.5 + dy * 0.5)) < 1e-9);
      if (s >= 0 && out(x + SIDE[s][0], y + SIDE[s][1])) edges.push([a as Pt, b as Pt]);
    }
  }
  for (const p of m.wallPieces ?? []) for (const poly of p.polys) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    /* just outside the piece from the segment's middle */
    const ox = (a[0] + b[0]) / 2 + (dy / l) * 0.05, oy = (a[1] + b[1]) / 2 - (dx / l) * 0.05;
    const cx = Math.floor(ox), cy = Math.floor(oy);
    if (out(cx, cy)) edges.push([a, b]);
  }
  const key = (p: Pt) => `${p[0]},${p[1]}`;
  const from = new Map<string, number[]>();
  edges.forEach((e, i) => from.set(key(e[0]), [...(from.get(key(e[0])) ?? []), i]));
  const into = new Set(edges.map((e) => key(e[1])));
  const used = new Uint8Array(edges.length);
  const runs: { pts: Pt[]; closed: boolean }[] = [];
  const walk = (i0: number) => {
    const pts: Pt[] = [edges[i0][0]];
    let i = i0;
    for (;;) {
      used[i] = 1;
      const end = edges[i][1];
      const next = (from.get(key(end)) ?? []).find((j) => !used[j]);
      if (next === undefined) {
        const closed = key(end) === key(pts[0]);
        if (!closed) pts.push(end);
        runs.push({ pts, closed });
        return;
      }
      pts.push(end);
      i = next;
    }
  };
  /* open runs from their starts first, then whatever is left goes round */
  edges.forEach((e, i) => { if (!used[i] && !into.has(key(e[0]))) walk(i); });
  edges.forEach((_, i) => { if (!used[i]) walk(i); });
  /* drop the points in the middle of straight runs */
  for (const r of runs) {
    const p = r.pts, q: Pt[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const ends = !r.closed && (i === 0 || i === p.length - 1);
      if (!ends && (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) === 0 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0) continue;
      q.push(b);
    }
    r.pts = q;
  }
  borderCache.set(m, runs);
  return runs;
}

/* The outer border: a lit rim with a dark line inside it, along the walls that face out of the arena. The caller
   clips to the walls, so it never reaches the floor. */
export function drawOuterBorder(g: CanvasRenderingContext2D, m: ParsedMap, pal: DecoPal, X0: number, Y0: number, X1: number, Y1: number) {
  if (!DECO.borders) return;
  for (const r of outerRuns(m)) {
    if (r.pts.length < 2 || !r.pts.some((p) => p[0] >= X0 - 1 && p[0] <= X1 + 1 && p[1] >= Y0 - 1 && p[1] <= Y1 + 1)) continue;
    band(g, r.pts, r.closed, 0.07, 0.17, () => pal.wallTop);
    band(g, r.pts, r.closed, 0.17, 0.21, () => pal.wallEdge);
  }
}
