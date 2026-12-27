/* Rotation versions (server/mapPins.ts): what the map page and the server share. The version picker's rows, and a
   cheap diff between two versions of a map for "Promote to rotation" (tiles changed, objects changed). */
import type { MapDef } from './map';
import { TICK_RATE } from './constants';

/* who a deleted account's published maps are credited to (server/db.ts deleteUser, MAP_PIN_ON) */
export const DELETED_MAKER = 'Deleted player';

/* the pinned version, as the map page gets it */
export interface MapPinInfo {
  /* the version id (map_versions.id) public games play */
  version: number;
  /* when it was pinned, and by whom ('' when it was pinned by itself, on joining the rotation) */
  at: number;
  by: string;
  /* the maker saved since: the newest version isn't the pinned one */
  newer: boolean;
}

/* one row of the map page's version picker */
export interface PinVersion {
  id: number;
  at: number;
  by: string;
  note: string;
  /* the one public games play */
  pinned: boolean;
  /* the map's newest save */
  latest: boolean;
}

/* fields that aren't the layout: a change there is a settings change */
const NOT_OBJECTS = new Set(['id', 'name', 'author', 'description', 'tiles', 'mode', 'gravity', 'tags', 'source', 'game']);

interface MapDiff {
  tiles: number;
  objects: number;
  /* the size changed */
  resized: boolean;
  /* a setting changed (name, description, rules, a map-wide option) */
  settings: boolean;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* How far `b` is from `a`: tiles that differ (a size change counts the cells that came or went), and objects that came,
   went or changed (portals, links, signs, pieces and every other per-cell or listed thing). */
export function mapDiff(a: MapDef, b: MapDef): MapDiff {
  const ta = Array.isArray(a.tiles) ? a.tiles : [], tb = Array.isArray(b.tiles) ? b.tiles : [];
  let tiles = 0;
  for (let y = 0; y < Math.max(ta.length, tb.length); y++) {
    const ra = ta[y] ?? '', rb = tb[y] ?? '';
    for (let x = 0; x < Math.max(ra.length, rb.length); x++) if ((ra[x] ?? '') !== (rb[x] ?? '')) tiles++;
  }
  const resized = ta.length !== tb.length || (ta[0]?.length ?? 0) !== (tb[0]?.length ?? 0);
  let objects = 0;
  let settings = a.name !== b.name || (a.description ?? '') !== (b.description ?? '') || a.mode !== b.mode || (a.gravity ?? 0) !== (b.gravity ?? 0) || !sameJson(a.tags ?? [], b.tags ?? []) || !sameJson(a.game ?? null, b.game ?? null);
  const ra = a as unknown as Record<string, unknown>, rb = b as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (NOT_OBJECTS.has(k)) continue;
    const va = ra[k], vb = rb[k];
    if (sameJson(va ?? null, vb ?? null)) continue;
    if (Array.isArray(va) || Array.isArray(vb)) {
      /* a list: items in one and not the other, as a multiset */
      const left = new Map<string, number>();
      for (const it of Array.isArray(va) ? va : []) left.set(JSON.stringify(it), (left.get(JSON.stringify(it)) ?? 0) + 1);
      let extra = 0;
      for (const it of Array.isArray(vb) ? vb : []) {
        const key = JSON.stringify(it), n = left.get(key) ?? 0;
        if (n > 0) left.set(key, n - 1);
        else extra++;
      }
      objects += Math.max(extra, [...left.values()].reduce((s, n) => s + n, 0));
    } else if ((va && typeof va === 'object') || (vb && typeof vb === 'object')) {
      /* by cell ("x,y") or by name: keys that came, went or changed */
      const oa = (va && typeof va === 'object' ? va : {}) as Record<string, unknown>, ob = (vb && typeof vb === 'object' ? vb : {}) as Record<string, unknown>;
      for (const kk of new Set([...Object.keys(oa), ...Object.keys(ob)])) if (!sameJson(oa[kk] ?? null, ob[kk] ?? null)) objects++;
    } else settings = true;
  }
  return { tiles, objects, resized, settings };
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/* "14 tiles and 2 objects changed", "Settings changed", "No changes" */
export function mapDiffText(d: MapDiff): string {
  const parts = [d.tiles ? plural(d.tiles, 'tile') : '', d.objects ? plural(d.objects, 'object') : ''].filter(Boolean);
  if (parts.length) return `${parts.join(' and ')} changed${d.resized ? ', new size' : ''}${d.settings ? ', settings too' : ''}`;
  return d.settings ? 'Settings changed' : 'No changes';
}

export type ClearKind = 'cap' | 'finish';
export function clearKindOf(def: Pick<MapDef, 'mode'> & { goal?: unknown }): ClearKind | null {
  if (def.goal) return 'finish';
  if (def.mode === 'race') return 'finish';
  if (def.mode === 'ctf' || def.mode === 'nf' || def.mode === 'egg' || def.mode === 'rally') return 'cap';
  return null;
}

/* a clear as the editor and the map page show it */
export interface MapClear { by: string; ticks: number; at: number; kind: ClearKind; uid?: number }

export const CLEAR_FIRST = 'Clear it first: test it and finish once.';

/* a clear's time: "0:42", "1:05" */
export function fmtClear(ticks: number): string {
  const sec = Math.max(0, Math.round(ticks / TICK_RATE));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
