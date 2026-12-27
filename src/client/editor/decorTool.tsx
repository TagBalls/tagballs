/* The Decor tool (Shift+O; the palette's Decor tab): props placed by hand behind the play (art.decor.items,
   shared/mapArt.ts; the kit: shared/decorKit.ts; drawn by game/decor). A look only: the room never reads it.

 Pick a prop in the palette, click the map to place it (again and again; Esc stops). Drag one to move it, Shift-click or
 drag a box to pick more. Half tiles, Alt for anywhere. R turns (Shift+R back) or drag the round handle; drag the square
 corner to resize, or Small, Medium, Large, Huge and the slider in the panel. F flips. Behind the walls or in front of
 them (still under every piece and ball). Ctrl/⌘ C, V and D copy, paste and duplicate; Delete removes; arrows nudge.
 Every change is one undo step (the editor's own undo). The panel also holds Auto (a gravity map's own props), its
 amount, and "Clear Auto near mine". A prop by a flag, spawn, pickup, hazard, gate, button, portal, boost or bomb is
 outlined and warned about in the Check tab; one that looks like a piece is refused on publish. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapDef, ParsedMap } from '../../shared/map';
import { decorClashes } from '../../shared/map';
import { DECOR_ITEMS_MAX, DECOR_Q, DECOR_SCALE, DECOR_TEXT_MAX, cleanDecorText, type DecorItem, type DecorSetting, type MapArt } from '../../shared/mapArt';
import { FLIP, FRONT, KIT, KIT_BY_ID, KIT_SCALES, KIT_SIZES, KIT_THEMES, KIT_TINTS, clampScale, flipped, front, itemBox, itemHit, itemMatrix, kitFor, localBox, newItem, snapQ, turnBy, type KitKind } from '../../shared/decorKit';
import { COLORS } from '../game/render';
import * as DM from '../game/decor';
import { mapDecorMode } from '../game/decor/level';
/* (the editor draws the map's picture with these: Editor.tsx drawStaticDecor) */
export { DM };
import { FoldBtn } from './panelFold';

type Pt = [number, number];
interface Mods { shiftKey: boolean; altKey: boolean; ctrlKey?: boolean; metaKey?: boolean; button?: number }
interface DecorHost {
  def: () => MapDef;
  parsed: () => ParsedMap;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  scale: () => number;
}
export interface DecorOpts { s: number; r: number; flip: boolean; front: boolean; c: number; t: string }
const TITLE = (id: string) => id.replace(/top$/, ' (top)').replace(/^./, (c) => c.toUpperCase());
let clip: DecorItem[] = [];

export class DecorTool {
  armed: string | null = null;
  sel: number[] = [];
  opts: DecorOpts = { s: 100, r: 0, flip: false, front: false, c: 0, t: '' };
  hover: Pt | null = null;
  box: { a: Pt; b: Pt } | null = null;
  private drag: { k: 'move' | 'turn' | 'size'; at: Pt; orig: DecorItem[]; group: string; moved: boolean } | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: DecorHost) {}
  on(f: () => void) { this.subs.add(f); return () => void this.subs.delete(f); }
  changed() { for (const f of this.subs) f(); this.host.redraw(); }
  get moving() { return !!this.drag; }
  items(): DecorItem[] { const d = this.host.def().art?.decor?.items; return Array.isArray(d) ? d : []; }
  decor(): DecorSetting { return this.host.def().art?.decor ?? {}; }
  /* the setting as saved: empty parts dropped, the art left out when nothing's in it */
  putDecor(o: Partial<DecorSetting>, group = `decor:${++this.seq}`) {
    const def = this.host.def(), dc: DecorSetting = { ...(def.art?.decor ?? {}), ...o };
    if (!dc.k || dc.k === 'auto') delete dc.k;
    if (dc.d === undefined || dc.d === 1) delete dc.d;
    if (!dc.n) delete dc.n;
    if (!dc.a) delete dc.a;
    if (!dc.items?.length) delete dc.items;
    const { decor: _old, ...rest } = def.art ?? { layers: [] };
    const art: MapArt = Object.keys(dc).length ? { ...rest, decor: dc } : rest;
    this.host.commit({ ...def, art: art.layers.length || art.decor ? art : undefined }, group);
  }
  put(items: DecorItem[], group?: string) { this.putDecor({ items }, group); }
  setMode(a: string) {
    this.putDecor({ a: a === 'mine' ? 'mine' : 'off' });
    this.host.redraw();
  }
  arm(id: string | null) { this.armed = id; this.sel = []; this.changed(); }
  cancel() { this.drag = null; this.box = null; this.changed(); }
  /* the props a click would pick, top first (front layer over back, later over earlier) */
  private hitAt(p: Pt): number {
    const it = this.items(), pad = 4 / Math.max(1, this.host.scale());
    for (const layer of [true, false]) for (let i = it.length - 1; i >= 0; i--) if (front(it[i]) === layer && itemHit(it[i], p[0], p[1], pad)) return i;
    return -1;
  }
  /* the selection's box, its turn handle (above) and its size handle (the lower right corner), in tiles */
  selBox(): { x0: number; y0: number; x1: number; y1: number; turn: Pt; size: Pt } | null {
    const it = this.items(), bs = this.sel.map((i) => it[i] && itemBox(it[i])).filter(Boolean) as [number, number, number, number][];
    if (!bs.length) return null;
    const x0 = Math.min(...bs.map((b) => b[0])), y0 = Math.min(...bs.map((b) => b[1])), x1 = Math.max(...bs.map((b) => b[2])), y1 = Math.max(...bs.map((b) => b[3]));
    return { x0, y0, x1, y1, turn: [(x0 + x1) / 2, y0 - 14 / Math.max(1, this.host.scale())], size: [x1, y1] };
  }
  private near(a: Pt, b: Pt) { return Math.hypot(a[0] - b[0], a[1] - b[1]) * this.host.scale() <= 12; }
  onDown(p: Pt, e: Mods) {
    const items = this.items();
    if (this.armed) {
      if (items.length >= DECOR_ITEMS_MAX) return this.host.say(`${DECOR_ITEMS_MAX} props is the most a map can have.`, true);
      const k = KIT_BY_ID[this.armed], o = this.opts;
      const it = newItem(this.armed, p[0], p[1], { s: o.s, r: o.r, flip: o.flip, front: o.front, c: o.c, t: k?.text ? cleanDecorText(o.t) || undefined : undefined, free: e.altKey });
      this.put([...items, it]);
      this.sel = [items.length];
      return this.changed();
    }
    const sb = this.selBox();
    if (sb && this.near(p, sb.turn)) return void (this.drag = { k: 'turn', at: p, orig: items, group: `decor:${++this.seq}`, moved: false });
    if (sb && this.near(p, sb.size)) return void (this.drag = { k: 'size', at: p, orig: items, group: `decor:${++this.seq}`, moved: false });
    const i = this.hitAt(p);
    if (i >= 0) {
      if (e.shiftKey) this.sel = this.sel.includes(i) ? this.sel.filter((j) => j !== i) : [...this.sel, i];
      else if (!this.sel.includes(i)) this.sel = [i];
      if (this.sel.includes(i)) this.drag = { k: 'move', at: p, orig: items, group: `decor:${++this.seq}`, moved: false };
      return this.changed();
    }
    if (!e.shiftKey) this.sel = [];
    this.box = { a: p, b: p };
    this.changed();
  }
  onMove(p: Pt, e: Mods) {
    this.hover = p;
    const d = this.drag;
    if (this.box) { this.box.b = p; return this.changed(); }
    if (!d) return this.host.redraw();
    const next = d.orig.map((it) => [...it] as DecorItem);
    if (d.k === 'move') {
      const dx = p[0] - d.at[0], dy = p[1] - d.at[1];
      if (!d.moved && Math.hypot(dx, dy) * this.host.scale() < 3) return;
      for (const i of this.sel) { const o = d.orig[i]; if (!o) continue; next[i][1] = Math.max(0, snapQ(o[1] / DECOR_Q + dx, e.altKey)); next[i][2] = Math.max(0, snapQ(o[2] / DECOR_Q + dy, e.altKey)); }
    } else {
      for (const i of this.sel) {
        const o = d.orig[i];
        if (!o) continue;
        const ax = o[1] / DECOR_Q, ay = o[2] / DECOR_Q;
        if (d.k === 'turn') {
          const sb = this.selBox(), cx = this.sel.length > 1 && sb ? (sb.x0 + sb.x1) / 2 : ax, cy = this.sel.length > 1 && sb ? (sb.y0 + sb.y1) / 2 : ay - (KIT_BY_ID[o[0]]?.h ?? 1) * o[3] / 200;
          const a0 = Math.atan2(d.at[1] - cy, d.at[0] - cx), a1 = Math.atan2(p[1] - cy, p[0] - cx), deg = ((a1 - a0) * 180) / Math.PI;
          next[i][4] = turnBy(o[4], e.altKey ? deg : Math.round(deg / 15) * 15);
        } else {
          const f = Math.max(0.05, Math.hypot(p[0] - ax, p[1] - ay)) / Math.max(0.05, Math.hypot(d.at[0] - ax, d.at[1] - ay));
          next[i][3] = clampScale(e.altKey ? o[3] * f : Math.round((o[3] * f) / 10) * 10);
        }
      }
    }
    d.moved = true;
    this.put(next, d.group);
  }
  onUp() {
    if (this.box) {
      const { a, b } = this.box, x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
      if ((x1 - x0) * this.host.scale() > 4 || (y1 - y0) * this.host.scale() > 4) this.items().forEach((it, i) => { const bx = itemBox(it); if (bx && bx[0] >= x0 && bx[2] <= x1 && bx[1] >= y0 && bx[3] <= y1 && !this.sel.includes(i)) this.sel.push(i); });
      this.box = null;
    }
    this.drag = null;
    this.changed();
  }
  /* a change to the picked props, or to the next one placed when none are picked */
  edit(f: (it: DecorItem) => DecorItem, opt?: (o: DecorOpts) => void) {
    if (!this.sel.length) { opt?.(this.opts); return this.changed(); }
    const items = this.items().map((it, i) => (this.sel.includes(i) ? f([...it] as DecorItem) : it));
    this.put(items);
    this.changed();
  }
  setScale(s: number) { this.edit((it) => ((it[3] = clampScale(s)), it), (o) => (o.s = clampScale(s))); }
  turn(d: number) { this.edit((it) => ((it[4] = turnBy(it[4], d)), it), (o) => (o.r = turnBy(o.r, d))); }
  setTurn(r: number) { this.edit((it) => ((it[4] = turnBy(r, 0)), it), (o) => (o.r = turnBy(r, 0))); }
  flip() { this.edit((it) => ((it[5] ^= FLIP), it), (o) => (o.flip = !o.flip)); }
  setFront(v: boolean) { this.edit((it) => ((it[5] = (it[5] & ~FRONT) | (v ? FRONT : 0)), it), (o) => (o.front = v)); }
  setTint(c: number) { this.edit((it) => ((it[6] = c), it), (o) => (o.c = c)); }
  setText(t: string) { const c = cleanDecorText(t); this.edit((it) => { if (!KIT_BY_ID[it[0]]?.text) return it; const n = it.slice(0, 7) as DecorItem; if (c) n.push(c); return n; }, (o) => (o.t = t.slice(0, DECOR_TEXT_MAX))); }
  remove() { if (!this.sel.length) return; this.put(this.items().filter((_, i) => !this.sel.includes(i))); this.sel = []; this.changed(); }
  copy() { clip = this.sel.map((i) => this.items()[i]).filter(Boolean).map((it) => [...it] as DecorItem); }
  paste(at?: Pt | null) {
    if (!clip.length) return;
    const items = this.items(), room = DECOR_ITEMS_MAX - items.length;
    if (room <= 0) return this.host.say(`${DECOR_ITEMS_MAX} props is the most a map can have.`, true);
    const bx = Math.min(...clip.map((c) => c[1])), by = Math.min(...clip.map((c) => c[2]));
    const ox = at ? snapQ(at[0]) - bx : DECOR_Q, oy = at ? snapQ(at[1]) - by : DECOR_Q;
    const add = clip.slice(0, room).map((c) => { const n = [...c] as DecorItem; n[1] = Math.max(0, n[1] + ox); n[2] = Math.max(0, n[2] + oy); return n; });
    this.put([...items, ...add]);
    this.sel = add.map((_, k) => items.length + k);
    this.changed();
  }
  nudge(dx: number, dy: number) { this.edit((it) => ((it[1] = Math.max(0, it[1] + dx)), (it[2] = Math.max(0, it[2] + dy)), it)); }
  /* placed props by a play piece (shared/map.ts decorClashes): outlined, and the Check tab warns */
  private ck: unknown = null;
  private cs = new Set<number>();
  clashes(): Set<number> {
    const d = this.host.def();
    if (d !== this.ck) { this.ck = d; try { this.cs = new Set(this.items().length ? decorClashes(this.host.parsed(), this.items(), itemBox) : []); } catch { this.cs = new Set(); } }
    return this.cs;
  }
  onKey(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (e.key === 'Escape') {
      if (this.drag || this.box) return this.cancel(), true;
      if (this.armed) return this.arm(null), true;
      if (this.sel.length) return ((this.sel = []), this.changed(), true);
      return false;
    }
    const any = this.sel.length > 0 || !!this.armed;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel.length) return this.remove(), true;
    if (mod && k === 'c' && this.sel.length) return this.copy(), true;
    if (mod && k === 'x' && this.sel.length) return this.copy(), this.remove(), true;
    if (mod && k === 'v' && clip.length) return this.paste(this.hover), true;
    if (mod && k === 'd' && this.sel.length) return this.copy(), this.paste(null), true;
    if (mod && k === 'a') { this.sel = this.items().map((_, i) => i); this.changed(); return true; }
    if (mod || e.altKey) return false;
    if (k === 'r' && any) return this.turn(e.shiftKey ? -15 : 15), true;
    if (k === 'f' && any) return this.flip(), true;
    if ((e.key === '[' || e.key === ']') && any) {
      const now = this.sel.length ? this.items()[this.sel[0]]?.[3] ?? 100 : this.opts.s;
      return this.setScale(now * (e.key === ']' ? 1.25 : 0.8)), true;
    }
    if (e.key.startsWith('Arrow') && this.sel.length) {
      const n = e.shiftKey ? DECOR_Q : 1;
      const [dx, dy] = ({ ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] } as Record<string, [number, number]>)[e.key] ?? [0, 0];
      this.nudge(dx, dy);
      return true;
    }
    return false;
  }
}

/* ---------- on the map (tile units) ---------- */
export function drawDecorOverlay(g: CanvasRenderingContext2D, px: number, tool: DecorTool) {
  const items = tool.items(), bad = tool.clashes();
  g.save();
  const outline = (it: DecorItem, color: string, dash: number[]) => {
    const kind = KIT_BY_ID[it[0]];
    if (!kind) return;
    const [x0, y0, x1, y1] = localBox(kind), m = itemMatrix(it);
    g.save(); g.transform(...m);
    g.strokeStyle = color; g.lineWidth = (1.5 * px) / (it[3] / 100); g.setLineDash(dash.map((v) => (v * px) / (it[3] / 100)));
    g.strokeRect(x0, y0, x1 - x0, y1 - y0); g.restore();
  };
  for (const i of bad) if (items[i]) outline(items[i], 'rgba(255,120,80,0.95)', [4, 3]);
  for (const i of tool.sel) if (items[i]) outline(items[i], 'rgba(255,210,63,0.95)', []);
  const sb = tool.selBox();
  if (sb && !tool.armed) {
    g.strokeStyle = 'rgba(255,210,63,0.6)'; g.lineWidth = px; g.setLineDash([4 * px, 3 * px]);
    g.strokeRect(sb.x0, sb.y0, sb.x1 - sb.x0, sb.y1 - sb.y0); g.setLineDash([]);
    g.beginPath(); g.moveTo((sb.x0 + sb.x1) / 2, sb.y0); g.lineTo(sb.turn[0], sb.turn[1]); g.stroke();
    g.fillStyle = '#ffd23f'; g.strokeStyle = '#1a2036'; g.lineWidth = 1.5 * px;
    g.beginPath(); g.arc(sb.turn[0], sb.turn[1], 5 * px, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillRect(sb.size[0] - 5 * px, sb.size[1] - 5 * px, 10 * px, 10 * px); g.strokeRect(sb.size[0] - 5 * px, sb.size[1] - 5 * px, 10 * px, 10 * px);
  }
  /* what a click would place, where it would go */
  if (tool.armed && tool.hover && KIT_BY_ID[tool.armed]) {
    const o = tool.opts, it = newItem(tool.armed, tool.hover[0], tool.hover[1], { s: o.s, r: o.r, flip: o.flip, front: o.front, c: o.c, t: o.t || undefined });
    g.globalAlpha = 0.75;
    DM.withItem(g, it, () => DM.drawKind(g, DM.decorPal(COLORS), it[0], it[7] ?? '', 'city'));
    g.globalAlpha = 1;
    outline(it, 'rgba(255,255,255,0.5)', [3, 3]);
  }
  if (tool.box) {
    const { a, b } = tool.box;
    g.fillStyle = 'rgba(255,210,63,0.08)'; g.strokeStyle = 'rgba(255,210,63,0.8)'; g.lineWidth = px; g.setLineDash([4 * px, 3 * px]);
    g.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    g.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  }
  g.restore();
}

/* ---------- thumbnails ---------- */
const thumbs = new Map<string, string>();
/* a kind drawn to fit a square of n CSS px (2x), in the editor's pack: a data URL, kept per pack */
export function thumbOf(k: KitKind, n = 44): string {
  const key = `${k.id}:${COLORS.floorA}${COLORS.wall}`;
  let u = thumbs.get(key);
  if (u) return u;
  const c = document.createElement('canvas');
  c.width = c.height = n * 2;
  const g = c.getContext('2d')!;
  g.fillStyle = COLORS.floorA; g.fillRect(0, 0, c.width, c.height);
  const [x0, y0, x1, y1] = localBox(k), s = (c.width * 0.84) / Math.max(x1 - x0, y1 - y0, 0.5);
  g.setTransform(s, 0, 0, s, c.width / 2 - ((x0 + x1) / 2) * s, c.height / 2 - ((y0 + y1) / 2) * s);
  DM.drawKind(g, DM.decorPal(COLORS), k.id, k.text ? (k.id === 'number' ? '7' : k.id === 'scoreboard' ? '3 : 1' : 'Hi') : '', 'city');
  u = c.toDataURL();
  thumbs.set(key, u);
  return u;
}

/* ---------- the palette's Decor tab: search, theme, view, the kit ---------- */
export function DecorPalette({ tool, def, onPick }: { tool: DecorTool | null; def: MapDef; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [th, setTh] = useState<string>('all');
  const [size, setSize] = useState<number>(-1);
  const [view, setView] = useState<'map' | 'all'>('map');
  const [, force] = useState(0);
  useEffect(() => tool?.on(() => force((n) => n + 1)), [tool]);
  const grav = (def.gravity ?? 0) > 0;
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return kitFor(grav, s ? 'all' : view).filter((k) => (th === 'all' || k.th === th) && (size < 0 || k.size === size) && (!s || k.id.includes(s) || k.th.includes(s) || KIT_SIZES[k.size].toLowerCase() === s));
  }, [q, th, view, grav, size]);
  return (
    <div className="tbe-decor-pal" data-testid="decor-palette">
      <div className="tbe-decor-bar">
        <input type="search" value={q} placeholder="Search props" aria-label="Search props" data-testid="decor-search" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <select value={th} aria-label="Theme" data-testid="decor-theme" onChange={(e) => setTh(e.target.value)}>
          <option value="all">All themes</option>
          {KIT_THEMES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
        </select>
        <select value={size} aria-label="Size" data-testid="decor-size" onChange={(e) => setSize(Number(e.target.value))}>
          <option value={-1}>All sizes</option>
          {KIT_SIZES.map((z, i) => <option key={z} value={i}>{z}</option>)}
        </select>
        <select value={view} aria-label="View" data-testid="decor-view" onChange={(e) => setView(e.target.value as 'map' | 'all')}>
          <option value="map">{grav ? 'Side view' : 'Top view'}</option>
          <option value="all">Both views</option>
        </select>
      </div>
      {!list.length && <p className="muted small">No props match.</p>}
      <div className="tbe-decor-grid">
        {list.map((k) => (
          <button key={k.id} className={tool?.armed === k.id ? 'on' : ''} data-kind={k.id} data-tip={`${TITLE(k.id)} · ${KIT_SIZES[k.size]}`} aria-label={TITLE(k.id)} onClick={() => onPick(k.id)}>
            <img src={thumbOf(k)} alt="" width={44} height={44} draggable={false} />
          </button>
        ))}
      </div>
      <p className="muted small">{KIT.length} props. Click one, then the map.</p>
    </div>
  );
}

/* ---------- the tool's panel ---------- */
export function DecorPanel({ tool, def }: { tool: DecorTool; def: MapDef }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const items = tool.items(), picked = tool.sel.map((i) => items[i]).filter(Boolean);
  const first = picked[0], o = tool.opts;
  const scale = first ? first[3] : o.s, turn = first ? first[4] : o.r, isFront = first ? front(first) : o.front, tint = first ? first[6] : o.c, flip = first ? flipped(first) : o.flip;
  const textKind = first ? KIT_BY_ID[first[0]]?.text : tool.armed ? KIT_BY_ID[tool.armed]?.text : false;
  const bad = tool.clashes().size;
  const textRef = useRef<HTMLInputElement>(null);
  return (
    <div className="cad-panel obj-panel" role="dialog" aria-label="Decor" data-testid="decor-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>Decor</b>
        <span className="muted small" data-testid="decor-count">{items.length} of {DECOR_ITEMS_MAX}</span>
      </div>
      <p className="muted small">{picked.length ? `${picked.length} picked` : tool.armed ? `Placing ${TITLE(tool.armed).toLowerCase()}` : 'Pick a prop in the palette'}</p>
      <div className="tbe-decor-row" role="group" aria-label="Size">
        {KIT_SCALES.map(([n, s]) => <button key={n} className={`btn sm${scale === s ? ' on' : ''}`} data-testid={`decor-size-${n.toLowerCase()}`} onClick={() => tool.setScale(s)}>{n}</button>)}
      </div>
      <label className="tbe-decor-slider">Size <input type="range" min={DECOR_SCALE[0]} max={DECOR_SCALE[1]} step={5} value={scale} data-testid="decor-scale" onChange={(e) => tool.setScale(Number(e.target.value))} /> <span>{scale}%</span></label>
      <label className="tbe-decor-slider">Turn <input type="range" min={0} max={345} step={15} value={turn} data-testid="decor-turn" onChange={(e) => tool.setTurn(Number(e.target.value))} /> <span>{turn}°</span></label>
      <div className="tbe-decor-row">
        <button className={`btn sm${flip ? ' on' : ''}`} data-testid="decor-flip" onClick={() => tool.flip()}>Flip</button>
        <button className={`btn sm${!isFront ? ' on' : ''}`} data-testid="decor-back" data-tip="Behind the walls" onClick={() => tool.setFront(false)}>Behind</button>
        <button className={`btn sm${isFront ? ' on' : ''}`} data-testid="decor-front" data-tip="In front of the walls, still under every piece and ball" onClick={() => tool.setFront(true)}>In front</button>
      </div>
      <div className="tbe-decor-row tbe-decor-tints" role="group" aria-label="Tint">
        <button className={`btn sm${!tint ? ' on' : ''}`} onClick={() => tool.setTint(0)} data-tip="The pack's own colors">Own</button>
        {KIT_TINTS.map((t, i) => <button key={t.id} className={`tbe-decor-tint${tint === i + 1 ? ' on' : ''}`} style={{ background: t.hex }} aria-label={t.id} data-tip={t.id[0].toUpperCase() + t.id.slice(1)} onClick={() => tool.setTint(i + 1)} />)}
      </div>
      {textKind && <label className="tbe-decor-slider">Text <input ref={textRef} type="text" maxLength={DECOR_TEXT_MAX} defaultValue={first?.[7] ?? o.t} key={tool.sel.join()} data-testid="decor-text" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => tool.setText(e.target.value)} /></label>}
      {picked.length > 0 && (
        <div className="tbe-decor-row">
          <button className="btn sm" onClick={() => tool.copy()}>Copy</button>
          <button className="btn sm" onClick={() => { tool.copy(); tool.paste(null); }}>Duplicate</button>
          <button className="btn sm danger" data-testid="decor-delete" onClick={() => tool.remove()}>Delete</button>
        </div>
      )}
      {bad > 0 && <p className="small tbe-decor-warn" data-testid="decor-warn">{bad === 1 ? 'A prop sits by a play piece.' : `${bad} props sit by play pieces.`} Move it clear.</p>}
      <label className="tbe-decor-slider" data-tip="What players see">Decoration <select value={mapDecorMode(def)} data-testid="decor-level" onChange={(e) => tool.setMode(e.target.value)}>
        <option value="off">Off</option>
        <option value="mine">My props</option>
      </select></label>
      <p className="muted small">R turn · F flip · [ ] size · Alt anywhere</p>
    </div>
  );
}
