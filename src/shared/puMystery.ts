import type { MapDef } from './map';
import { ruleValue, type Rules } from './rules';

/* an orb that's up, its kind unknown: past every 1 + POWERUPS index, so an older client draws a plain orb */
export const PU_HIDDEN = 255;

/* Mystery powerups in a game with these rules on this map: the host's pick (custom games), else the map's own. A public
   game passes no rules and isn't asked (room.puMystery). */
export function puMysteryOn(rules: Rules | undefined, def: Pick<MapDef, 'puMystery'> | null | undefined) {
  const v = ruleValue(rules, 'puMystery');
  if (v === 1) return false;
  if (v === 2) return true;
  return def?.puMystery === true;
}

/* the map default as saved: only when it changes something */
export const cleanPuMystery = (v: unknown): MapDef['puMystery'] => (v === true ? true : undefined);

/* the lobby and score bar tag (custom games only) */
export const puMysteryTags = (isPrivate: boolean, rules: Rules | undefined, def: Pick<MapDef, 'puMystery'> | null | undefined) =>
  isPrivate && puMysteryOn(rules, def) ? ['Mystery powerups'] : [];
