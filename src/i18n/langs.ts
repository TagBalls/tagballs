/* The languages the site and game can show. English is the source: every string is written in English
   first (i18n/en/*.ts) and the others are translations of it (i18n/locales/<lang>/<area>.json), each
   key falling back to English while it has no translation. */
export const LANGS = ['en', 'es', 'fr', 'pt', 'de', 'ja'] as const;
export type Lang = (typeof LANGS)[number];

/* name: what the language menu shows, in the language itself. tag: <html lang> and Intl's locale (Portuguese is
   Brazil's: the larger audience, and "você"). */
export const LANG_INFO: Record<Lang, { name: string; tag: string }> = {
  en: { name: 'English', tag: 'en' },
  es: { name: 'Español', tag: 'es' },
  fr: { name: 'Français', tag: 'fr' },
  pt: { name: 'Português', tag: 'pt-BR' },
  de: { name: 'Deutsch', tag: 'de' },
  ja: { name: '日本語', tag: 'ja' },
};

export const LANGS_READY: readonly Lang[] = ['en'];

export const AREAS = ['common', 'home', 'game', 'editor', 'tools', 'store', 'social', 'account', 'site', 'server', 'explain', 'ranked'] as const;
/* Areas that bring their own chunks with their part, outside the page's shared loader, so the entry every page loads
   carries nothing for them: 'series', a race series' setup and cards (i18n/t/series.ts); 'privacy', Settings > Privacy
   (i18n/t/privacy.ts); 'hangouts', the Hangouts page (i18n/t/hangouts.ts); 'adventure', Adventures' pages
   (i18n/t/adventure.ts). Scripts check both lists. */
const OWN_AREAS = ['series', 'privacy', 'hangouts', 'adventure'] as const;
export type Area = (typeof AREAS)[number] | (typeof OWN_AREAS)[number];

export const isLang = (v: unknown): v is Lang => typeof v === 'string' && (LANGS as readonly string[]).includes(v);

/* The first of the browser's languages we have (navigator.languages: 'de-AT' matches 'de'), else English. `from`
   narrows it to the languages on offer. */
export function pickLang(prefs: readonly string[] | undefined, from: readonly Lang[] = LANGS): Lang {
  for (const p of prefs ?? []) {
    const base = String(p).toLowerCase().split(/[-_]/)[0];
    if ((from as readonly string[]).includes(base)) return base as Lang;
  }
  return 'en';
}
