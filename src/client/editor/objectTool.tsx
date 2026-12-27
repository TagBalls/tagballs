/* The Free objects tool (key J): place map pieces anywhere, at any angle (shared/objects.ts).

 Pick a kind in the panel (or "Place free" next to a tile in the palette), then click the map: it snaps to the grid
 (tile middles for pieces, half tiles for strips and zones), and with Alt held it goes exactly where you click. Click
 an object to select it (Shift adds), drag to move (Alt: free), drag on empty floor to box-select. The round handle
 turns it to any angle (Shift: 15° steps); clicking a selected object again, or R / Shift R, turns it 45° either way
 (the quick orientations). Square handles change a strip's or zone's length and width. Ctrl/⌘ C, V and D copy, paste
 and duplicate, Delete removes, arrows nudge. Placing two portals in a row pairs them.

 Every change is one commit (undo and redo, and the shared session's patch of `objects`). The editor works on a view
 of the active layer (layerOps.ts), whose objects are the ones with no layer, so that's all this tool sees and makes.
 The overlap rules (objects.ts objProblem) refuse a placement or move with the reason, shown at the cursor.

 Why a tool of its own rather than "free" copies of every tile in the palette: objects have their own selection,
 handles and inspector (like Draw wall's shapes, not like tiles), so one tool holds all of it; the palette keeps one
 entry per piece and offers "Place free" for those that have a free version, so nothing is listed twice. */
import { useEffect, useState } from 'react';
import { BUMPER_KICKS, CONVEYOR_SPEEDS, HOLE_PULLS, HOLE_RADII, HOLE_RADIUS, SIGN_MAX, parseMap, type MapDef, type ParsedMap } from '../../shared/map';
import { FAN_PUSHES, MAP_BALL_MAX, OBJ, OBJ_KINDS, OBJ_MAX, cleanObject, newObjId, objBox, objCorners, objLocal, objProblem, railPoints, resolveObj, type MapObject, type ObjKind, type ObjParam, type RObj } from '../../shared/objects';
import { RailPen, railDist } from './railDraw';
import { LOWG_SHARES, MAGNET_PULLS, PIECE, RAIL_DRAGS, SPRING_KICKS } from '../../shared/simData/pieces';
import { drawFeatureIdle } from '../game/render';
import { drawObjectIcon } from '../game/objectArt';
import { ItemPadFields } from './itemPadEdit';
import { TiltSwitchFields } from './tiltSwitchEdit';
import { MaterialRow, MovableRow } from './contraptionTool';
import type { Sym } from './ops';
import { WATER_DEPTHS, WATER_DEPTH_NAMES } from '../../shared/water';
import { TRAP_OBJ_KINDS, type TrapOpt } from '../../shared/traps';
import { TrapFields, type TrapKind } from './trapEdit';
import { BAND_STIFF, BAND_STIFF_NAMES } from '../../shared/stretch';
import { alignTo, drawGuides, type Guides } from './guides';
import { FoldBtn } from './panelFold';
import { FEATURE_OF, KIND_ORDER, KindIcon } from './toolBits';
export { IObjects, KIND_ORDER, KindIcon } from './toolBits';

/* the kinds drawn as a line with the rail pen (railDraw.ts): grind rails and elastic bands */
const isLine = (k: ObjKind | null | undefined): k is 'rail' | 'band' => k === 'rail' || k === 'band';

interface ObjHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  sym: () => Sym;
  /* pixels per tile */
  scale: () => number;
}
type Pt = [number, number];
interface Mods { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; button?: number }
type Drag =
  | { k: 'move'; base: MapDef; start: Pt; ids: string[]; moved: boolean; group: string; clicked: string | null; wasSel: boolean }
  | { k: 'turn'; base: MapDef; ids: string[]; center: Pt; a0: number; group: string }
  | { k: 'size'; base: MapDef; id: string; side: 'a' | 'b'; group: string }
  | { k: 'box'; start: Pt; end: Pt; add: boolean }
  ;

const CLIP_KEY = 'tb-objects-clip';
/* a conveyor's team choices, by team number (0: everyone rides it) */
const BELT_TEAMS = ['All', 'Red', 'Blue', 'Green', 'Gold'] as const;
const RAD = Math.PI / 180;
/* the angle a new object of a kind starts at: up for springs, fans and cannons, right for the rest */
const START_ANGLE: Partial<Record<ObjKind, number>> = { spring: 270, fan: 270, cannon: 270, laser: 0, crusher: 90 };
const angleNorm = (a: number) => Math.round((((a % 360) + 360) % 360) * 100) / 100 % 360;
/* the objects this tool sees: the active layer's (no layer, in the editor's view) */
const mine = (def: MapDef) => (def.objects ?? []).filter((o) => !o.layer);
const withObjs = (def: MapDef, list: MapObject[]): MapDef => ({ ...def, objects: list.length ? list : undefined });

export class ObjTool {
  /* the kind clicks place (null: select and edit) */
  kind: ObjKind | null = null;
  sel: string[] = [];
  drag: Drag | null = null;
  /* the alignment guides of the object being dragged (guides.ts) */
  guides: Guides | null = null;
  hover: Pt | null = null;
  /* the last refusal, shown at the cursor for a moment */
  refusal: { at: Pt; text: string; until: number } | null = null;
  /* each kind's last angle, so a run of placements keeps it */
  angles: Partial<Record<ObjKind, number>> = {};
  /* portals waiting for their pair (the last placement's), and the clipboard */
  private pending: string[] = [];
  private clip: MapObject[] | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  private parsedFor: { def: MapDef; m: ParsedMap } | null = null;
  /* drawing and editing rails */
  rails: RailPen;
  constructor(private host: ObjHost) {
    this.rails = new RailPen({
      def: () => this.host.def(),
      objects: () => this.objects(),
      put: (l, ids, at, g, base) => this.put(l, ids, at, g, base),
      commit: (n, g) => this.host.commit(n, g),
      selected: () => this.selected(),
      select: (ids) => this.select(ids),
      scale: () => this.host.scale(),
      sym: () => this.host.sym(),
      armed: () => isLine(this.kind),
      kind: () => (this.kind === 'band' ? 'band' : 'rail'),
      changed: () => this.changed(),
      say: (t, e) => this.host.say(t, e),
    });
    try {
      const c = JSON.parse(localStorage.getItem(CLIP_KEY) ?? 'null');
      if (Array.isArray(c)) this.clip = c;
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
  arm(kind: ObjKind | null) {
    if (this.rails.draft && kind !== this.kind) this.rails.finish();
    if (!isLine(kind)) this.rails.erasing = false;
    this.kind = kind;
    this.pending = [];
    if (kind && !isLine(kind)) this.sel = [];
    this.changed();
  }
  select(ids: string[]) {
    this.sel = ids;
    this.changed();
  }
  /* the map as the overlap rules read it, without its objects (parsed once per map) */
  parsed(def = this.host.def()): ParsedMap | null {
    if (this.parsedFor?.def === def) return this.parsedFor.m;
    try {
      const m = parseMap({ ...def, objects: undefined });
      this.parsedFor = { def, m };
      return m;
    } catch {
      return null;
    }
  }
  objects() { return mine(this.host.def()); }
  selected() { return this.objects().filter((o) => this.sel.includes(o.id)); }
  private refuse(at: Pt, text: string) {
    this.refusal = { at, text, until: performance.now() + 2600 };
    this.host.say(text, true);
    this.changed();
    setTimeout(() => this.host.redraw(), 2700);
  }
  /* the rules for `list` (the active layer's objects) on `def`: the first refusal, and any warning */
  private check(def: MapDef, list: MapObject[], ids: string[]) {
    const m = this.parsed(def);
    if (!m) return { refuse: undefined, warn: undefined };
    let warn: string | undefined;
    for (const id of ids) {
      const o = list.find((q) => q.id === id);
      if (!o) continue;
      const p = objProblem(m, o, list);
      if (p.refuse) return { refuse: p.refuse, warn };
      warn ??= p.warn;
    }
    return { refuse: undefined, warn };
  }
  /* sets the active layer's objects (keeping the other layers'), if the rules allow the ones in `ids` */
  put(list: MapObject[], ids: string[], at: Pt | null, group?: string, base = this.host.def()): boolean {
    const others = (base.objects ?? []).filter((o) => o.layer);
    const all = [...others, ...list];
    if (all.length > OBJ_MAX) {
      this.refuse(at ?? [0, 0], `A map can have ${OBJ_MAX} free objects at most.`);
      return false;
    }
    if (all.filter((o) => o.kind === 'ball').length > Math.max(MAP_BALL_MAX, (base.objects ?? []).filter((o) => o.kind === 'ball').length)) {
      this.refuse(at ?? [0, 0], `A map can have ${MAP_BALL_MAX} balls at most.`);
      return false;
    }
    const c = this.check(base, list, ids);
    if (c.refuse) {
      this.refuse(at ?? [0, 0], c.refuse);
      return false;
    }
    if (c.warn) this.host.say(c.warn);
    this.host.commit(withObjs(base, all), group);
    return true;
  }

  /* ---------- placing ---------- */
  snapPoint(p: Pt, kind: ObjKind, free: boolean): Pt {
    if (free) return [Math.round(p[0] * 64) / 64, Math.round(p[1] * 64) / 64];
    /* strips and zones: half tiles (their edges then sit on tile lines); pieces: tile middles */
    if (OBJ[kind].size || kind === 'gate') return [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2];
    return [Math.floor(p[0]) + 0.5, Math.floor(p[1]) + 0.5];
  }
  private make(kind: ObjKind, at: Pt, taken: Set<string>): MapObject {
    const sp = OBJ[kind];
    const o: MapObject = { id: newObjId(taken), kind, x: at[0], y: at[1], angle: sp.turn ? this.angles[kind] ?? START_ANGLE[kind] ?? 0 : 0 };
    taken.add(o.id);
    if (kind === 'sign') o.params = { text: '' };
    /* (an item pad starts as a Dash pad; a pad needs an item) */
    if (kind === 'item') o.params = { it: 'dash' };
    return o;
  }
  /* the mirrored copy symmetry asks for (M): left-right, or turned about the middle */
  private mirrored(o: MapObject, w: number, h: number, sym: Sym, taken: Set<string>): MapObject | null {
    if (sym === 'none') return null;
    const id = newObjId(taken);
    taken.add(id);
    const params = o.params?.team ? { ...o.params, team: o.params.team === 1 ? 2 : 1 } : o.params;
    const m: MapObject = sym === 'mirror'
      ? { ...o, id, x: w - o.x, angle: angleNorm(180 - o.angle) }
      : { ...o, id, x: w - o.x, y: h - o.y, angle: angleNorm(o.angle + 180) };
    if (params) m.params = { ...params };
    if (sym === 'mirror' && o.kind === 'kicker') m.params = { ...(m.params ?? {}), flip: !o.params?.flip };
    if (m.params && !m.params.flip) delete m.params.flip;
    if (Math.abs(m.x - o.x) < 0.01 && Math.abs(m.y - o.y) < 0.01) return null;
    return m;
  }
  place(at: Pt, free: boolean) {
    const kind = this.kind!;
    const def = this.host.def();
    const { w, h } = sizeOf(def);
    const p = this.snapPoint(at, kind, free);
    const list = this.objects();
    const taken = new Set((def.objects ?? []).map((o) => o.id));
    const o = this.make(kind, p, taken);
    const mo = this.mirrored(o, w, h, this.host.sym(), taken);
    const add = mo ? [o, mo] : [o];
    /* portals: pair with the last placement's (two in a row make a pair; with symmetry, each side its own) */
    if (kind === 'portal') {
      if (this.pending.length && this.pending.every((id) => list.some((q) => q.id === id && !q.params?.to))) {
        add.forEach((q, i) => {
          const to = this.pending[i] ?? this.pending[0];
          q.params = { to };
        });
        this.pending = [];
      } else this.pending = add.map((q) => q.id);
    }
    const next = [...list.map((q) => (kind === 'portal' && add.some((a) => a.params?.to === q.id) ? { ...q, params: { ...(q.params ?? {}), to: add.find((a) => a.params?.to === q.id)!.id } } : q)), ...add];
    if (this.put(next, add.map((q) => q.id), p)) {
      this.sel = [o.id];
      this.changed();
    }
  }

  /* ---------- hits and handles ---------- */
  private rOf(o: MapObject) { return resolveObj(o); }
  /* the object under p (the topmost: last in the list), on the active layer */
  hit(p: Pt): MapObject | null {
    const list = this.objects();
    const pad = Math.max(0.12, 6 / this.host.scale());
    for (let i = list.length - 1; i >= 0; i--) {
      if (isLine(list[i].kind)) {
        if (railDist(list[i], p) < Math.max(0.2, 8 / this.host.scale())) return list[i];
        continue;
      }
      const r = this.rOf(list[i]);
      const [a, b] = objLocal(r, p[0], p[1]);
      const bx = objBox(r);
      if (a >= bx[0] - pad && a <= bx[1] + pad && b >= bx[2] - pad && b <= bx[3] + pad) return list[i];
      if ((p[0] - r.x) ** 2 + (p[1] - r.y) ** 2 < 0.35 ** 2) return list[i];
    }
    return null;
  }
  /* the turn handle: past the far end of its box along its arrow (one selected), or above the selection's box */
  turnHandle(): Pt | null {
    const s = this.selected();
    if (!s.length) return null;
    const px = 1 / this.host.scale();
    if (s.length === 1) {
      const r = this.rOf(s[0]);
      if (!OBJ[r.kind].turn || OBJ[r.kind].size?.line) return null;
      const reach = Math.max(objBox(r)[1], 0.35) + Math.max(0.55, 22 * px);
      return [r.x + r.ux * reach, r.y + r.uy * reach];
    }
    const bb = boxOf(s.map((o) => this.rOf(o)));
    return [(bb[0] + bb[2]) / 2, bb[1] - Math.max(0.6, 24 * px)];
  }
  /* size handles (one selected object with a size): the far end along its arrow (a) and the side across it (b) */
  sizeHandles(): { side: 'a' | 'b'; at: Pt }[] {
    const s = this.selected();
    if (s.length !== 1) return [];
    const sz = OBJ[s[0].kind].size;
    if (!sz || sz.line) return [];
    const r = this.rOf(s[0]);
    const bx = objBox(r);
    const out: { side: 'a' | 'b'; at: Pt }[] = [];
    if (!sz.fixW) out.push({ side: 'a', at: [r.x + r.ux * bx[1], r.y + r.uy * bx[1]] });
    out.push({ side: 'b', at: [r.x - r.uy * bx[3], r.y + r.ux * bx[3]] });
    return out;
  }
  /* a click at p picks an object or grabs a handle instead of placing */
  overPiece(p: Pt) {
    return !!this.hit(p) || this.near(p, this.turnHandle()) || this.sizeHandles().some((h) => this.near(p, h.at));
  }
  private near(p: Pt, q: Pt | null) {
    const rr = Math.max(0.18, 9 / this.host.scale());
    return !!q && (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 < rr * rr;
  }

  /* ---------- the pointer ---------- */
  onDown(p: Pt, e: Mods) {
    if (this.rails.onDown(p, e)) return this.changed();
    if (e.button === 2) {
      /* right-click: stop placing; on an object, select it */
      if (this.kind) return this.arm(null);
      const o = this.hit(p);
      if (o) this.select([o.id]);
      return;
    }
    const def = this.host.def();
    /* handles first (while placing too: a picked object keeps its handles) */
    if (!isLine(this.kind)) {
      const th = this.turnHandle();
      if (this.near(p, th)) {
        const s = this.selected().map((o) => this.rOf(o));
        const bb = boxOf(s);
        const center: Pt = s.length === 1 ? [s[0].x, s[0].y] : [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2];
        this.drag = { k: 'turn', base: def, ids: this.sel.slice(), center, a0: Math.atan2(p[1] - center[1], p[0] - center[0]), group: `obj-turn-${++this.seq}` };
        return;
      }
      for (const hd of this.sizeHandles()) if (this.near(p, hd.at)) {
        this.drag = { k: 'size', base: def, id: this.sel[0], side: hd.side, group: `obj-size-${++this.seq}` };
        return;
      }
    }
    const o = this.hit(p);
    /* rails are drawn (railDraw.ts) */
    if (isLine(this.kind)) return;
    if (this.kind && !o) return this.place(p, e.altKey);
    /* placing, a click on an object (the one just placed too) picks it for its settings and handles, and a drag moves
       it; the kind stays armed, so a click on empty floor places the next one (Alt: place on top anyway) */
    if (this.kind && o && e.altKey) return this.place(p, true);
    if (o) {
      /* (placing: a second click on it never turns it, as a click on a picked object does with nothing armed) */
      const wasSel = this.sel.includes(o.id) && !this.kind;
      const had = this.sel.includes(o.id);
      if (e.shiftKey) this.sel = had ? this.sel.filter((id) => id !== o.id) : [...this.sel, o.id];
      else if (!had) this.sel = [o.id];
      this.drag = { k: 'move', base: def, start: p, ids: this.sel.slice(), moved: false, group: `obj-move-${++this.seq}`, clicked: o.id, wasSel: wasSel && !e.shiftKey };
      this.changed();
      return;
    }
    this.drag = { k: 'box', start: p, end: p, add: e.shiftKey };
    if (!e.shiftKey) this.sel = [];
    this.changed();
  }
  onMove(p: Pt, e: Mods) {
    this.hover = p;
    if (this.rails.onMove(p, e)) return;
    const d = this.drag;
    if (!d) return this.host.redraw();
    if (d.k === 'box') {
      d.end = p;
      return this.host.redraw();
    }
    if (d.k === 'move') {
      let dx = p[0] - d.start[0], dy = p[1] - d.start[1];
      if (!d.moved && Math.hypot(dx, dy) * this.host.scale() < 4) return;
      d.moved = true;
      const list = mine(d.base);
      const lead = list.find((o) => o.id === d.clicked);
      if (lead && !e.altKey) {
        /* snapped: the object you hold lands on the grid (as placing does), the rest move with it */
        const to = this.snapPoint([lead.x + dx, lead.y + dy], lead.kind, false);
        dx = to[0] - lead.x;
        dy = to[1] - lead.y;
      }
      /* lined up with another object or the map's middle: a guide (an Alt drag snaps onto it) */
      if (lead) {
        const { w: mw, h: mh } = sizeOf(d.base);
        const others: Pt[] = [...list.filter((o) => !d.ids.includes(o.id)).map((o): Pt => [o.x, o.y]), [mw / 2, mh / 2]];
        const al = alignTo([lead.x + dx, lead.y + dy], others, e.altKey ? 8 / this.host.scale() : 0.001, e.altKey);
        dx = al.p[0] - lead.x;
        dy = al.p[1] - lead.y;
        this.guides = al.g;
      }
      const moved = list.map((o) => (d.ids.includes(o.id) ? { ...o, x: clampTo(o.x + dx, sizeOf(d.base).w), y: clampTo(o.y + dy, sizeOf(d.base).h) } : o));
      /* (while dragging nothing is refused: the drop is checked) */
      this.host.commit(withObjs(d.base, [...(d.base.objects ?? []).filter((o) => o.layer), ...moved]), d.group);
      return;
    }
    if (d.k === 'turn') {
      const a1 = Math.atan2(p[1] - d.center[1], p[0] - d.center[0]);
      const list = mine(d.base);
      let da = (a1 - d.a0) / RAD;
      if (d.ids.length === 1) {
        /* one object: its arrow follows the handle (Shift: 15° steps) */
        const o = list.find((q) => q.id === d.ids[0])!;
        let ang = a1 / RAD;
        if (e.shiftKey) ang = Math.round(ang / 15) * 15;
        da = ang - o.angle;
      } else if (e.shiftKey) da = Math.round(da / 15) * 15;
      this.host.commit(withObjs(d.base, [...(d.base.objects ?? []).filter((o) => o.layer), ...turnAbout(list, d.ids, d.center, da)]), d.group);
      return;
    }
    if (d.k === 'size') {
      const list = mine(d.base);
      const o = list.find((q) => q.id === d.id);
      if (!o) return;
      const r = this.rOf(o);
      const sz = OBJ[o.kind].size!;
      const [a, b] = objLocal(r, p[0], p[1]);
      const snap = (v: number) => (e.altKey ? Math.round(v * 64) / 64 : Math.round(v * 2) / 2);
      const n: MapObject = { ...o };
      if (d.side === 'b') n.h = Math.max(sz.lo[1], Math.min(sz.hi[1], snap(Math.abs(b) * 2)));
      else if (o.kind === 'fan') n.w = Math.max(sz.lo[0], Math.min(sz.hi[0], snap(a + 0.5)));
      else {
        /* a strip or zone keeps its near end where it is: it grows from there */
        const back = -r.w / 2;
        const w2 = Math.max(sz.lo[0], Math.min(sz.hi[0], snap(a - back)));
        const mid = back + w2 / 2;
        n.w = w2;
        n.x = r.x + r.ux * mid;
        n.y = r.y + r.uy * mid;
      }
      const c = cleanObject(n, sizeOf(d.base).w, sizeOf(d.base).h, d.base.layers?.length ?? 0);
      if (!c) return;
      this.host.commit(withObjs(d.base, [...(d.base.objects ?? []).filter((q) => q.layer), ...list.map((q) => (q.id === o.id ? { ...c, id: o.id } : q))]), d.group);
    }
  }
  onUp(p: Pt, e: Mods) {
    if (this.rails.onUp(p, e)) return;
    const d = this.drag;
    this.drag = null;
    this.guides = null;
    if (!d) return;
    if (d.k === 'box') {
      const x0 = Math.min(d.start[0], d.end[0]), x1 = Math.max(d.start[0], d.end[0]), y0 = Math.min(d.start[1], d.end[1]), y1 = Math.max(d.start[1], d.end[1]);
      if (x1 - x0 < 0.05 && y1 - y0 < 0.05) return this.changed();
      const inBox = this.objects().filter((o) => o.x >= x0 && o.x <= x1 && o.y >= y0 && o.y <= y1).map((o) => o.id);
      this.sel = d.add ? [...new Set([...this.sel, ...inBox])] : inBox;
      return this.changed();
    }
    if (d.k === 'move' && !d.moved) {
      /* a click on a selected object: the next quick orientation (45° on) */
      if (d.wasSel && d.clicked && this.sel.length === 1 && !e.shiftKey) this.turnBy(45, true);
      return this.changed();
    }
    /* a drop: the rules for what moved, else back where it was */
    const now = this.host.def();
    const ids = d.k === 'size' ? [d.id] : d.ids;
    const c = this.check(now, mine(now), ids);
    if (c.refuse) {
      this.host.commit(d.base, d.group);
      this.refuse(p, c.refuse);
      return;
    }
    if (c.warn) this.host.say(c.warn);
    this.changed();
  }

  /* ---------- edits on the selection ---------- */
  /* turns every selected object by `by` degrees about its own point; quick: to the next multiple of 45 that way */
  turnBy(by: number, quick = false) {
    const list = this.objects();
    const next = list.map((o) => {
      if (!this.sel.includes(o.id) || !OBJ[o.kind].turn) return o;
      const a = quick ? (by > 0 ? Math.floor(o.angle / 45 + 1e-6) * 45 + 45 : Math.ceil(o.angle / 45 - 1e-6) * 45 - 45) : o.angle + by;
      this.angles[o.kind] = angleNorm(a);
      return { ...o, angle: angleNorm(a) };
    });
    this.put(next, this.sel, null);
  }
  patch(f: (o: MapObject) => MapObject, group?: string) {
    const list = this.objects();
    const next = list.map((o) => (this.sel.includes(o.id) ? f(o) : o));
    const { w, h } = sizeOf(this.host.def());
    const layers = this.host.def().layers?.length ?? 0;
    const cleaned = next.map((o) => (this.sel.includes(o.id) ? { ...(cleanObject(o, w, h, layers) ?? o), id: o.id } : o));
    for (const o of cleaned) if (this.sel.includes(o.id) && o.angle !== undefined && OBJ[o.kind].turn) this.angles[o.kind] = o.angle;
    this.put(cleaned, this.sel, null, group);
  }
  remove() {
    if (!this.sel.length) return;
    const gone = new Set(this.sel);
    /* a portal's pair is left unpaired */
    const next = this.objects().filter((o) => !gone.has(o.id)).map((o) => (typeof o.params?.to === 'string' && gone.has(o.params.to) ? { ...o, params: undefined } : o));
    this.sel = [];
    this.put(next, [], null);
    this.changed();
  }
  copy() {
    const s = this.selected();
    if (!s.length) return false;
    this.clip = s.map((o) => ({ ...o }));
    try { localStorage.setItem(CLIP_KEY, JSON.stringify(this.clip)); } catch { /* full */ }
    this.host.say(`Copied ${s.length} ${s.length === 1 ? 'object' : 'objects'}.`);
    return true;
  }
  /* pastes the clipboard round `at` (the cursor), or one tile down and right of where it came from */
  paste(at: Pt | null, from = this.clip) {
    if (!from?.length) return false;
    const def = this.host.def();
    const { w, h } = sizeOf(def);
    const cx = from.reduce((s, o) => s + o.x, 0) / from.length, cy = from.reduce((s, o) => s + o.y, 0) / from.length;
    let dx = 1, dy = 1;
    if (at) {
      const to = [Math.round(at[0] * 2) / 2, Math.round(at[1] * 2) / 2];
      dx = to[0] - Math.round(cx * 2) / 2;
      dy = to[1] - Math.round(cy * 2) / 2;
    }
    const taken = new Set((def.objects ?? []).map((o) => o.id));
    const ids = new Map<string, string>();
    const add = from.map((o) => {
      const id = newObjId(taken);
      taken.add(id);
      ids.set(o.id, id);
      const { layer: _l, ...rest } = o;
      return { ...rest, id, x: clampTo(o.x + dx, w), y: clampTo(o.y + dy, h) };
    });
    /* portals paired within what was copied stay paired, with the copies */
    for (const o of add) if (typeof o.params?.to === 'string') o.params = ids.has(o.params.to) ? { ...o.params, to: ids.get(o.params.to)! } : undefined;
    if (this.put([...this.objects(), ...add], add.map((o) => o.id), at)) {
      this.sel = add.map((o) => o.id);
      this.changed();
    }
    return true;
  }
  duplicate() { return this.paste(null, this.selected()); }
  nudge(dx: number, dy: number) {
    const { w, h } = sizeOf(this.host.def());
    this.put(this.objects().map((o) => (this.sel.includes(o.id) ? { ...o, x: clampTo(o.x + dx, w), y: clampTo(o.y + dy, h) } : o)), this.sel, null, 'obj-nudge');
  }
  /* lines the selection's points up: on the first one's x (left, center, right of the group) or y */
  align(how: 'l' | 'c' | 'r' | 't' | 'm' | 'b') {
    const s = this.selected();
    if (s.length < 2) return;
    const xs = s.map((o) => o.x), ys = s.map((o) => o.y);
    const v = how === 'l' ? Math.min(...xs) : how === 'r' ? Math.max(...xs) : how === 'c' ? (Math.min(...xs) + Math.max(...xs)) / 2
      : how === 't' ? Math.min(...ys) : how === 'b' ? Math.max(...ys) : (Math.min(...ys) + Math.max(...ys)) / 2;
    const horiz = how === 'l' || how === 'c' || how === 'r';
    this.put(this.objects().map((o) => (this.sel.includes(o.id) ? (horiz ? { ...o, x: v } : { ...o, y: v }) : o)), this.sel, null);
  }
  /* pairs the one selected portal with another portal (the inspector's Pair, then a click) */
  pairWith(id: string) {
    const a = this.sel[0];
    if (!a || a === id) return;
    const next = this.objects().map((o) => {
      if (o.id === a) return { ...o, params: { to: id } };
      if (o.id === id) return { ...o, params: undefined };
      if (o.params?.to === a || o.params?.to === id) return { ...o, params: undefined };
      return o;
    });
    this.put(next, [a, id], null);
  }

  onKey(e: KeyboardEvent): boolean {
    if (this.rails.onKey(e)) return true;
    const k = e.key, lk = k.toLowerCase(), mod = e.metaKey || e.ctrlKey;
    if (k === 'Escape') {
      if (this.kind) this.arm(null);
      else if (this.sel.length) this.select([]);
      else return false;
      return true;
    }
    if (mod && lk === 'c') return this.copy();
    if (mod && lk === 'v') return this.paste(this.hover);
    if (mod && lk === 'd') { this.duplicate(); return true; }
    if (mod && lk === 'a') { this.select(this.objects().map((o) => o.id)); return true; }
    if (mod) return false;
    if (!this.sel.length) {
      /* R with a kind picked: the angle the next one goes down at */
      if (lk === 'r' && this.kind && OBJ[this.kind].turn) {
        const a = this.angles[this.kind] ?? START_ANGLE[this.kind] ?? 0;
        this.angles[this.kind] = angleNorm(e.shiftKey ? Math.ceil(a / 45 - 1e-6) * 45 - 45 : Math.floor(a / 45 + 1e-6) * 45 + 45);
        this.host.say(`${OBJ[this.kind].name}: ${this.angles[this.kind]}°`);
        this.changed();
        return true;
      }
      return false;
    }
    if (k === 'Delete' || k === 'Backspace') { this.remove(); return true; }
    if (lk === 'r') { this.turnBy(e.shiftKey ? -45 : 45, true); return true; }
    const step = e.shiftKey ? 1 : e.altKey ? 1 / 64 : 0.5;
    if (k === 'ArrowLeft') { this.nudge(-step, 0); return true; }
    if (k === 'ArrowRight') { this.nudge(step, 0); return true; }
    if (k === 'ArrowUp') { this.nudge(0, -step); return true; }
    if (k === 'ArrowDown') { this.nudge(0, step); return true; }
    return false;
  }
}

const sizeOf = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });
const clampTo = (v: number, hi: number) => Math.max(0, Math.min(hi, Math.round(v * 64) / 64));
function boxOf(rs: RObj[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rs) for (const [x, y] of objCorners(r)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
}
/* the objects in ids turned da degrees about c (their points round it, and each one's angle) */
function turnAbout(list: MapObject[], ids: string[], c: Pt, da: number): MapObject[] {
  const cs = Math.cos(da * RAD), sn = Math.sin(da * RAD);
  return list.map((o) => {
    if (!ids.includes(o.id)) return o;
    const dx = o.x - c[0], dy = o.y - c[1];
    const one = ids.length === 1;
    return { ...o, x: one ? o.x : Math.round((c[0] + dx * cs - dy * sn) * 64) / 64, y: one ? o.y : Math.round((c[1] + dx * sn + dy * cs) * 64) / 64, angle: OBJ[o.kind].turn ? angleNorm(o.angle + da) : o.angle };
  });
}

/* ---------- on the map ---------- */
/* Selection outlines, handles, the box being dragged, portal pairs, the next placement's ghost and any refusal. */
export function drawObjOverlay(g: CanvasRenderingContext2D, px: number, def: MapDef, tool: ObjTool) {
  const list = mine(def);
  if (tool.drag?.k === 'move' && tool.drag.moved) drawGuides(g, px, sizeOf(def).w, sizeOf(def).h, tool.guides);
  const lw = Math.max(0.03, 1.5 * px);
  g.save();
  g.lineWidth = lw;
  /* every object's outline, faint, so free ones read as objects */
  for (const o of list) {
    const r = resolveObj(o);
    const sel = tool.sel.includes(o.id);
    if (isLine(o.kind)) {
      /* a rail or band: its line (a one-sided band: an arrow out of its stretchy side) */
      if (o.kind === 'band' && (o.params?.side === 1 || o.params?.side === -1)) {
        const pts = railPoints(r);
        const m = Math.floor((pts.length - 1) / 2), a = pts[m], b = pts[m + 1] ?? pts[m];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, sd = o.params.side as number;
        const nx = ((b[1] - a[1]) / L) * sd, ny = (-(b[0] - a[0]) / L) * sd, cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
        g.setLineDash([]);
        g.strokeStyle = sel ? 'rgba(255,210,63,0.95)' : 'rgba(150,200,255,0.6)';
        g.beginPath();
        g.moveTo(cx, cy); g.lineTo(cx + nx * 0.7, cy + ny * 0.7);
        g.moveTo(cx + nx * 0.7 - ny * 0.18 - nx * 0.18, cy + ny * 0.7 + nx * 0.18 - ny * 0.18); g.lineTo(cx + nx * 0.7, cy + ny * 0.7); g.lineTo(cx + nx * 0.7 + ny * 0.18 - nx * 0.18, cy + ny * 0.7 - nx * 0.18 - ny * 0.18);
        g.stroke();
      }
      g.strokeStyle = sel ? 'rgba(255,210,63,0.95)' : 'rgba(150,200,255,0.45)';
      g.setLineDash(sel ? [] : [lw * 3, lw * 2]);
      g.beginPath();
      railPoints(r).forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
      continue;
    }
    const pts = objCorners(r);
    g.strokeStyle = sel ? 'rgba(255,210,63,0.95)' : 'rgba(150,200,255,0.35)';
    g.setLineDash(sel ? [] : [lw * 3, lw * 2]);
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    if (OBJ[o.kind].turn) {
      /* its arrow */
      g.setLineDash([]);
      g.strokeStyle = sel ? 'rgba(255,210,63,0.95)' : 'rgba(150,200,255,0.5)';
      const L = Math.max(0.35, objBox(r)[1]);
      g.beginPath();
      g.moveTo(r.x, r.y);
      g.lineTo(r.x + r.ux * L, r.y + r.uy * L);
      g.stroke();
    }
    g.fillStyle = sel ? '#ffd23f' : 'rgba(150,200,255,0.7)';
    g.beginPath();
    g.arc(r.x, r.y, Math.max(0.05, 3 * px), 0, Math.PI * 2);
    g.fill();
    /* a portal's pair */
    const to = typeof o.params?.to === 'string' ? list.find((q) => q.id === o.params!.to) : undefined;
    if (to && (sel || tool.sel.includes(to.id))) {
      g.strokeStyle = 'rgba(124,227,139,0.85)';
      g.setLineDash([lw * 4, lw * 3]);
      g.beginPath();
      g.moveTo(o.x, o.y);
      g.lineTo(to.x, to.y);
      g.stroke();
    }
  }
  g.setLineDash([]);
  /* handles */
  const th = tool.drag ? null : tool.turnHandle();
  const one = tool.selected().length === 1 ? resolveObj(tool.selected()[0]) : null;
  if (th) {
    const from: Pt = one ? [one.x, one.y] : th;
    g.strokeStyle = 'rgba(255,210,63,0.8)';
    g.beginPath();
    g.moveTo(from[0], from[1]);
    g.lineTo(th[0], th[1]);
    g.stroke();
    g.fillStyle = '#ffd23f';
    g.strokeStyle = '#1a1300';
    g.beginPath();
    g.arc(th[0], th[1], Math.max(0.12, 6 * px), 0, Math.PI * 2);
    g.fill();
    g.stroke();
    if (one) label(g, px, th[0], th[1] - Math.max(0.3, 14 * px), `${Math.round(one.o.angle * 10) / 10}°`);
  }
  if (tool.drag?.k === 'turn' && one) label(g, px, one.x, one.y - Math.max(0.6, 26 * px), `${Math.round(one.o.angle * 10) / 10}°`);
  if (!tool.drag) for (const hd of tool.sizeHandles()) {
    const s = Math.max(0.1, 5 * px);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#1a1300';
    g.fillRect(hd.at[0] - s, hd.at[1] - s, s * 2, s * 2);
    g.strokeRect(hd.at[0] - s, hd.at[1] - s, s * 2, s * 2);
  }
  /* the rail pen: a rail being drawn, a selected rail's points and handles (railDraw.ts) */
  tool.rails.draw(g, px);
  if (tool.drag?.k === 'size' && one) label(g, px, one.x, one.y - Math.max(0.6, 26 * px), OBJ[one.kind].size?.fixW ? `${one.h} long` : `${one.w} × ${one.h}`);
  /* the box being dragged */
  if (tool.drag?.k === 'box') {
    const d = tool.drag;
    g.strokeStyle = 'rgba(255,255,255,0.8)';
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.setLineDash([lw * 3, lw * 2]);
    const x = Math.min(d.start[0], d.end[0]), y = Math.min(d.start[1], d.end[1]);
    g.fillRect(x, y, Math.abs(d.end[0] - d.start[0]), Math.abs(d.end[1] - d.start[1]));
    g.strokeRect(x, y, Math.abs(d.end[0] - d.start[0]), Math.abs(d.end[1] - d.start[1]));
    g.setLineDash([]);
  }
  /* the next placement, where a click would put it (not over an object or a handle: a click there picks it) */
  if (tool.kind && tool.hover && !tool.drag && (isLine(tool.kind) || !tool.overPiece(tool.hover))) {
    const kind = tool.kind;
    const at = tool.snapPoint(tool.hover, kind, false);
    const r = resolveObj({ id: 'ghost', kind, x: at[0], y: at[1], angle: OBJ[kind].turn ? tool.angles[kind] ?? START_ANGLE[kind] ?? 0 : 0 });
    g.globalAlpha = 0.55;
    ghost(g, r);
    g.globalAlpha = 1;
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.setLineDash([lw * 2, lw * 2]);
    g.beginPath();
    objCorners(r).forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    g.setLineDash([]);
  }
  /* a refusal, by the cursor: why it can't go there */
  const rf = tool.refusal;
  if (rf && performance.now() < rf.until) {
    const fs = Math.max(0.32, 13 * px);
    g.font = `600 ${fs}px "Inter Variable", system-ui, sans-serif`;
    const tw = g.measureText(rf.text).width;
    const x = rf.at[0] + 10 * px, y = rf.at[1] + 18 * px;
    g.fillStyle = 'rgba(60,8,14,0.95)';
    g.strokeStyle = '#ff5d73';
    g.beginPath();
    g.roundRect(x, y, tw + fs * 1.4, fs * 1.9, fs * 0.4);
    g.fill();
    g.stroke();
    g.fillStyle = '#ffd7dc';
    g.fillText(rf.text, x + fs * 0.7, y + fs * 1.3);
    /* and a cross where it was refused */
    g.strokeStyle = '#ff5d73';
    g.lineWidth = Math.max(0.05, 2.5 * px);
    const c = Math.max(0.15, 7 * px);
    g.beginPath();
    g.moveTo(rf.at[0] - c, rf.at[1] - c); g.lineTo(rf.at[0] + c, rf.at[1] + c);
    g.moveTo(rf.at[0] + c, rf.at[1] - c); g.lineTo(rf.at[0] - c, rf.at[1] + c);
    g.stroke();
  }
  g.restore();
}
function label(g: CanvasRenderingContext2D, px: number, x: number, y: number, text: string) {
  const fs = Math.max(0.3, 12 * px);
  g.font = `700 ${fs}px "Inter Variable", system-ui, sans-serif`;
  const tw = g.measureText(text).width;
  g.fillStyle = 'rgba(11,16,32,0.92)';
  g.beginPath();
  g.roundRect(x - tw / 2 - fs * 0.4, y - fs * 0.85, tw + fs * 0.8, fs * 1.25, fs * 0.3);
  g.fill();
  g.fillStyle = '#ffd23f';
  g.textAlign = 'center';
  g.fillText(text, x, y + fs * 0.1);
  g.textAlign = 'start';
}
/* an object drawn where it would go (a placement's preview) */
function ghost(g: CanvasRenderingContext2D, r: RObj) {
  const f = FEATURE_OF[r.kind];
  if (f) return drawFeatureIdle(g, { type: f, team: 0, x: Math.floor(r.x), y: Math.floor(r.y), cx: r.x, cy: r.y, hole: r.kind === 'blackhole' });
  g.save();
  g.translate(r.x, r.y);
  g.transform(r.ux, r.uy, -r.uy, r.ux, 0, 0);
  g.fillStyle = 'rgba(150,200,255,0.25)';
  const b = objBox(r);
  g.fillRect(b[0], b[2], b[1] - b[0], b[3] - b[2]);
  g.restore();
  drawObjectIcon(g, r.kind, r.x, r.y);
}

/* ---------- the panel ---------- */

/* hover tips (editorTips.tsx): what a kind's settings are, after its own tip in the kind picker */
const KIND_MORE: Partial<Record<ObjKind, string>> = {
  conveyor: 'Pick one to set its speed and which team it carries.', fan: 'Pick one to set how hard it blows.', spring: 'Pick one to set how hard it launches.',
  boost: 'Pick one to set its team and aim.', kicker: 'Pick one to mirror it.', rail: 'Pick one to set its drag.', band: 'Pick one to set its stiffness and sides.',
  bumper: 'Pick one to set how hard it kicks.', magnet: 'Pick one to set how hard it pulls.', blackhole: 'Pick one to set its pull and reach.',
  whitehole: 'Pick one to set its push and reach.', lowg: 'Pick one to set how light it gets.', water: 'Pick one to set its depth.',
  sign: 'Pick one to type its text.', ball: 'Pick one to set its team.',
};
/* one tip per preset, for a strength row: "Soft: kicks at 60% of the normal strength" */
const pctTips = (opts: readonly number[], dflt: number, verb: string, normal: string) => opts.map((v) => (v === dflt ? `${normal}.` : `${verb} ${v < dflt ? `at ${Math.round((v / dflt) * 100)}% of the normal strength` : `${Math.round((v / dflt) * 100) / 100} times as hard as normal`}.`));
const ALIGN_TIPS = {
  l: 'Lines up their middles in a column on the leftmost one.', c: 'Lines up their middles in a column halfway between the outermost ones.', r: 'Lines up their middles in a column on the rightmost one.',
  t: 'Lines up their middles in a row on the topmost one.', m: 'Lines up their middles in a row halfway between the top and bottom ones.', b: 'Lines up their middles in a row on the bottom one.',
} as const;

/* onTrack: a hazard object asks the editor for a track (the Track tool picks or lays one; trapEdit.tsx) */
export function ObjPanel({ tool, def, onTrack }: { tool: ObjTool; def: MapDef; onTrack?(mode: 'pick' | 'draw', apply: (d: MapDef, id: string) => MapDef): void }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const [pairing, setPairing] = useState(false);
  const list = mine(def);
  const sel = list.filter((o) => tool.sel.includes(o.id));
  const one = sel.length === 1 ? sel[0] : null;
  const gravity = !!def.gravity;
  const setP = (k: string, v: number | string | boolean | undefined) => tool.patch((o) => {
    const params = { ...(o.params ?? {}) };
    if (v === undefined || v === false || v === '') delete params[k];
    else params[k] = v;
    return { ...o, params: Object.keys(params).length ? params : undefined };
  }, `obj-param-${k}`);
  const presets = (k: string, opts: readonly number[], names: string[], dflt: number, tips?: readonly string[]) => (
    <div className="seg cad-seg" role="group" aria-label={k}>
      {opts.map((v, i) => {
        const cur = typeof one?.params?.[k] === 'number' ? one.params[k] : dflt;
        return <button key={v} className={cur === v ? 'on' : ''} data-tip={tips?.[i]} onClick={() => setP(k, v === dflt ? undefined : v)}>{names[i]}</button>;
      })}
    </div>
  );
  /* clicking a portal in the list while pairing pairs it */
  useEffect(() => { if (!one || one.kind !== 'portal') setPairing(false); }, [one]);
  return (
    <div className="cad-panel obj-panel" role="dialog" aria-label="Free objects" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>Free objects</b>
        <div className="obj-kinds" role="toolbar" aria-label="Kinds">
          {KIND_ORDER.map((k) => (
            <button key={k} className={`cad-tb obj-kind${tool.kind === k ? ' on' : ''}`} data-tip={`${OBJ[k].name}: ${OBJ[k].tip[0].toLowerCase()}${OBJ[k].tip.slice(1)}${KIND_MORE[k] ? ` ${KIND_MORE[k]}` : ''}`} aria-label={OBJ[k].name} aria-pressed={tool.kind === k} data-obj={k} onClick={() => tool.arm(tool.kind === k ? null : k)}>
              <KindIcon kind={k} />
            </button>
          ))}
        </div>
        {isLine(tool.kind) && (
          <div className="cad-row">
            <button className={`btn sm${tool.rails.erasing ? ' on' : ''}`} aria-pressed={tool.rails.erasing} data-tip={`While on, dragging over a ${tool.kind === 'band' ? 'band' : 'rail'} rubs that part out instead of drawing.`} onClick={() => { tool.rails.erasing = !tool.rails.erasing; tool.select(tool.sel); }}>Erase</button>
            {tool.kind === 'rail' && <button className="btn sm" onClick={() => tool.rails.convertTiles()} data-tip="Every tile rail on this layer becomes a free rail along the same line, so you can bend and stretch it.">Tile rails to free</button>}
          </div>
        )}
        <p className="muted small cad-hint">
          {tool.kind
            ? isLine(tool.kind) ? (tool.rails.erasing ? `Drag over a ${tool.kind === 'band' ? 'band' : 'rail'} to rub that part out.` : `Click points for a line, drag after a point to curve it, or drag freehand. Double-click or Enter ends it; a double-click alone lays one tile. Start on a selected ${tool.kind === 'band' ? 'band' : 'rail'}'s end to draw it on.`) : `Click to place a ${OBJ[tool.kind].name.toLowerCase()} (snaps to the grid; Alt: anywhere). Click one to change it. R turns the next one. Esc stops.`
            : 'Pick a kind, then click the map. Click an object to select it, drag to move, the round handle turns it.'}
        </p>
      </div>
      {one && (
        <div className="cad-sec">
          <div className="cad-sec-h"><b>{OBJ[one.kind].name}</b><span className="muted small">{gravity || !OBJ[one.kind].gravity ? '' : 'Gravity maps only'}</span></div>
          <div className="cad-grid">
            <Num label="X" value={one.x} tip="Where its middle sits across the map, in tiles from the left edge." onSet={(v) => tool.patch((o) => ({ ...o, x: v }))} />
            <Num label="Y" value={one.y} tip="Where its middle sits down the map, in tiles from the top edge." onSet={(v) => tool.patch((o) => ({ ...o, y: v }))} />
            {OBJ[one.kind].turn && <Num label="Angle °" value={one.angle} tip="Which way it faces, in degrees clockwise: 0 points right, 90 down, 270 up." onSet={(v) => tool.patch((o) => ({ ...o, angle: v }))} />}
            {OBJ[one.kind].size && !OBJ[one.kind].size!.fixW && !OBJ[one.kind].size!.line && <Num label={one.kind === 'fan' ? 'Reach' : 'Length'} value={one.w ?? OBJ[one.kind].size!.w} tip={one.kind === 'fan' ? 'How far it blows along its arrow, in tiles.' : 'Its size along its angle, in tiles.'} onSet={(v) => tool.patch((o) => ({ ...o, w: v }))} />}
            {OBJ[one.kind].size && !OBJ[one.kind].size!.line && <Num label={OBJ[one.kind].size!.fixW ? 'Length' : 'Width'} value={one.h ?? OBJ[one.kind].size!.h} tip={OBJ[one.kind].size!.fixW ? 'How long the line is, in tiles.' : 'Its size across its angle, in tiles.'} onSet={(v) => tool.patch((o) => ({ ...o, h: v }))} />}
          </div>
          {OBJ[one.kind].turn && (
            <div className="seg cad-seg" role="group" aria-label="Quick orientations">
              {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <button key={a} className={Math.abs(one.angle - a) < 0.01 ? 'on' : ''} data-tip={`Faces ${['right', 'down and right', 'down', 'down and left', 'left', 'up and left', 'up', 'up and right'][a / 45]} (${a}°).`} onClick={() => tool.patch((o) => ({ ...o, angle: a }))}>{['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'][a / 45]}</button>)}
            </div>
          )}
          {one.kind === 'conveyor' && presets('speed', CONVEYOR_SPEEDS, ['Slow', 'Normal', 'Fast', 'Faster'], 1, CONVEYOR_SPEEDS.map((v) => (v === 1 ? 'The normal conveyor push.' : `Pushes ${v < 1 ? 'at half the normal push' : `${v} times as hard as normal`}.`)))}
          {/* a team conveyor (shared/objects.ts objTeam): only that team rides it */}
          {one.kind === 'conveyor' && (
            <div className="seg cad-seg" role="group" aria-label="Team" data-testid="obj-belt-team">
              {BELT_TEAMS.map((n, t) => <button key={n} className={(one.params?.team ?? 0) === t ? 'on' : ''} data-tip={t ? `Carries only ${n.toLowerCase()} balls; everyone else rolls over it like floor.${t > 2 ? ' Four-team games.' : ''}` : 'Carries every ball.'} onClick={() => setP('team', t || undefined)}>{n}</button>)}
            </div>
          )}
          {one.kind === 'spring' && presets('k', SPRING_KICKS, ['Soft', 'Normal', 'Strong', 'Huge'], 1, pctTips(SPRING_KICKS, 1, 'Launches', 'The normal spring launch'))}
          {one.kind === 'fan' && presets('k', FAN_PUSHES, ['Breeze', 'Normal', 'Strong', 'Gale'], 1, pctTips(FAN_PUSHES, 1, 'Blows', 'The normal fan push'))}
          {one.kind === 'bumper' && presets('k', BUMPER_KICKS, ['Soft', 'Normal', 'Strong', 'Huge'], 1, pctTips(BUMPER_KICKS, 1, 'Kicks', 'The normal bumper kick'))}
          {one.kind === 'magnet' && presets('k', MAGNET_PULLS, ['Weak', 'Normal', 'Strong', 'Huge'], 1, pctTips(MAGNET_PULLS, 1, 'Pulls', 'The normal magnet pull'))}
          {/* a wall block (shared/movable.ts, contraptions.ts): its material, fixed or movable */}
          {one.kind === 'block' && (
            <>
              <MaterialRow mat={typeof one.params?.mat === 'string' ? one.params.mat : undefined} onSet={(v) => setP('mat', v)} />
              <MovableRow mov={one.params?.mov as 1 | 2 | 3 | undefined} mat={typeof one.params?.mat === 'string' ? one.params.mat : undefined} ground onSet={(v) => setP('mov', v)} />
            </>
          )}
          {one.kind === 'lowg' && presets('k', LOWG_SHARES, ['20%', '35%', '50%', '70%'], 0.35, ['Gravity inside is a fifth of the map\'s: very floaty.', 'Gravity inside is about a third of the map\'s. The default.', 'Gravity inside is half the map\'s.', 'Gravity inside is 70% of the map\'s: only a little lighter.'])}
          {one.kind === 'water' && presets('k', WATER_DEPTHS, [...WATER_DEPTH_NAMES], 1, ['Slows you less, and on gravity maps floats you less.', 'The normal wade, and swim on gravity maps.', 'Slows you more, and on gravity maps floats you up harder.'])}
          {(one.kind === 'blackhole' || one.kind === 'whitehole') && (
            <>
              {presets('k', HOLE_PULLS, ['Weak', 'Normal', 'Strong', 'Huge'], 1, pctTips(HOLE_PULLS, 1, one.kind === 'blackhole' ? 'Pulls' : 'Pushes', one.kind === 'blackhole' ? 'The normal pull' : 'The normal push'))}
              {presets('r', HOLE_RADII, HOLE_RADII.map((r) => `${r} tiles`), HOLE_RADIUS, HOLE_RADII.map((r) => `${one.kind === 'blackhole' ? 'Pulls' : 'Pushes'} balls within ${r} tiles of its middle.${r === HOLE_RADIUS ? ' The default.' : ''}`))}
            </>
          )}
          {one.kind === 'boost' && (
            <>
              <div className="seg cad-seg" role="group" aria-label="Team">
                {(['Anyone', 'Red', 'Blue'] as const).map((n, t) => <button key={n} className={(one.params?.team ?? 0) === t ? 'on' : ''} data-tip={t ? `Only ${n.toLowerCase()} balls get boosted.` : 'Boosts every ball.'} onClick={() => setP('team', t || undefined)}>{n}</button>)}
              </div>
              <label className="small cad-check" data-tip="On: it launches you along its arrow. Off: it boosts you the way you're already rolling."><input type="checkbox" checked={!!one.params?.aim} onChange={(e) => setP('aim', e.target.checked)} /> Launch along its arrow</label>
            </>
          )}
          {/* an item pad (shared/items.ts): its item, uses and time back */}
          {one.kind === 'item' && <ItemPadFields o={one} setP={setP} />}
          {/* a tilt switch (shared/tiltSwitch.ts): push, how long, rest, which way */}
          {one.kind === 'tilt' && <TiltSwitchFields o={one} setP={setP} />}
          {/* a map ball (shared/spares.ts): red, blue or neutral */}
          {one.kind === 'ball' && (
            <div className="seg cad-seg" role="group" aria-label="Team">
              {(['Neutral', 'Red', 'Blue'] as const).map((n, t) => <button key={n} className={(one.params?.team ?? 0) === t ? 'on' : ''} data-tip={t ? `Plays for ${n.toLowerCase()} by its flag rules; a ${n.toLowerCase()} player can take it over with Z.` : 'On nobody\'s team: it pops nobody, grabs only the neutral flag, and anyone can take it over with Z.'} onClick={() => setP('team', t || undefined)}>{n}</button>)}
            </div>
          )}
          {one.kind === 'band' && (
            <>
              <span className="muted small">{fmt(railLen(one))} tiles long</span>
              {presets('k', BAND_STIFF, [...BAND_STIFF_NAMES], 1, BAND_STIFF.map((v) => (v === 1 ? 'The normal stretch.' : `Takes ${v < 1 ? `${Math.round(v * 100)}% of the normal speed` : `${v} times the normal speed`} to stretch all the way.`)))}
              <div className="seg cad-seg" role="group" aria-label="Sides">
                <button className={!one.params?.side ? 'on' : ''} data-tip="Either side stretches when a ball pushes into it." onClick={() => setP('side', undefined)}>Both sides</button>
                <button className={one.params?.side ? 'on' : ''} data-tip="Only one side stretches, into a pocket; a solid frame closes the other side." onClick={() => setP('side', one.params?.side ? (one.params.side as number) : 1)}>One side</button>
                {!!one.params?.side && <button onClick={() => setP('side', -(one.params!.side as number))} data-tip="Swaps which side stretches; the frame moves to the other side.">Flip</button>}
              </div>
            </>
          )}
          {one.kind === 'rail' && (
            <>
              <span className="muted small">{fmt(railLen(one))} tiles long</span>
              {presets('k', RAIL_DRAGS, ['None', 'Low', 'Some', 'High'], PIECE.railDrag, ['A ball grinding along it keeps all its speed.', 'Barely slows a ball grinding along it. The default.', 'Slows a ball grinding along it a little.', 'Slows a ball grinding along it quickly.'])}
              <label className="small cad-check" data-tip="Draws posts under the rail. Looks only; play is the same."><input type="checkbox" checked={!!one.params?.post} onChange={(e) => setP('post', e.target.checked)} /> Support posts</label>
            </>
          )}
          {/* the hazards pack: its settings are the object's params (shared/traps.ts TrapOpt) */}
          {(TRAP_OBJ_KINDS as readonly string[]).includes(one.kind) && (
            <TrapFields
              kind={one.kind as TrapKind} o={(one.params ?? {}) as TrapOpt} tracks={(def.tracks ?? []).filter((t) => !t.layer)} gravity={gravity}
              onSet={(patch) => tool.patch((o) => {
                const params: Record<string, ObjParam> = { ...(o.params ?? {}) };
                for (const [k, v] of Object.entries(patch)) if (v === undefined) delete params[k]; else params[k] = v as ObjParam;
                return { ...o, params: Object.keys(params).length ? params : undefined };
              }, `obj-trap-${Object.keys(patch).join('')}`)}
              onTrack={onTrack && ((mode) => {
                const id0 = one.id;
                onTrack(mode, (d, id) => ({ ...d, objects: d.objects?.map((o) => (o.id === id0 ? { ...o, params: { ...(o.params ?? {}), track: id } } : o)) }));
              })}
            />
          )}
          {one.kind === 'kicker' && <label className="small cad-check" data-tip="Mirrors the ramp so it launches the other way."><input type="checkbox" checked={!!one.params?.flip} onChange={(e) => setP('flip', e.target.checked)} /> Mirrored</label>}
          {one.kind === 'sign' && (
            <label className="cad-name small" data-tip={`What a ball rolling over it reads. Up to ${SIGN_MAX} characters.`}>Text
              <input value={String(one.params?.text ?? '')} maxLength={SIGN_MAX} placeholder="What it says" onChange={(e) => setP('text', e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
            </label>
          )}
          {one.kind === 'portal' && (
            <div className="cad-row">
              <span className="muted small">{pairOf(list, one) ? 'Paired' : 'Not paired yet'}</span>
              <button className={`btn sm${pairing ? ' on' : ''}`} data-tip="Then click another portal in the list below: a ball entering either comes out of the other." onClick={() => setPairing(!pairing)}>{pairing ? 'Pick its pair below' : 'Pair with…'}</button>
            </div>
          )}
        </div>
      )}
      {sel.length > 0 && (
        <div className="cad-row">
          <button className="btn sm" onClick={() => tool.turnBy(-45, true)} data-tip="Turns the picked objects 45° anticlockwise · Shift R">↺ 45°</button>
          <button className="btn sm" onClick={() => tool.turnBy(45, true)} data-tip="Turns the picked objects 45° clockwise · R">↻ 45°</button>
          <button className="btn sm" onClick={() => tool.duplicate()} data-tip="Copies the picked objects a tile down and right · Ctrl/⌘ D">Duplicate</button>
          <button className="btn sm" onClick={() => tool.remove()} data-tip="Removes the picked objects · Delete">Delete</button>
        </div>
      )}
      {sel.length > 1 && (
        <div className="cad-row" aria-label="Align">
          <span className="muted small">Align</span>
          {(['l', 'c', 'r', 't', 'm', 'b'] as const).map((a) => <button key={a} className="btn sm" data-tip={ALIGN_TIPS[a]} onClick={() => tool.align(a)}>{{ l: '⇤', c: '↔', r: '⇥', t: '⤒', m: '↕', b: '⤓' }[a]}</button>)}
        </div>
      )}
      <div className="cad-sec">
        <div className="cad-sec-h"><b>On this layer</b><span className="muted small">{list.length}</span></div>
        {list.length ? (
          <ul className="cad-list" aria-label="Free objects">
            {list.map((o) => (
              <li key={o.id} className={`cad-li${tool.sel.includes(o.id) ? ' on' : ''}`} onClick={(e) => {
                if (pairing && one && o.kind === 'portal' && o.id !== one.id) { tool.pairWith(o.id); setPairing(false); return; }
                tool.select(e.shiftKey ? [...new Set([...tool.sel, o.id])] : [o.id]);
              }}>
                <span className="cad-li-name">{OBJ[o.kind].name}{o.kind === 'sign' && o.params?.text ? `: ${o.params.text}` : ''}{o.kind === 'ball' ? `: ${['neutral', 'red', 'blue'][Number(o.params?.team ?? 0)] ?? 'neutral'}` : ''}{o.kind === 'item' && typeof o.params?.it === 'string' ? `: ${o.params.it}` : ''}</span>
                <span className="muted small">{fmt(o.x)}, {fmt(o.y)}{OBJ[o.kind].turn ? ` · ${fmt(o.angle)}°` : ''}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted small cad-empty">None yet.</p>}
      </div>
    </div>
  );
}
const fmt = (v: number) => String(Math.round(v * 100) / 100);
const railLen = (o: MapObject) => railPoints(resolveObj(o)).reduce((s, q, i, a) => (i ? s + Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) : 0), 0);
const pairOf = (list: MapObject[], o: MapObject) => list.find((q) => q.kind === 'portal' && (q.params?.to === o.id || o.params?.to === q.id) && q.id !== o.id);
function Num({ label, value, onSet, tip }: { label: string; value: number; onSet: (v: number) => void; tip?: string }) {
  const [text, setText] = useState(fmt(value));
  useEffect(() => setText(fmt(value)), [value]);
  const apply = () => {
    const v = Number(text);
    if (Number.isFinite(v) && v !== value) onSet(v);
    else setText(fmt(value));
  };
  return (
    <label className="cad-num" data-tip={tip}>{label}
      <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={apply} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} />
    </label>
  );
}
export { OBJ_KINDS };
