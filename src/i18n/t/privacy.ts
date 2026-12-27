/* t for the 'privacy' area: registers its English and brings its own translations, as i18n/t/series.ts does. Imported
   only by Settings > Privacy (ui/privacy.tsx), so its text loads with it and the entry every page loads carries none of
   it (langs.ts OWN_AREAS; client/lib/i18n.ts leaves its JSON out). usePrivacyCopy draws the tab again when a chunk
   arrives. */
import { useSyncExternalStore } from 'react';
import { area, getLang, onLang, type Catalog } from '../core';
import type { Lang } from '../langs';
import en from '../en/privacy';

const CHUNKS = import.meta.glob<{ default: Catalog }>('../locales/*/privacy.json');
export const t = area('privacy', en);

const got = new Map<Lang, Catalog>();
let ver = 0;
const subs = new Set<() => void>();
const use = (cat: Catalog) => {
  area('privacy', { ...en, ...cat });
  ver++;
  subs.forEach((f) => f());
};
function follow() {
  const l = getLang();
  const have = l === 'en' ? en : got.get(l);
  if (have) return use(have);
  const f = CHUNKS[`../locales/${l}/privacy.json`];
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

/* (the tab: drawn again when its language's copy arrives) */
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const now = () => ver;
export const usePrivacyCopy = () => useSyncExternalStore(sub, now, now);
