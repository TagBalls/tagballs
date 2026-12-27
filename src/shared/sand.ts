import { SAND_TILE } from './constants';
import type { MapDef, ParsedMap } from './map';

export { SAND_TILE };
export const SAND_DEPTHS = [0.6, 1, 1.5] as const;
export const SAND_DEPTH_NAMES = ['Light', 'Normal', 'Deep'] as const;
/* colors (pieceOpts col): beach, desert red, black sand */
export const SAND_COLORS = [0, 1, 2] as const;
export const SAND_COLOR_NAMES = ['Beach', 'Desert red', 'Black sand'] as const;
/* each color's floor, its darker and lighter shades and its grains (r, g, b) */
export const SAND_PAL: readonly { base: number[]; dark: number[]; light: number[]; grain: number[][] }[] = [
  { base: [226, 198, 140], dark: [190, 158, 100], light: [244, 226, 182], grain: [[236, 212, 160], [205, 172, 112], [248, 236, 204], [184, 150, 96]] },
  { base: [204, 112, 66], dark: [160, 78, 42], light: [232, 152, 104], grain: [[218, 128, 78], [176, 90, 50], [240, 170, 120], [150, 70, 38]] },
  { base: [58, 56, 62], dark: [34, 33, 38], light: [96, 94, 102], grain: [[72, 70, 78], [44, 43, 48], [120, 118, 126], [28, 27, 31]] },
];

const snapTo = (list: readonly number[], v: number) => list.reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), list[0]);

/* does the map (any of its layers) have sand? Cached per parsed map. */
const has = new WeakMap<ParsedMap, boolean>();
export function hasSand(m: ParsedMap): boolean {
  let v = has.get(m);
  if (v === undefined) {
    const grids = [m.grid, ...(m.layers ?? []).filter((l) => l && l !== m).map((l) => l.grid)];
    v = grids.some((g) => g.some((row) => row.includes(SAND_TILE)));
    has.set(m, v);
  }
  return v;
}

/* a sand tile's depth (1 when the map doesn't set it) and color index */
export function sandDepthAt(def: Pick<MapDef, 'pieceOpts'>, x: number, y: number): number {
  const k = def.pieceOpts?.[`${Math.floor(x)},${Math.floor(y)}`]?.k;
  return typeof k === 'number' && Number.isFinite(k) ? snapTo(SAND_DEPTHS, k) : 1;
}
export function sandColorAt(def: Pick<MapDef, 'pieceOpts'>, x: number, y: number): number {
  const c = def.pieceOpts?.[`${Math.floor(x)},${Math.floor(y)}`]?.col;
  return c === 1 || c === 2 ? c : 0;
}

/* How deep in sand a ball is: sunk 0 (out) to 1 (buried), and the sand's depth k. Top-down sunk is 1 over sand. */
interface Sunk { sunk: number; k: number }
const OUT: Sunk = { sunk: 0, k: 1 };

/* top-down: the tile under the center. m: the ball's layer's view. */
export function sandTop(m: ParsedMap, x: number, y: number): Sunk {
  const cx = Math.floor(x), cy = Math.floor(y);
  return m.grid[cy]?.[cx] === SAND_TILE ? { sunk: 1, k: sandDepthAt(m.def, cx, cy) } : OUT;
}
/* side view: the share of the ball's height [y − r, y + r] in sand tiles, down the column through its center; its depth
   is the deepest sand it touches */
export function sandSide(m: ParsedMap, x: number, y: number, r: number): Sunk {
  const cx = Math.floor(x);
  let sum = 0, k = 0;
  for (let cy = Math.floor(y - r); cy <= Math.floor(y + r); cy++) {
    if (m.grid[cy]?.[cx] !== SAND_TILE) continue;
    sum += Math.min(cy + 1, y + r) - Math.max(cy, y - r);
    k = Math.max(k, sandDepthAt(m.def, cx, cy));
  }
  return sum > 0 ? { sunk: Math.min(1, sum / (2 * r)), k } : OUT;
}

