/* The translation runtime. Each area's English registers itself when its module loads
   (i18n/t/<area>.ts); the page (client/lib/i18n.ts) sets the language and the loader that fetches that
   language's chunk for each area seen. A key with no translation yet shows its English. Nothing here touches the
   DOM: the rooms and World use it for their English lines (i18n/server.ts). */
import { formatMsg, formatParts, partsOf, type Params } from './format';
import { LANG_INFO, type Area, type Lang } from './langs';
import common from './en/common';

export type Catalog = Readonly<Record<string, string>>;
export type { Params } from './format';

const english: Record<string, string> = {};
const seen = new Set<Area>();
/* each language's translations, every area loaded so far; tr is the current language's */
const store: Partial<Record<Lang, Record<string, string>>> = {};
let tr: Record<string, string> = {};
let cur: Lang = 'en';
let ver = 0;
const subs = new Set<() => void>();
let loader: ((lang: Lang, area: Area) => Promise<Catalog | null>) | null = null;
/* a load per language and area, once (a failed one may be tried again) */
const loads = new Map<string, Promise<void>>();

const bump = () => {
  ver++;
  subs.forEach((f) => f());
};

function load(lang: Lang, area: Area): Promise<void> {
  if (lang === 'en' || !loader) return Promise.resolve();
  const k = `${lang}/${area}`;
  let p = loads.get(k);
  if (!p) {
    p = loader(lang, area).then(
      (cat) => {
        if (!cat) return;
        store[lang] = { ...store[lang], ...cat };
        if (cur === lang) {
          tr = store[lang]!;
          bump();
        }
      },
      () => void loads.delete(k),
    );
    loads.set(k, p);
  }
  return p;
}

function register(area: Area, cat: Catalog) {
  Object.assign(english, cat);
  if (seen.has(area)) return;
  seen.add(area);
  void load(cur, area);
}
register('common', common);

/* where a language's chunk for an area comes from (the page's dynamic imports); none on the server */
export function setLoader(f: typeof loader) {
  loader = f;
}

/* Switches once every area seen so far has its chunk (or failed), so a page doesn't change half way. */
let asked = 0;
export async function setLang(lang: Lang) {
  const me = ++asked;
  await Promise.all([...seen].map((a) => load(lang, a)));
  /* (a later pick won) */
  if (me !== asked) return;
  cur = lang;
  tr = lang === 'en' ? {} : store[lang] ?? {};
  bump();
}

export const getLang = () => cur;
/* the version: changes when the language or a chunk of it arrives (useSyncExternalStore, client/lib/i18n.ts) */
export const langVersion = () => ver;
export function onLang(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

let warned: Set<string> | null = null;
/* The key's message in the current language with its values; English while it has no translation; the key itself
   if it has no English (a bug: the type checks and scripts/i18n-test.ts catch it first). */
export function translate(key: string, params?: Params): string {
  const t = tr[key];
  if (t !== undefined) return formatMsg(t, params, LANG_INFO[cur].tag);
  const e = english[key];
  if (e !== undefined) return formatMsg(e, params, 'en');
  if (!(warned ??= new Set()).has(key)) {
    warned.add(key);
    console.warn(`i18n: no message for ${key}`);
  }
  return key;
}

/* the same with parts the page draws (links, bold): tags[name] gets the text inside <name>...</name>, and a value that
   is an element goes in as it is */
function translateRich<R>(key: string, params: Record<string, unknown> | undefined, tags: Record<string, (inside: (string | R)[]) => R>): (string | R)[] {
  const t = tr[key];
  const msg = t ?? english[key];
  const nodes = msg === undefined ? null : partsOf(msg);
  if (!nodes) return [msg ?? key];
  return formatParts(nodes, params ?? {}, t !== undefined ? LANG_INFO[cur].tag : 'en', tags);
}

/* has this key a message (a server line's code the page may not know yet: i18n/server.ts) */
export const hasKey = (key: string) => key in english;

type CommonKey = keyof typeof common;
interface AreaT<K extends string> {
  (key: K | CommonKey, params?: Params): string;
  /* (values may be page parts too: an element goes in where its placeholder is). A tag's inside is text and page parts
     (any: this file knows nothing of React; client/ui/T.tsx draws the result) */
  rich(key: K | CommonKey, params: Record<string, unknown> | undefined, tags: Record<string, (inside: any[]) => unknown>): unknown[];
}
/* An area's t: registers its English, and takes only its own keys and common's (a typo is a type error). */
export function area<C extends Catalog>(name: Area, cat: C): AreaT<Extract<keyof C, string>> {
  register(name, cat);
  const t = ((key: string, params?: Params) => translate(key, params)) as AreaT<Extract<keyof C, string>>;
  t.rich = (key, params, tags) => translateRich(key, params, tags);
  return t;
}
