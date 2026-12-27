/* The built-in maps (shared/maps: about 1 MB, 86 KB brotli, nearly all of it the imported classic maps), loaded on first
   use instead of with the game page's own code: the game page asks for them as it mounts (the server sends the map
   being played), so they arrive while the game starts, and the parts that show a built-in map's name or picture draw
   without it until then. A mode's name and queue need only shared/maps/queues.ts. */
import { Fragment, createElement, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

type Maps = typeof import('../../shared/maps');
let mod: Maps | null = null;
let loading: Promise<Maps> | null = null;
const subs = new Set<() => void>();

export function loadBuiltinMaps(): Promise<Maps> {
  return (loading ??= import('../../shared/maps').then(
    (m) => {
      mod = m;
      subs.forEach((f) => f());
      return m;
    },
    (e) => {
      /* (offline or mid-deploy: the next ask tries again) */
      loading = null;
      throw e;
    },
  ));
}

/* the maps if they're here already */
export const builtinMaps = () => mod;

/* the maps once loaded (null until then); asks for them now */
export function useBuiltinMaps(): Maps | null {
  const m = useSyncExternalStore(sub, () => mod);
  useEffect(() => {
    if (!mod) void loadBuiltinMaps().catch(() => {});
  }, []);
  return m;
}
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

let filled = false;
let filling: Promise<void> | null = null;
let shownOnce = false;
let shownNow = false;
let paused: (() => void) | null = null;
const idle = (f: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 300 }) : setTimeout(f, 50));
/* the picker has the focus (on) or let it go: the lists are asked for at the first, and made only while it has it */
export function builtinListsShown(on: boolean) {
  shownNow = on;
  if (on && paused) {
    const go = paused;
    paused = null;
    idle(go);
  }
  if (on && !shownOnce) {
    shownOnce = true;
    subs.forEach((f) => f());
  }
}
function fillBuiltins(m: Maps): Promise<void> {
  return (filling ??= new Promise<void>((done) => {
    let i = 0;
    const step = () => {
      if (!shownNow) return void (paused = step);
      if (i < m.BUILTIN_PARTS.length) m.BUILTIN_PARTS[i++]();
      if (i < m.BUILTIN_PARTS.length) return void idle(step);
      filled = true;
      done();
    };
    idle(step);
  }));
}
/* the maps once every built-in list is made (null until then); nothing is loaded or made before the picker is shown */
export function useShownBuiltins(): Maps | null {
  const want = useSyncExternalStore(sub, () => shownOnce);
  const m = useSyncExternalStore(sub, () => mod);
  const [ready, setReady] = useState(filled);
  useEffect(() => {
    if (!want || ready) return;
    if (!m) return void loadBuiltinMaps().catch(() => {});
    let live = true;
    void fillBuiltins(m).then(() => live && setReady(true));
    return () => void (live = false);
  }, [want, m, ready]);
  return m && ready ? m : null;
}

/* draws its children once the maps are here (`fallback` until then), so they can read builtinMaps()! from their first
   render on, as when the maps came with the page */
export function MapsReady({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return createElement(Fragment, null, useBuiltinMaps() ? children : fallback);
}
