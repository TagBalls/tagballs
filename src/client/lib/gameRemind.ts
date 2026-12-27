import { useEffect, useState } from 'react';
import { getSettings } from './settings';

const NOTE_MS = 8000;
const BANNER_MS = 5000;
const STARTED_KEY = 'tb:gameStartedAway';
const TITLE = 'Game found';

let titleBack: (() => void) | null = null;
/* the title until the tab is seen */
function titleUntilSeen(title = TITLE) {
  if (titleBack || !document.hidden) return;
  const real = document.title === TITLE || document.title === STARTING ? 'TagBalls' : document.title;
  document.title = title;
  const seen = () => {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', seen);
    if (document.title === title) document.title = real;
    /* (the countdown's title runs in front of it, ui/nextGame.tsx: "Starts 0:08 · Game starting") */
    else if (document.title.endsWith(` · ${title}`)) document.title = document.title.slice(0, -title.length) + real;
    titleBack = null;
  };
  document.addEventListener('visibilitychange', seen);
  titleBack = seen;
}

export const gameNotesOn = (s: { gameNotes?: boolean }) => s.gameNotes !== false;

/* the browser's own switch: notifications here, permission given */
const canNotify = () => typeof Notification !== 'undefined' && Notification.permission === 'granted';
const notified = new Set<string>();
export const remindGameFound = (o: { id: string; body: string }) => remindAway({ ...o, title: TITLE });
/* the kept game's next game starting while you're away (lib/gameReturn.ts): the title, the sound, Notify me's note */
const STARTING = 'Game starting';
export function remindGameStarting(o: { id: string; body: string }) {
  if (typeof document === 'undefined' || !document.hidden || !gameNotesOn(getSettings())) return;
  noticeSound();
  remindAway({ ...o, title: STARTING });
}
/* the game-found sound once, with sound on */
export function noticeSound() {
  if (!((getSettings().siteVolume ?? getSettings().volume) > 0)) return;
  void import('../game/sound').then(({ siteSound, sfx }) => {
    try {
      siteSound(() => sfx.gameFound());
    } catch {
      /* no audio */
    }
  });
}
function remindAway(o: { id: string; body: string; title: string }) {
  if (typeof document === 'undefined' || !document.hidden || !gameNotesOn(getSettings())) return;
  titleUntilSeen(o.title);
  notifyAway(o);
}
/* the browser's notification alone, under the same rules (the tab away, Notify me on, permission already given; never a
   prompt): ui/rankedDock.tsx's ready check and seat offer, which keep their own tab title */
export function notifyAway(o: { id: string; body: string; title: string }) {
  if (typeof document === 'undefined' || !document.hidden || !gameNotesOn(getSettings())) return;
  const key = `${o.title}:${o.id}`;
  if (!canNotify() || notified.has(key)) return;
  notified.add(key);
  try {
    const note = new Notification(o.title, { body: o.body, tag: `tb-game-${o.id}`, icon: '/favicon.svg' });
    const close = () => {
      clearTimeout(t);
      document.removeEventListener('visibilitychange', seen);
      note.close();
    };
    const seen = () => !document.hidden && close();
    const t = setTimeout(close, NOTE_MS);
    document.addEventListener('visibilitychange', seen);
    note.onclick = () => {
      window.focus();
      close();
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

/* the joiner is moving you while the tab is away: say so when you're back (the move loads a page) */
export function markStartedAway() {
  if (typeof document === 'undefined' || !document.hidden) return;
  try {
    sessionStorage.setItem(STARTED_KEY, String(Date.now()));
  } catch {
    /* not kept: no banner */
  }
}
function takeStarted(): boolean {
  try {
    const at = Number(sessionStorage.getItem(STARTED_KEY));
    if (!at) return false;
    if (document.hidden) return false;
    sessionStorage.removeItem(STARTED_KEY);
    return Date.now() - at < 10 * 60_000;
  } catch {
    return false;
  }
}
/* the banner's state: shown once you're back on the tab, for BANNER_MS, or until closed */
export function useStartedBanner(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const look = () => {
      if (takeStarted()) setOn(true);
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  useEffect(() => {
    if (!on) return;
    const t = setTimeout(() => setOn(false), BANNER_MS);
    return () => clearTimeout(t);
  }, [on]);
  return [on, () => setOn(false)];
}

/* Notify me: asks the browser when turned on (never on its own); says when the browser has it blocked */
export async function askGameNotes(): Promise<'on' | 'blocked' | 'none'> {
  if (typeof Notification === 'undefined') return 'none';
  if (Notification.permission === 'granted') return 'on';
  if (Notification.permission === 'denied') return 'blocked';
  return (await Notification.requestPermission().catch(() => 'denied')) === 'granted' ? 'on' : 'blocked';
}
