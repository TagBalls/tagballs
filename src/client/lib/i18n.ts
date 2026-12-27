/* The page's side of languages: which language is on, its chunks, <html lang>, and the hook that draws
   a page again when it changes. The runtime is src/i18n/core.ts; each area's t is src/i18n/t/<area>.ts. */
import { useSyncExternalStore } from 'react';
import { getLang, langVersion, onLang, setLang, setLoader, type Catalog } from '../../i18n/core';
import { AREAS, LANGS, LANGS_READY, LANG_INFO, isLang, pickLang, type Lang } from '../../i18n/langs';
import { I18N_ON } from '../../i18n/live';
import { getSettings, onSettings, setSettings } from './settings';

/* each language's chunk per area, fetched when that area's first page loads (Vite makes one file each); an area in
   OWN_AREAS loads its own (i18n/t/series.ts, i18n/t/privacy.ts, i18n/t/hangouts.ts, i18n/t/adventure.ts) */
const CHUNKS = import.meta.glob<{ default: Catalog }>(['../../i18n/locales/*/*.json', '!../../i18n/locales/*/series.json', '!../../i18n/locales/*/privacy.json', '!../../i18n/locales/*/hangouts.json', '!../../i18n/locales/*/adventure.json']);
const chunkOf = (lang: Lang, area: string) => CHUNKS[`../../i18n/locales/${lang}/${area}.json`];
setLoader(async (lang, area) => {
  const f = chunkOf(lang, area);
  return f ? (await f()).default : null;
});

const ONCE = 'tb:lang';
function tabLang(): Lang | null {
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q !== null) {
      if (isLang(q)) sessionStorage.setItem(ONCE, q);
      else sessionStorage.removeItem(ONCE);
    }
    const v = sessionStorage.getItem(ONCE);
    return isLang(v) ? v : null;
  } catch {
    return null;
  }
}
let once = tabLang();

export const offeredLangs = (): Lang[] => LANGS.filter((l) => LANGS_READY.includes(l) || l === once || l === getLang());

/* The language to show: this tab's link, else the one picked (with the settings, so it follows the account), else the
   browser's when it's on offer. The browser's guess is never saved: an account's pick arriving later wins. */
function wanted(): Lang {
  if (once) return once;
  if (!I18N_ON) return 'en';
  const s = getSettings().lang;
  if (isLang(s) && (LANGS_READY.includes(s) || s === 'en')) return s;
  return pickLang(typeof navigator !== 'undefined' ? navigator.languages : [], LANGS_READY);
}

/* the server lines by code (src/i18n/t/server.ts) load only off English: English shows the text rooms send */
let serverLines = false;
const wantServerLines = (l: Lang) => {
  if (l === 'en' || serverLines) return;
  serverLines = true;
  void import('../../i18n/t/server');
};
onLang(() => {
  document.documentElement.lang = LANG_INFO[getLang()].tag;
  wantServerLines(getLang());
});

/* the language the page starts in; langReady resolves once its chunks are in (at once for English) */
const first = wanted();
export const startLang = first;
wantServerLines(first);
export const langReady: Promise<void> = first === 'en' ? Promise.resolve() : setLang(first);
onSettings(() => {
  const w = wanted();
  if (w !== getLang()) void setLang(w);
});

/* the other areas' chunks of this language, once the page is idle, so later pages open in it at once */
if (first !== 'en') {
  const rest = () => AREAS.forEach((a) => void chunkOf(first, a)?.().catch(() => {}));
  if (typeof requestIdleCallback === 'function') requestIdleCallback(rest, { timeout: 8000 });
  else setTimeout(rest, 3000);
}

/* the menu's pick: saved with the settings; this tab's link no longer overrides it */
export function chooseLang(lang: Lang) {
  try {
    sessionStorage.removeItem(ONCE);
  } catch {
    /* storage can be unavailable */
  }
  once = null;
  setSettings({ lang });
  void setLang(lang);
}

/* the language now; a component that calls it draws again when it changes (the app's root does, so every page
   under it does: client/main.tsx) */
export function useLang(): Lang {
  useSyncExternalStore(onLang, langVersion, langVersion);
  return getLang();
}
