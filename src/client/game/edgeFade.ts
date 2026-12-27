
import { EDGE_FAST } from '../../shared/clientPerfLive';

/* the leaving factor (out()) by how far a thing's middle is past an edge with a strip, o (px; negative: inside), for a
   body of radius r: 1 until its body touches the edge (o = -r), eased to 0 as it crosses, 0 once its body is wholly
   outside (o = r, where near() stops drawing it). Across its whole width, so it fades over its own size as the floor
   fades over a tile */
function leaveK(o: number, r: number): number {
  if (!(o > -r)) return 1;
  if (o >= r) return 0;
  const t = (o + r) / (2 * r);
  return 1 - t * t * (3 - 2 * t);
}

export interface FadeStrip {
  c: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  mask: HTMLCanvasElement;
  /* the strip's top left in the box canvas's own pixels, and its size */
  x: number;
  y: number;
  w: number;
  h: number;
  /* the map's still picture for the strip, unmasked (render.ts paintFeather) */
  base?: HTMLCanvasElement;
  /* drawn on this frame / last frame; floor picture changed since the strip was last finished */
  live?: boolean;
  was?: boolean;
  dirty?: boolean;
}

/* the state a strip copies from the box's context when a thing starts drawing into it */
const STATE = ['globalAlpha', 'globalCompositeOperation', 'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'font', 'textAlign', 'textBaseline', 'direction', 'imageSmoothingEnabled', 'filter', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY'] as const;
/* calls that only read (or make something), answered by one context */
const READS = new Set<PropertyKey>(['getTransform', 'measureText', 'getImageData', 'isPointInPath', 'isPointInStroke', 'getLineDash', 'createLinearGradient', 'createRadialGradient', 'createConicGradient', 'createPattern', 'createImageData', 'getContextAttributes', 'isContextLost']);

type AnyCtx = Record<PropertyKey, unknown>;

/* the tee as a plain object with the context's own properties and
   methods, built once (no Proxy trap and closure lookup a call, no rest-argument arrays), and begin() reading the box's
   state once a thing (not once a strip), comparing it with the strip's known defaults (every strip is set to them when
   it first takes a thing in a frame, and begin's own sets are undone by its restore), skipping `direction` (the game
   never sets it, and reading it can resolve style) and an empty line dash. The same pixels. A module object so a bench
   flips it in one page (scripts/bench/switch-pixels.mjs /game/edgeFade.ts:EDGE_FAST_ON). */
const EDGE_FAST_ON = { on: EDGE_FAST };
const FAST_STATE = STATE.filter((p) => p !== 'direction');
const DEF: Record<string, unknown> = { globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, lineDashOffset: 0, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', imageSmoothingEnabled: true, filter: 'none', shadowBlur: 0, shadowColor: 'rgba(0, 0, 0, 0)', shadowOffsetX: 0, shadowOffsetY: 0 };

/* each tee's EdgeFade, so art that asks "is this the frame's context?" (render.ts skinCells) gets the same answer
   through the tee and draws the box's pixels the same */
const TEES = new WeakMap<object, EdgeFade>();

export class EdgeFade {
  strips: FadeStrip[] = [];
  /* the box canvas's size in its own pixels */
  W = 0;
  H = 0;
  /* this frame draws things into the strips */
  on = false;
  /* (tests and the bench) things teed, frames with a strip drawn on, the finish's time in ms, things teed leaving */
  stats = { tees: 0, frames: 0, ms: 0, leaving: 0 };
  private main: CanvasRenderingContext2D | null = null;
  private act: FadeStrip[] = [];
  private withMain = true;
  /* the thing's leaving factor (out()), and its own globalAlpha as its drawing code set it, through save and restore */
  private k = 1;
  private ga = 1;
  private gas: number[] = [];
  private fns = new Map<PropertyKey, (...a: unknown[]) => unknown>();
  readonly tee: CanvasRenderingContext2D;
  /* (EDGE_FAST) the same tee without the Proxy, and begin's reused reads */
  readonly fast: CanvasRenderingContext2D;
  private vals: unknown[] = [];

  constructor() {
    const self = this;
    const src = () => (self.withMain ? self.main! : self.act[0].g) as unknown as AnyCtx;
    this.tee = new Proxy({} as AnyCtx, {
      get(_t, k) {
        if (k === 'canvas') return self.withMain ? self.main!.canvas : self.act[0].c;
        if (k === 'globalAlpha' && self.k !== 1) return self.ga;
        const s = src(), v = s[k];
        if (typeof v !== 'function') return v;
        let f = self.fns.get(k);
        if (!f) self.fns.set(k, (f = self.fn(k)));
        return f;
      },
      set(_t, k, v) {
        if (k === 'globalAlpha' && self.k !== 1) {
          self.ga = v as number;
          v = (v as number) * self.k;
        }
        if (self.withMain) (self.main as unknown as AnyCtx)[k] = v;
        for (const s of self.act) (s.g as unknown as AnyCtx)[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    TEES.set(this.tee, this);
    this.fast = this.forwarder();
    TEES.set(this.fast, this);
  }

  /* (EDGE_FAST) every property and method of the 2D context's prototype, once: a property reads from the box (or the
     first strip) and sets on all; a method is fn()'s special case or calls the native method on each context with the
     caller's own arguments */
  private forwarder(): CanvasRenderingContext2D {
    const self = this, o = {} as AnyCtx;
    if (typeof CanvasRenderingContext2D === 'undefined') return o as unknown as CanvasRenderingContext2D;
    const proto = CanvasRenderingContext2D.prototype as unknown as AnyCtx;
    const src = () => (self.withMain ? self.main! : self.act[0].g) as unknown as AnyCtx;
    for (const k of Object.getOwnPropertyNames(proto)) {
      if (k === 'constructor') continue;
      const d = Object.getOwnPropertyDescriptor(proto, k)!;
      if (d.get) {
        Object.defineProperty(o, k, {
          get: k === 'canvas' ? () => (self.withMain ? self.main!.canvas : self.act[0].c) : k === 'globalAlpha' ? () => (self.k !== 1 ? self.ga : src().globalAlpha) : () => src()[k],
          set: d.set
            ? (v: unknown) => {
                if (k === 'globalAlpha' && self.k !== 1) {
                  self.ga = v as number;
                  v = (v as number) * self.k;
                }
                const A = self.act;
                if (self.withMain) (self.main as unknown as AnyCtx)[k] = v;
                for (let i = 0; i < A.length; i++) (A[i].g as unknown as AnyCtx)[k] = v;
              }
            : undefined,
        });
        continue;
      }
      if (typeof d.value !== 'function') continue;
      if (READS.has(k) || k === 'save' || k === 'restore' || k === 'setTransform' || k === 'resetTransform' || k === 'getTransform') {
        o[k] = this.fn(k);
        continue;
      }
      const m = d.value as (...a: unknown[]) => unknown;
      o[k] = function (this: unknown) {
        const A = self.act;
        // eslint-disable-next-line prefer-rest-params
        for (let i = 0; i < A.length; i++) m.apply(A[i].g, arguments as unknown as unknown[]);
        // eslint-disable-next-line prefer-rest-params
        return self.withMain ? m.apply(self.main, arguments as unknown as unknown[]) : undefined;
      };
    }
    return o as unknown as CanvasRenderingContext2D;
  }

  
  private fn(k: PropertyKey): (...a: unknown[]) => unknown {
    const self = this;
    const call = (g: CanvasRenderingContext2D, a: unknown[]) => ((g as unknown as AnyCtx)[k] as (...x: unknown[]) => unknown).apply(g, a);
    if (k === 'getTransform') {
      return () => {
        if (self.withMain) return self.main!.getTransform();
        const s = self.act[0], m = s.g.getTransform();
        m.e += s.x;
        m.f += s.y;
        return m;
      };
    }
    if (k === 'save' || k === 'restore') {
      const save = k === 'save';
      return () => {
        if (self.k !== 1) {
          if (save) self.gas.push(self.ga);
          else if (self.gas.length) self.ga = self.gas.pop()!;
        }
        for (const s of self.act) {
          if (save) s.g.save();
          else s.g.restore();
        }
        if (self.withMain) {
          if (save) self.main!.save();
          else self.main!.restore();
        }
      };
    }
    if (READS.has(k)) return (...a) => call(self.withMain ? self.main! : self.act[0].g, a);
    if (k === 'setTransform' || k === 'resetTransform') {
      return (...a) => {
        let t: number[];
        if (k === 'resetTransform') t = [1, 0, 0, 1, 0, 0];
        else if (a.length >= 6) t = a as number[];
        else {
          const m = (a[0] ?? {}) as DOMMatrix2DInit;
          t = [m.a ?? m.m11 ?? 1, m.b ?? m.m12 ?? 0, m.c ?? m.m21 ?? 0, m.d ?? m.m22 ?? 1, m.e ?? m.m41 ?? 0, m.f ?? m.m42 ?? 0];
        }
        for (const s of self.act) s.g.setTransform(t[0], t[1], t[2], t[3], t[4] - s.x, t[5] - s.y);
        if (self.withMain) self.main!.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]);
      };
    }
    return (...a) => {
      for (const s of self.act) call(s.g, a);
      return self.withMain ? call(self.main!, a) : undefined;
    };
  }

  /* a frame on the box's context g, W x H of its pixels; on: whether things are drawn into the strips this frame */
  frame(g: CanvasRenderingContext2D, strips: FadeStrip[] | null, W: number, H: number, on: boolean) {
    this.main = g;
    this.strips = strips ?? [];
    this.W = W;
    this.H = H;
    this.on = on && !!strips?.length;
  }

  /* the strips (a bit each) a thing at (cx, cy) in the box canvas's pixels reaches, `reach` pixels round it; with
     `inside`, only when its body (radius r) is at least partly inside the box (else 0: not drawn outside) */
  near(cx: number, cy: number, r: number, reach: number, inside = true): number {
    if (!this.on) return 0;
    if (inside && !(cx + r > 0 && cx - r < this.W && cy + r > 0 && cy - r < this.H)) return 0;
    let m = 0;
    const S = this.strips;
    for (let i = 0; i < S.length; i++) {
      const s = S[i];
      if (cx + reach > s.x && cx - reach < s.x + s.w && cy + reach > s.y && cy - reach < s.y + s.h) m |= 1 << i;
    }
    return m;
  }

  /* the leaving factor of a thing with its middle at (cx, cy) and body radius r, in the box canvas's pixels: 1 with its
     middle inside the box or past an edge with no strip, eased down to 0 as its middle goes r past an edge with a strip
     (its body wholly outside: near() no longer draws it) */
  out(cx: number, cy: number, r: number): number {
    if (!this.on || !(r > 0)) return 1;
    let o = -Infinity;
    for (const s of this.strips) {
      const d = s.x < 0 ? -cx : s.x >= this.W ? cx - this.W : s.y < 0 ? -cy : s.y >= this.H ? cy - this.H : -Infinity;
      if (d > o) o = d;
    }
    return leaveK(o, r);
  }

  /* is (cx, cy), in the box canvas's pixels, inside the box (a source in view) */
  inBox(cx: number, cy: number) {
    return cx >= 0 && cx <= this.W && cy >= 0 && cy <= this.H;
  }

  /* draw the next thing into the strips in `mask` too (withMain false: into the strips only), at `k` of its own alpha
     (out(): leaving); returns the context to draw with. end() after it. */
  begin(mask: number, withMain = true, k = 1): CanvasRenderingContext2D {
    if (EDGE_FAST_ON.on) return this.beginFast(mask, withMain, k);
    const main = this.main!;
    this.act.length = 0;
    this.withMain = withMain;
    const S = this.strips;
    for (let i = 0; i < S.length; i++) {
      if (!(mask & (1 << i))) continue;
      const s = S[i], g = s.g;
      if (!s.live) {
        s.live = true;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;
        g.clearRect(0, 0, s.w, s.h);
        if (s.base) g.drawImage(s.base, 0, 0);
      }
      g.save();
      const m = main.getTransform();
      g.setTransform(m.a, m.b, m.c, m.d, m.e - s.x, m.f - s.y);
      const gs = g as unknown as AnyCtx, ms = main as unknown as AnyCtx;
      for (const p of STATE) if (gs[p] !== ms[p]) gs[p] = ms[p];
      g.setLineDash(main.getLineDash());
      this.act.push(s);
    }
    if (!this.act.length) return main;
    return this.started(withMain, k, this.tee);
  }

  /* (EDGE_FAST) begin() reading the box once */
  private beginFast(mask: number, withMain: boolean, k: number): CanvasRenderingContext2D {
    const main = this.main!;
    this.act.length = 0;
    this.withMain = withMain;
    const S = this.strips;
    let m: DOMMatrix | null = null, dash: number[] | null = null;
    const vals = this.vals, ms = main as unknown as AnyCtx;
    for (let i = 0; i < S.length; i++) {
      if (!(mask & (1 << i))) continue;
      const s = S[i], g = s.g, gs = g as unknown as AnyCtx;
      if (!s.live) {
        s.live = true;
        g.setTransform(1, 0, 0, 1, 0, 0);
        /* (the strip's state outside begin is the defaults from here on: begin's own sets are inside its save) */
        for (const p of FAST_STATE) if (gs[p] !== DEF[p]) gs[p] = DEF[p];
        g.setLineDash([]);
        g.clearRect(0, 0, s.w, s.h);
        if (s.base) g.drawImage(s.base, 0, 0);
      }
      if (!m) {
        m = main.getTransform();
        for (let j = 0; j < FAST_STATE.length; j++) vals[j] = ms[FAST_STATE[j]];
        dash = main.getLineDash();
      }
      g.save();
      g.setTransform(m.a, m.b, m.c, m.d, m.e - s.x, m.f - s.y);
      for (let j = 0; j < FAST_STATE.length; j++) {
        const v = vals[j], p = FAST_STATE[j];
        if (v !== DEF[p]) gs[p] = v;
      }
      if (dash!.length) g.setLineDash(dash!);
      this.act.push(s);
    }
    if (!this.act.length) return main;
    return this.started(withMain, k, this.fast);
  }

  private started(withMain: boolean, k: number, tee: CanvasRenderingContext2D): CanvasRenderingContext2D {
    const main = this.main!;
    this.stats.tees++;
    this.k = k >= 1 ? 1 : Math.max(0, k);
    if (this.k !== 1) {
      this.stats.leaving++;
      this.ga = main.globalAlpha;
      this.gas.length = 0;
      const a = this.ga * this.k;
      for (const s of this.act) s.g.globalAlpha = a;
      if (withMain) main.globalAlpha = a;
    }
    return tee;
  }

  end() {
    for (const s of this.act) s.g.restore();
    this.act.length = 0;
    /* (the box's context left with the thing's own alpha, as if drawn without the factor) */
    if (this.k !== 1) {
      if (this.withMain && this.main) this.main.globalAlpha = this.ga;
      this.k = 1;
      this.gas.length = 0;
    }
    this.withMain = true;
  }

  /* the frame's end: the fade over each strip drawn on; a strip drawn on last frame and not now, or whose floor changed,
     back to its floor alone */
  finish() {
    const S = this.strips;
    if (!S.length) return;
    let t0 = 0, any = false;
    for (const s of S) {
      if (!s.live && !s.was && !s.dirty) continue;
      if (!any) { any = true; t0 = performance.now(); }
      const g = s.g;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      if (!s.live) {
        g.globalCompositeOperation = 'source-over';
        g.clearRect(0, 0, s.w, s.h);
        if (s.base) g.drawImage(s.base, 0, 0);
      }
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(s.mask, 0, 0);
      g.globalCompositeOperation = 'source-over';
      s.was = !!s.live;
      s.live = false;
      s.dirty = false;
    }
    if (any) {
      this.stats.frames++;
      this.stats.ms += performance.now() - t0;
    }
  }
}
