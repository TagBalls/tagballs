/* t for the 'hangouts' area: registers its English and brings its own translations. Imported only by the Hangouts page
   (pages/Hangouts.tsx), so its text loads with it, as the 'series' area does (i18n/t/series.ts): its JSON chunks are left
   out of the page's shared loader (client/lib/i18n.ts) and of AREAS (langs.ts OWN_AREAS), so the entry every page loads
   carries none of it. useHangoutsCopy draws the page again when a language's chunk arrives. */
import { useSyncExternalStore } from 'react';
import { area, getLang, onLang, type Catalog } from '../core';
import type { Lang } from '../langs';
import en from '../en/hangouts';

const CHUNKS = import.meta.glob<{ default: Catalog }>('../locales/*/hangouts.json');
export const t = area('hangouts', en);

const got = new Map<Lang, Catalog>();
let ver = 0;
const subs = new Set<() => void>();
const use = (cat: Catalog) => {
  area('hangouts', { ...en, ...cat });
  ver++;
  subs.forEach((f) => f());
};
function follow() {
  const l = getLang();
  const have = l === 'en' ? en : got.get(l);
  if (have) return use(have);
  const f = CHUNKS[`../locales/${l}/hangouts.json`];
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

/* (the page: drawn again when its language's copy arrives) */
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const now = () => ver;
export const useHangoutsCopy = () => useSyncExternalStore(sub, now, now);
