import type { MapDef } from '../../shared/map';
import { nodeBox, transformNode, translate } from '../../shared/cad';
import { itemBounds, moveItem } from '../../shared/mapArt';
import { OBJ, objCorners, railPoints, resolveObj, type MapObject } from '../../shared/objects';
import { bodyOf, outlineAt, partsOf, type Contraption } from '../../shared/simData/contraptions';
import type { ModeMark } from '../../shared/minis/marks';

type P = [number, number];
export interface Carry { objs: string[]; cts: string[]; marks: number[]; tracks: string[]; race: number[]; drawn: number[]; art: { layer: string; i: number }[] }
interface Box { x: number; y: number; w: number; h: number; cells?: P[] }

const EPS = 1e-6;
export function carryIn(def: MapDef, r: Box, layer: number): Carry | null {
  const mask = r.cells ? new Set(r.cells.map((c) => `${r.x + c[0]},${r.y + c[1]}`)) : null;
  /* does a box on the map overlap a picked cell (a body exactly on a cell's edge doesn't) */
  const hits = (b0: Bounds | null) => {
    if (!b0) return false;
    /* (a point or a straight line counts in the cells it's in: grown a hair; a body counts where it reaches past a
       cell's edge, not where it only touches it) */
    const b = { x0: b0.x0, y0: b0.y0, x1: Math.max(b0.x1, b0.x0 + 2e-3), y1: Math.max(b0.y1, b0.y0 + 2e-3) };
    const X0 = Math.max(r.x, b.x0), Y0 = Math.max(r.y, b.y0), X1 = Math.min(r.x + r.w, b.x1), Y1 = Math.min(r.y + r.h, b.y1);
    if (X1 - X0 <= EPS || Y1 - Y0 <= EPS) return false;
    if (!mask) return true;
    for (let y = Math.floor(Y0); y < Math.ceil(Y1); y++) for (let x = Math.floor(X0); x < Math.ceil(X1); x++) if (mask.has(`${x},${y}`)) return true;
    return false;
  };
  /* a line on the map touches a picked cell: sampled every eighth of a tile */
  const lineHits = (pts: [number, number][]) => {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[Math.min(pts.length - 1, i + 1)];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 8));
      for (let k = 0; k <= n; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / n, y = a[1] + ((b[1] - a[1]) * k) / n;
        if (hits({ x0: x, y0: y, x1: x, y1: y })) return true;
      }
    }
    return false;
  };
  const c: Carry = {
    objs: (def.objects ?? []).filter((o) => (o.layer ?? 0) === layer && hits(objBounds(o))).map((o) => o.id),
    cts: (def.contraptions ?? []).filter((q) => (q.layer ?? 0) === layer && hits(ctBounds(q))).map((q) => q.id),
    marks: layer ? [] : (def.marks ?? []).flatMap((m, i) => (hits(markBounds(m)) ? [i] : [])),
    tracks: (def.tracks ?? []).filter((t) => (t.layer ?? 0) === layer && lineHits(t.loop ? [...t.pts, t.pts[0]] : t.pts)).map((t) => t.id),
    race: layer ? [] : (def.race?.lines ?? []).flatMap((l, i) => (lineHits([[l[0], l[1]], [l[2], l[3]]]) ? [i] : [])),
    drawn: (def.drawn ?? []).flatMap((n, i) => (!n.lock && hits(nodeBox(n, { w: 4000, h: 4000 })) ? [i] : [])),
    art: (def.art?.layers ?? []).filter((L) => !L.lock && (L.fl ?? 0) === layer).flatMap((L) => L.items.flatMap((it, i) => (!it.er && hits(itemBounds(it, false)) ? [{ layer: L.id, i }] : []))),
  };
  return Object.values(c).some((v) => v.length) ? c : null;
}

/* ---------- bodies' boxes on the map ---------- */
interface Bounds { x0: number; y0: number; x1: number; y1: number }
const boundsOf = (pts: [number, number][]): Bounds | null => {
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1 };
};
/* a free object: its box (a rail or band: its points) */
function objBounds(o: MapObject): Bounds | null {
  const ro = resolveObj(o);
  return boundsOf(OBJ[o.kind]?.size?.line ? railPoints(ro) : objCorners(ro));
}
/* a contraption: its body at its start angle, and a bridge's far end */
function ctBounds(q: Contraption): Bounds | null {
  const ol = outlineAt(partsOf(bodyOf(q)), q.x, q.y, q.angle ?? 0);
  const pts: [number, number][] = [[q.x, q.y], ...ol.rings.flat(), ...ol.lines.flat()];
  for (const [x, y, rr] of ol.circles) pts.push([x - rr, y - rr], [x + rr, y + rr]);
  if (q.ex !== undefined) pts.push([q.ex, q.ey ?? q.y]);
  return boundsOf(pts);
}
const markBounds = (m: ModeMark): Bounds => (m.w || m.h ? { x0: m.x - (m.w ?? 1) / 2, y0: m.y - (m.h ?? 1) / 2, x1: m.x + (m.w ?? 1) / 2, y1: m.y + (m.h ?? 1) / 2 } : { x0: m.x - 0.3, y0: m.y - 0.3, x1: m.x + 0.3, y1: m.y + 0.3 });

/* `def` with what `c` names moved by (dx, dy) tiles */
export function moveCarry(def: MapDef, c: Carry, dx: number, dy: number): MapDef {
  if (!dx && !dy) return def;
  const out: MapDef = { ...def };
  if (c.objs.length) out.objects = def.objects?.map((o) => (c.objs.includes(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o));
  if (c.cts.length) out.contraptions = def.contraptions?.map((q) => (c.cts.includes(q.id) ? { ...q, x: q.x + dx, y: q.y + dy, ...(q.ex !== undefined ? { ex: q.ex + dx, ey: (q.ey ?? q.y) + dy } : {}) } : q));
  if (c.marks.length) out.marks = def.marks?.map((m, i) => (c.marks.includes(i) ? { ...m, x: m.x + dx, y: m.y + dy } : m));
  if (c.tracks.length) out.tracks = def.tracks?.map((t) => (c.tracks.includes(t.id) ? { ...t, pts: t.pts.map(([x, y]): P => [x + dx, y + dy]) } : t));
  if (c.race.length && def.race) out.race = { ...def.race, lines: def.race.lines.map((l, i) => (c.race.includes(i) ? [l[0] + dx, l[1] + dy, l[2] + dx, l[3] + dy] : l)) as typeof def.race.lines };
  if (c.drawn.length) out.drawn = def.drawn?.map((n, i) => (c.drawn.includes(i) ? { ...transformNode(n, translate(dx, dy)) } : n));
  if (c.art.length && def.art) out.art = { ...def.art, layers: def.art.layers.map((L) => (c.art.some((a) => a.layer === L.id) ? { ...L, items: L.items.map((it, i) => (c.art.some((a) => a.layer === L.id && a.i === i) ? moveItem(it, dx, dy) : it)) } : L)) };
  return out;
}

/* the boxes of what a carry holds, to outline them on the map */
export function heldBoxes(def: MapDef, c: Carry): Bounds[] {
  const out: Bounds[] = [];
  const add = (b: Bounds | null) => { if (b) out.push(b); };
  for (const o of def.objects ?? []) if (c.objs.includes(o.id)) add(objBounds(o));
  for (const q of def.contraptions ?? []) if (c.cts.includes(q.id)) add(ctBounds(q));
  (def.marks ?? []).forEach((m, i) => { if (c.marks.includes(i)) add(markBounds(m)); });
  for (const t of def.tracks ?? []) if (c.tracks.includes(t.id)) add(boundsOf(t.pts));
  (def.race?.lines ?? []).forEach((l, i) => { if (c.race.includes(i)) add(boundsOf([[l[0], l[1]], [l[2], l[3]]])); });
  (def.drawn ?? []).forEach((n, i) => { if (c.drawn.includes(i)) add(nodeBox(n, { w: 4000, h: 4000 })); });
  for (const L of def.art?.layers ?? []) L.items.forEach((it, i) => { if (c.art.some((a) => a.layer === L.id && a.i === i)) add(itemBounds(it, false)); });
  return out;
}
