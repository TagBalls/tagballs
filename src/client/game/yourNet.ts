import { useSyncExternalStore } from 'react';

let ids: ReadonlySet<number> = new Set();
const subs = new Set<() => void>();
export function setYourNet(list: readonly number[]) {
  ids = new Set(list);
  subs.forEach((f) => f());
}
const sub = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const useYourNet = (id: number) => useSyncExternalStore(sub, () => ids.has(id));
