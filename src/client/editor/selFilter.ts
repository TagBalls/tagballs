import { isDiagChar, isSolidChar, type MapDef } from '../../shared/map';
import type { Carry } from './carry';
import { selCells, type P, type Rect } from './ops';

type SelKind = 'pieces' | 'floors' | 'walls' | 'objects';
export const SEL_KINDS: { id: SelKind; name: string; tip: string }[] = [
  { id: 'pieces', name: 'Pieces', tip: 'Pieces: flags, boosts, spikes, gates, special floors like ice and the rest of the tiles that are not wall or floor' },
  { id: 'floors', name: 'Floors', tip: 'Floors: plain floor and empty space. Off: copy, cut, Delete and moving leave the floor alone' },
  { id: 'walls', name: 'Walls', tip: 'Walls: wall tiles, corners, curved pieces and drawn walls' },
  { id: 'objects', name: 'Contraptions and objects', tip: 'Contraptions and objects: contraptions, free objects, mode pieces, tracks and map art, whatever part of them is in the box' },
];
export type SelFilter = Record<SelKind, boolean>;
export const SEL_DEFAULT: SelFilter = { pieces: true, floors: false, walls: true, objects: true };
export const SEL_ALL: SelFilter = { pieces: true, floors: true, walls: true, objects: true };
export const isAll = (f: SelFilter) => f.pieces && f.floors && f.walls && f.objects;

/* the ground: plain floor and empty space */
export const isGround = (c: string | undefined) => c === '.' || c === ' ';
/* a tile's kind for the filter */
function tileKind(c: string): SelKind {
  if (isGround(c)) return 'floors';
  if (isSolidChar(c) || isDiagChar(c)) return 'walls';
  return 'pieces';
}

/* the cells of `r` the filter takes, as a selection with the same box (a floor cell with a sign or a spawn area's
   middle on it counts as a piece) */
export function filterSel(def: MapDef, r: Rect, f: SelFilter): Rect {
  if (isAll(f)) return r;
  const cells: P[] = [];
  let all = true;
  const zones = new Set((def.spawnZones ?? []).map((z) => `${z.x},${z.y}`));
  for (const [x, y] of selCells(r)) {
    const c = def.tiles[y]?.[x];
    const k = c === undefined ? null : tileKind(c);
    const ok = !!k && (f[k] || (k === 'floors' && f.pieces && (def.signs?.[`${x},${y}`] !== undefined || zones.has(`${x},${y}`))));
    if (ok) cells.push([x - r.x, y - r.y]);
    else all = false;
  }
  if (all && !r.cells) return r;
  return { x: r.x, y: r.y, w: r.w, h: r.h, cells };
}
/* what the filter keeps of a carry (editor/carry.ts): drawn walls are walls, the rest are contraptions and objects */
export function filterCarry(c: Carry | null, f: SelFilter): Carry | null {
  if (!c) return null;
  const o = f.objects;
  const out: Carry = { objs: o ? c.objs : [], cts: o ? c.cts : [], marks: o ? c.marks : [], tracks: o ? c.tracks : [], race: o ? c.race : [], art: o ? c.art : [], drawn: f.walls ? c.drawn : [] };
  return Object.values(out).some((v) => v.length) ? out : null;
}

/* the filter in words, for the status line: "everything", "everything but floor", "floors only", "pieces and walls" */
export function filterText(f: SelFilter): string {
  if (isAll(f)) return 'everything';
  const on = SEL_KINDS.filter((k) => f[k.id]).map((k) => (k.id === 'objects' ? 'contraptions and objects' : k.name.toLowerCase()));
  if (!on.length) return 'nothing';
  if (on.length === 1) return `${on[0]} only`;
  if (on.length === 3 && !f.floors) return 'everything but floor';
  return `${on.slice(0, -1).join(', ')} and ${on[on.length - 1]}`;
}

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
/* what a selection holds, after the filter: "12 tiles, 3 contraptions, 2 objects", "214 floor tiles" */
export function selSummary(def: MapDef, r: Rect, c: Carry | null): string {
  let tiles = 0, floor = 0, empty = 0;
  for (const [x, y] of selCells(r)) {
    const ch = def.tiles[y]?.[x];
    if (ch === undefined) continue;
    if (ch === '.') floor++;
    else if (ch === ' ') empty++;
    else tiles++;
  }
  const objs = (c?.objs.length ?? 0) + (c?.marks.length ?? 0) + (c?.tracks.length ?? 0) + (c?.race.length ?? 0) + (c?.art.length ?? 0);
  const parts = [
    tiles ? n(tiles, 'tile', 'tiles') : '',
    floor ? n(floor, 'floor tile', 'floor tiles') : '',
    c?.cts.length ? n(c.cts.length, 'contraption', 'contraptions') : '',
    objs ? n(objs, 'object', 'objects') : '',
    c?.drawn.length ? n(c.drawn.length, 'drawn wall', 'drawn walls') : '',
  ].filter(Boolean);
  if (!parts.length) return empty ? n(empty, 'empty tile', 'empty tiles') : 'Nothing';
  return parts.join(', ');
}
