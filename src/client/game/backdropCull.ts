/* The backdrop only where the map's picture doesn't hide it (shared/clientPerfLive.ts BACKDROP_CULL).
   opaqueTiles reads a map picture's pixels once per build: which tiles are fully opaque; opaqueRects merges them into
   rectangles (tile units). backdropClip turns them into a clip for this frame: the screen minus those rectangles, each shrunk by
   a margin (so the scaled, smoothed map picture drawn there samples only opaque pixels) and snapped inward to whole
   pixels (so the clip has no soft edge). Where the clip removes the backdrop, the map picture is drawn over it fully
   opaque, so the frame is the same, pixel for pixel. */

import type { Renderer } from './render';

export interface OpaqueRect { x0: number; y0: number; x1: number; y1: number }

/* a picture's pixels, read from a copy: reading a canvas back makes Chrome move it off the GPU for good (its
   readback heuristic), and the map picture and speck tiles are drawn every frame */
function pixelsOf(c: HTMLCanvasElement): Uint8ClampedArray {
  const t = document.createElement('canvas');
  t.width = c.width;
  t.height = c.height;
  const g = t.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(c, 0, 0);
  return g.getImageData(0, 0, t.width, t.height).data;
}

/* which tiles of a picture (w x h tiles at px a tile) are fully opaque: 1 each, row by row */
export function opaqueTiles(c: HTMLCanvasElement, w: number, h: number, px: number): Uint8Array {
  const op = new Uint8Array(w * h);
  let data: Uint8ClampedArray;
  try {
    data = pixelsOf(c);
  } catch {
    return op;
  }
  scanRows(data, c.width, op, w, px, 0, h, 0);
  return op;
}
/* tile rows ty0..ty1 of the grid from pixels whose first row is picture row y0 */
function scanRows(data: Uint8ClampedArray, cw: number, op: Uint8Array, w: number, px: number, ty0: number, ty1: number, y0: number) {
  for (let ty = ty0; ty < ty1; ty++)
    for (let tx = 0; tx < w; tx++) {
      let all = true;
      for (let y = ty * px; all && y < (ty + 1) * px; y++) {
        let i = ((y - y0) * cw + tx * px) * 4 + 3;
        for (let x = 0; x < px; x++, i += 4) if (data[i] !== 255) { all = false; break; }
      }
      if (all) op[ty * w + tx] = 1;
    }
}
/* (clientPerfLive.ts START_LIGHT) opaqueTiles in idle moments, a band of tile rows (about 256K pixels) at a time while the
   moment lasts, then done(grid): reading a whole map picture back was one task of 60 to 160 ms at CPU 4x on a canvas
   drawn in software, in a game's first seconds and at each new map picture (Renderer.culledBackdrop draws the whole
   backdrop until it is done, which looks the same: the picture covers it where it is opaque). */
export function opaqueTilesLater(c: HTMLCanvasElement, w: number, h: number, px: number, done: (op: Uint8Array) => void) {
  const op = new Uint8Array(w * h), cw = c.width;
  const rows = Math.max(1, Math.min(h, Math.floor(262144 / Math.max(1, cw * px))));
  const later = (f: (dl?: IdleDeadline) => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 500 }) : setTimeout(f, 16));
  let t: HTMLCanvasElement | null = null, g: CanvasRenderingContext2D | null = null, ty = 0;
  const step = (dl?: IdleDeadline) => {
    try {
      if (!g) {
        t = document.createElement('canvas');
        t.width = cw;
        t.height = rows * px;
        g = t.getContext('2d', { willReadFrequently: true })!;
      }
      do {
        const n = Math.min(rows, h - ty);
        g.clearRect(0, 0, cw, t!.height);
        g.drawImage(c, 0, ty * px, cw, n * px, 0, 0, cw, n * px);
        scanRows(g.getImageData(0, 0, cw, n * px).data, cw, op, w, px, ty, ty + n, ty * px);
        ty += n;
      } while (ty < h && dl && dl.timeRemaining() > 6);
    } catch {
      /* (a picture that can't be read: no tile counts as opaque, as opaqueTiles) */
      op.fill(0);
      ty = h;
    }
    if (ty < h) later(step);
    else done(op);
  };
  later(step);
}

/* the tiles opaque in any of the grids, merged into rectangles: runs along each row, and a run with the same span as
   one on the row above extends it */
export function opaqueRects(grids: Uint8Array[], w: number, h: number): OpaqueRect[] {
  const out: OpaqueRect[] = [];
  let open: OpaqueRect[] = [];
  const at = (i: number) => grids.some((g) => g[i]);
  for (let y = 0; y < h; y++) {
    const next: OpaqueRect[] = [];
    for (let x = 0; x < w; ) {
      if (!at(y * w + x)) { x++; continue; }
      const x0 = x;
      while (x < w && at(y * w + x)) x++;
      const o = open.find((q) => q.x0 === x0 && q.x1 === x);
      if (o) { o.y1 = y + 1; next.push(o); } else next.push({ x0, y0: y, x1: x, y1: y + 1 });
    }
    for (const o of open) if (!next.includes(o)) out.push(o);
    open = next;
  }
  out.push(...open);
  return out;
}

/* Clips ctx to where the backdrop shows this frame (the caller saves and restores). The map picture is drawn at
   (sx, sy), S device px a tile, from a copy at px a tile. Returns false when nothing is hidden (no clip set), 'all' when
   the whole screen is. */
export function backdropClip(ctx: CanvasRenderingContext2D, rects: OpaqueRect[], S: number, sx: number, sy: number, W: number, H: number, px: number): boolean | 'all' {
  if (!rects.length) return false;
  /* the smoothed scale samples about one source pixel around each pixel's centre: that, in screen pixels, plus one */
  const m = Math.ceil(Math.max(1, S / px) * 1.5) + 1;
  let path: Path2D | null = null;
  for (const r of rects) {
    const x0 = Math.max(0, Math.ceil(sx + r.x0 * S + m)), y0 = Math.max(0, Math.ceil(sy + r.y0 * S + m));
    const x1 = Math.min(W, Math.floor(sx + r.x1 * S - m)), y1 = Math.min(H, Math.floor(sy + r.y1 * S - m));
    if (x1 <= x0 || y1 <= y0) continue;
    /* one rectangle covers the screen: nothing of the backdrop shows */
    if (x0 === 0 && y0 === 0 && x1 === W && y1 === H) {
      ctx.beginPath();
      ctx.rect(0, 0, 0, 0);
      ctx.clip();
      ctx.beginPath();
      return 'all';
    }
    if (!path) { path = new Path2D(); path.rect(0, 0, W, H); }
    path.rect(x0, y0, x1 - x0, y1 - y0);
  }
  if (!path) return false;
  ctx.clip(path, 'evenodd');
  return true;
}

/* The speck patterns (Renderer.specks) are a few dots on a big see-through tile, but a full-screen pattern fill blends
   every pixel. specksBoxes finds the tile's 8-pixel cells with anything in them (rows of cells merged); fillSpecks
   fills the pattern only over those cells' copies on screen (each grown by the smoothing's reach and snapped outward
   to whole pixels), as one path. Outside them the pattern is fully see-through, so the picture is the same, pixel for
   pixel. (shared/clientPerfLive.ts BACKDROP_CULL) */
const CELL = 8;
export function speckBoxes(c: HTMLCanvasElement): Float32Array {
  const w = c.width, h = c.height;
  let data: Uint8ClampedArray;
  try {
    data = pixelsOf(c);
  } catch {
    return new Float32Array([0, 0, w, h]);
  }
  const out: number[] = [];
  for (let cy = 0; cy * CELL < h; cy++) {
    let run = -1;
    const cols = Math.ceil(w / CELL);
    for (let cx = 0; cx <= cols; cx++) {
      let any = false;
      if (cx < cols)
        for (let y = cy * CELL; !any && y < Math.min(h, (cy + 1) * CELL); y++)
          for (let x = cx * CELL; x < Math.min(w, (cx + 1) * CELL); x++) if (data[(y * w + x) * 4 + 3]) { any = true; break; }
      if (any && run < 0) run = cx;
      if (!any && run >= 0) {
        out.push(run * CELL, cy * CELL, Math.min(w, cx * CELL), Math.min(h, (cy + 1) * CELL));
        run = -1;
      }
    }
  }
  return new Float32Array(out);
}

/* the pattern (a tile tw x th, boxes from speckBoxes) as placed at (ox, oy) on a W x H screen: ctx is left with the
   transform the full-screen fill used (1, 0, 0, 1, ox, oy) */
export function fillSpecks(ctx: CanvasRenderingContext2D, pat: CanvasPattern, boxes: Float32Array, tw: number, th: number, ox: number, oy: number, W: number, H: number) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath();
  const i0 = Math.floor((-2 - ox) / tw), i1 = Math.floor((W + 2 - ox) / tw), j0 = Math.floor((-2 - oy) / th), j1 = Math.floor((H + 2 - oy) / th);
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const bx = ox + i * tw, by = oy + j * th;
      for (let k = 0; k < boxes.length; k += 4) {
        /* (a dot's pixels reach the screen pixels within about one pixel of it, under smoothing) */
        const x0 = Math.max(0, Math.floor(bx + boxes[k] - 1.5)), y0 = Math.max(0, Math.floor(by + boxes[k + 1] - 1.5));
        const x1 = Math.min(W, Math.ceil(bx + boxes[k + 2] + 1.5)), y1 = Math.min(H, Math.ceil(by + boxes[k + 3] + 1.5));
        if (x1 > x0 && y1 > y0) ctx.rect(x0, y0, x1 - x0, y1 - y0);
      }
    }
  ctx.setTransform(1, 0, 0, 1, ox, oy);
  ctx.fillStyle = pat;
  ctx.fill();
  ctx.beginPath();
}

/* the sky's gradient drawn once a size into a picture, then copied each frame (a copy, where a gradient fill works
   out every pixel) */
export function gradientCopy(prev: HTMLCanvasElement | null, W: number, H: number, g: CanvasGradient, key: string): HTMLCanvasElement {
  const c = prev ?? document.createElement('canvas');
  const k = c as HTMLCanvasElement & { __key?: string };
  if (c.width !== W || c.height !== H || k.__key !== key) {
    c.width = W;
    c.height = H;
    const x = c.getContext('2d')!;
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    k.__key = key;
  }
  return c;
}

/* whether 2D canvases are drawn in software here (no GPU, or one the browser won't use): WebGL's renderer is a
   software one, or there's no WebGL at all. Asked once. */
let soft: boolean | null = null;
let gpuCls = '';
/* the renderer string itself, read once with the class (Settings: the graphics chip line) */
let gpuStr = '';
export const gpuName = () => (softwareCanvas(), gpuStr);
export function gpuClass(): string {
  if (!gpuCls) softwareCanvas();
  return gpuCls || 'other';
}
export function softwareCanvas(): boolean {
  if (soft !== null) return soft;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) {
      gpuCls = 'nogl';
      return (soft = true);
    }
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const r = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gpuStr = r;
    soft = /swiftshader|llvmpipe|software|basic render/i.test(r);
    gpuCls = soft ? 'soft' : /apple|\bm[1-9]\b/i.test(r) ? 'apple' : /nvidia|geforce|rtx|gtx|quadro/i.test(r) ? 'nvidia' : /radeon|amd|ati\b/i.test(r) ? 'amd' : /intel|iris|uhd|hd graphics/i.test(r) ? 'intel' : /mali|adreno|powervr|apple gpu|videocore/i.test(r) ? 'mobile' : 'other';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    soft = false;
  }
  return soft;
}

/* ?bands=static or the page global __TB_BANDS = 'static': never the moving kind */
const BANDS_MODE = typeof window !== 'undefined' ? String((window as unknown as { __TB_BANDS?: string }).__TB_BANDS ?? '') : '';
const STATIC_ONLY = BANDS_MODE === 'static' || (typeof location !== 'undefined' && /[?&]bands=static\b/.test(location.search));

export function bandTier(r: Pick<Renderer, 'low' | 'project3d' | 'auto' | 'fxTrim' | 'quality'>, plain: boolean, soft: boolean, staticOnly = STATIC_ONLY): any {
  if (r.project3d) return 'low';
  if (plain) return 'plain';
  if (r.low) return 'low';
  if (r.quality === 'medium') return 'medium';
  /* Auto a step down or more, or a canvas drawn in software: the box still draws its specks, glows and scenery, so the
     bands carry them on, painted once and still (as is the box's backdrop then); only the moving kind is given up */
  const a = r.auto as unknown as Record<string, boolean | number>;
  if (soft || r.fxTrim || Object.keys(a).some((k) => (k === 'scale' ? a[k] !== 1 : !!a[k]))) return 'high';
  return staticOnly ? 'high' : 'dyn';
}
