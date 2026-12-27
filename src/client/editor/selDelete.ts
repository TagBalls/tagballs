import type { MapDef } from '../../shared/map';
import { DECOR_Q } from '../../shared/mapArt';
import { carryIn, type Carry } from './carry';
import { keepEmpty, sameMap } from './erase';
import { inSel, lift, selCells, type Rect } from './ops';
import { SEL_ALL, filterCarry, filterSel, type SelFilter } from './selFilter';

/* what a selection lifts with this filter: its tiles out of the map (`air` is open air on a stacked floor), and the
   off-grid things it holds (the editor's liftNow) */
export function liftSel(d: MapDef, r: Rect, f: SelFilter, layer: number, air: string | undefined, keepOutside: boolean) {
  const r2 = filterSel(d, r, f), carry = filterCarry(carryIn(d, r, layer), f);
  const out = lift(d, r2, keepOutside, f.floors ? air ?? ' ' : '.', keepOutside ? undefined : { floor: layer, carry });
  /* (without Floors: each tile leaves what was under it) */
  if (!f.floors && !air) out.rest = { ...out.rest, tiles: keepEmpty(d.tiles, out.rest.tiles, selCells(r2)) };
  return { ...out, r2, carry };
}

type DelStep = 'filter' | 'floor' | 'none';
/* Delete: the filter's take, else the floor */
export function deleteSel(d: MapDef, r: Rect, f: SelFilter, layer: number, air?: string): { next: MapDef; step: DelStep } {
  const a = liftSel(d, r, f, layer, air, false).rest;
  if (!sameMap(d, a)) return { next: a, step: 'filter' };
  if (!f.floors) {
    const b = liftSel(d, r, { ...f, floors: true }, layer, air, false).rest;
    if (!sameMap(d, b)) return { next: b, step: 'floor' };
  }
  return { next: d, step: 'none' };
}

export function clearSel(d: MapDef, r: Rect, layer: number, air?: string): MapDef {
  const next = liftSel(d, r, SEL_ALL, layer, air, false).rest;
  const items = next.art?.decor?.items;
  if (!items?.length) return next;
  const keep = items.filter((it) => !inSel([Math.floor(it[1] / DECOR_Q), Math.floor(it[2] / DECOR_Q)], r));
  if (keep.length === items.length) return next;
  return { ...next, art: { ...next.art!, decor: { ...next.art!.decor, items: keep } } };
}

/* Fill floor: empty space in the area becomes bare floor */
export function fillFloorSel(d: MapDef, r: Rect, air?: string): MapDef {
  const empty = air ?? ' ';
  const rows = d.tiles.map((row) => row.split(''));
  let n = 0;
  for (const [x, y] of selCells(r)) if (rows[y]?.[x] === empty) { rows[y][x] = '.'; n++; }
  return n ? { ...d, tiles: rows.map((row) => row.join('')) } : d;
}

/* what the selection bar says, without lifting anything: what Delete will do now, whether a second Delete takes the
   floor, and the counts */
interface DelPreview { step: DelStep; again: boolean; floor: number; empty: number; area: number }
export function delPreview(d: MapDef, r: Rect, f: SelFilter, carry: Carry | null, air?: string): DelPreview {
  const emptyCh = air ?? ' ';
  let floor = 0, empty = 0, area = 0;
  for (const [x, y] of selCells(r)) {
    const c = d.tiles[y]?.[x];
    if (c === undefined) continue;
    area++;
    if (c === '.') floor++;
    else if (c === emptyCh) empty++;
  }
  let takes = !!carry;
  if (!takes) for (const [x, y] of selCells(filterSel(d, r, f))) {
    const c = d.tiles[y]?.[x];
    if (c !== undefined && c !== emptyCh && (f.floors || c !== '.' || d.signs?.[`${x},${y}`] !== undefined || (d.spawnZones ?? []).some((z) => z.x === x && z.y === y))) { takes = true; break; }
  }
  const step: DelStep = takes ? 'filter' : floor ? 'floor' : 'none';
  return { step, again: step === 'filter' && !f.floors && floor > 0, floor, empty, area };
}
