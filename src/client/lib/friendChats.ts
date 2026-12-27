import { useSyncExternalStore } from 'react';
import { api } from './api';
import { currentMe, subscribeMe } from './me';
import { dockAdd, dockPoke, dockTabs, fc, onDock } from './chatDock';
import { socialState, subscribeSocial } from './social';
import { closedNow } from './chatClosed';
import { getSettings } from './settings';
import { fchatTitle, type FChatSummary } from '../../shared/friendChats';

let list: FChatSummary[] | null = null;
let loading: Promise<FChatSummary[] | null> | null = null;
const subs = new Set<() => void>();
function emit() {
  fc.list = list && list.map((c) => ({ id: c.id, t: fchatTitle(c.members), m: c.members.slice(0, 2) }));
  subs.forEach((f) => f());
  dockPoke();
  look();
}
const sub = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

/* the list again from the server (one at a time; a failure keeps what was there) */
export function loadFchats(): Promise<FChatSummary[] | null> {
  loading ??= api<{ chats: FChatSummary[] }>('/fchats')
    .then((r) => {
      list = r.chats;
      emit();
      return list;
    }, () => list)
    .finally(() => {
      loading = null;
    });
  return loading;
}
/* a chat's row as last listed, changed here (a line sent, friends added) until the next list */
export function patchFchat(id: number, f: (c: FChatSummary) => FChatSummary | null) {
  if (!list) return;
  let changed = false;
  const next = list.flatMap((c) => {
    if (c.id !== id) return [c];
    const n = f(c);
    if (n !== c) changed = true;
    return n ? [n] : [];
  });
  if (!changed) return;
  list = next;
  emit();
}
export function addFchat(c: FChatSummary) {
  list = [c, ...(list ?? []).filter((x) => x.id !== c.id)];
  emit();
}
/* leave a chat: off the server, off the list (the caller closes its bubble) */
export async function leaveFchat(id: number) {
  await api(`/fchats/${id}/leave`, { method: 'POST' });
  patchFchat(id, () => null);
  void loadFchats();
}
export function useFchats() {
  return useSyncExternalStore(sub, () => list);
}

/* ---------- muted (this browser) ---------- */
const MKEY = 'tb:fchatMuted';
let muted: number[] = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(MKEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => Number.isInteger(x)).slice(-100) : [];
  } catch {
    return [];
  }
})();
export const fchatMuted = (id: number) => muted.includes(id);
export function setFchatMuted(id: number, on: boolean) {
  muted = on ? [...muted.filter((x) => x !== id), id].slice(-100) : muted.filter((x) => x !== id);
  try {
    localStorage.setItem(MKEY, JSON.stringify(muted));
  } catch {
    /* not kept; fine for this visit */
  }
  emit();
}
export function useFchatMuted() {
  return useSyncExternalStore(sub, () => muted);
}

/* ---------- the one on screen ---------- */
let open: number | null = null;
export function setFchatOpen(id: number | null) {
  if (open === id) return;
  open = id;
  emit();
}

/* ---------- unread and bubbles, from the social poll's `fc` ---------- */
/* The counts the dock and the chat button show (lib/chatDock.ts fc), without muted chats and the one on screen; and a
   bubble for a chat whose count grew (lib/chatBubbles.ts's rule for messages: not with Messages off under live banners,
   not a muted chat, not one you closed unless a line came after this page loaded) */
let seen: Map<number, number> | null = null;
export const fcCounts = () => fc.counts;
function look() {
  const poll = socialState().poll;
  const now = new Map(poll?.fc ?? []);
  const counts: Record<number, number> = {};
  let n = 0;
  for (const [id, k] of now) {
    if (id === open || muted.includes(id)) continue;
    counts[id] = k;
    n += k;
  }
  if (poll && currentMe()) {
    if (getSettings().liveMsg !== false) {
      const closed = closedNow();
      for (const [id, k] of now) if (k > (seen?.get(id) ?? 0) && !muted.includes(id) && (seen || !(`fc:${id}` in closed))) dockAdd({ kind: 'fchat', id });
    }
    seen = now;
  }
  if (n === fc.n && JSON.stringify(counts) === JSON.stringify(fc.counts)) return;
  fc.counts = counts;
  fc.n = n;
  subs.forEach((f) => f());
  dockPoke();
}
subscribeSocial(look);

/* ---------- the list follows the dock and the account ---------- */
/* a bubble for a chat not listed yet (one that just popped up, or kept from before): the list once more, at most once
   a chat */
const asked = new Set<number>();
function needed() {
  for (const t of dockTabs()) {
    const a = t.aim;
    if (a.kind === 'fchat' && !asked.has(a.id) && !list?.some((c) => c.id === a.id)) {
      asked.add(a.id);
      void loadFchats();
      return;
    }
  }
}
/* another account, or none: the last one's chats go */
let owner = currentMe()?.name ?? '';
subscribeMe(() => {
  const now = currentMe()?.name ?? '';
  if (now === owner) return;
  owner = now;
  list = null;
  seen = null;
  asked.clear();
  emit();
});
onDock(needed);
needed();
look();
