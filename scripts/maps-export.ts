/* The built-in maps' data a line's base is made from (server-rs base.rs, `tb-rooms base <line> <maps.json>`): the maps
   themselves and the lists src/shared keeps about them (each queue's rotation and saved-list keys, the For fun lists,
   the mini-games' seats and the games shown). Data only: it imports src/shared's maps modules and rustCustom.ts's
   tables, never the TypeScript room, sim or bots.
   CLI (repo root): npx tsx scripts/maps-export.ts > maps.json */
import { BUILTIN_BY_ID, LISTED_MAPS, PUBLIC_ROTATION, isMixLine, lineKeys, lineOf, mixMapOk, queueOwnsMap, rotationFor } from '../src/shared/maps';
import { QUEUES } from '../src/shared/maps/queues';
import { KEY_LINES } from '../src/shared/featured';
import { funMaps } from '../src/shared/funVote';
import { MINI_SHOWN, miniOf, miniTeamSize } from '../src/shared/minis';
import { MODE_LABEL } from '../src/shared/mapModes';
import { customOnlyMap } from '../src/shared/ballRules';
import { isRemovedBuiltin } from '../src/shared/removedMaps';
import { RUST_MAP } from '../src/server/rustCustom';

/* (every Quick Play line: the picker's queues and the daily key lines, Gravity among them, which the picker leaves out) */
const LINES = [...new Set([...QUEUES, ...KEY_LINES])];

export function adminModeMaps(queue: string) {
  const rot: Record<string, string[]> = {};
  const listed: Record<string, string[]> = {};
  for (const mode of Object.keys(MODE_LABEL)) {
    const r = PUBLIC_ROTATION.filter((id) => BUILTIN_BY_ID[id]?.mode === mode && !isRemovedBuiltin(id));
    const l = LISTED_MAPS.filter((d) => d.mode === mode && !isRemovedBuiltin(d.id)).map((d) => d.id);
    if (r.length) rot[mode] = r;
    if (l.length) listed[mode] = l;
  }
  const ids = [...new Set([...Object.values(rot).flat(), ...Object.values(listed).flat()])];
  const publicNo = ids.filter((id) => !(queueOwnsMap(queue, id) || (isMixLine(queue) && mixMapOk(id)) || !customOnlyMap(BUILTIN_BY_ID[id])));
  return { rot, listed, publicNo };
}
/* the maps of those lists a room may switch to (rot when a mode has one, else listed), in order: a base carries each
   one its catalog doesn't (modeDefs), so the switch plays at once, as the Node room's resolves a built-in at once */
export const adminModeIds = (m: ReturnType<typeof adminModeMaps>) => [...new Set(Object.keys(MODE_LABEL).flatMap((mode) => m.rot[mode] ?? m.listed[mode] ?? []))];
export function mapsExport() {
  const miniSizes: Record<string, number> = {};
  const miniMost: Record<string, number | null> = {};
  for (const [id, def] of Object.entries(BUILTIN_BY_ID)) {
    const m = miniOf(def as never);
    if (!m) continue;
    miniSizes[id] = miniTeamSize(m as never);
    /* (a mini-game's most a side, from its players line: "2 to 4 v 4") */
    miniMost[id] = Number(/to (\d+) v \d+/.exec((m as { players?: string }).players ?? '')?.[1]) || null;
  }
  return {
    maps: BUILTIN_BY_ID,
    rotations: Object.fromEntries(LINES.map((q) => [q, rotationFor(q)])),
    lineKeys: Object.fromEntries(LINES.map((q) => [q, lineKeys(q)])),
    lineOf: Object.fromEntries(LINES.map((q) => [q, lineOf(q)])),
    funMaps: funMaps(),
    miniSizes,
    miniMost,
    miniShown: MINI_SHOWN.flatMap((m) => (m.maps ?? [m.map]) as string[]),
    rustMiniGames: RUST_MAP.miniGames,
    modeMaps: Object.fromEntries(LINES.map((q) => [q, adminModeMaps(q)])),
  };
}

if (process.argv[1]?.endsWith('maps-export.ts')) process.stdout.write(JSON.stringify(mapsExport()) + '\n');
