import { curveThrough, type PathCmd } from '../../shared/cad';
import type { MapDef } from '../../shared/map';
import { newObjId, railFromPath, railPathAbs, railPoints, resolveObj, reversePath, simplifyLine, type MapObject } from '../../shared/objects';
import { railOf, RAIL_CHAR } from '../../shared/simData/pieces';
import { parseMap } from '../../shared/map';
import type { Sym } from './ops';

type Pt = [number, number];
interface Mods { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; button?: number }
interface RailHost {
  def: () => MapDef;
  objects: () => MapObject[];
  /* sets the active layer's objects if the rules allow; true when it did */
  put: (list: MapObject[], ids: string[], at: Pt | null, group?: string, base?: MapDef) => boolean;
  commit: (next: MapDef, group?: string) => void;
  selected: () => MapObject[];
  select: (ids: string[]) => void;
  scale: () => number;
  sym: () => Sym;
  armed: () => boolean;
  /* what a new line is: a grind rail or an elastic band (the kind picked) */
  kind: () => 'rail' | 'band';
  changed: () => void;
  say: (t: string, err?: boolean) => void;
}
type Drag =
  | { k: 'stroke'; pts: Pt[]; start: Pt; moved: boolean; free: boolean }
  | { k: 'pen'; at: Pt; handle: Pt | null }
  | { k: 'node'; base: MapDef; id: string; ci: number; part: 'p' | 'c1' | 'c2'; group: string }
  | { k: 'erase'; pts: Pt[] };
/* a node of a rail's path: which command, which part, where */
interface Node { ci: number; part: 'p' | 'c1' | 'c2'; at: Pt }

const RAD = Math.PI / 180;
const ERASE_R = 0.45;

export class RailPen {
  draft: { anchors: Pt[]; hand: (Pt | null)[]; from?: { id: string; end: 0 | 1 } } | null = null;
  drag: Drag | null = null;
  erasing = false;
  hover: Pt | null = null;
  private lastClick: { t: number; p: Pt } | null = null;
  private seq = 0;
  constructor(private h: RailHost) {}

  private snap(p: Pt, e: Mods, from?: Pt): Pt {
    let q: Pt = e.altKey ? [Math.round(p[0] * 64) / 64, Math.round(p[1] * 64) / 64] : [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2];
    if (e.shiftKey && from) {
      const L = Math.hypot(q[0] - from[0], q[1] - from[1]), a = Math.round(Math.atan2(q[1] - from[1], q[0] - from[0]) / RAD / 15) * 15 * RAD;
      q = [Math.round((from[0] + Math.cos(a) * L) * 64) / 64, Math.round((from[1] + Math.sin(a) * L) * 64) / 64];
    }
    return q;
  }
  /* the one selected rail, if one is */
  private sel(): MapObject | null {
    const s = this.h.selected();
    return s.length === 1 && (s[0].kind === 'rail' || s[0].kind === 'band') ? s[0] : null;
  }
  nodes(o: MapObject): Node[] {
    const out: Node[] = [];
    railPathAbs(resolveObj(o)).forEach((c, ci) => {
      if (c[0] === 'C') {
        out.push({ ci, part: 'c1', at: [c[1], c[2]] }, { ci, part: 'c2', at: [c[3], c[4]] }, { ci, part: 'p', at: [c[5], c[6]] });
      } else if (c[0] !== 'Z') out.push({ ci, part: 'p', at: [c[1], c[2]] });
    });
    return out;
  }
  private near(p: Pt, q: Pt) {
    const r = Math.max(0.16, 8 / this.h.scale());
    return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 < r * r;
  }

  /* true when the rail pen took the press */
  onDown(p: Pt, e: Mods): boolean {
    if (e.button === 2) {
      if (this.draft) { this.finish(); return true; }
      return false;
    }
    if (this.erasing) {
      this.drag = { k: 'erase', pts: [p] };
      return true;
    }
    const o = this.sel();
    /* a selected rail's points and handles */
    if (o && !this.draft) {
      const ns = this.nodes(o);
      /* (with the rail picked, an end starts drawing on from it) */
      if (this.h.armed()) {
        const ends = [ns[0], ns[ns.length - 1]];
        for (const [i, n] of ends.entries()) if (this.near(p, n.at)) {
          this.draft = { anchors: [n.at], hand: [null], from: { id: o.id, end: i as 0 | 1 } };
          this.lastClick = { t: performance.now(), p: n.at };
          this.h.changed();
          return true;
        }
      }
      for (let i = ns.length - 1; i >= 0; i--) if (this.near(p, ns[i].at)) {
        this.drag = { k: 'node', base: this.h.def(), id: o.id, ci: ns[i].ci, part: ns[i].part, group: `rail-node-${++this.seq}` };
        return true;
      }
    }
    if (!this.h.armed()) return false;
    if (this.draft) {
      const last = this.draft.anchors[this.draft.anchors.length - 1];
      this.drag = { k: 'pen', at: this.snap(p, e, last), handle: null };
      return true;
    }
    this.drag = { k: 'stroke', pts: [p], start: this.snap(p, e), moved: false, free: e.altKey };
    return true;
  }
  onMove(p: Pt, e: Mods): boolean {
    this.hover = p;
    const d = this.drag;
    if (!d) {
      if (this.draft) this.h.changed();
      return false;
    }
    const px = 1 / this.h.scale();
    if (d.k === 'erase') {
      d.pts.push(p);
    } else if (d.k === 'stroke') {
      const last = d.pts[d.pts.length - 1];
      if (!d.moved && Math.hypot(p[0] - d.pts[0][0], p[1] - d.pts[0][1]) > 5 * px) d.moved = true;
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > Math.max(0.08, 3 * px)) d.pts.push(p);
    } else if (d.k === 'pen') {
      d.handle = Math.hypot(p[0] - d.at[0], p[1] - d.at[1]) > 5 * px ? [p[0] - d.at[0], p[1] - d.at[1]] : null;
    } else if (d.k === 'node') {
      const o = d.base.objects?.find((q) => q.id === d.id && !q.layer);
      if (!o) return true;
      const cmds = railPathAbs(resolveObj(o)).map((c) => c.slice() as PathCmd);
      const q = e.altKey || d.part !== 'p' ? ([Math.round(p[0] * 64) / 64, Math.round(p[1] * 64) / 64] as Pt) : this.snap(p, e);
      const c = cmds[d.ci];
      if (d.part === 'p') {
        const old: Pt = c[0] === 'C' ? [c[5], c[6]] : [c[1] as number, c[2] as number];
        const dx = q[0] - old[0], dy = q[1] - old[1];
        if (c[0] === 'C') { c[5] = q[0]; c[6] = q[1]; c[3] += dx; c[4] += dy; } else if (c[0] !== 'Z') { c[1] = q[0]; c[2] = q[1]; }
        const nx = cmds[d.ci + 1];
        if (nx?.[0] === 'C') { nx[1] += dx; nx[2] += dy; }
      } else if (c[0] === 'C') {
        if (d.part === 'c1') { c[1] = q[0]; c[2] = q[1]; } else { c[3] = q[0]; c[4] = q[1]; }
      }
      const n = railFromPath(o.id, cmds, o);
      const list = (d.base.objects ?? []).filter((x) => !x.layer).map((x) => (x.id === o.id ? n : x));
      this.h.commit({ ...d.base, objects: [...(d.base.objects ?? []).filter((x) => x.layer), ...list] }, d.group);
    }
    this.h.changed();
    return true;
  }
  onUp(p: Pt, e: Mods): boolean {
    const d = this.drag;
    if (!d) return false;
    this.drag = null;
    if (d.k === 'erase') { this.erase(d.pts); return true; }
    if (d.k === 'node') { this.h.changed(); return true; }
    if (d.k === 'stroke') {
      const len = d.pts.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - d.pts[i - 1][0], q[1] - d.pts[i - 1][1]) : 0), 0);
      if (d.moved && d.pts.length >= 3 && len > 0.6) {
        /* freehand: simplified, then smoothed through what's left */
        const pts = simplifyLine([...d.pts, p], 0.12);
        const cmds: PathCmd[] = pts.length >= 3 ? curveThrough(pts, false) : [['M', ...pts[0]], ['L', ...pts[pts.length - 1]]];
        this.lay(cmds.filter((c) => c[0] !== 'Z'));
        return true;
      }
      /* a click: the first point of a line */
      this.draft = { anchors: [d.start], hand: [null] };
      this.lastClick = { t: performance.now(), p: d.start };
      this.h.changed();
      return true;
    }
    /* the pen: a double-click ends it; else the next point (a drag: a curve through it) */
    const now = performance.now();
    const dbl = this.lastClick && now - this.lastClick.t < 350 && Math.hypot(d.at[0] - this.lastClick.p[0], d.at[1] - this.lastClick.p[1]) < 0.3;
    this.lastClick = { t: now, p: d.at };
    if (dbl) { this.finish(); return true; }
    this.draft!.anchors.push(d.at);
    this.draft!.hand.push(d.handle);
    this.h.changed();
    void e;
    return true;
  }
  onKey(e: KeyboardEvent): boolean {
    if (!this.draft) return false;
    if (e.key === 'Enter') { this.finish(); return true; }
    if (e.key === 'Escape') { this.draft = null; this.h.changed(); return true; }
    if (e.key === 'Backspace' && this.draft.anchors.length > 1) { this.draft.anchors.pop(); this.draft.hand.pop(); this.h.changed(); return true; }
    return false;
  }

  /* the drawn line as path commands (map coordinates): straight between plain points, cubic where a point has a handle */
  private draftCmds(): PathCmd[] {
    const { anchors: a, hand } = this.draft!;
    const cmds: PathCmd[] = [['M', ...a[0]]];
    for (let i = 1; i < a.length; i++) {
      const h0 = hand[i - 1], h1 = hand[i];
      if (!h0 && !h1) cmds.push(['L', ...a[i]]);
      else cmds.push(['C', a[i - 1][0] + (h0?.[0] ?? 0), a[i - 1][1] + (h0?.[1] ?? 0), a[i][0] - (h1?.[0] ?? 0), a[i][1] - (h1?.[1] ?? 0), ...a[i]]);
    }
    return cmds;
  }
  finish() {
    const dr = this.draft;
    this.draft = null;
    if (!dr) return;
    if (dr.anchors.length < 2 && !dr.from) {
      /* one point: a 1-tile rail, to the right */
      const a = dr.anchors[0];
      this.lay([['M', ...a], ['L', a[0] + 1, a[1]]]);
      return;
    }
    if (dr.anchors.length < 2) return this.h.changed();
    this.draft = dr;
    const add = this.draftCmds();
    this.draft = null;
    if (dr.from) {
      /* drawing on from an end of a rail: its path, the right way round, then the new part */
      const o = this.h.objects().find((q) => q.id === dr.from!.id);
      if (!o) return;
      let old = railPathAbs(resolveObj(o));
      if (dr.from.end === 0) old = reversePath(old);
      const merged = [...old, ...add.slice(1)];
      const n = railFromPath(o.id, merged, o);
      if (this.h.put(this.h.objects().map((q) => (q.id === o.id ? n : q)), [o.id], null)) this.h.select([o.id]);
      return;
    }
    this.lay(add);
  }
  /* a new rail along cmds (map coordinates), with its mirrored copy when symmetry is on */
  lay(cmds: PathCmd[]) {
    const def = this.h.def();
    const taken = new Set((def.objects ?? []).map((o) => o.id));
    const id = newObjId(taken);
    taken.add(id);
    const o = railFromPath(id, cmds, undefined, this.h.kind());
    const add = [o];
    const sym = this.h.sym();
    if (sym !== 'none') {
      const W = Math.max(...def.tiles.map((r) => r.length)), H = def.tiles.length;
      const f = (x: number, y: number): Pt => (sym === 'mirror' ? [W - x, y] : [W - x, H - y]);
      const mc = cmds.map((c): PathCmd => (c[0] === 'C' ? ['C', ...f(c[1], c[2]), ...f(c[3], c[4]), ...f(c[5], c[6])] : c[0] === 'Z' ? c : [c[0], ...f(c[1] as number, c[2] as number)] as PathCmd));
      const mid = newObjId(taken);
      add.push(railFromPath(mid, mc, undefined, this.h.kind()));
    }
    if (this.h.put([...this.h.objects(), ...add], add.map((q) => q.id), null)) this.h.select([id]);
  }
  /* rubs out the rails' (or bands', whichever is picked) parts within ERASE_R of the stroke: what's left of each side
     stays one (straight steps) */
  erase(stroke: Pt[]) {
    const hit = (q: Pt) => stroke.some((s) => (s[0] - q[0]) ** 2 + (s[1] - q[1]) ** 2 < ERASE_R * ERASE_R);
    const def = this.h.def();
    const taken = new Set((def.objects ?? []).map((o) => o.id));
    let changed = false;
    const next: MapObject[] = [];
    for (const o of this.h.objects()) {
      if (o.kind !== this.h.kind()) { next.push(o); continue; }
      /* its line, every tenth of a tile */
      const pts = railPoints(resolveObj(o));
      const dense: Pt[] = [];
      for (let k = 0; k + 1 < pts.length; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[k + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.1));
        for (let i = 0; i < n; i++) dense.push([ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]);
      }
      dense.push(pts[pts.length - 1]);
      if (!dense.some(hit)) { next.push(o); continue; }
      changed = true;
      const runs: Pt[][] = [];
      let cur: Pt[] = [];
      for (const q of dense) {
        if (hit(q)) { if (cur.length) runs.push(cur); cur = []; } else cur.push(q);
      }
      if (cur.length) runs.push(cur);
      let first = true;
      for (const run of runs) {
        const L = run.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - run[i - 1][0], q[1] - run[i - 1][1]) : 0), 0);
        if (run.length < 2 || L < 0.3) continue;
        const keep = simplifyLine(run, 0.02);
        const id = first ? o.id : newObjId(taken);
        taken.add(id);
        first = false;
        next.push(railFromPath(id, [['M', ...keep[0]], ...keep.slice(1).map((q): PathCmd => ['L', ...q])], o));
      }
    }
    if (changed) this.h.put(next, [], null);
    this.h.changed();
  }
  /* every tile rail (/) on the layer turned into a free rail along the very same line, the tile made floor */
  convertTiles() {
    const def = this.h.def();
    const m = parseMap({ ...def, objects: undefined });
    const taken = new Set((def.objects ?? []).map((o) => o.id));
    const add: MapObject[] = [];
    const rows = def.tiles.map((r) => r.split(''));
    const opts = { ...(def.pieceOpts ?? {}) };
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      if (m.grid[y][x] !== RAIL_CHAR) continue;
      const r = railOf(m, x, y);
      const id = newObjId(taken);
      taken.add(id);
      const o = railFromPath(id, [['M', r.ax, r.ay], ['L', r.bx, r.by]]);
      if (r.drag !== 0.04) o.params = { ...o.params, k: r.drag };
      if (r.post) o.params = { ...o.params, post: true };
      add.push(o);
      rows[y][x] = '.';
      delete opts[`${x},${y}`];
    }
    if (!add.length) return this.h.say('No tile rails on this layer.');
    const base: MapDef = { ...def, tiles: rows.map((r) => r.join('')), pieceOpts: Object.keys(opts).length ? opts : undefined };
    if (this.h.put([...this.h.objects(), ...add], add.map((o) => o.id), null, undefined, base)) this.h.say(`${add.length} tile ${add.length === 1 ? 'rail' : 'rails'} now free rails.`);
  }

  /* the draft and its rubber band, a selected rail's points and handles, the eraser's brush */
  draw(g: CanvasRenderingContext2D, px: number) {
    const lw = Math.max(0.03, 1.5 * px);
    g.save();
    const o = this.sel();
    if (o && !this.draft) {
      const cmds = railPathAbs(resolveObj(o));
      const ns = this.nodes(o);
      g.strokeStyle = 'rgba(255,210,63,0.6)';
      g.lineWidth = lw;
      g.beginPath();
      /* handle legs */
      cmds.forEach((c, ci) => {
        if (c[0] !== 'C') return;
        const prev = cmds[ci - 1];
        const p0: Pt = prev[0] === 'C' ? [prev[5], prev[6]] : [prev[1] as number, prev[2] as number];
        g.moveTo(p0[0], p0[1]); g.lineTo(c[1], c[2]);
        g.moveTo(c[5], c[6]); g.lineTo(c[3], c[4]);
      });
      g.stroke();
      for (const n of ns) {
        const s = Math.max(0.08, 4.5 * px);
        g.fillStyle = n.part === 'p' ? '#ffffff' : '#ffd23f';
        g.strokeStyle = '#1a1300';
        g.beginPath();
        if (n.part === 'p') g.rect(n.at[0] - s, n.at[1] - s, s * 2, s * 2);
        else g.arc(n.at[0], n.at[1], s * 0.9, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    }
    if (this.draft) {
      const cmds = this.draftCmds();
      const pen = this.drag?.k === 'pen' ? this.drag : null;
      const end = pen ? pen.at : this.hover;
      g.strokeStyle = '#f2f6ff';
      g.lineWidth = Math.max(0.06, 3 * px);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      let cur: Pt = [0, 0];
      for (const c of cmds) {
        if (c[0] === 'M') { g.moveTo(c[1], c[2]); cur = [c[1], c[2]]; } else if (c[0] === 'L') { g.lineTo(c[1], c[2]); cur = [c[1], c[2]]; } else if (c[0] === 'C') { g.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]); cur = [c[5], c[6]]; }
      }
      g.stroke();
      if (end) {
        g.setLineDash([lw * 3, lw * 2]);
        g.strokeStyle = 'rgba(242,246,255,0.7)';
        g.beginPath();
        g.moveTo(cur[0], cur[1]);
        g.lineTo(end[0], end[1]);
        g.stroke();
        g.setLineDash([]);
      }
      for (const a of this.draft.anchors) {
        g.fillStyle = '#ffd23f';
        g.beginPath();
        g.arc(a[0], a[1], Math.max(0.07, 3.5 * px), 0, Math.PI * 2);
        g.fill();
      }
    }
    if (this.drag?.k === 'stroke' && this.drag.moved) {
      g.strokeStyle = 'rgba(242,246,255,0.85)';
      g.lineWidth = Math.max(0.06, 3 * px);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      this.drag.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
    if (this.erasing && this.hover) {
      g.strokeStyle = 'rgba(255,93,115,0.9)';
      g.lineWidth = lw;
      g.beginPath();
      g.arc(this.hover[0], this.hover[1], ERASE_R, 0, Math.PI * 2);
      g.stroke();
      if (this.drag?.k === 'erase') {
        g.strokeStyle = 'rgba(255,93,115,0.35)';
        g.lineWidth = ERASE_R * 2;
        g.lineCap = 'round';
        g.beginPath();
        this.drag.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.stroke();
      }
    }
    g.restore();
  }
}
/* distance from p to a rail's line (the editor's hit test) */
export function railDist(o: MapObject, p: Pt): number {
  const pts = railPoints(resolveObj(o));
  let best = Infinity;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [ax, ay] = pts[k], [bx, by] = pts[k + 1], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2));
    best = Math.min(best, Math.hypot(ax + dx * t - p[0], ay + dy * t - p[1]));
  }
  return best;
}
