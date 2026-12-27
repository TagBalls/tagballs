/* The Contraptions tool (key A): spinning walls, pendulums, gears, turnstiles, see-saws, doors, sliders, crates,
 trampolines, rope bridges and glass (shared/contraptions.ts).

 Pick a kind (the panel, or the palette's Contraptions group), then click the map: it lands with its anchor there
 (half tiles; Alt: exactly). Click a contraption to select it and drag it to move it. Its handles:
   - the anchor (a ring with a cross): drag it anywhere, inside the body or outside it; the body stays put, so the
     body turns about the new point;
   - the turn handle (the dot past the body's reach): its start angle (Shift: 15° steps);
   - arc handles (on a dashed arc): a hinge's angle limits, a sweeping wall's two ends, a pendulum's swing;
   - an end handle: a rope bridge's far end, a slider's rail end.
 The inspector holds the rest: the body (a bar, a cross, a disc, an arm with a weight, a gear, or any wall shape:
 "Use selected shape" takes what's picked in Draw wall, "Use selected tiles" the wall tiles in the Pointer's box),
 the motor or the spring, a button to wire (click "Wire to a button", then the button), gears ("Turns with").
 R / Shift R turns 15°, arrows nudge, Delete removes, Ctrl/⌘ C, V, D copy, paste and duplicate.

 Every change is one commit (undo and redo, and the shared session's patch of `contraptions`); symmetry (M) places
 the mirrored copy too. On a multi-layer map a contraption goes on the layer being edited, and the tool shows and edits
 that layer's. */
import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { isDiagChar, isSolidChar } from '../../shared/map';
import { SEESAW_TIP_LIVE } from '../../shared/seesawTipLive';
import { BRIDGE_SEGS, CRATE_SIZES, CRATE_WEIGHTS, CT, CT_KINDS, ctLim, CT_MAX, CT_PROPS, SEESAW_TILTS, WIRE_ACTS, bodyOf, seesawMax, cleanContraption, ctMapPoses, mirrorCt, nearBody, newCtId, outlineAt, partsOf, propCount, reachOf, turnOf, type Contraption, type CtBody, type CtKind, type WireAct } from '../../shared/simData/contraptions';
import { rotateAbout, transformNode, translate, type CadNode, type PathCmd, type Pt } from '../../shared/cad';
import { MOV_WEIGHT_NAMES } from '../../shared/movable';
import type { Rect, Sym } from './ops';
import { alignTo, drawGuides, type Guides } from './guides';
import { FoldBtn } from './panelFold';
import { CT_ORDER, CtIcon } from './toolBits';
export { CT_ORDER, CT_PALETTE, CtIcon, drawCtMap } from './toolBits';

interface CtHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  sym: () => Sym;
  scale: () => number;
  /* the layer being edited (contraptions are on the ground) */
  layer: () => number;
  /* what Draw wall has picked (top-level shapes, by index into def.drawn), and the Pointer's box */
  cadSel: () => number[];
  tileSel: () => Rect | null;
}
interface Mods { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; button?: number }
type Drag =
  | { k: 'move'; base: MapDef; start: Pt; id: string; moved: boolean; group: string }
  | { k: 'anchor'; base: MapDef; id: string; group: string }
  | { k: 'turn'; base: MapDef; id: string; group: string }
  | { k: 'arc'; base: MapDef; id: string; which: 0 | 1; group: string }
  | { k: 'end'; base: MapDef; id: string; group: string };

const CLIP_KEY = 'tb-contraptions-clip';
const angN = (a: number) => Math.round((((a % 360) + 360) % 360) * 100) / 100 % 360;
const sizeOf = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });
const list0 = (def: MapDef) => def.contraptions ?? [];
const withCts = (def: MapDef, list: Contraption[]): MapDef => ({ ...def, contraptions: list.length ? list : undefined });
const snapHalf = (v: number) => Math.round(v * 2) / 2;
const snap64 = (v: number) => Math.round(v * 64) / 64;
/* what a contraption looks like where the editor shows it: its start pose (motors at tick 0) */
const startDeg = (c: Contraption) => (CT[c.kind].fam === 'motor' ? ctMapPoses([{ ...c, gear: undefined }], 0)[0].a : c.angle);

export class CtTool {
  kind: CtKind | null = null;
  sel: string | null = null;
  drag: Drag | null = null;
  /* the alignment guides of the contraption being dragged (guides.ts) */
  guides: Guides | null = null;
  hover: Pt | null = null;
  /* "Wire to a button": the next click picks the button */
  wiring = false;
  /* motors turn in the editor (a preview of their motion) */
  preview = false;
  private clip: Contraption | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  private t0 = performance.now();
  constructor(private host: CtHost) {
    try {
      const c = JSON.parse(localStorage.getItem(CLIP_KEY) ?? 'null');
      if (c && typeof c === 'object') this.clip = c;
    } catch { /* no clipboard */ }
  }
  on(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  private changed() {
    for (const f of this.subs) f();
    this.host.redraw();
  }
  redraw() { this.host.redraw(); }
  /* "Wire to a button" on or off */
  toggleWiring() {
    this.wiring = !this.wiring;
    this.kind = null;
    this.changed();
  }
  arm(kind: CtKind | null) {
    this.kind = kind;
    this.wiring = false;
    if (kind) this.sel = null;
    this.changed();
  }
  select(id: string | null) {
    this.sel = id;
    this.wiring = false;
    this.changed();
  }
  list() { return list0(this.host.def()); }
  selected() { return this.list().find((c) => c.id === this.sel) ?? null; }
  /* the tick the editor shows motors at (0 unless the preview runs) */
  tick() { return this.preview ? ((performance.now() - this.t0) / 1000) * 60 : 0; }
  private group(k: string) { return `ct-${k}-${++this.seq}`; }
  /* (any layer: a contraption is on the layer being edited when it's placed, and the tool works on that layer's) */
  private ground() {
    return true;
  }
    onLayer(c: Contraption) { return (c.layer ?? 0) === this.host.layer(); }
  /* the contraptions with `next` in place of the list: checked against the limits, then one commit */
  put(next: Contraption[], group?: string, base?: MapDef): boolean {
    if (next.length > CT_MAX) {
      this.host.say(`A map can have ${CT_MAX} contraptions at most.`, true);
      return false;
    }
    const props = next.reduce((s, c) => s + propCount(c), 0);
    if (props > CT_PROPS) {
      this.host.say(`A map can have ${CT_PROPS} moving props at most (a bridge counts each plank). This would make ${props}.`, true);
      return false;
    }
    this.host.commit(withCts(base ?? this.host.def(), next), group);
    return true;
  }
  /* change the selected contraption (one commit; group merges a run of the same edit) */
  patch(f: (c: Contraption) => Contraption, group?: string) {
    const c = this.selected();
    if (!c || !this.ground()) return;
    this.put(this.list().map((q) => (q.id === c.id ? tidy(f(q)) : q)), group);
    this.changed();
  }
  remove() {
    if (!this.sel) return;
    this.put(this.list().filter((c) => c.id !== this.sel));
    this.sel = null;
    this.changed();
  }
  private make(kind: CtKind, at: Pt): Contraption {
    const taken = this.list().map((c) => c.id);
    const c: Contraption = { id: newCtId(taken), kind, x: at[0], y: at[1], angle: kind === 'pendulum' ? 90 : 0, ...(this.host.layer() ? { layer: this.host.layer() } : {}) };
    const { w } = sizeOf(this.host.def());
    if (kind === 'bridge') {
      c.ex = Math.min(w - 1, at[0] + 8);
      c.ey = at[1];
    }
    return c;
  }
  place(at: Pt, free: boolean) {
    if (!this.ground()) return;
    const kind = this.kind!;
    const p: Pt = free ? [snap64(at[0]), snap64(at[1])] : [snapHalf(at[0]), snapHalf(at[1])];
    const c = this.make(kind, p);
    const add = [c];
    const sym = this.host.sym();
    if (sym !== 'none') {
      const { w, h } = sizeOf(this.host.def());
      const m = mirrorCt(c, w, h, sym);
      if (Math.hypot(m.x - c.x, m.y - c.y) > 0.01) add.push({ ...m, id: newCtId([...this.list().map((q) => q.id), c.id]) });
    }
    if (this.put([...this.list(), ...add])) {
      this.sel = c.id;
      if (CT[kind].gravity && !this.host.def().gravity) this.host.say(`${CT[kind].name}: it needs gravity to do anything. Turn gravity on in the map's settings.`);
      this.changed();
    }
  }

  /* ---------- handles ---------- */
  private tol() { return 8 / this.host.scale(); }
  handles(c: Contraption): { k: 'anchor' | 'turn' | 'end' | 'arc0' | 'arc1'; p: Pt }[] {
    const parts = partsOf(bodyOf(c));
    const reach = c.kind === 'bridge' ? 1 : reachOf(parts);
    const a = startDeg(c);
    const [co, si] = turnOf(a);
    const out: { k: 'anchor' | 'turn' | 'end' | 'arc0' | 'arc1'; p: Pt }[] = [{ k: 'anchor', p: [c.x, c.y] }];
    if (c.kind !== 'bridge') out.push({ k: 'turn', p: [c.x + co * (reach + 0.8), c.y + si * (reach + 0.8)] });
    if (c.kind === 'bridge') out.push({ k: 'end', p: [c.ex ?? c.x + 6, c.ey ?? c.y] });
    if (c.kind === 'slider') {
      const [ux, uy] = turnOf(c.angle), L = c.len ?? CT.slider.dflt.len!;
      out.push({ k: 'end', p: [c.x + ux * L, c.y + uy * L] });
    }
    const arc = arcOf(c);
    if (arc) {
      const R = arcR(c);
      for (const [i, d] of [[0, arc[0]], [1, arc[1]]] as const) {
        const [x, y] = turnOf(c.angle + d);
        out.push({ k: i ? 'arc1' : 'arc0', p: [c.x + x * R, c.y + y * R] });
      }
    }
    return out;
  }
  hit(at: Pt): { c: Contraption; h?: string } | null {
    const tol = this.tol();
    const sel = this.selected();
    if (sel) for (const h of this.handles(sel)) if (Math.hypot(h.p[0] - at[0], h.p[1] - at[1]) < tol) return { c: sel, h: h.k };
    const list = this.list().filter((q) => this.onLayer(q));
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i];
      if (c.kind === 'bridge') {
        if (distSeg(at, [c.x, c.y], [c.ex ?? c.x, c.ey ?? c.y]) < 0.6) return { c };
        continue;
      }
      if (nearBody(partsOf(bodyOf(c)), c.x, c.y, startDeg(c), at[0], at[1], 0.15) || Math.hypot(c.x - at[0], c.y - at[1]) < tol) return { c };
    }
    return null;
  }

  /* ---------- pointer ---------- */
  onDown(at: Pt, e: Mods) {
    if (e.button === 2) return;
    if (this.wiring) return this.wireAt(at);
    const hit = this.hit(at);
    const base = this.host.def();
    if (hit?.h && hit.c.id === this.sel) {
      if (!this.ground()) return;
      const id = hit.c.id;
      this.drag = hit.h === 'anchor' ? { k: 'anchor', base, id, group: this.group('anchor') } : hit.h === 'turn' ? { k: 'turn', base, id, group: this.group('turn') } : hit.h === 'end' ? { k: 'end', base, id, group: this.group('end') } : { k: 'arc', base, id, which: hit.h === 'arc1' ? 1 : 0, group: this.group('arc') };
      return;
    }
    /* a click on a contraption picks it, for its handles and settings, and keeps the armed kind: a click on empty
       floor places the next one */
    if (hit) {
      this.sel = hit.c.id;
      this.drag = { k: 'move', base, start: at, id: hit.c.id, moved: false, group: this.group('move') };
      this.changed();
      return;
    }
    if (this.kind) return this.place(at, e.altKey);
    this.select(null);
  }
  onMove(at: Pt, e: Mods) {
    this.hover = at;
    const d = this.drag;
    if (!d) return this.host.redraw();
    const c0 = list0(d.base).find((c) => c.id === d.id);
    if (!c0) return;
    const free = e.altKey;
    const sn = (v: number) => (free ? snap64(v) : Math.round(v * 4) / 4);
    let c: Contraption = c0;
    if (d.k === 'move') {
      let dx = sn(at[0] - d.start[0]), dy = sn(at[1] - d.start[1]);
      if (!dx && !dy && !d.moved) return;
      d.moved = true;
      /* lined up with another contraption's anchor or the map's middle: a guide (an Alt drag snaps onto it) */
      const { w: mw, h: mh } = sizeOf(d.base);
      const others: Pt[] = [...list0(d.base).filter((q) => q.id !== d.id && this.onLayer(q)).map((q): Pt => [q.x, q.y]), [mw / 2, mh / 2]];
      const al = alignTo([c0.x + dx, c0.y + dy], others, free ? 8 / this.host.scale() : 0.001, free);
      dx = al.p[0] - c0.x;
      dy = al.p[1] - c0.y;
      this.guides = al.g;
      c = { ...c0, x: c0.x + dx, y: c0.y + dy, ...(c0.ex !== undefined ? { ex: c0.ex + dx, ey: (c0.ey ?? 0) + dy } : {}) };
    } else if (d.k === 'anchor') {
      /* the anchor moves; the body stays where it is on the map (its offset in its own frame takes the difference) */
      const nx = sn(at[0]), ny = sn(at[1]);
      if (c0.kind === 'bridge') c = { ...c0, x: nx, y: ny };
      else {
        const [co, si] = turnOf(-c0.angle);
        const dx = c0.x - nx, dy = c0.y - ny;
        const lx = dx * co - dy * si, ly = dx * si + dy * co;
        const b = bodyOf(c0);
        c = { ...c0, x: nx, y: ny, body: { ...b, ox: snap64((b.ox ?? 0) + lx), oy: snap64((b.oy ?? 0) + ly) } as CtBody };
      }
    } else if (d.k === 'turn') {
      let a = (Math.atan2(at[1] - c0.y, at[0] - c0.x) * 180) / Math.PI;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      else a = Math.round(a);
      c = { ...c0, angle: angN(a) };
    } else if (d.k === 'end') {
      if (c0.kind === 'bridge') c = { ...c0, ex: sn(at[0]), ey: sn(at[1]) };
      else {
        const dx = at[0] - c0.x, dy = at[1] - c0.y;
        let a = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
        if (e.shiftKey) a = Math.round(a / 15) * 15;
        c = { ...c0, angle: angN(a), len: Math.max(0.5, Math.round(Math.hypot(dx, dy) * 4) / 4) };
      }
    } else if (d.k === 'arc') {
      let a = (Math.atan2(at[1] - c0.y, at[0] - c0.x) * 180) / Math.PI - c0.angle;
      a -= 360 * Math.round(a / 360);
      a = e.shiftKey ? Math.round(a / 15) * 15 : Math.round(a);
      c = setArc(c0, d.which, a);
    }
    const next = list0(d.base).map((q) => (q.id === d.id ? tidy(c) : q));
    this.host.commit(withCts(d.base, next), d.group);
    this.changed();
  }
  onUp(_at: Pt, _e: Mods) {
    this.drag = null;
    this.guides = null;
    this.changed();
  }
  private wireAt(at: Pt) {
    const def = this.host.def();
    const x = Math.floor(at[0]), y = Math.floor(at[1]);
    this.wiring = false;
    if (def.tiles[y]?.[x] !== 'x') {
      this.host.say('That isn’t a button. Click “Wire to a button” again, then a button tile.', true);
      return this.changed();
    }
    this.patch((c) => ({ ...c, wire: [x, y] }));
    this.host.say('Wired. The motor now answers that button.');
  }
  onKey(e: KeyboardEvent): boolean {
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (k === 'escape') {
      if (this.wiring) this.wiring = false;
      else if (this.kind) this.kind = null;
      else this.sel = null;
      this.changed();
      return true;
    }
    const c = this.selected();
    if (mod && k === 'v' && this.clip) return this.paste(), true;
    if (!c) return false;
    if (k === 'delete' || k === 'backspace') return this.remove(), true;
    if (k === 'r' && !mod) {
      this.patch((q) => ({ ...q, angle: angN(q.angle + (e.shiftKey ? -15 : 15)) }), 'ct-r');
      return true;
    }
    if (mod && (k === 'c' || k === 'd')) {
      this.clip = JSON.parse(JSON.stringify(c));
      try { localStorage.setItem(CLIP_KEY, JSON.stringify(this.clip)); } catch { /* full */ }
      if (k === 'd') this.paste();
      else this.host.say('Copied.');
      return true;
    }
    const step = e.shiftKey ? 1 : 1 / 8;
    const dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0, dy = k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0;
    if (dx || dy) {
      this.patch((q) => ({ ...q, x: q.x + dx, y: q.y + dy, ...(q.ex !== undefined ? { ex: q.ex + dx, ey: (q.ey ?? 0) + dy } : {}) }), 'ct-nudge');
      return true;
    }
    return false;
  }
  paste() {
    if (!this.clip || !this.ground()) return;
    const at = this.hover ?? [this.clip.x + 1, this.clip.y + 1];
    const dx = snapHalf(at[0]) - this.clip.x, dy = snapHalf(at[1]) - this.clip.y;
    const { w, h } = sizeOf(this.host.def());
    const nl = this.host.def().layers?.length ?? 0;
    const c = cleanContraption({ ...this.clip, id: newCtId(this.list().map((q) => q.id)), x: this.clip.x + dx, y: this.clip.y + dy, ...(this.clip.ex !== undefined ? { ex: this.clip.ex + dx, ey: (this.clip.ey ?? 0) + dy } : {}), layer: this.host.layer() || undefined }, w, h, undefined, nl);
    if (!c) return this.host.say('Can’t paste there: outside the map.', true);
    /* a pasted gear follows the same leader; a pasted wire keeps its button */
    if (this.put([...this.list(), c])) {
      this.sel = c.id;
      this.changed();
    }
  }

  /* ---------- the body ---------- */
  setBody(b: CtBody) {
    this.patch((c) => ({ ...c, body: b }));
  }
  /* the shapes picked in Draw wall become the selected contraption's body (they leave the static walls) */
  useCadSelection() {
    const c = this.selected();
    if (!c) return;
    const def = this.host.def();
    const idx = this.host.cadSel().filter((i) => def.drawn?.[i]);
    if (!idx.length) return this.host.say('Pick a shape with Draw wall (D) first, then come back here.', true);
    const nodes = idx.map((i) => def.drawn![i]);
    const node: CadNode = nodes.length === 1 ? nodes[0] : { kids: nodes };
    /* into the body's own frame: the anchor at 0, 0 and its angle 0 */
    const local = transformNode(transformNode(node, translate(-c.x, -c.y)), rotateAbout(0, 0, -c.angle));
    const drawn = def.drawn!.filter((_, i) => !idx.includes(i));
    const next = withCts({ ...def, drawn: drawn.length ? drawn : undefined }, this.list().map((q) => (q.id === c.id ? { ...q, body: { k: 'cad', node: local } } : q)));
    this.host.commit(next);
    this.host.say(`${nodes.length === 1 ? 'That shape is' : 'Those shapes are'} now the ${CT[c.kind].name.toLowerCase()}'s body.`);
    this.changed();
  }
  /* the wall tiles in the Pointer's box become the body (squares and corners, joined), and floor where they were */
  useTileSelection() {
    const c = this.selected();
    const r = this.host.tileSel();
    if (!c) return;
    if (!r) return this.host.say('Box some wall tiles with the Pointer (V) first.', true);
    const def = this.host.def();
    const path: PathCmd[] = [];
    const rows = def.tiles.map((row) => row.split(''));
    const cells = r.cells ?? [...Array(r.w * r.h)].map((_, i) => [r.x + (i % r.w), r.y + Math.floor(i / r.w)] as [number, number]);
    let n = 0;
    for (const [x, y] of cells) {
      const ch = rows[y]?.[x];
      if (!ch || (!isSolidChar(ch) && !isDiagChar(ch))) continue;
      const corners: Pt[] = isDiagChar(ch) ? diagTri(ch, x, y) : [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
      corners.forEach((p, i) => path.push([i ? 'L' : 'M', p[0], p[1]] as PathCmd));
      path.push(['Z']);
      rows[y][x] = '.';
      n++;
    }
    if (!n) return this.host.say('No wall tiles in the box.', true);
    const node: CadNode = { path, nz: 1 };
    const local = transformNode(transformNode(node, translate(-c.x, -c.y)), rotateAbout(0, 0, -c.angle));
    const next = withCts({ ...def, tiles: rows.map((row) => row.join('')) }, this.list().map((q) => (q.id === c.id ? { ...q, body: { k: 'cad', node: local } } : q)));
    this.host.commit(next);
    this.host.say(`${n} wall ${n === 1 ? 'tile is' : 'tiles are'} now the body. Their cells are floor.`);
    this.changed();
  }
  /* the body back to plain walls where it starts, and the contraption gone */
  detach() {
    const c = this.selected();
    if (!c || c.kind === 'bridge') return;
    const def = this.host.def();
    const node = bodyNode(bodyOf(c));
    const placed = transformNode(transformNode(node, rotateAbout(0, 0, startDeg(c))), translate(c.x, c.y));
    const next = withCts({ ...def, drawn: [...(def.drawn ?? []), placed] }, this.list().filter((q) => q.id !== c.id));
    this.host.commit(next);
    this.sel = null;
    this.host.say('Detached: the body is a wall shape again (Draw wall edits it).');
    this.changed();
  }
}

/* a body as a CAD node in its own frame */
function bodyNode(b: CtBody): CadNode {
  if (b.k === 'cad') {
    const ox = b.ox ?? 0, oy = b.oy ?? 0;
    return ox || oy ? transformNode(b.node, translate(ox, oy)) : b.node;
  }
  const kids: CadNode[] = [];
  for (const p of partsOf(b)) {
    if (p.k === 'poly') kids.push({ path: [...p.pts.map((q, i) => [i ? 'L' : 'M', q[0], q[1]] as PathCmd), ['Z']] });
    else if (p.k === 'circle') kids.push({ prim: { k: 'circle', x: p.x, y: p.y, r: p.r } });
    else kids.push({ path: [...p.w.pts.map((q, i) => [i ? 'L' : 'M', q[0], q[1]] as PathCmd), ...(p.w.closed ? [['Z'] as PathCmd] : [])] });
  }
  return kids.length === 1 ? kids[0] : { kids, op: 'union' };
}
/* a diagonal wall tile's triangle (its solid numpad corner) */
function diagTri(ch: string, x: number, y: number): Pt[] {
  const tl: Pt = [x, y], tr: Pt = [x + 1, y], br: Pt = [x + 1, y + 1], bl: Pt = [x, y + 1];
  return ch === '7' ? [tl, tr, bl] : ch === '9' ? [tl, tr, br] : ch === '1' ? [tl, br, bl] : [tr, br, bl];
}
const distSeg = (p: Pt, a: Pt, b: Pt) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
};
/* the arc a contraption's handles sit on: limits (hinge), a sweep's ends, a pendulum's swing; [from, to] degrees off its angle */
function arcOf(c: Contraption): [number, number] | null {
  const fam = CT[c.kind].fam;
  if (fam === 'hinge') return ctLim(c);
  if (c.kind === 'pendulum') {
    const a = c.amp ?? CT.pendulum.dflt.amp!;
    return [-a, a];
  }
  if (c.kind === 'spinner' && c.mode === 'swing') return [c.a0 ?? -45, c.a1 ?? 45];
  return null;
}
function arcR(c: Contraption) {
  return Math.max(1.2, reachOf(partsOf(bodyOf(c))) * 0.7);
}
function setArc(c: Contraption, which: 0 | 1, a: number): Contraption {
  const fam = CT[c.kind].fam;
  if (fam === 'hinge') {
    const cur = ctLim(c) ?? [-45, 45];
    const lim: [number, number] = which ? [cur[0], Math.max(cur[0], Math.min(179, a))] : [Math.max(-179, Math.min(cur[1], a)), cur[1]];
    return { ...c, lim };
  }
  if (c.kind === 'pendulum') return { ...c, amp: Math.max(1, Math.min(179, Math.abs(a))) };
  return which ? { ...c, a1: a } : { ...c, a0: a };
}
/* settings left at their defaults go (so a saved map stays small), and the body when it's the kind's own */
function tidy(c: Contraption): Contraption {
  const o: Contraption = { ...c, x: snap64(c.x), y: snap64(c.y), angle: angN(c.angle) };
  if (o.body && JSON.stringify(o.body) === JSON.stringify(CT[o.kind].body)) delete o.body;
  for (const k of Object.keys(o) as (keyof Contraption)[]) if (o[k] === undefined) delete o[k];
  return o;
}

/* ---------- drawing ---------- */

export function drawCtOverlay(g: CanvasRenderingContext2D, px: number, def: MapDef, tool: CtTool) {
  const list = list0(def).filter((c) => tool.onLayer(c));
  if (tool.drag?.k === 'move' && tool.drag.moved) drawGuides(g, px, sizeOf(def).w, sizeOf(def).h, tool.guides);
  const lw = Math.max(0.03, 1.5 * px);
  g.save();
  g.lineWidth = lw;
  for (const c of list) {
    const sel = c.id === tool.sel;
    g.strokeStyle = sel ? 'rgba(255,210,63,0.95)' : 'rgba(150,200,255,0.4)';
    g.setLineDash(sel ? [] : [lw * 3, lw * 2]);
    if (c.kind === 'bridge') {
      g.beginPath();
      g.moveTo(c.x, c.y);
      g.lineTo(c.ex ?? c.x, c.ey ?? c.y);
      g.stroke();
      continue;
    }
    const o = outlineAt(partsOf(bodyOf(c)), c.x, c.y, startDeg(c));
    g.beginPath();
    for (const r of o.rings) { r.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); }
    for (const [x, y, r] of o.circles) { g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2); }
    for (const l of o.lines) l.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    g.stroke();
    /* a wire to its button, a gear to its leader */
    if (sel && c.wire) {
      g.strokeStyle = 'rgba(124,227,139,0.85)';
      g.setLineDash([lw * 4, lw * 3]);
      g.beginPath();
      g.moveTo(c.x, c.y);
      g.lineTo(c.wire[0] + 0.5, c.wire[1] + 0.5);
      g.stroke();
    }
    const lead = c.gear ? list.find((q) => q.id === c.gear) : undefined;
    if (lead && (sel || lead.id === tool.sel)) {
      g.strokeStyle = 'rgba(180,140,255,0.85)';
      g.setLineDash([lw * 2, lw * 2]);
      g.beginPath();
      g.moveTo(c.x, c.y);
      g.lineTo(lead.x, lead.y);
      g.stroke();
    }
  }
  g.setLineDash([]);
  const c = tool.selected();
  if (c && !tool.wiring) {
    const hs = tool.handles(c);
    const arc = hs.filter((h) => h.k === 'arc0' || h.k === 'arc1');
    if (arc.length === 2) {
      /* the arc between the two handles */
      const R = Math.hypot(arc[0].p[0] - c.x, arc[0].p[1] - c.y);
      const a0 = Math.atan2(arc[0].p[1] - c.y, arc[0].p[0] - c.x), a1 = Math.atan2(arc[1].p[1] - c.y, arc[1].p[0] - c.x);
      g.strokeStyle = 'rgba(255,210,63,0.6)';
      g.setLineDash([lw * 3, lw * 2]);
      g.beginPath();
      g.arc(c.x, c.y, R, a0, a1 >= a0 ? a1 : a1 + Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    for (const h of hs) {
      const r = Math.max(0.09, 5 * px);
      if (h.k === 'anchor') {
        g.strokeStyle = '#ffd23f';
        g.fillStyle = 'rgba(20,24,36,0.85)';
        g.beginPath();
        g.arc(h.p[0], h.p[1], r * 1.5, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.beginPath();
        g.moveTo(h.p[0] - r * 2.2, h.p[1]); g.lineTo(h.p[0] + r * 2.2, h.p[1]);
        g.moveTo(h.p[0], h.p[1] - r * 2.2); g.lineTo(h.p[0], h.p[1] + r * 2.2);
        g.stroke();
        continue;
      }
      if (h.k === 'turn') {
        g.strokeStyle = 'rgba(255,210,63,0.7)';
        g.beginPath();
        g.moveTo(c.x, c.y);
        g.lineTo(h.p[0], h.p[1]);
        g.stroke();
      }
      g.fillStyle = h.k === 'turn' ? '#ffd23f' : h.k === 'end' ? '#7ce38b' : '#ff9f43';
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.beginPath();
      if (h.k === 'end') g.rect(h.p[0] - r, h.p[1] - r, r * 2, r * 2);
      else g.arc(h.p[0], h.p[1], r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
  }
  /* the armed kind under the cursor (not over a contraption: a click there picks it) */
  if (tool.kind && tool.hover && !tool.drag && !tool.hit(tool.hover)) {
    const at: Pt = [snapHalf(tool.hover[0]), snapHalf(tool.hover[1])];
    g.globalAlpha = 0.5;
    const ghost: Contraption = { id: 'ghost', kind: tool.kind, x: at[0], y: at[1], angle: tool.kind === 'pendulum' ? 90 : 0, ...(tool.kind === 'bridge' ? { ex: at[0] + 8, ey: at[1] } : {}) };
    const o = outlineAt(partsOf(bodyOf(ghost)), at[0], at[1], ghost.angle);
    g.fillStyle = 'rgba(150,200,255,0.45)';
    g.beginPath();
    for (const r of o.rings) { r.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); }
    for (const [x, y, r] of o.circles) { g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2); }
    if (tool.kind === 'bridge') g.rect(at[0], at[1] - 0.15, 8, 0.3);
    g.fill();
    g.globalAlpha = 1;
  }
  if (tool.wiring && tool.hover) {
    g.strokeStyle = 'rgba(124,227,139,0.95)';
    g.strokeRect(Math.floor(tool.hover[0]), Math.floor(tool.hover[1]), 1, 1);
  }
  g.restore();
}

/* ---------- the panel ---------- */

function Num({ label, value, onSet, step, tip }: { label: string; value: number; onSet: (v: number) => void; step?: number; tip?: string }) {
  const fmt = (v: number) => String(Math.round(v * 100) / 100);
  const [text, setText] = useState(fmt(value));
  useEffect(() => setText(fmt(value)), [value]);
  const apply = () => {
    const v = Number(text);
    if (Number.isFinite(v) && v !== value) onSet(step ? Math.round(v / step) * step : v);
    else setText(fmt(value));
  };
  return (
    <label className="cad-num" data-tip={tip}>{label}
      <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} />
    </label>
  );
}
/* tips: one hover explanation per option, in the order of opts */
function Seg<T extends string | number>({ label, opts, value, onSet, tips }: { label: string; opts: readonly [T, string][]; value: T; onSet: (v: T) => void; tips?: readonly string[] }) {
  return (
    <div className="seg cad-seg" role="group" aria-label={label}>
      {opts.map(([v, n], i) => <button key={String(v)} className={value === v ? 'on' : ''} aria-pressed={value === v} data-tip={tips?.[i]} onClick={() => onSet(v)}>{n}</button>)}
    </div>
  );
}

/* hover tips (editorTips.tsx) */
const BODY_TIPS = ['A straight bar.', 'Bars crossing at the anchor, like a turnstile.', 'A round disc.', 'An arm out from the anchor with a round weight on its end, like a hammer.', 'A toothed gear on the anchor. Two gears can mesh with Turns with.', 'A shape from Draw wall or wall tiles. Pick another body to swap it.'];
const MASS_TIP = 'How heavy it is, times the usual. Heavier takes a harder push to move.';
const anchorTip = (k: CtKind, where: string) => `${k === 'bridge' ? 'The rope\'s first end' : k === 'crate' || k === 'glass' ? 'Its middle' : k === 'slider' || k === 'tramp' ? 'The point it rests at' : 'The pin it turns on'}, ${where}.`;
const BODY_NAMES: [CtBody['k'], string][] = [['bar', 'Bar'], ['cross', 'Cross'], ['disc', 'Disc'], ['arm', 'Arm'], ['gear', 'Gear']];
const BODY_NEW: Record<Exclude<CtBody['k'], 'cad'>, CtBody> = { bar: { k: 'bar', w: 4, h: 0.5 }, cross: { k: 'cross', w: 4, h: 0.4 }, disc: { k: 'disc', r: 0.8 }, arm: { k: 'arm', len: 4, r: 0.8, t: 0.25 }, gear: { k: 'gear', r: 2, n: 10 } };

export function CtPanel({ tool, def }: { tool: CtTool; def: MapDef }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  /* the preview turns the motors: redraw while it runs */
  useEffect(() => {
    if (!tool.preview) return;
    let raf = 0;
    const loop = () => { raf = requestAnimationFrame(loop); tool.redraw(); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [tool, tool.preview]);
  const list = list0(def);
  const c = list.find((q) => q.id === tool.sel) ?? null;
  const props = list.reduce((s, q) => s + propCount(q), 0);
  const gravity = !!def.gravity;
  const set = (k: keyof Contraption, v: unknown, group?: string) => tool.patch((q) => ({ ...q, [k]: v }), group ?? `ct-${String(k)}`);
  /* a see-saw with no limits of its own: it tips to the floor or a wall, at most its tilt */
  const autoTip = SEESAW_TIP_LIVE && c?.kind === 'seesaw' && !c.lim && !c.free;
  const sp = c ? CT[c.kind] : null;
  const body = c ? bodyOf(c) : null;
  const motors = list.filter((q) => q.id !== c?.id && CT[q.kind].fam === 'motor');
  return (
    <div className="cad-panel obj-panel ct-panel" role="dialog" aria-label="Contraptions" onPointerDown={(e) => e.stopPropagation()} data-testid="ct-panel">
      <div className="cad-head">
        <FoldBtn />
        <b>Contraptions</b>
        <div className="obj-kinds" role="toolbar" aria-label="Kinds">
          {CT_ORDER.map((k) => (
            <button key={k} className={`cad-tb obj-kind${tool.kind === k ? ' on' : ''}`} data-tip={`${CT[k].name}: ${CT[k].tip[0].toLowerCase()}${CT[k].tip.slice(1)}`} aria-label={CT[k].name} aria-pressed={tool.kind === k} data-ct={k} onClick={() => tool.arm(tool.kind === k ? null : k)}>
              <CtIcon kind={k} />
            </button>
          ))}
        </div>
        <p className="muted small cad-hint">
          {tool.wiring ? 'Click the button this motor should answer.' : tool.kind ? `Click to place a ${CT[tool.kind].name.toLowerCase()} with its anchor there (Alt: exactly). Esc stops.` : 'Pick a kind, then click the map. Select one to drag its anchor, turn it, set its limits and fill in its settings.'}
        </p>
        <div className="cad-row">
          <label className="small cad-check" data-tip="Runs the motors here in the editor so you can watch them turn and swing. Play is the same either way."><input type="checkbox" checked={tool.preview} onChange={(e) => { tool.preview = e.target.checked; force((n) => n + 1); }} /> Preview motors</label>
          <span className="muted small">{list.length}/{CT_MAX} · props {props}/{CT_PROPS}</span>
        </div>
      </div>
      {c && sp && body && (
        <div className="cad-sec" data-testid="ct-inspector">
          <div className="cad-sec-h"><b>{sp.name}</b><span className="muted small">{sp.gravity && !gravity ? 'Gravity maps only' : CT[c.kind].fam === 'motor' ? 'Motor' : 'Pushed by balls'}</span></div>
          <div className="cad-grid">
            <Num label="Anchor X" value={c.x} tip={anchorTip(c.kind, 'across the map, in tiles from the left')} onSet={(v) => set('x', v)} />
            <Num label="Anchor Y" value={c.y} tip={anchorTip(c.kind, 'down the map, in tiles from the top')} onSet={(v) => set('y', v)} />
            {c.kind !== 'bridge' && <Num label="Angle °" value={c.angle} tip="Its start angle in degrees, clockwise from pointing right. R and Shift R turn it 15°." onSet={(v) => set('angle', angN(v))} />}
          </div>
          {c.kind !== 'bridge' && (
            <>
              <div className="cad-sec-h"><span className="small">Body</span></div>
              <Seg label="Body" opts={[...BODY_NAMES, ...(body.k === 'cad' ? [['cad', 'Shape'] as [CtBody['k'], string]] : [])]} value={body.k} tips={BODY_TIPS} onSet={(k) => k !== 'cad' && tool.setBody(BODY_NEW[k])} />
              <div className="cad-grid">
                {body.k === 'bar' && <><Num label="Length" value={body.w} tip="The bar's length along its angle, in tiles." onSet={(v) => tool.setBody({ ...body, w: Math.max(0.1, v) })} /><Num label="Thickness" value={body.h} tip="How thick the bar is, in tiles." onSet={(v) => tool.setBody({ ...body, h: Math.max(0.1, v) })} /></>}
                {body.k === 'cross' && <><Num label="Arm span" value={body.w} tip="Each bar's length, end to end through the anchor, in tiles." onSet={(v) => tool.setBody({ ...body, w: Math.max(0.2, v) })} /><Num label="Thickness" value={body.h} tip="How thick the bars are, in tiles." onSet={(v) => tool.setBody({ ...body, h: Math.max(0.1, v) })} /><Num label="Bars" value={body.n ?? 2} step={1} tip="How many bars cross at the anchor, 2 to 6. Two make a plus." onSet={(v) => tool.setBody({ ...body, n: Math.max(2, Math.min(6, v)) })} /></>}
                {body.k === 'disc' && <Num label="Radius" value={body.r} tip="The disc's radius, in tiles." onSet={(v) => tool.setBody({ ...body, r: Math.max(0.1, v) })} />}
                {body.k === 'arm' && <><Num label="Arm" value={body.len} tip="How long the arm is from the anchor to the weight, in tiles." onSet={(v) => tool.setBody({ ...body, len: Math.max(0.5, v) })} /><Num label="Weight" value={body.r} tip="The radius of the round weight on the end, in tiles." onSet={(v) => tool.setBody({ ...body, r: Math.max(0.1, v) })} /></>}
                {body.k === 'gear' && <><Num label="Radius" value={body.r} tip="The gear's radius, in tiles." onSet={(v) => tool.setBody({ ...body, r: Math.max(0.5, v) })} /><Num label="Teeth" value={body.n} step={1} tip="How many teeth round its edge, 4 to 40." onSet={(v) => tool.setBody({ ...body, n: Math.max(4, Math.min(40, v)) })} /></>}
              </div>
              <div className="cad-row">
                <button className="btn sm" onClick={() => tool.useCadSelection()} data-tip="The shapes picked in Draw wall (D) become this body, turning on this anchor. Pick them there first.">Use selected shape</button>
                <button className="btn sm" onClick={() => tool.useTileSelection()} data-tip="The wall tiles in the Pointer's box (V) become this body, and their cells turn to floor. Box them there first.">Use selected tiles</button>
                <button className="btn sm ghost" onClick={() => tool.detach()} data-tip="Turns the body back into a still wall shape where it starts, and removes the contraption. Draw wall edits it then.">Detach</button>
              </div>
              {body.k !== 'cad' && <MaterialRow mat={c.mat} onSet={(v) => set('mat', v)} />}
            </>
          )}
          {CT[c.kind].fam === 'motor' && (
            <>
              <div className="cad-sec-h"><span className="small">Motor</span></div>
              {c.kind === 'spinner' && !c.gear && <Seg label="Mode" opts={[['spin', 'Spin'], ['swing', 'Sweep']] as const} value={c.mode === 'swing' ? 'swing' : 'spin'} tips={['Turns round and round at a steady speed.', 'Swings back and forth between two angles, set below.']} onSet={(v) => set('mode', v === 'swing' ? 'swing' : undefined)} />}
              <div className="cad-grid">
                {c.kind === 'spinner' && !c.gear && <Num label="Speed °/s" value={c.speed ?? CT.spinner.dflt.speed!} tip={c.mode === 'swing' ? 'Its average speed through the sweep, in degrees a second.' : 'How fast it turns, in degrees a second. 360 is one turn a second.'} onSet={(v) => set('speed', Math.max(1, Math.min(1440, v)))} />}
                {c.kind === 'spinner' && c.mode === 'swing' && !c.gear && <><Num label="From °" value={c.a0 ?? -45} tip="Where the sweep starts, in degrees from its angle." onSet={(v) => set('a0', v)} /><Num label="To °" value={c.a1 ?? 45} tip="Where the sweep turns back, in degrees from its angle." onSet={(v) => set('a1', v)} /></>}
                {c.kind === 'pendulum' && <><Num label="Swing ±°" value={c.amp ?? CT.pendulum.dflt.amp!} tip="How far it swings either side of its start angle, in degrees." onSet={(v) => set('amp', Math.max(1, Math.min(179, v)))} /><Num label="Period s" value={c.period ?? CT.pendulum.dflt.period!} tip="Seconds for one swing there and back." onSet={(v) => set('period', Math.max(0.2, Math.min(30, v)))} /></>}
                <Num label={c.gear ? 'Offset °' : 'Start phase °'} value={c.phase ?? 0} tip={c.gear ? 'Degrees it sits turned ahead of the motor it follows, so the teeth line up.' : c.kind === 'pendulum' || c.mode === 'swing' ? 'Where in its swing it starts, in degrees of a whole cycle: 180 starts it halfway. Staggers several.' : 'Degrees it starts turned ahead of its angle. Staggers several.'} onSet={(v) => set('phase', v || undefined)} />
              </div>
              {c.kind === 'spinner' && !c.gear && c.mode !== 'swing' && <Seg label="Direction" opts={[[1, '↻ Clockwise'], [-1, '↺ Anticlockwise']] as const} value={c.dir ?? 1} tips={['Turns clockwise.', 'Turns anticlockwise.']} onSet={(v) => set('dir', v === -1 ? -1 : undefined)} />}
              {c.kind === 'spinner' && c.mode === 'swing' && <label className="small cad-check" data-tip="On: slows down at each end of the sweep and speeds up through the middle. Off: a steady speed there and back."><input type="checkbox" checked={c.ease !== 'linear'} onChange={(e) => set('ease', e.target.checked ? undefined : 'linear')} /> Ease at the ends</label>}
              {c.kind === 'spinner' && (
                <div className="cad-grid">
                  <label className="cad-num" data-tip="Its own motor, or another motor it follows like a meshed gear, at the ratio beside it.">Turns with
                    <select value={c.gear ?? ''} onChange={(e) => set('gear', e.target.value || undefined)}>
                      <option value="">Its own motor</option>
                      {motors.map((q) => <option key={q.id} value={q.id}>{CT[q.kind].name} at {q.x}, {q.y}</option>)}
                    </select>
                  </label>
                  {c.gear && <Num label="Ratio" value={c.ratio ?? -1} tip="How far it turns for each turn of the motor it follows. Negative turns the other way, as meshed gears do; -2 is twice as fast." onSet={(v) => set('ratio', Math.max(-16, Math.min(16, v)))} />}
                </div>
              )}
              <div className="cad-row">
                {c.wire ? (
                  <>
                    <span className="small">Button at {c.wire[0]}, {c.wire[1]}</span>
                    <select aria-label="What the button does" data-tip="What pressing the wired button does to this motor." value={c.act ?? 'run'} onChange={(e) => set('act', e.target.value === 'run' ? undefined : (e.target.value as WireAct))}>
                      {(Object.keys(WIRE_ACTS) as WireAct[]).map((a) => <option key={a} value={a}>{WIRE_ACTS[a]}</option>)}
                    </select>
                    <button className="btn sm ghost" data-tip="Disconnects the button: the motor runs on its own again." onClick={() => tool.patch((q) => ({ ...q, wire: undefined, act: undefined }))}>Unwire</button>
                  </>
                ) : <button className={`btn sm${tool.wiring ? ' on' : ''}`} aria-pressed={tool.wiring} data-tip="Then click a button on the map: pressing it runs, stops, reverses or toggles this motor." onClick={() => tool.toggleWiring()}>Wire to a button</button>}
              </div>
              {body.k === 'arm' && <label className="small cad-check" data-tip="On: the whole arm is solid. Off: balls go through the arm and only the weight hits, like a rope."><input type="checkbox" checked={!c.pass} onChange={(e) => set('pass', e.target.checked ? undefined : 1)} /> Solid arm</label>}
              <label className="small cad-check" data-tip="Any ball that touches it pops, like a spike."><input type="checkbox" checked={!!c.deadly} onChange={(e) => set('deadly', e.target.checked ? 1 : undefined)} /> Touching it pops you</label>
              {!c.deadly && <label className="small cad-check" data-tip="On: a ball it squeezes against a wall pops. Off: it shoves the ball out instead."><input type="checkbox" checked={c.crush !== 'push'} onChange={(e) => set('crush', e.target.checked ? undefined : 'push')} /> Crushing pops (squeezed against a wall)</label>}
            </>
          )}
          {CT[c.kind].fam === 'hinge' && (
            <>
              <div className="cad-sec-h"><span className="small">Hinge</span></div>
              <label className="small cad-check" data-tip={c.kind === 'catapult' ? 'On: the arm stops at the two angles below. Off: it can turn all the way round.' : autoTip ? `On: it tips until an end meets the floor or a wall, at most ${seesawMax(c)}°. Set the angles below to stop it there instead. Off: it turns all the way round.` : 'On: it only turns between the two angles below. Off: it turns all the way round.'}><input type="checkbox" checked={!!ctLim(c)} onChange={(e) => tool.patch((q) => ({ ...q, free: e.target.checked ? undefined : 1, lim: e.target.checked ? (q.kind === 'seesaw' && SEESAW_TIP_LIVE ? q.lim : q.lim ?? CT[q.kind].dflt.lim ?? [-45, 45]) : undefined }), 'ct-lim')} /> {c.kind === 'catapult' ? 'A stop' : 'Angle limits'} (drag the arc's handles; off: it turns all the way round)</label>
              {autoTip && (
                <div className="cad-row" data-testid="seesaw-tilt">
                  <span className="small" data-tip="How far it can tip each way before it stops, when the floor or a wall doesn't stop it first.">Steepest tilt</span>
                  <Seg label="Steepest tilt" opts={SEESAW_TILTS.map((t) => [t, `${t}°`] as [number, string])} value={seesawMax(c)} onSet={(t) => set('tilt', t === 45 ? 45 : undefined)} />
                </div>
              )}
              {ctLim(c) && (
                <div className="cad-grid">
                  <Num label="From °" value={ctLim(c)![0]} tip="How far it can turn anticlockwise, in degrees from its start angle." onSet={(v) => set('lim', [Math.max(-179, Math.min(ctLim(c)![1], v)), ctLim(c)![1]])} />
                  <Num label="To °" value={ctLim(c)![1]} tip="How far it can turn clockwise, in degrees from its start angle." onSet={(v) => set('lim', [ctLim(c)![0], Math.max(ctLim(c)![0], Math.min(179, v))])} />
                </div>
              )}
              <div className="cad-grid">
                <Num label="Spring back" value={c.spring ?? CT[c.kind].dflt.spring ?? 0} tip="How hard it swings back to its start angle. 0: it stays where it's pushed." onSet={(v) => set('spring', Math.max(0, Math.min(60, v)) || undefined)} />
                <Num label="Damping" value={c.damp ?? CT[c.kind].dflt.damp ?? 0} tip="How quickly its spin dies away once pushed. 0 spins on; higher stops sooner." onSet={(v) => set('damp', Math.max(0, Math.min(20, v)))} />
                <Num label="Mass ×" value={c.mass ?? 1} tip={MASS_TIP} onSet={(v) => set('mass', Math.max(0.1, Math.min(10, v)))} />
              </div>
            </>
          )}
          {c.kind === 'slider' && (
            <div className="cad-grid">
              <Num label="Rail" value={c.len ?? CT.slider.dflt.len!} tip="How long its rail is, in tiles. It stops at the ends." onSet={(v) => set('len', Math.max(0.5, Math.min(60, v)))} />
              <Num label="Spring back" value={c.spring ?? 0} tip="How hard it slides back to where it started. 0: it stays where it's pushed." onSet={(v) => set('spring', Math.max(0, v) || undefined)} />
              <Num label="Damping" value={c.damp ?? CT.slider.dflt.damp!} tip="How quickly it slows once pushed. Higher stops sooner." onSet={(v) => set('damp', Math.max(0, v))} />
              <Num label="Mass ×" value={c.mass ?? 1} tip={MASS_TIP} onSet={(v) => set('mass', Math.max(0.1, Math.min(10, v)))} />
            </div>
          )}
          {c.kind === 'tramp' && (
            <div className="cad-grid">
              <Num label="Stiffness" value={c.k ?? CT.tramp.dflt.k!} tip="How hard its spring pushes back. Stiffer gives less and throws back quicker." onSet={(v) => set('k', Math.max(0.5, Math.min(40, v)))} />
              <Num label="Travel" value={c.travel ?? CT.tramp.dflt.travel!} tip="How far the pad can sink under a ball, in tiles." onSet={(v) => set('travel', Math.max(0.1, Math.min(4, v)))} />
            </div>
          )}
          {c.kind === 'crate' && (
            <>
              <Seg label="Size" opts={[[1, '1×1'], [2, '2×2'], [0, 'Other']] as const} value={body.k === 'bar' && body.w === body.h && (body.w === CRATE_SIZES[1] || body.w === CRATE_SIZES[2]) && !body.ox && !body.oy ? (body.w === CRATE_SIZES[2] ? 2 : 1) : 0} tips={['A one-tile crate.', 'A two-by-two crate.', 'Its own size from its body. Pick 1×1 or 2×2 to reset it.']} onSet={(v) => v && tool.setBody({ k: 'bar', w: CRATE_SIZES[v], h: CRATE_SIZES[v] })} />
              <Seg label="Weight" opts={[[CRATE_WEIGHTS.light, 'Light'], [1, 'Normal'], [CRATE_WEIGHTS.heavy, 'Heavy']] as const} value={c.mass ?? 1} tips={['Weighs 0.4 times a normal crate: balls shove it easily.', 'The normal crate weight.', 'Weighs 3 times a normal crate: it takes a hard hit to move.']} onSet={(v) => set('mass', v === 1 ? undefined : v)} />
            </>
          )}
          {c.kind === 'crate' && (
            <div className="cad-grid">
              <Num label="Mass ×" value={c.mass ?? 1} tip={MASS_TIP} onSet={(v) => set('mass', Math.max(0.1, Math.min(10, v)))} />
              <Num label={gravity ? 'Damping' : 'Floor drag'} value={c.damp ?? CT.crate.dflt.damp!} tip={gravity ? 'How quickly its spin and slide die away. Higher stops sooner.' : 'How quickly it slows when shoved across the floor. Higher stops sooner.'} onSet={(v) => set('damp', Math.max(0, Math.min(20, v)))} />
            </div>
          )}
          {c.kind === 'bridge' && (
            <div className="cad-grid">
              <Num label="End X" value={c.ex ?? c.x} tip="The rope's far end, in tiles from the left." onSet={(v) => set('ex', v)} />
              <Num label="End Y" value={c.ey ?? c.y} tip="The rope's far end, in tiles from the top." onSet={(v) => set('ey', v)} />
              <Num label="Planks" value={c.segs ?? CT.bridge.dflt.segs!} step={1} tip={`How many planks hang on the rope, ${BRIDGE_SEGS[0]} to ${BRIDGE_SEGS[1]}.`} onSet={(v) => set('segs', Math.max(BRIDGE_SEGS[0], Math.min(BRIDGE_SEGS[1], v)))} />
              <Num label="Sag" value={Math.round(((c.len ?? 1.04) - 1) * 100)} tip="How much longer the rope is than the gap, in percent. More hangs lower." onSet={(v) => set('len', 1 + Math.max(0, Math.min(50, v)) / 100)} />
            </div>
          )}
          {(c.kind === 'dropper' || c.kind === 'launcher') && (
            <>
              <div className="cad-sec-h"><span className="small">{c.kind === 'dropper' ? 'Drops' : 'Fires'}</span></div>
              <Seg label="Trigger" opts={(c.kind === 'dropper' ? [['timer', 'Timer'], ['button', 'Button'], ['zone', 'Ball under it']] : [['timer', 'Timer'], ['button', 'Button']]) as readonly ['timer' | 'button' | 'zone', string][]} value={c.trig ?? (c.kind === 'launcher' && c.wire ? 'button' : 'timer')} tips={c.kind === 'dropper' ? ['Drops on its own every few seconds.', 'Drops when a ball presses the button you wire it to.', 'Drops when a ball goes under it.'] : ['Fires on its own every few seconds.', 'Fires when a ball presses the button you wire it to.']} onSet={(v) => set('trig', v === 'timer' ? undefined : v)} />
              <div className="cad-grid">
                {(c.trig ?? 'timer') === 'timer' && <><Num label="Every s" value={c.period ?? CT[c.kind].dflt.period!} tip={`Seconds between ${c.kind === 'dropper' ? 'drops' : 'shots'}.`} onSet={(v) => set('period', Math.max(0.3, Math.min(60, v)))} /><Num label="Start at s" value={c.phase ?? 0} tip={`When the first ${c.kind === 'dropper' ? 'drop' : 'shot'} comes, in seconds. Staggers several.`} onSet={(v) => set('phase', Math.max(0, v) || undefined)} /></>}
                {c.kind === 'dropper' && <Num label="Back in s" value={c.regrow ?? CT.dropper.dflt.regrow!} tip="Seconds after a drop until a new anvil is back in the dropper." onSet={(v) => set('regrow', Math.max(0.5, Math.min(60, v)))} />}
                {c.kind === 'dropper' && c.trig === 'zone' && gravity && <Num label="Sees down" value={c.len ?? CT.dropper.dflt.len!} tip="How far below it a ball sets it off, in tiles." onSet={(v) => set('len', Math.max(1, Math.min(40, v)))} />}
                {c.kind === 'launcher' && <><Num label="Power tiles/s" value={c.power ?? CT.launcher.dflt.power!} tip="How fast cannonballs leave it, in tiles a second." onSet={(v) => set('power', Math.max(2, Math.min(40, v)))} /><Num label="Lasts s" value={c.life ?? CT.launcher.dflt.life!} tip="Seconds before a cannonball disappears." onSet={(v) => set('life', Math.max(0.5, Math.min(20, v)))} /></>}
                <Num label="Weight ×" value={c.mass ?? CT[c.kind].dflt.mass!} tip={c.kind === 'dropper' ? 'How heavy the anvil is. Heavier hits harder and flings a catapult further.' : 'How heavy each cannonball is. Heavier knocks balls and crates further.'} onSet={(v) => set('mass', Math.max(0.5, Math.min(20, v)))} />
              </div>
              {c.trig === 'button' && (
                <div className="cad-row">
                  {c.wire ? <><span className="small">Button at {c.wire[0]}, {c.wire[1]}</span><button className="btn sm ghost" data-tip="Disconnects the button." onClick={() => tool.patch((q) => ({ ...q, wire: undefined }))}>Unwire</button></> : <button className={`btn sm${tool.wiring ? ' on' : ''}`} aria-pressed={tool.wiring} data-tip={`Then click a button on the map: pressing it ${c.kind === 'dropper' ? 'drops the anvil' : 'fires'}.`} onClick={() => tool.toggleWiring()}>Wire to a button</button>}
                </div>
              )}
              {c.kind === 'dropper' && <label className="small cad-check" data-tip="On: a ball the anvil lands on pops. Off: it gets knocked away."><input type="checkbox" checked={!!c.deadly} onChange={(e) => set('deadly', e.target.checked ? 1 : undefined)} /> Pops a ball it lands on (else it bonks it)</label>}
              {c.kind === 'launcher' && <label className="small cad-check" data-tip="On: a cannonball disappears when it hits a wall. Off: it bounces about until its time runs out."><input type="checkbox" checked={(c.vanish ?? (gravity ? 'time' : 'wall')) === 'wall'} onChange={(e) => set('vanish', e.target.checked ? 'wall' : 'time')} /> Cannonballs vanish when they hit a wall</label>}
            </>
          )}
          {c.kind === 'glass' && (
            <div className="cad-grid">
              <Num label="Breaks at tiles/s" value={c.hit ?? CT.glass.dflt.hit!} tip="How fast a ball must hit it to shatter it, in tiles a second." onSet={(v) => set('hit', Math.max(1, Math.min(60, v)))} />
              <Num label="Regrows s" value={c.regrow ?? CT.glass.dflt.regrow!} tip="Seconds until it comes back after breaking. 0: it stays broken." onSet={(v) => set('regrow', Math.max(0, Math.min(120, v)))} />
            </div>
          )}
          <div className="cad-row">
            <button className="btn sm" data-tip="Copies the picked contraption · Ctrl/⌘ D" onClick={() => tool.onKey(new KeyboardEvent('keydown', { key: 'd', ctrlKey: true }))}>Duplicate</button>
            <button className="btn sm danger" data-tip="Removes the picked contraption · Delete" onClick={() => tool.remove()}>Delete</button>
          </div>
        </div>
      )}
    </div>
  );
}
void CT_KINDS;

/* Fixed or movable, and a movable one's weight (shared/movable.ts): the Draw wall and Free objects inspectors show it
   for a shape or a wall block. Switching to movable starts at the material's own feel (rubber light, else normal). */
export function MovableRow({ mov, mat, ground, onSet }: { mov: 1 | 2 | 3 | undefined; mat?: string; ground: boolean; onSet: (v: 1 | 2 | 3 | undefined) => void }) {
  if (!ground) return <p className="muted small">Movable shapes are on the ground layer only.</p>;
  return (
    <>
      <div className="seg cad-seg" role="group" aria-label="Fixed or movable" data-testid="movable-row">
        <button className={!mov ? 'on' : ''} aria-pressed={!mov} data-tip="A wall: nothing moves it." onClick={() => onSet(undefined)}>Fixed</button>
        <button className={mov ? 'on' : ''} aria-pressed={!!mov} data-tip="A prop balls can push. A Grapple hooks it, it presses buttons and it goes up and down stairs." onClick={() => onSet(mov ?? (mat === 'rubber' ? 1 : 2))}>Movable</button>
      </div>
      {mov && (
        <div className="seg cad-seg" role="group" aria-label="Weight">
          {([1, 2, 3] as const).map((w) => <button key={w} className={mov === w ? 'on' : ''} aria-pressed={mov === w} data-tip={MOV_TIPS[w]} onClick={() => onSet(w)}>{MOV_WEIGHT_NAMES[w]}</button>)}
        </div>
      )}
    </>
  );
}
/* the materials a wall block, a contraption or a movable prop can be: normal, bouncy (rubber), cushion, sticky, slick,
   ice and metal (dead hits; a movable one is very heavy) */
const MOV_TIPS = { 1: 'Light: balls shove it easily.', 2: 'Normal weight.', 3: 'Heavy: it takes a hard hit to move.' } as const;
const MAT_TIPS: Record<string, string> = {
  '': 'Plain wall: a small bounce.', rubber: 'Bouncy: balls rebound hard off it.', cushion: 'Balls stop dead on it, with no bounce.',
  sticky: 'Grabs balls that touch it. On gravity maps you cling to it and can wall jump.', slick: 'Like sticky but looser: on gravity maps you slide down it.',
  ice: 'Next to no grip: balls skate along it without slowing.', metal: 'Hard and dead: a clank and hardly any bounce. A movable one is very heavy.',
};
export const MAT_CHOICES: readonly [string, string][] = [['', 'Normal'], ['rubber', 'Bouncy'], ['cushion', 'Cushion'], ['sticky', 'Sticky'], ['slick', 'Slick'], ['ice', 'Ice'], ['metal', 'Metal']];
export function MaterialRow({ mat, onSet }: { mat?: string; onSet: (v: string | undefined) => void }) {
  return (
    <div className="seg cad-seg ct-mats" role="group" aria-label="Material" data-testid="material-row">
      {MAT_CHOICES.map(([v, n]) => <button key={v} className={(mat ?? '') === v ? 'on' : ''} aria-pressed={(mat ?? '') === v} data-tip={MAT_TIPS[v]} onClick={() => onSet(v || undefined)}>{n}</button>)}
    </div>
  );
}
