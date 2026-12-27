import { useSyncExternalStore } from 'react';

const HORN_MUTE_KEY = 'tagballs.hornMuted';
const HORN_MUTE_MAX = 500;

type Who = { id?: number; user?: string; bot?: boolean };

/* a stored list as it is read: names only, lower case, the newest 500 */
const cleanHornList = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x).map((x) => x.toLowerCase()))].slice(-HORN_MUTE_MAX) : [];

const read = () => {
  try {
    return cleanHornList(JSON.parse(localStorage.getItem(HORN_MUTE_KEY) ?? '[]'));
  } catch {
    return [];
  }
};
let names = read();
let nameSet = new Set(names);
let roomKey = '';
let roomIds = new Set<number>();
let version = 0;
const subs = new Set<() => void>();
const emit = () => {
  version++;
  subs.forEach((s) => s());
};

/* read again from storage (another tab, or a test's reload) */
function loadHornMutes() {
  names = read();
  nameSet = new Set(names);
  emit();
}

export const hornMutedNames = (): readonly string[] => names;

/* a player whose horn you muted: by account, or by id in this room for guests; never a bot */
export const isHornMuted = (p: Who | null | undefined) =>
  !!p && !p.bot && (p.user ? nameSet.has(p.user.toLowerCase()) : p.id !== undefined && roomIds.has(p.id));

/* the horn filter: is this player's horn heard (your own always is) */
export const hornHeard = (id: number, you: number, p: Who | null | undefined) => id === you || !isHornMuted(p);

/* a new game: guests' horn mutes start over */
export function setHornMuteRoom(key: string) {
  if (key === roomKey) return;
  roomKey = key;
  roomIds = new Set();
  emit();
}

export function setHornMuted(p: Who, on: boolean) {
  if (!p.user) {
    if (p.id === undefined) return;
    if (on) roomIds.add(p.id);
    else roomIds.delete(p.id);
    return emit();
  }
  const name = p.user.toLowerCase();
  names = on ? cleanHornList([...names.filter((n) => n !== name), name]) : names.filter((n) => n !== name);
  nameSet = new Set(names);
  try {
    localStorage.setItem(HORN_MUTE_KEY, JSON.stringify(names));
  } catch {
    /* private mode: it lasts this visit */
  }
  emit();
}

if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key === HORN_MUTE_KEY && loadHornMutes());

/* re-renders when a horn is muted or unmuted */
export function useHornMutes() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => version,
  );
}
