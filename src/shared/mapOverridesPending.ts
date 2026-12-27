/* The built-in map edits the page got (main.tsx, GET /api/map-overrides) until shared/maps loads and takes them
   (onOverrides, at the end of shared/maps/index.ts). Before, the page loaded shared/maps (with the map code, about
   220 KB) on every first load just to apply them, whether or not the page showed a built-in map. No runtime imports,
   so main.tsx can hold it. */
import type { MapDef } from './map';

type Overrides = Record<string, MapDef>;
let pending: Overrides | null = null;
let apply: ((o: Overrides) => void) | null = null;
/* (the edits as they came, for built-in maps loaded one at a time: client/lib/builtinMap.ts) */
let latest: Overrides | null = null;
const alsoTo = new Set<(o: Overrides) => void>();

/* the page's copy of the edits: applied now if shared/maps is here, else when it loads */
export function setPendingOverrides(o: Overrides) {
  latest = o;
  alsoTo.forEach((f) => f(o));
  if (apply) apply(o);
  else pending = o;
}
/* the edits the page has (null until they come) and a call for any that come later */
export const latestOverrides = () => latest;
export const onOverridesToo = (fn: (o: Overrides) => void) => void alsoTo.add(fn);
export const editedMap = (orig: MapDef, edit: MapDef): MapDef => ({ ...edit, id: orig.id, author: orig.author, source: orig.source, floor: orig.floor });

/* shared/maps, as it loads: takes what came before it and anything after */
export function onOverrides(fn: (o: Overrides) => void) {
  apply = fn;
  if (pending) {
    const o = pending;
    pending = null;
    fn(o);
  }
}
