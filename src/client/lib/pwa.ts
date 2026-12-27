/* The offline mode's service worker, page side.
   Registered in production builds once the page has loaded. A new build found while this tab is open installs in
   the background and waits: the page loads it by itself at a moment that costs nothing (ui/UpdateNotice.tsx,
   lib/autoUpdate.ts: never mid-game), with no question. A waiting build found as a page starts is taken at once (the page came from the
   network, so it already is the new build). */

import { whenPageReady } from './pageReady';
import { onNavigate } from './router';
import { PRECACHE_CORE_LIVE } from '../../shared/loadingLive';
import { isDevGame } from '../dev/devGame';
import { keepSignedIn, readKept } from './visitorKeep';

let ready = false;
let reg: ServiceWorkerRegistration | null = null;
const subs = new Set<() => void>();
const setReady = () => {
  if (ready) return;
  ready = true;
  subs.forEach((s) => s());
};

const swSupported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');

export function registerSW() {
  if (!import.meta.env.PROD || !swSupported()) return;
  /* the desktop app's own window, and test runs that ask: no service worker */
  try {
    if (localStorage.getItem('tb:no-sw') === '1') return;
  } catch {}
  const start = async () => {
    try {
      reg = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    } catch {
      return;
    }
    /* left waiting from an earlier visit: this page is already the new build, so let it take over now */
    const firstLoad = !navigator.serviceWorker.controller;
    if (reg.waiting && !firstLoad) reg.waiting.postMessage('SKIP_WAITING');
    /* installed with an older one in charge: a new build. Found as this page started (the browser checks on every
       page load), this page already is that build (pages come from the network first): take it now. Found later:
       wait for the page's own moment (lib/autoUpdate.ts). */
    const watch = (w: ServiceWorker | null, now: boolean) => {
      if (!w) return;
      w.addEventListener('statechange', () => {
        if (w.state !== 'installed' || !navigator.serviceWorker.controller) return;
        if (now) w.postMessage('SKIP_WAITING');
        else setReady();
      });
    };
    watch(reg.installing, !firstLoad);
    reg.addEventListener('updatefound', () => watch(reg!.installing, false));
    /* look for a new build every half hour and when the tab comes back */
    setInterval(() => void reg?.update().catch(() => {}), 30 * 60_000);
    document.addEventListener('visibilitychange', () => !document.hidden && void reg?.update().catch(() => {}));
  };
  /* (once the page has drawn too: a game's page at its first frame, lib/pageReady.ts) */
  const go = () => void whenPageReady().then(() => setTimeout(start, 1500));
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}

/* Reload into the newest build: the waiting service worker takes over first, so the reload gets the new files. `to`:
   load that address instead (the next page change, router.ts reloadOnNextNav). */
export async function applyUpdate(to?: string) {
  
  const load = () => (to ? location.assign(to) : location.reload());
  const w = reg?.waiting;
  if (!w || !navigator.serviceWorker.controller) return load();
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    load();
  };
  navigator.serviceWorker.addEventListener('controllerchange', go, { once: true });
  w.postMessage('SKIP_WAITING');
  setTimeout(go, 3000);
}

export function onUpdateReady(cb: () => void) {
  if (ready) cb();
  else subs.add(cb);
}

/* PRECACHE_CORE_LIVE (shared/loadingLive.ts): the service worker's "offline" group (what offline pages need beyond the
   first page's files), asked for once the page has drawn and the browser is idle. A game pauses it at once (its own
   files and messages come first); it carries on after. Not on the device's first page load (about 5 MB brotli a new
   player's first visit doesn't need; what they open is kept as they use it): from the next load on, or at once when
   the site is installed as an app. */
const inGame = (p = location.pathname) => /^\/(play|watch|sandbox|tutorial)$|^\/(g|h)\//.test(p) || isDevGame(p);
const SEEN_KEY = 'tb:seen';
export function keepOffline() {
  if (!PRECACHE_CORE_LIVE || !import.meta.env.PROD || !swSupported()) return;
  /* (a page a service worker already runs: an earlier visit, from before this key) */
  let later = !!navigator.serviceWorker.controller;
  /* (the mark is kept for a signed-in player only, lib/visitorKeep.ts: a visitor's later loads are told by the worker
     already running) */
  try {
    later ||= !!(localStorage.getItem(SEEN_KEY) ?? readKept(SEEN_KEY));
  } catch {
    later = true;
  }
  keepSignedIn(SEEN_KEY, '1');
  let run = 0;
  let busy = 0;
  let done = false;
  const idle = (f: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 5000 }) : setTimeout(f, 400));
  const check = () => {
    const ctl = navigator.serviceWorker.controller;
    if (done || !ctl) return;
    if (inGame()) {
      if (busy) ctl.postMessage({ t: 'GROUP_PAUSE' });
      busy = 0;
      return;
    }
    /* (no answer in 5 minutes: the worker was stopped; ask again) */
    if (Date.now() - busy < 300_000 || navigator.onLine === false) return;
    busy = Date.now();
    const mine = ++run;
    const ch = new MessageChannel();
    ch.port1.onmessage = (e: MessageEvent<{ t?: string; ok?: boolean }>) => {
      if (e.data?.t !== 'GROUP' || mine !== run) return;
      busy = 0;
      done = !!e.data.ok;
    };
    ctl.postMessage({ t: 'CACHE_GROUP', group: 'offline' }, [ch.port2]);
  };
  const start = () => {
    onNavigate(() => (inGame() ? check() : setTimeout(() => idle(check), 3000)));
    void whenPageReady().then(() => setTimeout(() => {
      idle(check);
      /* (the worker may only now be in charge; a failed run tries again) */
      setInterval(() => idle(check), 15_000);
    }, 3000));
  };
  if (later) start();
  else window.addEventListener('appinstalled', start, { once: true });
}
