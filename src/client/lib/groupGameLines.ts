/* The group's game lines in this tab: taken from
   the game this page shows (lib/playWindow.ts frameGame) as its client gets them (game/client.ts chatWatchers), and
   the last ones it already had when this is first loaded. Kept in memory for the group you're in; another group, or
   none, starts empty. Nothing is sent or stored: the group's chat views (ui/chatPanel.tsx GroupTab, pages/Group.tsx
   GroupChat) show them beside the group's own lines. They never count as unread (you saw them in the game). */
import { useSyncExternalStore } from 'react';
import type { GameClient } from '../game/client';
import { frameGameNow, onFrameGame } from './playWindow';
import { groupState, subscribeGroup } from './group';
import { currentMe } from './me';
import { addEchoes, echoOf, type EchoSource, type GameEcho } from './groupGameMerge';

interface Echoes {
  code: string | null;
  list: readonly GameEcho[];
  /* lines added so far (the chat's scroll follows it) */
  added: number;
}
let state: Echoes = { code: groupState().code, list: [], added: 0 };
const subs = new Set<() => void>();
const set = (next: Echoes) => {
  state = next;
  subs.forEach((f) => f());
};

/* one number per game client, the same each time it is shown again (a game kept behind a page and back) */
const serials = new WeakMap<GameClient, number>();
let serial = 0;
const serialOf = (c: GameClient) => serials.get(c) ?? (serials.set(c, ++serial), serial);

const members = () => new Set((groupState().view?.members ?? []).flatMap((m) => (m.user ? [m.user.toLowerCase()] : [])));

function take(client: GameClient, lines: readonly EchoSource[]) {
  const g = groupState();
  /* an account under 13 keeps none (the views also show none: ui/groupEcho.tsx) */
  if (!g.code || !lines.length || currentMe()?.kid) return;
  if (g.code !== state.code) set({ code: g.code, list: [], added: 0 });
  const n = serialOf(client);
  const who = members();
  const fresh = lines.flatMap((c) => echoOf(c, n, client.you, who) ?? []);
  const list = addEchoes(state.list, fresh);
  if (list !== state.list) set({ ...state, list, added: state.added + 1 });
}

let stop: (() => void) | null = null;
function follow() {
  stop?.();
  stop = null;
  const client = frameGameNow();
  if (!client) return;
  /* (the lines it had before this was loaded or shown: those still in its list) */
  take(client, client.chat);
  const on = (c: EchoSource) => take(client, [c]);
  client.chatWatchers.add(on);
  stop = () => void client.chatWatchers.delete(on);
}
onFrameGame(follow);
follow();
/* another group or none: empty */
subscribeGroup(() => {
  const code = groupState().code;
  if (code !== state.code) set({ code, list: [], added: 0 });
});

export function useGroupEchoes() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => state,
  );
}
