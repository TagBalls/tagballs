import type { MapDef } from './map';
import { terrainOf } from './terrain';

export type HeightDef = Pick<MapDef, 'tiles'> & Partial<Pick<MapDef, 'terrain' | 'gravity' | 'layers' | 'objects'>>;

const RAMP_RE = /[><^vAFZX]/;
const rampRows = (rows: readonly string[] | undefined) => !!rows && rows.some((r) => typeof r === 'string' && RAMP_RE.test(r));

const cache = new WeakMap<object, boolean>();
export function hasHeight(def: Partial<HeightDef> | null | undefined): boolean {
  if (!def || !Array.isArray(def.tiles) || def.gravity) return false;
  let v = cache.get(def);
  if (v !== undefined) return v;
  const floors = (def.layers ?? []).filter((l) => (l?.kind ?? 'floor') === 'floor');
  v = floors.length > 0 || !!terrainOf(def as HeightDef) || rampRows(def.tiles) || floors.some((l) => rampRows(l.tiles)) || !!def.objects?.some((o) => o?.kind === 'kicker');
  cache.set(def, v);
  return v;
}
