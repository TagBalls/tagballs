/* Pages load on first visit (their code is a separate file the first page doesn't wait for), and a link starts
   fetching its page's code when the pointer rests on it or a finger touches it (ui/bits.tsx Link), so the click
   rarely waits.
   A deploy replaces the files. The deploy keeps the previous build's files for one more deploy (scripts/carry-
   assets.mjs) and the service worker keeps the previous build's cache, so an older tab mostly still finds them; a
   tab that knows a newer build is live moves to it at its next page change (router.ts reloadOnNextNav). If a page's
   file still can't load: one more try, then lib/chunkRecovery.ts decides: another build live, one reload onto it (the
   page shows its loading screen, never a black page; once per build, so it never loops; in a game, typing or in the
   editor at the next moment that costs nothing, lib/autoUpdate.ts); the same build, the "Updating TagBalls" screen
   (ui/deployNotice.tsx), which tries again on a countdown. The failed file is asked for again past the HTTP cache
   first. Prefetches (hover, idle) never reload anything. */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

import { whenPageReady } from './pageReady';
import { freshLoad, mine, requestUpdate } from './autoUpdate';
import { decideChunkFix, RELOAD_KEY } from './chunkRecovery';
import { linkReady } from './playLinkGate';

type Loader<T> = () => Promise<{ default: T }>;
type LazyPage<T extends ComponentType<any>> = LazyExoticComponent<T> & { preload: () => void; warm: () => void };

/* the screen shown when a page's code can't load (ui/deployNotice.tsx registers it; kept out of this file's imports) */
let failedPage: ComponentType | null = null;
let offlinePage: ComponentType | null = null;
export function setFailedPages(failed: ComponentType, offline: ComponentType) {
  failedPage = failed;
  offlinePage = offline;
}

/* a page file that won't load: one reload onto a newer build (lib/chunkRecovery.ts), else a screen */
async function staleBuild<T>(e: unknown): Promise<{ default: T }> {
  const { fix, live } = await decideChunkFix(e, mine);
  /* (in a game, typing or in the editor it waits for a moment that costs nothing: lib/autoUpdate.ts) */
  if (fix === 'reload' && live && chunkReload(live)) {
    /* (the reload is coming: show the loading screen, not an error, meanwhile) */
    return new Promise(() => {});
  }
  /* offline it's the connection, not a deploy: a reload would only show the browser's offline page (and end an
     in-tab game like the Store's Fitting room) */
  const screen = navigator.onLine === false ? offlinePage : failedPage;
  if (screen) return { default: screen as unknown as T };
  throw e;
}

/* a reload onto the new build's files, at once off a game, at a safe moment in one (never mid-game); false when the
   loop guard says no. The flag names that build: never a second reload for it */
function chunkReload(live: string) {
  return requestUpdate('chunk', `chunk:${mine ?? location.pathname}`, (how) => {
    try {
      sessionStorage.setItem(RELOAD_KEY, live);
    } catch {}
    
    if (how === 'fresh') void freshLoad();
    else location.reload();
  });
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (e) => {
    /* (not prevented: the import fails as it would, and the page holds its loading screen until the load; prevented,
       the import resolved to nothing and the page threw) */
    void decideChunkFix((e as Event & { payload?: unknown }).payload, mine).then(({ fix, live }) => {
      if (fix === 'reload' && live) chunkReload(live);
    });
  });
}

export function lazyPage<T extends ComponentType<any>>(load: Loader<T>): LazyPage<T> {
  let p: Promise<{ default: T }> | null = null;
  /* (one more try after a moment: a deploy's first seconds, or a blip) */
  /* (a play link's address: the page's files come now, it runs once the link's test settings are set, lib/playLinkGate.ts) */
  const first = () => {
    const l = linkReady();
    if (!l) return load();
    warmFiles(load);
    return l.then(load);
  };
  const get = () => (p ??= first().catch(() => pause(800).then(load)).catch((e) => {
    p = null;
    throw e;
  }));
  const C = lazy(() => get().catch((e) => staleBuild<T>(e))) as LazyPage<T>;
  C.preload = () => void get().catch(() => {});
  C.warm = () => void (p || warmFiles(load));
  return C;
}

/* Warm a page without running it (the idle prefetch below): its code comes as module preloads (fetched and compiled,
   not run) and its stylesheets go into the HTTP cache, so a quiet page never pays for running code it may not open. Which files: index.html's tb-files list (vite.config.ts
   tagballs-page-files: for each page file the entry loads on demand, its static imports and stylesheets beyond the
   entry's own), keyed by the page file's name as the built loader names it (import("./Store-<hash>.js")). A loader
   whose names aren't in the list (a dev build, a list missing) warms nothing; hover still loads it as before. */
type PageFiles = { f: string[]; p: Record<string, number[]> };
let pageFiles: PageFiles | null | undefined;
const warmed = new Set<string>();
function warmFiles(load: () => unknown) {
  if (pageFiles === undefined) {
    try {
      pageFiles = JSON.parse(document.getElementById('tb-files')?.textContent ?? 'null') as PageFiles | null;
    } catch {
      pageFiles = null;
    }
  }
  const list = pageFiles;
  if (!list) return;
  for (const [, name] of String(load).matchAll(/import\(\s*["'`]\.\/([\w.-]+\.js)["'`]\s*\)/g)) {
    if (!(name in list.p)) continue;
    for (const f of [name, ...list.p[name].map((i) => list.f[i])]) {
      if (warmed.has(f)) continue;
      warmed.add(f);
      if (f.endsWith('.js')) {
        const l = document.createElement('link');
        l.rel = 'modulepreload';
        l.crossOrigin = '';
        l.fetchPriority = 'low';
        l.href = `/assets/${f}`;
        document.head.appendChild(l);
        continue;
      }
      /* (read to the end: an unread answer can stop part way, and the cache wouldn't keep the whole file) */
      void fetch(`/assets/${f}`, { credentials: 'same-origin', priority: 'low' } as RequestInit & { priority: string })
        .then((r) => r.arrayBuffer())
        .catch(() => warmed.delete(f));
    }
  }
}

/* Route prefetch: App.tsx registers which page file each path needs; Link calls prefetchRoute on hover (the page's code
   loads and runs, so the click shows it at once). The idle prefetch only warms (above): a registration without warm
   (the in-tab games' room worker, a devblog post's body) waits for a hover. */
const routes: { test: (path: string) => boolean; preload: () => void; warm?: () => void }[] = [];
export function routePrefetch(test: string | RegExp | ((path: string) => boolean), page: { preload: () => void; warm?: () => void }) {
  routes.push({ test: typeof test === 'string' ? (p) => p === test : test instanceof RegExp ? (p) => test.test(p) : test, preload: page.preload, warm: page.warm });
}
const done = new Set<string>();
const warmDone = new Set<string>();
export function prefetchRoute(to: string, warmOnly = false) {
  const path = to.split(/[?#]/)[0];
  const seen = warmOnly ? warmDone : done;
  /* (offline: not now, and it can try again once back) */
  if (seen.has(path) || done.has(path) || navigator.onLine === false) return;
  seen.add(path);
  for (const r of routes) if (r.test(path)) (warmOnly ? r.warm : r.preload)?.();
}

/* Route data prefetch: for a few pages, resting the pointer on a plain link to them (no ?query) also asks for the data
   their first view shows (App.tsx registers it; lib/api.ts prefetchApi), so the click finds it kept. Hover and touch
   only, never idle, and nothing already kept is asked again. */
const dataRoutes = new Map<string, () => void>();
export function routeData(path: string, load: () => void) {
  dataRoutes.set(path, load);
}
export function prefetchData(to: string) {
  if (navigator.onLine === false) return;
  dataRoutes.get(to)?.();
}

export function prefetchIdle(paths: string[], isGame: () => boolean) {
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || /2g/.test(conn?.effectiveType ?? '')) return;
  const idle = (f: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 5000 }) : setTimeout(f, 400));
  let i = 0;
  const next = () => {
    if (i >= paths.length) return;
    /* in a game or offline: try again later */
    if (isGame() || navigator.onLine === false || document.hidden) return void setTimeout(() => idle(next), 10_000);
    prefetchRoute(paths[i++], true);
    setTimeout(() => idle(next), 250);
  };
  /* (once the first page has drawn: lib/pageReady.ts) */
  void whenPageReady().then(() => setTimeout(() => idle(next), 3000));
}
