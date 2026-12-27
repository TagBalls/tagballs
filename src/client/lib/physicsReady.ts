import { whenPageReady } from './pageReady';
import { isTouch } from './device';

type State = 'idle' | 'loading' | 'ready' | 'failed';
let state: State = 'idle';
let error = '';
const subs = new Set<() => void>();
const set = (s: State, e = '') => {
  state = s;
  error = e;
  subs.forEach((f) => f());
};
let waiters: (() => void)[] = [];

function attempt() {
  if (state === 'loading' || state === 'ready') return;
  set('loading');
  /* (imported here: its .wasm URL imports are Vite's; only the site's page asks, pageNeedsSources) */
  import('./wasmSources')
    .then(
      () => {
        set('ready');
        const w = waiters;
        waiters = [];
        w.forEach((f) => f());
      },
      (e) => {
        console.error('The Rust modules’ loader failed to load', e);
        set('failed', String((e as Error)?.message ?? e));
      },
    );
}

/* start loading (main.tsx, at boot) */
export const loadSources = () => attempt();

/* The site's page says so once, as it boots (main.tsx, its one entry): from then a game's client waits for the sources.
   Anything else that runs a client (a test in Node, with or without a `window` of its own, where
   server/rsRoomSource.ts reads the module beside it; a worker, which sets its own sources) never waits. */
let page = false;
export const pageNeedsSources = () => void (page = true);

/* the sources are set, or nothing here waits for them */
export const sourcesReady = () => !page || state === 'ready';

/* resolves once the sources are set; a failed load waits for a retry (never rejects) */
export function whenSources(): Promise<void> {
  if (sourcesReady()) return Promise.resolve();
  attempt();
  return new Promise((r) => {
    waiters.push(r);
    /* (the first one waiting on a load that already failed: the outage screen) */
    if (waiters.length === 1) subs.forEach((f) => f());
  });
}

/* The Rust room's module (room_rs.wasm, 1.4 to 1.7 MB brotli; server/rsRoomSource.ts) on the way to a game, so a public
   game's first map predicts on Rust from its start (shared/rustSimLive.ts RUST_PREDICT; one that comes later takes over
   mid-map, client.ts rpLate): a hover or focus on Play or Play now, the Play page or a game's page opened
   (App.tsx, main.tsx). Before this it was asked for only as the game itself started (client.ts). Once, and nothing with
   the switch off; where the module is comes with lib/wasmSources.ts (attempt above loads the same chunk). */
let roomAsked = false;
export function prefetchRoomRs() {
  if (roomAsked) return;
  roomAsked = true;
  void Promise.all([import('./wasmSources'), import('../../shared/rustSimLive'), import('../../server/rsRoomSource')])
    .then(([, sw, src]) => void (sw.rustPredict.wanted() && src.roomRsModule()))
    .catch(() => (roomAsked = false));
}

/* The game's WebAssembly put in the HTTP cache from a page that isn't a game (main.tsx, shared/loadingLive.ts
   WASM_IDLE_LIVE): room_rs.wasm, once per page load, after the page has drawn and loaded and the browser is idle, at
   low priority. Bytes only, read to the end and dropped (immutable for a year, public/_headers): the first game's
   loader (prefetchRoomRs above) then fetches and compiles from the cache. Nothing on a data saver or a 2g connection,
   on a touch-only device (lib/device.ts isTouch: phones cannot play), or when a game already asked for it. (tb2.wasm went with Box2D on the page, pred-f.) */
const ROOM_RS_URL = new URL('../../server/room_rs.wasm', import.meta.url).href;
let idleAsked = false;
const drain = (url: string) =>
  fetch(url, { priority: 'low' } as RequestInit)
    .then(async (r) => {
      const rd = r.ok ? r.body?.getReader() : undefined;
      if (rd) while (!(await rd.read()).done);
    })
    .catch(() => {});
export function prefetchWasmIdle() {
  if (idleAsked || typeof fetch === 'undefined') return;
  idleAsked = true;
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || /2g/.test(conn?.effectiveType ?? '')) return;
  /* (a phone or tablet, a touch screen with no mouse, cannot play: it fetches the module only when a game or a page
     that needs it starts, never ahead; sweep SW-27, 1.89 MB) */
  if (isTouch()) return;
  const loaded = () => new Promise<void>((r) => (document.readyState === 'complete' ? r() : addEventListener('load', () => r(), { once: true })));
  const idle = () => new Promise<void>((r) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => r(), { timeout: 5000 }) : setTimeout(r, 1000)));
  void whenPageReady()
    .then(loaded)
    .then(idle)
    .then(() => {
      if (navigator.onLine === false) return;
      if (!roomAsked) void drain(ROOM_RS_URL);
    });
}
