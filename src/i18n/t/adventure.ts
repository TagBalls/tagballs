/* t for the 'adventure' area: registers its English and brings its own translations. Imported only by Adventures'
   pages (pages/Adventures.tsx, Adventure.tsx, AdventurePlay.tsx, game/adventureMap.tsx), so its text loads with them.
   Its JSON chunks are left out of the page's shared loader (client/lib/i18n.ts) and of AREAS (langs.ts OWN_AREAS), so
   the entry every page loads carries nothing for Adventures. A language's copy goes in as this area's fallback text
   (core.ts: keys are 'adventure.*' only) and goes back to English when English is on; useAdventureCopy draws the pages
   again when a chunk arrives (the i18n/t/series.ts pattern). */
import { useSyncExternalStore } from 'react';
import { area, getLang, onLang, type Catalog } from '../core';
import type { Lang } from '../langs';
import en from '../en/adventure';

const CHUNKS = import.meta.glob<{ default: Catalog }>('../locales/*/adventure.json');
export const t = area('adventure', en);

const got = new Map<Lang, Catalog>();
let ver = 0;
const subs = new Set<() => void>();
const use = (cat: Catalog) => {
  area('adventure', { ...en, ...cat });
  ver++;
  subs.forEach((f) => f());
};
function follow() {
  const l = getLang();
  const have = l === 'en' ? en : got.get(l);
  if (have) return use(have);
  const f = CHUNKS[`../locales/${l}/adventure.json`];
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

/* (Adventures' pages: drawn again when its language's copy arrives) */
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const now = () => ver;
export const useAdventureCopy = () => useSyncExternalStore(sub, now, now);
/* (Play's panel: its Adventures line, which loads this file only while the switch is on, pages/PlayShell.tsx) */
export const onAdventureCopy = sub;
