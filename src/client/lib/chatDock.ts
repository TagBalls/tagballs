import { useSyncExternalStore } from 'react';
import type { ChatAim } from './editorChat';

/* a chat the dock can hold: the panel's channels (lib/editorChat.ts ChatAim) and a chat with a few friends by its id
   (lib/friendChats.ts; kept here, not in ChatAim, so the editor's file is not touched) */
export type DockAim = ChatAim | { kind: 'fchat'; id: number };
import { getSettings, setSettings, type Settings } from './settings';

/* `who`: how to draw a person's bubble (their picture or ball), when known */
interface DockWho {
  name: string;
  displayName?: string | null;
  flair?: string | null;
  av?: string;
}
export interface DockTab {
  key: string;
  aim: DockAim;
  who?: DockWho;
}
/* bubbles shown; older ones fold into "+N" */
export const DOCK_SHOWN = 5;
/* kept at most */
const DOCK_MAX = 20;
const KEY = 'tb:chatBubbles';
export const dockKey = (a: DockAim) => (a.kind === 'dm' ? `dm:${a.name.toLowerCase()}` : a.kind === 'fchat' ? `fc:${a.id}` : a.kind);

interface Stored {
  owner: string;
  tabs: DockTab[];
}
const valid = (t: DockTab) => !!t && typeof t.key === 'string' && !!t.aim && typeof t.aim.kind === 'string' && t.aim.kind !== 'game';
let owner = '';
let tabs: DockTab[] = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Stored | null;
    if (!v || typeof v.owner !== 'string' || !Array.isArray(v.tabs)) return [];
    owner = v.owner;
    return v.tabs.filter(valid).slice(-DOCK_MAX);
  } catch {
    return [];
  }
})();
const subs = new Set<() => void>();
function set(next: DockTab[]) {
  tabs = next;
  try {
    if (tabs.length) localStorage.setItem(KEY, JSON.stringify({ owner, tabs } satisfies Stored));
    else localStorage.removeItem(KEY);
  } catch {
    /* not kept; fine for this visit */
  }
  subs.forEach((f) => f());
}

/* who's signed in (lowercased name, or '' signed out): another account, or none, starts with no bubbles */
export function dockOwner(name: string) {
  const n = name.toLowerCase();
  if (n === owner) return;
  owner = n;
  set([]);
}

/* an active chat: added once, at the newest end (next to the chat button); one already there stays where it is (a
   click never makes the stack jump), its picture filled in if it was missing */
export function dockAdd(aim: DockAim, who?: DockWho) {
  if (aim.kind === 'game' || !owner) return;
  const key = dockKey(aim);
  const had = tabs.find((t) => t.key === key);
  if (had) {
    if (who && !had.who) set(tabs.map((t) => (t.key === key ? { ...t, who } : t)));
    return;
  }
  set([...tabs, { key, aim, who }].slice(-DOCK_MAX));
}
export const dockClose = (key: string) => {
  if (keptKeys().includes(key)) keepChat(key, false);
  set(tabs.filter((t) => t.key !== key));
};
export const dockTabs = () => tabs;
/* Chats with a few friends: lib/friendChats.ts (loaded with the chat panel, never in every page's entry) fills `fc` and
   the dock and the chat button read it here. list: each chat's title and first two faces (null: not listed yet); counts:
   unread lines by chat and `n` in all (not muted ones, not the one on screen). dockPoke: draw again. */
export const fc: { list: { id: number; t: string; m: DockWho[] }[] | null; counts: Record<number, number>; n: number } = { list: null, counts: {}, n: 0 };
export function dockPoke() {
  tabs = tabs.slice();
  subs.forEach((f) => f());
}
export const onDock = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export function useDock() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => tabs,
  );
}

/* ---------- kept chats ---------- */
export const KEPT_MAX = 5;
/* what can be kept: a person's messages, your group and a chat with a few friends (an editing session ends with the
   editor) */
export const keepable = (a: DockAim) => a.kind === 'dm' || a.kind === 'group' || a.kind === 'fchat';
/* a stored entry ('dm:<name>', 'group', 'fc:<id>') as a chat; anything else: null */
function keptAim(k: string): DockAim | null {
  if (k === 'group') return { kind: 'group' };
  if (/^fc:[1-9]\d{0,15}$/.test(k)) return { kind: 'fchat', id: Number(k.slice(3)) };
  return k.startsWith('dm:') && k.length > 3 ? { kind: 'dm', name: k.slice(3) } : null;
}
const keptEntry = (a: DockAim) => (a.kind === 'dm' ? `dm:${a.name}` : a.kind === 'fchat' ? `fc:${a.id}` : 'group');
/* this account's kept chats as stored ('dm:<name>' with the name as written), oldest first */
function keptRaw(s: Pick<Settings, 'keptChats'> = getSettings()): string[] {
  const k = s.keptChats;
  if (!owner || !k || k.owner !== owner || !Array.isArray(k.keys)) return [];
  return k.keys.filter((x) => typeof x === 'string' && !!keptAim(x)).slice(0, KEPT_MAX);
}
/* this account's kept chats as dock keys (dm:<lowercased name>, group), oldest first */
export const keptKeys = (s?: Pick<Settings, 'keptChats'>) => keptRaw(s).map((k) => dockKey(keptAim(k)!));
/* kept chats as dock tabs (a bubble already in the dock lends its picture) */
export function keptTabs(s?: Pick<Settings, 'keptChats'>): DockTab[] {
  return keptRaw(s).map((k) => {
    const aim = keptAim(k)!;
    const key = dockKey(aim);
    return tabs.find((t) => t.key === key) ?? { key, aim };
  });
}
/* Keep open on (a chat, or its dock key) or off. On adds its bubble too; a sixth is refused (false). */
export function keepChat(chat: DockAim | string, on: boolean, who?: DockWho): boolean {
  if (!owner) return false;
  const now = keptRaw();
  const key = typeof chat === 'string' ? chat : dockKey(chat);
  const rest = now.filter((k) => dockKey(keptAim(k)!) !== key);
  if (!on) {
    if (rest.length !== now.length) setSettings({ keptChats: { owner, keys: rest } });
    return true;
  }
  /* (a key: its bubble's chat, with the name as written, else the key's) */
  const aim = typeof chat === 'string' ? tabs.find((t) => t.key === key)?.aim ?? keptAim(key) : chat;
  if (!aim || !keepable(aim)) return false;
  if (rest.length !== now.length) return true;
  if (now.length >= KEPT_MAX) return false;
  setSettings({ keptChats: { owner, keys: [...now, keptEntry(aim)] } });
  dockAdd(aim, who);
  return true;
}
/* signed out, or another account: the last one's kept chats leave this browser's copy (never saved to the account) */
export function keptOwnerCheck() {
  const k = getSettings().keptChats;
  if (k && k.owner !== owner) setSettings({ keptChats: undefined }, true);
}
/* (another tab kept or let go of a chat, or switched Chat bubbles in games: this tab follows, so a game in another tab
   shows it at once and this tab's next change starts from the same list; set as this tab's own change, so its copy of
   what the account holds follows too and its next change is saved) */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== 'tagballs.settings' || !e.newValue) return;
    try {
      const v = JSON.parse(e.newValue) as Partial<Settings>;
      const now = getSettings();
      const patch: Partial<Settings> = {};
      if (JSON.stringify(v.keptChats) !== JSON.stringify(now.keptChats)) patch.keptChats = v.keptChats;
      if (typeof v.gameBubbles === 'boolean' && v.gameBubbles !== now.gameBubbles) patch.gameBubbles = v.gameBubbles;
      if (Object.keys(patch).length) setSettings(patch);
    } catch {
      /* not readable: left as it is */
    }
  });
}
