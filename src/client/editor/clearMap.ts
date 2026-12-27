import { blankMap, type MapDef } from '../../shared/map';

/* what a map holds (cleared), as opposed to its settings (kept) */
const CONTENT_FIELDS = [
  'links', 'portals', 'oneWay', 'oneWayWeight', 'signs', 'holes', 'conveyorSpeed', 'tileTeam', 'bumperKick', 'wallMat', 'pieceOpts',
  'shapes', 'drawn', 'wallStyle', 'portalRest', 'portalRoute', 'tileRest', 'puPick', 'puRotate', 'buttonHold', 'spawnOpts', 'spawnZones',
  'objects', 'traps', 'tracks', 'contraptions', 'race', 'terrain', 'marks', 'art', 'place', 'shell',
] as const satisfies readonly (keyof MapDef)[];

const spaces = (rows: string[]) => rows.map((r) => ' '.repeat(r.length));

/* the map with everything on it gone */
export function clearMap(def: MapDef): MapDef {
  const out: MapDef = { ...def, tiles: spaces(def.tiles), links: [], portals: [] };
  for (const f of CONTENT_FIELDS) if (f !== 'links' && f !== 'portals') delete (out as Partial<MapDef>)[f];
  if (def.layers?.length) out.layers = def.layers.map((L) => ({ kind: L.kind, ...(L.name ? { name: L.name } : {}), tiles: spaces(L.tiles) }));
  return out;
}
/* an untitled map of empty space */
export const emptyMap = (w: number, h: number): MapDef => ({ ...blankMap(w, h), tiles: Array.from({ length: h }, () => ' '.repeat(w)) });
/* is there anything on it */
export const isClear = (def: MapDef) => def.tiles.every((r) => !r.trim()) && CONTENT_FIELDS.every((f) => { const v = def[f]; return v === undefined || (Array.isArray(v) && !v.length); }) && (def.layers ?? []).every((L) => L.tiles.every((r) => !r.trim()));
