/* The editor's View panel (viewPanel.tsx): show, hide, lock and solo kinds of map content while editing, as design
   tools' layers do, so you can work on one thing at a time. These are editing filters only: nothing here is ever
   saved in the map. (The map's floors and planes are MapDef.layers, the Layers bar; filters apply within the floor
   you're on.) Pure functions, so tests can drive them. */
import { LEGEND, type MapDef } from '../../shared/map';

export type ViewKind = 'walls' | 'floor' | 'flags' | 'powerups' | 'shapes' | 'styles' | 'signs' | 'wires' | 'gravity';
export const VIEW_KINDS: { id: ViewKind; name: string; tip: string }[] = [
  { id: 'walls', name: 'Walls and tiles', tip: 'Walls, corners, one-way walls, curved pieces' },
  { id: 'floor', name: 'Floor pieces', tip: 'Boosts, conveyors, spikes, bombs, portals, gates and more' },
  { id: 'flags', name: 'Flags and spawns', tip: 'Flags, spawns, end zones, speed tiles, checkpoints' },
  { id: 'powerups', name: 'Powerups', tip: 'Powerup orbs' },
  { id: 'shapes', name: 'Shapes', tip: 'Drawn walls (the Draw wall tool)' },
  { id: 'styles', name: 'Wall styles', tip: 'Textures and trims (looks only)' },
  { id: 'signs', name: 'Signs', tip: 'Signs on tiles' },
  { id: 'wires', name: 'Wires', tip: 'Button links and portal pairs' },
  { id: 'gravity', name: 'Gravity pieces', tip: 'Loops, springs, fans, rails and other gravity pieces' },
];

export interface ViewState {
  open: boolean;
  hide: ViewKind[];
  lock: ViewKind[];
  solo: ViewKind | null;
  /* the palette shows only the solo'd kind's tiles */
  palette: boolean;
}
const VIEW_OFF: ViewState = { open: false, hide: [], lock: [], solo: null, palette: true };
const KEY = 'tb.editor.view';
export function readView(): ViewState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!v || typeof v !== 'object') return VIEW_OFF;
    const ok = (a: unknown) => (Array.isArray(a) ? a.filter((k): k is ViewKind => VIEW_KINDS.some((x) => x.id === k)) : []);
    return { open: !!v.open, hide: ok(v.hide), lock: ok(v.lock), solo: VIEW_KINDS.some((x) => x.id === v.solo) ? v.solo : null, palette: v.palette !== false };
  } catch {
    return VIEW_OFF;
  }
}
export function writeView(v: ViewState) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* this visit only */ }
}

/* the kind a tile belongs to (floor and empty space belong to none: they're what's left when something goes) */
export function kindOfChar(c: string | undefined): ViewKind | null {
  if (!c || c === '.' || c === ' ' || c === '_') return null;
  if (c === '%') return 'powerups';
  const g = LEGEND[c]?.group;
  if (g === 'Basics') return 'walls';
  if (g === 'Flags' || g === 'Teams') return 'flags';
  if (g === 'Gravity') return 'gravity';
  return 'floor';
}
/* every kind is shown and editable: the editor as it always was */
export const viewIdle = (v: ViewState) => !v.hide.length && !v.lock.length && !v.solo;
/* can't be picked or painted: locked, or not the solo'd kind */
export const isLocked = (v: ViewState, k: ViewKind | null) => !!k && (v.lock.includes(k) || (!!v.solo && v.solo !== k));
export const isHidden = (v: ViewState, k: ViewKind | null) => !!k && v.hide.includes(k);
export const isDimmed = (v: ViewState, k: ViewKind | null) => !!k && !!v.solo && v.solo !== k;

/* Keeps what's locked as it was: an edit (prev to next) with every locked kind's tiles, shapes, styles, signs and wires
   put back. A tile changes only when neither what was there nor what goes there is locked. */
export function guardEdit(v: ViewState, prev: MapDef, next: MapDef): MapDef {
  if (viewIdle(v) || prev === next) return next;
  let out = next;
  if (prev.tiles !== next.tiles) {
    let changed = false;
    const rows = next.tiles.map((row, y) => {
      const old = prev.tiles[y];
      if (old === undefined || row === old) return row;
      let r = '';
      for (let x = 0; x < row.length; x++) {
        const a = old[x], b = row[x];
        if (a !== b && a !== undefined && (isLocked(v, kindOfChar(a)) || isLocked(v, kindOfChar(b)))) { r += a; changed = true; } else r += b;
      }
      return r;
    });
    if (changed) out = { ...out, tiles: rows };
  }
  const keep = <K extends keyof MapDef>(kind: ViewKind, fields: K[]) => {
    if (!isLocked(v, kind)) return;
    for (const f of fields) if (out[f] !== prev[f]) out = { ...out, [f]: prev[f] };
  };
  keep('shapes', ['drawn']);
  keep('styles', ['wallStyle']);
  keep('signs', ['signs']);
  keep('wires', ['links', 'portals', 'oneWay', 'oneWayWeight']);
  keep('walls', ['shapes', 'wallMat']);
  return out;
}
/* The map as the editor shows it: hidden kinds left out (their tiles as floor, their shapes, styles and signs gone). */
export function viewDef(v: ViewState, d: MapDef): MapDef {
  if (!v.hide.length) return d;
  const hideTiles = v.hide.some((k) => k !== 'shapes' && k !== 'styles' && k !== 'signs' && k !== 'wires');
  let out: MapDef = d;
  if (hideTiles) out = { ...out, tiles: d.tiles.map((row) => row.replace(/./g, (c) => (isHidden(v, kindOfChar(c)) ? '.' : c))) };
  if (isHidden(v, 'walls')) out = { ...out, shapes: undefined, wallMat: undefined };
  if (isHidden(v, 'shapes')) out = { ...out, drawn: undefined };
  if (isHidden(v, 'styles')) out = { ...out, wallStyle: undefined };
  return out;
}
/* a picked cell counts as empty (not picked, not moved) when what's on it is locked */
export const lockedCell = (v: ViewState, d: MapDef, p: [number, number]) => isLocked(v, kindOfChar(d.tiles[p[1]]?.[p[0]]));
/* palette groups the solo'd kind paints with */
export function paletteKind(v: ViewState, group: string, chars: string[]): string[] {
  if (!v.solo || !v.palette) return chars;
  return chars.filter((c) => kindOfChar(c) === v.solo || (v.solo === 'walls' && group === 'Basics'));
}
