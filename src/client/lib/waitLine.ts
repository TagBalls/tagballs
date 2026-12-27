/* Your place in the waiting room (server/waiting.ts) on the client: one small store and the poll, for the whole app,
 so moving around the site keeps your spot. The /wait page, the nav pill and the game-ready pop-up (ui/waitDock.tsx)
 all read it.
 - The poll runs every 3 s while you're in line or on /wait. The server drops anyone not heard from in 30 s; if you
   still want to be in line (asleep tab, server restart), you're put back.
 - A reload keeps your place: on the way out the tab tells the server it's "away" (out of matching, gone in a few
   seconds), and the reloaded page's first poll takes the spot back. A closed tab is out of line within seconds.
 - When your game is made: a chime, the tab title flashes in the background, a system notification if Notify me is
   on, and the pop-up. It counts down and takes you in, except from a game or the editor (there it waits for Join).
 - One player short: a heads-up toast, once per time in line.
 - The joiner (ui/lookDock.tsx, lib/joiner.ts lookPlan): Play with nobody to join gets in line with look on (its Joiner
   settings go along). A look shows in the corner widget instead of the nav pill and the pop-up; its game counts down
   LOOK_SECS from any page but the editor and the tutorial, and taking it leaves the game you're in on purpose (bye,
   no seat held). Turning a look's game down is Stay here: out of line, no dodge (server/waiting.ts). Looks
   stay with the waiting room off (shared/waitRoomLive.ts): the joiner is what replaced it. */
import { useSyncExternalStore } from 'react';
import { api, regionHeaders } from './api';
import { addPulseNeed, onPulse } from './pulse';
import { currentMe } from './me';
import { navigate, rankedLeaveAsk } from './router';
import { isGamePath } from './social';
import { getSettings } from './settings';
import { joinerSet } from './joiner';
import { keptPings, pingsParam } from './regionPing';
import { guestId } from '../ui/online';
import { WAIT_LABEL, isWaitMode, type WaitLine, type WaitMode, type WaitView } from '../../shared/waiting';
import { isDevGame } from '../dev/devGame';
import { markStartedAway, remindGameFound } from './gameRemind';
/* (JOIN_DIRECT: the found answer's goto, its own lines) */
import type { LookBlock } from './lookButton';
import { createLookStop } from './lookStop';
import { noteServerDate, serverNow } from './serverClock';
import type { PollHooks, PollRes, SharedPoll } from './queuePoll';
import { JOINER2_ON, JR_FLOOR_MS } from '../../shared/joinerLive';
import { isNetworkError } from './net';
import { noteMove } from './hangBack';
import { JOINER_PATH } from '../../shared/joinerPageLive';
import { joinerLeftByLoad } from './joinerArrival';
import { NEXT0, NEXT_ABORT_MS, nextState, type NextE, type NextS } from './nextState';

/* seconds the pop-up counts down before taking you in */
const READY_SECS = 10;
/* the joiner's countdown ("Game found · joining in 5") */
export const LOOK_SECS = 5;

interface WaitReady {
  path: string;
  room: string;
  mode: WaitMode;
  n: number;
  /* Date.now() when it takes you in; 0: no countdown (you're in a game or the editor) */
  at: number;
  /* a seat in a ranked game under way: never taken on its own, only by Join */
  inProgress?: boolean;
  /* made for a joiner's look (the corner widget shows it) */
  look?: boolean;
  /* (JOIN_DIRECT: the game server's address and ticket as kept on arrival, shared/joinDirect.ts keepDirect) */
  dg?: unknown;
}

interface State {
  view: WaitView | null;
  /* you want to be in line (kept per tab, so a reload keeps it) */
  want: boolean;
  mode: WaitMode;
  lines: WaitLine[];
  err: string;
  busy: boolean;
  ready: WaitReady | null;
  /* the one-short heads-up, while it shows */
  heads: boolean;
  /* this time in line is the joiner's look (ui/lookDock.tsx) */
  look: boolean;
  /* a look that couldn't start: the widget says why, with Try again */
  lookErr: string;
  /* Next game at a joiner game's end (lib/nextState.ts; ui/joinerEnd.tsx draws it) */
  next: NextS;
  /* the line's poll failed and is trying again (ui/lookDock.tsx: "Reconnecting…", its sign of life still) */
  lost?: boolean;
  /* the joiner's circle shows off and disabled here, and why (lib/lookButton.ts): seated in a game with people, or in
     a cup or scrim match */
  block?: LookBlock;
  /* the player stopped looking themselves (lookStopped below): shown as such, and nothing starts a look on its own */
  stopped?: boolean;
}

const KEY = 'tb:waitLine';
const LOOK_KEY = 'tb:waitLook';
/* this look is the Casual joiner's (JOINER2_LIVE): started from Casual's Play (the nav, Home, the circle, a joiner game's
   end); an old look (a /play?mode= link's, until J5) stays the old one. Kept per tab, so a reload keeps it */
const J2_KEY = 'tb:waitJ2';
/* this tab's storage: read (v undefined), write, or remove (null); blocked storage reads null and this tab still knows */
const ss = (k: string, v?: string | null): string | null => {
  try {
    if (v === undefined) return sessionStorage.getItem(k);
    if (v === null) sessionStorage.removeItem(k);
    else sessionStorage.setItem(k, v);
  } catch {
    /* (storage off) */
  }
  return null;
};
let lookJ2 = JOINER2_ON && ss(J2_KEY) === '1';
const writeJ2 = (on: boolean) => {
  lookJ2 = JOINER2_ON && on;
  ss(J2_KEY, lookJ2 ? '1' : null);
};
/* in the Casual joiner's pool now */
export const inCasual = () => lookJ2 && state.want && state.look;
/* the pool's wait token (World's signed first join, server/waiting.ts jToken): sent back on a re-join, so a World restart
   (every site deploy) keeps the wait, never more than it proves. Cleared once a game is joined, the line left, or a game
   ends (the next wait starts then) */
const JT_KEY = 'tb:waitJt';
const writeJt = (t?: string) => ss(JT_KEY, t ?? null);
/* a sit-out credit's stamp (fairness at odd counts, server/waiting.ts): sent back on every pool join until spent */
const JC_KEY = 'tb:waitJc';
/* a refused pool join (too many from one network, World's F3 limits) is tried again from this time, by the poll */
let retryAt = 0;
/* the joiner room this tab was last sent to by the pool (a watcher there by mistake goes back to the line:
   lib/joinerStray.ts) */
export const WENT_KEY = 'tb:waitJWent';
const MODE_KEY = 'tagballs.waitMode';
const readMode = (): WaitMode => {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return isWaitMode(m) ? m : 'any';
  } catch {
    return 'any';
  }
};
const saveWaitMode = (m: WaitMode) => {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    /* private window */
  }
};
/* (storage off: this tab still knows) */
const readWant = (): WaitMode | null => {
  const m = ss(KEY);
  return isWaitMode(m) ? m : null;
};
const writeWant = (m: WaitMode | null, look = false) => {
  ss(KEY, m);
  ss(LOOK_KEY, m && look ? '1' : null);
};
const readLook = () => ss(LOOK_KEY) === '1';

/* (the waiting room off, shared/waitRoomLive.ts: a tab that was in line when that landed leaves it, once; the server's
   line stays for other pages) */
const wasIn = readWant();
const wasLook = !!wasIn && readLook();
if (wasIn && !wasLook) {
  writeWant(null);
  try {
    navigator.sendBeacon('/api/wait/leave', JSON.stringify({ gid: guestId() }));
  } catch {
    /* the line's 30 s timeout covers it */
  }
}
const resumed = wasLook ? wasIn : null;
const stopper = createLookStop(typeof sessionStorage === 'undefined' ? null : sessionStorage);
let state: State = { view: null, want: !!resumed, mode: resumed ?? readMode(), lines: [], err: '', busy: false, ready: null, heads: false, look: !!resumed && wasLook, lookErr: '', next: NEXT0, stopped: !resumed && stopper.stopped() };
/* stopped by the player, until their next start */
export const lookStopped = () => !!state.stopped;
export function setLookStopped(on: boolean) {
  if (on) stopper.stop();
  else stopper.start();
  if (!!state.stopped !== on) set({ stopped: on });
}
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  subs.forEach((s) => s());
};

export const waitState = () => state;
export function useWaitLine() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => state,
  );
}

let since = 0;
/* games already handled here (joined, left or shown), so the server's 60 s hand-off doesn't pop up again */
const handled = new Set<string>();
/* out of line by Leave (leaveLine) until the next join: an answer sent before the Leave can still carry the game World
   made just before it (alone, a game at 3 s); it is not taken, so no "Game found" after Leave (World gave it up) */
let leftLine = false;
/* World's you.by in the last answer is a set time (lib byStep below) */
let bySet = false;
/* the heads-up was shown for this time in line */
let warned = false;
let headsTimer = 0;
let readyTimer = 0;
/* /wait pages open (they want counts and chat even when you're not in line) */
let pages = 0;

/* you're in a game or the editor: the pop-up waits for Join instead of counting down */
export const busyPath = (p = location.pathname) => isGamePath(p) || p === '/editor' || p === '/tutorial' || isDevGame(p);

/* ---------- your game is ready: sound, title and notification, for someone in another tab ---------- */

const FLASH = 'Game ready · TagBalls';
let flashTimer = 0;
let flashStop: (() => void) | null = null;
/* while the tab is hidden, swap the title with FLASH every second (for up to 2 minutes); back as it was once seen */
function flashTitle() {
  flashStop?.();
  if (!document.hidden) return;
  let real = document.title;
  const tick = () => {
    if (document.title === FLASH) document.title = real;
    else {
      real = document.title;
      document.title = FLASH;
    }
  };
  const stop = () => {
    clearInterval(flashTimer);
    clearTimeout(end);
    document.removeEventListener('visibilitychange', seen);
    if (document.title === FLASH) document.title = real;
    flashStop = null;
  };
  const seen = () => !document.hidden && stop();
  tick();
  flashTimer = window.setInterval(tick, 1000);
  const end = setTimeout(stop, 120_000);
  document.addEventListener('visibilitychange', seen);
  flashStop = stop;
}

const notesOn = () => getSettings().desktopNotes && typeof Notification !== 'undefined' && Notification.permission === 'granted';

function gameReady(mode: WaitMode, n: number) {
  void import('../game/sound').then(({ siteSound, sfx }) => {
    try {
      siteSound(() => sfx.gameFound());
    } catch {
      /* no audio */
    }
  });
  /* (a joiner's look: lib/gameRemind.ts says it in the title and Notify me's notification instead) */
  if (state.look || state.ready?.look) return;
  flashTitle();
  if (!document.hidden || !notesOn()) return;
  try {
    const note = new Notification('Your game is ready', {
      body: `${mode === 'any' ? '' : `${WAIT_LABEL[mode]}, `}${n} players`,
      tag: 'tb-wait-game',
      icon: '/favicon.svg',
    });
    note.onclick = () => {
      window.focus();
      note.close();
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}

/* ---------- the store ---------- */

function take(v: WaitView, fromNext = false) {
  if (leftLine && !state.want) v = { ...v, you: null, go: null };
  /* (Next game: every answer of the line is an event, a go or the mark gone; the POST's own answer is its own event) */
  if (!fromNext && (state.next.s === 'pressed' || state.next.s === 'marked')) queueMicrotask(() => nextDo({ t: 'poll', next: !!v.you?.next, go: !!v.go }));
  const was = state.view?.you;
  bySet = !!v.you?.by && (!was || was.since !== v.you.since || was.by === v.you.by);
  const patch: Partial<State> = { view: v };
  if (lookJ2 && v.you?.jt) writeJt(v.you.jt);
  if (lookJ2 && (v.you?.j2 || v.go)) ss(JC_KEY, v.jc ?? null);
  if (v.chat.length) {
    since = Math.max(since, ...v.chat.map((l) => l.id));
    const have = new Set(state.lines.map((l) => l.id));
    patch.lines = [...state.lines, ...v.chat.filter((l) => !have.has(l.id))].slice(-60);
  }
  set(patch);
  if (state.want && !state.look && v.you?.need === 1 && !warned && !v.go) heads();
  if (v.go && !handled.has(v.go.room)) ready(v.go);
}

function heads() {
  warned = true;
  set({ heads: true });
  clearTimeout(headsTimer);
  headsTimer = window.setTimeout(() => set({ heads: false }), 6000);
}

function ready(go: NonNullable<WaitView['go']>) {
  handled.add(go.room);
  const look = state.look;
  /* a look that already found people (you're playing with someone): never pulled out of that game */
  if (look && inPeopleGame) return void leaveLine();
  writeWant(null);
  warned = false;
  clearTimeout(headsTimer);
  const secs = look ? LOOK_SECS : READY_SECS;
  let at = (look ? lookHold() : busyPath()) || go.inProgress ? 0 : Date.now() + secs * 1000;
  /* (the Casual joiner, JOINER2_LIVE: after a joiner game, no sooner than JR.floorMs from its end; Next game: at once) */
  const j2 = lookJ2 && look;
  if (j2 && at) at = jRush ? Date.now() : Math.max(at, jFloor);
  /* (JOIN_DIRECT: the answer's goto kept with when World signed it by this page's clock, so a Join pressed later counts
     the wait, shared/joinDirect.ts keepDirect; malformed: none, the hop) */
  const { dg: dgRaw, ...goNoDg } = go;
  const dg = null;
  set({ want: false, heads: false, look: false, ready: { ...goNoDg, at, ...(look ? { look: true } : {}), ...(({})) } });
  gameReady(go.mode, go.n);
  /* (the tab away: "Game found" in its title, and Notify me's notification, lib/gameRemind.ts) */
  if (look) remindGameFound({ id: go.room, body: `${go.mode === 'any' ? 'Capture the flag' : WAIT_LABEL[go.mode]} · ${go.n} players` });
  clearTimeout(readyTimer);
  if (at) readyTimer = window.setTimeout(() => state.ready?.room === go.room && joinReady(), j2 ? Math.max(0, at - Date.now()) : secs * 1000);
}

/* ---------- the Casual joiner's end of game (JOINER2_LIVE, ui/joinerEnd.tsx) ---------- */

/* the next game no sooner than this (ms): a joiner game's end + JR.floorMs; Next game pressed: go as soon as found */
let jFloor = 0;
let jRush = false;
/* a joiner game ended with you seated: back in the pool at once, the next game no sooner than JR.floorMs after `end` */
/* (end 0: someone the pool sent here who never played it, watching or late: back in the line with the wait World kept,
   no floor) */
export function joinerBack(end: number) {
  if (end) {
    jFloor = end + JR_FLOOR_MS;
    jRush = false;
    writeJt();
  }
  inPeopleGame = false;
  if (!inCasual() && !state.ready) void startLook('any', { j2: true });
}
let nextTimer = 0;
let nextFlight: AbortController | null = null;
function nextDo(e: NextE) {
  const { st, send } = nextState(state.next, e);
  if (st !== state.next) set({ next: st });
  if (send === null) return;
  clearTimeout(nextTimer);
  nextTimer = 0;
  if (send === 'stop') {
    if (e.t === 'leave') nextFlight?.abort();
    return;
  }
  /* (at once: from the press, in the click handler itself) */
  if (send === 0) void nextSend();
  else nextTimer = window.setTimeout(nextSend, send);
}
async function nextSend() {
  nextTimer = 0;
  if (nextFlight || (state.next.s !== 'pressed' && state.next.s !== 'marked')) return;
  const ctl = new AbortController();
  nextFlight = ctl;
  const cap = window.setTimeout(() => ctl.abort(), NEXT_ABORT_MS);
  let ev: NextE;
  try {
    const v = await api<WaitView & { wait?: number }>('/wait/next', { method: 'POST', body: { gid: guestId(), since, ...lookBody(), ...(askDirect() ? { dg: true } : {}) }, signal: ctl.signal });
    const wait = v.wait;
    if (typeof wait === 'number' && !('chat' in v)) ev = { t: 'early', wait };
    else {
      leftLine = false;
      take(v, true);
      ev = { t: 'ok', next: !!v.you?.next, go: !!v.go };
    }
  } catch (e) {
    const err = e as Error & { status?: number; data?: { retry?: unknown } };
    ev = err.status === 409 ? { t: 'refused', text: err.message } : err.status === 404 ? { t: 'gone' } : err.status === 429 ? { t: 'busy', text: err.message, retry: Number(err.data?.retry) || 0 } : { t: 'fail' };
  } finally {
    clearTimeout(cap);
    if (nextFlight === ctl) nextFlight = null;
  }
  /* (aborted by Leave: that answer is dropped) */
  /* (read again: Leave may have changed it while the request was out) */
  const now: NextS['s'] = (state.next as NextS).s;
  if (ctl.signal.aborted && now === 'idle') return;
  nextDo(ev);
  /* (a World without /next: main's own flow, the found game at once) */
  if (ev.t === 'gone' && !inCasual() && !state.ready) void startLook('any', { j2: true });
}
export function joinerNext() {
  jRush = true;
  jFloor = 0;
  /* (a game already found: it goes now) */
  if (state.ready?.look) {
    nextDo({ t: 'press' });
    nextDo({ t: 'poll', next: true, go: true });
    return joinReady();
  }
  /* (not in the Casual pool on this page: in it now as a look, as main's startLook, World's /next joins it; the line's
     poll then runs as for any look) */
  if (!inCasual()) {
    writeJ2(true);
    setLookStopped(false);
    leftLine = false;
    set({ err: '', lookErr: '', mode: 'any', want: true, look: true, ready: null });
    writeWant('any', true);
  }
  nextDo({ t: 'press' });
  schedule();
}

/* ---------- the joiner's look (ui/lookDock.tsx) ---------- */

/* the look's game waits for Join here (work you'd lose, or a lesson), instead of counting down */
const lookHold = (p = location.pathname) => p === '/editor' || p === '/tutorial';
/* you're seated in a game with other people (Play.tsx): a look ends, and a look's game never pulls you out */
let inPeopleGame = false;
export function setInPeopleGame(on: boolean, match = false) {
  inPeopleGame = on;
  if (on && state.look && (state.want || state.ready)) void leaveLine();
  const block: LookBlock = on ? 'people' : match ? 'match' : '';
  if ((state.block ?? '') !== block) set({ block });
}
/* the game page's bye (Play.tsx: the client says it's leaving on purpose, so its seat goes at once, no stand-in) */
/* (why 'ranked': leaving it for a ranked match, rankedLine.ts) */
let byeHook: ((why?: 'ranked') => void) | null = null;
export function setLookBye(f: ((why?: 'ranked') => void) | null) {
  byeHook = f;
}
/* leave the game you're in for `to`. `ask` (a new While you wait pick): through the router as every Play goes
   (lib/playLine.ts), so a seated player in a live game gets the usual "Leave this game?" and one game page replacing
   another lets the old seat go. The look's game itself goes without asking (its 5 s countdown has Stay here): the
   page's bye, then from /play a fresh load (as Play.tsx moveInto: a room change under a kept /play page didn't take
   the new room in the browser test) */
export function leaveGameTo(to: string, ask = false, why?: 'ranked') {
  if (ask) return navigate(to);
  /* (moved out of a Hangout place: kept for "Back to <place>" after the game, lib/hangBack.ts) */
  noteMove(busyPath());
  byeHook?.(why);
  if (location.pathname === '/play') location.assign(to);
  /* (from the joiner page, pages/Joiner.tsx: the game takes its place in the history, so Back from the game is Play,
     never the joiner page joining again) */
  else navigate(to, location.pathname === JOINER_PATH, true);
}
/* the joiner's Joiner settings, sent with a look (regions ticked, My region only, measured pings) */
function lookBody() {
  const s = getSettings();
  const set = joinerSet(s);
  const jt = lookJ2 && ss(JT_KEY);
  const jc = lookJ2 && ss(JC_KEY);
  return { look: true, ...(set.length ? { regions: set.join(',') } : s.regionHome ? { home: true } : {}), ...(set.length || s.regionHome ? {} : { pings: pingsParam(keptPings()) || undefined }), ...(lookJ2 ? { j2: true } : {}), ...(jt ? { jt } : {}), ...(jc ? { jc } : {}) };
}
/* start looking (or update a look: new regions); a string comes back as the widget's error. The player's own start
   (the default) clears a stop; `auto` (Play's plain Find a game, lib/joiner.ts lookPlan) never starts one while stopped,
   and says so (false) */
/* (j2: the Casual joiner's look, JOINER2_LIVE; Capture only) */
export async function startLook(m: WaitMode = 'any', o: { auto?: boolean; j2?: boolean } = {}): Promise<boolean> {
  if (o.auto && !stopper.autoStart()) return false;
  writeJ2(!!o.j2 && m === 'any');
  if (!o.auto) setLookStopped(false);
  set({ lookErr: '' });
  await joinLine(m, true);
  if (state.err) set({ lookErr: state.err, err: '' });
  return true;
}
/* the widget's Try again and close */
export const clearLookErr = () => set({ lookErr: '' });

/* the pop-up's Join (or its countdown running out) */
let checking: WaitReady | null = null;
export function joinReady() {
  const r = state.ready;
  if (!r) return;
  clearTimeout(readyTimer);
  /* (Next game's go: no second ask, the press was the player's choice to move) */
  if (r.look && lookJ2 && byeHook && state.next.s !== 'going') {
    if (checking === r) return;
    checking = r;
    void api<WaitView>(pollPath()).then(
      (v) => (take(v), !v.go && !!v.you?.j2),
      () => false,
    ).then((back) => {
      checking = null;
      if (state.ready !== r) return;
      if (!back) return goReady(r);
      set({ ready: null, want: true, look: true });
      writeWant(state.mode, true);
      schedule();
    });
    return;
  }
  goReady(r);
}
function goReady(r: WaitReady) {
  set({ ready: null });
  document.title = 'Game found · TagBalls';
  /* a look's game: leave the game you're in on purpose (no seat held, no stand-in), then in; from /play itself a fresh
     load (the router keeps /play mounted when only its search changes) */
  if (r.look) {
    jRush = false;
    jFloor = 0;
    if (lookJ2) {
      ss(WENT_KEY, r.room);
      writeJt();
    }
    /* (moved while away: "Your game started" once you're back, lib/gameRemind.ts) */
    markStartedAway();
    /* (JOIN_DIRECT: moved in this tab, not a fresh load from /play: the game dials its server with the answer's goto,
       game/earlySocket.ts keepGoto; else the hop) */
    const here = location.pathname !== '/play';
    leaveGameTo(r.path);
    
    nextDo({ t: 'moved' });
    return;
  }
  /* from a ranked game that counts, joining another asks first (the seat hold); anywhere else it just goes */
  navigate(r.path, false, !rankedLeaveAsk(r.path));
}

/* you went into a game or the editor while the pop-up counted down: stop, and wait for Join */
export function holdReady() {
  if (state.ready?.at && busyPath()) {
    clearTimeout(readyTimer);
    set({ ready: { ...state.ready, at: 0 } });
  }
}

async function joinLine(m = state.mode, look = state.want && state.look) {
  leftLine = false;
  set({ err: '', busy: true, mode: m, want: true, ready: null, look });
  if (!look) (saveWaitMode(m), writeJ2(false));
  writeWant(m, look);
  try {
    take(await api<WaitView>('/wait/join', { method: 'POST', body: { gid: guestId(), mode: m, since, ...(look ? lookBody() : {}), ...(look && askDirect() ? { dg: true } : {}) } }));
    if (state.lookErr && lookJ2) set({ lookErr: '' });
  } catch (e) {
    const err = e as Error & { status?: number; data?: { retry?: unknown } };
    /* (the Casual pool, too many joins from one network for now, World's F3 limits: still in line here, the poll joins
       again after World's retry time (10 to 60 s), the wait said plainly; never a blank panel or end screen) */
    const secs = Math.round(Number(err.data?.retry));
    if (look && lookJ2 && err.status === 429 && secs > 0) {
      retryAt = Date.now() + secs * 1000;
      set({ lookErr: `Busy. Trying again in ${secs} s.` });
    } else {
      writeWant(null);
      /* (no answer at all: the site's offline line, not the browser's "Failed to fetch") */
      set({ err: isNetworkError(e) ? 'Can’t reach TagBalls. Try again in a moment.' : err.message, want: false, look: false });
    }
  } finally {
    set({ busy: false });
    schedule();
  }
}

/* out of line now (the pill, the pop-up, /wait); a game made for you is given up too. `stop`: the player stopped the
   look themselves (Stop looking, Stay here): it sticks until their next start (lookStopped) */
export async function leaveLine(o: { stop?: boolean } = {}) {
  if (o.stop) setLookStopped(true);
  leftLine = true;
  nextDo({ t: 'leave' });
  writeWant(null);
  writeJt();
  warned = false;
  clearTimeout(readyTimer);
  clearTimeout(headsTimer);
  set({ want: false, err: '', ready: null, heads: false, look: false, lookErr: '', view: state.view ? { ...state.view, you: null, go: null } : null });
  await api('/wait/leave', { method: 'POST', body: { gid: guestId() } }).catch(() => {});
  schedule();
}

/* JOINER_SITOUT_CAP: held for a game with people after two with bots ("Next game with people · about 1:40"), play
   with bots now instead (World's POST /api/wait/bots: their own choice, for this wait) */
export async function playBotsNow() {
  try {
    take(await api<WaitView>('/wait/bots', { method: 'POST', body: { gid: guestId(), since } }));
  } catch {
    /* (not in line any more: the next poll says so) */
  }
  schedule();
}

let timer = 0;
let polling = false;
let joining = false;
/* (every: how often it wants the poll, at most every 3 s; the ranked lobby's 1 s. lead: this tab should poll for the
   browser's other tabs (it is in a game). pressed: a press in another tab, its check or offer id) */
/* (poll: makes the shared poll, lib/queuePoll.ts, kept in the ranked line's own chunk so pages without it never load it) */
interface WaitRider { want(): boolean; params(): string; take(v: WaitView | null, at?: number): void; every?(): number; lead?(): boolean; pressed?(id: string): void; poll?(hooks: PollHooks): SharedPoll | null }
let rider: WaitRider | null = null;
export function setWaitRider(r: WaitRider | null) {
  rider = r;
  if (r) shared();
  if (r?.want()) void pollWait();
}
const riding = () => !!rider?.want();
const active = () => state.want || pages > 0 || riding();

/* A poll that only carries the ranked line (not in the casual line) is one poll for all of this browser's tabs, timed
   and made by a worker so a hidden tab keeps its pace (lib/queuePoll.ts): the leader tab polls, the others take its
   answers; a tab not in line learns the line from them. In the casual line, or without a worker, the page's own timer
   as before. */
let sp: SharedPoll | null | undefined;
function shared(): SharedPoll | null {
  if (sp !== undefined || !rider) return sp ?? null;
  try {
    sp =
      rider.poll?.({
        changed: () => !polling && schedule(),
        landed: (r) => void workerLanded(r),
        shared: (v, at) => tookShared(v as WaitView, at),
        pressed: (id) => rider?.pressed?.(id),
      }) ?? null;
  } catch {
    sp = null;
  }
  sp?.listen();
  return sp;
}
const sharing = () => active() && riding() && !state.want;
/* a press in this tab (lib/rankedLine.ts): the browser's other tabs know who answered */
export const tellPressed = (id: string) => sp?.press(id);
/* this tab only follows another tab's poll and is hidden: the lobby's sound comes from the tab that polls or one in
   view, not from every tab at once */
export const quietTab = () => !!sp?.active && !sp.leader && document.hidden;
/* (dev builds: a browser test reads where the poll runs, scripts/ranked-lobby-e2e.mjs) */
if (import.meta.env?.DEV) (globalThis as { __TB_POLL?: () => unknown }).__TB_POLL = () => ({ active: !!sp?.active, leader: !!sp?.leader, worker: !!sp?.inWorker });
const askDirect = () => false;
const pollPath = () => `/wait?gid=${guestId()}&since=${since}${askDirect() ? '&dg=1' : ''}${riding() ? rider!.params() : ''}`;

/* an answer for this tab, its own or the worker's (null: the poll failed) */
async function landed(v: WaitView | null) {
  if (!v) {
    /* the next poll tries again; meanwhile the look says it's reconnecting, not looking */
    if (state.want && !state.lost) set({ lost: true });
    rider?.take(null);
    return;
  }
  if (state.lost) set({ lost: false });
  rider?.take(v);
  take(v);
  /* dropped (asleep too long, or a restart): back in line */
  if (state.want && !v.you && !v.go && !joining && !state.busy && Date.now() >= retryAt) {
    joining = true;
    await joinLine().finally(() => {
      joining = false;
    });
  }
}

export async function pollWait() {
  if (polling) return;
  /* only watching (not in line): the counts ride the combined poll; staff ask their own (it carries the line's
     setting and chat) at most every STAFF_WATCH_MS */
  if (watchOnly() && !riding() && (!staffMe() || Date.now() - staffAt < STAFF_WATCH_MS)) return void schedule();
  if (watchOnly() && !riding()) staffAt = Date.now();
  polling = true;
  clearTimeout(timer);
  try {
    let v: WaitView | null = null;
    const at = Date.now();
    try {
      v = await api<WaitView>(pollPath(), { fresh: riding() || undefined });
    } catch {
      v = null;
    }
    if (v && sharing()) sp?.share(v, at);
    await landed(v);
  } catch {
    /* (as a failed poll: the next one tries again) */
  } finally {
    polling = false;
    schedule();
  }
}

/* the worker's answer to this tab's poll */
async function workerLanded(r: PollRes) {
  noteServerDate(r.date);
  /* (a poll of this tab's own is on its way: its answer schedules the next) */
  if (polling) return;
  polling = true;
  try {
    await landed(r.ok && r.data && typeof r.data === 'object' ? (r.data as WaitView) : null);
  } catch {
    /* (as a failed poll) */
  } finally {
    polling = false;
    schedule();
  }
}

/* another tab's answer: the ranked line's part only (this tab is not in the casual line; a game found for the
   casual line stays with the tab in it) */
function tookShared(v: WaitView, at: number) {
  if (!rider || (!riding() && !v.rk)) return;
  if (state.lost) set({ lost: false });
  rider.take(v, at);
  /* (a tab that just learnt it is in line joins the election) */
  if (!polling) schedule();
}

const STAFF_WATCH_MS = 60_000;
/* the Casual joiner: World's "game by" (you.by) before the next 3 s step (alone, a game at 3 s): the next poll just after
   it (BY_LAG_MS for World's pass to make the room), so "Game found" shows when the game is made, not up to 3 s late.
   Only a set time (a wait's first answer, or the same by again; an older World said now past the rules' times, which
   moved with every answer and never shortens the step; World now keeps the time and says why, you.late); after the one
   early poll a set time is past. At most one more poll each. */
const BY_LAG_MS = 600;
function byStep(ms: number): number {
  const by = state.look && bySet ? state.view?.you?.by : undefined;
  const left = by ? by + BY_LAG_MS - serverNow() : 0;
  return left > 0 && left < ms ? Math.max(250, left) : ms;
}
let staffAt = 0;
const staffMe = () => !!currentMe()?.admin;
const watchOnly = () => !state.want;
let claimed = false;
let dropNeed: (() => void) | null = null;
function schedule() {
  clearTimeout(timer);
  const watching = active() && watchOnly() && !riding();
  if (watching && !dropNeed) dropNeed = addPulseNeed({ lists: ['wait'], every: 10_000 });
  else if (!watching && dropNeed) {
    dropNeed();
    dropNeed = null;
  }
  /* (only with the ranked line on this page: nothing of it otherwise) */
  const s = rider ? shared() : null;
  const on = sharing();
  s?.set(on);
  if (!active()) return;
  if (state.want || riding()) {
    const ms = byStep(riding() ? Math.min(3000, rider!.every?.() ?? 3000) : 3000);
    if (s && on) {
      /* (a tab in a game polls for the others, once each time it gets into one) */
      const lead = !!rider?.lead?.();
      if (lead && !claimed) s.claim();
      claimed = lead;
      /* the leader: its worker times and makes the poll */
      if (s.next(ms, () => (sharing() ? { url: `/api${pollPath()}`, headers: regionHeaders() } : null))) return;
      /* a follower: the leader's answers come by the channel; heard none for a while, it polls once itself */
      if (!s.leader) {
        timer = window.setTimeout(() => (s.quiet(3 * ms + 2000) ? void pollWait() : schedule()), ms);
        return;
      }
    }
    timer = window.setTimeout(pollWait, ms);
  } else if (staffMe() && !document.hidden) timer = window.setTimeout(pollWait, Math.max(1000, staffAt + STAFF_WATCH_MS - Date.now()));
}
/* the public counts from the combined poll, while only watching: your place, chat and game stay as they were */
onPulse('wait', (v: WaitView) => {
  if (!active() || state.want) return;
  /* (staff keep the setting their own poll last brought) */
  set({ view: { ...v, you: null, go: null, chat: [], ...(staffMe() && state.view?.setting ? { setting: state.view.setting } : {}) } });
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && active() && !state.want) void pollWait();
});

/* leaving the site (closed tab, reload, another site): away at once, out in a few seconds unless this tab comes back */
window.addEventListener('pagehide', () => {
  if (!state.want) return;
  try {
    navigator.sendBeacon('/api/wait/leave', JSON.stringify({ gid: guestId(), away: true }));
  } catch {
    /* the 30 s timeout covers it */
  }
});
/* the joiner page went away by a full load while in line (pages/Joiner.tsx pagehide: a newer build's page change, a
   typed address): out of the line unless this page keeps it, as an in-page change would (lib/joinerArrival.ts) */
if (state.want && state.look && joinerLeftByLoad(location.pathname + location.search)) void leaveLine({ stop: true });
else if (state.want) void pollWait();
