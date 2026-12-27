import type { MapDef } from './map';
import { ruleValue, type Rules } from './rules';

/* Team sling in a game: the host's pick (custom games), else the map's own */
export function slingOn(rules: Rules | undefined, def: Pick<MapDef, 'sling'> | null | undefined) {
  const v = ruleValue(rules, 'sling');
  if (v === 1) return false;
  if (v === 2) return true;
  return def?.sling === true;
}

