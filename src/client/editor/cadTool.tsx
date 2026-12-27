/* The Draw wall tool (D): CAD-grade walls. Sub-tools: Select (move, scale and turn about a pivot), Nodes (anchors,
   Bézier handles and arcs), Pen (click a corner, drag a curve, Alt breaks the handle, A for arcs, typed lengths),
   Freehand, the primitives, Measure, Text and SVG import. The panel beside the map has the selected shape's settings
   (parameters, modifiers, play), booleans, align and distribute, and the shapes list. Shapes live in MapDef.drawn as
   cad.ts nodes; the edits are cadEdit.ts. Editor.tsx wires the pointer and keys in. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { MovableRow } from './contraptionTool';
import type { MapDef } from '../../shared/map';
import {
  CAD_MAP_PTS, CAD_MAX_PTS, CAD_MATS, PRIM_NAMES, bake, curveThrough, flattenPath, cornerInfo, cornerPoints, datan2, narrowGaps, nodeBox, nodeGeo, polyCornerInfo, primCorners, primToPathNode, primVal,
  resolveNode, rotateAbout, scaleAbout, snapCad, transformNode, translate, wallPts,
  type Affine, type BoolOp, type CadNode, type CornerInfo, type FlatWall, type Mat, type Mod, type Prim, type PrimKind, type Pt,
} from '../../shared/cad';
import { TRIM_SIDES, WALL_TEXTURES, WALL_TRIMS, cadBudget, drawnProblem, parseStyle, parseTrim, styleStr, trimStr, type TrimSides, type TrimSpec } from '../../shared/wallShapes';
import { PRESETS, PRESET_GROUPS, findPresets } from '../../shared/cadPresets';
import { PresetIcon } from './presetIcon';
import { deleteShapeStamp, listShapeStamps, saveShapeStamp, type StampItem } from './myStamps';
import { texBase } from '../game/wallDeco';
import * as E from './cadEdit';
import { DETAIL_NAMES, importSvg, importSvgFit, type Detail } from './cadSvg';
import { FONT_BY_ID, FONT_CREDITS, buildText, loadFont, type TextSpec } from './cadText';
import { FontPick } from './fontPick';
import './cad.css';
import { FoldBtn } from './panelFold';
import { confirmUi } from '../ui/confirmUi';

type CadMode = 'select' | 'node' | 'pen' | 'curve' | 'free' | 'prim' | 'measure' | 'crop' | 'knife';
/* the side sheets: text, SVG import */
type CadSheet = null | 'svg' | 'text';
type Sym = 'none' | 'mirror' | 'rotate';
type Box = { x0: number; y0: number; x1: number; y1: number };

interface CadHost {
  def: () => MapDef;
  /* a group: edits in it undo as one (a drag) */
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  /* the editor's symmetry (M): new shapes get a live mirror to match */
  sym: () => Sym;
  /* pixels per tile, and the middle of the view (tiles) */
  scale: () => number;
  center: () => Pt;
  /* signed in: My shapes are kept with the account (else on this device) */
  signedIn?: () => boolean;
  /* may the tool change shapes now (the View panel can lock them) */
  locked?: () => boolean;
}
/* the shapes clipboard, kept on this device so shapes paste into another map too */
const CLIP_KEY = 'tb.cad.clip';
interface Ev { button: number; shiftKey: boolean; altKey: boolean; ctrlKey?: boolean; metaKey?: boolean; detail?: number }

/* the size shown while a primitive is dragged out: width × height in tiles, or the radius (a preset: its box) */
function primSize(n: CadNode): string {
  const p = n.prim, f = (v: number) => String(Math.round(v * 100) / 100);
  if (p?.w !== undefined && p.h !== undefined) return `${f(p.w)} × ${f(p.h)}`;
  if (p?.r !== undefined) return `r ${f(p.r)}`;
  return '';
}
/* primitives whose own corners round (cr, cc) */
const ROUND_PRIMS: ReadonlySet<PrimKind> = new Set<PrimKind>(['rect', 'ngon', 'tri', 'star', 'bolt', 'arrow']);
/* the precise fillet a node's corner radius lives in (its last fillet with fit), or -1 */
function cornerMod(n: CadNode): number {
  const mods = n.mods ?? [];
  for (let i = mods.length - 1; i >= 0; i--) { const m = mods[i]; if (m.k === 'fillet' && (m.fit || m.sq)) return i; }
  return -1;
}
const ctxOf = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const STEPS = [1, 0.5, 0.25, 0] as const;
const symMod = (s: Sym): Mod | null => (s === 'mirror' ? { k: 'mirror', ax: 'x' } : s === 'rotate' ? { k: 'mirror', ax: 'r' } : null);

type Drag =
  | { k: 'move'; start: Pt; orig: CadNode[]; group: string; moved: boolean; box: Box | null; others: Box[] }
  | { k: 'scale'; h: number; start: Pt; box: Box; orig: CadNode[]; group: string; about: Pt }
  | { k: 'skew'; h: number; start: Pt; box: Box; orig: CadNode[]; group: string; deg: number }
  | { k: 'corner'; i: number; all: boolean; orig: CadNode[]; group: string; info: CornerInfo; r: number }
  | { k: 'crop'; start: Pt; at: Pt }
  | { k: 'knife'; a: Pt; b: Pt }
  | { k: 'rotate'; start: Pt; orig: CadNode[]; group: string; pivot: Pt; deg: number }
  | { k: 'pivot' }
  | { k: 'marquee'; start: Pt; at: Pt; add: boolean }
  | { k: 'anchor'; si: number; ai: number; start: Pt; orig: CadNode[]; group: string }
  | { k: 'handle'; si: number; ai: number; which: 'hi' | 'ho'; orig: CadNode[]; group: string }
  | { k: 'bulge'; si: number; i: number; orig: CadNode[]; group: string }
  | { k: 'pen'; at: Pt }
  | { k: 'prim'; start: Pt; at: Pt }
  | { k: 'free'; pts: Pt[] }
  | { k: 'measure' };

export class CadTool {
  mode: CadMode = 'select';
  prim: PrimKind = 'rect';
  /* selected nodes (paths into MapDef.drawn), and the group you've gone into (double-click) */
  sel: E.NodePath[] = [];
  scope: E.NodePath = [];
  /* grid snap (tiles; 0 free), snapping to other shapes */
  step = 0.25;
  snapShapes = true;
  /* the pivot turns and Alt-scales go about (null: the selection's middle) */
  pivot: Pt | null = null;
  /* the pen's anchors so far and its segments; arcs: the next segment is a tangent arc */
  anchors: E.Anchor[] = [];
  segs: E.Seg[] = [];
  arcs = false;
  /* typed dimensions while drawing */
  typed = '';
  drag: Drag | null = null;
  hover: Pt | null = null;
  snapKind: E.SnapKind | null = null;
  measure: { a: Pt; b: Pt } | null = null;
  /* node editing: the anchor and segment picked (Shift+Alt-click picks more segments, for their trim) */
  nodeSel: { si: number; ai: number } | null = null;
  segSel: { si: number; i: number } | null = null;
  segMore: { si: number; i: number }[] = [];
  /* picking corners for a fillet's own radius: the modifier's index in the stack, and the radius to give */
  pickCorners: { mod: number; r: number } | null = null;
  clip: CadNode[] | null = null;
  /* a primitive being dragged out, shown before it's made */
  preview: CadNode | null = null;
  /* the Shapes palette's piece the prim mode puts down (null: the primitive) */
  preset: string | null = null;
  /* the pen flyout's last pick */
  lastPen: CadMode = 'pen';
  /* smart guides while dragging: on, and the lines to show */
  guidesOn = true;
  guides: E.Guide[] = [];
  /* corner radius handles on the canvas */
  cornersOn = true;
  /* the sheet open beside the tools (text, SVG import), and an SVG handed in (a dropped file) */
  sheet: CadSheet = null;
  svgText = '';
  /* what the pointer is over in Direct select (a point or a handle), for the highlight */
  hot: { si: number; ai: number; which?: 'hi' | 'ho' } | null = null;
  openSheet(s: CadSheet, svg?: string) {
    this.sheet = s;
    if (svg !== undefined) this.svgText = svg;
    if (s !== 'text') { this.textGhost = null; this.ghostSeq++; }
    this.changed();
  }
  /* the Text sheet's words as they'd go down, built level round 0,0: drawn at the pointer, a click on the map puts
     them there (Place: the view's middle) */
  textGhost: { spec: TextSpec; node: CadNode } | null = null;
  private ghostSeq = 0;
  async setTextGhost(spec: TextSpec | null) {
    const n = ++this.ghostSeq;
    if (!spec || !spec.s.trim()) { this.textGhost = null; this.host.redraw(); return; }
    let data;
    try { data = await loadFont(spec.f); } catch { return; }
    if (n !== this.ghostSeq || this.sheet !== 'text') return;
    const r = buildText(spec, data, [0, 0], this.ctx());
    this.textGhost = typeof r === 'string' ? null : { spec, node: r };
    this.host.redraw();
  }
  /* the shape under the pointer (the Pointer picks it), and the text shape under it */
  shapeAt(at: Pt): E.NodePath | null { return this.topAt(at); }
    private snaps: { list: CadNode[] | undefined; set: E.SnapSet } | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: CadHost) {}

  /* ---------- plumbing ---------- */
  on(fn: () => void) { this.subs.add(fn); return () => void this.subs.delete(fn); }
  private changed() { for (const f of this.subs) f(); this.host.redraw(); }
  private list() { return this.host.def().drawn ?? []; }
  private ctx() { return ctxOf(this.host.def()); }
  private px(n: number) { return n / Math.max(0.5, this.host.scale()); }
  private group(k: string) { return `cad-${k}-${++this.seq}`; }
  busy() { return this.anchors.length > 0 || !!this.drag; }
  setMode(m: CadMode, prim?: PrimKind, preset?: string) {
    if (this.anchors.length && m !== this.mode) this.mode === 'curve' ? this.finishCurve(false) : this.finishPen(false);
    this.mode = m;
    if (prim) { this.prim = prim; this.preset = null; }
    if (preset && PRESETS[preset]) this.preset = preset;
    this.typed = '';
    this.preview = null;
    this.pickCorners = null;
    if (m !== 'node') { this.nodeSel = null; this.segSel = null; }
    if (m === 'node') this.toNodes();
    this.changed();
  }
  select(paths: E.NodePath[]) {
    this.sel = paths;
    this.pivot = null;
    this.nodeSel = null;
    this.segSel = null;
    this.segMore = [];
    this.pickCorners = null;
    this.changed();
  }
  cancel() {
    this.anchors = [];
    this.segs = [];
    this.drag = null;
    this.preview = null;
    this.typed = '';
    this.host.redraw();
  }
  /* the list with nodes changed: committed, or refused with the reason (and put back) */
  setList(list: CadNode[], group?: string): boolean {
    const def = this.host.def();
    this.host.commit({ ...def, drawn: list.length ? list : undefined }, group);
    return true;
  }
  /* checks the top-level shapes that changed since `orig`; puts orig back (same undo step) when one can't stay */
  private settle(orig: CadNode[], group?: string): boolean {
    const def = this.host.def();
    const list = def.drawn ?? [];
    const { w, h } = this.ctx();
    for (let i = 0; i < list.length; i++) {
      if (orig[i] === list[i]) continue;
      const why = drawnProblem(list[i], w, h, def.tiles);
      if (why) { this.host.say(`Can't do that: ${why[0].toLowerCase()}${why.slice(1)}`, true); this.setList(orig, group); return false; }
    }
    const n = cadBudget(list, w, h);
    if (n > CAD_MAP_PTS) { this.host.say(`Can't do that: the map's drawn walls would have ${n} points (${CAD_MAP_PTS} at most).`, true); this.setList(orig, group); return false; }
    return true;
  }
  /* replaces nodes and checks the result; false (and nothing changed) when it can't */
  apply(next: CadNode[], group?: string): boolean {
    const orig = this.list();
    this.setList(next, group);
    return this.settle(orig, group);
  }
  /* a new shape: into the group you're in, else the map's list; with the editor's symmetry as a live mirror */
  add(node: CadNode, keepSel = false): boolean {
    const m = symMod(this.host.sym());
    const n: CadNode = m && !this.scope.length ? { ...node, mods: [...(node.mods ?? []), m] } : node;
    const list = this.list();
    if (!this.scope.length && list.length >= 100) { this.host.say("Can't add that wall: a map can have 100 drawn walls at most.", true); return false; }
    let next: CadNode[], path: E.NodePath;
    if (this.scope.length) {
      const g = E.getAt(list, this.scope)!;
      next = E.setAt(list, this.scope, { ...g, kids: [...(g.kids ?? []), n] });
      path = [...this.scope, g.kids?.length ?? 0];
    } else {
      next = [...list, n];
      path = [list.length];
    }
    if (!this.apply(next)) return false;
    if (!keepSel) this.select([path]);
    return true;
  }

  /* ---------- hit tests ---------- */
  private topAt(at: Pt): E.NodePath | null {
    const list = this.list(), ctx = this.ctx();
    const near = this.px(7);
    const hit = (n: CadNode, i: number) => {
      for (const f of resolveNode(n, ctx, i)) {
        if (f.closed && insideFlat(f, at)) return true;
        if (nearFlat(f, at, near)) return true;
      }
      return false;
    };
    if (this.scope.length) {
      const g = E.getAt(list, this.scope);
      const kids = g?.kids ?? [];
      for (let i = kids.length - 1; i >= 0; i--) if (!kids[i].lock && hit(kids[i], 0)) return [...this.scope, i];
      return null;
    }
    for (let i = list.length - 1; i >= 0; i--) if (!list[i].lock && !list[i].hide && hit(list[i], i)) return [i];
    return null;
  }
  selBox(): Box | null {
    const list = this.list(), ctx = this.ctx();
    let b: Box | null = null;
    for (const p of this.sel) {
      const n = E.getAt(list, p);
      const nb = n ? nodeBox(n, ctx) : null;
      if (!nb) continue;
      b = b ? { x0: Math.min(b.x0, nb.x0), y0: Math.min(b.y0, nb.y0), x1: Math.max(b.x1, nb.x1), y1: Math.max(b.y1, nb.y1) } : nb;
    }
    return b;
  }
  /* the 8 scale handles (corners, then sides), the turn handle and the pivot */
  handles(): { pts: Pt[]; rot: Pt; pivot: Pt } | null {
    const b = this.selBox();
    if (!b) return null;
    const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2;
    return {
      pts: [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1], [mx, b.y0], [b.x1, my], [mx, b.y1], [b.x0, my]],
      rot: [mx, b.y0 - this.px(26)],
      pivot: this.pivot ?? [mx, my],
    };
  }
  private snapSet() {
    const list = this.host.def().drawn;
    if (!this.snaps || this.snaps.list !== list) {
      const selTop = new Set(this.sel.map((p) => p[0]));
      this.snaps = { list, set: E.snapSet(list ?? [], this.ctx(), (i) => selTop.has(i) && this.mode !== 'pen') };
    }
    return this.snaps!.set;
  }
  /* the pointer snapped as the settings say (Shift: 15° steps from ref) */
  snap(at: Pt, e: { shiftKey: boolean }, ref?: Pt | null): Pt {
    const s = E.snapPoint(at, { set: this.snapShapes ? this.snapSet() : undefined, reach: this.px(9), step: this.step, ref, angle: e.shiftKey && !!ref });
    this.snapKind = s.kind;
    return s.p;
  }
  /* the node being node-edited (always a path by then) */
  private editNode(): { path: E.NodePath; node: CadNode; subs: E.Sub[] } | null {
    const p = this.sel[0];
    const n = p ? E.getAt(this.list(), p) : undefined;
    if (!n?.path || this.sel.length !== 1) return null;
    return { path: p, node: n, subs: E.parsePath(n.path, n.nt, n.em) };
  }
  /* node editing a primitive or old drawn wall turns it into a path first */
  private toNodes() {
    const p = this.sel[0];
    const n = p ? E.getAt(this.list(), p) : undefined;
    if (!n || this.sel.length !== 1) return;
    if (n.kids) { this.enter(p); this.mode = 'select'; return; }
    if (n.prim || n.pts) {
      if (this.apply(E.setAt(this.list(), p, E.asPath(n)))) this.host.say('Now a path: drag its points and handles.');
    }
  }
  enter(p: E.NodePath) {
    const n = E.getAt(this.list(), p);
    if (!n?.kids) return;
    this.scope = p;
    this.select([]);
    this.host.say(`Inside "${E.labelOf(n)}": click its shapes. Esc to leave.`);
  }
  leave() {
    if (!this.scope.length) return;
    const p = this.scope;
    this.scope = E.parentOf(p).length ? E.parentOf(p) : [];
    this.select([p]);
  }

  /* ---------- pointer ---------- */
  private lastDown = { t: 0, at: [0, 0] as Pt };
  onDown(at: Pt, ev: Ev) {
    this.hover = at;
    /* a double-click (pointer events don't count clicks) */
    const now = performance.now();
    const dbl = ev.button === 0 && now - this.lastDown.t < 380 && dist(at, this.lastDown.at) < this.px(6);
    this.lastDown = { t: dbl ? 0 : now, at };
    const e: Ev = { button: ev.button, shiftKey: ev.shiftKey, altKey: ev.altKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, detail: dbl ? 2 : 1 };
    if (e.button === 2) {
      if (this.anchors.length) { this.anchors.pop(); this.segs.pop(); if (!this.anchors.length) this.segs = []; }
      else if (this.mode !== 'select') this.setMode('select');
      else if (this.scope.length) this.leave();
      else this.select([]);
      this.host.redraw();
      return;
    }
    if (this.pickCorners) return this.pickCorner(at);
    if (this.host.locked?.() && this.mode !== 'measure') { this.host.say('Shapes are locked in the View panel.', true); return; }
    /* the Text sheet open: a click puts the words down there, then they're picked to change */
    if (this.sheet === 'text' && this.textGhost && e.button === 0) {
      const spec = this.textGhost.spec, p = this.snap(at, e);
      void this.putText(spec, undefined, p).then((ok) => { if (ok) this.openSheet(null); });
      return;
    }
    switch (this.mode) {
      case 'select': return this.downSelect(at, e);
      case 'node': return this.downNode(at, e);
      case 'pen': return this.downPen(at, e);
      case 'curve': return this.downCurve(at, e);
      case 'free': this.drag = { k: 'free', pts: [at] }; return;
      case 'prim': { const p = this.snap(at, e); this.drag = { k: 'prim', start: p, at: p }; return; }
      case 'measure': { const p = this.snap(at, e); this.measure = { a: p, b: p }; this.drag = { k: 'measure' }; return; }
      case 'crop': { const p = this.snap(at, e); this.drag = { k: 'crop', start: p, at: p }; return; }
      case 'knife': { const p = this.snap(at, e); this.drag = { k: 'knife', a: p, b: p }; return; }
    }
  }
  private downSelect(at: Pt, e: Ev) {
    const hs = this.handles();
    const r = this.px(8);
    const list = this.list();
    if (hs && !e.shiftKey) {
      const orig = list;
      /* the pivot: grabbed once it's been moved, or with Alt (at the middle a press moves the shape) */
      if (dist(at, hs.pivot) < r && (this.pivot || e.altKey)) { this.drag = { k: 'pivot' }; return; }
      if (dist(at, hs.rot) < r) { this.drag = { k: 'rotate', start: at, orig, group: this.group('turn'), pivot: hs.pivot, deg: 0 }; return; }
      const hi = hs.pts.findIndex((q) => dist(q, at) < r);
      if (hi >= 0) {
        const box = this.selBox()!;
        /* Ctrl or Cmd on a side handle: shear along that side */
        if ((e.ctrlKey || e.metaKey) && hi >= 4) { this.drag = { k: 'skew', h: hi, start: at, box, orig, group: this.group('skew'), deg: 0 }; return; }
        const opp: Pt = [hi === 0 || hi === 3 || hi === 7 ? box.x1 : hi === 4 || hi === 6 ? (box.x0 + box.x1) / 2 : box.x0, hi === 0 || hi === 1 || hi === 4 ? box.y1 : hi === 5 || hi === 7 ? (box.y0 + box.y1) / 2 : box.y0];
        /* Alt: from the middle (or the pivot, when you've moved it) */
        this.drag = { k: 'scale', h: hi, start: at, box, orig, group: this.group('scale'), about: e.altKey ? hs.pivot : opp };
        return;
      }
      /* a corner's radius handle: that corner (Alt: every corner) */
      const cs = this.cornerHandles();
      const ci = cs ? cs.pos.findIndex((q) => dist(q, at) < this.px(6)) : -1;
      if (cs && ci >= 0) { this.drag = { k: 'corner', i: ci, all: e.altKey || cs.allOnly, orig, group: this.group('corner'), info: cs.info[ci], r: cs.info[ci].got }; return; }
    }
    const hit = this.topAt(at);
    if (e.detail === 2 && hit) {
      const n = E.getAt(list, hit);
      if (n?.kids) return this.enter(hit);
      this.select([hit]);
      return this.setMode('node');
    }
    if (hit) {
      const on = this.sel.some((p) => E.samePath(p, hit));
      if (e.shiftKey) this.select(on ? this.sel.filter((p) => !E.samePath(p, hit)) : [...this.sel, hit]);
      else if (!on) this.select([hit]);
      const ctx = this.ctx();
      /* the other shapes beside it, for smart guides */
      const base = this.scope.length ? E.getAt(list, this.scope)?.kids ?? [] : list;
      const others: Box[] = [];
      base.forEach((n, i) => {
        const p = [...this.scope, i];
        if (n.hide || this.sel.some((q) => E.samePath(q, p))) return;
        const b = nodeBox(n, ctx);
        if (b) others.push(b);
      });
      this.drag = { k: 'move', start: at, orig: this.list(), group: this.group('move'), moved: false, box: this.selBox(), others: others.slice(0, 200) };
      return;
    }
    if (!e.shiftKey) this.select([]);
    this.drag = { k: 'marquee', start: at, at, add: e.shiftKey };
  }
  /* The selected shape's corners for radius handles: where each handle sits and what it rounds. allOnly: a plain group
     (its corners round together). Null when there's nothing to round or it's too small on screen. */
  cornerHandles(): { info: CornerInfo[]; pos: Pt[]; allOnly: boolean } | null {
    if (!this.cornersOn || this.sel.length !== 1 || this.mode !== 'select') return null;
    const n = E.getAt(this.list(), this.sel[0]);
    const b = n ? nodeBox(n, this.ctx()) : null;
    if (!n || !b || n.lock || Math.min(b.x1 - b.x0, b.y1 - b.y0) < this.px(40)) return null;
    const info = this.cornersFor(n);
    if (!info || !info.length || info.length > 64) return null;
    const pos = info.map((c) => {
      const d = Math.max(c.got / Math.max(0.05, c.sinHalf), this.px(14));
      return [c.p[0] + c.bis[0] * d, c.p[1] + c.bis[1] * d] as Pt;
    });
    return { info, pos, allOnly: !!n.kids && !n.op };
  }
  /* a node's roundable corners: a primitive's own (cr, cc), else the corners its precise fillet rounds */
  cornersFor(n: CadNode): CornerInfo[] | null {
    const p = n.prim;
    if (p && ROUND_PRIMS.has(p.k)) {
      const cr = primVal(p, 'cr');
      return polyCornerInfo(primCorners(p), (i) => p.cc?.[i] ?? cr);
    }
    const mods = n.mods ?? [];
    const mi = cornerMod(n);
    const f = mi >= 0 ? (mods[mi] as Extract<Mod, { k: 'fillet' }>) : undefined;
    const ctx = this.ctx();
    if (n.kids && !n.op) return n.kids.flatMap((k) => cornerInfo(nodeGeo(k, ctx), f));
    return cornerInfo(nodeGeo({ ...n, mods: mi >= 0 ? mods.slice(0, mi) : mods }, ctx), f);
  }
  /* sets corner radii: one corner (i) or all (i null) to r */
  setCorners(path: E.NodePath, i: number | null, r: number, group?: string, orig?: CadNode[], extra?: { sq?: boolean }) {
    const list = orig ?? this.list();
    const n = E.getAt(list, path);
    if (!n) return false;
    const rr = Math.max(0, Math.round(r * 1000) / 1000);
    let next: CadNode;
    if (n.prim && ROUND_PRIMS.has(n.prim.k)) {
      const p = { ...n.prim };
      if (i === null) { p.cr = rr; delete p.cc; }
      else {
        const k = primCorners(p).length, cr = primVal(p, 'cr');
        p.cc = [...Array(k)].map((_, j) => (j === i ? rr : p.cc?.[j] ?? cr));
      }
      next = { ...n, prim: p };
    } else {
      const mods = (n.mods ?? []).slice();
      const mi = cornerMod(n);
      const old = mi >= 0 ? (mods[mi] as Extract<Mod, { k: 'fillet' }>) : null;
      const per = (old?.per ?? []).filter(([j]) => j !== i);
      const sq = extra?.sq ?? !!old?.sq;
      const f: Extract<Mod, { k: 'fillet' }> = i === null ? { k: 'fillet', r: rr, fit: 1 } : { k: 'fillet', r: old?.r ?? 0, fit: 1, per: [...per, [i, rr]] };
      if (i === null && old?.per?.length && extra?.sq === undefined) { /* all at once: the corners of their own go */ }
      if (sq) f.sq = 1;
      if (f.per && !f.per.length) delete f.per;
      if (mi >= 0) mods[mi] = f; else mods.push(f);
      next = { ...n, mods };
    }
    this.setList(E.setAt(list, path, next), group);
    return true;
  }
  private downNode(at: Pt, e: Ev) {
    const ed = this.editNode();
    if (!ed) { this.setMode('select'); return this.downSelect(at, e); }
    /* (handles and points are easy to grab: 10 px all round) */
    const r = this.px(10), orig = this.list();
    /* handles of the picked anchor and its neighbours first, then arc middles, anchors, segments */
    for (const [si, ai, which, p] of this.visibleHandles(ed.subs)) if (dist(p, at) < r) {
      this.drag = { k: 'handle', si, ai, which, orig, group: this.group('handle') };
      return;
    }
    for (let si = 0; si < ed.subs.length; si++) {
      const s = ed.subs[si];
      for (let i = 0; i < s.seg.length; i++) {
        const g = s.seg[i];
        if (g.k !== 'A') continue;
        const m = E.arcMid(s.a[i].p, s.a[(i + 1) % s.a.length].p, g.b);
        if (dist(m, at) < r) { this.drag = { k: 'bulge', si, i, orig, group: this.group('arc') }; this.segSel = { si, i }; this.changed(); return; }
      }
    }
    for (let si = 0; si < ed.subs.length; si++) {
      const ai = ed.subs[si].a.findIndex((a) => dist(a.p, at) < r);
      if (ai < 0) continue;
      if (e.detail === 2) {
        const subs = ed.subs.slice();
        subs[si] = E.toggleSmooth(subs[si], ai);
        this.apply(E.setAt(orig, ed.path, E.withSubs(ed.node, subs)));
        return;
      }
      this.nodeSel = { si, ai };
      this.segSel = null;
      this.drag = { k: 'anchor', si, ai, start: this.snap(at, e), orig, group: this.group('anchor') };
      this.changed();
      return;
    }
    /* a segment: a click adds a point there; Alt-click picks the segment (its bounce and trim) */
    for (let si = 0; si < ed.subs.length; si++) {
      const s = ed.subs[si];
      for (let i = 0; i < s.seg.length; i++) {
        const pts = E.segPoints(s, i);
        const t = nearOn(pts, at, this.px(6));
        if (t === null) continue;
        if (!e.altKey) {
          const subs = ed.subs.slice();
          subs[si] = E.splitSeg(s, i, t);
          if (this.apply(E.setAt(orig, ed.path, E.withSubs(ed.node, subs)))) this.nodeSel = { si, ai: i + 1 };
        } else if (e.shiftKey && this.segSel) {
          /* Shift+Alt: add or take off another segment */
          const on = this.segMore.findIndex((q) => q.si === si && q.i === i);
          if (on >= 0) this.segMore.splice(on, 1); else if (!(this.segSel.si === si && this.segSel.i === i)) this.segMore.push({ si, i });
        } else { this.segSel = { si, i }; this.segMore = []; this.nodeSel = null; }
        this.changed();
        return;
      }
    }
    /* somewhere else: another shape, or back to Select */
    const hit = this.topAt(at);
    if (hit && !E.samePath(hit, ed.path)) { this.select([hit]); this.toNodes(); return; }
    this.nodeSel = null;
    this.segSel = null;
    if (!hit) this.setMode('select');
    this.changed();
  }
  /* the point or handle under the pointer in Direct select */
  private hotAt(at: Pt): CadTool['hot'] {
    const ed = this.editNode();
    if (!ed) return null;
    const r = this.px(10);
    for (const [si, ai, which, p] of this.visibleHandles(ed.subs)) if (dist(p, at) < r) return { si, ai, which };
    for (let si = 0; si < ed.subs.length; si++) { const ai = ed.subs[si].a.findIndex((a) => dist(a.p, at) < r); if (ai >= 0) return { si, ai }; }
    return null;
  }
  visibleHandles(subs: E.Sub[]): [number, number, 'hi' | 'ho', Pt][] {
    const out: [number, number, 'hi' | 'ho', Pt][] = [];
    const ns = this.nodeSel, ss = this.segSel;
    subs.forEach((s, si) => s.a.forEach((a, ai) => {
      const n = s.a.length;
      const nearSel = ns && ns.si === si && (ai === ns.ai || ai === (ns.ai + 1) % n || ai === (ns.ai + n - 1) % n);
      const nearSeg = ss && ss.si === si && (ai === ss.i || ai === (ss.i + 1) % n);
      if (!nearSel && !nearSeg) return;
      if (a.hi && (s.closed || ai > 0) && s.seg[(ai + n - 1) % n]?.k === 'C') out.push([si, ai, 'hi', a.hi]);
      if (a.ho && (s.closed || ai < n - 1) && s.seg[ai]?.k === 'C') out.push([si, ai, 'ho', a.ho]);
    }));
    return out;
  }
  private downPen(at: Pt, e: Ev) {
    const last = this.anchors[this.anchors.length - 1];
    const p = this.snap(at, e, last?.p);
    if (this.anchors.length >= 2 && dist(p, this.anchors[0].p) < this.px(9)) return this.finishPen(true);
    if (last && dist(p, last.p) < 1e-6) return;
    this.placeAnchor(p);
    this.drag = { k: 'pen', at: p };
  }
  private placeAnchor(p: Pt) {
    const last = this.anchors[this.anchors.length - 1];
    if (last) {
      if (this.arcs) {
        /* a tangent arc: it leaves the last point the way the path was going */
        const prev = this.anchors[this.anchors.length - 2];
        const tg: Pt = last.hi ? [last.p[0] - last.hi[0], last.p[1] - last.hi[1]] : prev ? [last.p[0] - prev.p[0], last.p[1] - prev.p[1]] : [0, 0];
        const b = tg[0] || tg[1] ? E.tangentBulge(last.p, p, tg[0], tg[1]) : 0.4142;
        this.segs.push(Math.abs(b) < 0.01 ? { k: 'L' } : { k: 'A', b });
      } else this.segs.push(last.ho ? { k: 'C' } : { k: 'L' });
    }
    this.anchors.push({ p, t: 'c' });
    this.typed = '';
    this.host.redraw();
  }
  /* the curvature pen: each click a point the curve runs smoothly through */
  private downCurve(at: Pt, e: Ev) {
    const last = this.anchors[this.anchors.length - 1];
    const p = this.snap(at, e, last?.p);
    if (this.anchors.length >= 3 && dist(p, this.anchors[0].p) < this.px(10)) return this.finishCurve(true);
    if (e.detail === 2 && this.anchors.length >= 2) return this.finishCurve(false);
    if (last && dist(p, last.p) < 1e-6) return;
    this.anchors.push({ p, t: 's' });
    this.host.redraw();
  }
  finishCurve(closed: boolean) {
    const a = this.anchors.map((x) => x.p);
    this.anchors = [];
    this.segs = [];
    if (a.length < (closed ? 3 : 2)) { this.host.redraw(); return; }
    this.add({ path: curveThrough(a, closed), nt: 's'.repeat(a.length) });
  }
  finishPen(closed: boolean) {
    const a = this.anchors, segs = this.segs.slice();
    this.anchors = [];
    this.segs = [];
    this.drag = null;
    this.typed = '';
    if (a.length < (closed ? 3 : 2)) { this.host.redraw(); return; }
    if (closed) {
      const l = a[a.length - 1], f = a[0];
      segs.push(this.arcs ? { k: 'A', b: E.tangentBulge(l.p, f.p, l.p[0] - (l.hi ?? a[a.length - 2].p)[0], l.p[1] - (l.hi ?? a[a.length - 2].p)[1]) } : l.ho || f.hi ? { k: 'C' } : { k: 'L' });
    }
    /* a segment touching a handle is a curve */
    for (let i = 0; i < segs.length; i++) if (segs[i].k === 'L' && (a[i].ho || a[(i + 1) % a.length].hi)) segs[i] = { k: 'C' };
    this.add(E.penPath(a, segs, closed));
  }

  onMove(at: Pt, e: Ev & { buttons: number }) {
    this.hover = at;
    const d = this.drag;
    const list = this.list();
    if (!d) {
      if (this.mode === 'node') this.hot = this.hotAt(at);
      if (this.mode === 'pen' || this.mode === 'curve' || this.mode === 'prim' || this.mode === 'measure' || this.mode === 'node' || this.mode === 'crop' || this.mode === 'knife') this.hover = this.snap(at, e, this.anchors[this.anchors.length - 1]?.p ?? null);
      this.host.redraw();
      return;
    }
    switch (d.k) {
      case 'move': {
        let dx = at[0] - d.start[0], dy = at[1] - d.start[1];
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        /* smart guides: edges and middles line up with the shapes beside it (they win over the grid) */
        const sg = this.guidesOn && d.box && !e.altKey ? E.smartSnap(d.box, dx, dy, d.others, this.px(6), [this.ctx().w / 2, this.ctx().h / 2]) : null;
        const gx = sg?.guides.some((g) => g.x !== undefined), gy = sg?.guides.some((g) => g.y !== undefined);
        if (sg) { if (gx) dx = sg.dx; if (gy) dy = sg.dy; }
        if (this.step) { if (!gx) dx = Math.round(dx / this.step) * this.step; if (!gy) dy = Math.round(dy / this.step) * this.step; }
        if (e.shiftKey && sg) { if (Math.abs(at[0] - d.start[0]) > Math.abs(at[1] - d.start[1])) dy = 0; else dx = 0; }
        this.guides = sg?.guides.filter((g) => (g.x !== undefined ? !!gx && dx === sg.dx : !!gy && dy === sg.dy)) ?? [];
        if (!d.moved && Math.hypot(dx, dy) < 1e-9) return;
        d.moved = true;
        this.xf(d.orig, translate(snapCad(dx), snapCad(dy)), d.group);
        if (this.pivot) this.pivot = null;
        return;
      }
      case 'skew': {
        const { box, h } = d;
        const vert = h === 4 || h === 6;
        /* the side across from the handle stays put */
        const anchor = vert ? (h === 4 ? box.y1 : box.y0) : h === 5 ? box.x0 : box.x1;
        const arm = vert ? (h === 4 ? box.y0 : box.y1) - anchor : (h === 5 ? box.x1 : box.x0) - anchor;
        let k = Math.abs(arm) < 1e-9 ? 0 : (vert ? at[0] - d.start[0] : at[1] - d.start[1]) / arm;
        let deg = (Math.atan(k) * 180) / Math.PI;
        deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
        deg = Math.max(-75, Math.min(75, deg));
        k = Math.tan((deg * Math.PI) / 180);
        d.deg = deg;
        this.xf(d.orig, vert ? [1, 0, k, 1, -k * anchor, 0] : [1, k, 0, 1, 0, -k * anchor], d.group);
        return;
      }
      case 'corner': {
        const c = d.info;
        let r = Math.max(0, ((at[0] - c.p[0]) * c.bis[0] + (at[1] - c.p[1]) * c.bis[1]) * c.sinHalf);
        r = e.shiftKey ? Math.round(r * 1000) / 1000 : Math.round(r / 0.05) * 0.05;
        d.r = r;
        this.setCorners(this.sel[0], d.all ? null : d.i, r, d.group, d.orig);
        return;
      }
      case 'crop': d.at = this.snap(at, e); this.host.redraw(); return;
      case 'knife': d.b = this.snap(at, e, d.a); this.host.redraw(); return;
      case 'scale': {
        const { box, h, about } = d;
        const ux = h === 4 || h === 6 ? null : h === 0 || h === 3 || h === 7 ? box.x0 : box.x1;
        const uy = h === 5 || h === 7 ? null : h === 0 || h === 1 || h === 4 ? box.y0 : box.y1;
        let sx = ux === null || Math.abs(ux - about[0]) < 1e-9 ? 1 : (at[0] - about[0]) / (ux - about[0]);
        let sy = uy === null || Math.abs(uy - about[1]) < 1e-9 ? 1 : (at[1] - about[1]) / (uy - about[1]);
        /* Shift keeps the shape's proportions (a circle stretched otherwise becomes an ellipse) */
        if (e.shiftKey) {
          const s = ux === null ? sy : uy === null ? sx : Math.max(Math.abs(sx), Math.abs(sy));
          sx = Math.sign(sx || 1) * Math.abs(s); sy = Math.sign(sy || 1) * Math.abs(s);
        }
        const q = (v: number) => (Math.abs(v) < 0.05 ? 0.05 * Math.sign(v || 1) : Math.round(v * 1000) / 1000);
        this.xf(d.orig, scaleAbout(about[0], about[1], q(sx), q(sy)), d.group);
        return;
      }
      case 'rotate': {
        const a0 = datan2(d.start[1] - d.pivot[1], d.start[0] - d.pivot[0]), a1 = datan2(at[1] - d.pivot[1], at[0] - d.pivot[0]);
        let deg = ((a1 - a0) * 180) / Math.PI;
        deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
        d.deg = deg;
        this.xf(d.orig, rotateAbout(d.pivot[0], d.pivot[1], deg), d.group);
        return;
      }
      case 'pivot': this.pivot = this.snap(at, e); this.host.redraw(); return;
      case 'marquee': d.at = at; this.host.redraw(); return;
      case 'anchor': {
        const ed = this.editNode();
        if (!ed) return;
        const p = this.snap(at, e, null), s = E.parsePath(E.getAt(d.orig, ed.path)!.path!, ed.node.nt, ed.node.em);
        const A = s[d.si].a[d.ai], dx = p[0] - A.p[0], dy = p[1] - A.p[1];
        s[d.si].a[d.ai] = { ...A, p, ...(A.hi ? { hi: [A.hi[0] + dx, A.hi[1] + dy] } : {}), ...(A.ho ? { ho: [A.ho[0] + dx, A.ho[1] + dy] } : {}) };
        this.setList(E.setAt(list, ed.path, E.withSubs(ed.node, s)), d.group);
        return;
      }
      case 'handle': {
        const ed = this.editNode();
        if (!ed) return;
        const s = ed.subs;
        const A = s[d.si].a[d.ai];
        const p = this.snap(at, e, A.p);
        s[d.si].a[d.ai] = E.moveHandle(A, d.which, p, e.altKey);
        this.setList(E.setAt(list, ed.path, E.withSubs(ed.node, s)), d.group);
        return;
      }
      case 'bulge': {
        const ed = this.editNode();
        if (!ed) return;
        const s = ed.subs[d.si], A = s.a[d.i], B = s.a[(d.i + 1) % s.a.length];
        s.seg[d.i] = { k: 'A', b: E.bulgeThrough(A.p, B.p, at) };
        this.setList(E.setAt(list, ed.path, E.withSubs(ed.node, ed.subs)), d.group);
        return;
      }
      case 'pen': {
        const A = this.anchors[this.anchors.length - 1];
        if (!A || dist(at, A.p) < this.px(5)) return;
        const p = this.snap(at, e, A.p);
        /* dragging out a handle: smooth and symmetric; Alt: only this side (a corner with a handle) */
        A.ho = p;
        if (!e.altKey) { A.hi = [2 * A.p[0] - p[0], 2 * A.p[1] - p[1]]; A.t = 'y'; } else A.t = 'c';
        const i = this.segs.length - 1;
        if (i >= 0 && A.hi) this.segs[i] = { k: 'C' };
        this.host.redraw();
        return;
      }
      case 'prim': d.at = this.snap(at, e); this.preview = this.primFrom(d.start, d.at, e.shiftKey); this.host.redraw(); return;
      case 'free': if (e.buttons & 1) d.pts.push(at); this.host.redraw(); return;
      case 'measure': if (this.measure) this.measure.b = this.snap(at, e, this.measure.a); this.changed(); return;
    }
  }
  private xf(orig: CadNode[], m: Affine, group: string) {
    let list = orig;
    for (const p of this.sel) {
      const n = E.getAt(orig, p);
      if (n && !n.lock) list = E.setAt(list, p, textXf(transformNode(n, m), n, m));
    }
    this.setList(list, group);
  }

  onUp(at: Pt, e: Ev) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    switch (d.k) {
      case 'move': this.guides = []; if (d.moved) this.settle(d.orig, d.group); break;
      case 'scale': case 'rotate': case 'skew': case 'corner': this.settle(d.orig, d.group); break;
      case 'crop': {
        const x0 = Math.min(d.start[0], d.at[0]), x1 = Math.max(d.start[0], d.at[0]), y0 = Math.min(d.start[1], d.at[1]), y1 = Math.max(d.start[1], d.at[1]);
        if (x1 - x0 < 0.1 || y1 - y0 < 0.1) break;
        this.cropTo({ x0, y0, x1, y1 });
        break;
      }
      case 'knife': if (dist(d.a, d.b) > 0.05) this.knifeAt(d.a, d.b); break;
      case 'anchor': case 'handle': case 'bulge': this.settle(d.orig, d.group); break;
      case 'marquee': {
        const x0 = Math.min(d.start[0], d.at[0]), x1 = Math.max(d.start[0], d.at[0]), y0 = Math.min(d.start[1], d.at[1]), y1 = Math.max(d.start[1], d.at[1]);
        if (x1 - x0 < this.px(3) && y1 - y0 < this.px(3)) break;
        const list = this.list(), ctx = this.ctx();
        const base: E.NodePath = this.scope;
        const kids = base.length ? E.getAt(list, base)?.kids ?? [] : list;
        const hits: E.NodePath[] = [];
        kids.forEach((n, i) => {
          if (n.lock || n.hide) return;
          const b = nodeBox(n, ctx);
          if (b && b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1) hits.push([...base, i]);
        });
        this.select(d.add ? [...this.sel, ...hits.filter((h) => !this.sel.some((p) => E.samePath(p, h)))] : hits);
        break;
      }
      case 'prim': {
        const small = dist(d.start, d.at) < 0.2;
        const n = small ? this.primAt(d.start) : this.primFrom(d.start, d.at, e.shiftKey);
        this.preview = null;
        this.add(n);
        break;
      }
      case 'free': {
        const raw = d.pts;
        if (raw.length < 3) break;
        const first = raw[0], last = raw[raw.length - 1];
        const closed = raw.length > 8 && dist(first, last) < 0.6;
        this.add(E.freehandPath(closed ? raw.slice(0, -1) : raw, closed));
        break;
      }
      case 'measure': this.changed(); break;
      default: break;
    }
    void at;
    this.host.redraw();
  }

  /* a primitive filling the box from a to b (Shift: even sides), or the default one at a point */
  primFrom(a: Pt, b: Pt, even: boolean): CadNode {
    if (this.preset) return this.presetFrom(a, b, even);
    let w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
    if (even) w = h = Math.max(w, h);
    const x = snapCad((a[0] + (b[0] > a[0] ? w : -w) / 2)), y = snapCad((a[1] + (b[1] > a[1] ? h : -h) / 2));
    const k = this.prim, R = snapCad(Math.max(w, h) / 2);
    const p: Prim = { k, x, y };
    /* (no smaller than the map check takes: a shape under 0.05 square tiles is refused as too thin; 0.25 made a
       0.25 × 0.25 ellipse and a 0.2 rounded triangle or bolt, all refused, from a short drag) */
    w = Math.max(0.3, snapCad(w)); h = Math.max(0.3, snapCad(h));
    if (k === 'rect' || k === 'ellipse') { p.w = w; p.h = h; }
    else if (k === 'capsule') { if (h > w) { p.w = h; p.h = w; p.rot = 90; } else { p.w = w; p.h = h; } }
    else if (k === 'ring') { p.r = Math.max(0.3, R); p.t = snapCad(Math.min(primVal({ k, x, y }, 't'), p.r * 0.45)); }
    else if (k === 'arcband') { p.r = Math.max(0.5, snapCad(R - 0.3)); }
    else p.r = Math.max(0.3, R);
    return { prim: p };
  }
  /* the Shapes palette's piece: as made at a point, or stretched to fill the box from a to b (Shift: evenly) */
  presetFrom(a: Pt, b: Pt, even: boolean): CadNode {
    const pr = PRESETS[this.preset!];
    const mid: Pt = [snapCad((a[0] + b[0]) / 2), snapCad((a[1] + b[1]) / 2)];
    const n = pr.make(mid[0], mid[1]);
    const bx = nodeBox(n, this.ctx());
    if (!bx || dist(a, b) < 0.5) return n;
    let sx = Math.abs(b[0] - a[0]) / Math.max(0.05, bx.x1 - bx.x0), sy = Math.abs(b[1] - a[1]) / Math.max(0.05, bx.y1 - bx.y0);
    if (even) sx = sy = Math.max(sx, sy);
    sx = Math.max(0.1, sx); sy = Math.max(0.1, sy);
    return transformNode(n, scaleAbout((bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2, Math.round(sx * 1000) / 1000, Math.round(sy * 1000) / 1000));
  }
  primAt(at: Pt, w?: number, h?: number): CadNode {
    if (this.preset) {
      const n = PRESETS[this.preset].make(at[0], at[1]);
      const b = w !== undefined ? nodeBox(n, this.ctx()) : null;
      return b ? transformNode(n, scaleAbout(at[0], at[1], w! / Math.max(0.05, b.x1 - b.x0), (h ?? w!) / Math.max(0.05, b.y1 - b.y0))) : n;
    }
    const p: Prim = { k: this.prim, x: at[0], y: at[1] };
    if (w !== undefined) {
      if (this.prim === 'rect' || this.prim === 'ellipse' || this.prim === 'capsule') { p.w = w; p.h = h ?? w; }
      else p.r = snapCad(w / 2);
    }
    return { prim: p };
  }
  private pickCorner(at: Pt) {
    const pc = this.pickCorners!, ed = this.sel[0] ? E.getAt(this.list(), this.sel[0]) : undefined;
    if (!ed || !ed.mods?.[pc.mod] || ed.mods[pc.mod].k !== 'fillet') { this.pickCorners = null; return this.changed(); }
    const corners = this.cornersOf(ed, pc.mod);
    const k = corners.findIndex((q) => dist(q, at) < this.px(10));
    if (k < 0) return;
    const f = ed.mods[pc.mod] as Extract<Mod, { k: 'fillet' }>;
    const per = (f.per ?? []).filter(([i]) => i !== k);
    if (per.length === (f.per ?? []).length) per.push([k, snapCad(pc.r)]);
    const mods = ed.mods.slice();
    mods[pc.mod] = per.length ? { ...f, per } : { k: 'fillet', r: f.r };
    this.apply(E.setAt(this.list(), this.sel[0], { ...ed, mods }));
    this.changed();
  }
  /* starts or ends picking corners for a fillet's own radii */
  pick(pc: { mod: number; r: number } | null) {
    if (this.mode !== 'select') this.setMode('select');
    this.pickCorners = pc;
    this.changed();
  }
  /* a node's sharp corners as its fillet at index mi sees them */
  cornersOf(n: CadNode, mi: number): Pt[] {
    return cornerPoints(nodeGeo({ ...n, mods: (n.mods ?? []).slice(0, mi) }, this.ctx()));
  }

  /* ---------- keys ---------- */
  onKey(e: KeyboardEvent): boolean {
    const k = e.key, mod = e.metaKey || e.ctrlKey, lk = k.toLowerCase();
    /* Alt with a letter is the editor's (Alt+V the View panel, Alt+S solo) */
    if (e.altKey && !mod && /^Key[A-Z]$/.test(e.code)) return false;
    const list = this.list();
    /* typed dimensions: while drawing with the pen, or with a primitive picked */
    const typing = (this.mode === 'pen' && this.anchors.length > 0) || this.mode === 'prim';
    if (typing && !mod && (/^[0-9.,<@]$/.test(k) || (k === '-' && this.typed) || (lk === 'x' && this.mode === 'prim' && this.typed))) {
      this.typed += k;
      this.host.redraw();
      return true;
    }
    if (k === 'Backspace' && this.typed) { this.typed = this.typed.slice(0, -1); this.host.redraw(); return true; }
    if (k === 'Enter') {
      if (this.typed && this.mode === 'pen' && this.anchors.length) {
        const last = this.anchors[this.anchors.length - 1].p;
        const p = E.typedPoint(this.typed, last, this.hover ?? [last[0] + 1, last[1]]);
        if (!p) { this.host.say('Type a length, or length,angle (90 is up), or @x,y.', true); this.typed = ''; return true; }
        this.placeAnchor(p);
        return true;
      }
      if (this.typed && this.mode === 'prim') {
        const m = /^(\d*\.?\d+)\s*(?:[x\u00d7,]\s*(\d*\.?\d+))?$/.exec(this.typed.trim());
        this.typed = '';
        if (!m) { this.host.say('Type a size: 4, or 4x2.', true); return true; }
        const at = this.hover ? this.snap(this.hover, { shiftKey: false }) : this.host.center();
        this.add(this.primAt(at, Number(m[1]), m[2] ? Number(m[2]) : undefined));
        return true;
      }
      if (this.mode === 'pen' && this.anchors.length >= 2) { this.finishPen(false); return true; }
      if (this.mode === 'curve' && this.anchors.length >= 2) { this.finishCurve(false); return true; }
      if (this.mode === 'node') { this.setMode('select'); return true; }
    }
    if (k === 'Escape') {
      if (this.typed) { this.typed = ''; this.host.redraw(); return true; }
      if (this.pickCorners) { this.pickCorners = null; this.changed(); return true; }
      if (this.anchors.length) { this.anchors.length >= 2 ? (this.mode === 'curve' ? this.finishCurve(false) : this.finishPen(false)) : this.cancel(); return true; }
      if (this.sheet) { this.openSheet(null); return true; }
      if (this.mode !== 'select') { this.setMode('select'); return true; }
      if (this.scope.length) { this.leave(); return true; }
      if (this.sel.length) { this.select([]); return true; }
      return false;
    }
    if (k === 'Backspace' && this.anchors.length) { this.anchors.pop(); if (this.mode === 'pen') this.segs.pop(); this.host.redraw(); return true; }
    if ((k === 'Delete' || k === 'Backspace') && this.mode === 'node' && this.nodeSel) {
      const ed = this.editNode();
      if (ed) {
        const subs = ed.subs.slice();
        const s = E.dropAnchor(subs[this.nodeSel.si], this.nodeSel.ai);
        if (!s) { this.host.say('A path needs more points than that.', true); return true; }
        subs[this.nodeSel.si] = s;
        this.nodeSel = null;
        this.apply(E.setAt(list, ed.path, E.withSubs(ed.node, subs)));
      }
      return true;
    }
    if ((k === 'Delete' || k === 'Backspace') && this.sel.length) { this.remove(); return true; }
    if (mod && lk === 'g') { e.shiftKey ? this.ungroup() : this.groupSel(); return true; }
    if (mod && lk === 'd') { this.duplicate(); return true; }
    if (mod && lk === 'c' && this.sel.length) { this.copySel(); return true; }
    if (mod && lk === 'x' && this.sel.length) { this.copySel(); this.remove(); return true; }
    if (mod && lk === 'v' && this.readClip()) { this.paste(); return true; }
    if (mod && lk === 'a') {
      const kids = this.scope.length ? E.getAt(list, this.scope)?.kids ?? [] : list;
      this.select(kids.map((_, i) => [...this.scope, i]).filter((p) => !E.getAt(list, p)?.lock));
      return true;
    }
    if (mod) return false;
    if (k.startsWith('Arrow') && this.sel.length) {
      const st = (this.step || 0.25) * (e.shiftKey ? 4 : 1);
      const dx = k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0, dy = k === 'ArrowUp' ? -st : k === 'ArrowDown' ? st : 0;
      const orig = list;
      this.xf(orig, translate(dx, dy), 'cad-nudge');
      this.settle(orig, 'cad-nudge');
      return true;
    }
    if (e.shiftKey && this.sel.length >= 2 && 'usix'.includes(lk) && lk.length === 1) { this.bool(({ u: 'union', s: 'sub', i: 'and', x: 'xor' } as const)[lk as 'u']); return true; }
    if (e.shiftKey && this.sel.length && (lk === 'h' || lk === 'v')) { this.flip(lk === 'h' ? 'x' : 'y'); return true; }
    if (e.shiftKey) return false;
    if (lk === 'a' && this.mode === 'pen' && this.anchors.length) { this.arcs = !this.arcs; this.changed(); return true; }
    if (lk === 'p' && this.mode === 'pen' && !this.anchors.length) { this.setMode('curve'); return true; }
    const modes: Record<string, () => void> = {
      v: () => this.setMode('select'), a: () => this.setMode('node'), p: () => this.setMode('pen'), f: () => this.setMode('free'),
      u: () => (this.preset ? this.setMode('prim', undefined, this.preset) : this.setMode('prim', this.prim)),
      r: () => this.setMode('prim', 'rect'), o: () => this.setMode('prim', 'ellipse'), q: () => this.setMode('measure'), m: () => this.setMode('measure'),
      t: () => this.openSheet(this.sheet === 'text' ? null : 'text'),
      c: () => this.setMode('crop'), k: () => this.setMode('knife'),
      '[': () => this.reorder(-1), ']': () => this.reorder(1),
    };
    if (modes[lk]) { modes[lk](); return true; }
    return false;
  }

  /* ---------- commands (panel and keys) ---------- */
  remove() {
    const paths = this.sel.slice().sort((a, b) => (a.length === b.length ? b[b.length - 1] - a[a.length - 1] : b.length - a.length));
    let list = this.list();
    for (const p of paths) if (!E.getAt(list, p)?.lock) list = E.setAt(list, p, null);
    if (this.scope.length && !E.getAt(list, this.scope)) this.scope = [];
    this.setList(list);
    this.select([]);
  }
  duplicate() {
    const list = this.list();
    const copies = this.sel.map((p) => E.getAt(list, p)).filter((n): n is CadNode => !!n).map((n) => E.moved(n, 1, 1));
    if (!copies.length) return;
    this.paste(0, copies);
  }
  /* copies the picked shapes (to this device too, so they paste into another map) */
  copySel() {
    const list = this.list();
    this.clip = this.sel.map((p) => E.getAt(list, p)!).filter(Boolean);
    try { localStorage.setItem(CLIP_KEY, JSON.stringify(this.clip)); } catch { /* too big: this map only */ }
    this.host.say(`Copied ${this.clip.length} ${this.clip.length === 1 ? 'shape' : 'shapes'}. Ctrl+V pastes, here or in another map.`);
  }
  readClip(): CadNode[] | null {
    try {
      const v = JSON.parse(localStorage.getItem(CLIP_KEY) || 'null');
      if (Array.isArray(v) && v.length && v.every((n) => n && typeof n === 'object')) return v as CadNode[];
    } catch { /* this tab's copy */ }
    return this.clip;
  }
  paste(off = 1, nodes?: CadNode[]) {
    const clip = nodes ?? this.readClip();
    if (!clip?.length) return;
    const list = this.list();
    if (this.scope.length) {
      const g = E.getAt(list, this.scope)!;
      const kids = [...(g.kids ?? []), ...clip.map((n) => E.moved(n, off, off))];
      if (this.apply(E.setAt(list, this.scope, { ...g, kids }))) this.select(clip.map((_, i) => [...this.scope, (g.kids?.length ?? 0) + i]));
      return;
    }
    if (list.length + clip.length > 100) return this.host.say('A map can have 100 drawn walls at most.', true);
    const add = clip.map((n) => E.moved(n, off, off));
    if (this.apply([...list, ...add])) {
      this.select(add.map((_, i) => [list.length + i]));
      if (!nodes) { this.clip = add; try { localStorage.setItem(CLIP_KEY, JSON.stringify(add)); } catch { /* best effort */ } }
    }
  }
  /* ---------- round 2: free transform, crop, knife, same size, stamps ---------- */
  signedIn() { return !!this.host.signedIn?.(); }
  hostCenter(): Pt { return this.host.center(); }
  hostList() { return this.list(); }
  say(text: string, err?: boolean) { this.host.say(text, err); }
  /* the picked shapes through m */
  transformSel(m: Affine, label?: string, group?: string) {
    const orig = this.list();
    const g = group ?? this.group('xf');
    this.xf(orig, m, g);
    if (this.settle(orig, g) && label) this.host.say(label);
  }
  flip(axis: 'x' | 'y') {
    const b = this.selBox();
    if (!b) return;
    const c = this.pivot ?? [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    this.transformSel(axis === 'x' ? scaleAbout(c[0], c[1], -1, 1) : scaleAbout(c[0], c[1], 1, -1));
  }
  /* the picked shapes' box set: left, top, width, height (any left out stay) */
  setBox(o: { x?: number; y?: number; w?: number; h?: number }, keepAspect = false, group?: string) {
    const b = this.selBox();
    if (!b) return;
    const W = b.x1 - b.x0, H = b.y1 - b.y0;
    let sx = o.w !== undefined && W > 1e-6 ? Math.max(0.05, o.w) / W : 1, sy = o.h !== undefined && H > 1e-6 ? Math.max(0.05, o.h) / H : 1;
    if (keepAspect) { if (o.w !== undefined) sy = sx; else if (o.h !== undefined) sx = sy; }
    const nx = o.x ?? b.x0, ny = o.y ?? b.y0;
    /* scale about the top left, then move it to the new top left */
    const m = scaleAbout(b.x0, b.y0, sx, sy);
    this.transformSel([m[0], m[1], m[2], m[3], m[4] + snapCad(nx - b.x0), m[5] + snapCad(ny - b.y0)], undefined, group);
  }
  turnSel(deg: number) {
    const b = this.selBox();
    if (!b || !deg) return;
    const c = this.pivot ?? [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    this.transformSel(rotateAbout(c[0], c[1], deg));
  }
  /* shear by deg: across (x, along the top and bottom) or down (y, along the sides), about the box's middle */
  skewSel(axis: 'x' | 'y', deg: number) {
    const b = this.selBox();
    if (!b || !deg) return;
    const k = Math.tan((Math.max(-75, Math.min(75, deg)) * Math.PI) / 180), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    this.transformSel(axis === 'x' ? [1, 0, k, 1, -k * cy, 0] : [1, k, 0, 1, 0, -k * cx]);
  }
  sameSize(how: 'w' | 'h' | 'both') {
    if (this.sel.length < 2) return this.host.say('Pick two or more shapes: the first picked sets the size.', true);
    this.apply(E.sameSize(this.list(), this.sel, how, this.ctx()));
  }
  /* clip to the frontmost picked shape (kept live; Bake makes it for good) */
  clipSel() {
    const r = E.clipWith(this.list(), this.sel);
    if (typeof r === 'string') return this.host.say(r, true);
    if (this.apply(r.list)) { this.select([r.path]); this.host.say('Clipped to the front shape. It stays live: Bake makes it for good.'); }
  }
  /* the crop tool: the picked shapes (or every shape the box touches) clipped to a box */
  cropTo(b: Box) {
    const list = this.list(), ctx = this.ctx();
    const base = this.scope.length ? E.getAt(list, this.scope)?.kids ?? [] : list;
    let paths = this.sel.slice();
    if (!paths.length) {
      base.forEach((n, i) => {
        const nb = n.lock || n.hide ? null : nodeBox(n, ctx);
        if (nb && nb.x0 < b.x1 && nb.x1 > b.x0 && nb.y0 < b.y1 && nb.y1 > b.y0) paths.push([...this.scope, i]);
      });
    }
    paths = paths.filter((p) => !E.getAt(list, p)?.lock);
    if (!paths.length) return this.host.say('Drag the crop box over a shape.', true);
    const mask: CadNode = { prim: { k: 'rect', x: snapCad((b.x0 + b.x1) / 2), y: snapCad((b.y0 + b.y1) / 2), w: snapCad(b.x1 - b.x0), h: snapCad(b.y1 - b.y0) }, name: 'Crop' };
    const r = E.clipWith(list, paths, mask);
    if (typeof r === 'string') return this.host.say(r, true);
    if (this.apply(r.list)) { this.select([r.path]); this.host.say('Cropped. It stays live: edit the crop inside, or Bake it.'); }
  }
  /* the knife: the picked shapes (or every shape it crosses) cut in two along the line */
  knifeAt(a: Pt, b: Pt) {
    const list = this.list();
    const base = this.scope.length ? E.getAt(list, this.scope)?.kids ?? [] : list;
    const paths = this.sel.length ? this.sel : base.map((_, i) => [...this.scope, i]).filter((p) => !E.getAt(list, p)?.hide);
    const r = E.knife(list, paths, a, b, this.ctx());
    if (typeof r === 'string') return this.host.say(r, true);
    if (r.list.length > 100) return this.host.say('A map can have 100 drawn walls at most.', true);
    if (this.apply(r.list)) { this.select(r.paths); this.host.say(`Cut in two: ${r.paths.length} shapes.`); }
  }
  /* My shapes: the picked shapes kept as a shape stamp */
  async saveStamp(name: string): Promise<StampItem | string> {
    const list = this.list();
    const nodes = this.sel.map((p) => E.getAt(list, p)).filter((n): n is CadNode => !!n);
    if (!nodes.length) return 'Pick the shapes to keep first.';
    const st = E.asStamp(nodes, this.ctx());
    if (!st) return 'Nothing to keep.';
    return saveShapeStamp(!!this.host.signedIn?.(), name, st.cad, st.w, st.h);
  }
  placeStamp(s: StampItem) {
    const cad = (s.clip as unknown as { cad?: CadNode[] }).cad;
    if (!cad?.length) return;
    this.add(E.fromStamp(cad, this.host.center(), this.ctx(), s.name));
  }
  bool(op: BoolOp) {
    const r = E.wrap(this.list(), this.sel, op);
    if (typeof r === 'string') return this.host.say(r, true);
    if (this.apply(r.list)) this.select([r.path]);
  }
  groupSel() {
    if (this.sel.length < 2) return this.host.say('Pick two or more shapes to group.', true);
    const r = E.wrap(this.list(), this.sel);
    if (typeof r === 'string') return this.host.say(r, true);
    /* named, so the shapes list tells groups apart */
    let k = 0;
    E.walk(r.list, (n) => { if (n.kids && !n.op) k++; });
    const g = E.getAt(r.list, r.path)!;
    if (this.apply(E.setAt(r.list, r.path, { ...g, name: `Group ${k}` }))) this.select([r.path]);
  }
  ungroup() {
    const p = this.sel[0];
    if (!p || this.sel.length !== 1) return;
    const r = E.unwrap(this.list(), p);
    if (typeof r === 'string') return this.host.say(r, true);
    if (this.apply(r.list)) this.select(r.paths);
  }
  bake() {
    const p = this.sel[0], n = p ? E.getAt(this.list(), p) : undefined;
    if (!n) return;
    if (this.apply(E.setAt(this.list(), p, bake(n, this.ctx())))) this.host.say('Baked into a plain path.');
  }
  toPath() {
    const p = this.sel[0], n = p ? E.getAt(this.list(), p) : undefined;
    if (!n) return;
    const o = n.prim ? primToPathNode(n) : E.asPath(n);
    /* text becomes plain walls: no longer rebuilt from its words */
    if (o.text) { const c = { ...o }; delete c.text; return void this.apply(E.setAt(this.list(), p, c)); }
    this.apply(E.setAt(this.list(), p, o));
  }
  reorder(dir: -1 | 1) {
    const p = this.sel[0];
    if (!p || this.sel.length !== 1) return;
    const r = E.reorder(this.list(), p, dir);
    if (this.apply(r.list)) this.select([r.path]);
  }
  alignSel(how: E.Align) { this.apply(E.align(this.list(), this.sel, how, this.ctx())); }
  distSel(axis: 'x' | 'y') { this.apply(E.distribute(this.list(), this.sel, axis, this.ctx())); }
  /* a node changed from the panel */
  update(p: E.NodePath, n: CadNode, group?: string) { return this.apply(E.setAt(this.list(), p, n), group); }
  importSvg(text: string, width: number): boolean {
    const r = importSvg(text, this.host.center(), width, this.ctx());
    if (typeof r === 'string') { this.host.say(r, true); return false; }
    return this.add(r);
  }
  /* text in a font (cadText.ts): put down at the view's middle, or rebuilt in place of the text shape at `path` */
  async putText(spec: TextSpec, path?: E.NodePath, where?: Pt): Promise<boolean> {
    let data;
    try { data = await loadFont(spec.f); } catch (e) { this.host.say((e as Error).message || 'That font didn’t load.', true); return false; }
    const old = path ? E.getAt(this.list(), path) : undefined;
    const b = old ? nodeBox(old, this.ctx()) : null;
    const at: Pt = b ? [snapCad((b.x0 + b.x1) / 2), snapCad((b.y0 + b.y1) / 2)] : where ?? this.host.center();
    /* (a rebuild keeps the turn, stretch or flip the old one had: built level, given it, then centred where it was) */
    const m = old?.text?.m;
    const { m: _m, ...plain } = spec;
    let r = buildText(plain, data, m ? [0, 0] : at, this.ctx());
    if (typeof r === 'string') { this.host.say(r, true); return false; }
    if (m) {
      const t0 = transformNode(r, [m[0], m[1], m[2], m[3], 0, 0]);
      const nb = nodeBox(t0, this.ctx());
      r = { ...transformNode(t0, translate(nb ? snapCad(at[0] - (nb.x0 + nb.x1) / 2) : at[0], nb ? snapCad(at[1] - (nb.y0 + nb.y1) / 2) : at[1])), text: { ...plain, m } };
    }
    if (path && old) {
      const keep: CadNode = { ...r };
      for (const k of ['mat', 'style', 'deadly', 'ghost', 'name'] as const) if (old[k] !== undefined && !(k === 'name' && old.name?.startsWith('Text: '))) (keep as Record<string, unknown>)[k] = old[k];
      return this.update(path, keep, `cad-text-${path.join('.')}`);
    }
    return this.add(r);
  }
  }

/* a text shape given a turn, stretch or flip: its text keeps it (CadNode.text.m), so a rebuild keeps it too */
function textXf(out: CadNode, n: CadNode, m: Affine): CadNode {
  if (!n.text || !out.text) return out;
  const o = n.text.m ?? [1, 0, 0, 1];
  const q = [m[0] * o[0] + m[2] * o[1], m[1] * o[0] + m[3] * o[1], m[0] * o[2] + m[2] * o[3], m[1] * o[2] + m[3] * o[3]].map((v) => Math.round(v * 1e4) / 1e4) as [number, number, number, number];
  const text = { ...out.text };
  if (q[0] === 1 && q[1] === 0 && q[2] === 0 && q[3] === 1) delete text.m;
  else text.m = q;
  return { ...out, text };
}

/* ---------- small geometry for hit tests ---------- */
function insideFlat(f: FlatWall, p: Pt) {
  let inside = false;
  for (const r of [f.pts, ...(f.holes ?? [])]) for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
    const pa = r[a], pb = r[b];
    if (pa[1] > p[1] !== pb[1] > p[1] && p[0] < ((pb[0] - pa[0]) * (p[1] - pa[1])) / (pb[1] - pa[1]) + pa[0]) inside = !inside;
  }
  return inside;
}
function nearFlat(f: FlatWall, p: Pt, near: number) {
  for (const r of f.closed ? [f.pts, ...(f.holes ?? [])] : [f.pts]) if (nearOn(f.closed ? [...r, r[0]] : r, p, near) !== null) return true;
  return false;
}
/* where along a polyline (0..1) a point is within `near` of it, or null */
function nearOn(pts: Pt[], p: Pt, near: number): number | null {
  let best = near, at: number | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
    if (d <= best) { best = d; at = (i + t) / (pts.length - 1); }
  }
  return at;
}

/* ---------- the overlay ---------- */
/* narrow gaps per list of shapes (while dragging, the last ones found: not worked out every frame) */
const gapCache = new WeakMap<object, { x: number; y: number; gap: number }[]>();
let lastGaps: { x: number; y: number; gap: number }[] = [];
/* the tool's marks over the map, in tile units (px: one screen pixel) */
export function drawCadOverlay(g: CanvasRenderingContext2D, px: number, def: MapDef, t: CadTool) {
  const ctx = ctxOf(def), list = def.drawn ?? [];
  g.save();
  g.setLineDash([]);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const ring = (pts: Pt[], closed: boolean) => {
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    if (closed) g.closePath();
  };
  const outline = (n: CadNode, color: string, w: number, dash?: number[]) => {
    g.strokeStyle = color;
    g.lineWidth = w * px;
    g.setLineDash(dash ? dash.map((d) => d * px) : []);
    g.beginPath();
    for (const f of resolveNode(n, ctx)) for (const r of f.closed ? [f.pts, ...(f.holes ?? [])] : [f.pts]) ring(r, !!f.closed);
    g.stroke();
    g.setLineDash([]);
  };
  const dot = (p: Pt, r: number, fill: string, stroke = '#1b1400', square = false) => {
    g.fillStyle = fill;
    g.strokeStyle = stroke;
    g.lineWidth = 1.3 * px;
    g.beginPath();
    if (square) g.rect(p[0] - r * px, p[1] - r * px, 2 * r * px, 2 * r * px);
    else g.arc(p[0], p[1], r * px, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  };
  const label = (p: Pt, text: string, color = '#ffe27a') => {
    g.save();
    g.font = `${12 * px}px Inter, system-ui, sans-serif`;
    const w = g.measureText(text).width;
    g.fillStyle = 'rgba(8,11,22,0.86)';
    g.beginPath();
    g.roundRect(p[0] + 10 * px, p[1] - 9 * px, w + 10 * px, 18 * px, 5 * px);
    g.fill();
    g.fillStyle = color;
    g.textBaseline = 'middle';
    g.fillText(text, p[0] + 15 * px, p[1]);
    g.restore();
  };
  /* the Text sheet's words at the pointer, where a click would put them */
  if (t.sheet === 'text' && t.textGhost && t.hover && !t.drag) {
    const at = t.snap(t.hover, { shiftKey: false });
    g.save();
    g.translate(at[0], at[1]);
    g.fillStyle = 'rgba(160,190,255,0.35)';
    g.beginPath();
    for (const f of resolveNode(t.textGhost.node, ctx)) if (f.closed) for (const r of [f.pts, ...(f.holes ?? [])]) ring(r, true);
    g.fill('evenodd');
    outline(t.textGhost.node, 'rgba(255,255,255,0.75)', 1, [4, 3]);
    g.restore();
  }
  /* inside a group: its shapes, each its own outline (a cutter shows where it cuts) */
  if (t.scope.length) {
    const grp = E.getAt(list, t.scope);
    outline(grp ?? {}, 'rgba(160,190,255,0.5)', 1.5, [6, 4]);
    for (const k of grp?.kids ?? []) outline(k, 'rgba(160,220,255,0.85)', 1.2, [3, 3]);
  }
  /* hidden shapes: a faint dashed outline, so you know they're there */
  list.forEach((n) => { if (n.hide) outline(n, 'rgba(255,255,255,0.25)', 1, [2, 4]); });
  /* narrow gaps a ball could wedge in */
  if (list.length) {
    let gaps = gapCache.get(list) ?? (t.drag ? lastGaps : undefined);
    if (!gaps) {
      const solid = (x: number, y: number) => { const c = def.tiles[y]?.[x]; return c === undefined || '#=~&$'.includes(c); };
      const flats = list.flatMap((n, i) => (n.hide ? [] : resolveNode(n, ctx, i)));
      gaps = narrowGaps(flats, solid, 20);
      gapCache.set(list, gaps);
    }
    lastGaps = gaps;
    for (const q of gaps) {
      g.strokeStyle = 'rgba(255,120,90,0.95)';
      g.lineWidth = 1.5 * px;
      g.setLineDash([3 * px, 2 * px]);
      g.beginPath();
      g.arc(q.x, q.y, Math.max(0.2, q.gap / 2 + 0.1), 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
  }
  /* the selection */
  for (const p of t.sel) {
    const n = E.getAt(list, p);
    if (n) outline(n, 'rgba(255,226,122,0.95)', 2.2);
  }
  if (t.mode === 'select' && t.sel.length) {
    const hs = t.handles(), b = t.selBox();
    if (hs && b) {
      g.strokeStyle = 'rgba(255,226,122,0.75)';
      g.lineWidth = px;
      g.setLineDash([5 * px, 3 * px]);
      g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      g.setLineDash([]);
      g.beginPath();
      g.moveTo((b.x0 + b.x1) / 2, b.y0);
      g.lineTo(hs.rot[0], hs.rot[1]);
      g.stroke();
      for (const q of hs.pts) dot(q, 4, '#ffffff', '#3a2f00', true);
      dot(hs.rot, 5, '#7ce3ff', '#03303a');
      /* the pivot: a crosshair */
      g.strokeStyle = '#ff9ad5';
      g.lineWidth = 1.5 * px;
      g.beginPath();
      g.arc(hs.pivot[0], hs.pivot[1], 5 * px, 0, Math.PI * 2);
      g.moveTo(hs.pivot[0] - 9 * px, hs.pivot[1]); g.lineTo(hs.pivot[0] + 9 * px, hs.pivot[1]);
      g.moveTo(hs.pivot[0], hs.pivot[1] - 9 * px); g.lineTo(hs.pivot[0], hs.pivot[1] + 9 * px);
      g.stroke();
      if (t.drag?.k === 'rotate') label(hs.pivot, `${t.drag.deg}°`);
      if (t.drag?.k === 'skew') label([b.x1, b.y1], `skew ${t.drag.deg}°`);
      if (t.drag?.k === 'scale' || t.drag?.k === 'move') label([b.x1, b.y1], `${(b.x1 - b.x0).toFixed(2)} × ${(b.y1 - b.y0).toFixed(2)}`);
      /* corner radius handles: a small ring just inside each corner (gold while dragged) */
      const cs = t.drag?.k === 'move' ? null : t.cornerHandles();
      if (cs) {
        cs.pos.forEach((q, i) => {
          const on = t.drag?.k === 'corner' && (t.drag.all || t.drag.i === i);
          g.fillStyle = on ? '#ffd23f' : 'rgba(12,16,30,0.9)';
          g.strokeStyle = on ? '#3a2f00' : '#ffffff';
          g.lineWidth = 1.4 * px;
          g.beginPath();
          g.arc(q[0], q[1], 3.6 * px, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        });
        if (t.drag?.k === 'corner') {
          const d = t.drag, c = cs.info[d.i];
          const clamped = c && c.got < d.r - 1e-3;
          label(cs.pos[d.i] ?? c.p, `${d.all ? 'all corners ' : ''}r ${d.r.toFixed(2)}${clamped ? `  (max ${c.got.toFixed(2)})` : ''}`, clamped ? '#ffb38a' : '#ffe27a');
        }
      }
    }
  }
  /* smart guides: where the dragged shapes line up */
  if (t.guides.length) {
    g.strokeStyle = '#ff5ad1';
    g.lineWidth = 1.2 * px;
    g.setLineDash([4 * px, 3 * px]);
    g.beginPath();
    for (const gd of t.guides) {
      if (gd.x !== undefined) { g.moveTo(gd.x, gd.from - 0.5); g.lineTo(gd.x, gd.to + 0.5); }
      else if (gd.y !== undefined) { g.moveTo(gd.from - 0.5, gd.y); g.lineTo(gd.to + 0.5, gd.y); }
    }
    g.stroke();
    g.setLineDash([]);
  }
  /* the crop box and the knife */
  if (t.drag?.k === 'crop') {
    const d = t.drag, x0 = Math.min(d.start[0], d.at[0]), y0 = Math.min(d.start[1], d.at[1]), w = Math.abs(d.at[0] - d.start[0]), h = Math.abs(d.at[1] - d.start[1]);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.rect(0, 0, ctx.w, ctx.h);
    g.rect(x0 + w, y0, -w, h);
    g.fill('evenodd');
    g.strokeStyle = '#ffd23f';
    g.lineWidth = 1.6 * px;
    g.setLineDash([6 * px, 4 * px]);
    g.strokeRect(x0, y0, w, h);
    g.setLineDash([]);
    label([x0 + w, y0 + h], `crop ${w.toFixed(2)} × ${h.toFixed(2)}`);
  }
  if (t.drag?.k === 'knife') {
    const d = t.drag;
    g.strokeStyle = '#ff6b6b';
    g.lineWidth = 2 * px;
    g.setLineDash([7 * px, 4 * px]);
    g.beginPath(); g.moveTo(d.a[0], d.a[1]); g.lineTo(d.b[0], d.b[1]); g.stroke();
    g.setLineDash([]);
    dot(d.a, 3.5, '#ff6b6b'); dot(d.b, 3.5, '#ff6b6b');
  }
  /* node editing: anchors (squares: corners, circles: smooth), handles, arc middles */
  if (t.mode === 'node' && t.sel.length === 1) {
    const n = E.getAt(list, t.sel[0]);
    if (n?.path) {
      const subs = E.parsePath(n.path, n.nt, n.em);
      for (const ss of t.segSel ? [t.segSel, ...t.segMore] : []) {
        const s = subs[ss.si];
        if (s?.seg[ss.i]) { g.strokeStyle = '#7ce3ff'; g.lineWidth = 4 * px; g.beginPath(); ring(E.segPoints(s, ss.i), false); g.stroke(); }
      }
      for (const [si, ai, which, h] of t.visibleHandles(subs)) {
        const a = subs[si].a[ai];
        const hot = t.hot?.si === si && t.hot.ai === ai && t.hot.which === which;
        g.strokeStyle = 'rgba(124,227,255,0.9)';
        g.lineWidth = 1 * px;
        g.beginPath(); g.moveTo(a.p[0], a.p[1]); g.lineTo(h[0], h[1]); g.stroke();
        dot(h, hot ? 5.5 : 4, hot ? '#ffffff' : '#7ce3ff', '#03303a');
      }
      subs.forEach((s, si) => {
        s.seg.forEach((sg, i) => {
          if (sg.k !== 'A') return;
          const m = E.arcMid(s.a[i].p, s.a[(i + 1) % s.a.length].p, sg.b);
          dot(m, 3.5, '#b48cff', '#1d0a3a');
        });
        s.a.forEach((a, ai) => {
          const on = t.nodeSel?.si === si && t.nodeSel.ai === ai;
          const hot = t.hot?.si === si && t.hot.ai === ai && !t.hot.which;
          /* points are squares (smooth ones hollow-centred), the picked one gold */
          dot(a.p, on || hot ? 5.5 : 4.5, on ? '#ffe27a' : hot ? '#dff6ff' : '#ffffff', '#3a2f00', true);
          if (a.t !== 'c' && !on) dot(a.p, 1.6, '#3a2f00', '#3a2f00', true);
        });
      });
    }
  }
  /* corners to pick for a fillet: picked ones gold */
  if (t.pickCorners && t.sel[0]) {
    const n = E.getAt(list, t.sel[0]);
    const f = n?.mods?.[t.pickCorners.mod];
    if (n && f?.k === 'fillet') {
      const picked = new Map((f.per ?? []).map(([i, r]) => [i, r]));
      t.cornersOf(n, t.pickCorners.mod).forEach((q, i) => {
        dot(q, picked.has(i) ? 6 : 4.5, picked.has(i) ? '#ffd23f' : 'rgba(255,255,255,0.85)', '#3a2f00');
        if (picked.has(i)) label(q, `r ${picked.get(i)}`);
      });
    }
  }
  /* the pen: what's placed so far, and the next segment to the pointer */
  if (t.mode === 'pen' && t.anchors.length) {
    const segs = t.segs.slice();
    const hv = t.hover;
    const a = t.anchors.slice();
    if (hv && !t.drag) {
      const last = a[a.length - 1];
      if (t.arcs) {
        const prev = a[a.length - 2];
        const tg: Pt = last.hi ? [last.p[0] - last.hi[0], last.p[1] - last.hi[1]] : prev ? [last.p[0] - prev.p[0], last.p[1] - prev.p[1]] : [0, 0];
        segs.push({ k: 'A', b: tg[0] || tg[1] ? E.tangentBulge(last.p, hv, tg[0], tg[1]) : 0.4142 });
      } else segs.push(last.ho ? { k: 'C' } : { k: 'L' });
      a.push({ p: hv, t: 'c' });
    }
    for (let i = 0; i < segs.length; i++) if (segs[i].k === 'L' && (a[i].ho || a[i + 1]?.hi)) segs[i] = { k: 'C' };
    const sub: E.Sub = { a, seg: segs, closed: false, em: [] };
    g.strokeStyle = 'rgba(124,227,139,0.95)';
    g.lineWidth = 2.5 * px;
    g.beginPath();
    for (let i = 0; i < segs.length; i++) ring(E.segPoints(sub, i), false);
    g.stroke();
    for (const an of t.anchors) {
      if (an.hi) { g.strokeStyle = 'rgba(124,227,255,0.9)'; g.lineWidth = px; g.beginPath(); g.moveTo(an.p[0], an.p[1]); g.lineTo(an.hi[0], an.hi[1]); g.stroke(); dot(an.hi, 3, '#7ce3ff'); }
      if (an.ho) { g.strokeStyle = 'rgba(124,227,255,0.9)'; g.lineWidth = px; g.beginPath(); g.moveTo(an.p[0], an.p[1]); g.lineTo(an.ho[0], an.ho[1]); g.stroke(); dot(an.ho, 3, '#7ce3ff'); }
    }
    /* points are squares; the first grows when the pointer is on it (a click there closes the path) */
    const closing = !!t.hover && t.anchors.length >= 2 && Math.hypot(t.hover[0] - t.anchors[0].p[0], t.hover[1] - t.anchors[0].p[1]) < 10 * px;
    t.anchors.forEach((an, i) => dot(an.p, i === 0 && closing ? 7 : 4.5, i === 0 ? '#7ce38b' : '#ffffff', '#103a14', true));
    if (hv && t.anchors.length) {
      const last = t.anchors[t.anchors.length - 1].p;
      const len = dist(last, hv), ang = (-datan2(hv[1] - last[1], hv[0] - last[0]) * 180) / Math.PI;
      label(hv, `${t.typed ? `${t.typed}▏` : `${len.toFixed(2)} at ${Math.round(ang)}°`}${t.arcs ? '  arc' : ''}`);
    }
  }
  /* the curvature pen: the smooth curve through its points, on to the pointer */
  if (t.mode === 'curve' && t.anchors.length) {
    const pts = t.anchors.map((a) => a.p);
    const live = t.hover && !t.drag ? [...pts, t.hover] : pts;
    if (live.length >= 2) {
      g.strokeStyle = 'rgba(124,227,139,0.95)';
      g.lineWidth = 2.5 * px;
      g.beginPath();
      for (const sb of flattenPath(curveThrough(live, false))) ring(sb.pts, false);
      g.stroke();
    }
    pts.forEach((p, i) => dot(p, i === 0 && pts.length >= 3 ? 6 : 4, i === 0 ? '#7ce38b' : '#ffffff', '#103a14', false));
  }
  if (t.mode === 'prim') {
    if (t.preview) outline(t.preview, 'rgba(124,227,139,0.95)', 2.2);
    if (t.typed && t.hover) label(t.hover, `${t.typed}▏`);
    else if (t.drag?.k === 'prim' && t.preview) {
      const sz = primSize(t.preview);
      if (sz) label(t.drag.at, sz);
    }
  }
  if (t.drag?.k === 'free' && t.drag.pts.length > 1) {
    g.strokeStyle = 'rgba(124,227,139,0.95)';
    g.lineWidth = 3 * px;
    g.beginPath();
    ring(t.drag.pts, false);
    g.stroke();
  }
  if (t.drag?.k === 'marquee') {
    const d = t.drag;
    g.fillStyle = 'rgba(124,180,255,0.12)';
    g.strokeStyle = 'rgba(124,180,255,0.9)';
    g.lineWidth = px;
    g.fillRect(Math.min(d.start[0], d.at[0]), Math.min(d.start[1], d.at[1]), Math.abs(d.at[0] - d.start[0]), Math.abs(d.at[1] - d.start[1]));
    g.strokeRect(Math.min(d.start[0], d.at[0]), Math.min(d.start[1], d.at[1]), Math.abs(d.at[0] - d.start[0]), Math.abs(d.at[1] - d.start[1]));
  }
  if (t.mode === 'measure' && t.measure) {
    const { a, b } = t.measure;
    g.strokeStyle = '#ff9ad5';
    g.lineWidth = 2 * px;
    g.setLineDash([6 * px, 4 * px]);
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    g.setLineDash([]);
    dot(a, 3.5, '#ff9ad5'); dot(b, 3.5, '#ff9ad5');
    const ang = (-datan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    label(b, `${dist(a, b).toFixed(3)} tiles · ${ang.toFixed(1)}° · Δ ${(b[0] - a[0]).toFixed(2)}, ${(b[1] - a[1]).toFixed(2)}`, '#ffc2e6');
  }
  /* what the pointer snaps to */
  if (t.hover && (t.mode === 'pen' || t.mode === 'curve' || t.mode === 'prim' || t.mode === 'measure' || t.mode === 'node' || t.mode === 'crop' || t.mode === 'knife') && !t.drag) {
    const k = t.snapKind;
    g.strokeStyle = k === 'vertex' ? '#ffe27a' : k === 'mid' || k === 'centre' ? '#7ce3ff' : k === 'edge' ? '#b48cff' : 'rgba(255,255,255,0.8)';
    g.lineWidth = 1.5 * px;
    g.beginPath();
    if (k === 'vertex') g.rect(t.hover[0] - 5 * px, t.hover[1] - 5 * px, 10 * px, 10 * px);
    else if (k === 'mid') { g.moveTo(t.hover[0], t.hover[1] - 6 * px); g.lineTo(t.hover[0] + 6 * px, t.hover[1] + 5 * px); g.lineTo(t.hover[0] - 6 * px, t.hover[1] + 5 * px); g.closePath(); }
    else g.arc(t.hover[0], t.hover[1], (k === 'centre' ? 6 : 3.5) * px, 0, Math.PI * 2);
    g.stroke();
    if (k && k !== 'grid' && k !== 'free' && !(t.mode === 'pen' && t.anchors.length)) label(t.hover, k === 'mid' ? 'middle' : k === 'centre' ? 'centre' : k);
  }
  g.restore();
}

/* ---------- the panel ---------- */

const MAT_NAME: Record<Mat, string> = { rubber: 'Rubber', cushion: 'Cushion', sticky: 'Sticky', slick: 'Slick', ice: 'Ice', metal: 'Metal', bouncy: 'Bouncy' };
const MOD_NAME: Record<Mod['k'], string> = { offset: 'Offset', outline: 'Outline', fillet: 'Fillet', chamfer: 'Chamfer', smooth: 'Smooth', simplify: 'Simplify', mirror: 'Mirror', array: 'Array', radial: 'Radial array' };
const MOD_TIP: Record<Mod['k'], string> = {
  offset: 'Offset: grows the shape outward by an amount, or shrinks it with a minus one. A line grows into a round-ended wall.',
  outline: 'Outline: keeps only a band round the edge, so a solid shape becomes a hollow ring. A line becomes a thick wall.',
  fillet: 'Fillet: rounds the sharp corners, so balls roll round them instead of hitting a point. Single corners can have their own radius.',
  chamfer: 'Chamfer: cuts each sharp corner off with a short flat edge, softer than a point without making it round.',
  smooth: 'Smooth: rounds the whole outline off, more with each round. Sharp shapes turn soft and blobby.',
  simplify: 'Simplify: drops points that hardly change the outline, so the shape uses fewer of its points. Handy after an SVG import or freehand.',
  mirror: "Mirror: adds a flipped copy across the map's middle, so both teams' sides match. It stays live: edit the original and the copy follows.",
  array: 'Array: repeats the shape in a row, each copy the same step from the last. Live: edit the first and all follow.',
  radial: 'Radial array: repeats the shape round a centre point, like spokes or a pinwheel. Live: edit the first and all follow.',
};
/* the Add a modifier list: what modifiers are, and each in a few words */
const MODS_TIP = 'Modifiers change the shape without losing the original, and each stays editable. Offset grows or shrinks, Outline makes a ring, Fillet rounds corners, Chamfer cuts them, Smooth rounds everything, Simplify drops points, Mirror and the arrays add live copies.';
/* what each material does to a ball (physics.ts: the contact's material) */
const MAT_TIP: Record<Mat | 'plain', string> = {
  plain: 'Plain: a normal wall, a small bounce and some grip.',
  rubber: 'Rubber: bouncy, a ball comes off with most of its speed.',
  cushion: 'Cushion: soaks up a hit, no bounce at all, and you slide along it easily.',
  sticky: 'Sticky: on gravity maps you cling to it and hang still. Top-down it holds you until you press away and snap off.',
  slick: 'Slick: a slippery sticky wall. On gravity maps you grip it and slide down slowly; top-down a lighter hold.',
  ice: 'Ice: almost no grip, so balls skate along it.',
  metal: 'Metal: a hard, dead hit with hardly any bounce, but smooth, so you carry on along it.',
  bouncy: 'Bouncy: pushes back harder than you hit it, by the map\'s bounce (Map tab).'
};
/* the textures and trims (looks only) */
const texTip = (name: string, big?: boolean) => `${name} texture. Looks only: the wall plays the same${big ? ', and the pattern runs across big walls' : ''}.`;
const TRIM_TIP = 'A band drawn along the edges, inside the wall. Looks only: it never changes how the wall plays.';
const SIDE_TIP: Record<string, string> = {
  all: 'Every edge gets the trim.', o: 'Only the outside edge, not the edges of holes.', i: 'Only the edges round holes, such as the inside of a ring.',
  n: 'Only edges facing up.', s: 'Only edges facing down.', w: 'Only edges facing left.', e: 'Only edges facing right.',
};
/* each primitive in the Shapes flyout */
const PRIM_TIP: Partial<Record<PrimKind, string>> = {
  rect: 'Rectangle. Its corners can be rounded after.', ellipse: 'Ellipse. Shift keeps it a circle.', circle: 'Circle.',
  ngon: 'Polygon: equal sides, six to start.', star: 'Star: set its points and how deep they go after.', tri: 'Rounded triangle.',
  ring: 'Ring: a round wall with a hole a ball can live in.', capsule: 'Capsule: a bar with round ends.',
  arc: 'Arc wall: a curved wall, part of a ring.', arcband: 'Arc band: a thick curved band with flat ends.', spiral: 'Spiral: a wall winding out from the middle.',
};
/* each Shapes palette piece (cadPresets.ts) */
const PRESET_TIP: Record<string, string> = {
  arc: 'A curved wall, half a circle to start.', semi: 'Half a round loop, open on one side.', quarter: 'A quarter of a loop, for a curved corner.',
  lane: 'A thin, gentle curve for the edge of a lane.', roomhalf: 'One side of the round room: a thick curved wall.', room: 'A round room with an opening on each side.',
  gapring: 'A ring with gaps to get in and out.', bumper: 'A rubber ring that balls bounce off.', scurve: 'An S-shaped bend.', wave: 'A wavy wall.',
  pipeside: 'One side of a half-pipe: a block with a curved scoop.', qpipe: 'A quarter pipe: a block with a curved scoop, like a skate ramp.',
  halfpipe: 'A U-shaped channel: two scoops facing each other.', funnel: 'Two walls that narrow to a gap.', zigzag: 'A zigzag wall.',
  chevron: 'A V-shaped wall.', cross: 'A plus-shaped wall.', lwall: 'An L-shaped corner wall.', twall: 'A T-shaped wall.', arrow: 'An arrow-shaped wall.',
  tear: 'A teardrop.', heart: 'A heart.', bolt: 'A lightning bolt.', hexes: 'A cluster of hexagons with gaps between.', gear: 'A gear with teeth; a hole in the middle can be added.',
};

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const ICONS: Record<string, string> = {
  crop: 'M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14', knife: 'M3 21L21 3M14 3l7 7-4 1-4-4zM6 14l4 4',
  flipx: 'M12 3v18M8 7L3 12l5 5zM16 7l5 5-5 5z', flipy: 'M3 12h18M7 8l5-5 5 5zM7 16l5 5 5-5z',
  select: 'M5 3l13 8-6 1.5L9 19z', node: 'M4 18C8 4 16 20 20 6M4 18h0M20 6h0M3 16h2v2H3zM19 4h2v2h-2zM10 10l4-2', pen: 'M12 3l7 9-7 9-7-9zM12 3v9m0 0h0', free: 'M3 17c3-6 6 2 9-4s5-6 9-4',
  measure: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2', text: 'M5 5h14M12 5v14M8 19h8', svg: 'M4 4h10l6 6v10H4zM14 4v6h6M8 15l2-3 2 2 2-3 2 4',
  curve: 'M3 18c4-12 8 4 12-6 1.5-4 3.5-6 6-6M3 18h0M15 12h0M21 6h0', rect: 'M4 6h16v12H4z', circle: 'M12 4a8 8 0 1 0 0.01 0z', ellipse: 'M12 6c5 0 9 2.7 9 6s-4 6-9 6-9-2.7-9-6 4-6 9-6z', ngon: 'M12 3l8 5v8l-8 5-8-5V8z',
  star: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z', tri: 'M12 4c1 0 1.5.6 2 1.4l6 10.4c.6 1.3-.1 2.2-1.6 2.2H5.6c-1.5 0-2.2-.9-1.6-2.2l6-10.4c.5-.8 1-1.4 2-1.4z',
  ring: 'M12 3a9 9 0 1 0 .01 0zM12 8a4 4 0 1 0 .01 0z', capsule: 'M8 8h8a4 4 0 0 1 0 8H8a4 4 0 0 1 0-8z', arcband: 'M3 15a9 9 0 0 1 18 0h-4a5 5 0 0 0-10 0z', spiral: 'M12 12m-1 0a1 1 0 1 1 2 0 3 3 0 0 1-6 0 5 5 0 0 1 10 0 7 7 0 0 1-14 0',
  union: 'M4 4h10v6h6v10H10v-6H4z', sub: 'M4 4h10v6H10v4H4zM10 10h10v10H10z', and: 'M10 10h4v4h-4zM4 4h10v10H4zM10 10h10v10H10z', xor: 'M4 4h10v6h-4v4H4zM14 10h6v10H10v-6h4z',
  group: 'M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3z', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 .01 0z', eyeoff: 'M3 3l18 18M10.6 6.1A9 9 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3 3.6M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9 9 0 0 0 4.4-1.1',
  lock: 'M6 11h12v9H6zM8 11V7a4 4 0 0 1 8 0v4', unlock: 'M6 11h12v9H6zM8 11V7a4 4 0 0 1 7.5-2',
};

/* tip: the hover explanation (editorTips.tsx); title: the same, older name */
function Num(p: { label: string; value: number; step?: number; min?: number; max?: number; onChange: (v: number) => void; title?: string; tip?: string }) {
  const [txt, setTxt] = useState(String(p.value));
  useEffect(() => setTxt(String(Math.round(p.value * 1000) / 1000)), [p.value]);
  return (
    <label className="cad-num" data-tip={p.tip ?? p.title}>
      <span>{p.label}</span>
      <input
        type="number"
        value={txt}
        step={p.step ?? 0.25}
        min={p.min}
        max={p.max}
        onChange={(e) => { setTxt(e.target.value); const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) p.onChange(v); }}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </label>
  );
}
/* tips: each choice's hover explanation; tip: the whole row's, for choices without their own */
function Seg<T extends string>(p: { value: T | undefined; opts: [T, string][]; onPick: (v: T) => void; label: string; tips?: Partial<Record<T, string>>; tip?: string }) {
  return (
    <div className="tbe-insp-seg cad-seg" role="group" aria-label={p.label} data-tip={p.tip}>
      {p.opts.map(([v, l]) => <button key={v} className={p.value === v ? 'on' : ''} data-tip={p.tips?.[v]} onClick={() => p.onPick(v)}>{l}</button>)}
    </div>
  );
}

/* The Draw wall panel: sub-tools, snapping, the selected shape's settings and the shapes list. */
/* ---------- the toolbar: one column of tools, related ones in flyouts ---------- */

type Group = 'select' | 'node' | 'pen' | 'shapes' | 'text' | 'bool' | 'measure' | 'import' | 'more';
const PEN_SUBS: { m: CadMode; name: string; key: string; icon: string; tip: string }[] = [
  { m: 'pen', name: 'Pen', key: 'P', icon: 'pen', tip: 'Pen: click points for straight walls, drag for curves. Click the first point to close a shape; Enter ends a line' },
  { m: 'curve', name: 'Curvature pen', key: 'P twice', icon: 'curve', tip: 'Curvature pen: click points and the wall curves smoothly through them. Enter ends it' },
  { m: 'free', name: 'Freehand', key: 'F', icon: 'free', tip: 'Freehand: drag to sketch a wall, smoothed into curves. End where you started to close it' },
];
/* the rail's tools and flyout items: what each does (key hints are added after) */
const RAIL_TIP: Record<string, string> = {
  select: 'Select: click a shape to pick it, drag to move it. Drag the handles to resize, the dot above to turn; Shift-click picks more',
  node: "Direct select: drag a shape's points and curve handles. Click a line to add a point; double-click a point for corner or smooth",
  text: 'Text as walls: type words, pick a font, then click the map to put them down as walls',
  bool: 'Combine, cut and crop: merge picked shapes or cut one with another, clip, knife and crop',
  measure: 'Measure: drag between two points to see the distance in tiles and the angle. Draws nothing',
  import: 'Import SVG: turns a drawing (from Figma, Illustrator, Inkscape) into walls. Upload, paste or drop a file',
  more: 'Snapping and guides: grid snap size, snapping to other shapes, smart guides and corner handles',
  'more-pen': 'More pens: Pen, Curvature pen and Freehand. Right-click or hold the tool for these too',
  'more-shapes': 'All the shapes, and ready-made wall pieces like loops, pipes and funnels, with search. Right-click or hold the tool too',
  'more-bool': 'Union, subtract, intersect, exclude, clip, knife and crop',
  union: 'Union: merges the picked shapes into one wall. It stays live: each shape can still be edited inside',
  sub: 'Subtract: the back shape with the others cut out of it, like a bite. Stays live',
  and: 'Intersect: keeps only where all the picked shapes overlap. Stays live',
  xor: "Exclude: keeps where the shapes don't overlap and cuts out where they do. Stays live",
  clip: 'Clip to front shape: trims the other picked shapes to the front one, like a stencil. Stays live; Bake makes it for good',
  knife: 'Knife: drag a line across a shape to cut it in two',
  crop: 'Crop: drag a box; the picked shapes, or every shape it touches, are trimmed to it. Stays live',
};
const withKey = (tip: string, key?: string) => (key ? `${tip} · ${key}` : `${tip}.`);
const SHAPE_SUBS: PrimKind[] = ['rect', 'ellipse', 'circle', 'ngon', 'star', 'tri', 'ring', 'capsule', 'arc', 'arcband', 'spiral'];
/* the first time each tool is picked: one line on how it works (dismissed for good) */
const FIRST_HINT: Partial<Record<CadMode | 'text' | 'svg', string>> = {
  select: 'Click a shape to pick it. Drag handles to resize, the dot above to turn.',
  node: 'Drag points and handles. Click a line to add a point. Double-click a point: corner or smooth.',
  pen: 'Click to add points, drag to make curves. Click the first point to close.',
  curve: 'Click points: the curve runs smoothly through them. Enter ends it.',
  free: 'Drag to sketch a wall. End where you started to close it.',
  prim: 'Drag to size the shape. Shift keeps it even.',
  crop: 'Drag a box over shapes to trim them to it.',
  knife: 'Drag a line across a shape to cut it in two.',
  measure: 'Drag to measure a distance.',
  text: 'Type, pick a font, then click the map.',
  svg: 'Pick an SVG file, drop one here, or paste it.',
};
const HINTS_KEY = 'tb.cad.hints';
const seenHints = (): string[] => { try { return JSON.parse(localStorage.getItem(HINTS_KEY) || '[]'); } catch { return []; } };
const groupOf = (t: CadTool): Group => (t.sheet === 'text' ? 'text' : t.sheet === 'svg' ? 'import' : t.mode === 'select' ? 'select' : t.mode === 'node' ? 'node' : t.mode === 'pen' || t.mode === 'curve' || t.mode === 'free' ? 'pen' : t.mode === 'prim' ? 'shapes' : t.mode === 'crop' || t.mode === 'knife' ? 'bool' : t.mode === 'measure' ? 'measure' : 'select');

/* The Draw wall toolbar, down the canvas's left side: Select, Direct select, Pen (curvature pen, freehand), Shapes
   (primitives and the Shapes palette), Text, Booleans (and knife, crop), Measure, Import, and ⋯ for snapping. A tool
   with a small triangle has a flyout: click the triangle, right-click or hold. */
export function CadRail({ tool }: { tool: CadTool }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const [fly, setFly] = useState<Group | null>(null);
  const [q, setQ] = useState('');
  const [seen, setSeen] = useState<string[]>(seenHints);
  const hold = useRef(0);
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fly) return;
    const off = (e: PointerEvent) => { if (!rail.current?.contains(e.target as Node)) setFly(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setFly(null); } };
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('pointerdown', off); window.removeEventListener('keydown', esc, true); };
  }, [fly]);
  const g = groupOf(tool);
  const pick = (f: () => void) => { f(); setFly(null); };
  const hintKey = tool.sheet ?? tool.mode;
  const hint = FIRST_HINT[hintKey as keyof typeof FIRST_HINT];
  const showHint = hint && !seen.includes(hintKey);
  const dismiss = () => { const n = [...seen, hintKey]; setSeen(n); try { localStorage.setItem(HINTS_KEY, JSON.stringify(n)); } catch { /* this visit */ } };
  const penSub = PEN_SUBS.find((x) => x.m === tool.mode) ?? PEN_SUBS.find((x) => x.m === tool.lastPen)!;
  const btn = (id: Group, name: string, key: string, icon: React.ReactNode, run: () => void, hasFly: boolean, tip: string) => (
    <div className={`cad-rb-wrap${fly === id ? ' open' : ''}`} key={id}>
      <button
        className={`cad-rb${g === id && id !== 'more' ? ' on' : ''}`}
        data-cadtool={id}
        aria-label={name}
        data-tip={withKey(tip, key)}
        aria-haspopup={hasFly ? 'menu' : undefined}
        aria-expanded={hasFly ? fly === id : undefined}
        onClick={run}
        onContextMenu={(e) => { if (hasFly) { e.preventDefault(); setFly(fly === id ? null : id); } }}
        onPointerDown={() => { if (!hasFly) return; clearTimeout(hold.current); hold.current = window.setTimeout(() => setFly(id), 450); }}
        onPointerUp={() => clearTimeout(hold.current)}
        onPointerLeave={() => clearTimeout(hold.current)}
      >
        {icon}
      </button>
      {hasFly && <button className="cad-rb-more" aria-label={`More: ${name}`} data-tip={withKey(RAIL_TIP[`more-${id}`])} data-fly={id} onClick={() => setFly(fly === id ? null : id)} />}
    </div>
  );
  const item = (key: string, label: string, keys: string, icon: React.ReactNode, on: boolean, run: () => void, disabled = false, tip = RAIL_TIP[key]) => (
    <button key={key} className={`cad-fi${on ? ' on' : ''}`} role="menuitem" disabled={disabled} onClick={() => pick(run)} data-fi={key} data-tip={withKey(tip, keys)}>
      <span className="cad-fi-ico">{icon}</span><span>{label}</span>{keys && <kbd>{keys}</kbd>}
    </button>
  );
  const presets = findPresets(q);
  const two = tool.sel.length >= 2;
  return (
    <>
    <div className="cad-rail" ref={rail} role="toolbar" aria-label="Draw wall tools" aria-orientation="vertical" onPointerDown={(e) => e.stopPropagation()}>
      {btn('select', 'Select', 'V', <Icon d={ICONS.select} />, () => tool.setMode('select'), false, RAIL_TIP.select)}
      {btn('node', 'Direct select: edit points', 'A', <Icon d={ICONS.node} />, () => tool.setMode('node'), false, RAIL_TIP.node)}
      {btn('pen', penSub.name, penSub.key, <Icon d={ICONS[penSub.icon]} />, () => tool.setMode(penSub.m), true, penSub.tip)}
      {btn('shapes', tool.preset ? PRESETS[tool.preset].name : PRIM_NAMES[tool.prim], 'U', tool.preset ? <PresetIcon id={tool.preset} size={20} /> : ICONS[tool.prim] ? <Icon d={ICONS[tool.prim]} /> : <PrimIcon k={tool.prim} />, () => (tool.preset ? tool.setMode('prim', undefined, tool.preset) : tool.setMode('prim', tool.prim)), true,
        `${tool.preset ? `${PRESETS[tool.preset].name}: ${PRESET_TIP[tool.preset] ?? 'a ready-made wall piece.'}` : PRIM_TIP[tool.prim] ?? `${PRIM_NAMES[tool.prim]}.`} Drag a box on the map to size it, or click for the usual size`)}
      {btn('text', 'Text as walls', 'T', <Icon d={ICONS.text} />, () => tool.openSheet(tool.sheet === 'text' ? null : 'text'), false, RAIL_TIP.text)}
      {btn('bool', 'Combine, cut and crop', '', <Icon d={ICONS.union} />, () => setFly(fly === 'bool' ? null : 'bool'), true, RAIL_TIP.bool)}
      {btn('measure', 'Measure', 'M', <Icon d={ICONS.measure} />, () => tool.setMode('measure'), false, RAIL_TIP.measure)}
      {btn('import', 'Import SVG', '', <Icon d={ICONS.svg} />, () => tool.openSheet(tool.sheet === 'svg' ? null : 'svg'), false, RAIL_TIP.import)}
      <span className="cad-rail-sep" />
      {btn('more', 'More: snapping and guides', '', <span className="cad-dots">⋯</span>, () => setFly(fly === 'more' ? null : 'more'), false, RAIL_TIP.more)}
      {fly === 'pen' && (
        <div className="cad-fly" role="menu" style={{ top: 2 * 44 }}>
          {PEN_SUBS.map((x) => item(x.m, x.name, x.key, <Icon d={ICONS[x.icon]} size={16} />, tool.mode === x.m, () => { tool.lastPen = x.m; tool.setMode(x.m); }, false, x.tip))}
        </div>
      )}
      {fly === 'shapes' && (
        <div className="cad-fly cad-fly-wide" role="menu" style={{ top: 3 * 44 }}>
          <div className="cad-fly-grid">
            {SHAPE_SUBS.map((k) => (
              <button key={k} className={`cad-tb${tool.mode === 'prim' && tool.prim === k && !tool.preset ? ' on' : ''}`} data-tip={`${PRIM_TIP[k] ?? `${PRIM_NAMES[k]}.`} Drag a box on the map to size it, or click for the usual size.`} aria-label={PRIM_NAMES[k]} data-cad={k} onClick={() => pick(() => tool.setMode('prim', k))}>
                {ICONS[k] ? <Icon d={ICONS[k]} /> : <PrimIcon k={k} />}
              </button>
            ))}
          </div>
          <input className="cad-search" type="search" value={q} placeholder="Find a piece: arc, pipe, ring…" aria-label="Find a piece" data-tip="Type to filter the pieces below by name or kind, e.g. loop, ramp or one side." onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <div className="cad-fly-scroll">
            {PRESET_GROUPS.map((gname) => {
              const items = presets.filter((p) => p.group === gname);
              if (!items.length) return null;
              return (
                <div key={gname} className="cad-pgroup">
                  <span className="muted small">{gname}</span>
                  <div className="cad-fly-grid">
                    {items.map((p) => (
                      <button key={p.id} className={`cad-tb cad-preset${tool.mode === 'prim' && tool.preset === p.id ? ' on' : ''}`} data-tip={`${p.name}: ${PRESET_TIP[p.id] ?? 'a ready-made wall piece.'} Click it, then drag a box on the map or click; its settings stay editable.`} aria-label={p.name} data-preset={p.id} onClick={() => pick(() => tool.setMode('prim', undefined, p.id))}>
                        <PresetIcon id={p.id} size={24} />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            {!presets.length && <p className="muted small">No piece matches “{q.trim()}”.</p>}
          </div>
        </div>
      )}
      {fly === 'bool' && (
        <div className="cad-fly" role="menu" style={{ top: 5 * 44 }}>
          {item('union', 'Union', 'Shift U', <Icon d={ICONS.union} size={16} />, false, () => tool.bool('union'), !two)}
          {item('sub', 'Subtract', 'Shift S', <Icon d={ICONS.sub} size={16} />, false, () => tool.bool('sub'), !two)}
          {item('and', 'Intersect', 'Shift I', <Icon d={ICONS.and} size={16} />, false, () => tool.bool('and'), !two)}
          {item('xor', 'Exclude', 'Shift X', <Icon d={ICONS.xor} size={16} />, false, () => tool.bool('xor'), !two)}
          {item('clip', 'Clip to front shape', '', <Icon d={ICONS.crop} size={16} />, false, () => tool.clipSel(), !two)}
          <hr />
          {item('knife', 'Knife', 'K', <Icon d={ICONS.knife} size={16} />, tool.mode === 'knife', () => tool.setMode('knife'))}
          {item('crop', 'Crop', 'C', <Icon d={ICONS.crop} size={16} />, tool.mode === 'crop', () => tool.setMode('crop'))}
          {!two && <p className="muted small cad-fly-note">Pick two or more shapes to combine them.</p>}
        </div>
      )}
      {fly === 'more' && (
        <div className="cad-fly" role="menu" style={{ top: 8 * 44 + 9 }}>
          <span className="muted small">Snap to grid</span>
          <Seg label="Grid snap" value={String(tool.step)} opts={STEPS.map((x) => [String(x), x === 1 ? '1' : x === 0.5 ? '½' : x === 0.25 ? '¼' : 'Free'] as [string, string])}
            tips={{ '1': 'Points land on whole tiles.', '0.5': 'Points land on half tiles.', '0.25': 'Points land on quarter tiles.', '0': 'No grid: points go exactly where you click.' }} onPick={(v) => { tool.step = Number(v); force((n) => n + 1); }} />
          <label className="small cad-check" data-tip="The pointer jumps to other shapes' points, middles, centres and edges, so walls meet cleanly."><input type="checkbox" checked={tool.snapShapes} onChange={(e) => { tool.snapShapes = e.target.checked; force((n) => n + 1); }} /> Snap to other shapes</label>
          <label className="small cad-check" data-tip="While you drag a shape, lines show when it lines up with another's edge or middle, and it snaps there."><input type="checkbox" checked={tool.guidesOn} onChange={(e) => { tool.guidesOn = e.target.checked; force((n) => n + 1); }} /> Smart guides</label>
          <label className="small cad-check" data-tip="Round handles at a picked shape's corners: drag one to round that corner, Alt-drag to round them all."><input type="checkbox" checked={tool.cornersOn} onChange={(e) => { tool.cornersOn = e.target.checked; tool.say(e.target.checked ? 'Corner handles on.' : 'Corner handles off.'); force((n) => n + 1); }} /> Corner radius handles</label>
          <button className="btn sm ghost" data-tip="Brings back the one-line hint each tool shows the first time you pick it." onClick={() => { setSeen([]); try { localStorage.removeItem(HINTS_KEY); } catch { /* fine */ } }}>Show tool tips again</button>
        </div>
      )}
    </div>
    {showHint && (
      <div className="cad-first" role="status" data-testid="cad-first-hint" onPointerDown={(e) => e.stopPropagation()}>
        <span>{hint}</span>
        <button aria-label="Got it" data-tip="Hides this hint for good. Show tool tips again, under ⋯, brings them back." onClick={dismiss}>Got it</button>
      </div>
    )}
    </>
  );
}
/* a primitive without an icon of its own: its outline, drawn small */
function PrimIcon({ k }: { k: PrimKind }) {
  const d = useMemo(() => {
    const ws = resolveNode({ prim: { k, x: 0, y: 0 } }, { w: 100, h: 100 });
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const w of ws) for (const p of w.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const sz = Math.max(x1 - x0, y1 - y0, 0.1), kk = 16 / sz;
    return ws.map((w) => [w.pts, ...(w.holes ?? [])].map((r) => `M${r.map((p) => `${(4 + (p[0] - x0) * kk).toFixed(2)} ${(4 + (p[1] - y0) * kk).toFixed(2)}`).join('L')}Z`).join('')).join('');
  }, [k]);
  return <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth={1.6} fillRule="evenodd" /></svg>;
}

/* The Draw wall properties panel, on the right: only what applies to what's picked (its settings, modifiers, corners,
   transform, booleans and align), the sheets (text, SVG), the shapes list and My shapes. The tools are CadRail. */
export function CadPanel({ tool, def, docked }: { tool: CadTool; def: MapDef; docked?: boolean }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const [open, setOpen] = useState({ list: true, insp: true });
  const list = def.drawn ?? [];
  const ctx = ctxOf(def);
  const used = useMemo(() => cadBudget(list, ctx.w, ctx.h), [list, ctx.w, ctx.h]);
  const one = tool.sel.length === 1 ? E.getAt(list, tool.sel[0]) : undefined;
  return (
    <div className={`cad-panel${docked ? ' docked' : ''}`} role="dialog" aria-label="Draw wall properties" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head cad-titlebar"><b>Draw wall</b><FoldBtn /></div>
      {tool.sheet === 'svg' && <SvgSheet tool={tool} def={def} onDone={() => tool.openSheet(null)} />}
      {tool.sheet === 'text' && <TextSheet tool={tool} onDone={() => tool.openSheet(null)} />}
      {tool.pickCorners && <p className="cad-hint small muted">Click corners to give them their own radius (click again to take it off). Esc when done.</p>}
      {tool.mode === 'pen' && tool.anchors.length > 0 && (
        <p className="cad-hint small muted">Enter ends the line, Esc too. Type a length and Enter for an exact one. <button className="btn sm ghost" data-tip="Arcs on: each new segment is a round arc carrying on smoothly from the last, instead of a straight line · A" onClick={() => { tool.arcs = !tool.arcs; tool.setMode('pen'); }}>{tool.arcs ? 'Arcs on' : 'Arcs off'} · A</button></p>
      )}
      {tool.sel.length > 1 && <MultiInspector tool={tool} />}
      {one && tool.sel.length === 1 && (
        <section className="cad-sec">
          <button className="cad-sec-h" onClick={() => setOpen((o) => ({ ...o, insp: !o.insp }))} aria-expanded={open.insp} data-tip={`The picked shape and how many of its ${CAD_MAX_PTS} points its walls use. Click to fold its settings.`}>
            <b>{E.labelOf(one)}</b>
            <span className="muted small">{wallPts(resolveNode(one, ctx))} / {CAD_MAX_PTS} points</span>
          </button>
          {open.insp && <Inspector key={tool.sel[0].join('.')} tool={tool} path={tool.sel[0]} node={one} def={def} />}
        </section>
      )}
      {!tool.sel.length && !tool.sheet && <p className="cad-hint small muted">{tool.scope.length ? 'Inside a group: click its shapes. Esc leaves.' : 'Pick a shape to see its settings, or draw one with the tools on the left.'}</p>}
      <section className="cad-sec">
        <button className="cad-sec-h" onClick={() => setOpen((o) => ({ ...o, list: !o.list }))} aria-expanded={open.list} data-tip={`Every drawn wall in the map: how many, and the points they use of the map's ${CAD_MAP_PTS}. Click to fold the list.`}>
          <b>Shapes</b>
          <span className={`small ${used > CAD_MAP_PTS * 0.9 ? 'cad-warn' : 'muted'}`}>{list.length} · {used} / {CAD_MAP_PTS} points</span>
        </button>
        {open.list && <Outliner tool={tool} list={list} />}
      </section>
      <MyShapes tool={tool} />
    </div>
  );
}

const ALIGN_TIP: Record<E.Align, string> = {
  left: 'Align left: moves the picked shapes so their left edges line up with the leftmost.',
  hcenter: 'Align centres across: lines up their middles on one up-down line, halfway across them all.',
  right: 'Align right: lines up their right edges with the rightmost.',
  top: 'Align tops: lines up their top edges with the highest.',
  vcenter: 'Align middles: lines up their middles on one left-right line, halfway down them all.',
  bottom: 'Align bottoms: lines up their bottom edges with the lowest.',
};
function MultiInspector({ tool }: { tool: CadTool }) {
  const al: [E.Align, string, string][] = [['left', 'Align left', 'M4 3v18M8 7h10M8 15h6'], ['hcenter', 'Align centres across', 'M12 3v18M6 7h12M8 15h8'], ['right', 'Align right', 'M20 3v18M6 7h10M10 15h6'], ['top', 'Align tops', 'M3 4h18M7 8v10M15 8v6'], ['vcenter', 'Align middles', 'M3 12h18M7 6v12M15 8v8'], ['bottom', 'Align bottoms', 'M3 20h18M7 6v10M15 10v6']];
  return (
    <section className="cad-sec">
      <div className="cad-sec-h"><b>{tool.sel.length} shapes</b></div>
      <div className="cad-row cad-bools">
        {(['union', 'sub', 'and', 'xor'] as Exclude<BoolOp, 'clip'>[]).map((op) => (
          <button key={op} className="btn sm" data-tip={withKey(RAIL_TIP[op], `Shift ${{ union: 'U', sub: 'S', and: 'I', xor: 'X' }[op]}`)} data-bool={op} onClick={() => tool.bool(op)}>
            <Icon d={ICONS[op]} size={16} /> {{ union: 'Union', sub: 'Subtract', and: 'Intersect', xor: 'Exclude' }[op]}
          </button>
        ))}
      </div>
      <div className="cad-row">
        {al.map(([k, l, d]) => <button key={k} className="cad-tb" data-tip={ALIGN_TIP[k]} aria-label={l} onClick={() => tool.alignSel(k)}><Icon d={d} size={16} /></button>)}
        <button className="cad-tb" data-tip="Spread evenly across: equal gaps between the picked shapes, left to right. Needs three or more." aria-label="Distribute across" disabled={tool.sel.length < 3} onClick={() => tool.distSel('x')}><Icon d="M4 4v16M20 4v16M10 8h4v8h-4z" size={16} /></button>
        <button className="cad-tb" data-tip="Spread evenly down: equal gaps between the picked shapes, top to bottom. Needs three or more." aria-label="Distribute down" disabled={tool.sel.length < 3} onClick={() => tool.distSel('y')}><Icon d="M4 4h16M4 20h16M8 10v4h8v-4z" size={16} /></button>
      </div>
      <div className="cad-row">
        <span className="muted small">Same size as the first</span>
        <button className="btn sm" data-same="w" data-tip="Stretches every picked shape to the width of the one you picked first, each about its own middle." onClick={() => tool.sameSize('w')}>Width</button>
        <button className="btn sm" data-same="h" data-tip="Stretches every picked shape to the height of the one you picked first, each about its own middle." onClick={() => tool.sameSize('h')}>Height</button>
        <button className="btn sm" data-same="both" data-tip="Every picked shape takes the width and height of the one you picked first." onClick={() => tool.sameSize('both')}>Both</button>
      </div>
      <div className="cad-row">
        <button className="btn sm" onClick={() => tool.groupSel()} data-tip="Keeps the picked shapes together, to move, copy and edit as one. Double-click it to edit inside · Ctrl/⌘ G">Group</button>
        <button className="btn sm" onClick={() => tool.clipSel()} data-tip={withKey(RAIL_TIP.clip)} data-clip="1">Clip to front</button>
        <button className="btn sm" onClick={() => tool.duplicate()} data-tip="A copy of the picked shapes, one tile down and right · Ctrl/⌘ D">Duplicate</button>
        <button className="btn sm ghost danger" data-tip="Removes the picked shapes (locked ones stay). Undo brings them back · Delete" onClick={() => tool.remove()}>Delete</button>
      </div>
      <TransformBlock tool={tool} />
    </section>
  );
}

/* Numbers for the picked shapes' box (left, top, width, height), and turns, skews and flips by an amount */
function TransformBlock({ tool }: { tool: CadTool }) {
  const [lock, setLock] = useState(false);
  const b = tool.selBox();
  if (!b) return null;
  const g = (k: string) => `cad-box-${tool.sel.map((p) => p.join('.')).join('_')}-${k}`;
  return (
    <div className="cad-block cad-xf" aria-label="Transform">
      <div className="cad-row"><span className="muted small">Transform</span>
        <label className="small cad-check" data-tip="Width and height change together, so typing a new W or H doesn't squash the shapes."><input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} /> Keep proportions</label>
      </div>
      <div className="cad-grid cad-grid4">
        <Num label="X" tip="Left edge of the picked shapes' box, in tiles from the map's left. Type to move them." value={Math.round(b.x0 * 1000) / 1000} step={0.25} onChange={(v) => tool.setBox({ x: v }, false, g('x'))} />
        <Num label="Y" tip="Top edge of the picked shapes' box, in tiles from the map's top. Type to move them." value={Math.round(b.y0 * 1000) / 1000} step={0.25} onChange={(v) => tool.setBox({ y: v }, false, g('y'))} />
        <Num label="W" tip="Width of the box, in tiles. Type to stretch the shapes across." value={Math.round((b.x1 - b.x0) * 1000) / 1000} step={0.25} min={0.05} onChange={(v) => v > 0 && tool.setBox({ w: v }, lock, g('w'))} />
        <Num label="H" tip="Height of the box, in tiles. Type to stretch the shapes up and down." value={Math.round((b.y1 - b.y0) * 1000) / 1000} step={0.25} min={0.05} onChange={(v) => v > 0 && tool.setBox({ h: v }, lock, g('h'))} />
      </div>
      <div className="cad-grid cad-grid4">
        <ApplyNum label="Turn °" tip="Type an angle and press Enter to turn the picked shapes by that much, clockwise, about their middle (or the pivot you moved)." onApply={(v) => tool.turnSel(v)} />
        <ApplyNum label="Skew X °" tip="Type an angle and press Enter to slant the shapes sideways, the top and bottom sliding opposite ways." onApply={(v) => tool.skewSel('x', v)} />
        <ApplyNum label="Skew Y °" tip="Type an angle and press Enter to slant the shapes up and down, the left and right sides sliding opposite ways." onApply={(v) => tool.skewSel('y', v)} />
        <div className="cad-flips">
          <button className="cad-tb" data-tip="Flip left-right: mirrors the picked shapes in place · Shift H" aria-label="Flip left-right" onClick={() => tool.flip('x')}><Icon d={ICONS.flipx} size={16} /></button>
          <button className="cad-tb" data-tip="Flip up-down: mirrors the picked shapes in place, top to bottom · Shift V" aria-label="Flip up-down" onClick={() => tool.flip('y')}><Icon d={ICONS.flipy} size={16} /></button>
        </div>
      </div>
    </div>
  );
}
/* a number applied when you press Enter (or leave the box), then back to 0: for turns and skews by an amount */
function ApplyNum({ label, onApply, tip }: { label: string; onApply: (v: number) => void; tip: string }) {
  const [txt, setTxt] = useState('0');
  const go = () => { const v = Number(txt); if (Number.isFinite(v) && v) onApply(v); setTxt('0'); };
  return (
    <label className="cad-num" data-tip={tip}>
      <span>{label}</span>
      <input type="number" value={txt} step={15} onChange={(e) => setTxt(e.target.value)} onBlur={go} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') go(); }} />
    </label>
  );
}

/* Corner radius: one radius for every corner (a field and a slider), or each corner its own (unlocked), circular or
   smooth. A primitive's corners are its own; anything else gets a precise fillet underneath. */
function CornerBlock({ tool, path, node }: { tool: CadTool; path: E.NodePath; node: CadNode }) {
  const info = tool.cornersFor(node);
  const [each, setEach] = useState(() => !!(node.prim?.cc || (node.mods?.[cornerMod(node)] as Extract<Mod, { k: 'fillet' }> | undefined)?.per?.length));
  if (!info || !info.length || info.length > 64) return null;
  const mi = cornerMod(node);
  const fm = mi >= 0 ? (node.mods![mi] as Extract<Mod, { k: 'fillet' }>) : undefined;
  const isPrim = !!node.prim && ROUND_PRIMS.has(node.prim.k);
  const all = isPrim ? primVal(node.prim!, 'cr') : fm?.r ?? 0;
  const groupOnly = !!node.kids && !node.op;
  const clamped = info.map((c, i) => [i, c] as const).filter(([, c]) => c.got < c.want - 1e-3);
  const most = Math.max(0.5, ...info.map((c) => c.got)) * 1.6;
  const g = (k: string) => `cad-cr-${path.join('.')}-${k}`;
  /* a little drawing of the shape's corners, numbered */
  const xs = info.map((c) => c.p[0]), ys = info.map((c) => c.p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sz = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0, 0.1);
  const sv = (p: Pt): [number, number] => [8 + ((p[0] - x0) / sz) * 84, 8 + ((p[1] - y0) / sz) * 84];
  return (
    <div className="cad-block cad-corners" aria-label="Corner radius">
      <div className="cad-row"><span className="muted small">Corner radius</span>
        {!groupOnly && <label className="small cad-check" data-tip="Give each corner its own radius. The corners are numbered on the little drawing."><input type="checkbox" checked={each} onChange={(e) => setEach(e.target.checked)} data-corners-each /> Each corner</label>}
      </div>
      <div className="cad-row cad-radius">
        <Num label="All corners (tiles)" tip="Rounds every corner to this radius, in tiles; 0 is sharp. Round corners let balls roll round instead of hitting a point." value={Math.round(all * 1000) / 1000} step={0.05} min={0} onChange={(v) => tool.setCorners(path, null, Math.max(0, v), g('all'))} />
        <input type="range" min={0} max={Math.round(most * 20) / 20} step={0.05} value={all} aria-label="Corner radius" data-tip="Drag to round every corner. On the map, drag a corner's round handle to round just that one." onChange={(e) => tool.setCorners(path, null, Number(e.target.value), g('all'))} onPointerDown={(e) => e.stopPropagation()} />
      </div>
      {!isPrim && <Seg label="Rounding" value={fm?.sq ? 'sq' : 'arc'} opts={[['arc', 'Circular'], ['sq', 'Smooth (squircle)']]}
        tips={{ arc: 'Each corner is an exact circular arc.', sq: 'Corners ease gently into the straight edges, like a phone icon, with no sudden bend.' }} onPick={(v) => tool.setCorners(path, null, all, undefined, undefined, { sq: v === 'sq' })} />}
      {each && !groupOnly && (
        <div className="cad-corner-list">
          <svg viewBox="0 0 100 100" width={72} height={72} aria-hidden="true">
            <polygon points={info.map((c) => sv(c.p).join(',')).join(' ')} fill="rgba(124,180,255,0.12)" stroke="rgba(200,215,255,0.5)" strokeWidth={1.5} />
            {info.map((c, i) => { const [x, y] = sv(c.p); return <g key={i}><circle cx={x} cy={y} r={6} fill="#0b1020" stroke="#ffe27a" strokeWidth={1.2} /><text x={x} y={y + 3} textAnchor="middle" fontSize={8} fill="#ffe27a">{i + 1}</text></g>; })}
          </svg>
          <div className="cad-grid">
            {info.map((c, i) => <Num key={i} label={`Corner ${i + 1}${c.got < c.want - 1e-3 ? ` (max ${c.got.toFixed(2)})` : ''}`} tip={`Corner ${i + 1}'s own radius, in tiles (its number is on the drawing). Held to the most its edges allow.`} value={Math.round(c.want * 1000) / 1000} step={0.05} min={0} onChange={(v) => tool.setCorners(path, i, Math.max(0, v), g(`c${i}`))} />)}
          </div>
        </div>
      )}
      {clamped.length > 0 && <p className="small cad-warn">{clamped.length === info.length ? 'Held' : `Corner${clamped.length > 1 ? 's' : ''} ${clamped.map(([i]) => i + 1).join(', ')} held`} to the most that fits: {clamped.map(([, c]) => c.got.toFixed(2)).filter((v, i, a) => a.indexOf(v) === i).join(', ')} (the edges are too short).</p>}
    </div>
  );
}

/* the trim a style or a segment has: a kind, then its width and colour */
function TrimPicker({ value, onPick, label, inherit }: { value: TrimSpec | null | undefined; onPick: (t: TrimSpec | null | undefined) => void; label: string; inherit?: string }) {
  const def = value ? WALL_TRIMS.find((x) => x.id === value.id) : undefined;
  return (
    <div className="cad-trim" aria-label={label}>
      <select className="cad-add" value={value === undefined ? (inherit ? 'inherit' : 'none') : value === null ? 'none' : value.id} aria-label={label} data-tip={`${TRIM_TIP}${inherit ? ' These edges can differ from the rest of the shape.' : ''}`} onChange={(e) => {
        const v = e.target.value;
        onPick(v === 'inherit' ? undefined : v === 'none' ? (inherit ? null : undefined) : { id: v as TrimSpec['id'], ...(value?.w !== undefined ? { w: value.w } : {}), ...(value?.c ? { c: value.c } : {}) });
      }}>
        {inherit && <option value="inherit" data-tip="These edges use the shape's own trim.">{inherit}</option>}
        <option value="none" data-tip="No band along the edges.">No trim</option>
        {WALL_TRIMS.map((x) => <option key={x.id} value={x.id} data-tip={`${x.name}: ${TRIM_TIP}`}>{x.name}</option>)}
      </select>
      {value && def && (
        <div className="cad-row">
          <Num label="Width" tip="How far the trim reaches into the wall, in tiles." value={value.w ?? def.w} step={0.02} min={0.02} max={0.6} onChange={(w) => onPick({ ...value, w: Math.max(0.02, Math.min(0.6, Math.round(w * 100) / 100)) })} />
          <label className="cad-num" data-tip="The trim's colour."><span>Colour</span><input type="color" value={value.c && value.c !== 't' ? value.c : def.c || '#ffffff'} onChange={(e) => onPick({ ...value, c: e.target.value })} /></label>
          <label className="small cad-check" data-tip="Team colours: red on red's half of the map, blue on blue's."><input type="checkbox" checked={value.c === 't'} onChange={(e) => onPick({ ...value, c: e.target.checked ? 't' : undefined })} /> Team</label>
        </div>
      )}
      {value && def && (
        <div className="cad-row">
          <select className="cad-add" value={value.on ?? 'all'} aria-label="Which edges" data-testid="trim-sides" data-tip="Which edges get the trim: all, the outside, the holes, or only edges facing one way." onChange={(e) => onPick({ ...value, on: e.target.value === 'all' ? undefined : (e.target.value as TrimSides) })}>
            {TRIM_SIDES.map(([k, l]) => <option key={k} value={k} data-tip={SIDE_TIP[k]}>{l}</option>)}
          </select>
          {value.on && <button className="btn sm ghost" data-tip="Back to the trim on every edge." onClick={() => onPick({ ...value, on: undefined })}>All around</button>}
        </div>
      )}
    </div>
  );
}

/* the Shapes palette: ready-made wall pieces with small live previews, searchable */
/* My shapes: picked shapes kept as shape stamps (with the account's stamps, or on this device), placed again later or
   in another map */
function MyShapes({ tool }: { tool: CadTool }) {
  const [items, setItems] = useState<StampItem[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const signed = !!tool.signedIn();
  useEffect(() => {
    let live = true;
    listShapeStamps(signed).then((l) => live && setItems(l), () => live && setItems([]));
    return () => { live = false; };
  }, [signed]);
  const save = async () => {
    setBusy(true);
    const r = await tool.saveStamp(name || (tool.sel.length === 1 ? E.labelOf(E.getAt(tool.hostList(), tool.sel[0])!) : 'My shapes'));
    setBusy(false);
    if (typeof r === 'string') return tool.say(r, true);
    setItems((l) => [r, ...(l ?? [])]);
    setName('');
    tool.say(`Kept ${r.name} in My shapes${signed ? '' : ' on this device. Sign in to keep it with your account'}.`);
  };
  return (
    <section className="cad-sec cad-myshapes" aria-label="My shapes">
      <div className="cad-sec-h" data-tip={`Shapes you keep to place again, in this map or another${signed ? ', kept with your account' : ', kept on this device until you sign in'}.`}><b>My shapes</b><span className="muted small">{items ? items.length : '…'}</span></div>
      {tool.sel.length > 0 && (
        <div className="cad-row">
          <input className="cad-search" value={name} maxLength={32} placeholder={tool.sel.length === 1 ? E.labelOf(E.getAt(tool.hostList(), tool.sel[0]) ?? {}) : `${tool.sel.length} shapes`} aria-label="Name" data-tip="A name for the picked shapes in My shapes. Left empty, it uses the shape's name." onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') void save(); }} />
          <button className="btn sm" disabled={busy} onClick={() => void save()} data-save-shape data-tip="Keeps a copy of the picked shapes in My shapes, to place again here or in another map.">Keep</button>
        </div>
      )}
      {items && items.length === 0 && <p className="muted small">Pick a group and Keep it to place it again, here or in another map.</p>}
      {items && items.length > 0 && (
        <ul className="cad-stamps">
          {items.map((s) => (
            <li key={s.id}>
              <button className="cad-stamp" data-tip={`Place ${s.name} in the middle of the view, as new shapes you can move and edit.`} onClick={() => tool.placeStamp(s)} data-stamp={s.name}>
                <StampIcon cad={(s.clip as unknown as { cad: CadNode[] }).cad} />
                <span>{s.name}</span>
              </button>
              <button className="cad-mini" aria-label={`Delete ${s.name}`} data-tip={`Deletes ${s.name} from My shapes (asks first). Shapes already placed stay.`} onClick={async () => { if (!(await confirmUi(`Delete ${s.name}?`, { ok: 'Delete', danger: true }))) return; const why = await deleteShapeStamp(s); if (why) tool.say(why, true); else setItems((l) => (l ?? []).filter((x) => x.id !== s.id)); }}>×</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function StampIcon({ cad }: { cad: CadNode[] }) {
  const d = useMemo(() => {
    const ws = cad.flatMap((n) => resolveNode(n, { w: 1100, h: 1100 }));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const w of ws) for (const p of w.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const sz = Math.max(x1 - x0, y1 - y0, 0.1), k = 26 / sz;
    return ws.map((w) => [w.pts, ...(w.holes ?? [])].map((r) => `M${r.map((p) => `${(2 + (p[0] - x0) * k).toFixed(2)} ${(2 + (p[1] - y0) * k).toFixed(2)}`).join('L')}${w.closed ? 'Z' : ''}`).join('')).join('');
  }, [cad]);
  return <svg width={30} height={30} viewBox="0 0 30 30" aria-hidden="true"><path d={d} fill="#6a7aa0" fillRule="evenodd" stroke="#c8d3ef" strokeWidth={0.6} /></svg>;
}

function Inspector({ tool, path, node, def }: { tool: CadTool; path: E.NodePath; node: CadNode; def: MapDef }) {
  const set = (n: CadNode, g?: string) => tool.update(path, n, g);
  const field = (f: string) => `cad-f-${path.join('.')}-${f}`;
  const ctx = ctxOf(def);
  const ws = resolveNode(node, ctx);
  const closed = ws.some((w) => w.closed), open = ws.some((w) => !w.closed);
  const st = parseStyle(node.style);
  const inBool = path.length > 1 && !!E.getAt(def.drawn, E.parentOf(path))?.op;
  const setStyle = (tex?: string, trim?: string) => { const v = styleStr(tex, trim); const n = { ...node }; if (v) n.style = v; else delete n.style; set(n); };
  return (
    <div className="cad-insp">
      <label className="cad-name" data-tip="A name for this shape in the shapes list. Editor only: players never see it."><span className="muted small">Name</span><input value={node.name ?? ''} placeholder={E.kindOf(node)} maxLength={40} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => { const n = { ...node }; if (e.target.value) n.name = e.target.value; else delete n.name; set(n, field('name')); }} /></label>
      {node.prim && <PrimFields prim={node.prim} onChange={(p, f) => set({ ...node, prim: p }, field(f))} />}
      {node.text && node.path && <TextBlock key={`tx-${path.join('.')}`} tool={tool} path={path} node={node} />}
      <TransformBlock tool={tool} />
      {closed && !inBool && <CornerBlock key={`cr-${path.join('.')}`} tool={tool} path={path} node={node} />}
      {node.kids && (
        <div className="cad-block">
          <Seg label="Group kind" value={node.op ?? 'group'} opts={[['group', 'Group'], ['union', 'Union'], ['sub', 'Subtract'], ['and', 'Intersect'], ['xor', 'Exclude']]}
            tips={{ group: 'Group: the shapes kept together to move and edit as one; where they overlap they play as one wall.', union: `${RAIL_TIP.union}.`, sub: 'Subtract: the back shape inside, with the rest cut out of it. Stays live.', and: `${RAIL_TIP.and}.`, xor: `${RAIL_TIP.xor}.` }} onPick={(v) => { const n = { ...node }; if (v === 'group') delete n.op; else n.op = v as BoolOp; set(n); }} />
          <p className="muted small">{node.kids.length} shapes inside{node.op === 'sub' ? '; the first is cut by the rest' : ''}. It stays live: edit them inside.</p>
          <div className="cad-row">
            <button className="btn sm" data-tip="Go into the group to pick and change its shapes one by one. Esc comes back out. Double-click does it too." onClick={() => tool.enter(path)}>Edit inside</button>
            <button className="btn sm" onClick={() => tool.ungroup()} data-tip={`${node.op ? 'Release: undoes the combine, giving back the shapes as they were' : 'Ungroup: the shapes go back to being separate'} · Ctrl/⌘ Shift G`}>{node.op ? 'Release' : 'Ungroup'}</button>
            <button className="btn sm" data-tip="Bake: turns the group into one plain path, as it looks now. The shapes inside can't be edited separately after." onClick={() => tool.bake()}>Bake</button>
          </div>
        </div>
      )}
      {(node.path || node.pts) && (
        <div className="cad-block">
          <PathInfo tool={tool} node={node} path={path} />
        </div>
      )}
      <Mods tool={tool} node={node} ctx={ctx} set={set} field={field} />
      {!inBool && (
        <div className="cad-block">
          <span className="muted small">Bounce</span>
          <Seg label="Material" value={node.mat ?? 'plain'} opts={[['plain', 'Plain'], ...CAD_MATS.map((m) => [m, MAT_NAME[m]] as [string, string])]} tips={MAT_TIP} onPick={(v) => { const n = { ...node }; if (v === 'plain') delete n.mat; else n.mat = v as Mat; set(n); }} />
          {/* a top-level shape: a wall, or a prop balls push (shared/movable.ts) */}
          {path.length === 1 && <MovableRow mov={node.mov} mat={node.mat} ground onSet={(v) => { const n = { ...node }; if (v) n.mov = v; else delete n.mov; set(n); }} />}
          <div className="tbe-swatches cad-swatches" role="group" aria-label="Texture">
            <button className={!st.tex ? 'on' : ''} data-tip="No texture: the wall's plain colour." aria-label="No texture" onClick={() => setStyle(undefined, st.trim)}><span className="tbe-sw tbe-sw-none" /></button>
            {WALL_TEXTURES.map((tx) => <button key={tx.id} className={st.tex === tx.id ? 'on' : ''} data-tip={texTip(tx.name, 'big' in tx)} aria-label={tx.name} onClick={() => setStyle(tx.id, st.trim)}><span className="tbe-sw" style={{ background: texBase(tx.id) }} /></button>)}
          </div>
          {closed && <><span className="muted small">Trim (looks only)</span><TrimPicker label="Trim" value={st.spec} onPick={(t) => setStyle(st.tex, trimStr(t ?? undefined))} /></>}
          <span className="muted small">Play</span>
          {open && <Seg label="One way" value={node.ow === 1 ? 'r' : node.ow === -1 ? 'l' : 'off'} opts={[['off', 'Both ways'], ['r', 'Through to the right'], ['l', 'Through to the left']]}
            tips={{ off: 'A solid line wall: nothing gets through.', r: 'One-way: balls pass only toward its right side, looking from its first point to its last. The other way it is solid.', l: 'One-way: balls pass only toward its left side, looking from its first point to its last. The other way it is solid.' }} onPick={(v) => { const n = { ...node }; if (v === 'off') delete n.ow; else n.ow = v === 'r' ? 1 : -1; set(n); }} />}
          <div className="cad-row">
            <label className="small cad-check" data-tip="Touching it pops you, like a spike."><input type="checkbox" checked={!!node.deadly} onChange={(e) => { const n = { ...node }; if (e.target.checked) { n.deadly = 1; delete n.ghost; } else delete n.deadly; set(n); }} /> Deadly</label>
            <label className="small cad-check" data-tip="Looks only: balls pass straight through it."><input type="checkbox" checked={!!node.ghost} onChange={(e) => { const n = { ...node }; if (e.target.checked) { n.ghost = 1; delete n.deadly; } else delete n.ghost; set(n); }} /> Ghost</label>
          </div>
        </div>
      )}
      <div className="cad-row">
        {(node.prim || node.pts || node.text) && <button className="btn sm" data-tip={node.text ? 'To path: makes the text plain walls whose points you can drag. Its words and font can\'t be changed after.' : 'To path: turns it into points and curves you can drag one by one. Its size and shape settings go.'} onClick={() => tool.toPath()}>To path</button>}
        {(node.kids || node.mods?.length) && !node.kids && <button className="btn sm" onClick={() => tool.bake()} data-tip="Bake: applies its modifiers for good, leaving one plain path. They can't be changed after.">Bake</button>}
        <button className="btn sm" onClick={() => tool.duplicate()} data-tip="A copy of this shape, one tile down and right · Ctrl/⌘ D">Duplicate</button>
        <button className="btn sm ghost" onClick={() => tool.reorder(-1)} data-tip="Send back: puts it behind the shape under it. Order matters for Subtract and Clip · [">Back</button>
        <button className="btn sm ghost" onClick={() => tool.reorder(1)} data-tip="Bring forward: puts it in front of the shape above it. Order matters for Subtract and Clip · ]">Forward</button>
        <button className="btn sm ghost danger" data-tip="Removes this shape. Undo brings it back · Delete" onClick={() => tool.remove()}>Delete</button>
      </div>
    </div>
  );
}

/* what a primitive's number does (by kind where it differs), in tiles unless it says */
function primTip(kind: PrimKind, k: string, label: string): string {
  const own: Partial<Record<PrimKind, Partial<Record<string, string>>>> = {
    ring: { r: 'Outer radius, in tiles.', t: 'How thick the ring wall is; the hole is what is left.' },
    arc: { r: 'Radius to the middle of the wall, in tiles.', t: 'How thick the wall is.', s: 'Where the arc starts, in degrees: 0 points right, 90 down.', a: 'How far round it goes, in degrees: 180 is half a circle, 360 a full ring.' },
    arcband: { r: 'Radius to the middle of the band, in tiles.', t: 'How thick the band is.', a: 'How far round it goes, in degrees.' },
    star: { n: 'How many points the star has.', ir: 'How deep the points go: the inner radius as a share of the outer, 0.45 about half.' },
    ngon: { n: 'How many equal sides.' },
    spiral: { n: 'How many times it winds round.', r: 'Outer radius, where it ends.', ir: 'Where it starts, as a share of the radius: 0 is the very middle.', t: 'How thick the wall is; 0 makes it a thin line wall.' },
    capsule: { w: 'End to end, in tiles.', h: 'How wide the bar is; the ends are half circles this wide.' },
    scurve: { w: 'End to end, in tiles.', h: 'How far the far end sits to the side of the near end.' },
    wave: { n: 'How many half waves, bumps up and down, along it.', h: 'From the top of the waves to the bottom.' },
    zigzag: { n: 'How many straight legs.', h: 'From the top points to the bottom.' },
    qpipe: { r: 'Radius of the curved scoop.', t: 'How thick the flat floor under the scoop is; 0 for none.' },
    funnel: { w: 'Width of the wide end.', h: 'From the wide end to the narrow one.', g: 'Width of the gap at the narrow end, for balls to pass.' },
    tear: { r: 'Radius of the round end.', h: 'Tip to the far side of the round end.' },
    hexes: { r: 'Radius of each hexagon.', n: 'Rings of hexagons round the middle one: 0 is just one.', g: 'Space between the hexagons.' },
    gear: { n: 'How many teeth.', r: 'Radius to the tips of the teeth.', ir: 'How deep the teeth go: the root as a share of the radius.', g: 'Radius of a hole in the middle; 0 for none.' },
    arrow: { w: 'Tail to tip, in tiles.', h: 'How wide the head is.', t: 'How thick the shaft is.' },
    gapring: { r: 'Radius to the middle of the wall.', n: 'How many gaps, spread evenly round.', g: 'How wide each gap is, in tiles.' },
  };
  const gen: Record<string, string> = {
    x: "Where its middle is, in tiles from the map's left edge.", y: "Where its middle is, in tiles from the map's top edge.",
    w: 'Width, in tiles.', h: 'Height, in tiles.', r: 'Radius, from the middle to the edge, in tiles.', t: 'How thick the wall is, in tiles.',
    cr: 'Rounds every corner by this radius, in tiles; 0 is sharp. Corner radius below sets corners one by one.', rot: 'Turns it about its middle, in degrees, clockwise.',
  };
  return own[kind]?.[k] ?? gen[k] ?? `${label}.`;
}
function PrimFields({ prim, onChange }: { prim: Prim; onChange: (p: Prim, field: string) => void }) {
  const v = (k: keyof Prim) => primVal(prim, k);
  const f = (k: 'x' | 'y' | 'w' | 'h' | 'r' | 't' | 'cr' | 'ir' | 'n' | 'a' | 'rot' | 's' | 'g', label: string, step = 0.25, min?: number, max?: number) => (
    <Num key={k} label={label} tip={primTip(prim.k, k, label)} value={v(k)} step={step} min={min} max={max} onChange={(x) => onChange({ ...prim, [k]: x }, k)} />
  );
  const k = prim.k;
  const fields = [
    f('x', 'X'), f('y', 'Y'),
    ...(k === 'rect' ? [f('w', 'Width', 0.25, 0.1), f('h', 'Height', 0.25, 0.1), f('cr', 'Corners', 0.05, 0)] : []),
    ...(k === 'circle' ? [f('r', 'Radius', 0.25, 0.05)] : []),
    ...(k === 'ellipse' ? [f('w', 'Width', 0.25, 0.1), f('h', 'Height', 0.25, 0.1)] : []),
    ...(k === 'ngon' ? [f('n', 'Sides', 1, 3, 64), f('r', 'Radius', 0.25, 0.05), f('cr', 'Corners', 0.05, 0)] : []),
    ...(k === 'star' ? [f('n', 'Points', 1, 3, 64), f('r', 'Radius', 0.25, 0.05), f('ir', 'Inner', 0.05, 0.05, 0.95), f('cr', 'Corners', 0.05, 0)] : []),
    ...(k === 'tri' ? [f('r', 'Radius', 0.25, 0.05), f('cr', 'Corners', 0.05, 0)] : []),
    ...(k === 'ring' ? [f('r', 'Radius', 0.25, 0.1), f('t', 'Wall', 0.05, 0.05)] : []),
    ...(k === 'capsule' ? [f('w', 'Length', 0.25, 0.2), f('h', 'Width', 0.05, 0.1)] : []),
    ...(k === 'arcband' ? [f('r', 'Radius', 0.25, 0.2), f('t', 'Wall', 0.05, 0.05), f('a', 'Sweep °', 5, 1, 359)] : []),
    ...(k === 'spiral' ? [f('n', 'Turns', 0.25, 0.25, 8), f('r', 'Radius', 0.25, 0.3), f('ir', 'Start', 0.05, 0, 0.9), f('t', 'Wall (0: line)', 0.05, 0)] : []),
    ...(k === 'arc' ? [f('r', 'Radius', 0.25, 0.2), f('t', 'Thickness', 0.05, 0.05), f('s', 'Start °', 15, -360, 360), f('a', 'Sweep °', 15, 1, 360)] : []),
    ...(k === 'scurve' ? [f('w', 'Length', 0.25, 0.5), f('h', 'Across', 0.25, 0.1), f('t', 'Thickness', 0.05, 0.05)] : []),
    ...(k === 'wave' ? [f('w', 'Length', 0.25, 0.5), f('h', 'Height', 0.25, 0.1), f('n', 'Half waves', 1, 1, 32), f('t', 'Thickness', 0.05, 0.05)] : []),
    ...(k === 'zigzag' ? [f('w', 'Length', 0.25, 0.5), f('h', 'Height', 0.25, 0.1), f('n', 'Legs', 1, 1, 32), f('t', 'Thickness', 0.05, 0.05)] : []),
    ...(k === 'qpipe' ? [f('w', 'Width', 0.25, 0.2), f('h', 'Height', 0.25, 0.2), f('r', 'Scoop radius', 0.25, 0.1), f('t', 'Floor', 0.05, 0)] : []),
    ...(k === 'funnel' ? [f('w', 'Mouth', 0.25, 0.5), f('h', 'Length', 0.25, 0.3), f('g', 'Gap', 0.25, 0), f('t', 'Thickness', 0.05, 0.05)] : []),
    ...(k === 'chevron' || k === 'cross' || k === 'lwall' || k === 'twall' ? [f('w', 'Width', 0.25, 0.3), f('h', 'Height', 0.25, 0.1), f('t', 'Thickness', 0.05, 0.05)] : []),
    ...(k === 'tear' ? [f('r', 'Radius', 0.25, 0.1), f('h', 'Length', 0.25, 0.3)] : []),
    ...(k === 'heart' ? [f('w', 'Width', 0.25, 0.3), f('h', 'Height', 0.25, 0.3)] : []),
    ...(k === 'bolt' ? [f('w', 'Width', 0.25, 0.3), f('h', 'Height', 0.25, 0.3), f('cr', 'Corners', 0.05, 0)] : []),
    ...(k === 'hexes' ? [f('r', 'Radius', 0.25, 0.1), f('n', 'Rings', 1, 0, 3), f('g', 'Gap', 0.05, 0), f('cr', 'Corners', 0.05, 0)] : []),
    ...(k === 'gear' ? [f('n', 'Teeth', 1, 4, 48), f('r', 'Radius', 0.25, 0.3), f('ir', 'Root', 0.05, 0.1, 0.95), f('g', 'Hole', 0.25, 0)] : []),
    ...(k === 'arrow' ? [f('w', 'Length', 0.25, 0.6), f('h', 'Head', 0.25, 0.3), f('t', 'Shaft', 0.05, 0.1), f('cr', 'Corners', 0.05, 0)] : []),
    ...(k === 'gapring' ? [f('r', 'Radius', 0.25, 0.3), f('t', 'Thickness', 0.05, 0.05), f('n', 'Gaps', 1, 1, 16), f('g', 'Gap size', 0.25, 0)] : []),
    ...(k === 'arc' ? [] : [f('rot', 'Turn °', 15, -360, 360)]),
  ];
  const ends = k === 'arc' || k === 'scurve' || k === 'wave' || k === 'gapring';
  return (
    <div className="cad-grid">
      {fields}
      {ends && <Seg label="Ends" value={primVal(prim, 'e') >= 1 ? 'flat' : 'round'} opts={[['round', 'Round ends'], ['flat', 'Flat ends']]}
        tips={{ round: 'The wall ends in half circles, so balls glance off them.', flat: 'The wall ends cut square.' }} onPick={(v) => { const np = { ...prim }; if (v === 'flat') np.e = 1; else delete np.e; onChange(np, 'e'); }} />}
    </div>
  );
}

function PathInfo({ tool, node, path }: { tool: CadTool; node: CadNode; path: E.NodePath }) {
  if (!node.path) return <p className="muted small">An older drawn wall. <button className="btn sm" data-tip="Turns it into a path and lets you drag its points and handles · A" onClick={() => { tool.select([path]); tool.setMode('node'); }}>Edit points</button></p>;
  const subs = E.parsePath(node.path, node.nt, node.em);
  const ns = tool.nodeSel, ss = tool.segSel;
  const setSubs = (s: E.Sub[]) => tool.update(path, E.withSubs(node, s));
  const anchor = ns ? subs[ns.si]?.a[ns.ai] : undefined;
  const seg = ss ? subs[ss.si]?.seg[ss.i] : undefined;
  return (
    <>
      <p className="muted small">{subs.reduce((s, x) => s + x.a.length, 0)} points in {subs.length} {subs.length === 1 ? 'part' : 'parts'}{subs.some((s) => !s.closed) ? ' (a line)' : ''}.{' '}
        {tool.mode !== 'node' && <button className="btn sm" onClick={() => tool.setMode('node')} data-tip="Direct select: drag its points and curve handles, click a line to add a point · A">Edit points</button>}
      </p>
      {tool.mode === 'node' && anchor && ns && (
        <Seg label="Point kind" value={anchor.t} opts={[['c', 'Corner'], ['s', 'Smooth'], ['y', 'Symmetric']]}
          tips={{ c: 'Corner: its two handles move on their own, so the line can bend sharply here.', s: 'Smooth: the handles stay in one line, so the curve flows through without a kink.', y: 'Symmetric: like smooth, and both handles stay the same length.' }} onPick={(t) => {
          const s = subs.slice();
          let sub = s[ns.si];
          /* smooth from a bare corner: handles along its neighbours; a corner keeps its handles, now free */
          if (t !== 'c' && !anchor.hi && !anchor.ho) sub = E.toggleSmooth(sub, ns.ai);
          sub = { ...sub, a: sub.a.map((a, i) => (i !== ns.ai ? a : t === 'y' && a.ho ? E.moveHandle({ ...a, t }, 'ho', a.ho, false) : { ...a, t })) };
          s[ns.si] = sub;
          setSubs(s);
        }} />
      )}
      {tool.mode === 'node' && seg && ss && (
        <>
          <Seg label="Segment" value={seg.k} opts={[['L', 'Line'], ['C', 'Curve'], ['A', 'Arc']]}
            tips={{ L: 'Line: this piece is straight.', C: 'Curve: a Bézier curve with two handles to shape it.', A: 'Arc: part of a circle; drag its middle dot to bend it more or less.' }} onPick={(k) => { const s = subs.slice(); s[ss.si] = E.setSegKind(s[ss.si], ss.i, k); setSubs(s); }} />
          <Seg label="Segment bounce" value={subs[ss.si].em[ss.i] || 'same'} opts={[['same', 'As the shape'], ...CAD_MATS.map((m) => [m, MAT_NAME[m]] as [string, string])]}
            tips={{ same: "This edge uses the shape's own material.", ...MAT_TIP }} onPick={(v) => { const s = subs.slice(); const em = s[ss.si].em.slice(); em[ss.i] = v === 'same' ? 0 : (v as Mat); s[ss.si] = { ...s[ss.si], em }; setSubs(s); }} />
          <span className="muted small">{tool.segMore.length ? `Trim of these ${tool.segMore.length + 1} edges` : 'Edge trim'} <span className="muted">(Shift+Alt-click adds edges)</span></span>
          {(() => {
            const ci = E.segCmd(node.path!, ss.si, ss.i);
            const cis = [ci, ...tool.segMore.map((q) => E.segCmd(node.path!, q.si, q.i))].filter((x) => x >= 0);
            const cur = ci >= 0 ? node.et?.[ci] : 0;
            return (
              <TrimPicker label="Segment trim" inherit="As the shape" value={cur === '-' ? null : cur ? parseTrim(cur) : undefined} onPick={(t) => {
                if (ci < 0) return;
                const et = node.path!.map((_, i) => node.et?.[i] ?? 0);
                for (const c of cis) et[c] = t === undefined ? 0 : t === null ? '-' : trimStr(t) ?? 0;
                const n = { ...node };
                if (et.some(Boolean)) n.et = et; else delete n.et;
                tool.update(path, n);
              }} />
            );
          })()}
        </>
      )}
    </>
  );
}

function Mods({ tool, node, ctx, set, field }: { tool: CadTool; node: CadNode; ctx: { w: number; h: number }; set: (n: CadNode, g?: string) => boolean; field: (f: string) => string }) {
  const mods = node.mods ?? [];
  const put = (i: number, m: Mod | null, g?: string) => {
    const next = mods.slice();
    if (m) next[i] = m; else next.splice(i, 1);
    const n = { ...node };
    if (next.length) n.mods = next; else delete n.mods;
    set(n, g);
  };
  const add = (k: Mod['k']) => {
    const b = nodeBox(node, ctx);
    const cx = b ? snapCad((b.x0 + b.x1) / 2) : 0, cy = b ? snapCad(b.y1 + 2) : 0;
    const m: Mod = k === 'offset' ? { k, d: 0.25 } : k === 'outline' ? { k, t: 0.4 } : k === 'fillet' ? { k, r: 0.5 } : k === 'chamfer' ? { k, d: 0.3 } : k === 'smooth' ? { k, n: 2 } : k === 'simplify' ? { k, e: 0.05 }
      : k === 'mirror' ? { k, ax: 'x' } : k === 'array' ? { k, n: 3, dx: b ? snapCad(b.x1 - b.x0 + 1) : 2, dy: 0 } : { k, n: 6, cx, cy };
    const n = { ...node, mods: [...mods, m] };
    set(n);
  };
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= mods.length) return;
    const next = mods.slice();
    [next[i], next[j]] = [next[j], next[i]];
    set({ ...node, mods: next });
  };
  return (
    <div className="cad-block">
      <div className="cad-row">
        <span className="muted small">Modifiers</span>
        <select className="cad-add" value="" onChange={(e) => { if (e.target.value) add(e.target.value as Mod['k']); }} aria-label="Add a modifier" data-tip={MODS_TIP}>
          <option value="" data-tip={MODS_TIP}>Add…</option>
          {(Object.keys(MOD_NAME) as Mod['k'][]).map((k) => <option key={k} value={k} data-tip={MOD_TIP[k]}>{MOD_NAME[k]}</option>)}
        </select>
      </div>
      {mods.map((m, i) => (
        <div key={i} className="cad-mod" data-mod={m.k}>
          <div className="cad-mod-h">
            <b data-tip={MOD_TIP[m.k]}>{MOD_NAME[m.k]}</b>
            <span>
              <button className="cad-mini" aria-label="Earlier" data-tip="Run this modifier earlier. They run top to bottom, each on the result of the one before, so order changes the shape." onClick={() => move(i, -1)}>↑</button>
              <button className="cad-mini" aria-label="Later" data-tip="Run this modifier later. They run top to bottom, each on the result of the one before, so order changes the shape." onClick={() => move(i, 1)}>↓</button>
              <button className="cad-mini" aria-label="Remove" data-tip="Takes this modifier off. The shape goes back to how it was without it." onClick={() => put(i, null)}>×</button>
            </span>
          </div>
          <div className="cad-grid">
            {m.k === 'offset' && <Num label="By" tip="How far to grow it, in tiles. Below 0 shrinks it." value={m.d} step={0.05} min={-20} max={20} onChange={(v) => put(i, { ...m, d: v }, field(`m${i}`))} />}
            {m.k === 'outline' && <Num label="Thick" tip="How thick the band round the edge is, in tiles." value={m.t} step={0.05} min={0.05} onChange={(v) => put(i, { ...m, t: v }, field(`m${i}`))} />}
            {m.k === 'fillet' && <>
              <Num label="Radius" tip="How round the corners are, in tiles. A corner whose edges are too short rounds as much as fits." value={m.r} step={0.05} min={0} onChange={(v) => put(i, { ...m, r: v }, field(`m${i}`))} />
              <button className={`btn sm${tool.pickCorners?.mod === i ? ' on' : ''}`} onClick={() => tool.pick(tool.pickCorners?.mod === i ? null : { mod: i, r: Math.max(0.2, m.r || 0.5) })} data-tip={tool.pickCorners?.mod === i ? 'Stop picking corners.' : 'Click corners on the map to give them their own radius (Their radius); click one again to take it off. Esc when done.'}>
                {tool.pickCorners?.mod === i ? 'Done' : `Corners${m.per?.length ? ` (${m.per.length})` : ''}`}
              </button>
              {tool.pickCorners?.mod === i && <Num label="Their radius" tip="The radius each corner you click now gets, in tiles." value={tool.pickCorners.r} step={0.05} min={0} onChange={(v) => { if (tool.pickCorners) tool.pickCorners.r = v; }} />}
            </>}
            {m.k === 'chamfer' && <Num label="Cut" tip="How far back from each corner the cut starts, along both edges, in tiles." value={m.d} step={0.05} min={0.01} onChange={(v) => put(i, { ...m, d: v }, field(`m${i}`))} />}
            {m.k === 'smooth' && <Num label="Rounds" tip="How many smoothing passes, 1 to 4. Each one is rounder and uses more points." value={m.n} step={1} min={1} max={4} onChange={(v) => put(i, { ...m, n: Math.round(v) }, field(`m${i}`))} />}
            {m.k === 'simplify' && <Num label="Within" tip="How far, in tiles, the simpler outline may stray from the original. Bigger drops more points; 0.05 is barely visible." value={m.e} step={0.01} min={0.005} max={2} onChange={(v) => put(i, { ...m, e: v }, field(`m${i}`))} />}
            {m.k === 'mirror' && <Seg label="Mirror" value={m.ax} opts={[['x', 'Left-right'], ['y', 'Top-bottom'], ['xy', 'Both'], ['r', 'Turned']]}
              tips={{ x: "A copy flipped across the map's middle, left to right.", y: "A copy flipped across the map's middle, top to bottom.", xy: 'Three copies, one in each quarter of the map: flipped left-right, top-bottom and turned.', r: "A copy turned half round the map's middle, for maps where the teams start in opposite corners." }} onPick={(ax) => put(i, { ...m, ax })} />}
            {m.k === 'array' && <>
              <Num label="Copies" tip="How many in the row, the original included." value={m.n} step={1} min={1} max={64} onChange={(v) => put(i, { ...m, n: Math.round(v) }, field(`m${i}`))} />
              <Num label="Across" tip="Step from one copy to the next, left to right, in tiles. Minus goes left." value={m.dx} step={0.25} onChange={(v) => put(i, { ...m, dx: v }, field(`m${i}x`))} />
              <Num label="Down" tip="Step from one copy to the next, top to bottom, in tiles. Minus goes up." value={m.dy} step={0.25} onChange={(v) => put(i, { ...m, dy: v }, field(`m${i}y`))} />
            </>}
            {m.k === 'radial' && <>
              <Num label="Copies" tip="How many round the centre, the original included." value={m.n} step={1} min={1} max={64} onChange={(v) => put(i, { ...m, n: Math.round(v) }, field(`m${i}`))} />
              <Num label="Centre X" tip="The point they turn round, in tiles from the map's left edge." value={m.cx} step={0.25} onChange={(v) => put(i, { ...m, cx: v }, field(`m${i}x`))} />
              <Num label="Centre Y" tip="The point they turn round, in tiles from the map's top edge." value={m.cy} step={0.25} onChange={(v) => put(i, { ...m, cy: v }, field(`m${i}y`))} />
              <Num label="Spread °" tip="How far round they fan out, in degrees. 360 shares a full circle evenly; less spreads them from the first to the last over that angle." value={m.a ?? 360} step={15} min={1} max={360} onChange={(v) => put(i, v >= 360 ? { k: 'radial', n: m.n, cx: m.cx, cy: m.cy } : { ...m, a: v }, field(`m${i}a`))} />
            </>}
          </div>
        </div>
      ))}
    </div>
  );
}

function Outliner({ tool, list }: { tool: CadTool; list: CadNode[] }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  /* front first (the last drawn on top), each group followed by its own shapes */
  const rows: { n: CadNode; p: E.NodePath; depth: number }[] = [];
  const add = (kids: CadNode[], base: E.NodePath) => {
    for (let i = kids.length - 1; i >= 0; i--) {
      const p = [...base, i];
      rows.push({ n: kids[i], p, depth: base.length });
      if (kids[i].kids) add(kids[i].kids!, p);
    }
  };
  add(list, []);
  if (!rows.length) return <p className="muted small cad-empty">No shapes yet. Draw one with the tools on the left.</p>;
  const toggle = (p: E.NodePath, key: 'hide' | 'lock') => {
    const n = E.getAt(list, p)!;
    const o = { ...n };
    if (o[key]) delete o[key]; else o[key] = 1;
    tool.update(p, o);
  };
  return (
    <ul className="cad-list" role="tree" aria-label="Shapes">
      {rows.map(({ n, p, depth }) => {
        const id = p.join('.');
        const on = tool.sel.some((s) => E.samePath(s, p));
        const icon = n.prim ? n.prim.k : n.kids ? (n.op === 'clip' ? 'crop' : n.op ?? 'group') : 'pen';
        return (
          <li
            key={id}
            role="treeitem"
            aria-selected={on}
            className={`cad-li${on ? ' on' : ''}${n.hide ? ' hidden' : ''}${drag !== null && p.length === 1 && drag !== p[0] ? ' drop' : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            data-tip={p.length === 1 ? 'Click to pick it, Shift-click to pick more. Double-click to rename; drag to change which is in front.' : 'Click to pick it, Shift-click to pick more. Double-click to rename.'}
            draggable={p.length === 1}
            onDragStart={() => setDrag(p[0])}
            onDragEnd={() => setDrag(null)}
            onDragOver={(e) => { if (drag !== null && p.length === 1) e.preventDefault(); }}
            onDrop={() => { if (drag !== null && p.length === 1) { tool.apply(E.moveTo(list, drag, p[0])); tool.select([[p[0]]]); } setDrag(null); }}
            onClick={(e) => {
              if (p.length > 1 && !E.samePath(tool.scope, E.parentOf(p))) { tool.scope = E.parentOf(p); }
              if (p.length === 1 && tool.scope.length) tool.scope = [];
              tool.select(e.shiftKey ? (on ? tool.sel.filter((s) => !E.samePath(s, p)) : [...tool.sel, p]) : [p]);
            }}
            onDoubleClick={() => setRenaming(id)}
          >
            <span className="cad-li-ico"><Icon d={ICONS[icon] ?? ICONS.pen} size={14} /></span>
            {renaming === id
              ? <input autoFocus className="cad-rename" defaultValue={n.name ?? ''} placeholder={E.kindOf(n)} maxLength={40} data-tip="Type a new name, then Enter. Empty goes back to its kind." onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} onBlur={(e) => { const o = { ...n }; if (e.target.value.trim()) o.name = e.target.value.trim(); else delete o.name; tool.update(p, o); setRenaming(null); }} />
              : <span className="cad-li-name">{E.labelOf(n)}{n.kids ? <span className="muted"> · {n.kids.length}{n.op === 'clip' ? ' clipped' : ''}</span> : null}{n.deadly ? ' · deadly' : n.ghost ? ' · ghost' : n.ow ? ' · one-way' : ''}</span>}
            {p.length === 1 && <button className="cad-mini" aria-label={n.hide ? 'Show' : 'Hide'} data-tip={n.hide ? 'Show it again in the editor.' : 'Hide it in the editor, to get at what is behind. It still plays.'} onClick={(e) => { e.stopPropagation(); toggle(p, 'hide'); }}><Icon d={ICONS[n.hide ? 'eyeoff' : 'eye']} size={14} /></button>}
            <button className="cad-mini" aria-label={n.lock ? 'Unlock' : 'Lock'} data-tip={n.lock ? 'Unlock: it can be picked on the map again.' : 'Lock: it can\'t be picked or moved on the map, so you don\'t grab it by mistake.'} onClick={(e) => { e.stopPropagation(); toggle(p, 'lock'); }}><Icon d={ICONS[n.lock ? 'lock' : 'unlock']} size={14} /></button>
          </li>
        );
      })}
    </ul>
  );
}

const SAMPLE_SVG = '<svg viewBox="0 0 100 100"><path d="M50 5 C80 5 95 30 95 50 S80 95 50 95 S5 70 5 50 S20 5 50 5 Z M50 30 A20 20 0 1 0 50.01 30 Z"/></svg>';
/* an SVG file as text, or why not (only .svg, at most 2 MB; it is read as text and only its shapes are used) */
export async function readSvgFile(f: File): Promise<string> {
  if (!/\.svg$/i.test(f.name) && f.type !== 'image/svg+xml') throw new Error('That isn’t an SVG file.');
  if (f.size > 2_000_000) throw new Error('That SVG is over 2 MB.');
  return f.text();
}
function SvgSheet({ tool, def, onDone }: { tool: CadTool; def: MapDef; onDone: () => void }) {
  const ctx = ctxOf(def);
  const [text, setText] = useState(tool.svgText);
  const [width, setWidth] = useState(() => Math.max(2, Math.round(ctx.w / 3)));
  const [detail, setDetail] = useState<Detail>(2);
  const [over, setOver] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (tool.svgText) { setText(tool.svgText); tool.svgText = ''; } }, [tool.svgText]);
  const left = CAD_MAP_PTS - cadBudget(def.drawn, ctx.w, ctx.h);
  const at = tool.hostCenter();
  const res = useMemo(() => (text.trim() ? importSvgFit(text, at, width, ctx, detail, left) : null), [text, width, detail, left, ctx.w, ctx.h, at[0], at[1]]);
  const load = async (f: File | undefined) => {
    if (!f) return;
    try { setText(await readSvgFile(f)); } catch (e) { tool.say((e as Error).message, true); }
  };
  const preview = useMemo(() => {
    if (!res || typeof res === 'string') return '';
    const ws = resolveNode(res.node, ctx);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const w of ws) for (const p of w.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const sz = Math.max(x1 - x0, y1 - y0, 0.1), k = 200 / sz;
    return ws.map((w) => [w.pts, ...(w.holes ?? [])].map((r) => `M${r.map((p) => `${(8 + (p[0] - x0) * k).toFixed(1)} ${(8 + (p[1] - y0) * k).toFixed(1)}`).join('L')}${w.closed ? 'Z' : ''}`).join('')).join('');
  }, [res]);
  return (
    <section className={`cad-sec cad-sheet${over ? ' drop' : ''}`} aria-label="Import SVG" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void load(e.dataTransfer.files[0]); }}>
      <div className="cad-sec-h"><b>Import SVG</b><button className="cad-mini" aria-label="Close" data-tip="Close without importing." onClick={onDone}>×</button></div>
      <div className="cad-row">
        <input ref={file} type="file" accept=".svg,image/svg+xml" hidden onChange={(e) => void load(e.target.files?.[0])} />
        <button className="btn sm" onClick={() => file.current?.click()} data-testid="svg-upload" data-tip="Pick an .svg file (2 MB at most). Only its shapes are used: no colours, text or images.">Upload SVG</button>
        <button className="btn sm ghost" data-tip="Fills in a small sample drawing, a blob with a hole, to try it out." onClick={() => setText(SAMPLE_SVG)}>Sample</button>
        <span className="muted small">or drop a file here</span>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} rows={3} placeholder="…or paste SVG markup or path data (M10 10 L…)" spellCheck={false} data-tip="Paste a whole SVG, or just a path's d data. In Figma: right-click, Copy as SVG." />
      <div className="cad-row">
        <Num label="Width (tiles)" tip="How wide the drawing is on the map, in tiles. Its height follows." value={width} step={0.5} min={0.5} max={200} onChange={(v) => v >= 0.5 && setWidth(v)} />
        <label className="cad-num cad-detail" data-tip="How closely the walls follow the drawing. Lower detail uses fewer points, so more fits in the map's point budget."><span>Detail: {DETAIL_NAMES[detail]}</span>
          <input type="range" min={0} max={2} step={1} value={detail} aria-label="Detail" data-testid="svg-detail" onChange={(e) => setDetail(Number(e.target.value) as Detail)} />
        </label>
      </div>
      {res && typeof res !== 'string' && (
        <div className="cad-svgprev">
          <svg viewBox="0 0 216 216" width={150} height={150} aria-label="Preview"><path d={preview} fill="#6a7aa0" fillRule="evenodd" stroke="#c8d3ef" strokeWidth={1} /></svg>
          <p className="small"><b data-testid="svg-points">{res.pts} / {res.budget} points</b><br /><span className="muted">{res.simplified ? `Simplified to fit${res.dropped ? `; ${res.dropped} specks dropped` : ''}.` : 'As drawn, curves kept.'}</span></p>
        </div>
      )}
      {typeof res === 'string' && <p className="small cad-warn">{res}</p>}
      <div className="cad-row">
        <button className="btn sm" disabled={!res || typeof res === 'string'} onClick={() => { if (res && typeof res !== 'string' && tool.add(res.node)) onDone(); }} data-testid="svg-import" data-tip="Puts the drawing on the map as one wall shape, in the middle of the view, as the preview shows.">Import</button>
        <button className="btn sm ghost" data-tip="Close without importing." onClick={onDone}>Cancel</button>
      </div>
    </section>
  );
}
/* the controls a text shape has: words, font, size, spacing, alignment, thickness or fill, bend */
function TextFields({ spec, onChange }: { spec: TextSpec; onChange: (s: TextSpec) => void }) {
  const font = FONT_BY_ID[spec.f] ?? FONT_BY_ID.basic;
  const stroke = font.kind === 'stroke';
  const set = (o: Partial<TextSpec>) => onChange({ ...spec, ...o });
  return (
    <>
      <textarea value={spec.s} maxLength={64} rows={2} onChange={(e) => set({ s: e.target.value })} onKeyDown={(e) => e.stopPropagation()} placeholder="Words (Enter for a new line)" aria-label="Text" data-tip="The words to build as walls, 64 characters at most. Enter starts a new line." />
      <div className="cad-num cad-font" data-tip="Each name is drawn in its own font. Line fonts are strokes of any thickness; filled fonts are solid letters."><span>Font</span>
        <FontPick value={font.id} onPick={(f) => set({ f })} testid="font-pick" />
      </div>
      <div className="cad-grid">
        <Num label="Size (tiles)" tip="How tall the capital letters are, in tiles." value={spec.z} step={0.5} min={0.5} max={30} onChange={(z) => z >= 0.5 && set({ z })} />
        <Num label="Letter spacing" tip="Extra space between letters, in tiles. Minus squeezes them together." value={spec.ls ?? 0} step={0.1} min={-5} max={10} onChange={(ls) => set({ ls })} />
        <Num label="Line spacing" tip="Space from one line to the next, times the letter size: 1.4 is normal." value={spec.lh ?? 1.4} step={0.1} min={0.5} max={4} onChange={(lh) => lh >= 0.5 && set({ lh })} />
        <Num label="Bend °" value={spec.b ?? 0} step={15} min={-300} max={300} tip="Bends the words round an arc: how many degrees the line turns through. 0 is straight; minus curves the other way." onChange={(b) => set({ b })} />
        {stroke
          ? <Num label="Thickness" tip="How thick the letters' lines are, in tiles." value={spec.t ?? 0.35} step={0.05} min={0.1} max={2} onChange={(t) => t >= 0.1 && set({ t })} />
          : spec.o ? <Num label="Ring" tip="How thick the outline round each letter is, in tiles." value={spec.t ?? 0.25} step={0.05} min={0.05} max={2} onChange={(t) => t >= 0.05 && set({ t })} /> : null}
      </div>
      <Seg label="Alignment" value={spec.al ?? 'l'} opts={[['l', 'Left'], ['c', 'Centre'], ['r', 'Right']]}
        tips={{ l: 'Lines start at the same left edge.', c: 'Each line is centred.', r: 'Lines end at the same right edge.' }} onPick={(al) => set({ al: al === 'l' ? undefined : al })} />
      {!stroke && <Seg label="Fill" value={spec.o ? 'o' : 'f'} opts={[['f', 'Filled'], ['o', 'Outline only']]}
        tips={{ f: 'Solid letters: each one is a wall.', o: 'Hollow letters: only a ring round each one, as thick as Ring.' }} onPick={(v) => set(v === 'o' ? { o: 1, t: spec.t ?? 0.25 } : { o: undefined })} />}
    </>
  );
}
function TextSheet({ tool, onDone }: { tool: CadTool; onDone: () => void }) {
  const [spec, setSpec] = useState<TextSpec>(() => {
    try { const v = JSON.parse(localStorage.getItem('tb.cad.text') || 'null'); if (v && typeof v.f === 'string') return { ...v, s: 'GO' }; } catch { /* first time */ }
    return { s: 'GO', f: 'basic', z: 3, t: 0.45 };
  });
  const [busy, setBusy] = useState(false);
  const keep = (s: TextSpec) => { setSpec(s); try { localStorage.setItem('tb.cad.text', JSON.stringify({ ...s, s: '' })); } catch { /* this visit */ } };
  /* the font loads as soon as it's picked; the words follow the pointer on the map, as they'd go down */
  useEffect(() => { void loadFont(spec.f).catch(() => {}); }, [spec.f]);
  useEffect(() => {
    const id = window.setTimeout(() => void tool.setTextGhost(spec), 120);
    return () => clearTimeout(id);
  }, [spec, tool]);
  useEffect(() => () => void tool.setTextGhost(null), [tool]);
  return (
    <section className="cad-sec cad-sheet" aria-label="Text">
      <div className="cad-sec-h"><b>Text as walls</b><span className="muted small">Click the map to put it there</span></div>
      <TextFields spec={spec} onChange={keep} />
      <div className="cad-row">
        <button className="btn sm" disabled={!spec.s.trim() || busy} onClick={async () => { setBusy(true); const ok = await tool.putText(spec); setBusy(false); if (ok) onDone(); }} data-testid="text-place" data-tip="Puts the words in the middle of the view. Or click the map to put them right there.">{busy ? 'Loading the font…' : 'Place'}</button>
        <button className="btn sm ghost" data-tip="Close without adding the words." onClick={onDone}>Cancel</button>
      </div>
      <p className="muted small cad-credits">{FONT_CREDITS} <a href="/fonts/LICENSES.txt" target="_blank" rel="noreferrer">Licences</a></p>
    </section>
  );
}
/* a text shape's own settings: change them and it's rebuilt in place */
function TextBlock({ tool, path, node }: { tool: CadTool; path: E.NodePath; node: CadNode }) {
  const [spec, setSpec] = useState<TextSpec>(node.text as TextSpec);
  const timer = useRef(0);
  const change = (s: TextSpec) => {
    setSpec(s);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void tool.putText(s, path), 180);
  };
  return (
    <div className="cad-block" aria-label="Text settings">
      <span className="muted small">Text (To path makes it plain walls)</span>
      <TextFields spec={spec} onChange={change} />
    </div>
  );
}

