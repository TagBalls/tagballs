import { BUILTIN_BY_ID } from './maps';
import { partyPool } from './minis';
import { customOnlyMap } from './ballRules';
import { isRemovedBuiltin } from './removedMaps';

/* the other modes' built-in maps */
const FUN_MODE_MAPS: readonly string[] = ['pitch', 'pitch-small', 'nest', 'henhouse', 'sunny-side', 'gridiron', 'meadow', 'graveyard', 'neon-yard', 'trail-ring', 'ringside', 'race-switchback'];

/* every fun choice there is: [mini-game maps, other modes' maps] */
export function funMaps(): [string[], string[]] {
  const ok = (id: string) => !!BUILTIN_BY_ID[id] && !customOnlyMap(BUILTIN_BY_ID[id]) && !isRemovedBuiltin(id);
  return [[...new Set(partyPool().map((m) => m.map))].filter(ok), FUN_MODE_MAPS.filter(ok)];
}

