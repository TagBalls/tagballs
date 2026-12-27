/* The in-tab games' room worker script (game/inTab.worker.ts, about 600 KB), fetched into the HTTP cache ahead of a
   Sandbox or tutorial game by a hover on their links (lib/lazyPage.ts routePrefetch; not the idle prefetch), so the
   game's worker starts without a download. Browser builds only (its
   `?worker&url` import is Vite's); Node tests never load it. */
import url from './inTab.worker.ts?worker&url';

let asked = false;
export function prefetchRoomWorker() {
  if (asked) return;
  asked = true;
  /* (read to the end: an unread answer stops downloading part way, so the cache wouldn't get the whole file) */
  void fetch(url, { credentials: 'same-origin', priority: 'low' } as RequestInit & { priority: string })
    .then((r) => r.arrayBuffer())
    .catch(() => (asked = false));
}
