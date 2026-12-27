/* Every built-in map's id, name, mode and size, without the maps themselves (made by the build from shared/maps:
   scripts/lib/builtinMapFiles.ts), and where each map's own file is. A page that needs one built-in map loads it
   alone with lib/builtinMap.ts instead of all of shared/maps. Page code only: Node tests can't load this module. */
import ROWS from 'virtual:tb-builtin-index';
import type { MapMode } from '../../shared/map';

interface BuiltinInfo {
  id: string;
  name: string;
  mode: MapMode;
  /* in tiles */
  w: number;
  h: number;
  imported: boolean;
  /* in LISTED_MAPS (the built-in maps people can pick) */
  listed: boolean;
  gravity: boolean;
}
/* (row flags, as scripts/lib/builtinMapFiles.ts writes them) */
const F_IMPORTED = 1, F_LISTED = 2, F_GRAVITY = 4;
const BY_ID = new Map(ROWS.map((r) => [r[0], r]));

export const isBuiltinId = (id: string) => BY_ID.has(id);
export function builtinInfo(id: string): BuiltinInfo | null {
  const r = BY_ID.get(id);
  return r ? { id, name: r[2], mode: r[3] as MapMode, w: r[4], h: r[5], imported: !!(r[6] & F_IMPORTED), listed: !!(r[6] & F_LISTED), gravity: !!(r[6] & F_GRAVITY) } : null;
}
/* every built-in map's row, in BUILTIN_MAPS' order (the Sandbox's map picker until its maps are made: ui/SandboxPanel.tsx) */
let all: BuiltinInfo[] | null = null;
export const builtinList = (): BuiltinInfo[] => (all ??= ROWS.map((r) => builtinInfo(r[0])!));
/* the map's own file (its MapDef as JSON, long cached: the name changes with it) */
export function builtinFile(id: string): string | null {
  const r = BY_ID.get(id);
  return r ? `/assets/m/${id}-${r[1]}.json` : null;
}
