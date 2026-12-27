import type { MapDef } from '../../shared/map';
import { moveCarry, type Carry } from './carry';
import { MORE_CELL_FIELDS, liftMore, placeMore, turnMore } from './clipMore';
import { clipCells, inSel, place, selOf, turnClip, turnEachClip, type P, type Rect, type Turn } from './ops';
import { keepOrder } from './keepOrder';
import { liftSel } from './selDelete';
import type { SelFilter } from './selFilter';

/* turned, flipped or nudged in place: the off-grid things a selection holds move with it, same ids (so a rider's
   track, a gear's motor and a contraption's wire to a button outside hold) */
export function moveHeld(d: MapDef, carry: Carry | null, r2: Rect, t: Turn | null, nx: number, ny: number, layer: number, dx = 0, dy = 0): MapDef {
  if (!carry) return d;
  if (!t) return moveCarry(d, carry, dx, dy);
  const inside = (p: P) => inSel(p, r2);
  const { more: all, rest: restAll } = liftMore(d, r2, inside, layer, carry);
  if (!all) return d;
  /* (only the off-grid things: per-cell settings and terrain stay with the tile lift, as before) */
  const { cells: _c, weights: _w, terrain: _t, ...more } = all;
  const rest = Object.fromEntries(Object.entries(restAll).filter(([k]) => !(MORE_CELL_FIELDS as readonly string[]).includes(k)));
  const wires = new Map((d.contraptions ?? []).filter((q) => carry.cts.includes(q.id) && q.wire && !inside([q.wire[0], q.wire[1]])).map((q) => [q.id, q]));
  let out = placeMore({ ...d, ...rest }, turnMore(more, t, r2.w, r2.h), nx, ny, 'none', layer).def;
  if (wires.size) out = { ...out, contraptions: out.contraptions?.map((q) => (wires.has(q.id) ? { ...q, wire: wires.get(q.id)!.wire, act: wires.get(q.id)!.act } : q)) };
  return out;
}

export interface TurnCtx { filter: SelFilter; layer: number; air?: string }

/* A run of turns: the turns made one after another on the selection the last one left. It remembers the map before
   the first (so lists and settings keep that map's order, editor/keepOrder.ts, even when a piece's setting goes away
   and comes back on the way round), where each cell has gone since, and the point quarter turns turn around, in half
   tiles (a box with an odd side and an even one has its middle half a tile off the grid: four turns around the same
   point land it back where it was). The editor passes it back while the map and selection are the ones it made. */
export interface TurnRun { def: MapDef; sel: Rect; origin: MapDef; cell: (p: P) => P; pv?: Pivot; n: number }
interface Pivot { px: number; py: number }
const sameRect = (a: Rect, b: Rect) => a === b || JSON.stringify(a) === JSON.stringify(b);
const live = (run: TurnRun | null | undefined, d: MapDef, r: Rect) => (run && run.n < 64 && (run.def === d || JSON.stringify(run.def) === JSON.stringify(d)) && sameRect(run.sel, r) ? run : null);
/* MORE_CELL_FIELDS (a wall's material, how long a tile rests, a powerup's pick, a button's hold, a spawn's radius) go
   with their tiles: lift leaves them, so before this a turned metal corner left its metal on its old cell */
function turnCellSettings(d: MapDef, out: MapDef, r2: Rect, t: Turn, nx: number, ny: number, layer: number): MapDef {
  const { more, rest } = liftMore(d, r2, (p) => inSel(p, r2), layer, null);
  if (!more?.cells?.length) return out;
  const kept = Object.fromEntries(MORE_CELL_FIELDS.map((f) => [f, (rest as Record<string, unknown>)[f]]));
  return placeMore({ ...out, ...kept }, turnMore({ cells: more.cells }, t, r2.w, r2.h), nx, ny, 'none', layer).def;
}

/* Turn: the selection as one piece around its middle; the map after, the selection where it landed, and the run */
export function turnSel(d: MapDef, r: Rect, t: Turn, cx: TurnCtx, run0?: TurnRun | null): { def: MapDef; sel: Rect; run: TurnRun } {
  const run = live(run0, d, r), pv = run?.pv;
  const { clip: c, rest, r2, carry } = liftSel(d, r, cx.filter, cx.layer, cx.air, true);
  const tc = turnClip(c, t);
  let nx = r.x + Math.floor((r.w - tc.w) / 2), ny = r.y + Math.floor((r.h - tc.h) / 2), out: Pivot | undefined;
  const X0 = 2 * r.x, X1 = 2 * (r.x + r.w), Y0 = 2 * r.y, Y1 = 2 * (r.y + r.h);
  if (t === 'cw') {
    out = pv ?? { px: (2 * nx + Y1 - 2 * ny + X0) / 2, py: (2 * nx + Y1 + 2 * ny - X0) / 2 };
    nx = (out.px + out.py - Y1) / 2;
    ny = (out.py - out.px + X0) / 2;
  } else if (t === 'ccw') {
    out = pv ?? { px: (2 * nx - Y0 + 2 * ny + X1) / 2, py: (2 * ny + X1 - 2 * nx + Y0) / 2 };
    nx = (out.px - out.py + Y0) / 2;
    ny = (out.py + out.px - X1) / 2;
  }
  const W = r.w, H = r.h;
  const step = (p: P): P => {
    if (!inSel(p, r2)) return p;
    const x = p[0] - r.x, y = p[1] - r.y;
    const q: P = t === 'cw' ? [H - 1 - y, x] : t === 'ccw' ? [y, W - 1 - x] : t === 'fx' ? [W - 1 - x, y] : [x, H - 1 - y];
    return [nx + q[0], ny + q[1]];
  };
  const origin = run?.origin ?? d, prev = run?.cell, cell = prev ? (p: P) => step(prev(p)) : step;
  const moved = turnCellSettings(d, moveHeld(place(rest, tc, nx, ny), carry, r2, t, nx, ny, cx.layer), r2, t, nx, ny, cx.layer);
  const def = keepOrder(origin, moved, cell);
  const sel = (r.cells && selOf(clipCells(tc).map((q): P => [nx + q[0], ny + q[1]]))) || { x: nx, y: ny, w: tc.w, h: tc.h };
  return { def, sel, run: { def, sel, origin, cell, pv: out, n: (run?.n ?? 0) + 1 } };
}

/* Turn each in place: every picked tile on its own cell; the selection stays */
export function turnEachSel(d: MapDef, r: Rect, t: Turn, cx: TurnCtx, run0?: TurnRun | null): { def: MapDef; run: TurnRun } {
  const run = live(run0, d, r), origin = run?.origin ?? d, cell = run?.cell ?? ((p: P) => p);
  const { clip: c, rest } = liftSel(d, r, cx.filter, cx.layer, cx.air, true);
  const def = keepOrder(origin, place(rest, turnEachClip(c, t), r.x, r.y), cell);
  return { def, run: { def, sel: r, origin, cell, n: (run?.n ?? 0) + 1 } };
}
