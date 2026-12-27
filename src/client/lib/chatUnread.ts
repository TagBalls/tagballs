import { useEffect, useSyncExternalStore } from 'react';
import { isGamePath, socialState, subscribeSocial, viewingShown } from './social';
import { groupState, subscribeGroup } from './group';
import { frameGameNow, onFrameGame } from './playWindow';
import { gameAway, onGameAway } from './gameKeep';
import { onNavigate } from './router';
import type { ChatLine, GameClient } from '../game/client';
import { editorChatNow, onEditorChat } from './editorChat';

interface ChatUnread {
  /* unread messages (not counting the thread on screen) */
  dm: number;
  /* whispers in the game, not looked at */
  gameWhispers: number;
  group: number;
  /* the game's chat lines from players, not looked at */
  game: number;
  /* the editing session's lines from the others (lib/editorChat.ts), not looked at */
  editor: number;
  /* what the bubble shows: whispers (both kinds), group and the editing session */
  total: number;
  /* what came in last, for the bubble to open on: a thread by name, the game's chat or the group */
  newest: { kind: 'dm'; name: string } | { kind: 'game' } | { kind: 'group' } | { kind: 'editor' } | null;
}

const EMPTY: ChatUnread = { dm: 0, gameWhispers: 0, group: 0, game: 0, editor: 0, total: 0, newest: null };
let snap: ChatUnread = EMPTY;
const subs = new Set<() => void>();

/* what's been looked at: the game's lines up to this time (performance.now(), per game), group lines up to this id */
let gameSeen = { client: null as GameClient | null, at: 0, whisperAt: 0 };
let groupSeen = { code: '', id: 0 };
/* views on screen now, by what they show */
const looking = { game: 0, group: 0, editor: 0 };
let editorSeen = { chat: null as object | null, id: 0 };
/* when each kind last grew (Date.now()), and the thread that did */
const grew = { dm: 0, game: 0, group: 0, editor: 0 };
let dmFrom = '';

const fromOther = (c: ChatLine, you: number) => !c.system && c.id !== you;

function compute() {
  const client = frameGameNow();
  const now = performance.now();
  /* a new game starts with everything before it seen */
  if (gameSeen.client !== client) gameSeen = { client, at: now, whisperAt: now };
  const onGame = !!client && !gameAway() && isGameShown();
  if (looking.game > 0) gameSeen.at = gameSeen.whisperAt = now;
  /* the game on screen: its chat shows over it (whispers wait for its chat box or Game tab) */
  else if (onGame) gameSeen.at = now;
  const g = groupState();
  const you = g.view?.you;
  const lastGroup = g.lines[g.lines.length - 1]?.id ?? 0;
  if (groupSeen.code !== (g.code ?? '')) groupSeen = { code: g.code ?? '', id: lastGroup };
  /* (the game's chat carries group lines too) */
  if (looking.group > 0 || looking.game > 0 || groupPageShown(g.code)) groupSeen.id = lastGroup;
  let gameWhispers = 0, game = 0;
  if (client) {
    for (const c of client.chat) {
      if (c.whisper === 'from' && c.at > gameSeen.whisperAt) gameWhispers++;
      else if (!c.whisper && fromOther(c, client.you) && c.at > gameSeen.at) game++;
    }
  }
  const group = g.code ? g.lines.filter((l) => !l.sys && l.got > -Infinity && l.id > groupSeen.id && l.from !== you).length : 0;
  /* the editing session: a new session starts with its lines seen */
  const ed = editorChatNow();
  const edLast = ed?.lines[ed.lines.length - 1]?.id ?? 0;
  if (!ed) editorSeen = { chat: null, id: 0 };
  else if (!editorSeen.chat) editorSeen = { chat: ed, id: edLast };
  if (ed && looking.editor > 0) editorSeen.id = edLast;
  const editor = ed ? ed.lines.filter((l) => l.id > editorSeen.id && l.from !== ed.you).length : 0;
  const poll = socialState().poll;
  const viewing = viewingShown()?.toLowerCase();
  const msgs = poll?.messages ?? [];
  const inView = viewing ? msgs.filter((m) => m.from.name.toLowerCase() === viewing).length : 0;
  const dm = Math.max(0, (poll?.unread ?? 0) - inView);
  const t = Date.now();
  if (dm > snap.dm) {
    grew.dm = t;
    dmFrom = msgs.find((m) => m.from.name.toLowerCase() !== viewing)?.from.name ?? '';
  }
  if (gameWhispers > snap.gameWhispers) grew.game = t;
  if (group > snap.group) grew.group = t;
  if (editor > snap.editor) grew.editor = t;
  const cands: [number, ChatUnread['newest']][] = [];
  if (dm && dmFrom) cands.push([grew.dm, { kind: 'dm', name: dmFrom }]);
  if (gameWhispers) cands.push([grew.game, { kind: 'game' }]);
  if (group) cands.push([grew.group, { kind: 'group' }]);
  if (editor) cands.push([grew.editor, { kind: 'editor' }]);
  const newest = cands.sort((a, b) => b[0] - a[0])[0]?.[1] ?? null;
  const next: ChatUnread = { dm, gameWhispers, group, game, editor, total: dm + gameWhispers + group + editor, newest };
  if (next.dm === snap.dm && next.gameWhispers === snap.gameWhispers && next.group === snap.group && next.game === snap.game && next.editor === snap.editor && JSON.stringify(next.newest) === JSON.stringify(snap.newest)) return;
  snap = next;
  subs.forEach((f) => f());
}

const isGameShown = () => !document.hidden && isGamePath();
const groupPageShown = (code: string | null) => !!code && !document.hidden && location.pathname === `/group/${code}`;

/* the game shown's chat lines: a watcher on its client (not the onChat slot: the game page fills that after the game is
   shown, and a whisper then never counted until something else came in) */
let hooked: { client: GameClient; off: () => void } | null = null;
function hookChat() {
  const client = frameGameNow();
  if (hooked?.client === client) return;
  hooked?.off();
  hooked = null;
  if (!client) return;
  const mine = () => compute();
  client.chatWatchers.add(mine);
  hooked = { client, off: () => void client.chatWatchers.delete(mine) };
}

let started = false;
function start() {
  if (started) return;
  started = true;
  subscribeSocial(compute);
  subscribeGroup(compute);
  onFrameGame(() => {
    hookChat();
    compute();
  });
  onEditorChat(compute);
  /* (a page change: the game or the group page shown or not) */
  onNavigate(() => setTimeout(compute, 0));
  onGameAway(() => compute());
  document.addEventListener('visibilitychange', compute);
  window.addEventListener('popstate', () => setTimeout(compute, 0));
  hookChat();
  compute();
}

export function useChatUnread() {
  start();
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => snap,
  );
}

/* A view showing the game's chat (`game`: a Game tab, the game's chat box) or the group's (`group`) is on screen while
   `on`: what it shows counts as read */
export function useChatLook(kind: 'game' | 'group' | 'editor', on: boolean) {
  useEffect(() => {
    if (!on) return;
    start();
    looking[kind]++;
    compute();
    return () => void looking[kind]--;
  }, [kind, on]);
}
