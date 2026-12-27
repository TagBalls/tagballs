/* The Hints tool (Shift+K; the rail's Decor group): arrows, marks and guide lines that show players the way
   (shared/mapHints.ts; drawn by game/hintArt.ts). A look only: the room never reads it, balls roll over it.

 Three tools in the panel. Arrow and Mark: click the map to place (tile middles; Alt anywhere). Line: drag to draw a
 line at once, or click points and double-click (or Done, or Enter) to finish; it is smoothed and kept to HINT_LINE_PTS
 points. Click a hint to pick it, drag to move, Shift-click or drag a box for more. R turns an arrow 45 degrees
 (Shift+R back), [ ] size, Delete removes, Ctrl/⌘ C, X, V, D and A as elsewhere, arrows nudge, Esc stops. Every change
 is one step of the editor's own undo. */
import { useEffect, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { simplify, type Pt } from '../../shared/mapArt';
import {
  HINT_ARROWS_MAX, HINT_COLORS, HINT_LINES_MAX, HINT_LINE_PTS, HINT_MARKS, HINT_MARKS_MAX, HINT_SIZES,
  hintBox, hintHit, hintList, hintsOf, moveHint, withHints, type Hint, type HintDash, type HintLine, type HintMark, type HintPiece, type HintSize, type Hints,
} from '../../shared/mapHints';
import { drawHintLine, drawHintPiece, drawHints } from '../game/hintArt';
import { t as te } from '../../i18n/t/editor';
import { FoldBtn } from './panelFold';

export { drawHints };
type HintMode = 'arrow' | 'mark' | 'line';
interface Mods { shiftKey: boolean; altKey: boolean; ctrlKey?: boolean; metaKey?: boolean; button?: number }
interface HintHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  scale: () => number;
}
interface HintOpts { size: HintSize; col: number; dir: number; mark: HintMark; dash: HintDash; head: boolean; bob: boolean }
let clip: Hint[] = [];
const MAX = { arrow: HINT_ARROWS_MAX, mark: HINT_MARKS_MAX, line: HINT_LINES_MAX } as const;
/* a piece's middle: a tile's middle, or anywhere (Alt) to an eighth */
const snapMid = (v: number, free: boolean) => (free ? Math.round(v * 8) / 8 : Math.floor(v) + 0.5);
const snapPt = (v: number, free: boolean) => (free ? Math.round(v * 8) / 8 : Math.round(v * 2) / 2);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/* the map's hints as drawn, kept per map art (the editor redraws often) */
const seen = new WeakMap<object, Hints | null>();
export function hintsFor(def: MapDef): Hints | null {
  const a = def.art;
  if (!a) return null;
  if (!seen.has(a)) seen.set(a, hintsOf(a));
  return seen.get(a)!;
}

export class HintTool {
  mode: HintMode = 'arrow';
  /* placing (on when the tool opens; Esc stops, a tool button starts it again) */
  armed = true;
  sel: number[] = [];
  opts: HintOpts = { size: 1, col: 1, dir: 0, mark: '!', dash: 'dash', head: true, bob: false };
  hover: Pt | null = null;
  box: { a: Pt; b: Pt } | null = null;
  /* a line being drawn: its points; free: dragged (finished on release) */
  drawing: { pts: Pt[]; free: boolean; down: Pt | null; at: number } | null = null;
  private drag: { at: Pt; orig: Hint[]; group: string; moved: boolean } | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: HintHost) {}
  on(f: () => void) { this.subs.add(f); return () => void this.subs.delete(f); }
  changed() { for (const f of this.subs) f(); this.host.redraw(); }
  get moving() { return !!this.drag; }
  list(): Hint[] { return hintList(this.host.def().art); }
  count(k: HintMode, list = this.list()) { return list.filter((h) => h.k === k).length; }
  put(list: Hint[], group = `hint:${++this.seq}`): boolean {
    const def = this.host.def(), art = withHints(def.art, list);
    if (art === null) { this.host.say(te('editor.hints.noRoom'), true); return false; }
    this.host.commit({ ...def, art }, group);
    return true;
  }
  setMode(m: HintMode) { this.finishLine(); this.mode = m; this.armed = true; this.sel = []; this.changed(); }
  cancel() { this.drag = null; this.box = null; this.drawing = null; this.changed(); }
  private full(k: HintMode, list: Hint[]) {
    if (this.count(k, list) < MAX[k]) return false;
    this.host.say(k === 'arrow' ? te('editor.hints.fullArrows', { n: MAX[k] }) : k === 'mark' ? te('editor.hints.fullMarks', { n: MAX[k] }) : te('editor.hints.fullLines', { n: MAX[k] }), true);
    return true;
  }
  /* the piece a click would place, at p */
  pieceAt(p: Pt, free: boolean): HintPiece {
    const o = this.opts;
    return { k: this.mode === 'mark' ? 'mark' : 'arrow', s: this.mode === 'mark' ? o.mark : 'arrow', x: snapMid(p[0], free), y: snapMid(p[1], free), dir: this.mode === 'mark' ? 0 : o.dir, size: o.size, col: o.col, bob: o.bob };
  }
  private lineOf(pts: Pt[]): HintLine {
    const o = this.opts;
    return { k: 'line', pts, dash: o.dash, head: o.head, size: o.size, col: o.col };
  }
  private hitAt(p: Pt): number {
    const l = this.list(), pad = 4 / Math.max(1, this.host.scale());
    /* pieces over lines, later over earlier */
    for (const lines of [false, true]) for (let i = l.length - 1; i >= 0; i--) if ((l[i].k === 'line') === lines && hintHit(l[i], p[0], p[1], pad)) return i;
    return -1;
  }
  selBox(): [number, number, number, number] | null {
    const l = this.list(), bs = this.sel.map((i) => l[i] && hintBox(l[i])).filter(Boolean) as [number, number, number, number][];
    if (!bs.length) return null;
    return [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))];
  }
  onDown(p: Pt, e: Mods) {
    const list = this.list();
    if (this.drawing) {
      /* a second click on the last point (a double-click) finishes the line */
      const last = this.drawing.pts[this.drawing.pts.length - 1], q: Pt = [snapPt(p[0], e.altKey), snapPt(p[1], e.altKey)];
      if (Math.hypot(last[0] - q[0], last[1] - q[1]) * this.host.scale() < 8 || performance.now() - this.drawing.at < 350 && Math.hypot(last[0] - p[0], last[1] - p[1]) * this.host.scale() < 14) return this.finishLine();
      if (this.drawing.pts.length >= HINT_LINE_PTS) { this.host.say(te('editor.hints.linePts', { n: HINT_LINE_PTS }), true); return this.finishLine(); }
      this.drawing.pts.push(q);
      this.drawing.at = performance.now();
      return this.changed();
    }
    const i = this.hitAt(p);
    if (i >= 0 && !(this.armed && e.altKey)) {
      if (e.shiftKey) this.sel = this.sel.includes(i) ? this.sel.filter((j) => j !== i) : [...this.sel, i];
      else if (!this.sel.includes(i)) this.sel = [i];
      if (this.sel.includes(i)) this.drag = { at: p, orig: list, group: `hint:${++this.seq}`, moved: false };
      return this.changed();
    }
    if (this.armed && !e.shiftKey) {
      this.sel = [];
      if (this.mode === 'line') {
        if (this.full('line', list)) return;
        this.drawing = { pts: [[snapPt(p[0], e.altKey), snapPt(p[1], e.altKey)]], free: false, down: p, at: performance.now() };
        return this.changed();
      }
      if (this.full(this.mode, list)) return;
      if (this.put([...list, this.pieceAt(p, e.altKey)])) this.sel = [list.length];
      return this.changed();
    }
    if (!e.shiftKey) this.sel = [];
    this.box = { a: p, b: p };
    this.changed();
  }
  onMove(p: Pt, e: Mods) {
    this.hover = p;
    const dr = this.drawing;
    if (dr?.down) {
      /* dragging from the first point: a freehand line */
      const last = dr.pts[dr.pts.length - 1];
      if (!dr.free && Math.hypot(p[0] - dr.down[0], p[1] - dr.down[1]) * this.host.scale() > 6) { dr.free = true; dr.pts = [[r3(dr.down[0]), r3(dr.down[1])]]; }
      if (dr.free && Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.12) dr.pts.push([r3(p[0]), r3(p[1])]);
      return this.changed();
    }
    if (dr) return this.host.redraw();
    if (this.box) { this.box.b = p; return this.changed(); }
    const d = this.drag;
    if (!d) return this.host.redraw();
    let dx = p[0] - d.at[0], dy = p[1] - d.at[1];
    if (!d.moved && Math.hypot(dx, dy) * this.host.scale() < 3) return;
    if (!e.altKey) { dx = Math.round(dx); dy = Math.round(dy); }
    d.moved = true;
    this.put(d.orig.map((h, i) => (this.sel.includes(i) ? moveHint(h, dx, dy) : h)), d.group);
  }
  onUp() {
    const dr = this.drawing;
    if (dr?.down) {
      dr.down = null;
      if (dr.free) {
        /* smoothed: close points dropped, at most HINT_LINE_PTS */
        let eps = 0.06, pts = simplify(dr.pts, eps);
        while (pts.length > HINT_LINE_PTS) pts = simplify(dr.pts, (eps *= 1.5));
        dr.pts = pts.map(([x, y]) => [r3(x), r3(y)] as Pt);
        return this.finishLine();
      }
    }
    if (this.box) {
      const { a, b } = this.box, x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      if ((x1 - x0) * this.host.scale() > 4 || (y1 - y0) * this.host.scale() > 4) this.list().forEach((h, i) => { const bx = hintBox(h); if (bx[0] >= x0 && bx[2] <= x1 && bx[1] >= y0 && bx[3] <= y1 && !this.sel.includes(i)) this.sel.push(i); });
      this.box = null;
    }
    this.drag = null;
    this.changed();
  }
  /* the line being drawn, kept when it has two points or more */
  finishLine() {
    const dr = this.drawing;
    this.drawing = null;
    if (dr && dr.pts.length >= 2) {
      const list = this.list();
      if (this.put([...list, this.lineOf(dr.pts.slice(0, HINT_LINE_PTS))])) this.sel = [list.length];
    }
    this.changed();
  }
  /* a change to the picked hints, or to the next one placed when none are picked */
  edit(f: (h: Hint) => Hint, opt?: (o: HintOpts) => void) {
    opt?.(this.opts);
    if (this.sel.length) this.put(this.list().map((h, i) => (this.sel.includes(i) ? f(h) : h)));
    this.changed();
  }
  setSize(s: HintSize) { this.edit((h) => ({ ...h, size: s }), (o) => (o.size = s)); }
  setCol(c: number) { this.edit((h) => ({ ...h, col: c }), (o) => (o.col = c)); }
  setDir(d: number) { this.edit((h) => (h.k === 'arrow' ? { ...h, dir: ((d % 8) + 8) % 8 } : h), (o) => (o.dir = ((d % 8) + 8) % 8)); }
  turn(by: number) {
    const l = this.list(), first = this.sel.map((i) => l[i]).find((h) => h?.k === 'arrow') as HintPiece | undefined;
    this.edit((h) => (h.k === 'arrow' ? { ...h, dir: (((h.dir + by) % 8) + 8) % 8 } : h), (o) => (o.dir = ((((first?.dir ?? o.dir) + by) % 8) + 8) % 8));
  }
  setMark(m: HintMark) { this.edit((h) => (h.k === 'mark' ? { ...h, s: m } : h), (o) => (o.mark = m)); }
  setDash(d: HintDash) { this.edit((h) => (h.k === 'line' ? { ...h, dash: d } : h), (o) => (o.dash = d)); }
  setHead(v: boolean) { this.edit((h) => (h.k === 'line' ? { ...h, head: v } : h), (o) => (o.head = v)); }
  setBob(v: boolean) { this.edit((h) => (h.k !== 'line' ? { ...h, bob: v } : h), (o) => (o.bob = v)); }
  remove() { if (!this.sel.length) return; this.put(this.list().filter((_, i) => !this.sel.includes(i))); this.sel = []; this.changed(); }
  copy() { clip = this.sel.map((i) => this.list()[i]).filter(Boolean); }
  paste(at?: Pt | null) {
    if (!clip.length) return;
    const list = this.list(), add: Hint[] = [];
    const room = { arrow: MAX.arrow - this.count('arrow', list), mark: MAX.mark - this.count('mark', list), line: MAX.line - this.count('line', list) };
    const bs = clip.map(hintBox), bx = Math.min(...bs.map((b) => b[0])), by = Math.min(...bs.map((b) => b[1]));
    const dx = at ? Math.round(at[0] - bx) : 1, dy = at ? Math.round(at[1] - by) : 1;
    for (const h of clip) if (room[h.k]-- > 0) add.push(moveHint(h, dx, dy));
    if (!add.length) return void this.full(clip[0].k, list);
    if (this.put([...list, ...add])) this.sel = add.map((_, k) => list.length + k);
    this.changed();
  }
  nudge(dx: number, dy: number) { this.edit((h) => moveHint(h, dx, dy)); }
  onKey(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (this.drawing) {
      if (e.key === 'Enter') return this.finishLine(), true;
      if (e.key === 'Escape') return this.cancel(), true;
      if (e.key === 'Backspace' || e.key === 'Delete') { this.drawing.pts.pop(); if (!this.drawing.pts.length) this.drawing = null; this.changed(); return true; }
    }
    if (e.key === 'Escape') {
      if (this.drag || this.box) return this.cancel(), true;
      if (this.sel.length) return ((this.sel = []), this.changed(), true);
      if (this.armed) return ((this.armed = false), this.changed(), true);
      return false;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel.length) return this.remove(), true;
    if (mod && k === 'c' && this.sel.length) return this.copy(), true;
    if (mod && k === 'x' && this.sel.length) return this.copy(), this.remove(), true;
    if (mod && k === 'v' && clip.length) return this.paste(this.hover), true;
    if (mod && k === 'd' && this.sel.length) return this.copy(), this.paste(null), true;
    if (mod && k === 'a') { this.sel = this.list().map((_, i) => i); this.changed(); return true; }
    if (mod || e.altKey) return false;
    if (k === 'r') return this.turn(e.shiftKey ? -1 : 1), true;
    if (e.key === '[' || e.key === ']') return this.setSize(Math.max(0, Math.min(2, this.opts.size + (e.key === ']' ? 1 : -1))) as HintSize), true;
    if (e.key.startsWith('Arrow') && this.sel.length) {
      const n = e.shiftKey ? 1 : 0.125;
      const [dx, dy] = ({ ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] } as Record<string, Pt>)[e.key] ?? [0, 0];
      this.nudge(dx, dy);
      return true;
    }
    return false;
  }
}

/* ---------- on the map (tile units): the picked hints, what a click would place, the line being drawn ---------- */
export function drawHintOverlay(g: CanvasRenderingContext2D, px: number, tool: HintTool) {
  const list = tool.list();
  g.save();
  g.lineWidth = 1.5 * px;
  g.strokeStyle = 'rgba(255,210,63,0.95)';
  for (const i of tool.sel) { const h = list[i]; if (!h) continue; const b = hintBox(h); g.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); }
  if (tool.drawing) {
    const pts = tool.drawing.down || !tool.hover ? tool.drawing.pts : [...tool.drawing.pts, tool.hover];
    if (pts.length >= 2) { g.globalAlpha = 0.8; drawHintLine(g, { k: 'line', pts, dash: tool.opts.dash, head: tool.opts.head, size: tool.opts.size, col: tool.opts.col }); g.globalAlpha = 1; }
    if (!tool.drawing.free) { g.fillStyle = '#ffd23f'; for (const [x, y] of tool.drawing.pts) { g.beginPath(); g.arc(x, y, 3 * px, 0, Math.PI * 2); g.fill(); } }
  } else if (tool.armed && tool.hover && tool.mode !== 'line' && !tool.moving && !tool.box) {
    g.globalAlpha = 0.6;
    drawHintPiece(g, tool.pieceAt(tool.hover, false));
    g.globalAlpha = 1;
  }
  if (tool.box) {
    const { a, b } = tool.box;
    g.fillStyle = 'rgba(255,210,63,0.08)'; g.setLineDash([4 * px, 3 * px]);
    g.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    g.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  }
  g.restore();
}

/* ---------- the panel ---------- */
/* a hint drawn on a small canvas at TILE px a tile, so the sizes show as they compare on the map */
const TILE = 22;
function Thumb({ h, box }: { h: Hint; box: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(h);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.height = box * dpr;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.setTransform(TILE * dpr, 0, 0, TILE * dpr, (box * dpr) / 2, (box * dpr) / 2);
    if (h.k === 'line') drawHintLine(g, h);
    else drawHintPiece(g, h);
  }, [key, box]);
  return <canvas ref={ref} width={box} height={box} style={{ width: box, height: box }} aria-hidden />;
}
const DIR_NAME = [() => te('editor.hints.dirUp'), () => te('editor.hints.dirUpRight'), () => te('editor.hints.dirRight'), () => te('editor.hints.dirDownRight'), () => te('editor.hints.dirDown'), () => te('editor.hints.dirDownLeft'), () => te('editor.hints.dirLeft'), () => te('editor.hints.dirUpLeft')];
const COL_NAME = [() => te('editor.hints.colWhite'), () => te('editor.hints.colYellow'), () => te('editor.hints.colOrange'), () => te('editor.hints.colGreen'), () => te('editor.hints.colPurple')];
const SIZE_NAME = [() => te('editor.hints.small'), () => te('editor.hints.medium'), () => te('editor.hints.large')];
const MARK_NAME: Partial<Record<HintMark, () => string>> = { '!': () => te('editor.hints.markBang'), '?': () => te('editor.hints.markAsk'), x: () => te('editor.hints.markCross'), ok: () => te('editor.hints.markCheck'), dot: () => te('editor.hints.markDot') };
const MODE_NAME: Record<HintMode, () => string> = { arrow: () => te('editor.hints.arrow'), mark: () => te('editor.hints.mark'), line: () => te('editor.hints.line') };
/* (the 3 by 3 pad: the eight directions round an empty middle) */
const PAD = [7, 0, 1, 6, -1, 2, 5, 4, 3];

export function HintPanel({ tool }: { tool: HintTool; def?: MapDef }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const list = tool.list(), picked = tool.sel.map((i) => list[i]).filter(Boolean);
  const o = tool.opts, first = picked[0];
  const mode: HintMode = first ? (first.k as HintMode) : tool.mode;
  const size = first ? first.size : o.size, col = first ? first.col : o.col;
  const dir = first?.k === 'arrow' ? first.dir : o.dir, mark = first?.k === 'mark' ? first.s : o.mark;
  const dash = first?.k === 'line' ? first.dash : o.dash, head = first?.k === 'line' ? first.head : o.head, bob = first && first.k !== 'line' ? first.bob : o.bob;
  const n = { arrow: tool.count('arrow', list), mark: tool.count('mark', list), line: tool.count('line', list) };
  const sample = (s: HintSize): Hint => (mode === 'line' ? { k: 'line', pts: [[-0.55 - s * 0.15, 0.35], [0.55 + s * 0.15, -0.35]], dash, head, size: s, col } : { k: mode === 'mark' ? 'mark' : 'arrow', s: mode === 'mark' ? mark : 'arrow', x: 0, y: 0, dir: mode === 'mark' ? 0 : dir, size: s, col, bob: false });
  const big = Math.ceil(HINT_SIZES[2] * TILE) + 8;
  return (
    <div className="cad-panel obj-panel hint-panel" role="dialog" aria-label={te('editor.hints.title')} data-testid="hint-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>{te('editor.hints.title')}</b>
      </div>
      <div className="tbe-decor-row" role="group" aria-label={te('editor.hints.title')}>
        {(['arrow', 'mark', 'line'] as const).map((m) => (
          <button key={m} className={`btn sm${tool.mode === m && tool.armed && !first ? ' on' : ''}`} data-testid={`hint-mode-${m}`} aria-pressed={tool.mode === m && tool.armed} onClick={() => tool.setMode(m)}>
            <Thumb h={m === 'line' ? { k: 'line', pts: [[-0.45, 0.3], [0.45, -0.3]], dash: 'dash', head: true, size: 0, col: 0 } : { k: m, s: m === 'mark' ? '!' : 'arrow', x: 0, y: 0, dir: 0, size: 0, col: 0, bob: false }} box={22} />
            {MODE_NAME[m]()}
            <span className="muted small" data-testid={`hint-count-${m}`} data-tip={`${n[m]}/${MAX[m]}`}>{n[m]}</span>
          </button>
        ))}
      </div>
      <div className="tbe-decor-row hint-sizes" role="group" aria-label={te('editor.hints.size')}>
        {([0, 1, 2] as const).map((s) => (
          <button key={s} className={`hint-swatch${size === s ? ' on' : ''}`} data-testid={`hint-size-${s}`} aria-label={SIZE_NAME[s]()} data-tip={SIZE_NAME[s]()} onClick={() => tool.setSize(s)}>
            <Thumb h={sample(s)} box={big} />
          </button>
        ))}
      </div>
      <div className="tbe-decor-row tbe-decor-tints" role="group" aria-label={te('editor.hints.color')}>
        {HINT_COLORS.map((c, i) => <button key={c} className={`tbe-decor-tint${col === i ? ' on' : ''}`} style={{ background: c }} data-testid={`hint-col-${i}`} aria-label={COL_NAME[i]()} data-tip={COL_NAME[i]()} onClick={() => tool.setCol(i)} />)}
      </div>
      {mode === 'arrow' && (
        <div className="hint-pad" role="group" aria-label={te('editor.hints.direction')}>
          {PAD.map((d, k) => d < 0 ? <span key={k} /> : (
            <button key={k} className={`hint-swatch${dir === d ? ' on' : ''}`} data-testid={`hint-dir-${d}`} aria-label={DIR_NAME[d]()} data-tip={DIR_NAME[d]()} onClick={() => tool.setDir(d)}>
              <Thumb h={{ k: 'arrow', s: 'arrow', x: 0, y: 0, dir: d, size: 0, col, bob: false }} box={24} />
            </button>
          ))}
        </div>
      )}
      {mode === 'mark' && (
        <div className="hint-marks" role="group" aria-label={te('editor.hints.mark')}>
          {HINT_MARKS.map((m) => (
            <button key={m} className={`hint-swatch${mark === m ? ' on' : ''}`} data-testid={`hint-mark-${m}`} aria-label={MARK_NAME[m]?.() ?? m} onClick={() => tool.setMark(m)}>
              <Thumb h={{ k: 'mark', s: m, x: 0, y: 0, dir: 0, size: 0, col, bob: false }} box={24} />
            </button>
          ))}
        </div>
      )}
      {mode === 'line' && (
        <div className="tbe-decor-row">
          <button className={`btn sm${dash === 'dash' ? ' on' : ''}`} data-testid="hint-dash" onClick={() => tool.setDash('dash')}>{te('editor.hints.dashed')}</button>
          <button className={`btn sm${dash === 'dots' ? ' on' : ''}`} data-testid="hint-dots" onClick={() => tool.setDash('dots')}>{te('editor.hints.dotted')}</button>
          <button className={`btn sm${head ? ' on' : ''}`} data-testid="hint-head" aria-pressed={head} onClick={() => tool.setHead(!head)}>{te('editor.hints.head')}</button>
          {tool.drawing && <button className="btn sm primary" data-testid="hint-done" onClick={() => tool.finishLine()}>{te('editor.hints.done')}</button>}
        </div>
      )}
      <div className="tbe-decor-row">
        {mode !== 'line' && <button className={`btn sm${bob ? ' on' : ''}`} data-testid="hint-bob" aria-pressed={bob} onClick={() => tool.setBob(!bob)}>{te('editor.hints.bob')}</button>}
        {picked.length > 0 && <button className="btn sm danger" data-testid="hint-delete" onClick={() => tool.remove()}>{te('editor.hints.delete')}</button>}
      </div>
    </div>
  );
}
