/* t for the 'series' area: registers its English and brings its own translations. Imported only by the race series'
   part (game/modes/raceSeriesUi.tsx), so its text loads with it. Its JSON chunks are left out of the page's shared
   loader (client/lib/i18n.ts) and of AREAS (langs.ts OWN_AREAS), so the entry every page loads carries nothing for a
   race series while it is off. A language's copy goes in as this area's fallback text (core.ts: keys are 'series.*'
   only) and goes back to English when English is on; useSeriesCopy draws the part again when a chunk arrives. */
import { useSyncExternalStore } from 'react';
import { area, getLang, onLang, type Catalog } from '../core';
import type { Lang } from '../langs';
import en from '../en/series';

const CHUNKS = import.meta.glob<{ default: Catalog }>('../locales/*/series.json');
export const t = area('series', en);

const got = new Map<Lang, Catalog>();
let ver = 0;
const subs = new Set<() => void>();
const use = (cat: Catalog) => {
  area('series', { ...en, ...cat });
  ver++;
  subs.forEach((f) => f());
};
function follow() {
  const l = getLang();
  const have = l === 'en' ? en : got.get(l);
  if (have) return use(have);
  const f = CHUNKS[`../locales/${l}/series.json`];
  if (!f) return use(en);
  void f().then(
    (m) => {
      got.set(l, m.default);
      if (getLang() === l) follow();
    },
    () => {},
  );
}
onLang(follow);
follow();

/* (the series' part: drawn again when its language's copy arrives) */
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const now = () => ver;
export const useSeriesCopy = () => useSyncExternalStore(sub, now, now);
