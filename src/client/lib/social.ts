/* Friends and messages on the client: one small store for the friends list, the light poll (badges and toasts),
 the player card and the message dock. Signed-in players only. */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { useMe } from './me';
import { getSettings } from './settings';
import { navigate } from './router';
import type { FriendsData, Relation, SocialPoll, SocialUser } from '../../shared/social';

import { onPulse, pulseNow, startPulse } from './pulse';
import { openChatOn } from './editorChat';

export type FriendAction = 'request' | 'accept' | 'decline' | 'cancel' | 'remove' | 'block' | 'unblock' | 'ignore' | 'unignore';

/* a player seen in a game or on a page, for the card */
export interface CardPlayer {
  /* account name (users.name) */
  user: string;
  /* the name shown (display name, or the account name) */
  name: string;
  flair?: string | null;
  level?: number;
  /* the player hides their degree */
  hideLevel?: boolean;
  plus?: boolean;
  title?: string;
  /* last week's board title (shared/boardTitles.ts) */
  board?: string;
  /* opened from a forum post (pages/Forum.tsx): their forum numbers, shown on the card */
  forum?: { posts: number; thanks: number };
  /* no account: a bot or a guest gets a small card of its own (ui/social.tsx LiteCard), with user '' */
  lite?: 'bot' | 'guest';
  /* (lite cards) the player's id in this game (a guest's Whisper and Mute), a bot's level, and their ball */
  id?: number;
  botLevel?: string;
  skin?: string;
  team?: number;
}

interface SocialToast {
  key: number;
  kind: 'message' | 'request' | 'gift';
  from: SocialUser;
  text: string;
}

interface State {
  friends: FriendsData | null;
  friendsAt: number;
  poll: SocialPoll | null;
  card: { player: CardPlayer; x: number; y: number } | null;
  /* the floating thread, used on game pages so messaging doesn't leave the game */
  dock: string | null;
  toasts: SocialToast[];
  /* the thread on screen, so its messages don't toast */
  viewing: string | null;
}

let state: State = { friends: null, friendsAt: 0, poll: null, card: null, dock: null, toasts: [], viewing: null };
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  subs.forEach((s) => s());
};

/* the store outside React (game event handlers) */
export const socialState = () => state;
export function subscribeSocial(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

export function useSocial() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => state,
  );
}

/* ---------- friends ---------- */

let loading: Promise<void> | null = null;
export function loadFriends() {
  loading ??= api<FriendsData>('/friends')
    .then((d) => set({ friends: d, friendsAt: Date.now() }))
    .catch(() => {})
    .finally(() => {
      loading = null;
    });
  return loading;
}

export const FRIENDS_POLL_MS = 20_000;
/* a messages list's own look while it shows, beside the social poll's change marks */
export const MESSAGES_SAFETY_MS = 60_000;
export function loadFriendsIfOlder(ms = FRIENDS_POLL_MS - 1000) {
  return Date.now() - state.friendsAt >= ms ? loadFriends() : loading ?? Promise.resolve();
}

/* The friends list, loaded when first needed and refreshed when it's older than `maxAge`. */
export function useFriends(maxAge = 30_000) {
  const me = useMe();
  const s = useSocial();
  useEffect(() => {
    if (me && (!s.friends || Date.now() - s.friendsAt > maxAge)) void loadFriends();
  }, [me?.id]);
  return me ? s.friends : null;
}

export async function friendAction(action: FriendAction, name: string, extra: Record<string, unknown> = {}) {
  const r = await api<{ relation: Relation; data: FriendsData }>(`/friends/${action}`, { method: 'POST', body: { ...extra, name } });
  set({ friends: r.data, friendsAt: Date.now() });
  void pollNow();
  return r.relation;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function relationIn(d: FriendsData | null, myName: string | undefined, name: string): Relation | null {
  if (!d || !myName) return null;
  if (same(name, myName)) return 'self';
  if (d.blocked.some((u) => same(u.name, name))) return 'blocked';
  if (d.friends.some((u) => same(u.name, name))) return 'friend';
  if (d.outgoing.some((u) => same(u.name, name))) return 'outgoing';
  if (d.incoming.some((u) => same(u.name, name))) return 'incoming';
  return 'none';
}

/* ---------- player card and dock ---------- */

export function openCard(player: CardPlayer, e: { clientX: number; clientY: number }) {
  set({ card: { player, x: e.clientX, y: e.clientY } });
}
export const closeCard = () => state.card && set({ card: null });

export const lockerPath = () => (myName ? `/u/${encodeURIComponent(myName)}?tab=collection` : '/account');

export const isGamePath = (p = location.pathname) => p === '/play' || p === '/watch' || p.startsWith('/g/') || p.startsWith('/h/');
export function presenceParams(q = new URLSearchParams()) {
  if (navigator.webdriver) q.set('auto', '1');
  return q;
}

function openDock(name: string) {
  set({ dock: name, card: null });
}
export const closeDock = () => set({ dock: null });

let viewingEl: Element | null = null;
export function setViewing(name: string | null, el: Element | null = null) {
  viewingEl = el;
  if (state.viewing !== name) set({ viewing: name });
}
/* the thread actually on screen: none while its element is hidden (a chat inside a game kept behind another page,
   lib/gameKeep.ts, is still mounted; it mustn't swallow that person's banners and badges) */
export const viewingShown = () => (state.viewing && (!viewingEl || (viewingEl.isConnected && viewingEl.getClientRects().length > 0)) ? state.viewing : null);

/* ---------- the poll: badges, toasts, presence ---------- */

let toastKey = 0;
let seenMsg = -1;
let seenReq = -1;
let seenGift = -1;
function toast(t: Omit<SocialToast, 'key'>) {
  /* in the background: a system notification instead, when they turned those on */
  if (document.hidden) return desktopNote(t);
  const k = ++toastKey;
  set({ toasts: [...state.toasts.slice(-2), { ...t, key: k }] });
  setTimeout(() => set({ toasts: state.toasts.filter((x) => x.key !== k) }), 6000);
}
function desktopNote(t: Omit<SocialToast, 'key'>) {
  if (!getSettings().desktopNotes || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const who = t.from.displayName || t.from.name;
  try {
    const n = new Notification(t.kind === 'message' ? who : t.kind === 'gift' ? 'Gift' : 'Friend request', {
      body: t.kind === 'message' ? t.text : t.kind === 'gift' ? `${who} ${t.text.charAt(0).toLowerCase()}${t.text.slice(1)}` : `${who} sent you a friend request`,
      tag: `tb-${t.kind}-${t.from.name}`,
      icon: '/favicon.svg',
    });
    n.onclick = () => {
      window.focus();
      n.close();
      if (isGamePath()) return;
      navigate(t.kind === 'message' ? `/messages/${encodeURIComponent(t.from.name)}` : t.kind === 'gift' ? lockerPath() : '/friends');
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

/* Desktop notifications on: asks the browser; false if it said no. */
export async function askDesktopNotes() {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission().catch(() => 'denied')) === 'granted';
}

/* the bell was opened: nothing unread now */
export function clearNotes() {
  if (state.poll && state.poll.notes) set({ poll: { ...state.poll, notes: 0 } });
}

export const dismissToast = (key: number) => set({ toasts: state.toasts.filter((x) => x.key !== key) });

let signedIn = false;
/* the signed-in account name, for lockerPath */
let myName = '';

/* The social poll rides the combined poll (lib/pulse.ts): its answer comes here. Asking now (after your own action)
   asks the pulse for it fresh. */
export async function pollNow() {
  if (signedIn) pulseNow(true);
}

function takePoll(p: SocialPoll) {
  if (!signedIn) return;
  const prev = state.poll;
  /* the first poll sets where we are; only what arrives after it toasts */
  if (seenMsg >= 0) {
    for (const m of [...p.messages].reverse()) {
      const v = viewingShown();
      const open = (v && same(v, m.from.name)) || (state.dock && same(state.dock, m.from.name));
      if (m.id <= seenMsg || (open && !document.hidden)) continue;
      toast({ kind: 'message', from: m.from, text: m.invite ? 'Invited you to a game' : m.text });
    }
    for (const r of [...p.newRequests].reverse()) if (r.at > seenReq) toast({ kind: 'request', from: r, text: 'Sent you a friend request' });
    for (const g of [...(p.gifts ?? [])].reverse()) if (g.id > seenGift) toast({ kind: 'gift', from: g.from, text: `Sent you ${g.item}${g.text ? `: “${g.text}”` : ''}` });
  }
  seenGift = Math.max(seenGift, 0, ...(p.gifts ?? []).map((g) => g.id));
  seenMsg = Math.max(seenMsg, 0, ...p.messages.map((m) => m.id));
  seenReq = Math.max(seenReq, 0, ...p.newRequests.map((r) => r.at));
  set({ poll: p });
  /* something changed: the friends list is stale */
  if (state.friends && prev && (prev.requests !== p.requests || prev.unread !== p.unread || prev.blocks !== p.blocks)) void loadFriends();
}
onPulse('social', takePoll);

/* Starts and stops the poll with sign-in. Called once from main.tsx. */
export function startSocial(me: { id: number; name?: string } | null | undefined) {
  myName = me?.name ?? '';
  /* the combined poll runs for guests too (presence); it learns who you are here */
  if (me !== undefined) startPulse(me ? me.id : null);
  const now = !!me;
  if (now === signedIn) return;
  signedIn = now;
  if (!now) {
    seenMsg = seenReq = seenGift = -1;
    set({ friends: null, friendsAt: 0, poll: null, toasts: [], card: null, dock: null });
    return;
  }
}

/* you and someone: friends, asked, blocked (undefined while who you are loads) */
export function useRelation(name: string | undefined): Relation | null | undefined {
  const me = useMe();
  const friends = useFriends();
  if (me === undefined) return undefined;
  if (!me || !name) return null;
  return relationIn(friends, me.name, name);
}

/* Message: the thread page, or the dock on game pages so you stay in the game. */
export function messageUser(name: string) {
  if (isGamePath()) openDock(name);
  /* any other page with the chat bubble (playFrame.tsx SiteChatBubble): its panel on that thread, the page stays */
  else if (document.documentElement.classList.contains('site-bubble')) {
    closeCard();
    openChatOn({ kind: 'dm', name });
  } else {
    closeCard();
    navigate(`/messages/${encodeURIComponent(name)}`);
  }
}
