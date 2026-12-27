/* The Track tool (key T): paths that saws, lasers, platforms and moving floors ride (MapDef.tracks, shared/movers.ts).

 Click to lay waypoints (they snap to half tiles; Alt: anywhere), Enter or a double-click to finish, a click on the
 first point to close it into a loop. Backspace takes the last point back, Esc stops. Click a track to select it:
 drag its points, Shift-click on it to add a point there, right-click a point to remove it, Delete removes the
 track. The panel sets a track's loop or there-and-back, curve, speed and (when a button is linked to the cell of its
 first point, with Wire) whether it runs or stops while the button is held.

 A hazard's inspector can ask for a track: "Pick on map" (the next click on a track attaches it) or "Add a path" (the
 next track drawn is attached). Tracks are drawn faintly with every tool, so you can see what rides where. */
import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { TRACK_PTS, TRACK_SPEED, TRACK_SPEEDS, pathAt, resolveTrack, riderAt, riderWay, spreadRiders, type RTrack, type Track } from '../../shared/movers';
import { SAW_CHAR, TRAP_OBJ_KINDS } from '../../shared/traps';
import { OBJ, newObjId } from '../../shared/objects';
import { trackLabel } from './trapEdit';
import { FoldBtn } from './panelFold';

interface TrackHost {
  def: () => MapDef;
  commit: (next: MapDef, group?: string) => void;
  say: (text: string, err?: boolean) => void;
  redraw: () => void;
  /* pixels per tile */
  scale: () => number;
}
type Pt = [number, number];
interface Mods { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; button?: number }

/* the tracks this tool sees: the active layer's (no layer, in the editor's view) */
const tracksHere = (def: MapDef) => (def.tracks ?? []).filter((t) => !t.layer);
const withTracks = (def: MapDef, list: Track[]): MapDef => {
  const others = (def.tracks ?? []).filter((t) => t.layer);
  const all = [...others, ...list];
  return { ...def, tracks: all.length ? all : undefined };
};
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/* the distance from p to the segment a–b */
function segDist(p: Pt, a: Pt, b: Pt) {
  const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
  const k = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0;
  return Math.hypot(a[0] + ex * k - p[0], a[1] + ey * k - p[1]);
}
/* a track's line as the game runs it (a smooth one flattened) */
const lineOf = (t: Track): Pt[] => {
  const r = resolveTrack(t, 0);
  return r.xs.map((x, i) => [x, r.ys[i]] as Pt);
};
/* A hazard riding a track: tile saws (MapDef.traps by "x,y": ref "t:x,y") and objects (their params: ref "o:id"),
   each with its own start share, way and speed (shared/movers.ts riderAt). */
interface Rider { ref: string; name: string; at: number; rev: boolean; spd?: number }
function ridersOf(def: MapDef, id: string): Rider[] {
  const out: Rider[] = [];
  for (const [k, o] of Object.entries(def.traps ?? {})) {
    if (o.track !== id) continue;
    const [x, y] = k.split(',').map(Number);
    if (def.tiles[y]?.[x] === SAW_CHAR) out.push({ ref: `t:${k}`, name: 'Saw blade', at: o.at ?? 0, rev: !!o.rev, spd: o.spd });
  }
  for (const o of def.objects ?? []) {
    if (o.layer || o.params?.track !== id || !(TRAP_OBJ_KINDS as readonly string[]).includes(o.kind)) continue;
    const q = o.params;
    out.push({ ref: `o:${o.id}`, name: OBJ[o.kind].name, at: typeof q.at === 'number' ? q.at : 0, rev: q.rev === true, spd: typeof q.spd === 'number' ? q.spd : undefined });
  }
  return out;
}
/* the map with one rider's start, way or speed changed (undefined: back to the default) */
function setRider(def: MapDef, ref: string, ch: { at?: number; rev?: boolean; spd?: number | null }): MapDef {
  const tidy = (o: Record<string, unknown>) => {
    if ('at' in ch) { if (ch.at) o.at = Math.round(Math.max(0, Math.min(1, ch.at)) * 1000) / 1000; else delete o.at; }
    if ('rev' in ch) { if (ch.rev) o.rev = true; else delete o.rev; }
    if ('spd' in ch) { if (typeof ch.spd === 'number') o.spd = ch.spd; else delete o.spd; }
    return o;
  };
  if (ref.startsWith('t:')) {
    const k = ref.slice(2);
    return { ...def, traps: { ...def.traps, [k]: tidy({ ...(def.traps?.[k] ?? {}) }) as never } };
  }
  const id = ref.slice(2);
  return { ...def, objects: (def.objects ?? []).map((o) => (o.id === id ? { ...o, params: tidy({ ...(o.params ?? {}) }) as never } : o)) };
}
/* the share (0 to 1) along a track's path nearest a point */
function shareAt(r: RTrack, p: Pt): number {
  let best = Infinity, bs = 0;
  for (let i = 1; i < r.xs.length; i++) {
    const ax = r.xs[i - 1], ay = r.ys[i - 1], ex = r.xs[i] - ax, ey = r.ys[i] - ay, l2 = ex * ex + ey * ey;
    const k = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * ex + (p[1] - ay) * ey) / l2)) : 0;
    const d = Math.hypot(ax + ex * k - p[0], ay + ey * k - p[1]);
    if (d < best) { best = d; bs = r.len > 0 ? (r.cum[i - 1] + (r.cum[i] - r.cum[i - 1]) * k) / r.len : 0; }
  }
  return Math.max(0, Math.min(1, bs));
}
/* the map with a track gone, and nothing riding it any more */
function dropTrack(def: MapDef, id: string): MapDef {
  const next = withTracks(def, tracksHere(def).filter((t) => t.id !== id));
  if (def.traps) {
    const traps = { ...def.traps };
    for (const [k, o] of Object.entries(traps)) if (o.track === id) {
      const n = { ...o };
      delete n.track;
      delete n.at;
      if (Object.keys(n).length) traps[k] = n;
      else delete traps[k];
    }
    next.traps = Object.keys(traps).length ? traps : undefined;
  }
  if (def.objects) next.objects = def.objects.map((o) => {
    if (o.params?.track !== id) return o;
    const params = { ...o.params };
    delete params.track;
    delete params.at;
    return { ...o, params: Object.keys(params).length ? params : undefined };
  });
  return next;
}

export class TrackTool {
  sel: string | null = null;
  /* the track being laid: its points so far */
  drawing: Pt[] | null = null;
  hover: Pt | null = null;
  /* a point dragged (i), or the whole track (i -1: from start, its points as they were) */
  drag: { id: string; i: number; group: string; start?: Pt; base?: Pt[] } | null = null;
  /* a rider being dragged along its track (its start share) */
  ride: { id: string; ref: string; group: string } | null = null;
  /* a hazard waiting for a track: the next click on one (pick), or the next one drawn (draw) */
  pending: { mode: 'pick' | 'draw'; done: (id: string) => void } | null = null;
  /* how new tracks start */
  opts: { loop: boolean; smooth: boolean; speed: number } = { loop: false, smooth: false, speed: TRACK_SPEED.dflt };
  private lastClick: { at: number; p: Pt } | null = null;
  private seq = 0;
  private subs = new Set<() => void>();
  constructor(private host: TrackHost) {}
  on(f: () => void) {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  }
  private changed() {
    for (const f of this.subs) f();
    this.host.redraw();
  }
  tracks() { return tracksHere(this.host.def()); }
  selected() { return this.tracks().find((t) => t.id === this.sel) ?? null; }
  select(id: string | null) {
    this.sel = id;
    this.changed();
  }
  /* a hazard's inspector asked for a track */
  begin(mode: 'pick' | 'draw', done: (id: string) => void) {
    this.pending = { mode, done };
    this.drawing = null;
    this.host.say(mode === 'pick' ? 'Click the track it should ride.' : 'Click to lay the path, Enter to finish.');
    this.changed();
  }
  cancel() {
    this.drawing = null;
    this.pending = null;
    this.drag = null;
    this.changed();
  }
  snap(p: Pt, e?: Mods): Pt {
    if (e?.altKey) return [Math.round(p[0] * 64) / 64, Math.round(p[1] * 64) / 64];
    return [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2];
  }
  /* the track whose line passes nearest p (within a few pixels), and the segment of its points nearest */
  near(p: Pt): Track | null {
    const tol = Math.max(0.25, 8 / this.host.scale());
    let best: Track | null = null, bd = tol;
    for (const t of this.tracks()) {
      const L = lineOf(t);
      for (let i = 1; i < L.length; i++) {
        const d = segDist(p, L[i - 1], L[i]);
        if (d < bd) { bd = d; best = t; }
      }
    }
    return best;
  }
  private pointAt(t: Track, p: Pt) {
    const tol = Math.max(0.2, 7 / this.host.scale());
    let bi = -1, bd = tol;
    t.pts.forEach((q, i) => { const d = dist(q, p); if (d < bd) { bd = d; bi = i; } });
    return bi;
  }
  private patch(id: string, f: (t: Track) => Track, group?: string) {
    const d = this.host.def();
    this.host.commit(withTracks(d, tracksHere(d).map((t) => (t.id === id ? f(t) : t))), group);
  }
  /* a rider's start, way or speed */
  setRider(ref: string, ch: { at?: number; rev?: boolean; spd?: number | null }, group?: string) {
    this.host.commit(setRider(this.host.def(), ref, ch), group ?? `rider-${ref}-${Object.keys(ch).join('')}`);
    this.changed();
  }
  /* "Spread evenly": every rider of a track spaced the same time apart round its cycle (a loop: each keeps its own way;
     there and back: the way is part of where it is in the cycle, the first one's way leading) */
  spread(id: string) {
    const d = this.host.def(), t = tracksHere(d).find((q) => q.id === id), rs = ridersOf(d, id);
    if (!t || rs.length < 2) return this.host.say('Spreading needs two riders on the track at least.', true);
    const spots = spreadRiders(rs.length, !!t.loop, rs[0].rev);
    let next = d;
    rs.forEach((r, i) => { next = setRider(next, r.ref, t.loop ? { at: spots[i].at } : { at: spots[i].at, rev: spots[i].rev }); });
    this.host.commit(next);
    this.host.say(`${rs.length} riders spread evenly.`);
    this.changed();
  }
  /* another saw on the track, in the middle of the biggest gap between the riders it has */
  addSaw(id: string) {
    const d = this.host.def(), t = tracksHere(d).find((q) => q.id === id);
    if (!t) return;
    const ats = ridersOf(d, id).map((r) => r.at).sort((a, b) => a - b);
    let at = 0;
    if (ats.length) {
      let gap = -1;
      ats.forEach((a, i) => {
        const b = i + 1 < ats.length ? ats[i + 1] : ats[0] + 1;
        if (b - a > gap) { gap = b - a; at = (a + (b - a) / 2) % 1; }
      });
    }
    const [x, y] = pathAt(resolveTrack(t, 0), at * resolveTrack(t, 0).len);
    const oid = newObjId((d.objects ?? []).map((o) => o.id));
    const params: Record<string, number | string> = { track: id };
    if (at) params.at = Math.round(at * 1000) / 1000;
    this.host.commit({ ...d, objects: [...(d.objects ?? []), { id: oid, kind: 'saw', x: Math.round(x * 64) / 64, y: Math.round(y * 64) / 64, angle: 0, params }] });
    this.changed();
  }
  /* the rider of the selected track whose start spot is under p */
  riderAtPoint(p: Pt): { t: Track; r: Rider } | null {
    const t = this.selected();
    if (!t) return null;
    const rt = resolveTrack(t, 0), tol = Math.max(0.25, 8 / this.host.scale());
    let best: Rider | null = null, bd = tol;
    for (const r of ridersOf(this.host.def(), t.id)) {
      const [x, y] = riderAt(rt, r.at, 0);
      const d = Math.hypot(x - p[0], y - p[1]);
      if (d < bd) { bd = d; best = r; }
    }
    return best ? { t, r: best } : null;
  }
  setOpt(id: string, ch: Partial<Track>) {
    this.patch(id, (t) => {
      const n: Track = { ...t, ...ch };
      for (const k of Object.keys(n) as (keyof Track)[]) if (n[k] === undefined || n[k] === false) delete n[k];
      if (n.speed === TRACK_SPEED.dflt) delete n.speed;
      return n;
    }, `track-${id}-${Object.keys(ch).join('')}`);
  }
  remove(id = this.sel) {
    if (!id) return;
    this.host.commit(dropTrack(this.host.def(), id));
    if (this.sel === id) this.sel = null;
    this.changed();
  }
  private finish(loop = this.opts.loop) {
    const pts = this.drawing;
    this.drawing = null;
    if (!pts || pts.length < 2) {
      this.changed();
      return this.host.say('A track needs two points at least.', true);
    }
    const d = this.host.def();
    const id = newObjId((d.tracks ?? []).map((t) => t.id));
    const t: Track = { id, pts };
    if (loop) t.loop = true;
    if (this.opts.smooth) t.smooth = true;
    if (this.opts.speed !== TRACK_SPEED.dflt) t.speed = this.opts.speed;
    this.host.commit(withTracks(d, [...tracksHere(d), t]));
    this.sel = id;
    const pend = this.pending;
    this.pending = null;
    if (pend?.mode === 'draw') pend.done(id);
    else this.host.say(`Track laid. Pick a saw, laser, platform or moving floor and choose it as its track.`);
    this.changed();
  }
  onDown(w: Pt, e: Mods) {
    const p = this.snap(w, e);
    const now = performance.now();
    const dbl = !!this.lastClick && now - this.lastClick.at < 350 && dist(this.lastClick.p, p) < 0.3;
    this.lastClick = { at: now, p };
    if (this.drawing) {
      if (e.button === 2) {
        this.drawing.pop();
        if (!this.drawing.length) this.drawing = null;
        return this.changed();
      }
      const pts = this.drawing;
      if (dbl && pts.length >= 2) return this.finish();
      if (pts.length >= 3 && dist(pts[0], p) < 0.3) return this.finish(true);
      if (pts.length && dist(pts[pts.length - 1], p) < 1e-6) return;
      if (pts.length >= TRACK_PTS) return this.host.say(`A track can have ${TRACK_PTS} points.`, true);
      pts.push(p);
      return this.changed();
    }
    if (this.pending?.mode === 'pick') {
      const t = this.near(w);
      if (!t) return this.host.say('Click a track (the dashed lines).', true);
      const pend = this.pending;
      this.pending = null;
      this.sel = t.id;
      pend.done(t.id);
      return this.changed();
    }
    /* a rider's start spot on the selected track: drag it along the path */
    const rd = e.button !== 2 ? this.riderAtPoint(w) : null;
    if (rd) {
      this.ride = { id: rd.t.id, ref: rd.r.ref, group: `rider-drag-${++this.seq}` };
      return this.changed();
    }
    const cur = this.selected();
    if (cur) {
      const i = this.pointAt(cur, w);
      if (i >= 0) {
        if (e.button === 2) {
          if (cur.pts.length <= 2) return this.host.say('A track needs two points at least.', true);
          this.patch(cur.id, (t) => ({ ...t, pts: t.pts.filter((_, k) => k !== i) }));
          return this.changed();
        }
        this.drag = { id: cur.id, i, group: `track-drag-${++this.seq}` };
        return this.changed();
      }
      /* Shift-click on the line: a point there */
      if (e.shiftKey && this.near(w)?.id === cur.id && cur.pts.length < TRACK_PTS) {
        let bi = 0, bd = Infinity;
        const n = cur.pts.length + (cur.loop ? 1 : 0);
        for (let k = 1; k < n; k++) {
          const d = segDist(w, cur.pts[k - 1], cur.pts[k % cur.pts.length]);
          if (d < bd) { bd = d; bi = k; }
        }
        this.patch(cur.id, (t) => ({ ...t, pts: [...t.pts.slice(0, bi), p, ...t.pts.slice(bi)] }));
        return this.changed();
      }
    }
    if (e.button === 2) return;
    const t = this.near(w);
    /* a press on a track's line picks it; a drag moves the whole track */
    if (t) {
      this.select(t.id);
      this.drag = { id: t.id, i: -1, group: `track-move-${++this.seq}`, start: p, base: t.pts.map((q) => [q[0], q[1]] as Pt) };
      return;
    }
    if (tracksHere(this.host.def()).length + (this.host.def().tracks ?? []).filter((q) => q.layer).length >= 48) return this.host.say('A map can have 48 tracks.', true);
    this.sel = null;
    this.drawing = [p];
    this.changed();
  }
  onMove(w: Pt, e: Mods) {
    this.hover = this.snap(w, e);
    if (this.ride) {
      const t = this.tracks().find((q) => q.id === this.ride!.id);
      if (t) {
        const at = shareAt(resolveTrack(t, 0), w);
        this.host.commit(setRider(this.host.def(), this.ride.ref, { at }), this.ride.group);
      }
      return this.host.redraw();
    }
    if (this.drag) {
      const { id, i, group, start, base } = this.drag;
      const p = this.hover;
      if (i < 0 && start && base) {
        const dx = p[0] - start[0], dy = p[1] - start[1];
        if (dx || dy) this.patch(id, (t) => ({ ...t, pts: base.map((q): Pt => [q[0] + dx, q[1] + dy]) }), group);
      } else this.patch(id, (t) => ({ ...t, pts: t.pts.map((q, k) => (k === i ? p : q)) }), group);
    }
    this.host.redraw();
  }
  onUp() {
    if (this.ride) {
      this.ride = null;
      this.changed();
    }
    if (this.drag) {
      this.drag = null;
      this.changed();
    }
  }
  /* true when it used the key */
  onKey(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.drawing) {
      this.finish();
      return true;
    }
    if (e.key === 'Escape') {
      if (this.drawing || this.pending) {
        this.cancel();
        return true;
      }
      if (this.sel) {
        this.select(null);
        return true;
      }
      return false;
    }
    if (e.key === 'Backspace' && this.drawing) {
      this.drawing.pop();
      if (!this.drawing.length) this.drawing = null;
      this.changed();
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel) {
      this.remove();
      return true;
    }
    return false;
  }
}

/* ---------- on the map ---------- */
/* Every track as a faint dashed line with an arrow its way (the Track tool: brighter, with its points, the one being
   laid, and where its riders start). */
export function drawTrackOverlay(g: CanvasRenderingContext2D, px: number, def: MapDef, tool: TrackTool | null) {
  const list = tracksHere(def);
  if (!list.length && !tool?.drawing) return;
  const lw = Math.max(0.03, 1.5 * px);
  g.save();
  g.lineWidth = lw * (tool ? 1.6 : 1);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const t of list) {
    const sel = tool?.sel === t.id;
    const L = lineOf(t);
    const col = sel ? '255,210,63' : '120,230,255';
    g.strokeStyle = `rgba(${col},${tool ? (sel ? 0.95 : 0.6) : 0.35})`;
    g.setLineDash([lw * 4, lw * 3]);
    g.beginPath();
    L.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    g.setLineDash([]);
    /* an arrow halfway along, its way */
    const r = resolveTrack(t, 0);
    if (r.len > 0.5) {
      const [ax, ay] = pathAt(r, r.len * 0.5), [bx, by] = pathAt(r, r.len * 0.5 + 0.05);
      const a = Math.atan2(by - ay, bx - ax), s = Math.max(0.18, 7 * px);
      g.fillStyle = g.strokeStyle;
      g.beginPath();
      g.moveTo(ax + Math.cos(a) * s, ay + Math.sin(a) * s);
      g.lineTo(ax + Math.cos(a + 2.5) * s, ay + Math.sin(a + 2.5) * s);
      g.lineTo(ax + Math.cos(a - 2.5) * s, ay + Math.sin(a - 2.5) * s);
      g.closePath();
      g.fill();
      if (!t.loop) {
        /* there and back: a second arrow the other way */
        const [cx, cy] = pathAt(r, r.len * 0.5 - 0.6);
        g.beginPath();
        g.moveTo(cx - Math.cos(a) * s, cy - Math.sin(a) * s);
        g.lineTo(cx - Math.cos(a + 2.5) * s, cy - Math.sin(a + 2.5) * s);
        g.lineTo(cx - Math.cos(a - 2.5) * s, cy - Math.sin(a - 2.5) * s);
        g.closePath();
        g.globalAlpha = 0.6;
        g.fill();
        g.globalAlpha = 1;
      }
    }
    /* its first point: a ring (a button wired to that cell starts and stops it) */
    g.strokeStyle = `rgba(${col},${tool ? 0.95 : 0.5})`;
    g.beginPath();
    g.arc(t.pts[0][0], t.pts[0][1], Math.max(0.1, 5 * px), 0, Math.PI * 2);
    g.stroke();
    if (tool) {
      for (const q of t.pts) {
        const s = Math.max(0.08, (sel ? 4.5 : 3) * px);
        g.fillStyle = sel ? '#ffffff' : `rgba(${col},0.8)`;
        g.strokeStyle = '#0b1020';
        g.fillRect(q[0] - s, q[1] - s, s * 2, s * 2);
        g.strokeRect(q[0] - s, q[1] - s, s * 2, s * 2);
      }
    }
    /* where each rider starts, and its way: a dot with an arrow (bright on the selected track in the Track tool) */
    const ridersHere = ridersOf(def, t.id);
    ridersHere.forEach((rd) => {
      const [x, y] = riderAt(r, rd.at, 0, undefined, rd.rev, rd.spd);
      const [ux, uy] = riderWay(r, rd.at, 0, undefined, rd.rev, rd.spd);
      const bright = tool ? sel : false, s = Math.max(0.14, (bright ? 6 : 4.5) * px);
      g.globalAlpha = tool ? (sel ? 1 : 0.7) : 0.55;
      g.fillStyle = '#ff6b6b';
      g.strokeStyle = '#0b1020';
      g.lineWidth = Math.max(0.02, px);
      g.beginPath();
      g.arc(x, y, s * 0.75, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      const tx = x + ux * s * 2.4, ty = y + uy * s * 2.4;
      g.beginPath();
      g.moveTo(tx, ty);
      g.lineTo(x + ux * s * 1.1 - uy * s * 0.8, y + uy * s * 1.1 + ux * s * 0.8);
      g.lineTo(x + ux * s * 1.1 + uy * s * 0.8, y + uy * s * 1.1 - ux * s * 0.8);
      g.closePath();
      g.fill();
      g.stroke();
      g.globalAlpha = 1;
    });
    g.lineWidth = lw * (tool ? 1.6 : 1);
  }
  /* the track being laid, out to the cursor */
  const dr = tool?.drawing;
  if (dr?.length) {
    const pts = tool!.hover ? [...dr, tool!.hover] : dr;
    g.strokeStyle = '#f2f6ff';
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    for (const q of dr) {
      const s = Math.max(0.08, 4 * px);
      g.fillStyle = '#ffd23f';
      g.fillRect(q[0] - s, q[1] - s, s * 2, s * 2);
    }
    if (dr.length >= 3 && tool!.hover && dist(dr[0], tool!.hover) < 0.3) {
      g.strokeStyle = '#7ce38b';
      g.beginPath();
      g.arc(dr[0][0], dr[0][1], Math.max(0.16, 8 * px), 0, Math.PI * 2);
      g.stroke();
    }
  } else if (tool && tool.hover && !tool.drag && !tool.pending) {
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.beginPath();
    g.arc(tool.hover[0], tool.hover[1], Math.max(0.06, 3 * px), 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/* ---------- the panel ---------- */
/* hover tips (editorTips.tsx) */
const TIP_PINGPONG = 'Riders go to the last point and come back the same way.';
const TIP_LOOP = 'Riders go round and round, the last point joined back to the first.';
const TIP_CURVED = 'Rounds the path into a smooth curve through its points. Off: straight lines between them.';
export function TrackPanel({ tool, def }: { tool: TrackTool; def: MapDef }) {
  const [, force] = useState(0);
  useEffect(() => tool.on(() => force((n) => n + 1)), [tool]);
  const list = tracksHere(def);
  const one = list.find((t) => t.id === tool.sel) ?? null;
  const buttons = one ? (def.links ?? []).filter((l) => l.targets.some((c) => !c[2] && c[0] === Math.floor(one.pts[0][0]) && c[1] === Math.floor(one.pts[0][1]))).length : 0;
  const riders = one ? ridersOf(def, one.id) : [];
  const speedRow = (v: number, set: (n: number) => void) => (
    <div className="seg cad-seg" role="group" aria-label="Speed">
      {TRACK_SPEEDS.map((n) => <button key={n} className={v === n ? 'on' : ''} data-tip={`Riders move ${n} ${n === 1 ? 'tile' : 'tiles'} a second along it.${n === TRACK_SPEED.dflt ? ' The default.' : ''}`} onClick={() => set(n)}>{n}</button>)}
      <span className="muted small">tiles/s</span>
    </div>
  );
  return (
    <div className="cad-panel obj-panel" role="dialog" aria-label="Tracks" data-testid="track-panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="cad-head">
        <FoldBtn />
        <b>Tracks</b>
        <p className="muted small cad-hint">
          {tool.pending?.mode === 'pick' ? 'Click the track it should ride. Esc stops.'
            : tool.drawing ? 'Click to add points, Enter or double-click to finish, click the first point for a loop. Backspace: back one. Esc stops.'
              : tool.pending?.mode === 'draw' ? 'Click to lay the path. It rides it when you finish.'
                : 'Click to lay a track (snaps to half tiles; Alt: anywhere). Click a track to edit it.'}
        </p>
      </div>
      {!one && (
        <div className="cad-sec">
          <div className="cad-sec-h"><b>New tracks</b></div>
          <div className="seg cad-seg" role="group" aria-label="Runs">
            <button className={!tool.opts.loop ? 'on' : ''} data-tip={TIP_PINGPONG} onClick={() => { tool.opts.loop = false; force((n) => n + 1); }}>There and back</button>
            <button className={tool.opts.loop ? 'on' : ''} data-tip={TIP_LOOP} onClick={() => { tool.opts.loop = true; force((n) => n + 1); }}>Loop</button>
          </div>
          <label className="small cad-check" data-tip={TIP_CURVED}><input type="checkbox" checked={tool.opts.smooth} onChange={(e) => { tool.opts.smooth = e.target.checked; force((n) => n + 1); }} /> Curved</label>
          {speedRow(tool.opts.speed, (n) => { tool.opts.speed = n; force((k) => k + 1); })}
        </div>
      )}
      {one && (
        <div className="cad-sec" data-testid="track-selected">
          <div className="cad-sec-h"><b>{trackLabel(one, list.indexOf(one))}</b><span className="muted small">{one.pts.length} points</span></div>
          <div className="seg cad-seg" role="group" aria-label="Runs">
            <button className={!one.loop ? 'on' : ''} data-tip={TIP_PINGPONG} onClick={() => tool.setOpt(one.id, { loop: undefined })}>There and back</button>
            <button className={one.loop ? 'on' : ''} data-tip={TIP_LOOP} onClick={() => tool.setOpt(one.id, { loop: true })}>Loop</button>
          </div>
          <label className="small cad-check" data-tip={TIP_CURVED}><input type="checkbox" checked={!!one.smooth} onChange={(e) => tool.setOpt(one.id, { smooth: e.target.checked || undefined })} /> Curved</label>
          {speedRow(one.speed ?? TRACK_SPEED.dflt, (n) => tool.setOpt(one.id, { speed: n }))}
          <div className="cad-sec-h"><b>Button</b><span className="muted small">{buttons ? `${buttons} linked` : 'None: always runs'}</span></div>
          {buttons > 0 ? (
            <div className="seg cad-seg" role="group" aria-label="Button">
              <button className={one.wire !== 'stop' ? 'on' : ''} data-tip="Its riders move only while a ball holds the button down." onClick={() => tool.setOpt(one.id, { wire: undefined })}>Runs while held</button>
              <button className={one.wire === 'stop' ? 'on' : ''} data-tip="Its riders move all the time and stop while a ball holds the button down." onClick={() => tool.setOpt(one.id, { wire: 'stop' })}>Stops while held</button>
            </div>
          ) : <p className="muted small cad-empty">Wire a button to its first point (the ring) to start and stop it.</p>}
          <div className="cad-sec-h"><b>Riding it</b><span className="muted small">{riders.length ? 'drag the red dots along it' : ''}</span></div>
          {riders.length ? (
            <div data-testid="track-riders" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {riders.map((r) => (
                <div key={r.ref} className="track-rider" data-testid="track-rider" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '4px 0', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                  <span className="small" style={{ flexBasis: '100%', color: 'var(--ink)' }}>{r.name}</span>
                  <label className="small" data-tip="Where it starts along the track: 0% at the first point, 50% halfway. Dragging its red dot does the same." style={{ display: 'flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' }}>
                    Start <input type="number" min={0} max={100} step={1} value={Math.round(r.at * 100)} style={{ width: 62 }} aria-label="Starts at percent"
                      onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) tool.setRider(r.ref, { at: v / 100 }); }} />%
                  </label>
                  <button className="btn sm" data-tip={r.rev ? 'Starts off backward, toward the first point. Click for forward.' : 'Starts off forward, away from the first point. Click for backward.'} aria-label="Direction" onClick={() => tool.setRider(r.ref, { rev: !r.rev })}>{r.rev ? '← Back' : 'Forward →'}</button>
                  <select className="small" aria-label="Speed" data-tip="Its own speed in tiles a second, or the track's speed." style={{ width: 'auto', flex: '0 0 auto', minWidth: 0, padding: '2px 24px 2px 6px' }} value={r.spd ?? ''} onChange={(e) => tool.setRider(r.ref, { spd: e.target.value === '' ? null : Number(e.target.value) })}>
                    <option value="">Track speed</option>
                    {TRACK_SPEEDS.map((n) => <option key={n} value={n}>{n} tiles/s</option>)}
                  </select>
                </div>
              ))}
            </div>
          ) : <p className="muted small cad-empty">Nothing yet. Add a saw, or pick a laser, platform or moving floor and choose this track.</p>}
          <div className="cad-row">
            <button className="btn sm" onClick={() => tool.addSaw(one.id)} data-testid="track-add-saw" data-tip="Puts a saw blade on this track, in the biggest gap between what already rides it.">Add a saw</button>
            <button className="btn sm" onClick={() => tool.spread(one.id)} disabled={riders.length < 2} data-testid="track-spread" data-tip="Spaces everything riding this track out evenly along it. Needs two riders.">Spread evenly</button>
          </div>
          <div className="cad-row">
            <button className="btn sm" onClick={() => tool.remove(one.id)} data-tip="Removes this track; what rode it stops riding · Delete">Delete track</button>
          </div>
        </div>
      )}
      <div className="cad-sec">
        <div className="cad-sec-h"><b>On this layer</b><span className="muted small">{list.length}</span></div>
        {list.length ? (
          <ul className="cad-list" aria-label="Tracks">
            {list.map((t, i) => (
              <li key={t.id} className={`cad-li${tool.sel === t.id ? ' on' : ''}`} onClick={() => tool.select(t.id)}>
                <span className="cad-li-name">{trackLabel(t, i)}</span>
                <span className="muted small">{ridersOf(def, t.id).length} riding</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted small cad-empty">None yet.</p>}
      </div>
    </div>
  );
}

/* the tool's icon: a dashed path between two dots */
export function ITrack({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
      <path d="M5 18c3-7 6 1 9-6s4-6 5-6" strokeDasharray="2.5 2.5" />
      <circle cx="5" cy="18" r="2" fill="currentColor" stroke="none" />
      <circle cx="19" cy="6" r="2" fill="currentColor" stroke="none" />
    </svg>
  );
}
