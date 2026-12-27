/* The Eraser (Editor.tsx tool 'erase'): everything on the cells under the brush, on the layer being edited.

   What goes, by kind (so the View panel's locks and solo can leave a kind alone):
     grid     tiles back to floor (bare floor on a stacked floor above the ground opens to air instead), the pieces and
              every per-cell setting on them (speeds, kicks, holes, timers, powerup picks, spawn spread, button holds),
              signs, wall styles and trims, curved wall pieces touching the brush (whole), spawn areas, and any wire or
              portal pairing with an end on an erased cell
     drawn    drawn (CAD) walls the brush touches: deleted whole, or with `cut` the brush's cells cut out of them (a
              live subtract group, so the shape stays editable)
     objects  free objects whose center is on an erased cell (on this layer)
   Locked or hidden drawn walls are left alone. Works on the editor's view of the active layer (its tiles in the
   ground's place), as every tool does. */
import { resolveNode, type CadNode, type Ctx, type Pt } from '../../shared/cad';
import { isDiagChar, isSolidChar, isVoidChar, type MapDef } from '../../shared/map';
import { lift, mapSize, selOf, tidy, type P } from './ops';
import { removeShapesAt } from './shapeOps';

export type EraseKind = 'grid' | 'drawn' | 'objects';
export const ERASE_SIZES = [1, 2, 3, 5] as const;
export type EraseSize = (typeof ERASE_SIZES)[number];
export type BrushShape = 'square' | 'round';
/* the Eraser's mode switch: pieces (leaves the floor), floor (only bare floor), all (the floor too) */
export type EraseMode = 'pieces' | 'floor' | 'all';

/* The cells under a brush of `size` tiles centered on cell c (an even size leans up and left), inside the map. A
   round brush drops the corners (size 3: a plus). */
export function brushCells(c: P, size: number, shape: BrushShape, w: number, h: number): P[] {
  const lo = -Math.floor((size - 1) / 2), mid = (size - 1) / 2, r2 = (size / 2 - 0.25) ** 2;
  const out: P[] = [];
  for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
    if (shape === 'round' && size > 2 && (dx - mid) ** 2 + (dy - mid) ** 2 > r2) continue;
    const x = c[0] + lo + dx, y = c[1] + lo + dy;
    if (x >= 0 && y >= 0 && x < w && y < h) out.push([x, y]);
  }
  return out;
}

interface EraseOpts {
  /* what an erased cell becomes ('.'), and what bare floor becomes on a stacked floor ('#', open air) */
  fill: string;
  airFill?: string;
  /* drawn walls: delete whole (default) or cut the brush out */
  cad?: 'whole' | 'cut';
  /* the kinds to erase (all when missing) */
  kinds?: ReadonlySet<EraseKind>;
  /* the layer being edited, for free objects (which say their own layer) */
  layer: number;
  /* floors too (Alt with the Eraser, or its Floors too switch): every cell goes, floor included, down to empty space
     (on a stacked floor: open air, airFill) */
  all?: boolean;
  /* only bare floor (the Eraser's Floor mode): cells of plain floor go down to empty space, everything else stays */
  floorOnly?: boolean;
}

const ctxOf = (def: MapDef): Ctx => ({ w: mapSize(def).w, h: mapSize(def).h });
const key = (x: number, y: number) => `${x},${y}`;

/* does a resolved wall touch any of the cells: a point of it in one, or a cell's middle inside it */
function touches(pts: Pt[], closed: boolean | undefined, cells: Set<string>, box: { x0: number; y0: number; x1: number; y1: number }) {
  for (const p of pts) if (cells.has(key(Math.floor(p[0]), Math.floor(p[1])))) return true;
  /* edges passing through a cell (sampled every quarter tile) */
  for (let i = 0; i + 1 < pts.length + (closed ? 1 : 0) - 0; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 4);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      if (cells.has(key(Math.floor(a[0] + (b[0] - a[0]) * t), Math.floor(a[1] + (b[1] - a[1]) * t)))) return true;
    }
  }
  if (!closed) return false;
  for (const c of cells) {
    const [cx, cy] = c.split(',').map(Number);
    const x = cx + 0.5, y = cy + 0.5;
    if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) continue;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}
/* does a drawn wall (a top-level node) touch the cells */
function drawnTouches(n: CadNode, ctx: Ctx, cells: Set<string>): boolean {
  for (const w of resolveNode(n, ctx)) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of w.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    if (touches(w.pts, w.closed, cells, { x0, y0, x1, y1 })) return true;
  }
  return false;
}
/* the cells as rectangles (runs along each row), as CAD rectangles to cut with */
function cutters(cells: P[]): CadNode[] {
  const rows = new Map<number, number[]>();
  for (const [x, y] of cells) rows.set(y, [...(rows.get(y) ?? []), x]);
  const out: CadNode[] = [];
  for (const [y, xs] of rows) {
    xs.sort((a, b) => a - b);
    let s = xs[0], prev = xs[0];
    for (const x of [...xs.slice(1), Infinity]) {
      if (x === prev + 1) { prev = x; continue; }
      const w = prev - s + 1;
      out.push({ prim: { k: 'rect', x: s + w / 2, y: y + 0.5, w, h: 1 }, name: 'Erased' });
      s = prev = x;
    }
  }
  return out;
}
/* a drawn wall with the cells cut out: one subtract group per wall, more cuts added to it */
function cutDrawn(n: CadNode, cells: P[]): CadNode {
  const cut = cutters(cells);
  if (n.op === 'sub' && n.kids?.length) return { ...n, kids: [...n.kids, ...cut] };
  return { kids: [n, ...cut], op: 'sub', ...(n.mat ? { mat: n.mat } : {}), ...(n.style ? { style: n.style } : {}) };
}

export function eraseCells(def: MapDef, cellsIn: P[], o: EraseOpts): MapDef {
  if (o.floorOnly) {
    if (o.kinds && !o.kinds.has('grid')) return def;
    return eraseCells(def, cellsIn.filter(([x, y]) => def.tiles[y]?.[x] === o.fill), { ...o, floorOnly: false, all: true, kinds: new Set<EraseKind>(['grid']) });
  }
  const { w, h } = mapSize(def);
  const cells = cellsIn.filter(([x, y]) => x >= 0 && y >= 0 && x < w && y < h);
  if (!cells.length) return def;
  const on = (k: EraseKind) => !o.kinds || o.kinds.has(k);
  const hit = new Set(cells.map(([x, y]) => key(x, y)));
  let d = def;

  if (on('drawn') && d.drawn?.length) {
    const ctx = ctxOf(d);
    let changed = false;
    const drawn: CadNode[] = [];
    for (const n of d.drawn) {
      if (n.lock || n.hide || !drawnTouches(n, ctx, hit)) drawn.push(n);
      else {
        changed = true;
        if (o.cad === 'cut') drawn.push(cutDrawn(n, cells));
      }
    }
    if (changed) d = { ...d, drawn: drawn.length ? drawn : undefined };
  }

  if (on('grid')) {
    const before = d.tiles;
    d = removeShapesAt(d, cells, o.fill);
    const r = selOf(cells)!;
    d = lift(d, r, false, o.all ? o.airFill ?? ' ' : o.fill).rest;
    if (!o.airFill && !o.all) d = { ...d, tiles: keepEmpty(before, d.tiles, cells) };
    /* bare floor on a stacked floor: open air */
    if (o.airFill && !o.all) {
      const rows = d.tiles.map((row) => row.split(''));
      for (const [x, y] of cells) if (before[y]?.[x] === o.fill && rows[y]) rows[y][x] = o.airFill;
      d = { ...d, tiles: rows.map((row) => row.join('')) };
    }
    /* per-cell settings lift doesn't carry */
    const drop = <T,>(rec: Record<string, T> | undefined) => {
      if (!rec) return rec;
      const kept = Object.entries(rec).filter(([k]) => !hit.has(k));
      return kept.length === Object.keys(rec).length ? rec : kept.length ? Object.fromEntries(kept) : undefined;
    };
    const next: MapDef = { ...d, tileRest: drop(d.tileRest), puPick: drop(d.puPick), puRotate: drop(d.puRotate), buttonHold: drop(d.buttonHold), spawnOpts: drop(d.spawnOpts) };
    for (const k of ['tileRest', 'puPick', 'puRotate', 'buttonHold', 'spawnOpts'] as const) if (next[k] === undefined && d[k] === undefined) delete next[k];
    d = tidy(next);
  }

  if (on('objects') && d.objects?.length) {
    const kept = d.objects.filter((ob) => (ob.layer ?? 0) !== o.layer || !hit.has(key(Math.floor(ob.x), Math.floor(ob.y))));
    if (kept.length !== d.objects.length) d = { ...d, objects: kept.length ? kept : undefined };
  }
  return d;
}

/* What erased cells become on the ground (or a plane), from what was there before: empty space stays empty space; a
   piece or a floor tile leaves plain floor (what is under it); a wall (or corner, or a wall-like piece) leaves floor
   when it stood in a floored area, reached through a floored side (up, down, left or right) directly or through other
   erased walls, else empty space, so erasing a wall standing in empty space leaves empty space. Cells not erased keep
   what `after` has (a curved piece taken off shows the floor under it). */
export function keepEmpty(before: string[], after: string[], cells: P[]): string[] {
  const wallish = (c: string) => isSolidChar(c) || isDiagChar(c);
  const rows = after.map((row) => row.split(''));
  const wallsHere = new Set<string>();
  for (const [x, y] of cells) {
    const b = before[y]?.[x];
    if (b === undefined || !rows[y] || x >= rows[y].length) continue;
    if (isVoidChar(b)) rows[y][x] = b;
    else if (wallish(b)) {
      rows[y][x] = ' ';
      wallsHere.add(key(x, y));
    }
  }
  const floored = (x: number, y: number) => {
    const c = rows[y]?.[x];
    return c !== undefined && !isVoidChar(c) && !wallish(c);
  };
  const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const queue: P[] = [];
  for (const k of wallsHere) {
    const [x, y] = k.split(',').map(Number);
    if (SIDES.some(([dx, dy]) => floored(x + dx, y + dy))) queue.push([x, y]);
  }
  /* floor spreads through the erased walls from the floored ones */
  while (queue.length) {
    const [x, y] = queue.pop()!;
    if (!wallsHere.delete(key(x, y))) continue;
    rows[y][x] = '.';
    for (const [dx, dy] of SIDES) if (wallsHere.has(key(x + dx, y + dy))) queue.push([x + dx, y + dy]);
  }
  return rows.map((row) => row.join(''));
}

/* did erasing change anything (a stroke over bare floor makes no undo step) */
export const sameMap = (a: MapDef, b: MapDef) => a === b || JSON.stringify(a) === JSON.stringify(b);
