/* Short keys in builds: every message key ('account.settings.savedInThisBrowserSign')
   becomes an 8-character id ('k1x9q2ab') in the built code, the English catalogues and the translation chunks alike,
   so a key is not written out twice (at its call and in its catalogue) in what the page downloads. Measured with the
   conversion applied: the first page's JS was +22.9 KB gzipped over today without this, about +12 KB with it.
   An id is a hash of its key alone, so it is the same in every build while the key is (cached chunks stay
   valid); two keys with one hash (none today) are told apart by a digit, in key order.
   Left as they are: the server lines (their codes come over the wire: 'server.' + code) and the keys under
   scripts/i18n/allow.json dynamicKeys (built at run time). The dev server keeps the full keys. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const ROOT = new URL('../../', import.meta.url).pathname;
const EN = join(ROOT, 'src/i18n/en');
/* a key as the catalogues write it: area.component.slug */
const KEY = /(['"`])([a-z]+(?:\.[A-Za-z0-9_]+){2,})\1/g;

/* 53 bits of two FNV-1a hashes, in base 36: k and 7 characters */
function idOf(key: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  const n = (a >>> 0) * 0x200000 + (b >>> 11);
  return `k${n.toString(36).padStart(11, '0').slice(-7)}`;
}

/* key -> id for every key that may be shortened (keys given in any order; the result depends on the set only for
   two keys that hash alike) */
function shortMap(keys: Iterable<string>, keep: (k: string) => boolean = () => false): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const k of [...new Set(keys)].sort()) {
    if (keep(k)) continue;
    let id = idOf(k);
    for (let i = 0; used.has(id); i++) id = `${idOf(k)}${i}`;
    used.add(id);
    out.set(k, id);
  }
  return out;
}

/* the keys in the English catalogues (one per line: scripts/i18n-test.ts keeps them so) */
function catalogueKeys(): string[] {
  const keys: string[] = [];
  if (!existsSync(EN)) return keys;
  for (const f of readdirSync(EN).filter((n) => n.endsWith('.ts'))) for (const m of readFileSync(join(EN, f), 'utf8').matchAll(/^ {2}'([^']+)':/gm)) keys.push(m[1]);
  return keys;
}
function keepKey(): (k: string) => boolean {
  let dyn: string[] = [];
  try {
    dyn = (JSON.parse(readFileSync(join(ROOT, 'scripts/i18n/allow.json'), 'utf8')) as { dynamicKeys?: string[] }).dynamicKeys ?? [];
  } catch {
    /* no allow-list: nothing is dynamic */
  }
  return (k) => k.startsWith('server.') || dyn.some((d) => k.startsWith(d));
}

/* a module's code with its keys shortened */
function shortenCode(code: string, map: Map<string, string>): string {
  return code.replace(KEY, (all, q: string, k: string) => {
    const id = map.get(k);
    return id ? `${q}${id}${q}` : all;
  });
}
/* a translation chunk (JSON) with its keys shortened */
function shortenJson(json: string, map: Map<string, string>): string {
  const o = JSON.parse(json) as Record<string, string>;
  return JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [map.get(k) ?? k, v])));
}

export function i18nShortKeys(): Plugin {
  let map = new Map<string, string>();
  const src = join(ROOT, 'src') + '/';
  return {
    name: 'tagballs-i18n-short-keys',
    apply: 'build',
    /* (before Vite's own JSON and TS handling: it sees the files as written) */
    enforce: 'pre',
    buildStart() {
      /* (TB_SHORT_KEYS=0: full keys in a build, to compare or debug) */
      map = process.env.TB_SHORT_KEYS === '0' ? new Map() : shortMap(catalogueKeys(), keepKey());
    },
    transform(code, id) {
      const file = id.split('?')[0];
      if (!file.startsWith(src) || !map.size) return null;
      if (/\/src\/i18n\/locales\/[^/]+\/[^/]+\.json$/.test(file)) return { code: shortenJson(code, map), map: null };
      if (!/\.(tsx?|mts|jsx?)$/.test(file) || !code.includes('.')) return null;
      const out = shortenCode(code, map);
      return out === code ? null : { code: out, map: null };
    },
  };
}
