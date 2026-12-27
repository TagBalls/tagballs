/* The combined poll (shared/pulse.ts): one request per tab for what used to be four or five separate polls (who's
   online, the social poll's badges and toasts, global chat, the games lists).

   How often:
   - a visible, active tab: as often as the fastest thing showing asks (chat open: 4 s; the Games page's lists: 5 s;
     Home's games count and the waiting line while only watching it: 10 s), else every PULSE_TOUCH_MS (15 s), the
     presence mark
   - presence and the online numbers ride along at most every PULSE_TOUCH_MS (touch=1); the polls in between only read
     the caches (chat, lists), which never reach World
   - idle (no key or pointer for IDLE_AFTER_MS) or hidden: every PULSE_QUIET_MS (60 s); hidden tabs ask only for
     presence and the badges, not chat or lists
   - errors back off, doubling up to 2 minutes, and a success goes back to normal
   Parts of the page say what they need with usePulseNeed and read results with usePulse / onPulse. */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { peekGuestId } from './guestId';

import { IDLE_AFTER_MS, PULSE_QUIET_MS, PULSE_TOUCH_MS, type PulseData } from '../../shared/pulse';

interface PulseNeed {
  /* global chat's list (the panel is open) */
  chat?: boolean;
  lists?: ('rooms' | 'groups' | 'wait')[];
  /* how often this part wants fresh data, ms */
  every?: number;
}

type Piece = 'online' | 'social' | 'chat' | 'rooms' | 'groups' | 'groupsTotal' | 'wait';
const latest: Partial<Record<Piece, unknown>> = {};
/* when each piece last came (Date.now): lib/shownGames.ts tells an answer from before you left a game */
const latestAt: Partial<Record<Piece, number>> = {};
const subs = new Map<Piece, Set<(v: unknown) => void>>();
const needs = new Map<symbol, PulseNeed>();

let signedIn: boolean | null = null;
let v = '';
let chatRev = '';
let lastTouch = 0;
let lastInput = Date.now();
let fails = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
let again: { fresh: boolean } | null = null;
let started = false;

const isGamePath = (p = location.pathname) => p === '/play' || p === '/watch' || p.startsWith('/g/') || p.startsWith('/h/');
const idle = () => Date.now() - lastInput > IDLE_AFTER_MS;
const quiet = () => document.hidden || idle();
/* hidden, or nobody's touched it for IDLE_AFTER_MS: page parts with polls of their own skip a beat */
export const quietTab = quiet;

function emit(piece: Piece, value: unknown) {
  latest[piece] = value;
  latestAt[piece] = Date.now();
  subs.get(piece)?.forEach((f) => f(value));
}

/* the next poll's delay */
function delay() {
  let ms = PULSE_TOUCH_MS;
  if (quiet()) ms = PULSE_QUIET_MS;
  else for (const n of needs.values()) if ((n.chat || n.lists?.length) && n.every) ms = Math.min(ms, n.every);
  if (fails) ms = Math.min(120_000, ms * 2 ** Math.min(fails, 4));
  return ms;
}

function schedule(ms = delay()) {
  clearTimeout(timer);
  if (!started) return;
  timer = setTimeout(() => void tick(), ms);
}

async function tick(fresh = false) {
  if (running) {
    again = { fresh: fresh || !!again?.fresh };
    return;
  }
  running = true;
  clearTimeout(timer);
  const now = Date.now();
  const q = new URLSearchParams();
  if (navigator.webdriver) q.set('auto', '1');
  const touch = fresh || now - lastTouch >= PULSE_TOUCH_MS - 1000 || quiet();
  if (touch && signedIn !== null) {
    q.set('touch', '1');
    if (!signedIn) {
      q.set('g', peekGuestId());
      if (isGamePath()) q.set('game', '1');
    } else if (v) q.set('v', v);
    if (fresh) q.set('fresh', '1');
  }
  /* hidden tabs: only presence and the badges */
  if (!document.hidden) {
    const want = [...needs.values()];
    if (want.some((n) => n.chat)) q.set('chat', chatRev || '0');
    const lists = [...new Set(want.flatMap((n) => n.lists ?? []))];
    if (lists.length) q.set('lists', lists.join(','));
  }
  if (q.has('touch') || q.has('chat') || q.has('lists')) {
    try {
      const r = await api<PulseData>(`/pulse?${q}`);
      fails = 0;
      if (q.has('touch')) lastTouch = now;
      if (r.v) v = r.v;
      if (r.online) emit('online', r.online);
      if (r.social) emit('social', r.social);
      if (r.chat) {
        chatRev = r.chat.rev;
        /* unchanged: keep the list we have */
        emit('chat', r.chat.same ? { ...(latest.chat as object | undefined), rev: r.chat.rev } : r.chat);
      }
      if (r.rooms) emit('rooms', r.rooms);
      if (r.groups) emit('groups', r.groups);
      if (r.groupsTotal) emit('groupsTotal', r.groupsTotal);
      if (r.wait) emit('wait', r.wait);
      if (r.signedOut) void import('./me').then((m) => m.refreshMe());
    } catch {
      fails++;
    }
  }
  running = false;
  if (again) {
    const a = again;
    again = null;
    return tick(a.fresh);
  }
  schedule();
}

/* Starts the poll (once) and starts over when who you are changes (an account id, null for a guest); called from the
   social layer (lib/social.ts startSocial). */
let who: number | null | undefined;
export function startPulse(id: number | null) {
  if (who === id && started) return;
  who = id;
  signedIn = id !== null;
  v = '';
  lastTouch = 0;
  if (!started) {
    started = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void tick();
      else schedule();
    });
    const woke = () => {
      const was = idle();
      lastInput = Date.now();
      if (was && !document.hidden) void tick();
    };
    for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(e, woke, { passive: true, capture: true });
    /* a new page: its needs are in by the next frame, and presence notes the page */
    addEventListener('popstate', () => setTimeout(() => void tick(), 50));
  }
  void tick();
}

/* the social poll now, with presence (after your own action: a friend request, a read thread) */
export const pulseNow = (fresh = true) => void tick(fresh);

/* Registers a need outside React (lib/waitLine.ts); returns the call that drops it. The first registration asks at once. */
export function addPulseNeed(need: PulseNeed): () => void {
  const id = Symbol('need');
  const had = needs.size;
  needs.set(id, need);
  /* something new to show: ask now unless a poll is just about to go */
  if (started && (need.chat ? !latest.chat : need.lists?.some((l) => !latest[l]) ?? false)) void tick();
  else if (started && !had) schedule();
  return () => void needs.delete(id);
}

/* Registers what this part of the page needs while it's mounted. */
export function usePulseNeed(need: PulseNeed | null) {
  const key = JSON.stringify(need);
  useEffect(() => (need ? addPulseNeed(need) : undefined), [key]);
}

/* the latest of one part, kept up to date */
export function usePulse<T>(piece: Piece): T | undefined {
  return useSyncExternalStore(
    (cb) => onPulse(piece, cb),
    () => latest[piece] as T | undefined,
  );
}

export function onPulse(piece: Piece, f: (v: any) => void) {
  let set = subs.get(piece);
  if (!set) subs.set(piece, (set = new Set()));
  set.add(f);
  return () => void set!.delete(f);
}

export const pulseAt = (piece: Piece) => latestAt[piece] ?? 0;
/* a fresher copy fetched another way (the online list): everyone showing it updates */
export const setPulsePiece = (piece: Piece, value: unknown) => emit(piece, value);
