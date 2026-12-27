/* The replay viewer's pen (pages/ReplayView.tsx): strokes drawn over a replay on a canvas of their own, above the game's.
   A stroke is kept on the map (world tiles, so it stays on its spot when the camera moves or follows someone) or on the
   screen (CSS px). Strokes drawn or kept while the replay plays fade after FADE_AFTER s of play unless kept; paused,
   nothing fades. The layer redraws only when a stroke changes, the camera moves or a stroke is fading: with no strokes
   the viewer never calls it. Local only: nothing here is saved or sent. */

export type PenTool = 'pen' | 'arrow' | 'circle';
export type PenAnchor = 'map' | 'screen';
interface Stroke {
  tool: PenTool;
  color: string;
  /* CSS px on screen, whatever the zoom */
  width: number;
  anchor: PenAnchor;
  /* x, y pairs: map tiles or CSS px from the canvas's top left; an arrow and a circle keep two points (start and end,
     centre and edge) */
  pts: number[];
  /* seconds of play since it was drawn (only counts while playing) */
  age: number;
  keep: boolean;
}
/* the camera as drawn: map point at the canvas's centre, px per tile, the canvas's CSS size; flat is false in a 3D view
   (map strokes can't be placed there: they hide, new strokes go on the screen) */
export interface PenView {
  x: number;
  y: number;
  S: number;
  w: number;
  h: number;
  flat: boolean;
}

const FADE_AFTER = 4;
const FADE_LEN = 0.8;
export const PEN_WIDTHS = [3, 7] as const;
/* bounded memory: at most this many strokes (the oldest go) and points per stroke */
const MAX_STROKES = 120;
const MAX_POINTS = 1500;

const toScreen = (x: number, y: number, v: PenView): [number, number] => [(x - v.x) * v.S + v.w / 2, (y - v.y) * v.S + v.h / 2];
const toWorld = (px: number, py: number, v: PenView): [number, number] => [v.x + (px - v.w / 2) / v.S, v.y + (py - v.h / 2) / v.S];

/* how opaque a stroke is now: 1 until FADE_AFTER s of play, then down to 0 over FADE_LEN; kept strokes stay */
const strokeAlpha = (s: Pick<Stroke, 'age' | 'keep'>) => (s.keep ? 1 : Math.max(0, Math.min(1, 1 - (s.age - FADE_AFTER) / FADE_LEN)));

export class ReplayPen {
  strokes: Stroke[] = [];
  private live: Stroke | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private ro: ResizeObserver | null = null;
  private dirty = true;
  /* the view the layer was last drawn with */
  private drawn = { x: NaN, y: NaN, S: NaN, w: 0, h: 0, flat: true };
  /* redraws so far (scripts/replay-tools-e2e.mjs checks the layer stays still) */
  draws = 0;
  /* called when the stroke list changes (the undo and clear buttons) */
  onChange: (() => void) | null = null;

  /* the layer's canvas, or null when it goes */
  attach(canvas: HTMLCanvasElement | null) {
    this.ro?.disconnect();
    this.ro = null;
    this.canvas = canvas;
    this.ctx = canvas?.getContext('2d') ?? null;
    if (canvas && typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.fit());
      this.ro.observe(canvas);
    }
    this.fit();
  }
  private fit() {
    const cv = this.canvas;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    this.dirty = true;
  }

  /* anything to draw or keep up with: the viewer calls frame() only then */
  get busy() {
    return this.strokes.length > 0 || this.live !== null;
  }

  begin(px: number, py: number, v: PenView, o: { tool: PenTool; color: string; width: number; anchor: PenAnchor; keep: boolean }) {
    const anchor: PenAnchor = v.flat ? o.anchor : 'screen';
    const [x, y] = anchor === 'map' ? toWorld(px, py, v) : [px, py];
    this.live = { tool: o.tool, color: o.color, width: o.width, anchor, pts: o.tool === 'pen' ? [x, y] : [x, y, x, y], age: 0, keep: o.keep };
    this.strokes.push(this.live);
    if (this.strokes.length > MAX_STROKES) this.strokes.shift();
    this.dirty = true;
  }
  move(px: number, py: number, v: PenView) {
    const s = this.live;
    if (!s) return;
    const [x, y] = s.anchor === 'map' ? toWorld(px, py, v) : [px, py];
    const n = s.pts.length;
    if (s.tool !== 'pen') {
      s.pts[n - 2] = x;
      s.pts[n - 1] = y;
    } else {
      /* a point every 2 px on screen */
      const k = s.anchor === 'map' ? v.S : 1;
      if (Math.hypot((x - s.pts[n - 2]) * k, (y - s.pts[n - 1]) * k) < 2 || n >= MAX_POINTS * 2) return;
      s.pts.push(x, y);
    }
    this.dirty = true;
  }
  end() {
    const s = this.live;
    this.live = null;
    if (!s) return;
    /* a tap with the arrow or circle leaves nothing; with the pen a dot */
    const n = s.pts.length;
    if (s.tool !== 'pen' && s.pts[0] === s.pts[n - 2] && s.pts[1] === s.pts[n - 1]) this.strokes.splice(this.strokes.indexOf(s), 1);
    this.dirty = true;
    this.onChange?.();
  }
  get drawing() {
    return this.live !== null;
  }
  undo() {
    if (this.live) this.live = null;
    this.strokes.pop();
    this.dirty = true;
    this.onChange?.();
  }
  clear() {
    this.live = null;
    this.strokes = [];
    this.dirty = true;
    this.onChange?.();
  }
  /* keep (or let fade) every stroke there is, and the next ones */
  setKeep(keep: boolean) {
    for (const s of this.strokes) {
      s.keep = keep;
      if (!keep) s.age = 0;
    }
    this.dirty = true;
  }

  /* once a frame while busy: fade by `dt` s of play (0 while paused), and redraw if anything changed */
  frame(v: PenView, dt: number) {
    let fading = false;
    if (dt > 0) {
      let gone = false;
      for (const s of this.strokes) {
        if (s.keep || s === this.live) continue;
        s.age += dt;
        if (s.age > FADE_AFTER) fading = true;
        if (s.age >= FADE_AFTER + FADE_LEN) gone = true;
      }
      if (gone) {
        this.strokes = this.strokes.filter((s) => s.keep || s === this.live || s.age < FADE_AFTER + FADE_LEN);
        this.dirty = true;
        this.onChange?.();
      }
    }
    const d = this.drawn;
    const moved = d.x !== v.x || d.y !== v.y || d.S !== v.S || d.w !== v.w || d.h !== v.h || d.flat !== v.flat;
    if (!this.dirty && !fading && !(moved && this.strokes.some((s) => s.anchor === 'map'))) return;
    this.drawn = { ...v };
    this.dirty = false;
    this.paint(v);
  }

  private paint(v: PenView) {
    const ctx = this.ctx, cv = this.canvas;
    if (!ctx || !cv) return;
    this.draws++;
    const dpr = cv.width / Math.max(1, v.w);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of this.strokes) {
      if (s.anchor === 'map' && !v.flat) continue;
      const a = strokeAlpha(s);
      if (a <= 0) continue;
      ctx.globalAlpha = a;
      const pt = (i: number): [number, number] => (s.anchor === 'map' ? toScreen(s.pts[i], s.pts[i + 1], v) : [s.pts[i], s.pts[i + 1]]);
      /* a dark edge under each, so it reads on any floor */
      for (const pass of [0, 1]) {
        ctx.strokeStyle = pass ? s.color : 'rgba(0, 0, 0, 0.45)';
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = s.width + (pass ? 0 : 3);
        ctx.beginPath();
        if (s.tool === 'circle') {
          const [cx, cy] = pt(0), [ex, ey] = pt(s.pts.length - 2);
          ctx.arc(cx, cy, Math.hypot(ex - cx, ey - cy), 0, Math.PI * 2);
          ctx.stroke();
        } else if (s.tool === 'arrow') {
          const [x0, y0] = pt(0), [x1, y1] = pt(s.pts.length - 2);
          const ang = Math.atan2(y1 - y0, x1 - x0), hd = Math.max(12, s.width * 3.2);
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1 - Math.cos(ang) * hd * 0.6, y1 - Math.sin(ang) * hd * 0.6);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x1 - Math.cos(ang - 0.45) * hd, y1 - Math.sin(ang - 0.45) * hd);
          ctx.lineTo(x1 - Math.cos(ang + 0.45) * hd, y1 - Math.sin(ang + 0.45) * hd);
          ctx.closePath();
          if (pass) ctx.fill();
          else ctx.stroke();
        } else {
          const [x0, y0] = pt(0);
          ctx.moveTo(x0, y0);
          if (s.pts.length === 2) ctx.lineTo(x0 + 0.01, y0);
          for (let i = 2; i < s.pts.length; i += 2) {
            const [x, y] = pt(i);
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
  }
}
