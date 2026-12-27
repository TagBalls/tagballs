import { useEffect, useState, useSyncExternalStore } from 'react';
import { gameAway, keptHref, onGameAway } from './gameKeep';
import { frameGameNow, onFrameGame } from './playWindow';
import { getSettings } from './settings';
import { navigate } from './router';
import { remindGameStarting } from './gameRemind';
import type { GameClient } from '../game/client';
import { TICK_RATE } from '../../shared/constants';

import { decideReturn, returnChoice, switchAfter } from './gameReturnRule';

/* ---------- the guarded pages and states: never navigated away from (one list) ---------- */
const holds = new Map<symbol, string>();
/* why this page can't be left now, or null */
function returnGuard(path = location.pathname): string | null {
  /* the editor: work in progress (drafts save as you go, but a move mid-stroke or mid-dialog loses the moment) */
  if (path === '/editor' || path.startsWith('/editor/') || path.startsWith('/draft/')) return 'editor';
  /* any open dialog: a Store confirm or checkout, a confirm box (ui/confirmUi.tsx), the leave question */
  if (document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"], dialog[open]')) return 'dialog';
  for (const why of holds.values()) return why;
  return null;
}
/* typing in a field */
function typingNow(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|submit|reset|color|file)$/i.test((el as HTMLInputElement).type));
}

/* ---------- the banner's state ---------- */
/* switchAt: when the bar takes you to the game (Take me to my game), null for no switch */
type Shown = { room: string; at: number; switchAt: number | null } | null;
let shown: Shown = null;
const subs = new Set<() => void>();
let switchTimer: ReturnType<typeof setTimeout> | null = null;
const set = (v: Shown) => {
  if (switchTimer && !v?.switchAt) {
    clearTimeout(switchTimer);
    switchTimer = null;
  }
  shown = v;
  subs.forEach((f) => f());
};
export const useReturnBanner = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => shown,
  );
export const dismissReturn = () => set(null);
/* Stay here: no switch for this start; the bar stays as Ask's */
export const stayHere = () => shown && set({ ...shown, switchAt: null });
export function backToGame() {
  set(null);
  const to = keptHref();
  if (to) navigate(to);
}
/* the warning's end: to the game, unless the page got guarded or you're typing meanwhile (then Back to game only) */
function switchDue(g: GameClient, id: string) {
  switchTimer = null;
  if (!shown?.switchAt || shown.room !== id) return;
  if (!gameAway() || g.closed || g.room?.id !== id || !seated(g)) return set(null);
  if (typingNow() || returnGuard()) return set({ ...shown, switchAt: null });
  backToGame();
}

/* ---------- watching the kept game, only while it's away ---------- */
let stop: (() => void) | null = null;
let watched: GameClient | null = null;
const seated = (g: GameClient) => !!g.me && g.me.team !== 0 && !g.me.spare;
/* the room's phase changed (game/client.ts onPhase, told even while the game is kept away): the countdown after the end
   screen or the lobby means the next game is starting */
function onPhase(g: GameClient, phase: string, was: string) {
  if (phase !== 'countdown' || was === 'countdown' || !gameAway() || g.closed || !g.room) return;
  const plan = decideReturn({ hidden: document.hidden, seated: seated(g), typing: typingNow(), guarded: !!returnGuard(), setting: returnChoice(getSettings().gameReturn) });
  const id = g.room.id;
  /* (after the move: the game page sets its own title first, then the reminder's goes on it) */
  const remind = () => plan.remind && remindGameStarting({ id, body: 'Your next game is starting.' });
  if (plan.go) {
    set(null);
    const to = keptHref();
    if (to) navigate(to);
    setTimeout(remind, 300);
  } else {
    remind();
    if (!plan.banner) return;
    const at = Date.now();
    if (!plan.warn) return set({ room: id, at, switchAt: null });
    const left = g.state.phaseEnds ? ((g.state.phaseEnds - g.serverTickNow(performance.now())) * 1000) / TICK_RATE : 0;
    const wait = switchAfter(left);
    set({ room: id, at, switchAt: at + wait });
    if (switchTimer) clearTimeout(switchTimer);
    switchTimer = setTimeout(() => switchDue(g, id), wait);
  }
}
function watch() {
  const g = frameGameNow();
  const on = !!g && gameAway() && !g.closed;
  if (!on) {
    stop?.();
    stop = null;
    watched = null;
    /* (back on the game page, the game closed, or no game: the banner has nothing to say) */
    if (shown) set(null);
    return;
  }
  if (stop && watched === g) return;
  stop?.();
  watched = g;
  stop = g!.onPhase((now, was) => onPhase(g!, now, was));
}
let started = false;
/* App.tsx starts it once */
export function startGameReturn() {
  if (started || typeof document === 'undefined') return;
  started = true;
  onGameAway(watch);
  onFrameGame(watch);
  watch();
}

/* the banner's seconds to kickoff, once a second while it shows (lib/nextStart.ts) */
export function useStartsIn(on: boolean): { secs: number; phase: string } | null {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
  const g = frameGameNow();
  if (!on || !g || g.closed) return null;
  const left = g.state.phaseEnds ? g.state.phaseEnds - g.serverTickNow(performance.now()) : 0;
  return { secs: Math.max(0, Math.ceil(left / TICK_RATE)), phase: g.state.phase };
}
