import type { MapDef } from '../../shared/map';
import { OBJ, objCorners, railPoints, resolveObj } from '../../shared/objects';
import { bodyOf, outlineAt, partsOf } from '../../shared/simData/contraptions';
import { itemBounds, turnItem } from '../../shared/mapArt';
import { nodeBox, rotateAbout, transformNode } from '../../shared/cad';

export interface TurnSet { objs: string[]; cts: string[]; art: { layer: string; i: number }[]; drawn: number[] }
export const EMPTY_SET: TurnSet = { objs: [], cts: [], art: [], drawn: [] };
export const setSize = (s: TurnSet) => s.objs.length + s.cts.length + s.art.length + s.drawn.length;

type Box = { x0: number; y0: number; x1: number; y1: number };
const boxOf = (pts: [number, number][]): Box | null => {
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1 };
};
/* every picked thing's box on the map */
function boxes(def: MapDef, s: TurnSet): Box[] {
  const out: Box[] = [];
  for (const o of def.objects ?? []) if (s.objs.includes(o.id)) {
    const r = resolveObj(o);
    const b = boxOf(OBJ[o.kind]?.size?.line ? railPoints(r) : objCorners(r));
    if (b) out.push(b);
  }
  for (const c of def.contraptions ?? []) if (s.cts.includes(c.id)) {
    const ol = outlineAt(partsOf(bodyOf(c)), c.x, c.y, c.angle ?? 0);
    const pts: [number, number][] = [[c.x, c.y], ...ol.rings.flat(), ...ol.lines.flat()];
    for (const [x, y, r] of ol.circles) pts.push([x - r, y - r], [x + r, y + r]);
    if (c.ex !== undefined) pts.push([c.ex, c.ey ?? c.y]);
    const b = boxOf(pts);
    if (b) out.push(b);
  }
  for (const L of def.art?.layers ?? []) L.items.forEach((it, i) => { if (s.art.some((a) => a.layer === L.id && a.i === i)) out.push(itemBounds(it, false)); });
  const ctx = { w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length };
  (def.drawn ?? []).forEach((n, i) => { if (s.drawn.includes(i)) { const b = nodeBox(n, ctx); if (b) out.push(b); } });
  return out;
}
/* the box round everything picked */
export function setBox(def: MapDef, s: TurnSet): Box | null {
  const bs = boxes(def, s);
  if (!bs.length) return null;
  return { x0: Math.min(...bs.map((b) => b.x0)), y0: Math.min(...bs.map((b) => b.y0)), x1: Math.max(...bs.map((b) => b.x1)), y1: Math.max(...bs.map((b) => b.y1)) };
}
/* the ring: round the middle of everything picked, a little past its farthest corner */
export function ringOf(def: MapDef, s: TurnSet): { x: number; y: number; r: number } | null {
  const all = setBox(def, s);
  if (!all) return null;
  const x = (all.x0 + all.x1) / 2, y = (all.y0 + all.y1) / 2;
  const r = Math.max(1.2, Math.hypot(all.x1 - x, all.y1 - y) + 0.6);
  return { x, y, r };
}
/* is a point on the ring (within `tol` tiles of it) */
export const onRing = (ring: { x: number; y: number; r: number }, p: [number, number], tol: number) => Math.abs(Math.hypot(p[0] - ring.x, p[1] - ring.y) - ring.r) <= tol;
/* a drag's angle: 15° steps, or free (to a tenth) */
export const snapDeg = (deg: number, free: boolean) => {
  const d = free ? Math.round(deg * 10) / 10 : Math.round(deg / 15) * 15;
  return Object.is(d, -0) ? 0 : d;
};
/* degrees clockwise from the start point's direction to the pointer's, -180 to 180 */
export function dragDeg(c: { x: number; y: number }, from: [number, number], to: [number, number]): number {
  let d = ((Math.atan2(to[1] - c.y, to[0] - c.x) - Math.atan2(from[1] - c.y, from[0] - c.x)) * 180) / Math.PI;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}
const angN = (a: number) => Math.round((((a % 360) + 360) % 360) * 100) / 100 % 360;
const r64 = (v: number) => Math.round(v * 64) / 64;

/* everything in `s` turned `deg` clockwise about (cx, cy) */
export function turnSet(def: MapDef, s: TurnSet, cx: number, cy: number, deg: number): MapDef {
  if (!deg) return def;
  const a = (deg * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  const pt = (x: number, y: number): [number, number] => [r64(cx + (x - cx) * co - (y - cy) * si), r64(cy + (x - cx) * si + (y - cy) * co)];
  const out: MapDef = { ...def };
  if (s.objs.length && def.objects) out.objects = def.objects.map((o) => {
    if (!s.objs.includes(o.id)) return o;
    const [x, y] = pt(o.x, o.y);
    return { ...o, x, y, ...(OBJ[o.kind]?.turn ? { angle: angN(o.angle + deg) } : {}) };
  });
  if (s.cts.length && def.contraptions) out.contraptions = def.contraptions.map((c) => {
    if (!s.cts.includes(c.id)) return c;
    const [x, y] = pt(c.x, c.y);
    const n = { ...c, x, y, angle: angN((c.angle ?? 0) + deg) };
    if (c.ex !== undefined) [n.ex, n.ey] = pt(c.ex, c.ey ?? c.y);
    return n;
  });
  if (s.art.length && def.art) out.art = { ...def.art, layers: def.art.layers.map((L) => (s.art.some((q) => q.layer === L.id) ? { ...L, items: L.items.map((it, i) => (s.art.some((q) => q.layer === L.id && q.i === i) ? turnItem(it, cx, cy, deg) : it)) } : L)) };
  if (s.drawn.length && def.drawn) out.drawn = def.drawn.map((n, i) => (s.drawn.includes(i) ? transformNode(n, rotateAbout(cx, cy, deg)) : n));
  return out;
}
/* the angle shown on the ring: a single thing's own facing, else how far the drag has turned them */
export function shownAngle(def: MapDef, s: TurnSet): number | null {
  if (setSize(s) !== 1) return null;
  if (s.objs.length) { const o = def.objects?.find((q) => q.id === s.objs[0]); return o && OBJ[o.kind]?.turn ? angN(o.angle) : null; }
  if (s.cts.length) { const c = def.contraptions?.find((q) => q.id === s.cts[0]); return c ? angN(c.angle ?? 0) : null; }
  if (s.art.length) { const L = def.art?.layers.find((q) => q.id === s.art[0].layer); const it = L?.items[s.art[0].i]; return it ? angN(it.r ?? 0) : null; }
  return null;
}
