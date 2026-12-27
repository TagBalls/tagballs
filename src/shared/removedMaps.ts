/* Built-in maps an admin removed (server/builtinRemoved.ts), as this process last heard: World reads its table, game
 rooms get the list from home base when they start and with each report (worker.ts), browsers with the built-in map
 edits (main.tsx, GET /api/map-overrides). A removed map leaves every list, rotation, pool and picker, but its bundled
 def stays (BUILTIN_BY_ID), so replays, clips, match history, records and games already set to it still load.
 No imports, so maps, minis and funVote can all read it. */
let removed: ReadonlySet<string> = new Set();

const RETIRED_BUILTINS: ReadonlySet<string> = new Set(['frostbite', 'skyway', 'hopscotch', 'watershed', 'hilltop', 'cloudburst', 'matchbox']);
/* Built-in maps the floor engine cannot play yet (port M4, plan section 0 item 12): off in every list, rotation,
   party pool and the fun vote until their milestone, never played on another engine. The Builder mini-game (welds
   between resting pieces): back with the 3D objects milestone M6. rustCustom.ts rustFloorGap refuses the same maps. */
const FLOOR_OFF_BUILTINS: ReadonlySet<string> = new Set(['mini-builder-gaps']);
export const isRemovedBuiltin = (id: string | null | undefined) => !!id && (removed.has(id) || RETIRED_BUILTINS.has(id) || FLOOR_OFF_BUILTINS.has(id));
export const removedBuiltinIds = (): string[] => [...new Set([...removed, ...RETIRED_BUILTINS, ...FLOOR_OFF_BUILTINS])];

/* replaces the list (shared/maps setRemovedBuiltins keeps it to built-in ids) */
export function setRemovedIds(ids: readonly string[]) {
  removed = new Set(ids.filter((x) => typeof x === 'string'));
}
