import { cleanDecor, decorModeOf, type DecorMode } from '../../../shared/mapArt';
import type { MapDef } from '../../../shared/map';

type AutoLevel = 0 | 1 | 2;
/* (tests, benches and picture scripts: force Auto's level on every map; in a page also the global __TB_DECOR_LEVEL, set
   before load or any time after: the map picture is keyed on the level) */
const DECOR_FORCE: { lv?: AutoLevel } = {};
const forced = (): AutoLevel | undefined => {
  if (DECOR_FORCE.lv !== undefined) return DECOR_FORCE.lv;
  const g = (globalThis as { __TB_DECOR_LEVEL?: unknown }).__TB_DECOR_LEVEL;
  return g === 0 || g === 1 || g === 2 ? g : undefined;
};
export function mapAutoLevel(_def: Pick<MapDef, 'id' | 'art'>): AutoLevel {
  return forced() ?? 0;
}
export const mapDecorMode = (def: Pick<MapDef, 'art'>): DecorMode => decorModeOf(cleanDecor(def.art?.decor));
/* the maker chose Off (or the map has no props): not even the placed props */
export const mapDecorOff = (def: Pick<MapDef, 'art'>) => forced() === undefined && mapDecorMode(def) === 'off';
