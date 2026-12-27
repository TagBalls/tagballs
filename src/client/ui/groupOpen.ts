import { useSyncExternalStore } from 'react';

/* open or shut, wherever it was opened from */
let shown = false;
const subs = new Set<() => void>();
const setShown = (v: boolean) => {
  shown = v;
  subs.forEach((f) => f());
};
export const openGroupSettings = () => setShown(true);
export const closeGroupSettings = () => setShown(false);
export function useGroupSettingsOpen() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => shown,
  );
}

export const groupSettingsShown = () => shown;
