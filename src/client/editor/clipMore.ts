/* What a tile selection carries besides tiles, links and wall pieces (ops.ts Clip.more), so a copy holds everything
   in the area and pastes into any map (editor/docs.ts, several maps at once):
   per-cell settings (wall material, rest times, powerup picks and turns, button holds, spawn sizes, exit weights),
   free objects, tracks, contraptions, mode marks, terrain heights, map art and drawn walls.
   Everything is relative to the clip's top-left corner. Pasting gives every object, track, contraption and art layer a
   fresh id, and links inside the clip follow (a portal object's partner, a rider's track, a gear's motor), so nothing
   collides with the map it lands in. Links to things outside the clip are dropped, as a tile copy drops them. */
import type { MapDef } from '../../shared/map';
import { OBJ, OBJ_MAX, cleanObject, newObjId, type MapObject } from '../../shared/objects';
import { CT, CT_MAX, bodyOf, cleanContraption, mirrorCt, newCtId, type Contraption } from '../../shared/simData/contraptions';
import { TRACK_MAX, cleanTracks, type Track } from '../../shared/movers';
import { MARKS_MAX, cleanMarks, type ModeMark } from '../../shared/minis/marks';
import { ART_ITEMS_MAX, ART_LAYERS_MAX, cleanArt, itemBounds, moveItem, newArtId, q as artQ, setScale, turnItem, type ArtItem, type ArtLayer } from '../../shared/mapArt';
import { mapCmds, nodeBox, transformNode, type Affine, type CadNode, type PathCmd } from '../../shared/cad';
import { DRAWN_MAX, cleanDrawn } from '../../shared/wallShapes';
import { cleanTerrain } from '../../shared/terrain';
import type { Carry } from './carry';

type P = [number, number];
type Turn = 'cw' | 'ccw' | 'fx' | 'fy';
type Sym = 'none' | 'mirror' | 'rotate';

/* per-cell records the tile clip doesn't already carry (ops.ts PIECE_FIELDS and shapeOps.ts ClipWalls do the rest) */
export const MORE_CELL_FIELDS = ['wallMat', 'tileRest', 'puPick', 'puRotate', 'buttonHold', 'spawnOpts'] as const;
type MoreCellField = (typeof MORE_CELL_FIELDS)[number];

interface ArtGroup { layer: Omit<ArtLayer, 'items'>; items: ArtItem[] }
export interface ClipMore {
  cells?: { f: MoreCellField; p: P; v: unknown }[];
  weights?: { a: P; b: P; v: number }[];
  objects?: MapObject[];
  tracks?: Track[];
  cts?: Contraption[];
  marks?: ModeMark[];
  /* corner heights over the clip: (h + 1) rows of (w + 1) level characters */
  terrain?: string[];
  art?: ArtGroup[];
  drawn?: CadNode[];
}

const cellKey = (x: number, y: number) => `${x},${y}`;
const PLAIN = /^(\d+),(\d+)$/;
const angN = (a: number) => Math.round(((a % 360) + 360) % 360 * 1000) / 1000;
const r64 = (v: number) => Math.round(v * 64) / 64;
const isEmpty = (m: ClipMore) => !Object.values(m).some((v) => Array.isArray(v) && v.length);

/* ---------- lifting ---------- */

/* What lies inside `r` (a box on the view's ground; `inside` says which cells count when only some are picked).
   `floor`: the layer the view shows (map art keeps its real floor). `rest`: the map without them (a cut). */
/* `carry` (editor/carry.ts carryIn): which off-grid things the selection holds (whatever touches a picked cell); without
   it, the old rule (each one's anchor inside the box) */
export function liftMore(def: MapDef, r: { x: number; y: number; w: number; h: number }, inside: (p: P) => boolean, floor = 0, carry?: Carry | null): { more?: ClipMore; rest: Partial<MapDef> } {
  const has = carry !== undefined;
  const m: ClipMore = {};
  const rest: Partial<MapDef> = {};
  const rel = (x: number, y: number): P => [x - r.x, y - r.y];
  const ptIn = (x: number, y: number) => inside([Math.floor(x), Math.floor(y)]);
  const boxIn = (x0: number, y0: number, x1: number, y1: number, pad = 0.02) => x0 >= r.x - pad && y0 >= r.y - pad && x1 <= r.x + r.w + pad && y1 <= r.y + r.h + pad;

  for (const f of MORE_CELL_FIELDS) {
    const rec = def[f] as Record<string, unknown> | undefined;
    if (!rec) continue;
    const keep: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      const mm = PLAIN.exec(k);
      if (mm && inside([+mm[1], +mm[2]])) (m.cells ??= []).push({ f, p: rel(+mm[1], +mm[2]), v: JSON.parse(JSON.stringify(v)) });
      else keep[k] = v;
    }
    (rest as Record<string, unknown>)[f] = Object.keys(keep).length ? keep : undefined;
  }
  if (def.oneWayWeight) {
    for (const [k, v] of Object.entries(def.oneWayWeight)) {
      const [a, b] = k.split('>');
      const ma = PLAIN.exec(a ?? ''), mb = PLAIN.exec(b ?? '');
      if (ma && mb && inside([+ma[1], +ma[2]]) && inside([+mb[1], +mb[2]])) (m.weights ??= []).push({ a: rel(+ma[1], +ma[2]), b: rel(+mb[1], +mb[2]), v });
    }
  }
  if (def.objects?.length) {
    const keep: MapObject[] = [];
    for (const o of def.objects) {
      if (has ? !!carry?.objs.includes(o.id) : !o.layer && ptIn(o.x, o.y)) (m.objects ??= []).push({ ...JSON.parse(JSON.stringify(o)), x: r64(o.x - r.x), y: r64(o.y - r.y) });
      else keep.push(o);
    }
    rest.objects = keep.length ? keep : undefined;
  }
  if (def.tracks?.length) {
    const keep: Track[] = [];
    for (const t of def.tracks) {
      const all = has ? !!carry?.tracks.includes(t.id) : !t.layer && t.pts.every(([x, y]) => boxIn(x, y, x, y)) && ptIn(t.pts[0][0], t.pts[0][1]);
      if (all) (m.tracks ??= []).push({ ...t, pts: t.pts.map(([x, y]) => [r64(x - r.x), r64(y - r.y)] as [number, number]) });
      else keep.push(t);
    }
    rest.tracks = keep.length ? keep : undefined;
  }
  if (def.contraptions?.length) {
    const keep: Contraption[] = [];
    for (const c of def.contraptions) {
      const ok = has ? !!carry?.cts.includes(c.id) : !c.layer && ptIn(c.x, c.y) && (c.ex === undefined || boxIn(c.ex, c.ey ?? c.y, c.ex, c.ey ?? c.y));
      if (!ok) { keep.push(c); continue; }
      const n: Contraption = { ...JSON.parse(JSON.stringify(c)), x: r64(c.x - r.x), y: r64(c.y - r.y) };
      if (c.ex !== undefined) { n.ex = r64(c.ex - r.x); n.ey = r64((c.ey ?? c.y) - r.y); }
      if (c.wire) {
        if (inside([c.wire[0], c.wire[1]])) n.wire = rel(c.wire[0], c.wire[1]);
        else { delete n.wire; delete n.act; }
      }
      (m.cts ??= []).push(n);
    }
    rest.contraptions = keep.length ? keep : undefined;
  }
  if (def.marks?.length) {
    const keep: ModeMark[] = [];
    for (const [i, k] of def.marks.entries()) {
      if (has ? !!carry?.marks.includes(i) : ptIn(k.x, k.y)) (m.marks ??= []).push({ ...k, x: Math.round((k.x - r.x) * 100) / 100, y: Math.round((k.y - r.y) * 100) / 100 });
      else keep.push(k);
    }
    rest.marks = keep.length ? keep : undefined;
  }
  /* (terrain: copied, never cut; the ground under a cut stays as it was) */
  if (def.terrain?.length && !def.layers?.length) {
    const rows: string[] = [];
    let any = false;
    for (let y = r.y; y <= r.y + r.h; y++) {
      let s = '';
      for (let x = r.x; x <= r.x + r.w; x++) {
        const ch = def.terrain[y]?.[x] ?? '0';
        if (ch !== '0') any = true;
        s += ch;
      }
      rows.push(s);
    }
    if (any) m.terrain = rows;
  }
  if (def.art?.layers.length) {
    const layers: ArtLayer[] = [];
    for (const L of def.art.layers) {
      if ((L.fl ?? 0) !== floor) { layers.push(L); continue; }
      const take: ArtItem[] = [], keep: ArtItem[] = [];
      for (const [i, it] of L.items.entries()) {
        const b = itemBounds(it, false);
        if (has ? !!carry?.art.some((a) => a.layer === L.id && a.i === i) : boxIn(b.x0, b.y0, b.x1, b.y1, 0.1) && ptIn((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)) take.push(moveItem(it, -r.x, -r.y));
        else keep.push(it);
      }
      if (take.length) {
        const { items: _items, ...meta } = L;
        (m.art ??= []).push({ layer: JSON.parse(JSON.stringify(meta)), items: JSON.parse(JSON.stringify(take)) });
      }
      layers.push(take.length ? { ...L, items: keep } : L);
    }
    if (m.art) rest.art = { ...def.art, layers };
  }
  if (def.drawn?.length) {
    const ctx = { w: Math.max(0, ...def.tiles.map((s) => s.length)), h: def.tiles.length };
    const keep: CadNode[] = [];
    for (const [i, n] of def.drawn.entries()) {
      const b = nodeBox(n, ctx);
      if (has ? !!carry?.drawn.includes(i) : b && boxIn(b.x0, b.y0, b.x1, b.y1) && ptIn((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2)) (m.drawn ??= []).push(transformNode(n, [1, 0, 0, 1, -r.x, -r.y]));
      else keep.push(n);
    }
    if (m.drawn) rest.drawn = keep.length ? keep : undefined;
  }
  if (isEmpty(m)) return { rest: {} };
  return { more: m, rest };
}

/* ---------- turning and flipping with the clip (W, H: its size before) ---------- */

export function turnMore(m: ClipMore, t: Turn, W: number, H: number): ClipMore {
  /* points (continuous), cells and corners */
  const pt = (x: number, y: number): P => (t === 'cw' ? [H - y, x] : t === 'ccw' ? [y, W - x] : t === 'fx' ? [W - x, y] : [x, H - y]);
  const cell = (p: P): P => (t === 'cw' ? [H - 1 - p[1], p[0]] : t === 'ccw' ? [p[1], W - 1 - p[0]] : t === 'fx' ? [W - 1 - p[0], p[1]] : [p[0], H - 1 - p[1]]);
  const flip = t === 'fx' || t === 'fy';
  const ang = (a: number) => angN(t === 'cw' ? a + 90 : t === 'ccw' ? a - 90 : t === 'fx' ? 180 - a : -a);
  const out: ClipMore = {};
  if (m.cells) out.cells = m.cells.map((c) => ({ ...c, p: cell(c.p) }));
  if (m.weights) out.weights = m.weights.map((w) => ({ ...w, a: cell(w.a), b: cell(w.b) }));
  if (m.objects) out.objects = m.objects.map((o) => turnObj(o, pt, ang, flip));
  if (m.tracks) out.tracks = m.tracks.map((tr) => ({ ...tr, pts: tr.pts.map(([x, y]) => pt(x, y)) }));
  /* (a mirror writes out the body it had by default: left out again, so two flips give back the same map) */
  const plain = (c: Contraption, n: Contraption): Contraption => {
    if (c.body !== undefined || JSON.stringify(n.body) !== JSON.stringify(bodyOf(c))) return n;
    const { body: _b, ...rest } = n;
    return rest as Contraption;
  };
  if (m.cts) out.cts = m.cts.map((c) => {
    if (t === 'fx') return plain(c, mirrorCt(c, W, H, 'mirror'));
    if (t === 'fy') return plain(c, mirrorCt(mirrorCt(c, W, H, 'mirror'), W, H, 'rotate'));
    const [x, y] = pt(c.x, c.y);
    const n: Contraption = { ...c, x, y, angle: ang(c.angle) };
    if (c.ex !== undefined) [n.ex, n.ey] = pt(c.ex, c.ey ?? c.y);
    if (c.wire) n.wire = cell(c.wire);
    return n;
  });
  /* (to the hundredth, as a lift takes them, so turning doesn't add float noise) */
  if (m.marks) out.marks = m.marks.map((k) => {
    const [x, y] = pt(k.x, k.y);
    const n: ModeMark = { ...k, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
    /* a goal box (x, y its middle) turns on its side: its width and height swap */
    if ((t === 'cw' || t === 'ccw') && (k.w !== undefined || k.h !== undefined)) {
      delete n.w;
      delete n.h;
      if ((k.h ?? 1) !== 1) n.w = k.h;
      if ((k.w ?? 1) !== 1) n.h = k.w;
    }
    return n;
  });
  if (m.terrain) {
    /* (W + 1) × (H + 1) corners */
    const nw = t === 'cw' || t === 'ccw' ? H : W, nh = t === 'cw' || t === 'ccw' ? W : H;
    const g: string[][] = Array.from({ length: nh + 1 }, () => new Array(nw + 1).fill('0'));
    for (let y = 0; y <= H; y++) for (let x = 0; x <= W; x++) {
      const [nx, ny] = pt(x, y);
      if (g[ny]) g[ny][nx] = m.terrain[y]?.[x] ?? '0';
    }
    out.terrain = g.map((r) => r.join(''));
  }
  if (m.art) out.art = m.art.map((gr) => ({ layer: gr.layer, items: gr.items.map((it) => turnArt(it, t, W, H)) }));
  if (m.drawn) {
    const a: Affine = t === 'cw' ? [0, 1, -1, 0, H, 0] : t === 'ccw' ? [0, -1, 1, 0, 0, W] : t === 'fx' ? [-1, 0, 0, 1, W, 0] : [1, 0, 0, -1, 0, H];
    out.drawn = m.drawn.map((n) => transformNode(n, a));
  }
  return out;
}
function turnObj(o: MapObject, pt: (x: number, y: number) => P, ang: (a: number) => number, flip: boolean): MapObject {
  const [x, y] = pt(o.x, o.y);
  const n: MapObject = { ...o, x: r64(x), y: r64(y) };
  if (OBJ[o.kind]?.turn) n.angle = ang(o.angle);
  if (flip && o.params) {
    /* a mirror: drawn paths (in the object's own frame) flip across its axis, sided kinds swap sides */
    const p = { ...o.params };
    if (Array.isArray(p.path)) p.path = mapCmds(p.path as PathCmd[], ([a, b]) => [a, -b], true) as never;
    if (o.kind === 'kicker') { if (p.flip) delete p.flip; else p.flip = true; }
    if (o.kind === 'band' && typeof p.side === 'number') p.side = -p.side;
    if (Object.keys(p).length) n.params = p;
    else delete n.params;
  } else if (flip && o.kind === 'kicker') n.params = { flip: true };
  return n;
}
function turnArt(it: ArtItem, t: Turn, W: number, H: number): ArtItem {
  if (t === 'cw') return moveItem(turnItem(it, 0, 0, 90), H, 0);
  if (t === 'ccw') return moveItem(turnItem(it, 0, 0, -90), 0, W);
  const n: ArtItem = { ...it };
  const r = it.r ? angN(-it.r) : 0;
  if (r) n.r = Math.round(r) % 360;
  else delete n.r;
  if (t === 'fx') { n.x = artQ(W) - it.x; setScale(n, -(it.sx ?? 1), it.sy ?? 1); }
  else { n.y = artQ(H) - it.y; setScale(n, it.sx ?? 1, -(it.sy ?? 1)); }
  return n;
}

/* ---------- fresh ids ---------- */

/* The clip's objects, tracks and contraptions with ids the map doesn't have, links inside the clip following; also the
   track renames, for riders kept in the tile settings (traps). */
export function freshIds(m: ClipMore, def: MapDef): { more: ClipMore; tracks: Map<string, string> } {
  const takenO = new Set((def.objects ?? []).map((o) => o.id));
  const takenT = new Set((def.tracks ?? []).map((t) => t.id));
  const takenC = new Set((def.contraptions ?? []).map((c) => c.id));
  const oMap = new Map<string, string>(), tMap = new Map<string, string>(), cMap = new Map<string, string>();
  for (const o of m.objects ?? []) { const id = newObjId(takenO); takenO.add(id); oMap.set(o.id, id); }
  for (const t of m.tracks ?? []) {
    let id = '';
    do id = 't' + Math.random().toString(36).slice(2, 8); while (takenT.has(id));
    takenT.add(id);
    tMap.set(t.id, id);
  }
  for (const c of m.cts ?? []) { const id = newCtId(takenC); takenC.add(id); cMap.set(c.id, id); }
  const out: ClipMore = { ...m };
  if (m.objects) out.objects = m.objects.map((o) => {
    const n: MapObject = { ...o, id: oMap.get(o.id)! };
    if (o.params) {
      const p = { ...o.params };
      if (typeof p.to === 'string') { const to = oMap.get(p.to); if (to) p.to = to; else delete p.to; }
      if (typeof p.track === 'string') { const tr = tMap.get(p.track); if (tr) p.track = tr; else { delete p.track; delete p.at; } }
      n.params = Object.keys(p).length ? p : undefined;
      if (!n.params) delete n.params;
    }
    return n;
  });
  if (m.tracks) out.tracks = m.tracks.map((t) => ({ ...t, id: tMap.get(t.id)! }));
  if (m.cts) out.cts = m.cts.map((c) => {
    const n: Contraption = { ...c, id: cMap.get(c.id)! };
    if (c.gear) { const g = cMap.get(c.gear); if (g) n.gear = g; else { delete n.gear; delete n.ratio; } }
    return n;
  });
  return { more: out, tracks: tMap };
}

/* ---------- placing ---------- */

/* The clip's extras put down with its corner at (ox, oy) (ids already fresh: freshIds). With symmetry on, free
   objects, contraptions and mode marks get their mirrored copy too, as tiles do. `floor`: the layer the view shows,
   for map art. Things past the map's edge or its limits are left out; `skipped` says what and why. */
export function placeMore(def: MapDef, m: ClipMore, ox: number, oy: number, sym: Sym = 'none', floor = 0): { def: MapDef; skipped: string[] } {
  const mw = Math.max(0, ...def.tiles.map((r) => r.length)), mh = def.tiles.length;
  const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x <= mw && y <= mh;
  const cellIn = (x: number, y: number) => x >= 0 && y >= 0 && x < mw && y < mh;
  const skipped: string[] = [];
  const out: MapDef = { ...def };
  const mirror = (x: number, y: number): P | null => (sym === 'mirror' ? [mw - x, y] : sym === 'rotate' ? [mw - x, mh - y] : null);
  if (m.cells) {
    for (const f of MORE_CELL_FIELDS) {
      const add = m.cells.filter((c) => c.f === f);
      if (!add.length) continue;
      const rec: Record<string, unknown> = { ...((def[f] as Record<string, unknown> | undefined) ?? {}) };
      for (const c of add) {
        const x = ox + c.p[0], y = oy + c.p[1];
        if (cellIn(x, y)) rec[cellKey(x, y)] = c.v;
      }
      (out as unknown as Record<string, unknown>)[f] = Object.keys(rec).length ? rec : undefined;
    }
  }
  if (m.weights?.length) {
    const rec = { ...(def.oneWayWeight ?? {}) };
    for (const w of m.weights) {
      const a: P = [ox + w.a[0], oy + w.a[1]], b: P = [ox + w.b[0], oy + w.b[1]];
      if (cellIn(a[0], a[1]) && cellIn(b[0], b[1])) rec[`${cellKey(a[0], a[1])}>${cellKey(b[0], b[1])}`] = w.v;
    }
    out.oneWayWeight = Object.keys(rec).length ? rec : undefined;
  }
  if (m.objects?.length) {
    const list = [...(def.objects ?? [])];
    const taken = new Set(list.map((o) => o.id));
    let over = 0;
    for (const o of m.objects) {
      const n = { ...o, x: r64(o.x + ox), y: r64(o.y + oy) };
      if (!inMap(n.x, n.y)) continue;
      if (list.length >= OBJ_MAX) { over++; continue; }
      list.push(n);
      const mp = mirror(n.x, n.y);
      if (mp && (Math.abs(mp[0] - n.x) > 0.01 || Math.abs(mp[1] - n.y) > 0.01) && list.length < OBJ_MAX) {
        const id = newObjId(taken);
        taken.add(id);
        const ang = sym === 'mirror' ? 180 - n.angle : n.angle + 180;
        const c: MapObject = { ...n, id, x: r64(mp[0]), y: r64(mp[1]), angle: OBJ[n.kind]?.turn ? angN(ang) : n.angle };
        /* (a mirrored portal pairs with nothing yet) */
        if (c.params?.to) { const p = { ...c.params }; delete p.to; c.params = Object.keys(p).length ? p : undefined; if (!c.params) delete c.params; }
        list.push(c);
      }
    }
    if (over) skipped.push(`${over} free object${over === 1 ? '' : 's'} (${OBJ_MAX} at most)`);
    out.objects = list.length ? list : undefined;
  }
  if (m.tracks?.length) {
    const list = [...(def.tracks ?? [])];
    let over = 0;
    for (const t of m.tracks) {
      const pts = t.pts.map(([x, y]) => [r64(x + ox), r64(y + oy)] as [number, number]);
      if (!pts.every(([x, y]) => inMap(x, y))) continue;
      if (list.length >= TRACK_MAX) { over++; continue; }
      const n: Track = { ...t, pts };
      delete n.layer;
      list.push(n);
    }
    if (over) skipped.push(`${over} track${over === 1 ? '' : 's'} (${TRACK_MAX} at most)`);
    out.tracks = list.length ? list : undefined;
  }
  if (m.cts?.length) {
    const list = [...(def.contraptions ?? [])];
    const taken = new Set(list.map((c) => c.id));
    let over = 0;
    for (const c of m.cts) {
      const n: Contraption = { ...c, x: r64(c.x + ox), y: r64(c.y + oy) };
      delete n.layer;
      if (c.ex !== undefined) { n.ex = r64(c.ex + ox); n.ey = r64((c.ey ?? c.y) + oy); }
      if (c.wire) n.wire = [c.wire[0] + ox, c.wire[1] + oy];
      if (!inMap(n.x, n.y) || (n.ex !== undefined && !inMap(n.ex, n.ey ?? n.y))) continue;
      if (n.wire && !cellIn(n.wire[0], n.wire[1])) { delete n.wire; delete n.act; }
      if (list.length >= CT_MAX) { over++; continue; }
      list.push(n);
      if (sym !== 'none') {
        const mc = mirrorCt(n, mw, mh, sym);
        if ((Math.abs(mc.x - n.x) > 0.01 || Math.abs(mc.y - n.y) > 0.01) && list.length < CT_MAX) {
          const id = newCtId(taken);
          taken.add(id);
          if (mc.gear) { delete mc.gear; delete mc.ratio; }
          list.push({ ...mc, id });
        }
      }
    }
    if (over) skipped.push(`${over} contraption${over === 1 ? '' : 's'} (${CT_MAX} at most)`);
    out.contraptions = list.length ? list : undefined;
  }
  if (m.marks?.length) {
    const list = [...(def.marks ?? [])];
    for (const k of m.marks) {
      const n: ModeMark = { ...k, x: Math.round((k.x + ox) * 100) / 100, y: Math.round((k.y + oy) * 100) / 100 };
      if (!inMap(n.x, n.y) || list.length >= MARKS_MAX) continue;
      list.push(n);
      const mp = mirror(n.x, n.y);
      if (mp && (Math.abs(mp[0] - n.x) > 0.01 || Math.abs(mp[1] - n.y) > 0.01) && list.length < MARKS_MAX) {
        list.push({ ...n, x: Math.round(mp[0] * 100) / 100, y: Math.round(mp[1] * 100) / 100, ...(n.team ? { team: (n.team === 1 ? 2 : 1) as 1 | 2 } : {}) });
      }
    }
    out.marks = list.length ? list : undefined;
  }
  if (m.terrain?.length) {
    if (def.gravity || def.layers?.length) skipped.push(def.gravity ? 'terrain heights (top-down maps only)' : 'terrain heights (maps with one layer only)');
    else {
      const rows = Array.from({ length: mh + 1 }, (_, y) => [...(def.terrain?.[y] ?? '').padEnd(mw + 1, '0').slice(0, mw + 1)]);
      m.terrain.forEach((r, y) => [...r].forEach((ch, x) => {
        const X = ox + x, Y = oy + y;
        if (rows[Y] && X >= 0 && X <= mw) rows[Y][X] = ch;
      }));
      out.terrain = cleanTerrain(rows.map((r) => r.join('')), def.tiles);
      if (!out.terrain) delete out.terrain;
    }
  }
  if (m.art?.length) {
    const layers = (def.art?.layers ?? []).map((L) => ({ ...L, items: [...L.items] }));
    let count = layers.reduce((n, L) => n + L.items.length, 0), over = 0;
    for (const g of m.art) {
      let L = layers.find((x) => x.name === g.layer.name && x.at === g.layer.at && (x.fl ?? 0) === floor);
      if (!L && layers.length < ART_LAYERS_MAX) {
        const { fl: _fl, ...meta } = g.layer;
        L = { ...meta, id: newArtId(layers.map((x) => x.id)), ...(floor ? { fl: floor } : {}), items: [] };
        layers.push(L);
      }
      L ??= layers.filter((x) => (x.fl ?? 0) === floor).pop() ?? layers[layers.length - 1];
      if (!L) continue;
      for (const it of g.items) {
        if (count >= ART_ITEMS_MAX) { over++; continue; }
        L.items.push(moveItem(it, ox, oy));
        count++;
      }
    }
    if (over) skipped.push(`${over} art piece${over === 1 ? '' : 's'} (${ART_ITEMS_MAX} at most)`);
    out.art = layers.length ? { ...(def.art ?? {}), layers } : def.art;
  }
  if (m.drawn?.length) {
    const list = [...(def.drawn ?? [])];
    let over = 0;
    for (const n of m.drawn) {
      if (list.length >= DRAWN_MAX) { over++; continue; }
      list.push(transformNode(n, [1, 0, 0, 1, ox, oy]));
    }
    if (over) skipped.push(`${over} drawn wall${over === 1 ? '' : 's'} (${DRAWN_MAX} at most)`);
    out.drawn = list.length ? list : undefined;
  }
  return { def: out, skipped };
}

/* ---------- counting and checking ---------- */

/* the gravity-only things in a clip's extras (its tiles are counted by the caller) */
export function moreGravityCount(m: ClipMore | undefined): number {
  if (!m) return 0;
  return (m.objects ?? []).filter((o) => OBJ[o.kind]?.gravity).length + (m.cts ?? []).filter((c) => CT[c.kind]?.gravity).length;
}

/* Extras read from outside (the system clipboard), each cleaned with the map's own rules at the clip's size. */
export function cleanMore(v: unknown, w: number, h: number): ClipMore | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const m: ClipMore = {};
  const cell = (p: unknown): P | null => (Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h ? [p[0], p[1]] : null);
  if (Array.isArray(o.cells)) {
    for (const c of o.cells.slice(0, w * h * MORE_CELL_FIELDS.length)) {
      const p = cell(c?.p);
      if (p && (MORE_CELL_FIELDS as readonly string[]).includes(c.f) && c.v !== undefined && JSON.stringify(c.v).length < 400) (m.cells ??= []).push({ f: c.f, p, v: c.v });
    }
  }
  if (Array.isArray(o.weights)) {
    for (const x of o.weights.slice(0, 400)) {
      const a = cell(x?.a), b = cell(x?.b);
      if (a && b && typeof x.v === 'number' && Number.isFinite(x.v)) (m.weights ??= []).push({ a, b, v: Math.max(0, Math.min(99, Math.round(x.v))) });
    }
  }
  if (Array.isArray(o.objects)) {
    const ids = new Set<string>();
    for (const raw of o.objects.slice(0, OBJ_MAX)) {
      const c = cleanObject(raw, w, h, 0);
      if (c && !ids.has(c.id)) { ids.add(c.id); (m.objects ??= []).push(c); }
    }
  }
  const tracks = cleanTracks(o.tracks, w, h, 0);
  if (tracks) m.tracks = tracks;
  if (Array.isArray(o.cts)) {
    /* a contraption is held by any of its bodies, so its pivot (and a bridge's far end) can lie outside the clip: cleaned
       on a field PAD wider on every side, then shifted back (cleanContraption keeps a point inside 0..w, 0..h) */
    const PAD = 256, num = (v: unknown) => (typeof v === 'number' ? v + PAD : v);
    for (const raw of o.cts.slice(0, CT_MAX)) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const c = cleanContraption({ ...r, x: num(r.x), y: num(r.y), ...(r.ex !== undefined ? { ex: num(r.ex), ey: num(r.ey) } : {}) }, w + 2 * PAD, h + 2 * PAD, undefined, 0);
      if (!c) continue;
      c.x -= PAD; c.y -= PAD;
      if (c.ex !== undefined) { c.ex -= PAD; if (c.ey !== undefined) c.ey -= PAD; }
      (m.cts ??= []).push(c);
    }
  }
  const marks = cleanMarks(o.marks, w, h);
  if (marks) m.marks = marks;
  if (Array.isArray(o.terrain) && o.terrain.length === h + 1 && o.terrain.every((r) => typeof r === 'string' && r.length === w + 1 && /^[0-9a-z]+$/.test(r))) m.terrain = o.terrain as string[];
  if (Array.isArray(o.art)) {
    const groups = o.art.filter((g) => g && typeof g === 'object' && g.layer && Array.isArray(g.items)).slice(0, ART_LAYERS_MAX) as ArtGroup[];
    const art = cleanArt({ layers: groups.map((g) => ({ ...g.layer, items: g.items })) }, w, h);
    if (art) m.art = art.layers.filter((L) => L.items.length).map(({ items, ...layer }) => ({ layer, items }));
    if (!m.art?.length) delete m.art;
  }
  const blank = Array.from({ length: h }, () => '.'.repeat(w));
  const drawn = cleanDrawn(o.drawn, blank);
  if (drawn) m.drawn = drawn;
  return isEmpty(m) ? undefined : m;
}
