import { useSyncExternalStore } from 'react';
import { api, type Me } from './api';
import { dropAllKept } from './pageCache';
import { adoptAccountSettings } from './settings';
import { MAX_DEGREE } from '../../shared/protocol';
import { noteNoAnswer } from './net';

import { setSignedIn } from './visitorKeep';

let me: Me | null | undefined = undefined;
/* the session belongs to a banned account (it counts as signed out) */
let banned = false;
const subs = new Set<() => void>();

/* the signed-in player outside React; undefined while loading */
export const currentMe = () => me;
export function subscribeMe(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}
/* each answer, first: what the site keeps by itself is stored only once signed in (lib/visitorKeep.ts) */
subs.add(() => setSignedIn(!!me));

/* Offline mode (lib/offlineDrafts.ts): who was signed in on this device last time the server said, so offline edits
   in the editor queue for that account and sync once back online. Only the profile a page shows (no session, no
   cookie: those stay with the browser), cleared on sign out. */
const LAST_ME = 'tb:last-me';
function rememberMe(u: Me | null) {
  try {
    if (u) localStorage.setItem(LAST_ME, JSON.stringify(u));
    else localStorage.removeItem(LAST_ME);
  } catch {
    /* storage off: offline you're a guest */
  }
}
function lastMe(): Me | null {
  try {
    const u = JSON.parse(localStorage.getItem(LAST_ME) ?? 'null') as Me | null;
    return u && typeof u.id === 'number' && typeof u.name === 'string' ? u : null;
  } catch {
    return null;
  }
}
/* the signed-in player is the one remembered from the last time online (the server couldn't be asked) */
let fromCache = false;

export async function refreshMe() {
  const was = me;
  try {
    const r = await api<{ user: Me | null; banned?: boolean }>('/me');
    me = r.user;
    /* another account than before: page data kept as the last one goes (votes, owned items, your own maps) */
    if (was !== undefined && (was?.id ?? 0) !== (me?.id ?? 0)) dropAllKept();
    banned = !!r.banned;
    fromCache = false;
    rememberMe(me);
  } catch (e) {
    /* no network at all: the account from last time, so the editor still saves for it */
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (e instanceof TypeError) noteNoAnswer();
    const status = (e as { status?: number }).status ?? 0;
    const hiccup = status === 429 || status >= 500;
    me = offline || e instanceof TypeError ? lastMe() : hiccup ? (was ?? lastMe()) : null;
    fromCache = !!me && !hiccup;
    if (hiccup && me) {
      subs.forEach((s) => s());
      return me;
    }
  }
  adoptAccountSettings(me ? me.settings ?? {} : null, !fromCache);
  subs.forEach((s) => s());
  if (!fromCache) {}
  return me;
}

export async function signOut() {
  rememberMe(null);
  /* the account's own maps kept for offline leave this device too (lib/offlineMaps.ts) */
  void import('./offlineMaps').then((m) => m.forgetAccountMaps()).catch(() => {});
  await api('/logout', { method: 'POST' }).catch(() => {});
  await refreshMe();
}

export function useBanned() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => banned,
  );
}

export function useMe() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => me,
  );
}

/* the degree unlocks are checked against: an admin testing with everything unlocked passes them all */
const UNLOCK_LEVEL = 9999;
/* a prestiged account keeps every degree unlock (server/prestige.ts) */
export const unlockLevelOf = (me: { level: number; unlockAll?: boolean; prestige?: number } | null | undefined) =>
  me?.unlockAll ? UNLOCK_LEVEL : me?.prestige ? Math.max(me.level, MAX_DEGREE) : me?.level ?? 0;
