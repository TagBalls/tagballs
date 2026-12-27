import type { MapDef } from '../../../shared/map';
import { PLACE_BY_MAP } from '../../../shared/hangoutPlaces';
import { hasHeight, type HeightDef } from '../../../shared/mapHeight';
import type { Settings } from '../../lib/settings';
import type { ViewSetting } from './host';

/* Boostball's view when you haven't picked one there */
export const BOOST_VIEW: ViewSetting = 'chase';

type ViewSettings = Pick<Settings, 'view3d' | 'viewBoost' | 'viewByMode' | 'viewSet'>;
/* does this game keep its own view (Boostball) */
const ownViewGame = (def: Pick<MapDef, 'mode' | 'mini'> | null | undefined): boolean => !!def && def.mode === 'mini' && def.mini === 'boostball';
type ViewDef = Pick<MapDef, 'mode' | 'mini'> & { id?: string; view?: ViewSetting } & Partial<HeightDef>;
export const bestView = (def: ViewDef | null | undefined): ViewSetting | undefined => (def?.view && def.id ? def.view : undefined);
const mapKey = (def: ViewDef) => `map:${def.id}`;
const HEIGHT_VIEW: ViewSetting = 'top';
const heightView = (def: ViewDef | null | undefined): ViewSetting | undefined => {
  if (!def || !hasHeight(def)) return undefined;
  const place = def.id ? PLACE_BY_MAP[def.id] : undefined;
  return place && !place.heightTop ? undefined : HEIGHT_VIEW;
};
const mapPick = (s: ViewSettings, def: ViewDef) => (def.id ? s.viewByMode?.[mapKey(def)] : undefined);
/* the view this game plays in */
export const viewFor = (s: ViewSettings, def: ViewDef | null | undefined, low = false): ViewSetting => {
  if (ownViewGame(def)) return s.viewBoost ?? BOOST_VIEW;
  const best = bestView(def);
  const mine = def && (mapPick(s, def) || s.viewByMode?.[def.mode]);
  if (mine) return mine;
  const auto = best ?? heightView(def);
  if (auto && !low && !s.viewSet && (s.view3d ?? '2d') === '2d') return auto;
  return s.view3d ?? '2d';
};
/* the settings change for a view picked in this game (`s`: the settings now, so the other modes' picks stay); on a map
   with a best view, or one with a pick kept for it, the pick is kept for that map */
export const viewPatch = (def: ViewDef | null | undefined, v: ViewSetting, s: ViewSettings = {}): Partial<Settings> =>
  ownViewGame(def) ? { viewBoost: v } : def ? { viewByMode: { ...s.viewByMode, [bestView(def) || mapPick(s, def) ? mapKey(def) : def.mode]: v } } : { view3d: v };
