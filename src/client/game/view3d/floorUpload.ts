import * as THREE from 'three';
import { FLOOR_SUB, FLOOR_SUB_DATA } from '../../../shared/clientPerfLive';
import { changedBoxes, FloorTrack, type FloorCalls } from '../floorDirty';

const CELL = 16;
type Frame = FloorCalls & { ox: number; oy: number };
const mod = (a: number, n: number) => ((a % n) + n) % n;

/* rects (x, y, w, h) joined two at a time while their joint box is at most a third bigger than the two (plus a cell's
   worth): fewer calls for a little more sent */
function join(r: number[]) {
  let n = r.length / 4;
  for (let again = true; again && n > 1; ) {
    again = false;
    for (let i = 0; i < n && !again; i++) for (let j = i + 1; j < n; j++) {
      const a = i * 4, b = j * 4;
      const x0 = Math.min(r[a], r[b]), y0 = Math.min(r[a + 1], r[b + 1]);
      const x1 = Math.max(r[a] + r[a + 2], r[b] + r[b + 2]), y1 = Math.max(r[a + 1] + r[a + 3], r[b + 1] + r[b + 3]);
      if ((x1 - x0) * (y1 - y0) > (r[a + 2] * r[a + 3] + r[b + 2] * r[b + 3]) * 1.34 + CELL * CELL * 4) continue;
      r[a] = x0; r[a + 1] = y0; r[a + 2] = x1 - x0; r[a + 3] = y1 - y0;
      r.splice(b, 4);
      n--;
      again = true;
      break;
    }
  }
  return r;
}

export class FloorUpload {
  tex: THREE.Texture;
  track: FloorTrack | null;
  /* (stats) frames with a send, whole sends, bytes sent */
  uploads = 0;
  full = 0;
  bytes = 0;
  fullWhy = '';
  private gl: THREE.WebGLRenderer;
  private can: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private soft: boolean;
  private S = 0;
  /* the ring's offset: the canvas's origin when the whole picture was last sent */
  private tx = 0;
  private ty = 0;
  private sx = 0;
  private sy = 0;
  private last: Frame | null = null;
  private sent = false;
  private cells = new Uint8Array(0);

  constructor(gl: THREE.WebGLRenderer, can: HTMLCanvasElement, g: CanvasRenderingContext2D, soft: boolean) {
    this.gl = gl;
    this.can = can;
    this.g = g;
    this.soft = soft;
    this.track = FLOOR_SUB ? new FloorTrack(g) : null;
    this.tex = this.make();
  }

  private make() {
    const t = new THREE.Texture(this.can);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, this.gl.capabilities.getMaxAnisotropy());
    if (FLOOR_SUB) {
      t.flipY = false;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
    }
    return t;
  }

  /* the canvas was made S x S: a new texture (the caller sets it on the material) */
  resize() {
    this.tex.dispose();
    this.tex = this.make();
    this.sent = false;
    this.last = null;
    return this.tex;
  }

  /* before painting: the canvas's map origin this frame (canvas px of map (0, 0)) */
  begin(sx: number, sy: number) {
    this.track?.begin(sx, sy);
  }

  /* after painting: send what changed */
  send(sx: number, sy: number) {
    const S = this.can.width;
    if (!this.track) {
      this.whole(S, sx, sy, 'off');
      return;
    }
    const f: Frame = Object.assign(this.track.end(), { ox: sx, oy: sy });
    const last = this.last;
    this.last = f;
    const webgl = (this.gl.properties.get(this.tex) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!last || !this.sent || this.S !== S || !webgl) return this.whole(S, sx, sy, 'new');
    const boxes = changedBoxes(last, f);
    if (!boxes) return this.whole(S, sx, sy, f.full || last.full || 'still');
    const psx = this.sx, psy = this.sy;
    if (Math.abs(sx - psx) >= S || Math.abs(sy - psy) >= S) return this.whole(S, sx, sy, 'jump');
    this.sx = sx;
    this.sy = sy;
    /* the strips that came into view (map px: the window is -sx .. -sx + S) */
    if (sx < psx) boxes.push(S - psx, -sy, S - sx, S - sy);
    else if (sx > psx) boxes.push(-sx, -sy, -psx, S - sy);
    if (sy < psy) boxes.push(-sx, S - psy, S - sx, S - sy);
    else if (sy > psy) boxes.push(-sx, -sy, S - sx, -psy);
    if (!boxes.length) return;
    /* the cells they cover, on the ring */
    const n = Math.ceil(S / CELL);
    if (this.cells.length !== n * n) this.cells = new Uint8Array(n * n);
    const cells = this.cells;
    cells.fill(0);
    let any = false;
    const mark = (t0: number, t1: number, u0: number, u1: number) => {
      for (let j = Math.floor(u0 / CELL); j * CELL < u1; j++) for (let i = Math.floor(t0 / CELL); i * CELL < t1; i++) cells[j * n + i] = 1;
    };
    for (let k = 0; k < boxes.length; k += 4) {
      const x0 = Math.max(Math.floor(boxes[k]), -sx), y0 = Math.max(Math.floor(boxes[k + 1]), -sy);
      const x1 = Math.min(Math.ceil(boxes[k + 2]), S - sx), y1 = Math.min(Math.ceil(boxes[k + 3]), S - sy);
      if (x1 <= x0 || y1 <= y0) continue;
      any = true;
      const a = mod(x0 + this.tx, S), b = mod(y0 + this.ty, S), w = x1 - x0, h = y1 - y0;
      const xs = a + w > S ? [a, S, 0, a + w - S] : [a, a + w];
      const ys = b + h > S ? [b, S, 0, b + h - S] : [b, b + h];
      for (let p = 0; p < xs.length; p += 2) for (let q = 0; q < ys.length; q += 2) mark(xs[p], xs[p + 1], ys[q], ys[q + 1]);
    }
    if (!any) return;
    /* runs of cells in each row, the same run in the next rows joined into one rect */
    const rects: number[] = [];
    let open = new Map<number, number>();
    let area = 0;
    for (let j = 0; j <= n; j++) {
      const now = new Map<number, number>();
      if (j < n) for (let i = 0; i < n; ) {
        if (!cells[j * n + i]) { i++; continue; }
        let e = i;
        while (e < n && cells[j * n + e]) e++;
        const key = i * 4096 + e;
        now.set(key, open.get(key) ?? j);
        open.delete(key);
        i = e;
      }
      for (const [key, j0] of open) {
        const i0 = Math.floor(key / 4096), i1 = key % 4096;
        const x = i0 * CELL, y = j0 * CELL, w = Math.min(S, i1 * CELL) - x, h = Math.min(S, j * CELL) - y;
        rects.push(x, y, w, h);
        area += w * h;
      }
      open = now;
    }
    if (area > S * S * 0.5) return this.whole(S, sx, sy, 'big');
    this.subs(join(rects), S, sx, sy);
  }

  private whole(S: number, sx: number, sy: number, why: string) {
    this.tex.needsUpdate = true;
    this.S = S;
    this.tx = this.sx = sx;
    this.ty = this.sy = sy;
    this.sent = true;
    this.uploads++;
    this.full++;
    this.bytes += S * S * 4;
    this.fullWhy = why;
  }

  /* (tests) the last frame's canvas origin */
  origin() {
    return { sx: this.sx, sy: this.sy, S: this.S };
  }

  /* where map px x sits on the texture (u, unwrapped; RepeatWrapping wraps it), px per tile `px` */
  u(x: number, px: number) {
    return this.track ? (x * px + this.tx) / this.S : NaN;
  }
  v(y: number, px: number) {
    return this.track ? (y * px + this.ty) / this.S : NaN;
  }

  /* texel rects (x, y, w, h) from the canvas: each cut where the canvas's edge falls on the ring */
  private subs(rects: number[], S: number, sx: number, sy: number) {
    const gl = this.gl.getContext() as WebGL2RenderingContext;
    const webgl = (this.gl.properties.get(this.tex) as { __webglTexture?: WebGLTexture }).__webglTexture!;
    const state = this.gl.state;
    state.activeTexture(gl.TEXTURE0);
    state.bindTexture(gl.TEXTURE_2D, webgl);
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    /* texel t holds canvas px (t - tx + sx) mod S: the canvas's edge is at texel (tx - sx) mod S */
    const ex = mod(this.tx - sx, S), ey = mod(this.ty - sy, S);
    const data = this.soft && FLOOR_SUB_DATA;
    const one = (x: number, y: number, w: number, h: number) => {
      if (w <= 0 || h <= 0) return;
      const cx = mod(x - this.tx + sx, S), cy = mod(y - this.ty + sy, S);
      if (data) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.g.getImageData(cx, cy, w, h));
      } else {
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, cx);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, cy);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.can);
      }
      this.bytes += w * h * 4;
    };
    for (let k = 0; k < rects.length; k += 4) {
      const x = rects[k], y = rects[k + 1], w = rects[k + 2], h = rects[k + 3];
      const xs = ex > x && ex < x + w ? [x, ex - x, ex, x + w - ex] : [x, w];
      const ys = ey > y && ey < y + h ? [y, ey - y, ey, y + h - ey] : [y, h];
      for (let p = 0; p < xs.length; p += 2) for (let q = 0; q < ys.length; q += 2) one(xs[p], ys[q], xs[p + 1], ys[q + 1]);
    }
    if (!data) {
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    }
    if (this.tex.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D);
    this.uploads++;
  }

  /* (tests: scripts/slow-frames-3d-e2e.mjs) the texture read back against the canvas it mirrors: texels off by more
     than 2 in any channel (both see-through: same), and the first one */
  mirror() {
    if (!this.track || !this.sent) return null;
    const gl = this.gl.getContext() as WebGL2RenderingContext, S = this.S;
    const webgl = (this.gl.properties.get(this.tex) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!webgl || this.can.width !== S) return null;
    const fb = gl.createFramebuffer();
    this.gl.state.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, webgl, 0);
    const t = new Uint8Array(S * S * 4);
    gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, t);
    this.gl.state.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    const c = this.g.getImageData(0, 0, S, S).data;
    let bad = 0, first: number[] | null = null;
    for (let y = 0; y < S; y++) {
      const cy = mod(y - this.ty + this.sy, S);
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4, j = (cy * S + mod(x - this.tx + this.sx, S)) * 4;
        if (!t[i + 3] && !c[j + 3]) continue;
        if (Math.abs(t[i] - c[j]) > 2 || Math.abs(t[i + 1] - c[j + 1]) > 2 || Math.abs(t[i + 2] - c[j + 2]) > 2 || Math.abs(t[i + 3] - c[j + 3]) > 2) {
          bad++;
          first ??= [x, y, t[i], t[i + 1], t[i + 2], t[i + 3], c[j], c[j + 1], c[j + 2], c[j + 3]];
        }
      }
    }
    return { bad, S, first };
  }

  dispose() {
    this.tex.dispose();
  }
}
