import { useEffect, useState } from 'react';
import { applyUpdate, onUpdateReady } from '../lib/pwa';
/* (a newer build is live: the next page change loads it, lib/router.ts) */
import { reloadOnNextNav } from '../lib/router';
import { freshLoad, requestUpdate } from '../lib/autoUpdate';

/* shared by the notice and the footer stamp: one check for the whole page */
let staleNow = false;
const listeners = new Set<(v: boolean) => void>();
function useStale() {
  const [stale, setStale] = useState(staleNow);
  useEffect(() => {
    listeners.add(setStale);
    return () => void listeners.delete(setStale);
  }, []);
  return stale;
}
function markStale(live: string | null) {
  if (!staleNow) reloadOnNextNav((to) => void applyUpdate(to));
  staleNow = true;
  listeners.forEach((l) => l(true));
  requestUpdate('build', live ?? 'sw', (how) => void (how === 'fresh' ? freshLoad() : applyUpdate()));
}
/* the offline mode's service worker has the new build ready (lib/pwa.ts): the same, and the load swaps it in first */
onUpdateReady(() => markStale(null));

const builtAt = new Date(__BUILD_TIME__);
const builtLabel = builtAt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/* footer: which build this tab is running, and whether a newer one is live */
export function BuildStamp() {
  const stale = useStale();
  return (
    <p className={`build-stamp${stale ? ' stale' : ''}`} title={__BUILD_TIME__}>
      Build {builtLabel}
      {stale && <> · newer build is live, loads by itself · <button className="link-btn" onClick={() => void applyUpdate()}>Refresh</button></>}
    </p>
  );
}

