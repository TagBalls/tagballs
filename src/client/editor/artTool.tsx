/* The Map art tool (Shift+B): draw pictures on the map (shared/mapArt.ts). Looks only: nothing drawn here changes how
 the map plays.

 Tools: Select (click, Shift-click, box; drag to move, corner handles to scale, the round handle to turn), Brush
 (smoothed freehand), Eraser (rubs paint out of the layer, or removes whole pieces), Fill (a shape's fill, or a room
 of the map's floor), Eyedropper, Box, Ellipse, Polygon (click points, double-click or Enter to close), Line, Arrow
 and Text (the Draw wall tool's fonts, stored as outlines), and Photo (upload, crop and turn: artImage.tsx; then a
 click places it). Every edit is one commit (undo, editing together).

 The panel: the tool's style (colour with recent colours, fill, size, opacity, smoothing), effects (glow, shadow,
 blur, gradient and pattern fills, animation) for new pieces or the picked ones, and the art layers (name, show,
 lock, opacity, blend, where it sits against the game, and its floor on a layered map). */
import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { isSolidChar } from '../../shared/map';
import {
  ANIM_LABEL, ART_ANIMS, ART_ANIM_MAX, ART_BLENDS, ART_LAYERS_MAX, ART_MAX_BYTES, ART_PATTERNS, ART_PLACES, ART_Q, ART_SKY_MAX, ART_WARN_BYTES,
  BLEND_LABEL, PLACE_LABEL, PLACE_TIP, artBytes, artCounts, cellOutline, encPts, itemBounds, localBox, newArtLayer, piecesToP, q, setScale,
  simplify, toLocal, toWorld, turnItem, moveItem, uq,
  type ArtAnim, type ArtBlend, type ArtFx, type ArtItem, type ArtLayer, type ArtPaint, type ArtPlace, type MapArt, type Pt,
} from '../../shared/mapArt';
import { HINT_LAYER, hintLayerOf } from '../../shared/mapHints';
/* art layers the maker may have: the hints' own layer takes one */
const artLayersFree = (d: MapDef) => ART_LAYERS_MAX - (hintLayerOf(d.art) ? 1 : 0);
import { drawArtItem, hitArtItem, itemCorners } from '../game/mapArt';
import { artImage, artImageGone, onArtImages } from '../game/artImages';
import { MAP_IMG_BYTES, MAP_IMG_MAX, imageIdsOf } from '../../shared/mapImages';
import { useMe } from '../lib/me';
import { ImageDialog, type Placing } from './artImage';
import { MAP_PHOTOS_LIVE } from '../../shared/mapPhotosLive';
import { TEXT_FONTS, buildText, loadFont } from './cadText';
import { FontPick } from './fontPick';
import './cad.css';
import './art.css';
import { FoldBtn } from './panelFold';
export { IArt } from './toolBits';
import { confirmUi } from '../ui/confirmUi';

interface ArtHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  /* CSS pixels per tile */
  scale: () => number;
  /* the map floor being edited, and how many the map has */
  floor: () => number;
  floors: () => number;
  /* the colour of the editor's canvas at a map point (eyedropper on the map itself) */
  pixel: (p: Pt) => string | null;
}
type ArtSub = 'select' | 'brush' | 'erase' | 'fill' | 'pick' | 'rect' | 'ell' | 'poly' | 'line' | 'arrow' | 'text' | 'image';
const ART_SUBS: { id: ArtSub; name: string; key: string; hint: string }[] = [
  { id: 'select', name: 'Select', key: '1', hint: 'Click a piece, Shift-click for more, drag a box. Drag to move, corners to scale, the dot to turn.' },
  { id: 'brush', name: 'Brush', key: '2', hint: 'Drag to paint. [ ] size.' },
  { id: 'erase', name: 'Eraser', key: '3', hint: 'Drag to rub out paint on this layer.' },
  { id: 'fill', name: 'Fill', key: '4', hint: 'Click a shape to fill it, or a room of the map to paint its floor.' },
  { id: 'pick', name: 'Eyedropper', key: '5', hint: 'Click to take a color. Alt-click works with any art tool.' },
  { id: 'rect', name: 'Box', key: '6', hint: 'Drag a box. Shift: square. Alt: from the middle.' },
  { id: 'ell', name: 'Ellipse', key: '7', hint: 'Drag an ellipse. Shift: circle. Alt: from the middle.' },
  { id: 'poly', name: 'Polygon', key: '8', hint: 'Click points. Double-click, Enter or the first point closes it.' },
  { id: 'line', name: 'Line', key: '9', hint: 'Drag a line. Shift: 15° steps.' },
  { id: 'arrow', name: 'Arrow', key: '', hint: 'Drag an arrow. Shift: 15° steps.' },
  { id: 'text', name: 'Text', key: '', hint: 'Type below, then click the map to place it.' },
  /* (photos are off for now, shared/mapPhotosLive.ts: the button shows, greyed, with why) */
  { id: 'image', name: 'Photo', key: '', hint: 'Upload a photo, then click the map to place it.' },
];
interface Mods { shiftKey: boolean; altKey: boolean; ctrlKey?: boolean; metaKey?: boolean; button?: number; detail?: number }
/* the tool's style: what new pieces get, and what the panel shows for the picked ones */
interface ArtStyle {
  c: string;
  f: string;
  stroke: boolean;
  fill: boolean;
  /* line width and corner radius in 1/ART_Q tiles */
  w: number;
  o: number;
  smooth: number;
  fx: ArtFx;
  fp: ArtPaint | null;
  cr: number;
}
type Drag =
  | { k: 'move'; start: Pt; base: ArtItem[] }
  | { k: 'scale'; base: ArtItem[]; anchor: Pt; corner: Pt; local: boolean }
  | { k: 'turn'; base: ArtItem[]; c: Pt; a0: number }
  | { k: 'box'; start: Pt; end: Pt; add: boolean }
  | { k: 'shape'; start: Pt; end: Pt; mods: Mods }
  | { k: 'stroke'; pts: Pt[]; last: Pt; er: boolean }
  | { k: 'rub'; group: string };

const RECENT_KEY = 'tb.art.recent';
const STYLE_KEY = 'tb.art.style';
const readRecent = (): string[] => { try { const l = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(l) ? l.filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c)).slice(0, 10) : []; } catch { return []; } };
const DEFAULT_STYLE: ArtStyle = { c: '#ffd23f', f: '#3a7bd5', stroke: true, fill: true, w: 6, o: 1, smooth: 0.5, fx: {}, fp: null, cr: 0 };
const readStyle = (): ArtStyle => { try { return { ...DEFAULT_STYLE, ...JSON.parse(localStorage.getItem(STYLE_KEY) || '{}') }; } catch { return { ...DEFAULT_STYLE }; } };
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ERASE_SIZES = [4, 8, 16, 32, 64];

export class ArtTool {
  sub: ArtSub = 'brush';
  style: ArtStyle = readStyle();
  recent: string[] = readRecent();
  /* the art layer drawn on (its id), and the picked pieces in it (their numbers) */
  active: string | null = null;
  sel: number[] = [];
  eraseItems = false;
  eraseW = 16;
  text = { s: 'TagBalls', f: 'archivoblack', z: 1.5 };
  /* the shape being drawn, out to the cursor, and a polygon's points so far */
  drag: Drag | null = null;
  poly: Pt[] | null = null;
  hover: Pt | null = null;
  /* the picked pieces as they look mid-drag (drawn live; the layer's picture leaves them out) */
  moving: ArtItem[] | null = null;
  /* animations play in the editor */
  playing = false;
  /* a photo uploaded and waiting for its click on the map, and the upload dialog */
  placing: Placing | null = null;
  dialog = false;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: ArtHost) {
    /* photos drawn once they load */
    onArtImages(() => host.redraw());
  }
  on(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  changed() {
    for (const f of this.subs) f();
    this.host.redraw();
  }

  /* ---------- the map's art ---------- */
  /* (the map's hints, shared/mapHints.ts, are an art layer of their own: the Hints tool's, never listed or drawn on here) */
  private artSeen: { src: MapArt | undefined; out: MapArt } | null = null;
  art(): MapArt {
    const a = this.host.def().art;
    if (!this.artSeen || this.artSeen.src !== a) this.artSeen = { src: a, out: !a ? { layers: [] } : hintLayerOf(a) ? { ...a, layers: a.layers.filter((L) => L.id !== HINT_LAYER) } : a };
    return this.artSeen.out;
  }
  layers(): ArtLayer[] { return this.art().layers; }
  layer(): ArtLayer | null {
    const L = this.layers();
    return L.find((l) => l.id === this.active) ?? L[L.length - 1] ?? null;
  }
  /* a layer that can be drawn on: the active one, or a new one on an empty map */
  private drawLayer(): ArtLayer | null {
    let L = this.layer();
    if (!L) {
      const fl = this.host.floors() > 1 ? this.host.floor() : undefined;
      L = newArtLayer('under', 'Floor art', [], fl);
      /* (the layer made for the first stroke and the stroke are one History step: joinGroup) */
      this.joinGroup = `art-new-${++this.seq}`;
      this.put({ layers: [L] }, this.joinGroup, true);
      this.active = L.id;
    }
    if (L.lock) { this.host.say('This art layer is locked. Unlock it in Layers.', true); return null; }
    if (L.hide) { this.host.say('This art layer is hidden. Show it in Layers.', true); return null; }
    this.active = L.id;
    return L;
  }
  /* the map with new art, if it fits */
  /* the group of a layer just made for the stroke being drawn, which the stroke's own change joins (till pointer up) */
  private joinGroup: string | null = null;
  private put(next: MapArt, group?: string, quiet = false): boolean {
    const cur = this.host.def().art, hl = hintLayerOf(cur), decor = next.decor ?? cur?.decor;
    const art: MapArt = { ...next, layers: hl ? [...next.layers, hl] : next.layers, ...(decor ? { decor } : {}) };
    const bytes = artBytes(art);
    if (bytes > ART_MAX_BYTES && bytes > artBytes(this.host.def().art)) {
      if (!quiet) this.host.say(`Map art is full (${ART_MAX_BYTES / 1000} KB). Remove some, or use simpler strokes.`, true);
      return false;
    }
    const d = this.host.def();
    this.host.commit({ ...d, art: art.layers.length || art.decor ? art : undefined }, group ?? this.joinGroup ?? undefined);
    return true;
  }
  private setLayers(fn: (L: ArtLayer[]) => ArtLayer[], group?: string) {
    return this.put({ layers: fn(this.layers()) }, group);
  }
  private editLayer(id: string, fn: (L: ArtLayer) => ArtLayer, group?: string) {
    return this.setLayers((ls) => ls.map((L) => (L.id === id ? fn(L) : L)), group);
  }
  private addItem(it: ArtItem) {
    const L = this.drawLayer();
    if (!L) return false;
    const lay = this.layer()!;
    if (it.fx?.an && artCounts(this.art()).anim >= ART_ANIM_MAX) { it = { ...it, fx: { ...it.fx, an: undefined, sp: undefined } }; this.host.say(`A map can have ${ART_ANIM_MAX} animated pieces.`, true); }
    const ok = this.editLayer(lay.id, (l) => ({ ...l, items: [...l.items, tidyItem(it)] }));
    if (ok) this.useColor(it.c ?? it.f);
    return ok;
  }
  useColor(c?: string) {
    if (!c) return;
    this.recent = [c, ...this.recent.filter((x) => x !== c)].slice(0, 10);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(this.recent)); } catch { /* storage off */ }
  }
  private saveStyle() {
    try { localStorage.setItem(STYLE_KEY, JSON.stringify(this.style)); } catch { /* storage off */ }
  }

  /* ---------- layers (the panel) ---------- */
  select(id: string) {
    this.active = id;
    this.sel = [];
    this.changed();
  }
  addLayer(at: ArtPlace) {
    const ls = this.layers();
    if (ls.length >= artLayersFree(this.host.def())) return this.host.say(`A map can have ${ART_LAYERS_MAX} art layers.`, true);
    const n = ls.filter((l) => l.at === at).length + 1;
    const fl = this.host.floors() > 1 ? this.host.floor() : undefined;
    const L = newArtLayer(at, `${at === 'under' ? 'Floor art' : at === 'over' ? 'Over art' : 'Sky'}${n > 1 ? ` ${n}` : ''}`, ls.map((l) => l.id), fl);
    if (this.setLayers((l) => [...l, L])) { this.active = L.id; this.sel = []; this.changed(); }
  }
  patchLayer(id: string, p: Partial<ArtLayer>, group?: string) {
    this.editLayer(id, (L) => {
      const n = { ...L, ...p } as ArtLayer;
      for (const k of Object.keys(p) as (keyof ArtLayer)[]) if (p[k] === undefined) delete n[k];
      if (n.at === 'sky' && (n.op ?? 1) > ART_SKY_MAX) n.op = ART_SKY_MAX;
      if (n.op !== undefined && n.op >= 1) delete n.op;
      if (n.bl === 'normal') delete n.bl;
      return n;
    }, group);
    this.changed();
  }
  removeLayer(id: string) {
    this.setLayers((ls) => ls.filter((l) => l.id !== id));
    if (this.active === id) { this.active = null; this.sel = []; }
    this.changed();
  }
  moveLayer(id: string, dir: 1 | -1) {
    const ls = [...this.layers()], i = ls.findIndex((l) => l.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= ls.length) return;
    [ls[i], ls[j]] = [ls[j], ls[i]];
    this.setLayers(() => ls);
    this.changed();
  }

  /* ---------- the style ---------- */
  setSub(s: ArtSub) {
    if (this.sub === s) return;
    this.cancel();
    this.sub = s;
    if (s !== 'select') this.sel = [];
    if (s !== 'image') this.placing = null;
    this.changed();
  }
  /* changes the style; picked pieces take it at once */
  setStyle(p: Partial<ArtStyle>, group = `art-style-${Object.keys(p).join('')}`) {
    this.style = { ...this.style, ...p };
    this.saveStyle();
    const L = this.layer();
    if (this.sel.length && L && !L.lock) {
      const set = new Set(this.sel);
      let anim = artCounts(this.art()).anim;
      this.editLayer(L.id, (l) => ({ ...l, items: l.items.map((it, i) => {
        if (!set.has(i)) return it;
        /* a photo takes only the opacity */
        if (it.k === 'img') return p.o !== undefined ? tidyItem({ ...it, o: this.style.o < 1 ? this.style.o : undefined }) : it;
        const n: ArtItem = { ...it };
        if (p.c !== undefined || p.stroke !== undefined) { if (this.style.stroke || it.k === 'path' && !it.z) n.c = this.style.c; else delete n.c; }
        if (p.f !== undefined || p.fill !== undefined) { if (this.style.fill && (it.k !== 'path' || it.z)) n.f = this.style.f; else if (it.k !== 'path' || it.z) delete n.f; }
        if (p.w !== undefined) n.w = this.style.w;
        if (p.o !== undefined) n.o = this.style.o;
        if (p.cr !== undefined && it.k === 'rect') n.cr = this.style.cr || undefined;
        if (p.fx !== undefined) {
          const want = !!this.style.fx.an, had = !!it.fx?.an;
          const fx = { ...this.style.fx };
          if (want && !had && anim >= ART_ANIM_MAX) { delete fx.an; delete fx.sp; } else if (want && !had) anim++;
          n.fx = fx;
        }
        if (p.fp !== undefined) n.fp = this.style.fp ?? undefined;
        if (!n.c && !n.f) return it;
        return tidyItem(n);
      }) }), group);
    }
    this.changed();
  }
  /* the style of a picked piece, shown in the panel */
  private styleFrom(it: ArtItem) {
    if (it.k === 'img') { this.style = { ...this.style, o: it.o ?? 1 }; return; }
    this.style = {
      ...this.style,
      ...(it.c ? { c: it.c } : {}), ...(it.f ? { f: it.f } : {}),
      stroke: !!it.c, fill: !!it.f, w: it.w ?? this.style.w, o: it.o ?? 1, fx: { ...(it.fx ?? {}) }, fp: it.fp ? { ...it.fp } : null, cr: it.cr ?? 0,
    };
  }
  /* the style for a new piece of this kind */
  private newStyle(kind: 'stroke' | 'shape' | 'line'): Partial<ArtItem> {
    const s = this.style;
    const fx = Object.keys(s.fx).length ? { ...s.fx } : undefined;
    const base: Partial<ArtItem> = { ...(s.o < 1 ? { o: s.o } : {}), ...(fx ? { fx } : {}) };
    if (kind === 'shape') {
      const fill = s.fill || !s.stroke;
      return { ...base, ...(s.stroke ? { c: s.c, w: s.w } : {}), ...(fill ? { f: s.fill ? s.f : s.c } : {}), ...(fill && s.fp ? { fp: { ...s.fp } } : {}) };
    }
    return { ...base, c: s.c, w: s.w };
  }

  /* ---------- picking ---------- */
  private tol() { return Math.max(0.08, 6 / this.host.scale()); }
  /* the top piece of the active layer under p */
  hitIn(L: ArtLayer, p: Pt): number {
    for (let i = L.items.length - 1; i >= 0; i--) if (!L.items[i].er && hitArtItem(L.items[i], p, this.tol())) return i;
    return -1;
  }
  /* the Pointer: the top piece on any visible, unlocked layer of this floor under p (sky, then over, then under) */
  pickAt(p: Pt, place?: 'under' | 'top'): { layer: string; i: number } | null {
    const fl = this.host.floors() > 1 ? this.host.floor() : 0;
    const rank = (L: ArtLayer) => (L.at === 'sky' ? 2 : L.at === 'over' ? 1 : 0);
    const ls = this.layers().filter((L) => !L.hide && !L.lock && (L.fl ?? 0) === fl && (place === undefined || (place === 'under') === (L.at === 'under')));
    const order = ls.map((L, k) => ({ L, k })).sort((a, b) => rank(b.L) - rank(a.L) || b.k - a.k);
    for (const { L } of order) {
      const i = this.hitIn(L, p);
      if (i >= 0) return { layer: L.id, i };
    }
    return null;
  }
  selected(): ArtItem[] {
    const L = this.layer();
    return L ? this.sel.map((i) => L.items[i]).filter(Boolean) : [];
  }
  /* the picked pieces' box on the map, and its handles: corners and the turn dot */
  selBox(items = this.moving ?? this.selected()) {
    if (!items.length) return null;
    if (items.length === 1 && !this.moving) {
      const c = itemCorners(items[0], 0.08);
      const top: Pt = [(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2];
      const mid: Pt = [(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2];
      const up = [top[0] - mid[0], top[1] - mid[1]], L = Math.hypot(up[0], up[1]) || 1, off = 22 / this.host.scale();
      return { corners: c, turn: [top[0] + (up[0] / L) * off, top[1] + (up[1] / L) * off] as Pt, center: mid, local: true };
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of items) {
      const b = itemBounds(it, false);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    const corners: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    return { corners, turn: [(x0 + x1) / 2, y0 - 22 / this.host.scale()] as Pt, center: [(x0 + x1) / 2, (y0 + y1) / 2] as Pt, local: false };
  }

  /* ---------- pointer ---------- */
  cancel() {
    this.drag = null;
    this.poly = null;
    this.moving = null;
    this.host.redraw();
  }
  onDown(w: Pt, e: Mods) {
    this.joinGroup = null;
    this.hover = w;
    if (e.button === 1) return;
    /* Alt-click: the eyedropper, with any art tool */
    if ((e.altKey && this.sub !== 'rect' && this.sub !== 'ell') || this.sub === 'pick') return this.pick(w);
    const L = this.layer();
    switch (this.sub) {
      case 'select': {
        if (!L) return;
        const box = this.selBox();
        const near = (p: Pt) => dist(p, w) * this.host.scale() < 9;
        if (box && !L.lock) {
          if (near(box.turn)) {
            this.drag = { k: 'turn', base: this.selected(), c: box.center, a0: Math.atan2(w[1] - box.center[1], w[0] - box.center[0]) };
            return this.changed();
          }
          const ci = box.corners.findIndex(near);
          if (ci >= 0) {
            const base = this.selected();
            if (box.local) {
              const it = base[0], b = localBox(it);
              const lc: Pt[] = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
              this.drag = { k: 'scale', base, anchor: lc[(ci + 2) % 4], corner: lc[ci], local: true };
            } else this.drag = { k: 'scale', base, anchor: box.corners[(ci + 2) % 4], corner: box.corners[ci], local: false };
            return this.changed();
          }
        }
        const hit = this.hitIn(L, w);
        if (hit >= 0) {
          if (e.shiftKey) this.sel = this.sel.includes(hit) ? this.sel.filter((i) => i !== hit) : [...this.sel, hit];
          else if (!this.sel.includes(hit)) this.sel = [hit];
          if (this.sel.length === 1) this.styleFrom(L.items[this.sel[0]]);
          if (!L.lock && this.sel.includes(hit)) this.drag = { k: 'move', start: w, base: this.selected() };
          return this.changed();
        }
        if (!e.shiftKey) this.sel = [];
        this.drag = { k: 'box', start: w, end: w, add: e.shiftKey };
        return this.changed();
      }
      case 'brush': {
        if (!this.drawLayer()) return;
        this.drag = { k: 'stroke', pts: [w], last: w, er: false };
        return this.changed();
      }
      case 'erase': {
        if (!this.drawLayer()) return;
        if (this.eraseItems) {
          this.drag = { k: 'rub', group: `art-rub-${++this.seq}` };
          this.rubAt(w);
          return;
        }
        this.drag = { k: 'stroke', pts: [w], last: w, er: true };
        return this.changed();
      }
      case 'fill': return this.fillAt(w);
      case 'text': return void this.placeText(w);
      case 'image': return this.placeImage(w);
      case 'poly': {
        if (!this.drawLayer()) return;
        if (e.button === 2) return this.cancel();
        const p = this.snapAngle(this.poly?.[this.poly.length - 1], w, e);
        if (this.poly && this.poly.length >= 3 && (dist(p, this.poly[0]) * this.host.scale() < 9 || (e.detail ?? 0) >= 2)) return this.closePoly();
        if (this.poly && this.poly.length && dist(p, this.poly[this.poly.length - 1]) < 0.02) return;
        this.poly = [...(this.poly ?? []), p];
        return this.changed();
      }
      default: {
        if (!this.drawLayer()) return;
        this.drag = { k: 'shape', start: w, end: w, mods: e };
        return this.changed();
      }
    }
  }
  onMove(w: Pt, e: Mods) {
    this.hover = w;
    const d = this.drag;
    if (!d) return this.host.redraw();
    if (d.k === 'stroke') {
      /* smoothing: the brush trails the pointer a little, which irons out the shake */
      const k = 1 - Math.min(0.85, this.style.smooth * 0.85);
      const p: Pt = [d.last[0] + (w[0] - d.last[0]) * k, d.last[1] + (w[1] - d.last[1]) * k];
      if (dist(p, d.pts[d.pts.length - 1]) * this.host.scale() >= 1.5) d.pts.push(p);
      d.last = p;
    } else if (d.k === 'rub') this.rubAt(w);
    else if (d.k === 'box') d.end = w;
    else if (d.k === 'shape') { d.end = w; d.mods = e; }
    else if (d.k === 'move') this.moving = d.base.map((it) => moveItem(it, w[0] - d.start[0], w[1] - d.start[1]));
    else if (d.k === 'turn') {
      let deg = ((Math.atan2(w[1] - d.c[1], w[0] - d.c[0]) - d.a0) * 180) / Math.PI;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      this.moving = d.base.map((it) => turnItem(it, d.c[0], d.c[1], Math.round(deg)));
    } else if (d.k === 'scale') {
      if (d.local) {
        const it = d.base[0], lp = toLocal(it, w);
        const ex = d.corner[0] - d.anchor[0], ey = d.corner[1] - d.anchor[1];
        let kx = Math.abs(ex) > 1e-6 ? (lp[0] - d.anchor[0]) / ex : 1, ky = Math.abs(ey) > 1e-6 ? (lp[1] - d.anchor[1]) / ey : 1;
        if (e.shiftKey || it.txt || it.k === 'img') { const k = Math.max(Math.abs(kx), Math.abs(ky)); kx = Math.sign(kx || 1) * k; ky = Math.sign(ky || 1) * k; }
        kx = Math.sign(kx || 1) * Math.max(0.02, Math.abs(kx));
        ky = Math.sign(ky || 1) * Math.max(0.02, Math.abs(ky));
        const wa = toWorld(it, d.anchor);
        const n = setScale({ ...it }, (it.sx ?? 1) * kx, (it.sy ?? 1) * ky);
        /* the anchor corner stays put */
        const wa2 = toWorld(n, d.anchor);
        this.moving = [moveItem(n, wa[0] - wa2[0], wa[1] - wa2[1])];
      } else {
        const k = Math.max(0.02, dist(w, d.anchor) / Math.max(1e-6, dist(d.corner, d.anchor)));
        this.moving = d.base.map((it) => turnItem(it, d.anchor[0], d.anchor[1], 0, k));
      }
    }
    this.host.redraw();
  }
  onUp(w: Pt, e: Mods) {
    /* (what this up commits still joins a layer made on the way down; anything after doesn't) */
    const jg = this.joinGroup;
    queueMicrotask(() => { if (this.joinGroup === jg) this.joinGroup = null; });
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    const L = this.layer();
    if (d.k === 'stroke') this.finishStroke(d.pts.length > 1 ? [...d.pts, w] : d.pts, d.er);
    else if (d.k === 'box' && L) {
      const x0 = Math.min(d.start[0], d.end[0]), x1 = Math.max(d.start[0], d.end[0]), y0 = Math.min(d.start[1], d.end[1]), y1 = Math.max(d.start[1], d.end[1]);
      if (x1 - x0 > 0.05 || y1 - y0 > 0.05) {
        const inBox = L.items.map((it, i) => ({ b: itemBounds(it, false), i })).filter(({ b }) => b.x0 >= x0 && b.x1 <= x1 && b.y0 >= y0 && b.y1 <= y1).map(({ i }) => i).filter((i) => !L.items[i].er);
        this.sel = d.add ? [...new Set([...this.sel, ...inBox])] : inBox;
        if (this.sel.length === 1) this.styleFrom(L.items[this.sel[0]]);
      }
    } else if (d.k === 'shape') this.finishShape(d.start, w, e);
    else if ((d.k === 'move' || d.k === 'turn' || d.k === 'scale') && L && this.moving) {
      const moved = this.moving;
      this.moving = null;
      if (JSON.stringify(moved) !== JSON.stringify(d.base)) {
        const at = new Map(this.sel.map((i, k) => [i, moved[k]]));
        this.editLayer(L.id, (l) => ({ ...l, items: l.items.map((it, i) => at.get(i) ?? it) }));
      }
    }
    this.moving = null;
    this.changed();
  }
  
  /* Shift: lines snap to 15° steps */
  private snapAngle(from: Pt | undefined, p: Pt, e: Mods): Pt {
    if (!from || !e.shiftKey) return p;
    const a = Math.round(Math.atan2(p[1] - from[1], p[0] - from[0]) / (Math.PI / 12)) * (Math.PI / 12), L = dist(from, p);
    return [from[0] + Math.cos(a) * L, from[1] + Math.sin(a) * L];
  }
  private finishStroke(raw: Pt[], er: boolean) {
    const eps = Math.max(0.01, 0.9 / this.host.scale());
    const pts = raw.length > 2 ? simplify(raw, eps) : raw.length === 1 ? [raw[0], raw[0]] : raw;
    const o: Pt = [Math.round(pts[0][0] * ART_Q) / ART_Q, Math.round(pts[0][1] * ART_Q) / ART_Q];
    const local = pts.map((p) => [p[0] - o[0], p[1] - o[1]] as Pt);
    const it: ArtItem = er
      ? { k: 'path', x: q(o[0]), y: q(o[1]), p: encPts(local), sm: 1, er: 1, w: this.eraseW }
      : { k: 'path', x: q(o[0]), y: q(o[1]), p: encPts(local), sm: 1, ...this.newStyle('stroke') };
    this.addItem(it);
  }
  /* the item a shape drag makes (also drawn live while dragging) */
  shapeItem(a: Pt, b0: Pt, e: Mods): ArtItem | null {
    const sub = this.sub;
    if (sub === 'line' || sub === 'arrow') {
      const b = this.snapAngle(a, b0, e);
      if (dist(a, b) < 0.05) return null;
      const o: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      return { k: 'path', x: q(o[0]), y: q(o[1]), p: encPts([[a[0] - o[0], a[1] - o[1]], [b[0] - o[0], b[1] - o[1]]]), ...(sub === 'arrow' ? { ah: 1 as const } : {}), ...this.newStyle('line') };
    }
    if (sub !== 'rect' && sub !== 'ell') return null;
    let dx = b0[0] - a[0], dy = b0[1] - a[1];
    if (e.shiftKey) { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * m; dy = Math.sign(dy || 1) * m; }
    const w = e.altKey ? Math.abs(dx) * 2 : Math.abs(dx), h = e.altKey ? Math.abs(dy) * 2 : Math.abs(dy);
    if (w < 0.05 && h < 0.05) return null;
    const c: Pt = e.altKey ? a : [a[0] + dx / 2, a[1] + dy / 2];
    return { k: sub, x: q(c[0]), y: q(c[1]), p: [Math.max(1, q(w)), Math.max(1, q(h))], ...(sub === 'rect' && this.style.cr ? { cr: this.style.cr } : {}), ...this.newStyle('shape') };
  }
  private finishShape(a: Pt, b: Pt, e: Mods) {
    const it = this.shapeItem(a, b, e);
    if (it) this.addItem(it);
  }
  /* the polygon being drawn as an item (open, out to the cursor) */
  polyItem(close = false): ArtItem | null {
    const pts = this.poly ? [...this.poly, ...(close || !this.hover ? [] : [this.hover])] : [];
    if (pts.length < 2) return null;
    const o = pts[0];
    const base = { k: 'path' as const, x: q(o[0]), y: q(o[1]), p: encPts(pts.map((p) => [p[0] - o[0], p[1] - o[1]] as Pt)) };
    return close || pts.length >= 3 ? { ...base, z: 1, ...this.newStyle('shape') } : { ...base, ...this.newStyle('line') };
  }
  private closePoly() {
    const it = this.polyItem(true);
    this.poly = null;
    if (it && it.p.length >= 6) this.addItem(it);
    this.changed();
  }

  private pick(w: Pt) {
    /* a piece's colour, top layer first, or the map's own colour there */
    for (const L of [...this.layers()].reverse()) {
      if (L.hide) continue;
      for (let i = L.items.length - 1; i >= 0; i--) {
        const it = L.items[i];
        if (it.er || !hitArtItem(it, w, this.tol())) continue;
        const c = it.f ?? it.c;
        if (c) return this.took(c);
      }
    }
    const c = this.host.pixel(w);
    if (c) this.took(c);
  }
  private took(c: string) {
    if (this.sub === 'fill' || (this.style.fill && !this.style.stroke)) this.style = { ...this.style, f: c };
    else this.style = { ...this.style, c };
    this.useColor(c);
    this.saveStyle();
    this.host.say(`Color ${c}.`);
    this.changed();
  }

  private rubAt(w: Pt) {
    const L = this.layer();
    if (!L || L.lock || this.drag?.k !== 'rub') return;
    const r = Math.max(uq(this.eraseW) / 2, this.tol());
    const gone = new Set<number>();
    L.items.forEach((it, i) => { if (hitArtItem(it, w, r)) gone.add(i); });
    if (!gone.size) return;
    this.editLayer(L.id, (l) => ({ ...l, items: l.items.filter((_, i) => !gone.has(i)) }), this.drag.group);
    this.sel = [];
    this.changed();
  }

  /* Fill: a shape's fill, or a new floor region: the room of open floor around the clicked tile */
  private fillAt(w: Pt) {
    const L = this.drawLayer();
    if (!L) return;
    const lay = this.layer()!;
    const s = this.style;
    const i = this.hitIn(lay, w);
    if (i >= 0) {
      const it = lay.items[i];
      if (it.k === 'path' && !it.z) return this.host.say('Lines have no inside. Pick a box, an ellipse or a closed shape.', true);
      if (it.k === 'img') return this.host.say('Photos can’t be filled.', true);
      this.editLayer(lay.id, (l) => ({ ...l, items: l.items.map((x, k) => (k === i ? tidyItem({ ...x, f: s.f, fp: s.fp ? { ...s.fp } : undefined }) : x)) }));
      this.useColor(s.f);
      return this.changed();
    }
    const d = this.host.def();
    const H = d.tiles.length, W = Math.max(0, ...d.tiles.map((r) => r.length));
    const cx = Math.floor(w[0]), cy = Math.floor(w[1]);
    const open = (x: number, y: number) => { const c = d.tiles[y]?.[x]; return c !== undefined && c !== ' ' && !isSolidChar(c); };
    if (!open(cx, cy)) return this.host.say('Click open floor (or a shape) to fill it.', true);
    const cells = new Uint8Array(W * H);
    const st = [cy * W + cx];
    cells[st[0]] = 1;
    let n = 0;
    while (st.length && n < 60000) {
      const k = st.pop()!;
      n++;
      const x = k % W, y = (k / W) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || cells[ny * W + nx] || !open(nx, ny)) continue;
        cells[ny * W + nx] = 1;
        st.push(ny * W + nx);
      }
    }
    const rings = cellOutline(cells, W, H);
    if (!rings.length) return;
    let x0 = Infinity, y0 = Infinity;
    for (const r of rings) for (const p of r) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); }
    const it: ArtItem = { k: 'path', x: q(x0), y: q(y0), z: 1, ...piecesToP(rings.map((r) => r.map((p) => [p[0] - x0, p[1] - y0] as Pt))), f: s.f, ...(s.fp ? { fp: { ...s.fp } } : {}), ...(s.o < 1 ? { o: s.o } : {}), ...(Object.keys(s.fx).length ? { fx: { ...s.fx } } : {}) };
    if (this.addItem(it)) this.host.say(`Filled ${n} tiles of floor.`);
  }

  /* the photos the map uses */
  images(): string[] { return imageIdsOf(this.art()); }
  /* the uploaded photo, as it would go down at w */
  imageItem(w: Pt): ArtItem | null {
    const p = this.placing;
    if (!p) return null;
    return tidyItem({ k: 'img', x: q(w[0]), y: q(w[1]), p: [Math.max(1, q(p.w)), Math.max(1, q(p.h))], im: p.id, r: p.r || undefined, o: this.style.o < 1 ? this.style.o : undefined });
  }
  startPlacing(p: Placing) {
    this.dialog = false;
    this.sub = 'image';
    this.placing = p;
    this.host.say('Click the map to place the photo.');
    this.changed();
  }
  private placeImage(w: Pt) {
    const it = this.imageItem(w);
    if (!it) { this.dialog = true; return this.changed(); }
    const ids = this.images();
    if (!ids.includes(it.im!) && ids.length >= MAP_IMG_MAX) return this.host.say(`A map can have ${MAP_IMG_MAX} photos.`, true);
    if (!this.drawLayer()) return;
    if (this.addItem(it)) {
      this.placing = null;
      this.sub = 'select';
      this.sel = [this.layer()!.items.length - 1];
      this.changed();
    }
  }

  async placeText(w: Pt) {
    if (!this.drawLayer()) return;
    const t = this.text;
    const font = TEXT_FONTS.find((f) => f.id === t.f) ?? TEXT_FONTS[0];
    let data: Awaited<ReturnType<typeof loadFont>> = null;
    try { data = await loadFont(font.id); } catch (e) { return this.host.say((e as Error).message, true); }
    const node = buildText({ s: t.s, f: font.id, z: t.z, al: 'c', t: Math.max(0.08, t.z * 0.12) }, data, [0, 0], { w: 4000, h: 4000 });
    if (typeof node === 'string') return this.host.say(node, true);
    const pieces: Pt[][] = [];
    let cur: Pt[] = [];
    for (const c of (node as { path?: unknown[] }).path ?? []) {
      const cmd = c as [string, number, number];
      if (cmd[0] === 'M') { if (cur.length) pieces.push(cur); cur = [[cmd[1], cmd[2]]]; }
      else if (cmd[0] === 'L') cur.push([cmd[1], cmd[2]]);
    }
    if (cur.length) pieces.push(cur);
    if (!pieces.length) return this.host.say('None of those letters are in this font.', true);
    const s = this.style;
    const outline = font.kind === 'outline';
    const it: ArtItem = {
      k: 'path', x: q(w[0]), y: q(w[1]), ...piecesToP(pieces),
      ...(outline ? { z: 1 as const, nz: 1 as const, f: s.fill || !s.stroke ? s.f : s.c, ...(s.fp ? { fp: { ...s.fp } } : {}), ...(s.stroke && s.fill ? { c: s.c, w: Math.max(1, Math.round(s.w / 2)) } : {}) } : { c: s.c, w: Math.max(2, q(t.z * 0.12)) }),
      ...(s.o < 1 ? { o: s.o } : {}), ...(Object.keys(s.fx).length ? { fx: { ...s.fx } } : {}),
      txt: { s: t.s.slice(0, 64), f: font.id, z: t.z },
    };
    if (this.addItem(it)) { this.sub = 'select'; this.sel = [this.layer()!.items.length - 1]; this.changed(); }
  }

  /* ---------- picked pieces ---------- */
  removeSel() {
    const L = this.layer();
    if (!L || !this.sel.length || L.lock) return;
    const gone = new Set(this.sel);
    this.editLayer(L.id, (l) => ({ ...l, items: l.items.filter((_, i) => !gone.has(i)) }));
    this.sel = [];
    this.changed();
  }
  duplicate() {
    const L = this.layer();
    if (!L || !this.sel.length || L.lock) return;
    const copies = this.selected().map((it) => moveItem(it, 0.5, 0.5));
    if (this.editLayer(L.id, (l) => ({ ...l, items: [...l.items, ...copies] }))) this.sel = copies.map((_, k) => L.items.length + k);
    this.changed();
  }
  nudge(dx: number, dy: number) {
    const L = this.layer();
    if (!L || !this.sel.length || L.lock) return;
    const set = new Set(this.sel);
    this.editLayer(L.id, (l) => ({ ...l, items: l.items.map((it, i) => (set.has(i) ? moveItem(it, dx, dy) : it)) }), `art-nudge-${this.sel.join(',')}`);
    this.changed();
  }
  /* to the front (dir 1) or the back (-1) of the layer */
  restack(dir: 1 | -1) {
    const L = this.layer();
    if (!L || !this.sel.length || L.lock) return;
    const set = new Set(this.sel);
    const picked = L.items.filter((_, i) => set.has(i)), rest = L.items.filter((_, i) => !set.has(i));
    const items = dir > 0 ? [...rest, ...picked] : [...picked, ...rest];
    this.editLayer(L.id, (l) => ({ ...l, items }));
    this.sel = picked.map((_, k) => (dir > 0 ? rest.length + k : k));
    this.changed();
  }
  /* the picked pieces to another layer (on top of it) */
  sendTo(id: string) {
    const L = this.layer(), to = this.layers().find((l) => l.id === id);
    if (!L || !to || to.id === L.id || !this.sel.length || L.lock || to.lock) return;
    const set = new Set(this.sel);
    const picked = L.items.filter((_, i) => set.has(i));
    this.setLayers((ls) => ls.map((l) => (l.id === L.id ? { ...l, items: l.items.filter((_, i) => !set.has(i)) } : l.id === to.id ? { ...l, items: [...l.items, ...picked] } : l)));
    this.active = to.id;
    this.sel = picked.map((_, k) => to.items.length + k);
    this.changed();
  }
  /* the picked text again with other words, font or letter height (its place, turn, scale and colours kept) */
  async retext(s: string, f?: string, z?: number) {
    const L = this.layer(), it = this.selected()[0];
    if (!L || !it?.txt || this.sel.length !== 1) return;
    const was = TEXT_FONTS.find((x) => x.id === it.txt!.f) ?? TEXT_FONTS[0];
    const font = TEXT_FONTS.find((x) => x.id === (f ?? it.txt!.f)) ?? TEXT_FONTS[0];
    const zz = z ?? it.txt.z;
    let data: Awaited<ReturnType<typeof loadFont>> = null;
    try { data = await loadFont(font.id); } catch (e) { return this.host.say((e as Error).message, true); }
    const node = buildText({ s, f: font.id, z: zz, al: 'c', t: Math.max(0.08, zz * 0.12) }, data, [0, 0], { w: 4000, h: 4000 });
    if (typeof node === 'string') return this.host.say(node, true);
    const pieces: Pt[][] = [];
    let cur: Pt[] = [];
    for (const c of (node as { path?: unknown[] }).path ?? []) {
      const cmd = c as [string, number, number];
      if (cmd[0] === 'M') { if (cur.length) pieces.push(cur); cur = [[cmd[1], cmd[2]]]; } else if (cmd[0] === 'L') cur.push([cmd[1], cmd[2]]);
    }
    if (cur.length) pieces.push(cur);
    const i = this.sel[0];
    /* filled letters and lines paint differently: a switch between them swaps fill and line (the colour kept) */
    const paint = (x: ArtItem): ArtItem => {
      const outline = font.kind === 'outline', wasOutline = was.kind === 'outline';
      if (outline && !wasOutline) { const { c, w: _w, ...rest } = x; return { ...rest, z: 1, nz: 1, f: c ?? x.f }; }
      if (!outline && wasOutline) { const { z: _z, nz: _nz, f: fill, fp: _fp, ...rest } = x; return { ...rest, c: fill ?? x.c, w: Math.max(2, q(zz * 0.12)) }; }
      return outline ? x : { ...x, w: Math.max(2, q(zz * 0.12)) };
    };
    this.editLayer(L.id, (l) => ({ ...l, items: l.items.map((x, k) => (k === i ? tidyItem({ ...paint(x), ...piecesToP(pieces), txt: { s: s.slice(0, 64), f: font.id, z: zz } }) : x)) }), `art-text-${i}`);
    this.changed();
  }

  /* true when it used the key */
  onKey(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') {
      if (this.placing) return (this.placing = null, this.changed(), true);
      if (this.drag || this.poly) return this.cancel(), true;
      if (this.sel.length) return (this.sel = [], this.changed(), true);
      return false;
    }
    if (e.key === 'Enter' && this.poly) return this.closePoly(), true;
    if (e.key === 'Backspace' && this.poly) { this.poly = this.poly.length > 1 ? this.poly.slice(0, -1) : null; this.changed(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel.length) return this.removeSel(), true;
    if (mod && e.key.toLowerCase() === 'd' && this.sel.length) return this.duplicate(), true;
    if (e.key.startsWith('Arrow') && this.sel.length) {
      const n = e.shiftKey ? 1 : 0.125;
      const [dx, dy] = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[e.key as 'ArrowLeft'] ?? [0, 0];
      this.nudge(dx, dy);
      return true;
    }
    if ((e.key === '[' || e.key === ']') && !mod) {
      const up = e.key === ']';
      if (this.sub === 'erase') {
        const i = ERASE_SIZES.indexOf(this.eraseW);
        this.eraseW = ERASE_SIZES[Math.max(0, Math.min(ERASE_SIZES.length - 1, (i < 0 ? 1 : i) + (up ? 1 : -1)))];
      } else this.setStyle({ w: Math.max(1, Math.min(8 * ART_Q, Math.round(this.style.w * (up ? 1.4 : 1 / 1.4)) + (up ? 1 : 0))) });
      this.changed();
      return true;
    }
    if (!mod && !e.altKey) {
      const s = /^[1-9]$/.test(e.key) ? ART_SUBS.find((x) => x.key === e.key) : undefined;
      if (s) return this.setSub(s.id), true;
    }
    return false;
  }
}

/* drops empty fields */
function tidyItem(it: ArtItem): ArtItem {
  const n = { ...it } as Record<string, unknown>;
  for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k];
  if (it.fx) {
    const fx = { ...it.fx } as Record<string, unknown>;
    for (const k of Object.keys(fx)) if (fx[k] === undefined || fx[k] === 0) delete fx[k];
    if (!fx.an) delete fx.sp;
    if (Object.keys(fx).length) n.fx = fx;
    else delete n.fx;
  }
  if (n.o === 1) delete n.o;
  return n as unknown as ArtItem;
}

/* ---------- on the map (the editor's overlay, in tile units) ---------- */
export function drawArtOverlay(g: CanvasRenderingContext2D, px: number, tool: ArtTool, devPx: number) {
  g.save();
  /* photos still loading, or removed by staff: a crossed box, so they can be found and deleted */
  for (const L of tool.layers()) {
    if (L.hide) continue;
    for (const it of L.items) {
      if (it.k !== 'img' || artImage(it.im)) continue;
      const gone = artImageGone(it.im);
      const c = itemCorners(it);
      g.fillStyle = gone ? 'rgba(255,90,90,0.16)' : 'rgba(255,255,255,0.08)';
      g.strokeStyle = gone ? 'rgba(255,120,120,0.85)' : 'rgba(255,255,255,0.4)';
      g.lineWidth = px;
      g.beginPath();
      c.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.fill();
      g.moveTo(c[0][0], c[0][1]);
      g.lineTo(c[2][0], c[2][1]);
      g.moveTo(c[1][0], c[1][1]);
      g.lineTo(c[3][0], c[3][1]);
      g.stroke();
    }
  }
  /* the photo waiting to be placed, under the cursor */
  if (tool.sub === 'image' && tool.hover) {
    const it = tool.imageItem(tool.hover);
    if (it) {
      g.globalAlpha = 0.75;
      drawArtItem(g, it, devPx, false);
      g.globalAlpha = 1;
      const c = itemCorners(it);
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 1.5 * px;
      g.setLineDash([5 * px, 3 * px]);
      g.beginPath();
      c.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.stroke();
      g.setLineDash([]);
    }
  }
  /* what's being drawn now */
  const d = tool.drag;
  if (d?.k === 'stroke' && d.pts.length) {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.lineWidth = uq(d.er ? tool.eraseW : tool.style.w);
    g.strokeStyle = d.er ? 'rgba(255,255,255,0.35)' : tool.style.c;
    g.globalAlpha = d.er ? 1 : tool.style.o;
    if (d.er) g.setLineDash([px * 4, px * 3]);
    g.beginPath();
    d.pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    if (d.pts.length === 1) g.lineTo(d.pts[0][0] + 0.001, d.pts[0][1]);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  if (d?.k === 'shape' && tool.hover) {
    const it = tool.shapeItem(d.start, d.end, d.mods);
    if (it) drawArtItem(g, it, devPx, false);
  }
  if (tool.poly) {
    const it = tool.polyItem();
    if (it) drawArtItem(g, it, devPx, false);
    g.fillStyle = '#ffd23f';
    for (const p of tool.poly) g.fillRect(p[0] - 3 * px, p[1] - 3 * px, 6 * px, 6 * px);
  }
  /* picked pieces mid-drag, drawn live */
  if (tool.moving) for (const it of tool.moving) drawArtItem(g, it, devPx, true);
  /* the box being dragged */
  if (d?.k === 'box') {
    g.strokeStyle = 'rgba(255,210,63,0.9)';
    g.fillStyle = 'rgba(255,210,63,0.08)';
    g.lineWidth = px;
    g.setLineDash([4 * px, 3 * px]);
    const x = Math.min(d.start[0], d.end[0]), y = Math.min(d.start[1], d.end[1]);
    g.fillRect(x, y, Math.abs(d.end[0] - d.start[0]), Math.abs(d.end[1] - d.start[1]));
    g.strokeRect(x, y, Math.abs(d.end[0] - d.start[0]), Math.abs(d.end[1] - d.start[1]));
    g.setLineDash([]);
  }
  /* the picked pieces: outlines, corner handles and the turn dot */
  const items = tool.moving ?? tool.selected();
  if (tool.sub === 'select' && items.length) {
    g.strokeStyle = 'rgba(124,180,255,0.9)';
    g.lineWidth = px;
    if (items.length > 1) for (const it of items) {
      const c = itemCorners(it, 0.04);
      g.beginPath();
      c.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.stroke();
    }
    const box = tool.selBox(items);
    if (box) {
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 1.5 * px;
      g.setLineDash([5 * px, 3 * px]);
      g.beginPath();
      box.corners.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.stroke();
      g.setLineDash([]);
      const top: Pt = [(box.corners[0][0] + box.corners[1][0]) / 2, (box.corners[0][1] + box.corners[1][1]) / 2];
      g.beginPath();
      g.moveTo(top[0], top[1]);
      g.lineTo(box.turn[0], box.turn[1]);
      g.stroke();
      g.fillStyle = '#ffffff';
      g.strokeStyle = '#0b1020';
      g.lineWidth = px;
      for (const p of box.corners) { g.fillRect(p[0] - 4 * px, p[1] - 4 * px, 8 * px, 8 * px); g.strokeRect(p[0] - 4 * px, p[1] - 4 * px, 8 * px, 8 * px); }
      g.beginPath();
      g.arc(box.turn[0], box.turn[1], 5 * px, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
  }
  /* the brush and eraser size at the cursor */
  if (tool.hover && !tool.drag && (tool.sub === 'brush' || tool.sub === 'erase')) {
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = px;
    g.beginPath();
    g.arc(tool.hover[0], tool.hover[1], Math.max(2 * px, uq(tool.sub === 'erase' ? tool.eraseW : tool.style.w) / 2), 0, Math.PI * 2);
    g.stroke();
  }
  g.restore();
}

/* ---------- the panel ---------- */
const SUB_ICON: Record<ArtSub, string> = {
  select: 'M5 3l14 8-6 1.5L10 19z', brush: 'M4 20c3 0 4-2 4-4s2-3 3-3 2 1 2 2-1 5-9 5zM12 12l7-8 1 1-7 8', erase: 'M8 20h12M5 15l8-8 6 6-6 6H9z',
  fill: 'M5 11l7-7 7 7-7 7zM19 15c0 2 1 3 1 4a1 1 0 0 1-2 0c0-1 1-2 1-4z', pick: 'M14 4l6 6-2 2-6-6zM12 8l-7 7v4h4l7-7',
  rect: 'M4 6h16v12H4z', ell: 'M12 6c5 0 8 3 8 6s-3 6-8 6-8-3-8-6 3-6 8-6z', poly: 'M5 18L4 8l8-5 8 6-3 10z', line: 'M5 19L19 5',
  arrow: 'M5 19L19 5M11 5h8v8', text: 'M5 6V4h14v2M12 4v16M9 20h6',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01',
};
function SubIcon({ id }: { id: ArtSub }) {
  return <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={SUB_ICON[id]} /></svg>;
}
function Slider({ label, value, min, max, step = 1, fmt, onChange, testid, tip }: { label: string; value: number; min: number; max: number; step?: number; fmt?: (v: number) => string; onChange: (v: number) => void; testid?: string; tip?: string }) {
  return (
    <label className="art-slider" data-tip={tip}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} data-testid={testid} />
      <em>{fmt ? fmt(value) : value}</em>
    </label>
  );
}
function IEye({ off }: { off: boolean }) {
  return <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>{off ? <path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3 3.4M6.6 7.6C4.3 9.2 3 12 3 12s4 6 9 6a8.6 8.6 0 0 0 4.2-1.1" /> : <><path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6z" /><circle cx="12" cy="12" r="2.5" /></>}</svg>;
}
function ILock({ on }: { on: boolean }) {
  return <svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden><rect x="5" y="11" width="14" height="9" rx="2" /><path d={on ? 'M8 11V8a4 4 0 0 1 8 0v3' : 'M8 11V8a4 4 0 0 1 7.5-2'} /></svg>;
}
const tiles = (v: number) => `${Math.round((v / ART_Q) * 100) / 100}`;

/* what each art tool does, for its hover tip (the key goes after) */
const SUB_TIP: Record<ArtSub, string> = {
  select: 'Select: pick pieces to move, scale, turn or restyle. Shift-click adds, drag a box for many.',
  brush: 'Brush: paints freehand strokes. [ and ] change the size.',
  erase: 'Eraser: rubs paint out of this layer, or removes whole pieces.',
  fill: 'Fill: click a shape to fill it, or a room of open floor to paint that floor.',
  pick: 'Eyedropper: click the map or a piece to take its color. Alt-click does it from any art tool.',
  rect: 'Box: drag a box. Shift makes a square, Alt draws from the middle.',
  ell: 'Ellipse: drag an ellipse. Shift makes a circle, Alt draws from the middle.',
  poly: 'Polygon: click points for a closed shape. Double-click, Enter or the first point closes it.',
  line: 'Line: drag a straight line. Shift snaps to 15° steps.',
  arrow: 'Arrow: drag a line with an arrowhead. Shift snaps to 15° steps.',
  text: 'Text: type words below, pick a font, then click the map to place them.',
  image: 'Photo: upload a picture, crop it, then click the map to place it.',
};
/* fill styles, animations and blends: what each one does */
const PAINT_TIP: Record<string, string> = {
  solid: 'One flat fill color.',
  lin: 'Fades from the fill color to the To color across the shape, at the angle below.',
  rad: 'Fades from the fill color in the middle to the To color at the edge.',
  stripes: 'Diagonal stripes in the pattern color over the fill color.',
  dots: 'Dots in the pattern color over the fill color.',
  noise: 'Random specks in the pattern color over the fill color, the same for every player.',
};
const ANIM_TIP: Record<ArtAnim, string> = {
  pulse: 'Breathes: gently fades and swells in and out.',
  scroll: 'Its fill pattern slides inside the shape, or dashes run along its line.',
  cycle: 'Its colors turn slowly round the color wheel.',
  sparkle: 'A few twinkling stars over it.',
};
const LAYER_ANIM_TIP: Record<ArtAnim, string> = {
  pulse: 'The whole layer fades in and out.',
  scroll: 'The whole layer drifts sideways, wrapping round the map.',
  cycle: 'The layer\'s colors turn slowly round the color wheel.',
  sparkle: 'Twinkling stars over the layer\'s paint.',
};
const SPEED_TIP = 'How fast it moves: 1 slow, 5 fast.';
const GLOW_TIP = 'A soft halo of light around it, this many tiles wide. 0 is off.';
const SHADOW_TIP = 'A drop shadow down and to the right, this many tiles deep. 0 is off.';
const BLUR_TIP = 'Softens its edges by this many tiles. 0 is off.';

/* the tools in four groups, so the strip reads at a glance */
const TOOL_GROUPS: { name: string; ids: ArtSub[] }[] = [
  { name: 'Pick', ids: ['select', 'pick'] },
  { name: 'Paint', ids: ['brush', 'erase', 'fill'] },
  { name: 'Shapes', ids: ['rect', 'ell', 'poly', 'line', 'arrow'] },
  { name: 'Add', ids: ['text', 'image'] },
];
/* which sections are open, remembered on this device: style and layers open, the rest folded */
const OPEN_KEY = 'tb.art.open';
type OpenSecs = { paint: boolean; fx: boolean; anim: boolean; layers: boolean; layerFx: boolean };
const OPEN_DEFAULT: OpenSecs = { paint: false, fx: false, anim: false, layers: true, layerFx: false };
const readOpen = (): OpenSecs => {
  try { return { ...OPEN_DEFAULT, ...JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}') }; } catch { return OPEN_DEFAULT; }
};
/* a section header that folds its body; `note` says what's set while it's folded */
function Sec({ id, title, note, open, onToggle, children, tip }: { id: string; title: string; note?: string; open: boolean; onToggle(): void; children: React.ReactNode; tip?: string }) {
  return (
    <div className={`cad-sec art-sec${open ? ' open' : ''}`} data-art-sec={id}>
      <button className="art-sec-h" onClick={onToggle} aria-expanded={open} data-tip={tip}>
        <svg className="art-chev" width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
        <b>{title}</b>
        {note && <span className="muted small">{note}</span>}
      </button>
      {open && <div className="art-sec-b">{children}</div>}
    </div>
  );
}
/* what the next piece (or the picked one) will look like: a stroke for the brush and lines, a shape otherwise */
function StylePreview({ s, shape }: { s: ArtStyle; shape: boolean }) {
  const px = (v: number) => (v / ART_Q) * 14;
  const sw = Math.max(1.5, Math.min(12, px(s.w)));
  const fx = s.fx;
  const filter = [fx.glow ? `drop-shadow(0 0 ${Math.min(10, px(fx.glow))}px ${fx.gc ?? s.c})` : '', fx.sh ? `drop-shadow(2px 3px ${Math.min(6, px(fx.sh))}px rgba(0,0,0,.7))` : '', fx.blur ? `blur(${Math.min(4, px(fx.blur) / 2)}px)` : ''].filter(Boolean).join(' ');
  const fp = s.fp;
  const fillUrl = fp?.g ? 'url(#art-pv-g)' : fp?.pat ? 'url(#art-pv-p)' : s.f;
  return (
    <svg className="art-preview" width={76} height={40} viewBox="0 0 76 40" aria-hidden data-testid="art-preview">
      <defs>
        {fp?.g === 'lin' && <linearGradient id="art-pv-g" gradientTransform={`rotate(${(fp.ga ?? 90) - 90} .5 .5)`}><stop offset="0" stopColor={s.f} /><stop offset="1" stopColor={fp.c2 ?? '#0b1020'} /></linearGradient>}
        {fp?.g === 'rad' && <radialGradient id="art-pv-g"><stop offset="0" stopColor={s.f} /><stop offset="1" stopColor={fp.c2 ?? '#0b1020'} /></radialGradient>}
        {fp?.pat && (
          <pattern id="art-pv-p" width={8} height={8} patternUnits="userSpaceOnUse" patternTransform={fp.pat === 'stripes' ? 'rotate(45)' : undefined}>
            <rect width={8} height={8} fill={s.f} />
            {fp.pat === 'stripes' ? <rect width={3} height={8} fill={fp.pc ?? '#fff'} /> : fp.pat === 'dots' ? <circle cx={4} cy={4} r={1.6} fill={fp.pc ?? '#fff'} /> : <><rect x={1} y={2} width={1.5} height={1.5} fill={fp.pc ?? '#fff'} /><rect x={5} y={5} width={1.5} height={1.5} fill={fp.pc ?? '#fff'} /></>}
          </pattern>
        )}
      </defs>
      <g opacity={s.o} style={filter ? { filter } : undefined}>
        {shape
          ? <rect x={10} y={8} width={56} height={24} rx={Math.min(12, px(s.cr))} fill={s.fill ? fillUrl : 'none'} stroke={s.stroke ? s.c : 'none'} strokeWidth={s.stroke ? Math.min(6, sw) : 0} />
          : <path d="M8 29C20 6 34 36 46 18S62 8 68 12" fill="none" stroke={s.c} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />}
      </g>
    </svg>
  );
}

export function ArtPanel({ tool, def }: { tool: ArtTool; def: MapDef }) {
  const me = useMe();
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const [open, setOpenRaw] = useState<OpenSecs>(readOpen);
  const setOpen = (o: OpenSecs) => { setOpenRaw(o); try { localStorage.setItem(OPEN_KEY, JSON.stringify(o)); } catch { /* not remembered */ } };
  const flip = (k: keyof OpenSecs) => setOpen({ ...open, [k]: !open[k] });
  const [renaming, setRenaming] = useState<string | null>(null);
  const layers = (def.art?.layers ?? []).filter((L) => L.id !== HINT_LAYER);
  const L = tool.layer();
  const s = tool.style;
  const sub = ART_SUBS.find((x) => x.id === tool.sub)!;
  const counts = artCounts(def.art);
  const floors = 1 + (def.layers?.length ?? 0);
  const fx = s.fx;
  const picked = tool.selected();
  const one = picked.length === 1 ? picked[0] : null;
  const shapeTool = ['rect', 'ell', 'poly', 'fill', 'text'].includes(tool.sub) || (tool.sub === 'select' && picked.some((it) => (it.k !== 'path' && it.k !== 'img') || it.z));
  /* photos have an opacity and nothing else to set */
  const photoOnly = tool.sub === 'image' || (tool.sub === 'select' && picked.length > 0 && picked.every((it) => it.k === 'img'));
  const setFx = (p: Partial<ArtFx>) => tool.setStyle({ fx: { ...fx, ...p } }, `art-fx-${Object.keys(p).join('')}`);
  const paintKind = s.fp?.pat ?? s.fp?.g ?? 'solid';
  const PAINTS: [string, string][] = [['solid', 'Solid'], ['lin', 'Linear'], ['rad', 'Radial'], ...ART_PATTERNS.map((p) => [p, p[0].toUpperCase() + p.slice(1)] as [string, string])];
  const setPaint = (k: string) => {
    if (k === 'solid') return tool.setStyle({ fp: null });
    if (k === 'lin' || k === 'rad') return tool.setStyle({ fp: { g: k, c2: s.fp?.c2 ?? '#0b1020', ...(k === 'lin' ? { ga: s.fp?.ga ?? 90 } : {}) } });
    tool.setStyle({ fp: { pat: k as ArtPaint['pat'], pc: s.fp?.pc ?? '#ffffff', ps: s.fp?.ps ?? 16 } });
  };
  const fxNote = [fx.glow && 'Glow', fx.sh && 'Shadow', fx.blur && 'Blur'].filter(Boolean).join(', ') || 'None';
  const hint = tool.poly ? 'Click more points. Double-click, Enter or the first point closes it. Esc stops.' : sub.hint;
  const photoOff = !MAP_PHOTOS_LIVE;
  return (
    <div className="cad-panel art-panel" role="dialog" aria-label="Map art" data-testid="art-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>Map art</b>
        <div className="art-tools" role="toolbar" aria-label="Art tools">
          {TOOL_GROUPS.map((g) => (
            <div key={g.name} className="art-tgroup" role="group" aria-label={g.name}>
              {g.ids.map((id) => {
                const t = ART_SUBS.find((x) => x.id === id)!;
                const off = id === 'image' && photoOff;
                return (
                  <button key={id} className={`cad-tb${tool.sub === id ? ' on' : ''}${off ? ' off' : ''}`} data-tip={off ? 'Photo: off for now, for safety' : t.key ? `${SUB_TIP[id].replace(/\.$/, '')} · ${t.key}` : SUB_TIP[id]} aria-label={t.name} aria-pressed={tool.sub === id} data-art-sub={id} aria-disabled={off || undefined} onClick={() => { if (!off) tool.setSub(id); }}>
                    <SubIcon id={id} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <p className="muted small cad-hint">{hint}</p>
      </div>

      {/* photos: upload, then place */}
      {tool.sub === 'image' && (
        <div className="cad-sec art-photo" data-testid="art-photo">
          {me ? (
            <button className="btn sm primary" onClick={() => { tool.dialog = true; tool.changed(); }} disabled={counts.images >= MAP_IMG_MAX} data-testid="art-image-upload" data-tip="Pick a photo to crop and size, then click the map to place it.">Upload image</button>
          ) : <p className="muted small cad-empty">Sign in to add photos.</p>}
          {tool.placing && <p className="small cad-hint">Click the map to place it. Esc cancels.</p>}
          <span className={`small ${counts.images >= MAP_IMG_MAX ? 'cad-warn' : 'muted'}`}>{counts.images} of {MAP_IMG_MAX} photos · {(counts.imageBytes / 1e6).toFixed(1)} of {MAP_IMG_BYTES / 1e6} MB</span>
        </div>
      )}
      {tool.dialog && <ImageDialog used={tool.images()} mapW={Math.max(4, ...def.tiles.map((r) => r.length))} onPlace={(p) => tool.startPlacing(p)} onClose={() => { tool.dialog = false; tool.changed(); }} />}

      {/* the look: colours, size, opacity, with a preview */}
      {photoOnly ? (
        <div className="cad-sec art-style">
          <div className="art-sec-title"><b>Style</b><span className="muted small">{picked.length ? `${picked.length} picked` : 'New photos'}</span></div>
          <Slider label="Opacity" value={Math.round(s.o * 100)} min={5} max={100} fmt={(v) => `${v}%`} onChange={(v) => tool.setStyle({ o: v / 100 }, 'art-o')} tip="How see-through the photo is: 100% solid, lower lets the map show through." />
        </div>
      ) : (
      <div className="cad-sec art-style">
        <div className="art-sec-title">
          <div>
            <b>Style</b>
            <span className="muted small">{picked.length ? `${picked.length} picked` : 'New pieces'}</span>
          </div>
          <StylePreview s={s} shape={shapeTool} />
        </div>
        <div className="art-colors">
          <label className="art-swatch" data-tip={shapeTool ? 'The outline color, for new pieces and the picked ones.' : 'The paint color, for new strokes and the picked pieces.'}>
            <input type="color" value={s.c} onChange={(e) => tool.setStyle({ c: e.target.value }, 'art-color')} onBlur={() => tool.useColor(s.c)} data-testid="art-color" />
            <span>{shapeTool ? 'Line' : 'Color'}</span>
          </label>
          {shapeTool && (
            <label className="art-swatch" data-tip="The inside color, for new shapes and the picked ones. The Fill tool paints with it.">
              <input type="color" value={s.f} onChange={(e) => tool.setStyle({ f: e.target.value }, 'art-fill')} onBlur={() => tool.useColor(s.f)} data-testid="art-fill" />
              <span>Fill</span>
            </label>
          )}
          <button className={`cad-tb art-drop${tool.sub === 'pick' ? ' on' : ''}`} data-tip="Eyedropper: click the map or a piece to take its color · 5, or Alt-click" aria-label="Eyedropper" onClick={() => tool.setSub('pick')}><SubIcon id="pick" /></button>
        </div>
        {tool.recent.length > 0 && (
          <div className="art-recent" aria-label="Recent colors">
            {tool.recent.map((c) => (
              <button key={c} style={{ background: c }} data-tip={`A color you used. Click to use it, right-click to use it as the fill · ${c}`} aria-label={`Use ${c}`} onClick={() => tool.setStyle(tool.sub === 'fill' || (shapeTool && s.fill && !s.stroke) ? { f: c } : { c })} onContextMenu={(e) => { e.preventDefault(); tool.setStyle({ f: c }); }} />
            ))}
          </div>
        )}
        {shapeTool && (
          <div className="art-chips" role="group" aria-label="Draw">
            <label className={`art-chip${s.stroke ? ' on' : ''}`} data-tip="Draws the shape's outline in the line color."><input type="checkbox" checked={s.stroke} onChange={(e) => tool.setStyle({ stroke: e.target.checked })} />Outline</label>
            <label className={`art-chip${s.fill ? ' on' : ''}`} data-tip="Fills the shape's inside with the fill color."><input type="checkbox" checked={s.fill} onChange={(e) => tool.setStyle({ fill: e.target.checked })} />Fill</label>
          </div>
        )}
        {tool.sub === 'erase' ? (
          <>
            <div className="cad-row cad-seg art-seg2" role="group" aria-label="Eraser">
              <button className={`btn sm${!tool.eraseItems ? ' on' : ''}`} onClick={() => { tool.eraseItems = false; tool.changed(); }} data-tip="Drag to rub out just the paint under the eraser, on this layer.">Rub out paint</button>
              <button className={`btn sm${tool.eraseItems ? ' on' : ''}`} onClick={() => { tool.eraseItems = true; tool.changed(); }} data-tip="Drag over pieces to remove each one you touch, on this layer.">Whole pieces</button>
            </div>
            <Slider label="Size" value={tool.eraseW} min={2} max={128} fmt={tiles} onChange={(v) => { tool.eraseW = v; tool.changed(); }} tip="How wide the eraser is, in tiles · [ ]" />
          </>
        ) : (
          <Slider label={tool.sub === 'brush' ? 'Size' : 'Line'} value={s.w} min={1} max={8 * ART_Q} fmt={tiles} onChange={(v) => tool.setStyle({ w: v }, 'art-w')} testid="art-size" tip={tool.sub === 'brush' ? 'How thick the brush paints, in tiles · [ ]' : 'How thick lines and outlines are, in tiles · [ ]'} />
        )}
        <Slider label="Opacity" value={Math.round(s.o * 100)} min={5} max={100} fmt={(v) => `${v}%`} onChange={(v) => tool.setStyle({ o: v / 100 }, 'art-o')} tip="How see-through the pieces are: 100% solid, lower lets the map show through." />
        {tool.sub === 'brush' && <Slider label="Smooth" value={Math.round(s.smooth * 100)} min={0} max={100} fmt={(v) => `${v}%`} onChange={(v) => tool.setStyle({ smooth: v / 100 })} tip="Irons out a shaky hand: the higher it is, the more the brush trails the pointer." />}
        {(tool.sub === 'rect' || one?.k === 'rect') && <Slider label="Corners" value={s.cr} min={0} max={4 * ART_Q} fmt={tiles} onChange={(v) => tool.setStyle({ cr: v }, 'art-cr')} tip="Rounds the box's corners, in tiles. 0 is square." />}
        {tool.sub === 'text' && (
          <div className="art-text">
            <input className="cad-search" value={tool.text.s} maxLength={64} onChange={(e) => { tool.text = { ...tool.text, s: e.target.value }; tool.changed(); }} aria-label="Text" data-testid="art-text" data-tip="The words to place, up to 64 letters. Then click the map." />
            <FontPick value={tool.text.f} onPick={(f) => { tool.text = { ...tool.text, f }; tool.changed(); }} testid="art-font" />
            <Slider label="Height" value={tool.text.z} min={0.5} max={10} step={0.25} fmt={(v) => `${v}`} onChange={(v) => { tool.text = { ...tool.text, z: v }; tool.changed(); }} tip="How tall the letters are, in tiles." />
          </div>
        )}
        {one?.txt && (
          <label className="cad-name" data-tip="Change the words. Enter or clicking away applies it.">
            <span className="muted small">Text</span>
            <input defaultValue={one.txt.s} key={`${tool.sel[0]}-${one.txt.f}`} maxLength={64} onKeyDown={(e) => { if (e.key === 'Enter') void tool.retext((e.target as HTMLInputElement).value); e.stopPropagation(); }} onBlur={(e) => { if (e.target.value !== one.txt!.s) void tool.retext(e.target.value); }} />
          </label>
        )}
        {one?.txt && <FontPick value={one.txt.f} onPick={(f) => void tool.retext(one.txt!.s, f)} testid="art-text-font" />}
        {one?.txt && <Slider label="Height" value={one.txt.z} min={0.5} max={10} step={0.25} fmt={(v) => `${v}`} onChange={(v) => void tool.retext(one.txt!.s, undefined, v)} tip="How tall the letters are, in tiles." />}
      </div>
      )}

      {/* a shape's fill: solid, a gradient or a pattern */}
      {!photoOnly && shapeTool && (
        <Sec id="paint" title="Fill style" note={PAINTS.find(([k]) => k === paintKind)?.[1]} open={open.paint} onToggle={() => flip('paint')} tip="How shapes are filled: one color, a gradient or a pattern.">
          <div className="cad-row cad-seg art-seg3" role="group" aria-label="Fill style" data-testid="art-paint">
            {PAINTS.map(([k, n]) => (
              <button key={k} className={`btn sm${paintKind === k ? ' on' : ''}`} data-paint={k} data-tip={PAINT_TIP[k]} onClick={() => setPaint(k)}>{n}</button>
            ))}
          </div>
          {s.fp?.g && (
            <>
              <label className="art-swatch small" data-tip="The color the gradient fades to."><input type="color" value={s.fp.c2 ?? '#0b1020'} onChange={(e) => tool.setStyle({ fp: { ...s.fp, c2: e.target.value } }, 'art-c2')} /><span>To</span></label>
              {s.fp.g === 'lin' && <Slider label="Angle" value={s.fp.ga ?? 0} min={0} max={359} fmt={(v) => `${v}°`} onChange={(v) => tool.setStyle({ fp: { ...s.fp, ga: v } }, 'art-ga')} tip="Which way the gradient runs: 0° left to right, 90° top to bottom." />}
            </>
          )}
          {s.fp?.pat && (
            <>
              <label className="art-swatch small" data-tip="The color of the stripes, dots or specks."><input type="color" value={s.fp.pc ?? '#ffffff'} onChange={(e) => tool.setStyle({ fp: { ...s.fp, pc: e.target.value } }, 'art-pc')} /><span>Pattern color</span></label>
              <Slider label="Scale" value={s.fp.ps ?? 16} min={4} max={128} fmt={tiles} onChange={(v) => tool.setStyle({ fp: { ...s.fp, ps: v } }, 'art-ps')} tip="How big the pattern repeats, in tiles." />
            </>
          )}
        </Sec>
      )}

      {/* glow, shadow, blur */}
      {!photoOnly && (
        <Sec id="fx" title="Effects" note={fxNote} open={open.fx} onToggle={() => flip('fx')} tip="Glow, shadow and blur, for new pieces and the picked ones.">
          <div className="art-fx" data-testid="art-fx">
            <Slider label="Glow" value={fx.glow ?? 0} min={0} max={48} fmt={(v) => (v ? tiles(v) : 'Off')} onChange={(v) => setFx({ glow: v || undefined })} testid="art-glow" tip={GLOW_TIP} />
            {!!fx.glow && (
              <label className="art-swatch small" data-tip="The halo's color. Starts as the line color."><input type="color" value={fx.gc ?? s.c} onChange={(e) => setFx({ gc: e.target.value })} /><span>Glow color</span></label>
            )}
            <Slider label="Shadow" value={fx.sh ?? 0} min={0} max={24} fmt={(v) => (v ? tiles(v) : 'Off')} onChange={(v) => setFx({ sh: v || undefined })} testid="art-shadow" tip={SHADOW_TIP} />
            <Slider label="Blur" value={fx.blur ?? 0} min={0} max={24} fmt={(v) => (v ? tiles(v) : 'Off')} onChange={(v) => setFx({ blur: v || undefined })} tip={BLUR_TIP} />
          </div>
        </Sec>
      )}

      {/* animation */}
      {!photoOnly && (
        <Sec id="anim" title="Animation" note={fx.an ? (fx.an === 'cycle' ? 'Cycle' : ANIM_LABEL[fx.an]) : 'None'} open={open.anim} onToggle={() => flip('anim')} tip={`Makes new pieces and the picked ones move. A map has ${ART_ANIM_MAX} animated pieces at most.`}>
          <div className="cad-row cad-seg art-seg5" role="group" aria-label="Animation" data-testid="art-anim">
            <button className={`btn sm${!fx.an ? ' on' : ''}`} data-tip="Stays still." onClick={() => setFx({ an: undefined, sp: undefined })}>None</button>
            {ART_ANIMS.map((a) => <button key={a} className={`btn sm${fx.an === a ? ' on' : ''}`} data-anim={a} data-tip={ANIM_TIP[a]} onClick={() => setFx({ an: a })}>{a === 'cycle' ? 'Cycle' : ANIM_LABEL[a]}</button>)}
          </div>
          {fx.an && <Slider label="Speed" value={fx.sp ?? 2} min={1} max={5} onChange={(v) => setFx({ sp: v })} tip={SPEED_TIP} />}
          {counts.anim >= ART_ANIM_MAX && <p className="muted small cad-empty">{ART_ANIM_MAX} animated pieces at most.</p>}
          <label className="art-chip art-play" data-tip="Runs the animations here in the editor. Off keeps them still while you draw; games play them either way."><input type="checkbox" checked={tool.playing} onChange={(e) => { tool.playing = e.target.checked; tool.changed(); }} data-testid="art-play" />Play in the editor</label>
        </Sec>
      )}

      {/* the picked pieces */}
      {picked.length > 0 && L && (
        <div className="cad-sec">
          <div className="art-sec-title"><b>{picked.length === 1 ? '1 piece' : `${picked.length} pieces`}</b></div>
          <div className="art-acts">
            <button className="btn sm" onClick={() => tool.restack(1)} data-tip="Moves the picked pieces in front of the rest of this layer.">Front</button>
            <button className="btn sm" onClick={() => tool.restack(-1)} data-tip="Moves the picked pieces behind the rest of this layer.">Back</button>
            <button className="btn sm" onClick={() => tool.duplicate()} data-tip="Copies the picked pieces, half a tile down and right · Ctrl/⌘ D">Copy</button>
            <button className="btn sm danger-ghost" onClick={() => tool.removeSel()} data-tip="Removes the picked pieces · Delete">Delete</button>
          </div>
          {layers.length > 1 && (
            <select className="cad-add" value="" onChange={(e) => e.target.value && tool.sendTo(e.target.value)} aria-label="Move to layer" data-tip="Moves the picked pieces to another art layer.">
              <option value="">Move to layer…</option>
              {layers.filter((l) => l.id !== L.id).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
        </div>
      )}

      {/* the art layers, top first */}
      <Sec id="layers" title="Layers" note={`${layers.length} of ${ART_LAYERS_MAX}`} open={open.layers} onToggle={() => flip('layers')} tip={`Stacks of art: on the floor, over the pieces, or over everything. Up to ${ART_LAYERS_MAX}; click one to draw on it.`}>
        {layers.length ? (
          <ul className="cad-list art-layers" aria-label="Art layers" data-testid="art-layers">
            {[...layers].reverse().map((l) => {
              const on = L?.id === l.id;
              return (
                <li key={l.id} className={`cad-li art-li${on ? ' on' : ''}${l.hide ? ' hidden' : ''}`} onClick={() => tool.select(l.id)} data-art-layer={l.id}>
                  <div className="art-li-top">
                    <button className="cad-mini" data-tip={l.hide ? 'Shows the layer again.' : 'Hides the layer, in the editor and in games.'} aria-label={l.hide ? 'Show' : 'Hide'} onClick={(e) => { e.stopPropagation(); tool.patchLayer(l.id, { hide: l.hide ? undefined : 1 }); }}><IEye off={!!l.hide} /></button>
                    <button className="cad-mini" data-tip={l.lock ? 'Unlocks the layer so you can change it.' : 'Locks the layer: nothing on it can be picked, drawn or changed.'} aria-label={l.lock ? 'Unlock' : 'Lock'} onClick={(e) => { e.stopPropagation(); tool.patchLayer(l.id, { lock: l.lock ? undefined : 1 }); }}><ILock on={!!l.lock} /></button>
                    {renaming === l.id ? (
                      <input className="cad-rename" data-tip="The layer's name. Enter or Esc keeps it." autoFocus defaultValue={l.name} maxLength={24} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== l.name) tool.patchLayer(l.id, { name: v }); setRenaming(null); }} />
                    ) : (
                      <span className="cad-li-name" onDoubleClick={(e) => { e.stopPropagation(); setRenaming(l.id); }} data-tip="Click to draw on this layer. Double-click to rename it.">{l.name}<em className="art-li-at">{PLACE_LABEL[l.at]}</em></span>
                    )}
                    <span className="muted small art-li-n" data-tip="Pieces on this layer">{l.items.length}</span>
                    <span className="art-li-acts">
                      <button className="cad-mini" data-tip="Moves the layer up, in front of the one above." aria-label="Up" onClick={(e) => { e.stopPropagation(); tool.moveLayer(l.id, 1); }}>↑</button>
                      <button className="cad-mini" data-tip="Moves the layer down, behind the one below." aria-label="Down" onClick={(e) => { e.stopPropagation(); tool.moveLayer(l.id, -1); }}>↓</button>
                      <button className="cad-mini" data-tip="Deletes the layer and everything on it." aria-label="Delete layer" onClick={async (e) => { e.stopPropagation(); if (!l.items.length || (await confirmUi(`Delete ${l.name} and its ${l.items.length} pieces?`, { ok: 'Delete', danger: true }))) tool.removeLayer(l.id); }}>✕</button>
                    </span>
                  </div>
                  {on && (
                    <div className="art-li-props" onClick={(e) => e.stopPropagation()}>
                      <div className="cad-row cad-seg art-seg3" role="group" aria-label="Where it sits">
                        {ART_PLACES.map((p) => <button key={p} className={`btn sm${l.at === p ? ' on' : ''}`} data-tip={PLACE_TIP[p]} data-place={p} onClick={() => tool.patchLayer(l.id, { at: p, ...(p === 'sky' && (l.op ?? 1) > ART_SKY_MAX ? { op: ART_SKY_MAX } : {}) })}>{PLACE_LABEL[p]}</button>)}
                      </div>
                      <Slider label="Opacity" value={Math.round((l.op ?? 1) * 100)} min={0} max={l.at === 'sky' ? ART_SKY_MAX * 100 : 100} fmt={(v) => `${v}%`} onChange={(v) => tool.patchLayer(l.id, { op: v / 100 }, `art-lop-${l.id}`)} tip={`How see-through the whole layer is. A sky layer goes up to ${ART_SKY_MAX * 100}% so play stays readable.`} />
                      <div className="art-li-sel">
                        <select className="cad-add" value={l.bl ?? 'normal'} onChange={(e) => tool.patchLayer(l.id, { bl: e.target.value as ArtBlend })} aria-label="Blend" data-tip="How the layer mixes with what's under it. Multiply darkens, Screen and Add lighten, Overlay adds contrast.">
                          {ART_BLENDS.map((b) => <option key={b} value={b}>{BLEND_LABEL[b]}</option>)}
                        </select>
                        {floors > 1 && (
                          <select className="cad-add" value={l.fl ?? ''} onChange={(e) => tool.patchLayer(l.id, { fl: e.target.value === '' ? undefined : Number(e.target.value) })} aria-label="Floor" data-tip="Which floor of this layered map shows the layer. Every floor: all of them.">
                            <option value="">Every floor</option>
                            {[...Array(floors)].map((_, i) => <option key={i} value={i}>{i ? `Floor ${i + 1}` : 'Ground'}</option>)}
                          </select>
                        )}
                      </div>
                      <button className="art-sec-h art-sub-h" onClick={() => flip('layerFx')} aria-expanded={open.layerFx} data-tip="Glow, shadow, blur and animation for the whole layer.">
                        <svg className="art-chev" width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
                        <span className="small">Layer effects</span>
                      </button>
                      {open.layerFx && (
                        <div className="art-fx">
                          <Slider label="Glow" value={l.fx?.glow ?? 0} min={0} max={48} fmt={(v) => (v ? tiles(v) : 'Off')} onChange={(v) => tool.patchLayer(l.id, { fx: cleanFxObj({ ...l.fx, glow: v || undefined }) }, `art-lfx-${l.id}`)} tip={GLOW_TIP} />
                          {!!l.fx?.glow && <label className="art-swatch small" data-tip="The layer's halo color."><input type="color" value={l.fx.gc ?? '#ffffff'} onChange={(e) => tool.patchLayer(l.id, { fx: cleanFxObj({ ...l.fx, gc: e.target.value }) }, `art-lfx-${l.id}`)} /><span>Glow color</span></label>}
                          <Slider label="Shadow" value={l.fx?.sh ?? 0} min={0} max={24} fmt={(v) => (v ? tiles(v) : 'Off')} onChange={(v) => tool.patchLayer(l.id, { fx: cleanFxObj({ ...l.fx, sh: v || undefined }) }, `art-lfx-${l.id}`)} tip={SHADOW_TIP} />
                          <Slider label="Blur" value={l.fx?.blur ?? 0} min={0} max={24} fmt={(v) => (v ? tiles(v) : 'Off')} onChange={(v) => tool.patchLayer(l.id, { fx: cleanFxObj({ ...l.fx, blur: v || undefined }) }, `art-lfx-${l.id}`)} tip={BLUR_TIP} />
                          <div className="cad-row cad-seg art-seg5" role="group" aria-label="Layer animation">
                            <button className={`btn sm${!l.fx?.an ? ' on' : ''}`} data-tip="The layer stays still." onClick={() => tool.patchLayer(l.id, { fx: cleanFxObj({ ...l.fx, an: undefined, sp: undefined }) })}>None</button>
                            {ART_ANIMS.map((a) => <button key={a} className={`btn sm${l.fx?.an === a ? ' on' : ''}`} data-tip={LAYER_ANIM_TIP[a]} onClick={() => tool.patchLayer(l.id, { fx: cleanFxObj({ ...l.fx, an: a as ArtAnim }) })}>{a === 'cycle' ? 'Cycle' : ANIM_LABEL[a]}</button>)}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : <p className="muted small cad-empty">None yet. Draw and one is made.</p>}
        <div className="art-add">
          <span className="muted small">New layer</span>
          {ART_PLACES.map((p) => <button key={p} className="btn sm" data-tip={`New layer: ${PLACE_TIP[p]}`} data-add-layer={p} onClick={() => tool.addLayer(p)} disabled={layers.length >= artLayersFree(def)}>{PLACE_LABEL[p]}</button>)}
        </div>
      </Sec>
      <div className="art-foot">
        <span className={`small ${counts.bytes > ART_WARN_BYTES ? 'cad-warn' : 'muted'}`} data-testid="art-size-meter">{Math.ceil(counts.bytes / 1000)} of {ART_MAX_BYTES / 1000} KB</span>
      </div>
    </div>
  );
}
const cleanFxObj = (fx: ArtFx): ArtFx | undefined => {
  const o = { ...fx } as Record<string, unknown>;
  for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === 0) delete o[k];
  if (!o.an) delete o.sp;
  return Object.keys(o).length ? (o as ArtFx) : undefined;
};
