import { useSyncExternalStore } from 'react';
import type { GameClient } from '../game/client';
import { noteLeftGame } from '../game/joinUrl';
import { onNavigate } from './router';
import { TEAM_SPEC } from '../../shared/constants';

let away = false;
/* the kept game's address, to go back to (its path and query as last shown) */
let href = '';
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());

export const gameAway = () => away;
export const keptHref = () => href;

export function setGameAway(v: boolean, at?: string) {
  if (at !== undefined) href = at;
  if (v === away && at === undefined) return;
  away = v;
  tell();
}
export function clearKept() {
  href = '';
  away = false;
  tell();
}

/* The kept game ends now, on purpose (the leader's Back to group reached a game running behind the group page,
   lib/group.ts; the Play menu's Leave game, ui/navPlay.tsx): App.tsx GameKeep sends 'leave' and unmounts it, and the
   page you're on stays */
let drops = 0;
export function endKept() {
  if (!away) return;
  /* (the game is let go here, not when App's effect gets to it: lib/keptShow.ts) */
  abandonOnline();
  drops++;
  tell();
}

/* The online games' clients (pages/Play.tsx holds each while its page is mounted). Leaving on purpose abandons them
   all at the moment of leaving (GameClient.abandon: 'leave' sent, the socket closed, the client dead), and the game
   is remembered as left (game/joinUrl.ts noteLeftGame), so no later render, effect or Play finds a live game to go back
   to (App.tsx GameKeep, lib/keptShow.ts). Only Play's online joins: a game in this tab (practice, hosting) isn't here. */
const online = new Set<GameClient>();
export function holdOnline(c: GameClient) {
  online.add(c);
  return () => void online.delete(c);
}
/* the newest online client still held (the kept game page's, while it's mounted), or null */
export const heldOnline = (): GameClient | null => [...online].pop() ?? null;
export function abandonOnline() {
  for (const c of online) {
    if (c.dead) continue;
    if (c.room && !c.room.private) noteLeftGame(c.room.id);
    noteLeft(c);
    c.abandon();
  }
}

/* The game just left on purpose, while it was on and you were playing in it: "You left the game · Rejoin" for a few
   seconds (ui/leftToast.tsx), the way back in by its address (a public game by its id, a private one by its code; the
   room keeps a returning player's team and stats for its rejoin window, server/room.ts REJOIN_WINDOW). Not a game
   being watched or already over; a ranked seat has its own "Rejoin your ranked game" (ui/waitDock.tsx), and the toast
   gives way to it. */
export const LEFT_TOAST_MS = 6000;
let left: { href: string; room: string; at: number } | null = null;
const leftSubs = new Set<() => void>();
function noteLeft(c: GameClient) {
  const r = c.room;
  const seated = !!c.me && c.me.team !== TEAM_SPEC && !c.end && (c.state.phase === 'countdown' || c.state.phase === 'playing' || c.state.phase === 'overtime' || c.state.phase === 'warmup');
  if (!r || !seated) return;
  const href = r.private ? (r.code ? `/g/${encodeURIComponent(r.code)}` : '') : `/play?room=${encodeURIComponent(r.id)}`;
  if (!href) return;
  left = { href, room: r.id, at: Date.now() };
  leftSubs.forEach((f) => f());
}
export function useLeftGame() {
  return useSyncExternalStore(
    (cb) => {
      leftSubs.add(cb);
      return () => void leftSubs.delete(cb);
    },
    () => left,
  );
}
export function clearLeft() {
  if (!left) return;
  left = null;
  leftSubs.forEach((f) => f());
}
/* a Leave button navigates (leavingGame, then the router): once the address is off the game pages, the game is
   abandoned in that same call, before any page or effect runs */
const GAME_PATH = /^\/(play|watch)$|^\/(g|h)\//;
onNavigate(() => {
  if (isLeaving() && !GAME_PATH.test(location.pathname)) abandonOnline();
});
export const keptDrops = () => drops;

/* { away, href }: the nav's Play reads it */
let snap = { away, href };
export function useGameKeep() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => {
      if (snap.away !== away || snap.href !== href) snap = { away, href };
      return snap;
    },
  );
}
export const onGameAway = (f: (away: boolean) => void) => {
  const g = () => f(away);
  subs.add(g);
  return () => void subs.delete(g);
};

/* A Leave button (or Back to group) is about to navigate: that navigation ends the game instead of keeping it. Good
   for a few seconds, so a Stay on the leave question doesn't arm a later link. */
let leavingUntil = 0;
export function leavingGame() {
  leavingUntil = Date.now() + 8000;
}
export const isLeaving = () => Date.now() < leavingUntil;
export const doneLeaving = () => {
  leavingUntil = 0;
};
