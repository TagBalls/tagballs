/* Ignore: hides a player's in-game chat, emotes and horns, and their global chat lines, for you only. Lighter than a
 block; blocked players are always hidden too.
 - Signed in: on the server (they also can't send you requests or messages; social.ts), read from the friends list.
 - Guests ignoring accounts: kept in this browser (localStorage).
 - Guest players (no account): by their id in the room, for the rest of that game. */
import { useSyncExternalStore } from 'react';
import { currentMe } from './me';
import { friendAction, socialState, useFriends } from './social';
import { setHornMuteRoom } from './hornMute';

const KEY = 'tagballs.ignored';
let local: string[] = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
  } catch {
    return [];
  }
})();
let roomKey = '';
let roomIds = new Set<number>();
let version = 0;
const subs = new Set<() => void>();
const emit = () => {
  version++;
  subs.forEach((s) => s());
};

/* lower-cased account names you don't want to see */
let cache: { at: unknown; signed: boolean; v: number; set: Set<string> } | null = null;
function hiddenNames() {
  const s = socialState();
  const signed = !!currentMe();
  if (cache && cache.at === s.friends && cache.signed === signed && cache.v === version) return cache.set;
  const names = signed ? [...(s.friends?.ignored ?? []), ...(s.friends?.blocked ?? [])].map((u) => u.name) : local;
  cache = { at: s.friends, signed, v: version, set: new Set(names.map((n) => n.toLowerCase())) };
  return cache.set;
}

export const isHiddenUser = (name: string | null | undefined) => !!name && hiddenNames().has(name.toLowerCase());

/* a player in a game: by account, or by id in this room for guests */
export const isHiddenPlayer = (p: { id: number; user?: string; bot?: boolean } | null | undefined) =>
  !!p && !p.bot && (p.user ? isHiddenUser(p.user) : roomIds.has(p.id));

/* a new game: guest ignores start over */
export function setIgnoreRoom(key: string) {
  /* (guests' horn mutes start over with them) */
  setHornMuteRoom(key);
  if (key === roomKey) return;
  roomKey = key;
  roomIds = new Set();
  emit();
}

/* Ignore or unignore. unfriend: also remove them from your friends (signed in; the caller asks first). */
export async function setIgnored(p: { id?: number; user?: string }, on: boolean, unfriend = false) {
  if (!p.user) {
    if (p.id === undefined) return;
    if (on) roomIds.add(p.id);
    else roomIds.delete(p.id);
    return emit();
  }
  if (currentMe()) {
    await friendAction(on ? 'ignore' : 'unignore', p.user, unfriend ? { unfriend: true } : {});
    return emit();
  }
  const name = p.user.toLowerCase();
  local = on ? [...new Set([...local, name])].slice(-500) : local.filter((n) => n !== name);
  try {
    localStorage.setItem(KEY, JSON.stringify(local));
  } catch {
    /* private mode: it lasts this visit */
  }
  emit();
}

/* anyone ignored or unignored (game/voiceMesh.ts: the microphone leaves their connection at once) */
export function subscribeIgnores(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

/* re-renders when anyone is ignored or unignored */
export function useIgnores() {
  /* signed in, the list lives in the friends data: load it if nothing has yet */
  useFriends();
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => version,
  );
}
