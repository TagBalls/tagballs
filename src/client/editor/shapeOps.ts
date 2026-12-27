/* Editing curved pieces (MapDef.shapes), drawn walls (MapDef.drawn) and wall styles (MapDef.wallStyle) as pure
   functions over MapDef, like ops.ts. A piece is one unit: placing one clears what it lands on, painting over any of its
   cells removes all of it, and its cells hold '#' where it has wall (so tools that don't know pieces see wall). */
import { matOf, type MapDef, type WallMat } from '../../shared/map';
import { cadBudget, drawnProblem, flipRot, normRot, parseShapeVal, parseStyle, pieceCover, pieceSize, shapeVal, styleStr, trimStr, turnStyle, type DrawnWall, type Pt, type TrimSpec, type WallSide } from '../../shared/wallShapes';
import { CAD_MAP_PTS, bake, isCad, transformNode, translate, type PathCmd } from '../../shared/cad';

type P = [number, number];
const key = (x: number, y: number) => `${x},${y}`;
const size = (def: MapDef) => ({ w: Math.max(0, ...def.tiles.map((r) => r.length)), h: def.tiles.length });
const WALLS = '#=~&$7913';
export const isWallTile = (c: string | undefined) => !!c && WALLS.includes(c);

interface PieceAt { key: string; x: number; y: number; w: number; h: number; id: string; rot: number; mat?: string }
export function piecesOf(def: Pick<MapDef, 'shapes'>): PieceAt[] {
  const out: PieceAt[] = [];
  for (const [k, v] of Object.entries(def.shapes ?? {})) {
    const s = parseShapeVal(v);
    if (!s) continue;
    const [x, y] = k.split(',').map(Number);
    out.push({ key: k, x, y, ...pieceSize(s.id, s.rot), id: s.id, rot: s.rot, mat: s.mat });
  }
  return out;
}
/* the piece whose wall covers a cell */
export function pieceAtCell(def: Pick<MapDef, 'shapes'>, p: P): PieceAt | null {
  for (const pc of piecesOf(def)) {
    const i = p[0] - pc.x, j = p[1] - pc.y;
    if (i < 0 || j < 0 || i >= pc.w || j >= pc.h) continue;
    if (pieceCover(pc.id, pc.rot)[j * pc.w + i]) return pc;
  }
  return null;
}
const coverCells = (pc: { x: number; y: number; id: string; rot: number }): P[] => {
  const { w, h } = pieceSize(pc.id, pc.rot), c = pieceCover(pc.id, pc.rot), out: P[] = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (c[j * w + i]) out.push([pc.x + i, pc.y + j]);
  return out;
};

/* Removes every piece with wall on any of these cells; the rest of its cells become `fill`. */
export function removeShapesAt(def: MapDef, cells: P[], fill = '.'): MapDef {
  if (!def.shapes) return def;
  const hit = new Set(cells.map(([x, y]) => key(x, y)));
  const gone = piecesOf(def).filter((pc) => coverCells(pc).some(([x, y]) => hit.has(key(x, y))));
  if (!gone.length) return def;
  const rows = def.tiles.map((r) => r.split(''));
  const shapes = { ...def.shapes };
  for (const pc of gone) {
    delete shapes[pc.key];
    for (const [x, y] of coverCells(pc)) if (rows[y]?.[x] !== undefined) rows[y][x] = fill;
  }
  return { ...def, tiles: rows.map((r) => r.join('')), shapes: Object.keys(shapes).length ? shapes : undefined };
}

/* Puts a piece with its top-left at `at`: its wall cells become '#', its open cells floor (where they were wall), and
   any piece it lands on goes. Null when it doesn't fit on the map. */
export function placeShape(def: MapDef, at: P, id: string, rot: number, mat?: string): MapDef | null {
  const { w: mw, h: mh } = size(def);
  const r = normRot(id, rot), { w, h } = pieceSize(id, r);
  if (at[0] < 0 || at[1] < 0 || at[0] + w > mw || at[1] + h > mh) return null;
  const cover = pieceCover(id, r);
  const mine: P[] = [];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (cover[j * w + i]) mine.push([at[0] + i, at[1] + j]);
  let d = removeShapesAt(def, mine);
  const rows = d.tiles.map((row) => row.split(''));
  const wallMat = { ...(d.wallMat ?? {}) };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = at[0] + i, y = at[1] + j;
    if (cover[j * w + i]) {
      rows[y][x] = '#';
      delete wallMat[key(x, y)];
    } else if (isWallTile(rows[y][x])) rows[y][x] = '.';
  }
  d = { ...d, tiles: rows.map((row) => row.join('')), wallMat: Object.keys(wallMat).length ? wallMat : undefined };
  return { ...d, shapes: { ...(d.shapes ?? {}), [key(at[0], at[1])]: shapeVal({ id, rot: r, mat: mat && mat !== 'plain' ? mat : undefined }) } };
}

/* A piece's mirror image for symmetric editing: where it goes and its turn. */
export function mirrorShape(sym: 'mirror' | 'rotate', mw: number, mh: number, at: P, id: string, rot: number): { at: P; rot: number } {
  const { w, h } = pieceSize(id, rot);
  if (sym === 'mirror') return { at: [mw - at[0] - w, at[1]], rot: flipRot(id, rot, 'x') };
  return { at: [mw - at[0] - w, mh - at[1] - h], rot: normRot(id, rot + 2) };
}

/* A piece's material (plain clears it). */
export function setShapeMat(def: MapDef, k: string, mat: string | undefined): MapDef {
  const s = parseShapeVal(def.shapes?.[k]);
  if (!s) return def;
  return { ...def, shapes: { ...def.shapes, [k]: shapeVal({ ...s, mat: mat && mat !== 'plain' ? mat : undefined }) } };
}

/* Paints a wall style ("texture", "texture+trim", "+trim"; undefined clears) on the wall cells among `cells`. */
export function paintStyle(def: MapDef, cells: P[], tex?: string, trim?: string): MapDef {
  const base = styleStr(tex, trim);
  const rec = { ...(def.wallStyle ?? {}) };
  let changed = false;
  for (const [x, y] of cells) {
    if (!isWallTile(def.tiles[y]?.[x])) continue;
    const k = key(x, y);
    /* a cell's own side trims stay when it's restyled (erasing takes them too) */
    const edges = base ? parseStyle(rec[k]).edges : undefined;
    const v = edges ? styleStr(tex, trim, edges) : base;
    if (rec[k] === v) continue;
    if (v) rec[k] = v;
    else if (k in rec) delete rec[k];
    else continue;
    changed = true;
  }
  return changed ? { ...def, wallStyle: Object.keys(rec).length ? rec : undefined } : def;
}
/* One side of a wall cell gets its own trim (a trim, or null: none on that side; undefined: back to the cell's own).
   The rest of the cell's style stays. */
export function setEdgeTrim(def: MapDef, at: P, side: WallSide, trim: TrimSpec | string | null | undefined): MapDef {
  if (!isWallTile(def.tiles[at[1]]?.[at[0]])) return def;
  const k = key(at[0], at[1]);
  const st = parseStyle(def.wallStyle?.[k]);
  const edges: Partial<Record<WallSide, TrimSpec | string | null>> = { ...(st.edges ?? {}) };
  if (trim === undefined) delete edges[side];
  else edges[side] = trim;
  const v = styleStr(st.tex, trimStr(st.spec), edges);
  const rec = { ...(def.wallStyle ?? {}) };
  if (v === rec[k]) return def;
  if (v) rec[k] = v;
  else delete rec[k];
  return { ...def, wallStyle: Object.keys(rec).length ? rec : undefined };
}
/* The side of a wall cell a point inside it is nearest (n e s w), or d on a corner tile's slope. */
export function sideAt(def: MapDef, p: [number, number]): { cell: P; side: WallSide } {
  const cx = Math.floor(p[0]), cy = Math.floor(p[1]), fx = p[0] - cx, fy = p[1] - cy;
  const c = def.tiles[cy]?.[cx];
  if (c && '7913'.includes(c)) {
    /* a corner: its slope is the open side; near the square sides, those */
    const slope = c === '7' ? fx + fy - 1 : c === '9' ? fy - fx : c === '1' ? fx - fy : 1 - fx - fy;
    if (Math.abs(slope) < 0.3) return { cell: [cx, cy], side: 'd' };
  }
  const d = [['n', fy], ['s', 1 - fy], ['w', fx], ['e', 1 - fx]] as [WallSide, number][];
  d.sort((a, b) => a[1] - b[1]);
  return { cell: [cx, cy], side: d[0][0] };
}
/* the connected wall around a cell (any wall tile), for a style fill */
export function wallArea(def: MapDef, start: P, max = 20000): P[] {
  const { w, h } = size(def);
  if (!isWallTile(def.tiles[start[1]]?.[start[0]])) return [];
  const seen = new Uint8Array(w * h), out: P[] = [], stack: P[] = [start];
  while (stack.length && out.length < max) {
    const [x, y] = stack.pop()!;
    if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x] || !isWallTile(def.tiles[y][x])) continue;
    seen[y * w + x] = 1;
    out.push([x, y]);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return out;
}

/* ---------- drawn walls ---------- */

/* the map's CAD shapes, once flattened, past CAD_MAP_PTS: why not (cad.ts) */
function overBudget(list: DrawnWall[], w: number, h: number): string | null {
  if (!list.some((d) => isCad(d))) return null;
  const n = cadBudget(list, w, h);
  return n > CAD_MAP_PTS ? `The map's drawn walls would have too many points (${n}, ${CAD_MAP_PTS} at most).` : null;
}

/* ---------- keeping them consistent (ops.ts tidy, resize, clips) ---------- */

/* Drops pieces whose cells no longer hold their wall, styles on cells that aren't wall, and drawn walls that no longer
   fit. Returns def itself when nothing changes. */
export function tidyWalls(def: MapDef): MapDef {
  if (!def.shapes && !def.wallStyle && !def.drawn) return def;
  const { w, h } = size(def);
  let out = def;
  if (def.shapes) {
    const kept: Record<string, string> = {};
    for (const pc of piecesOf(def)) {
      if (pc.x < 0 || pc.y < 0 || pc.x + pc.w > w || pc.y + pc.h > h) continue;
      if (coverCells(pc).every(([x, y]) => def.tiles[y]?.[x] === '#')) kept[pc.key] = def.shapes[pc.key];
    }
    if (Object.keys(kept).length !== Object.keys(def.shapes).length) out = { ...out, shapes: Object.keys(kept).length ? kept : undefined };
  }
  if (def.wallStyle) {
    const kept = Object.entries(def.wallStyle).filter(([k]) => {
      const [x, y] = k.split(',').map(Number);
      return isWallTile(def.tiles[y]?.[x]);
    });
    if (kept.length !== Object.keys(def.wallStyle).length) out = { ...out, wallStyle: kept.length ? Object.fromEntries(kept) : undefined };
  }
  if (def.drawn) {
    const kept = def.drawn.filter((d) => !drawnProblem(d, w, h));
    if (kept.length !== def.drawn.length) out = { ...out, drawn: kept.length ? kept : undefined };
  }
  return out;
}

/* pieces, styles and drawn walls moved by (dx, dy), for a resize */
export function shiftWalls(def: MapDef, dx: number, dy: number): Partial<MapDef> {
  const out: Partial<MapDef> = {};
  const mv = (rec: Record<string, string>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => {
    const [x, y] = k.split(',').map(Number);
    return [key(x + dx, y + dy), v];
  }).filter(([k]) => !k.includes('-')));
  if (def.shapes) out.shapes = mv(def.shapes);
  if (def.wallStyle) out.wallStyle = mv(def.wallStyle);
  /* (an old drawn wall keeps its polyline; a CAD shape moves as a whole) */
  if (def.drawn) out.drawn = def.drawn.map((d) => (isCad(d) || !d.pts ? transformNode(d, translate(dx, dy)) : { ...d, pts: d.pts.map(([x, y]) => [x + dx, y + dy] as Pt) }));
  return out;
}

/* ---------- clips: what a selection carries ---------- */

export interface ClipWalls { shapes?: { p: P; v: string }[]; styles?: { p: P; v: string }[] }
/* Takes the pieces lying wholly inside the box and the styles on its cells, relative to its corner; `rest` loses them. */
export function liftWalls(def: MapDef, r: { x: number; y: number; w: number; h: number }, inside: (p: P) => boolean): { clip: ClipWalls; rest: Partial<MapDef> } {
  const clip: ClipWalls = {};
  const rest: Partial<MapDef> = {};
  if (def.shapes) {
    const keep: Record<string, string> = {};
    for (const pc of piecesOf(def)) {
      const all = pc.x >= r.x && pc.y >= r.y && pc.x + pc.w <= r.x + r.w && pc.y + pc.h <= r.y + r.h && coverCells(pc).every(inside);
      if (all) (clip.shapes ??= []).push({ p: [pc.x - r.x, pc.y - r.y], v: def.shapes[pc.key] });
      else keep[pc.key] = def.shapes[pc.key];
    }
    rest.shapes = Object.keys(keep).length ? keep : undefined;
  }
  if (def.wallStyle) {
    const keep: Record<string, string> = {};
    for (const [k, v] of Object.entries(def.wallStyle)) {
      const [x, y] = k.split(',').map(Number);
      if (inside([x, y])) (clip.styles ??= []).push({ p: [x - r.x, y - r.y], v });
      else keep[k] = v;
    }
    rest.wallStyle = Object.keys(keep).length ? keep : undefined;
  }
  return { clip, rest };
}
/* A clip's pieces and styles turned or flipped with it (W, H: the clip's size before). */
export function turnWalls(c: ClipWalls, t: 'cw' | 'ccw' | 'fx' | 'fy', W: number, H: number, map: (p: P) => P): ClipWalls {
  const out: ClipWalls = {};
  if (c.shapes) out.shapes = c.shapes.map(({ p, v }) => {
    const s = parseShapeVal(v)!;
    const { w, h } = pieceSize(s.id, s.rot);
    const [ax, ay] = p;
    const at: P = t === 'cw' ? [H - ay - h, ax] : t === 'ccw' ? [ay, W - ax - w] : t === 'fx' ? [W - ax - w, ay] : [ax, H - ay - h];
    const rot = t === 'cw' ? s.rot + 1 : t === 'ccw' ? s.rot + 3 : flipRot(s.id, s.rot, t === 'fx' ? 'x' : 'y');
    return { p: at, v: shapeVal({ ...s, rot }) };
  });
  /* (a style's own sides turn with it) */
  if (c.styles) out.styles = c.styles.map(({ p, v }) => ({ p: map(p), v: turnStyle(v, t) }));
  return out;
}
/* Each piece and style turned on its own spot (ops.ts turnEachClip): a piece keeps its top-left, as turnShape does. */
export function turnWallsEach(c: ClipWalls, t: 'cw' | 'ccw' | 'fx' | 'fy'): ClipWalls {
  const out: ClipWalls = {};
  if (c.shapes) out.shapes = c.shapes.map(({ p, v }) => {
    const s = parseShapeVal(v)!;
    const rot = t === 'cw' ? s.rot + 1 : t === 'ccw' ? s.rot + 3 : flipRot(s.id, s.rot, t === 'fx' ? 'x' : 'y');
    return { p, v: shapeVal({ ...s, rot: normRot(s.id, rot) }) };
  });
  if (c.styles) out.styles = c.styles.map(({ p, v }) => ({ p, v: turnStyle(v, t) }));
  return out;
}
/* Puts a clip's pieces and styles down at (ox, oy) (and their mirror images with symmetry on). */
export function placeWalls(def: MapDef, c: ClipWalls, ox: number, oy: number, sym: 'none' | 'mirror' | 'rotate'): MapDef {
  if (!c.shapes && !c.styles) return def;
  const { w: mw, h: mh } = size(def);
  let d = def;
  for (const { p, v } of c.shapes ?? []) {
    const s = parseShapeVal(v);
    if (!s) continue;
    const at: P = [ox + p[0], oy + p[1]];
    d = placeShape(d, at, s.id, s.rot, s.mat) ?? d;
    if (sym !== 'none') {
      const mm = mirrorShape(sym, mw, mh, at, s.id, s.rot);
      if (mm.at[0] !== at[0] || mm.at[1] !== at[1] || mm.rot !== s.rot) d = placeShape(d, mm.at, s.id, mm.rot, s.mat) ?? d;
    }
  }
  if (c.styles?.length) {
    const rec = { ...(d.wallStyle ?? {}) };
    for (const { p, v } of c.styles) {
      const x = ox + p[0], y = oy + p[1];
      rec[key(x, y)] = v;
      if (sym === 'mirror') rec[key(mw - 1 - x, y)] = turnStyle(v, 'fx');
      if (sym === 'rotate') rec[key(mw - 1 - x, mh - 1 - y)] = turnStyle(turnStyle(v, 'cw'), 'cw');
    }
    d = { ...d, wallStyle: rec };
  }
  return d;
}

/* ---------- tile walls to a rounded CAD shape (Round corners… on a picked block) ---------- */

/* The wall tiles among `cells` (squares and corner tiles, not curved pieces) made one CAD shape per material, outlined
   exactly and every corner rounded to `radius` (a precise fillet, kept live so it can be changed later), the tiles
   cleared to floor. Material and style go with them. The new map, or why not. */
export function tilesToCad(def: MapDef, cells: P[], radius: number, smooth = false): { def: MapDef; made: number } | string {
  const { w, h } = size(def);
  const pieceCells = new Set<string>();
  for (const pc of piecesOf(def)) for (const [x, y] of coverCells(pc)) pieceCells.add(key(x, y));
  const groups = new Map<string, { cells: P[]; styles: Map<string, number> }>();
  for (const [x, y] of cells) {
    const c = def.tiles[y]?.[x];
    if (!isWallTile(c) || pieceCells.has(key(x, y))) continue;
    const m = matOf(def, c, x, y) ?? '';
    const g = groups.get(m) ?? { cells: [] as P[], styles: new Map<string, number>() };
    g.cells.push([x, y]);
    const st = def.wallStyle?.[key(x, y)];
    if (st) g.styles.set(st, (g.styles.get(st) ?? 0) + 1);
    groups.set(m, g);
  }
  if (!groups.size) return 'Pick a block of wall tiles first.';
  /* each cell's solid part, clockwise: a square, or a corner tile's triangle */
  const solid = (x: number, y: number, c: string): Pt[] => {
    const A: Pt = [x, y], B: Pt = [x + 1, y], Cc: Pt = [x + 1, y + 1], D: Pt = [x, y + 1];
    return c === '7' ? [A, B, D] : c === '9' ? [A, B, Cc] : c === '1' ? [A, Cc, D] : c === '3' ? [B, Cc, D] : [A, B, Cc, D];
  };
  let out = def;
  const rows = def.tiles.map((r) => r.split(''));
  const wallMat = { ...(def.wallMat ?? {}) }, wallStyle = { ...(def.wallStyle ?? {}) };
  const add: DrawnWall[] = [];
  for (const [m, g] of groups) {
    const path: NonNullable<DrawnWall['path']> = [];
    for (const [x, y] of g.cells) {
      const poly = solid(x, y, rows[y][x]);
      poly.forEach((p, i) => path.push([i ? 'L' : 'M', p[0], p[1]] as PathCmd));
      path.push(['Z']);
    }
    const style = [...g.styles.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    /* one nonzero union of every cell, flattened into its outline (fewest points), then rounded live */
    const baked = bake({ path, nz: 1 }, { w, h });
    const mods = radius > 0 ? [{ k: 'fillet' as const, r: Math.round(radius * 1024) / 1024, fit: 1 as const, ...(smooth ? { sq: 1 as const } : {}) }] : undefined;
    const node: DrawnWall = { ...baked, ...(mods ? { mods } : {}), ...(m ? { mat: m as WallMat } : {}), ...(style ? { style: parseStyle(style).edges ? styleStr(parseStyle(style).tex, trimStr(parseStyle(style).spec)) : style } : {}), name: 'Rounded walls' };
    if (!node.style) delete node.style;
    const why = drawnProblem(node, w, h, def.tiles);
    if (why) return `Can't round those: ${why[0].toLowerCase()}${why.slice(1)}`;
    add.push(node);
    for (const [x, y] of g.cells) { rows[y][x] = '.'; delete wallMat[key(x, y)]; delete wallStyle[key(x, y)]; }
  }
  const list = [...(def.drawn ?? []), ...add];
  if (list.length > 100) return 'A map can have 100 drawn walls at most.';
  const over = overBudget(list, w, h);
  if (over) return over;
  out = { ...def, tiles: rows.map((r) => r.join('')), wallMat: Object.keys(wallMat).length ? wallMat : undefined, wallStyle: Object.keys(wallStyle).length ? wallStyle : undefined, drawn: list };
  return { def: out, made: add.length };
}
