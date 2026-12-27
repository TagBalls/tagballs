import type { MapDef } from './map';
import { ruleValue, type Rules } from './rules';

type TetherMode = 'off' | 'optional' | 'locked';

/* The game's tether mode: the host's pick (custom games), else the map's own, else off. */
export function tetherMode(rules: Rules | undefined, def: Pick<MapDef, 'tether'> | null | undefined): TetherMode {
  const v = ruleValue(rules, 'tether');
  if (v === 1) return 'off';
  if (v === 2) return 'optional';
  if (v === 3) return 'locked';
  return def?.tether === 'optional' || def?.tether === 'locked' ? def.tether : 'off';
}

