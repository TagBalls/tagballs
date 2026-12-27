import { useSyncExternalStore } from 'react';

const KEY = 'tb:chatClosed';
/* kept at most */
const MAX = 200;
let closed: Record<string, number> = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>;
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([k, t]) => typeof k === 'string' && typeof t === 'number')) : {};
  } catch {
    return {};
  }
})();
const subs = new Set<() => void>();
function set(next: Record<string, number>) {
  const keep = Object.entries(next).sort((a, b) => b[1] - a[1]).slice(0, MAX);
  closed = Object.fromEntries(keep);
  try {
    localStorage.setItem(KEY, JSON.stringify(closed));
  } catch {
    /* not kept; fine for this visit */
  }
  subs.forEach((f) => f());
}
export const dmKey = (name: string) => `dm:${name.toLowerCase()}`;
export const closedNow = () => closed;
export const closeChat = (key: string) => set({ ...closed, [key]: Date.now() });
export function reopenChat(key: string) {
  if (!(key in closed)) return;
  const { [key]: _gone, ...rest } = closed;
  set(rest);
}
/* closed, and nothing said in it since (`lastAt`: when its newest line was said; none: nothing yet) */
export const isClosed = (map: Record<string, number>, key: string, lastAt?: number) => key in map && (lastAt === undefined || lastAt <= map[key]);
export function useClosedChats() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => closed,
  );
}
