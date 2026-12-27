/* Online or not, for the offline mode: the browser's own flag and its
   online/offline events, plus requests that got no answer at all while the browser still claimed a connection (a
   dead Wi-Fi, a captive portal): noteNoAnswer() counts as offline until /healthz answers again (checked every few
   seconds). A server that answers with an error isn't "offline": pages handle that as before. */
import { useSyncExternalStore } from 'react';

let online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
const subs = new Set<() => void>();
const set = (v: boolean) => {
  if (v === online) return;
  online = v;
  subs.forEach((s) => s());
};
let probe = 0;
const stopProbe = () => {
  clearInterval(probe);
  probe = 0;
};
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    stopProbe();
    set(true);
  });
  window.addEventListener('offline', () => {
    stopProbe();
    set(false);
  });
}
/* a request got no answer at all (fetch threw) although the browser says it's online */
export function noteNoAnswer() {
  if (!online || typeof window === 'undefined' || navigator.onLine === false) return;
  set(false);
  if (probe) return;
  probe = window.setInterval(() => {
    if (navigator.onLine === false) return;
    void fetch('/healthz', { cache: 'no-store' })
      /* (read to the end: lib/hello.ts) */
      .then((r) => r.arrayBuffer())
      .then(() => {
        stopProbe();
        set(true);
      })
      .catch(() => {});
  }, 8000);
}

export const isOnline = () => online;
export function onOnlineChange(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

export function useOnline() {
  return useSyncExternalStore(onOnlineChange, () => online, () => true);
}

/* fetch threw (no answer at all), as opposed to the server answering with an error */
export const isNetworkError = (e: unknown) => e instanceof TypeError || !online;
