
/* still pictures' versions: a canvas drawn again in place is bumped, so the floor sends it again */
const PIC_VER = new WeakMap<object, number>();
let picSeq = 0;
export function bumpPic(c: object) {
  PIC_VER.set(c, ++picSeq);
}

/* A Path2D that knows its box (in its own units, before the context's transform): splats.ts makes its marks with it,
   so a splat sends only its own spot. Any other Path2D drawn on the floor makes the whole picture count. */
const PATH_BOX = new WeakMap<object, number[]>();
type P2 = typeof Path2D;
export const BoxPath: P2 = typeof Path2D === 'undefined' ? (class {} as unknown as P2) : class BoxPath extends Path2D {
  private grow(x: number, y: number, r = 0) {
    let b = PATH_BOX.get(this);
    if (!b) PATH_BOX.set(this, (b = [Infinity, Infinity, -Infinity, -Infinity]));
    if (x - r < b[0]) b[0] = x - r;
    if (y - r < b[1]) b[1] = y - r;
    if (x + r > b[2]) b[2] = x + r;
    if (y + r > b[3]) b[3] = y + r;
  }
  override moveTo(x: number, y: number) { this.grow(x, y); super.moveTo(x, y); }
  override lineTo(x: number, y: number) { this.grow(x, y); super.lineTo(x, y); }
  override quadraticCurveTo(a: number, b: number, x: number, y: number) { this.grow(a, b); this.grow(x, y); super.quadraticCurveTo(a, b, x, y); }
  override bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { this.grow(a, b); this.grow(c, d); this.grow(x, y); super.bezierCurveTo(a, b, c, d, x, y); }
  override arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) { this.grow(x, y, Math.abs(r)); super.arc(x, y, r, a0, a1, ccw); }
  override arcTo(a: number, b: number, x: number, y: number, r: number) { this.grow(a, b); this.grow(x, y); super.arcTo(a, b, x, y, r); }
  override ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean) { this.grow(x, y, Math.max(Math.abs(rx), Math.abs(ry))); super.ellipse(x, y, rx, ry, rot, a0, a1, ccw); }
  override rect(x: number, y: number, w: number, h: number) { this.grow(x, y); this.grow(x + w, y + h); super.rect(x, y, w, h); }
  override roundRect(x: number, y: number, w: number, h: number, r?: number | DOMPointInit | (number | DOMPointInit)[]) { this.grow(x, y); this.grow(x + w, y + h); super.roundRect(x, y, w, h, r); }
  override addPath(p: Path2D, m?: DOMMatrix2DInit) { NO_BOX.add(this); super.addPath(p, m); }
};
const NO_BOX = new WeakSet<object>();

/* compositing modes that change pixels outside the shape drawn */
const WIDE_OPS = new Set(['copy', 'source-in', 'source-out', 'destination-in', 'destination-atop']);
const PAD = 2;

export type FloorCalls = {
  /* the whole picture counts (why, for the stats) */
  full: string;
  /* this frame's moving boxes, canvas px: x0, y0, x1, y1 each */
  boxes: number[];
  /* still calls: signature (origin-free) and box */
  still: string[];
  stillBox: number[];
};

type Ctx = CanvasRenderingContext2D & Record<string, unknown>;

export class FloorTrack {
  private g: Ctx;
  private m: DOMMatrix | null = null;
  private clips: boolean[] = [];
  private clipped = false;
  private stillOn = false;
  private ox = 0;
  private oy = 0;
  /* the path being built, canvas px */
  private pb = [Infinity, Infinity, -Infinity, -Infinity];
  private cur: FloorCalls = { full: '', boxes: [], still: [], stillBox: [] };

  constructor(g: CanvasRenderingContext2D) {
    this.g = g as Ctx;
    this.install();
  }

  /* a new frame painted with its map origin at canvas px (ox, oy) */
  begin(ox: number, oy: number) {
    this.ox = ox;
    this.oy = oy;
    this.cur = { full: '', boxes: [], still: [], stillBox: [] };
    this.m = null;
    this.clips.length = 0;
    this.clipped = false;
    this.stillOn = false;
    this.pb[0] = this.pb[1] = Infinity;
    this.pb[2] = this.pb[3] = -Infinity;
  }
  end(): FloorCalls {
    return this.cur;
  }
  /* the calls between still(true) and still(false) draw still pictures */
  still(on: boolean) {
    this.stillOn = on;
  }

  private mat() {
    return (this.m ??= this.g.getTransform());
  }
  private full(why: string) {
    if (!this.cur.full) this.cur.full = why;
  }
  /* (x, y) through the transform into the box b */
  private pt(b: number[], x: number, y: number) {
    const m = this.mat();
    const X = m.a * x + m.c * y + m.e, Y = m.b * x + m.d * y + m.f;
    if (X < b[0]) b[0] = X;
    if (Y < b[1]) b[1] = Y;
    if (X > b[2]) b[2] = X;
    if (Y > b[3]) b[3] = Y;
  }
  private circ(b: number[], x: number, y: number, r: number) {
    const m = this.mat(), s = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)) * r;
    const X = m.a * x + m.c * y + m.e, Y = m.b * x + m.d * y + m.f;
    if (X - s < b[0]) b[0] = X - s;
    if (Y - s < b[1]) b[1] = Y - s;
    if (X + s > b[2]) b[2] = X + s;
    if (Y + s > b[3]) b[3] = Y + s;
  }
  private rectBox(x: number, y: number, w: number, h: number) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    this.pt(b, x, y);
    this.pt(b, x + w, y);
    this.pt(b, x, y + h);
    this.pt(b, x + w, y + h);
    return b;
  }
  /* a drawn box, padded by what the context's state adds around a shape */
  private add(b: number[], stroke: boolean) {
    if (!(b[2] >= b[0] && b[3] >= b[1])) return;
    const g = this.g;
    if (WIDE_OPS.has(g.globalCompositeOperation)) return this.full('op ' + g.globalCompositeOperation);
    let p = PAD;
    if (stroke) {
      const m = this.mat(), s = Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
      p += (g.lineWidth / 2) * s * (g.lineJoin === 'miter' ? Math.max(1, g.miterLimit) : 1.5);
    }
    const f = g.filter;
    if (f && f !== 'none') {
      if (/drop-shadow|url\(/.test(f)) return this.full('filter');
      const bl = /blur\(([\d.]+)px\)/.exec(f);
      if (bl) p += Number(bl[1]) * 3;
      else if (/blur/.test(f)) return this.full('filter');
    }
    let x0 = b[0] - p, y0 = b[1] - p, x1 = b[2] + p, y1 = b[3] + p;
    if (g.shadowBlur > 0 || g.shadowOffsetX || g.shadowOffsetY) {
      const sb = g.shadowBlur * 2 + 2, ox = g.shadowOffsetX, oy = g.shadowOffsetY;
      x0 = Math.min(x0, x0 + ox - sb);
      y0 = Math.min(y0, y0 + oy - sb);
      x1 = Math.max(x1, x1 + ox + sb);
      y1 = Math.max(y1, y1 + oy + sb);
    }
    this.cur.boxes.push(x0, y0, x1, y1);
  }
  private pathOf(p: unknown) {
    if (!(p instanceof Path2D)) return this.pb;
    const pb = PATH_BOX.get(p);
    if (!pb || NO_BOX.has(p)) return null;
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    this.pt(b, pb[0], pb[1]);
    this.pt(b, pb[2], pb[1]);
    this.pt(b, pb[0], pb[3]);
    this.pt(b, pb[2], pb[3]);
    return b;
  }

  private install() {
    const g = this.g, T = this;
    const proto = Object.getPrototypeOf(g) as Record<string, (...a: unknown[]) => unknown>;
    const wrap = (k: string, fn: (a: unknown[]) => void) => {
      const real = proto[k];
      if (typeof real !== 'function') return;
      g[k] = function (this: unknown, ...a: unknown[]) {
        fn(a);
        return real.apply(g, a);
      };
    };
    const after = (k: string, fn: (a: unknown[]) => void) => {
      const real = proto[k];
      if (typeof real !== 'function') return;
      g[k] = function (this: unknown, ...a: unknown[]) {
        const r = real.apply(g, a);
        fn(a);
        return r;
      };
    };
    for (const k of ['setTransform', 'transform', 'translate', 'scale', 'rotate', 'resetTransform']) after(k, () => { T.m = null; });
    after('reset', () => { T.m = null; T.clips.length = 0; T.clipped = false; T.pb[0] = T.pb[1] = Infinity; T.pb[2] = T.pb[3] = -Infinity; });
    wrap('save', () => { T.clips.push(T.clipped); });
    after('restore', () => { T.m = null; if (T.clips.length) T.clipped = T.clips.pop()!; });
    wrap('clip', () => { T.clipped = true; });
    const pb = this.pb;
    wrap('beginPath', () => { pb[0] = pb[1] = Infinity; pb[2] = pb[3] = -Infinity; });
    wrap('moveTo', (a) => T.pt(pb, a[0] as number, a[1] as number));
    wrap('lineTo', (a) => T.pt(pb, a[0] as number, a[1] as number));
    wrap('quadraticCurveTo', (a) => { T.pt(pb, a[0] as number, a[1] as number); T.pt(pb, a[2] as number, a[3] as number); });
    wrap('bezierCurveTo', (a) => { T.pt(pb, a[0] as number, a[1] as number); T.pt(pb, a[2] as number, a[3] as number); T.pt(pb, a[4] as number, a[5] as number); });
    wrap('arcTo', (a) => { T.pt(pb, a[0] as number, a[1] as number); T.pt(pb, a[2] as number, a[3] as number); });
    wrap('arc', (a) => T.circ(pb, a[0] as number, a[1] as number, Math.abs(a[2] as number)));
    wrap('ellipse', (a) => T.circ(pb, a[0] as number, a[1] as number, Math.max(Math.abs(a[2] as number), Math.abs(a[3] as number))));
    const rp = (a: unknown[]) => { const [x, y, w, h] = a as number[]; T.pt(pb, x, y); T.pt(pb, x + w, y); T.pt(pb, x, y + h); T.pt(pb, x + w, y + h); };
    wrap('rect', rp);
    wrap('roundRect', rp);
    wrap('fill', (a) => { const b = T.pathOf(a[0]); if (b) T.add(b, false); else T.full('path'); });
    wrap('stroke', (a) => { const b = T.pathOf(a[0]); if (b) T.add(b, true); else T.full('path'); });
    wrap('fillRect', (a) => T.add(T.rectBox(...(a as [number, number, number, number])), false));
    wrap('strokeRect', (a) => T.add(T.rectBox(...(a as [number, number, number, number])), true));
    wrap('clearRect', (a) => T.drawn(T.rectBox(...(a as [number, number, number, number])), null));
    wrap('putImageData', (a) => {
      const d = a[0] as ImageData, x = a[1] as number, y = a[2] as number;
      T.cur.boxes.push(x - PAD, y - PAD, x + d.width + PAD, y + d.height + PAD);
    });
    const text = (stroke: boolean) => (a: unknown[]) => {
      const t = T.g.measureText(String(a[0])), x = a[1] as number, y = a[2] as number;
      T.add(T.rectBox(x - t.actualBoundingBoxLeft, y - t.actualBoundingBoxAscent, t.actualBoundingBoxLeft + t.actualBoundingBoxRight, t.actualBoundingBoxAscent + t.actualBoundingBoxDescent), stroke);
    };
    wrap('fillText', text(false));
    wrap('strokeText', text(true));
    wrap('drawImage', (a) => {
      const img = a[0] as { width: number; height: number; naturalWidth?: number; naturalHeight?: number; displayWidth?: number; displayHeight?: number };
      let b: number[];
      if (a.length >= 9) b = T.rectBox(a[5] as number, a[6] as number, a[7] as number, a[8] as number);
      else if (a.length >= 5) b = T.rectBox(a[1] as number, a[2] as number, a[3] as number, a[4] as number);
      else b = T.rectBox(a[1] as number, a[2] as number, img.naturalWidth || img.displayWidth || img.width, img.naturalHeight || img.displayHeight || img.height);
      T.drawn(b, img);
    });
  }

  /* A picture from a versioned canvas (a still picture, a piece's sprite: bumpPic), unclipped, without a filter or
     shadow, or a clear between still(true) and still(false), is compared with the last frame's calls; anything else
     is a moving box. */
  private drawn(b: number[], src: object | null) {
    const g = this.g;
    const ver = src ? PIC_VER.get(src) : this.stillOn ? 0 : undefined;
    if (ver === undefined || this.clipped || (g.filter || 'none') !== 'none' || g.shadowBlur > 0 || g.shadowOffsetX || g.shadowOffsetY || WIDE_OPS.has(g.globalCompositeOperation)) return this.add(b, false);
    const m = this.mat(), r = (v: number) => Math.round(v * 1000) / 1000;
    /* (a clear is of the canvas, which moves with the camera: compared in canvas px; a picture in map px) */
    const ox = src ? this.ox : 0, oy = src ? this.oy : 0;
    this.cur.still.push(`${ver}|${r(m.a)},${r(m.b)},${r(m.c)},${r(m.d)}|${r(b[0] - ox)},${r(b[1] - oy)},${r(b[2] - ox)},${r(b[3] - oy)}|${g.globalAlpha}|${g.globalCompositeOperation}|${g.imageSmoothingEnabled ? g.imageSmoothingQuality : 0}`);
    this.cur.stillBox.push(b[0] - PAD, b[1] - PAD, b[2] + PAD, b[3] + PAD);
  }
}

/* The parts of the picture that changed from frame a to frame b, in map px (canvas px minus the frame's origin): each
   frame's moving boxes, and the still calls that are not in both. null: the whole picture. */
export function changedBoxes(a: FloorCalls & { ox: number; oy: number }, b: FloorCalls & { ox: number; oy: number }): number[] | null {
  if (a.full || b.full) return null;
  const out: number[] = [];
  const push = (f: FloorCalls & { ox: number; oy: number }, bx: number[], i: number) => out.push(bx[i] - f.ox, bx[i + 1] - f.oy, bx[i + 2] - f.ox, bx[i + 3] - f.oy);
  for (let i = 0; i < a.boxes.length; i += 4) push(a, a.boxes, i);
  for (let i = 0; i < b.boxes.length; i += 4) push(b, b.boxes, i);
  const sa = a.still, sb = b.still;
  let same = sa.length === sb.length;
  if (same) for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) { same = false; break; }
  if (same) return out;
  /* the calls in one frame only; the ones in both must keep their order (else the whole picture) */
  const count = new Map<string, number>();
  for (const s of sa) count.set(s, (count.get(s) ?? 0) + 1);
  for (const s of sb) count.set(s, (count.get(s) ?? 0) - 1);
  const keepA: string[] = [], keepB: string[] = [];
  const left = new Map(count);
  for (let i = 0; i < sa.length; i++) {
    const c = count.get(sa[i])!;
    if (c > 0 && (left.get(sa[i])! > 0)) { left.set(sa[i], left.get(sa[i])! - 1); push(a, a.stillBox, i * 4); } else keepA.push(sa[i]);
  }
  const left2 = new Map(count);
  for (let i = 0; i < sb.length; i++) {
    const c = count.get(sb[i])!;
    if (c < 0 && (left2.get(sb[i])! < 0)) { left2.set(sb[i], left2.get(sb[i])! + 1); push(b, b.stillBox, i * 4); } else keepB.push(sb[i]);
  }
  if (keepA.length !== keepB.length) return null;
  for (let i = 0; i < keepA.length; i++) if (keepA[i] !== keepB[i]) return null;
  return out;
}
