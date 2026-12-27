/* /switch <name>'s built-in map (ui/switchGame.tsx switchByName): by id or name, never a map retired in code or removed
   by an admin (shared/removedMaps.ts), as Pick a map (lib/mapPick.ts) and every other list leave them out */
import { BUILTIN_BY_ID } from '../../shared/maps';
import type { MapDef } from '../../shared/map';
import { isRemovedBuiltin } from '../../shared/removedMaps';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function builtinNamed(name: string): MapDef | undefined {
  const w = name.trim().toLowerCase();
  const n = norm(w);
  const map = BUILTIN_BY_ID[w] ?? Object.values(BUILTIN_BY_ID).find((m) => norm(m.name) === n);
  return map && !isRemovedBuiltin(map.id) ? map : undefined;
}
