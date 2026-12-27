
/* [path prefix, how long an answer counts as fresh, ms]; the first match wins, no match: not kept */
const KINDS: [RegExp, number][] = [
  [/^\/maps\/(rotation|brief)\b/, 30_000],
  [/^\/maps(\/|\?|$)/, 45_000],
  [/^\/(leaders|rank\/)/, 60_000],
  [/^\/(profile|users\/[^/]+\/(seen|wall|bio)|clips|history|match|stats\/|achievements|claps|fun\/|pairs|compare)/, 45_000],
  [/^\/teams\/(board|[^/]+\/history)|^\/teams(\?|$)/, 45_000],
  [/^\/(store|packs\/authors)/, 60_000],
  [/^\/(wiki|updates|cups\/past|league\/boards|players\/counts|users\/browse|shared-replays|home-clips|rotation\/week|lists)/, 60_000],
  [/^\/(wall\/u\/[^/?]+\/decor|cups\/record|runs\/user\/|league\/owners\/)/, 45_000],
  [/^\/activity/, 25_000],
  [/^\/stats(\?|$)/, 50_000],
];
const MAX_ENTRIES = 150;

/* what a write can change besides its own first path part */
const KIN: Record<string, string[]> = {
  me: ['profile', 'users', 'leaders', 'store', 'achievements', 'fun', 'clips'],
  store: ['profile', 'season', 'fun'],
  welcome: ['store', 'profile'],
  maps: ['lists', 'rotation', 'profile', 'stats'],
  lists: ['maps'],
  friends: ['users', 'profile'],
  teams: ['profile'],
  clips: ['home-clips', 'profile'],
  'home-clips': ['clips'],
  fun: ['profile', 'store', 'wall'],
  wall: ['users', 'profile'],
  claps: ['profile', 'users'],
  achievements: ['profile', 'me'],
  season: ['store', 'profile'],
  market: ['store', 'profile'],
  offers: ['store'],
  /* (prestige starts your degree over: the profile, the boards and the road read it) */
  prestige: ['profile', 'users', 'leaders', 'achievements'],
};

const kept = new Map<string, { at: number; data: unknown }>();

/* localStorage tb:noPageCache = 1 turns it off (to measure without it: scripts/page-speed.mjs NOCACHE=1) */
const off = (() => {
  try {
    return localStorage.getItem('tb:noPageCache') === '1';
  } catch {
    return false;
  }
})();
export const freshFor = (path: string) => (off ? 0 : KINDS.find(([re]) => re.test(path))?.[1] ?? 0);

/* past fresh, an answer is still shown at once for this long while a new one loads quietly for next time */
const STALE_OK_MS = 5 * 60_000;

/* the kept answer for this path, and whether it's past fresh (load again quietly), or undefined */
export function cachedAnswer(key: string, path: string, now = Date.now()): { data: unknown; stale: boolean } | undefined {
  const e = kept.get(key);
  const fresh = freshFor(path);
  if (!e || !fresh || now - e.at > fresh + STALE_OK_MS) return undefined;
  kept.delete(key);
  kept.set(key, e);
  return { data: e.data, stale: now - e.at > fresh };
}

export function keepAnswer(key: string, path: string, data: unknown, now = Date.now()) {
  if (!freshFor(path)) return;
  kept.delete(key);
  kept.set(key, { at: now, data });
  while (kept.size > MAX_ENTRIES) kept.delete(kept.keys().next().value!);
}

/* drop everything under these first path parts (keys are "<region>|/<part>...") */
function dropKept(parts: string[]) {
  const set = new Set(parts);
  for (const k of [...kept.keys()]) {
    const part = k.slice(k.indexOf('|') + 2).split(/[/?]/)[0];
    if (set.has(part)) kept.delete(k);
  }
}

/* signed in, out or as someone else (lib/me.ts): nothing kept was asked as this account */
export const dropAllKept = () => kept.clear();

/* a write to `path` worked: what it could have changed */
export function wrote(path: string) {
  const part = path.slice(1).split(/[/?]/)[0];
  dropKept([part, ...(KIN[part] ?? [])]);
}

/* A page's refresh button: drops its paths and draws the page again, which loads them fresh. App keys the page on
   this, so the page's own state starts over (filters live in the address, so they stay). */
let epoch = 0;
const epochSubs = new Set<() => void>();
export function refreshPage(parts: string[]) {
  dropKept(parts);
  epoch++;
  epochSubs.forEach((f) => f());
}
export const pageEpoch = () => epoch;
export const onPageEpoch = (f: () => void) => {
  epochSubs.add(f);
  return () => void epochSubs.delete(f);
};
