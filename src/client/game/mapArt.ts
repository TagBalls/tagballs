/* Drawing map art (shared/mapArt.ts), in games and in the editor.

 Each art layer is drawn once into its own canvas (`bake`) covering just what it holds, at a resolution picked from
 the zoom (ZOOM_BUCKETS, with some slack so a slow zoom doesn't redraw it every frame), and redrawn only when the
 layer changes (a new object: edits are immutable), the zoom leaves the slack, effects are switched, or the walls
 that cut a floor layer change. A frame then costs one drawImage per visible layer, plus the few animated items:
   pulse    the item's own small canvas (with its effects) drawn breathing in and out
   cycle    the item drawn as vectors with its colours turned round the colour wheel
   scroll   the item baked without its pattern (or with its line faint), the pattern or dashes drawn moving on top
   sparkle  the item baked as usual, a few twinkling stars drawn over it
 Layer animations: pulse (opacity), scroll (drifts sideways, wrapping round the map), sparkle (stars over its paint),
 cycle (hue-rotate when the browser has canvas filters).

 fx off (Fewer effects, Fast mode, Low quality): everything is baked still, without glows, shadows or blur. Nothing
 is drawn when Show map art is off (the caller doesn't call). Stats in `stats` for tests and the FPS check. */
import { itemBounds, itemMatrix, localBox, pathPieces, uq, type ArtItem, type ArtLayer, type ArtPlace, type MapArt, type Pt } from '../../shared/mapArt';
import { charAt, diagBase, isDiagChar, isSolidChar, type ParsedMap } from '../../shared/map';
import { artImage, artImageVersion } from './artImages';

export interface ArtDraw {
  /* world tiles to device pixels: x * S + sx */
  S: number;
  sx: number;
  sy: number;
  /* the canvas's size in device pixels (culling) */
  W: number;
  H: number;
  /* seconds, for animations */
  t: number;
  /* effects and animations on */
  fx: boolean;
  /* layered maps: the floor on view (layers with a floor show only on it) */
  floor: number;
  layered: boolean;
  /* the walls that cut 'under' layers (the floor on view) */
  mask: ParsedMap | null;
  /* the editor: layers it hides, and items it draws itself (being moved) */
  hidden?: (L: ArtLayer) => boolean;
  skip?: { id: string; set: ReadonlySet<number> } | null;
  /* every picture now, however many (the editor, a picture export, a card): no spreading over frames */
  eager?: boolean;
  /* (fxTiers.ts ART_BAKE) layers whose still picture is in the map's own: only their animated items are drawn */
  baked?: (L: ArtLayer) => boolean;
  /* the still pictures only, no animated items (drawing into the map's own picture) */
  still?: boolean;
}
type Can = HTMLCanvasElement;
type G = CanvasRenderingContext2D;
interface Baked {
  key: string; can: Can | null; x0: number; y0: number; x1: number; y1: number; px: number; cap: number; spark: Pt[];
  /* what it was made from, for its sharp pieces (drawChunks) */
  items: readonly ArtItem[]; lpad: number; chunks: { px: number; T: number; map: Map<number, Can> } | null;
}
interface Sprite { key: string; can: Can; x0: number; y0: number; w: number; h: number }

const ZOOM_BUCKETS = [3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];
/* a layer's canvas at most this many pixels (and 4096 a side): a huge layer is drawn a little softer instead */
const MAX_AREA = 6_000_000;
const MAX_SIDE = 4096;
const BLEND_OP: Record<string, GlobalCompositeOperation> = { multiply: 'multiply', screen: 'screen', overlay: 'overlay', add: 'lighter' };
/* animation speed 1 to 5 (default 2) */
const spd = (sp?: number) => (sp ?? 2) / 2;

const bucketFor = (S: number) => ZOOM_BUCKETS.find((b) => b >= S * 0.85) ?? ZOOM_BUCKETS[ZOOM_BUCKETS.length - 1];

let filterOk: boolean | null = null;
function canFilter(g: G) {
  if (filterOk === null) {
    try {
      const was = g.filter;
      g.filter = 'blur(1px)';
      filterOk = g.filter === 'blur(1px)';
      g.filter = was ?? 'none';
    } catch {
      filterOk = false;
    }
  }
  return filterOk;
}

/* ---------- colours ---------- */
function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgba(h: string, a: number) {
  const [r, g, b] = hexRgb(h);
  return `rgba(${r},${g},${b},${a})`;
}
/* a colour turned deg round the colour wheel */
function hueShift(h: string, deg: number): string {
  if (!deg) return h;
  let [r, g, b] = hexRgb(h).map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let hh = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  }
  hh = (((hh * 60 + deg) % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = l - c / 2;
  [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}

/* ---------- paths (local tiles), made once per item ---------- */
interface Built { body: Path2D; heads: Path2D | null; pts: Pt[] }
const built = new WeakMap<ArtItem, Built>();
function smoothPiece(P: Path2D, pc: Pt[], closed: boolean) {
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (pc.length < 3) {
    pc.forEach((p, i) => (i ? P.lineTo(p[0], p[1]) : P.moveTo(p[0], p[1])));
    if (closed) P.closePath();
    return;
  }
  if (closed) {
    const n = pc.length, m0 = mid(pc[n - 1], pc[0]);
    P.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) { const m = mid(pc[i], pc[(i + 1) % n]); P.quadraticCurveTo(pc[i][0], pc[i][1], m[0], m[1]); }
    P.closePath();
    return;
  }
  P.moveTo(pc[0][0], pc[0][1]);
  for (let i = 1; i < pc.length - 1; i++) { const m = mid(pc[i], pc[i + 1]); P.quadraticCurveTo(pc[i][0], pc[i][1], m[0], m[1]); }
  const e = pc[pc.length - 1];
  P.lineTo(e[0], e[1]);
}
function head(P: Path2D, tip: Pt, from: Pt, s: number) {
  const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  P.moveTo(tip[0] + Math.cos(a) * s * 0.35, tip[1] + Math.sin(a) * s * 0.35);
  P.lineTo(tip[0] + Math.cos(a + 2.55) * s, tip[1] + Math.sin(a + 2.55) * s);
  P.lineTo(tip[0] + Math.cos(a - 2.55) * s, tip[1] + Math.sin(a - 2.55) * s);
  P.closePath();
}
function artPath(it: ArtItem): Built {
  let b = built.get(it);
  if (b) return b;
  const body = new Path2D();
  let heads: Path2D | null = null;
  let pts: Pt[] = [];
  if (it.k === 'rect' || it.k === 'img') {
    const w = uq(it.p[0]), h = uq(it.p[1]), r = it.k === 'img' ? 0 : Math.min(uq(it.cr ?? 0), w / 2, h / 2);
    if (r > 0 && typeof body.roundRect === 'function') body.roundRect(-w / 2, -h / 2, w, h, r);
    else body.rect(-w / 2, -h / 2, w, h);
    pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  } else if (it.k === 'ell') {
    const w = uq(it.p[0]) / 2, h = uq(it.p[1]) / 2;
    body.ellipse(0, 0, w, h, 0, 0, Math.PI * 2);
    pts = [...Array(12)].map((_, i) => [Math.cos((i / 12) * Math.PI * 2) * w, Math.sin((i / 12) * Math.PI * 2) * h] as Pt);
  } else {
    const pieces = pathPieces(it);
    for (const pc of pieces) {
      if (it.sm) smoothPiece(body, pc, !!it.z);
      else {
        pc.forEach((p, i) => (i ? body.lineTo(p[0], p[1]) : body.moveTo(p[0], p[1])));
        if (it.z) body.closePath();
      }
    }
    pts = pieces.flat();
    if (it.ah && pieces.length) {
      heads = new Path2D();
      const s = Math.max(0.18, uq(it.w ?? 4) * 2.6);
      const pc = pieces[pieces.length - 1], p0 = pieces[0];
      if (it.ah & 1 && pc.length >= 2) head(heads, pc[pc.length - 1], pc[pc.length - 2], s);
      if (it.ah & 2 && p0.length >= 2) head(heads, p0[0], p0[1], s);
    }
  }
  b = { body, heads, pts };
  built.set(it, b);
  return b;
}

/* ---------- fills ---------- */
const patterns = new Map<string, Can>();
let makeCanvas: () => Can = () => document.createElement('canvas');
function patternTile(kind: string, color: string, n: number): Can {
  const key = `${kind}|${color}|${n}`;
  let c = patterns.get(key);
  if (c) return c;
  c = makeCanvas();
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  g.fillStyle = color;
  g.strokeStyle = color;
  if (kind === 'stripes') {
    g.lineWidth = n * 0.3;
    g.beginPath();
    for (const o of [-n, 0, n]) { g.moveTo(o, n); g.lineTo(o + n, 0); }
    g.stroke();
  } else if (kind === 'dots') {
    g.beginPath();
    g.arc(n / 2, n / 2, n * 0.2, 0, Math.PI * 2);
    g.fill();
  } else {
    /* noise: the same specks on every computer (a fixed seed) */
    let s = 1234567 + n;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const cells = Math.max(4, Math.min(24, Math.round(n / 3))), k = n / cells;
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) {
      g.globalAlpha = rnd() ** 2 * 0.9;
      g.fillRect(x * k, y * k, k, k);
    }
    g.globalAlpha = 1;
  }
  if (patterns.size > 64) patterns.delete(patterns.keys().next().value!);
  patterns.set(key, c);
  return c;
}
function gradientOf(g: G, it: ArtItem): CanvasGradient | null {
  const fp = it.fp;
  if (!fp?.g || !it.f) return null;
  const b = localBox(it), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const c2 = fp.c2 ?? '#000000';
  let gr: CanvasGradient;
  if (fp.g === 'rad') gr = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(0.01, Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2));
  else {
    const a = ((fp.ga ?? 0) * Math.PI) / 180, r = Math.max(0.01, (Math.abs(Math.cos(a)) * (b.x1 - b.x0) + Math.abs(Math.sin(a)) * (b.y1 - b.y0)) / 2);
    gr = g.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  gr.addColorStop(0, it.f);
  gr.addColorStop(1, c2);
  return gr;
}
/* the item's pattern as a fill, in its own tiles, moved `off` tiles along x (scroll) */
function patternOf(g: G, it: ArtItem, pxPerLocal: number, off = 0): CanvasPattern | null {
  const fp = it.fp;
  if (!fp?.pat) return null;
  const T = uq(fp.ps ?? 16);
  const n = Math.max(4, Math.min(256, Math.round(T * pxPerLocal)));
  const p = g.createPattern(patternTile(fp.pat, fp.pc ?? '#ffffff', n), 'repeat');
  if (!p) return null;
  if (typeof DOMMatrix !== 'undefined' && p.setTransform) p.setTransform(new DOMMatrix().translate(off, off * 0.5).scale(T / n));
  return p;
}

/* ---------- one item ---------- */
interface ItemMode {
  /* colours turned round the wheel (color cycle) */
  hue?: number;
  /* scroll: 'base' is the still part (no pattern, a faint line), 'move' the moving part at time t */
  scroll?: 'base' | 'move';
  t?: number;
}
/* a photo (shared/mapImages.ts): drawn once it has loaded (the Map art tool marks the missing ones: artTool.tsx) */
function drawArtImage(g: G, it: ArtItem) {
  const img = artImage(it.im);
  if (!img) return;
  const [ma, mb, mc, md, me, mf] = itemMatrix(it);
  const w = uq(it.p[0]), h = uq(it.p[1]);
  g.save();
  g.transform(ma, mb, mc, md, me, mf);
  g.globalAlpha *= it.o ?? 1;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, -w / 2, -h / 2, w, h);
  g.restore();
}

/* Draws one item into g, whose transform maps map tiles to pixels at `px` pixels a tile. */
export function drawArtItem(g: G, it: ArtItem, px: number, fx: boolean, mode: ItemMode = {}) {
  if (it.k === 'img') return drawArtImage(g, it);
  const b = artPath(it);
  const [ma, mb, mc, md, me, mf] = itemMatrix(it);
  const sc = Math.sqrt(Math.abs(ma * md - mb * mc)) || 1;
  const hue = mode.hue ?? 0;
  const C = it.c && hueShift(it.c, hue), F = it.f && hueShift(it.f, hue);
  g.save();
  g.transform(ma, mb, mc, md, me, mf);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const lw = Math.max(0.01, uq(it.w ?? 4));
  if (it.er) {
    g.globalCompositeOperation = 'destination-out';
    g.lineWidth = lw;
    g.strokeStyle = '#000';
    g.stroke(b.body);
    g.restore();
    return;
  }
  g.globalAlpha *= it.o ?? 1;
  const rule: CanvasFillRule = it.nz ? 'nonzero' : 'evenodd';
  const filled = !!(F || it.fp?.pat) && (it.k !== 'path' || !!it.z || !!it.s);
  const strokeA = mode.scroll === 'base' && !it.fp?.pat ? 0.35 : 1;
  const paint = (pass: 'shape' | 'shadow', color?: string) => {
    if (filled && F) {
      g.fillStyle = pass === 'shadow' ? color! : (gradientOf(g, { ...it, f: F }) ?? F);
      g.fill(b.body, rule);
    } else if (filled && pass === 'shadow' && color) {
      g.fillStyle = color;
      g.fill(b.body, rule);
    }
    if (pass === 'shape' && filled && it.fp?.pat && mode.scroll !== 'base') {
      const p = patternOf(g, it.fp.pc && hue ? { ...it, fp: { ...it.fp, pc: hueShift(it.fp.pc, hue) } } : it, px * sc);
      if (p) { g.fillStyle = p; g.fill(b.body, rule); }
    }
    if (C) {
      g.strokeStyle = pass === 'shadow' ? color! : C;
      g.lineWidth = lw;
      const a0 = g.globalAlpha;
      if (pass === 'shape') g.globalAlpha = a0 * strokeA;
      g.stroke(b.body);
      g.globalAlpha = a0;
      if (b.heads) { g.fillStyle = pass === 'shadow' ? color! : C; g.fill(b.heads); }
    }
  };
  /* the moving half of scroll: the pattern sliding inside the shape, or dashes running along the line */
  if (mode.scroll === 'move') {
    const t = mode.t ?? 0, sp = spd(it.fx?.sp);
    if (filled && it.fp?.pat) {
      const p = patternOf(g, it, px * sc, t * 0.5 * sp);
      if (p) { g.fillStyle = p; g.fill(b.body, rule); }
    } else if (C) {
      g.strokeStyle = C;
      g.lineWidth = lw;
      g.setLineDash([lw * 2.2, lw * 2.2]);
      g.lineDashOffset = -t * 1.2 * sp;
      g.stroke(b.body);
    }
    g.restore();
    return;
  }
  const f = fx ? it.fx : undefined;
  const shadowOnly = (color: string, blur: number, ox: number, oy: number) => {
    /* the shape far off the canvas, its shadow brought back: only the shadow lands */
    const m = g.getTransform();
    g.save();
    const BIG = 100000;
    g.setTransform(m.a, m.b, m.c, m.d, m.e - BIG, m.f);
    g.shadowColor = color;
    g.shadowBlur = blur;
    g.shadowOffsetX = BIG + ox;
    g.shadowOffsetY = oy;
    paint('shadow', color);
    g.restore();
  };
  /* (shadow lengths are in canvas pixels, whatever the transform) */
  const dev = px * sc;
  if (f?.sh) shadowOnly('rgba(0,0,0,0.5)', uq(f.sh) * dev * 0.8, uq(f.sh) * dev * 0.6, uq(f.sh) * dev * 0.6);
  if (f?.glow) {
    const gc = f.gc ?? C ?? F ?? '#ffffff';
    shadowOnly(gc, uq(f.glow) * dev, 0, 0);
    shadowOnly(rgba(gc, 0.6), uq(f.glow) * dev * 0.4, 0, 0);
  }
  if (f?.blur) {
    if (canFilter(g)) {
      g.filter = `blur(${(uq(f.blur) * dev).toFixed(1)}px)`;
      paint('shape');
      g.filter = 'none';
    } else shadowOnly(C ?? F ?? '#ffffff', uq(f.blur) * dev * 2, 0, 0);
  } else paint('shape');
  g.restore();
}

/* a few points on the item for its sparkle (map tiles), the same each time */
function sparklePts(it: ArtItem): Pt[] {
  const b = artPath(it), pts = b.pts;
  if (!pts.length) return [];
  const n = Math.min(8, Math.max(3, Math.round(pts.length / 4)));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[Math.floor(((i + 0.5) / n) * pts.length)];
    const [a, bb, c, d, e, f] = itemMatrix(it);
    out.push([a * p[0] + c * p[1] + e, bb * p[0] + d * p[1] + f]);
  }
  return out;
}
function drawStars(g: G, pts: readonly Pt[], t: number, sp: number, color: string, size: number) {
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = color;
  for (let i = 0; i < pts.length; i++) {
    const ph = (i * 2.399) % (Math.PI * 2);
    const k = Math.max(0, Math.sin(t * 2.2 * sp + ph)) ** 3;
    if (k < 0.04) continue;
    const s = size * (0.5 + 0.5 * k), [x, y] = pts[i];
    g.globalAlpha = k;
    g.beginPath();
    g.moveTo(x, y - s);
    g.quadraticCurveTo(x, y, x + s, y);
    g.quadraticCurveTo(x, y, x, y + s);
    g.quadraticCurveTo(x, y, x - s, y);
    g.quadraticCurveTo(x, y, x, y - s);
    g.fill();
  }
  g.restore();
}

/* does the layer hold photos */
const imgLayers = new WeakMap<ArtLayer, boolean>();
function hasImg(L: ArtLayer) {
  let v = imgLayers.get(L);
  if (v === undefined) imgLayers.set(L, (v = L.items.some((it) => it.k === 'img')));
  return v;
}

/* (fxTiers.ts ART_BAKE) an 'under' layer whose still picture looks the same drawn into the map's own picture: plain blend,
   no photos (they load later), and no animation of the whole layer (with effects off everything is still). Its animated
   items are left out of that picture as they are out of the layer's own (liveOnly) and drawn each frame (ArtDraw.baked) */
export function bakesWithMap(L: ArtLayer, fx: boolean) {
  return L.at === 'under' && !L.hide && L.items.length > 0 && !(L.bl && BLEND_OP[L.bl]) && !hasImg(L) && !(fx && L.fx?.an);
}

/* which part of an animated item is live: none (baked as usual), all of it (pulse, cycle: left out of the bake),
   or an overlay over its bake (scroll, sparkle) */
const liveOnly = (it: ArtItem) => it.fx?.an === 'pulse' || it.fx?.an === 'cycle';

/* ---------- the renderer ---------- */
export class ArtRenderer {
  private art: MapArt | null = null;
  private w = 0;
  private h = 0;
  private baked = new WeakMap<ArtLayer, Baked>();
  private sprites = new WeakMap<ArtItem, Map<number, Sprite>>();
  private maskIds = new WeakMap<object, number>();
  private nextMask = 1;
  private frameBakes = 0;
  private frameChunks = 0;
  private lastCall = -1e9;
  /* each layer's last picture by id, shown while a changed layer waits its turn */
  private lastById = new Map<string, Baked>();
  private frameAt = -1;
  stats = { bakes: 0, sprites: 0, live: 0, layers: 0, chunks: 0 };

  setArt(art: MapArt | null | undefined, w: number, h: number) {
    this.art = art && art.layers?.length ? art : null;
    this.w = w;
    this.h = h;
    if (this.lastById.size) { const ids = new Set(this.art?.layers.map((l) => l.id)); for (const id of [...this.lastById.keys()]) if (!ids.has(id)) this.lastById.delete(id); }
  }
  get has() { return !!this.art; }

  private maskId(m: ParsedMap | null) {
    if (!m) return 0;
    let id = this.maskIds.get(m);
    if (!id) this.maskIds.set(m, (id = this.nextMask++));
    return id;
  }

  /* layers at this place that show now */
  layersAt(place: ArtPlace, o: Pick<ArtDraw, 'floor' | 'layered' | 'hidden'>): ArtLayer[] {
    if (!this.art) return [];
    return this.art.layers.filter((L) => L.at === place && !L.hide && L.items.length && (!o.layered || L.fl === undefined || L.fl === o.floor) && !o.hidden?.(L));
  }

  /* Draws the layers at `place`. g: any transform (it is saved and put back). */
  draw(g: G, place: ArtPlace, o: ArtDraw) {
    const layers = this.layersAt(place, o);
    if (!layers.length) return;
    /* a new frame: the clock moved, or a while since the last call (the editor draws with the clock still) */
    const now = Math.round(o.t * 1000), wall = typeof performance !== 'undefined' ? performance.now() : 0;
    if (now !== this.frameAt || wall - this.lastCall > 8) { this.frameAt = now; this.frameBakes = 0; this.frameChunks = 0; }
    g.save();
    for (const L of layers) {
      const skip = o.skip && o.skip.id === L.id ? o.skip.set : null;
      if (o.baked?.(L)) {
        if (o.fx) {
          g.globalCompositeOperation = 'source-over';
          g.setTransform(o.S, 0, 0, o.S, o.sx, o.sy);
          this.drawLive(g, L, o, skip, L.op ?? 1);
        }
        continue;
      }
      const bk = this.bakeOf(L, o, skip);
      if (!bk) continue;
      this.stats.layers++;
      const fxL = o.fx ? L.fx : undefined;
      let alpha = L.op ?? 1;
      if (fxL?.an === 'pulse') alpha *= 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(o.t * Math.PI * 2 * 0.25 * spd(fxL.sp)));
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = alpha;
      g.globalCompositeOperation = BLEND_OP[L.bl ?? ''] ?? 'source-over';
      const cycled = fxL?.an === 'cycle' && canFilter(g);
      if (cycled) g.filter = `hue-rotate(${Math.round((o.t * 25 * spd(fxL!.sp)) % 360)}deg)`;
      if (bk.can) {
        const dx = o.sx + bk.x0 * o.S, dy = o.sy + bk.y0 * o.S, dw = (bk.x1 - bk.x0) * o.S, dh = (bk.y1 - bk.y0) * o.S;
        if (fxL?.an === 'scroll' && this.w > 0) {
          /* drifting sideways, wrapping round the map */
          const off = ((o.t * 0.4 * spd(fxL.sp)) % this.w) * o.S;
          g.save();
          g.beginPath();
          g.rect(o.sx, o.sy, this.w * o.S, this.h * o.S);
          g.clip();
          g.drawImage(bk.can, dx + off, dy, dw, dh);
          g.drawImage(bk.can, dx + off - this.w * o.S, dy, dw, dh);
          g.restore();
        } else if (dx < o.W && dy < o.H && dx + dw > 0 && dy + dh > 0 && !this.drawChunks(g, L, bk, o)) g.drawImage(bk.can, dx, dy, dw, dh);
      }
      if (cycled) g.filter = 'none';
      g.setTransform(o.S, 0, 0, o.S, o.sx, o.sy);
      if (fxL?.an === 'sparkle' && bk.spark.length) drawStars(g, bk.spark, o.t, spd(fxL.sp), '#ffffff', 0.22);
      /* the live part of animated items */
      if (o.fx && !o.still) this.drawLive(g, L, o, skip, alpha);
    }
    g.restore();
    this.lastCall = typeof performance !== 'undefined' ? performance.now() : 0;
  }

  private drawLive(g: G, L: ArtLayer, o: ArtDraw, skip: ReadonlySet<number> | null, alpha: number) {
    const vx0 = -o.sx / o.S, vy0 = -o.sy / o.S, vx1 = (o.W - o.sx) / o.S, vy1 = (o.H - o.sy) / o.S;
    L.items.forEach((it, i) => {
      const an = it.fx?.an;
      if (!an || skip?.has(i)) return;
      const bb = itemBounds(it);
      if (bb.x1 < vx0 || bb.y1 < vy0 || bb.x0 > vx1 || bb.y0 > vy1) return;
      this.stats.live++;
      const sp = spd(it.fx!.sp);
      g.globalAlpha = alpha;
      if (an === 'pulse') {
        const s = this.spriteOf(it, o.S);
        const k = 0.5 + 0.5 * Math.sin(o.t * Math.PI * 2 * 0.3 * sp + (i % 7));
        const z = 0.96 + 0.08 * k, cx = (s.x0 + s.w / 2), cy = (s.y0 + s.h / 2);
        g.globalAlpha = alpha * (0.55 + 0.45 * k);
        g.drawImage(s.can, cx - (s.w / 2) * z, cy - (s.h / 2) * z, s.w * z, s.h * z);
      } else if (an === 'cycle') {
        /* 12 pictures round the colour wheel (made as they're first needed), the two nearest crossfaded */
        const h = (((o.t * 30 * sp + i * 40) % 360) + 360) % 360, k = h / 30, a = Math.floor(k) % 12, b = (a + 1) % 12, f = k - Math.floor(k);
        const sa = this.spriteOf(it, o.S, a * 30), sb = this.spriteOf(it, o.S, b * 30);
        g.globalAlpha = alpha;
        g.drawImage(sa.can, sa.x0, sa.y0, sa.w, sa.h);
        g.globalAlpha = alpha * f;
        g.drawImage(sb.can, sb.x0, sb.y0, sb.w, sb.h);
      } else if (an === 'scroll') {
        drawArtItem(g, it, o.S, true, { scroll: 'move', t: o.t });
      } else if (an === 'sparkle') {
        drawStars(g, sparklePts(it), o.t, sp, '#ffffff', Math.max(0.14, Math.min(0.35, uq(it.w ?? 6) * 2)));
      }
    });
    g.globalAlpha = 1;
  }

  /* an item's own picture (pulse; color cycle at each hue step), with its effects, at the zoom's bucket */
  private spriteOf(it: ArtItem, S: number, hue = 0): Sprite {
    const px = bucketFor(S);
    const key = `${px}`;
    let byHue = this.sprites.get(it);
    if (!byHue) this.sprites.set(it, (byHue = new Map()));
    const old = byHue.get(hue);
    if (old && old.key === key) return old;
    const b = itemBounds(it, true);
    const w = Math.max(0.05, b.x1 - b.x0), h = Math.max(0.05, b.y1 - b.y0);
    const k = Math.min(px, MAX_SIDE / 4 / w, MAX_SIDE / 4 / h);
    const can = old?.can ?? makeCanvas();
    can.width = Math.max(1, Math.ceil(w * k));
    can.height = Math.max(1, Math.ceil(h * k));
    const g = can.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, can.width, can.height);
    g.setTransform(k, 0, 0, k, -b.x0 * k, -b.y0 * k);
    drawArtItem(g, it, k, true, hue ? { hue } : {});
    const s: Sprite = { key, can, x0: b.x0, y0: b.y0, w, h };
    byHue.set(hue, s);
    this.stats.sprites++;
    return s;
  }

  /* the layer's picture, made again only when it has to be */
  private bakeOf(L: ArtLayer, o: ArtDraw, skip: ReadonlySet<number> | null): Baked | null {
    const want = bucketFor(o.S);
    const mask = L.at === 'under' ? this.maskId(o.mask) : 0;
    const sk = skip?.size ? [...skip].join(',') : '';
    /* (a layer with photos is made again as they load) */
    const key = `${o.fx ? 1 : 0}|${mask}|${sk}|${hasImg(L) ? artImageVersion() : ''}`;
    const old = this.baked.get(L);
    /* a layer seen for the first time waits its turn: one picture a frame, so a map with heavy art doesn't stall */
    if (!old && this.frameBakes >= 1 && !o.eager) return this.lastById.get(L.id) ?? null;
    if (old && old.key === key) {
      /* the zoom moved: keep the old picture while it's within slack, while it's as sharp as its size allows, or
         when this frame has already made one (the rest catch up next frames) */
      if (!old.can || (old.px >= want * 0.6 && old.px <= want * 1.7) || (want > old.px && old.px >= old.cap - 0.01) || (this.frameBakes >= 1 && !o.eager)) return old;
    }
    this.frameBakes++;
    return this.bake(L, o, want, key, skip, old);
  }

  private bake(L: ArtLayer, o: ArtDraw, want: number, key: string, skip: ReadonlySet<number> | null, old?: Baked): Baked {
    this.stats.bakes++;
    const items = L.items.filter((it, i) => !skip?.has(i) && !(o.fx && liveOnly(it)));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of items) {
      if (it.er) continue;
      const b = itemBounds(it, o.fx);
      if (b.x0 < x0) x0 = b.x0;
      if (b.y0 < y0) y0 = b.y0;
      if (b.x1 > x1) x1 = b.x1;
      if (b.y1 > y1) y1 = b.y1;
    }
    const lf = o.fx ? L.fx : undefined;
    const lpad = lf ? uq((lf.glow ?? 0) * 1.5 + (lf.sh ?? 0) * 1.6 + (lf.blur ?? 0) * 1.5) : 0;
    x0 = Math.max(-2, Math.floor((x0 - lpad) * 4) / 4);
    y0 = Math.max(-2, Math.floor((y0 - lpad) * 4) / 4);
    x1 = Math.min(this.w + 2, Math.ceil((x1 + lpad) * 4) / 4);
    y1 = Math.min(this.h + 2, Math.ceil((y1 + lpad) * 4) / 4);
    const out: Baked = { key, can: null, x0: 0, y0: 0, x1: 0, y1: 0, px: want, cap: Infinity, spark: [], items, lpad, chunks: null };
    if (!(x1 > x0 && y1 > y0)) {
      this.baked.set(L, out);
      this.lastById.set(L.id, out);
      return out;
    }
    const bw = x1 - x0, bh = y1 - y0;
    const cap = Math.min(MAX_SIDE / bw, MAX_SIDE / bh, Math.sqrt(MAX_AREA / (bw * bh)));
    const px = Math.max(1, Math.min(want, cap));
    const can = old?.can ?? makeCanvas();
    can.width = Math.max(1, Math.ceil(bw * px));
    can.height = Math.max(1, Math.ceil(bh * px));
    this.paintRegion(can, L, items, x0, y0, px, o, lpad);
    Object.assign(out, { can, x0, y0, x1: x0 + can.width / px, y1: y0 + can.height / px, px, cap });
    if (lf?.an === 'sparkle') out.spark = sparkleFromPixels(can.getContext('2d')!, can, x0, y0, px);
    this.baked.set(L, out);
    this.lastById.set(L.id, out);
    return out;
  }

  /* Paints a layer's items into `can`, whose top left is map point (x0, y0), at px pixels a tile: layer effects
     (drawn from a copy with a margin, so glows and shadows from just outside come in), then the walls cut out of
     floor paint. */
  private paintRegion(can: Can, L: ArtLayer, items: readonly ArtItem[], x0: number, y0: number, px: number, o: ArtDraw, lpad: number) {
    const g = can.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.clearRect(0, 0, can.width, can.height);
    const lf = o.fx ? L.fx : undefined;
    const x1 = x0 + can.width / px, y1 = y0 + can.height / px;
    const paintAll = (gg: G, ox: number, oy: number, m: number) => {
      gg.setTransform(px, 0, 0, px, -ox * px, -oy * px);
      for (const it of items) {
        const b = itemBounds(it, o.fx);
        if (b.x1 < ox || b.y1 < oy || b.x0 > x1 + m || b.y0 > y1 + m) continue;
        drawArtItem(gg, it, px, o.fx, o.fx && it.fx?.an === 'scroll' ? { scroll: 'base' } : {});
      }
    };
    if (lf && (lf.glow || lf.sh || lf.blur)) {
      /* layer effects: the layer drawn on its own first, then onto its picture with them */
      const m = Math.ceil(lpad * px) / px;
      const tmp = makeCanvas();
      tmp.width = can.width + Math.round(2 * m * px);
      tmp.height = can.height + Math.round(2 * m * px);
      paintAll(tmp.getContext('2d')!, x0 - m, y0 - m, m);
      const pic = (color?: string, blur = 0, ox = 0, oy = 0) => {
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        if (color) {
          g.shadowColor = color;
          g.shadowBlur = blur;
          g.shadowOffsetX = ox;
          g.shadowOffsetY = oy;
        }
        g.drawImage(tmp, -m * px, -m * px);
        g.restore();
      };
      if (lf.sh) pic('rgba(0,0,0,0.55)', uq(lf.sh) * px * 0.8, uq(lf.sh) * px * 0.6, uq(lf.sh) * px * 0.6);
      if (lf.glow) pic(lf.gc ?? '#ffffff', uq(lf.glow) * px);
      if (lf.blur && canFilter(g)) {
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.filter = `blur(${(uq(lf.blur) * px).toFixed(1)}px)`;
        g.drawImage(tmp, -m * px, -m * px);
        g.restore();
      } else pic();
    } else paintAll(g, x0, y0, 0);
    /* floor paint: cut away where the walls are */
    if (L.at === 'under' && o.mask) {
      g.setTransform(px, 0, 0, px, -x0 * px, -y0 * px);
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = '#000';
      wallMask(g, o.mask, Math.floor(x0), Math.floor(y0), Math.ceil(x1), Math.ceil(y1));
      g.globalCompositeOperation = 'source-over';
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* A layer too big to draw sharp in one picture (a huge map) is drawn sharp in pieces around the camera, over its
     softer whole picture, which shows where a piece isn't made yet. Pieces are kept (least recently used out) until
     the layer changes or the zoom leaves the slack. False when the layer isn't drawn that way. */
  private drawChunks(g: G, L: ArtLayer, bk: Baked, o: ArtDraw): boolean {
    const want = bucketFor(o.S);
    if (!bk.can || bk.px >= want * 0.8 || (o.fx && L.fx?.an === 'scroll')) return false;
    if (!bk.chunks || bk.chunks.px < want * 0.6 || bk.chunks.px > want * 1.7) bk.chunks = { px: want, T: Math.max(2, Math.floor(1024 / want)), map: new Map() };
    const C = bk.chunks, T = C.T;
    const vx0 = -o.sx / o.S, vy0 = -o.sy / o.S, vx1 = (o.W - o.sx) / o.S, vy1 = (o.H - o.sy) / o.S;
    const cx0 = Math.max(0, Math.floor((vx0 - bk.x0) / T)), cy0 = Math.max(0, Math.floor((vy0 - bk.y0) / T));
    const cx1 = Math.min(Math.ceil((bk.x1 - bk.x0) / T) - 1, Math.floor((vx1 - bk.x0) / T)), cy1 = Math.min(Math.ceil((bk.y1 - bk.y0) / T) - 1, Math.floor((vy1 - bk.y0) / T));
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const x0 = bk.x0 + cx * T, y0 = bk.y0 + cy * T, x1 = Math.min(bk.x1, x0 + T), y1 = Math.min(bk.y1, y0 + T);
      const k = cy * 4096 + cx;
      let c = C.map.get(k);
      if (c) C.map.delete(k);
      else if (this.frameChunks < 2 || o.eager) {
        this.frameChunks++;
        this.stats.chunks++;
        if (C.map.size >= 30) {
          const first = C.map.keys().next().value!;
          c = C.map.get(first);
          C.map.delete(first);
        }
        c ??= makeCanvas();
        c.width = Math.max(1, Math.ceil((x1 - x0) * C.px));
        c.height = Math.max(1, Math.ceil((y1 - y0) * C.px));
        this.paintRegion(c, L, bk.items, x0, y0, C.px, o, bk.lpad);
      }
      /* whole-pixel edges so the pieces meet without seams */
      const l = Math.round(o.sx + x0 * o.S), t = Math.round(o.sy + y0 * o.S), r = Math.round(o.sx + x1 * o.S), b = Math.round(o.sy + y1 * o.S);
      if (c) {
        C.map.set(k, c);
        g.drawImage(c, 0, 0, (x1 - x0) * C.px, (y1 - y0) * C.px, l, t, r - l, b - t);
      } else g.drawImage(bk.can, (x0 - bk.x0) * bk.px, (y0 - bk.y0) * bk.px, (x1 - x0) * bk.px, (y1 - y0) * bk.px, l, t, r - l, b - t);
    }
    return true;
  }
}

/* twinkle spots over a layer's paint: up to 40 opaque pixels, picked evenly */
function sparkleFromPixels(g: G, can: Can, x0: number, y0: number, px: number): Pt[] {
  try {
    const step = Math.max(1, Math.floor(Math.sqrt((can.width * can.height) / 900)));
    const d = g.getImageData(0, 0, can.width, can.height).data;
    const hits: Pt[] = [];
    for (let y = Math.floor(step / 2); y < can.height; y += step) for (let x = Math.floor(step / 2); x < can.width; x += step) {
      if (d[(y * can.width + x) * 4 + 3] > 140) hits.push([x0 + x / px, y0 + y / px]);
    }
    if (hits.length <= 40) return hits;
    const out: Pt[] = [];
    for (let i = 0; i < 40; i++) out.push(hits[Math.floor(((i * 0.618034) % 1) * hits.length)]);
    return out;
  } catch {
    return [];
  }
}

/* The walls of a floor, filled: wall tiles, the solid halves of corners, and drawn walls (with their holes). */
function wallMask(g: G, m: ParsedMap, x0: number, y0: number, x1: number, y1: number) {
  g.beginPath();
  const X0 = Math.max(0, x0), Y0 = Math.max(0, y0), X1 = Math.min(m.w, x1), Y1 = Math.min(m.h, y1);
  for (let y = Y0; y < Y1; y++) {
    let run = -1;
    for (let x = X0; x <= X1; x++) {
      const c = x < X1 ? charAt(m, x, y) : '';
      const solid = x < X1 && (isSolidChar(c) || c === ' ') && !m.cover?.[y * m.w + x];
      if (solid && run < 0) run = x;
      if (!solid && run >= 0) { g.rect(run, y, x - run, 1); run = -1; }
      if (x < X1 && isDiagChar(c)) {
        const d = diagBase(c);
        const tri: Pt[] = d === '7' ? [[0, 0], [1, 0], [0, 1]] : d === '9' ? [[0, 0], [1, 0], [1, 1]] : d === '1' ? [[0, 0], [0, 1], [1, 1]] : [[1, 0], [1, 1], [0, 1]];
        g.moveTo(x + tri[0][0], y + tri[0][1]);
        g.lineTo(x + tri[1][0], y + tri[1][1]);
        g.lineTo(x + tri[2][0], y + tri[2][1]);
        g.closePath();
      }
    }
  }
  g.fill();
  /* outside the map */
  g.beginPath();
  g.rect(x0 - 1, y0 - 1, x1 - x0 + 2, y1 - y0 + 2);
  g.rect(0, 0, m.w, m.h);
  g.fill('evenodd');
  /* curved pieces (their cells hold '#' but only their own shape is wall) */
  if (m.wallPieces?.length) {
    g.beginPath();
    for (const pc of m.wallPieces) for (const poly of pc.polys) {
      poly.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
    }
    g.fill('nonzero');
  }
  for (const f of m.drawn ?? []) {
    if (!f.closed || f.ghost) continue;
    g.beginPath();
    for (const r of [f.pts, ...(f.holes ?? [])]) {
      r.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
    }
    g.fill('evenodd');
  }
}

/* ---------- picking (the editor) ---------- */
let hitG: G | null = null;
/* is map point p on the item (inside its fill, or within tol tiles of its line)? */
export function hitArtItem(it: ArtItem, p: Pt, tol: number): boolean {
  const bb = itemBounds(it, false);
  if (p[0] < bb.x0 - tol || p[1] < bb.y0 - tol || p[0] > bb.x1 + tol || p[1] > bb.y1 + tol) return false;
  hitG ??= makeCanvas().getContext('2d');
  const g = hitG!;
  const K = 64;
  const [a, b, c, d, e, f] = itemMatrix(it);
  g.setTransform(a * K, b * K, c * K, d * K, e * K, f * K);
  const P = artPath(it);
  const sc = Math.sqrt(Math.abs(a * d - b * c)) || 1;
  const filled = it.k === 'img' || (!it.er && !!(it.f || it.fp?.pat) && (it.k !== 'path' || !!it.z || !!it.s));
  if (filled && g.isPointInPath(P.body, p[0] * K, p[1] * K, it.nz ? 'nonzero' : 'evenodd')) return true;
  g.lineWidth = Math.max(uq(it.w ?? 4), (tol * 2) / sc);
  if (it.k !== 'img' && (it.c || it.er || !filled) && g.isPointInStroke(P.body, p[0] * K, p[1] * K)) return true;
  if (P.heads && g.isPointInPath(P.heads, p[0] * K, p[1] * K)) return true;
  return false;
}
/* the corners of an item's own box on the map (for selection outlines), clockwise from top left */
export function itemCorners(it: ArtItem, pad = 0): Pt[] {
  const b = localBox(it);
  const [a, bb, c, d, e, f] = itemMatrix(it);
  const sx = Math.hypot(a, bb) || 1, sy = Math.hypot(c, d) || 1;
  const px = pad / sx, py = pad / sy;
  return ([[b.x0 - px, b.y0 - py], [b.x1 + px, b.y0 - py], [b.x1 + px, b.y1 + py], [b.x0 - px, b.y1 + py]] as Pt[]).map((p) => [a * p[0] + c * p[1] + e, bb * p[0] + d * p[1] + f] as Pt);
}
