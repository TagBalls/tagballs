import { useSyncExternalStore } from 'react';
import { RANKED_LOBBY, RANKED_LOBBY_LIVE, parseRankedSizes, type RankedFamily, type RankedNeed, type RankedSizes, type RankedStatus } from '../../shared/ranked';
import { gamesParam } from './rankedGames';
import { api } from './api';
import { currentMe } from './me';
import { setWaitRider, busyPath, leaveGameTo, pollWait, tellPressed } from './waitLine';
import { SharedPoll, browserPollEnv } from './queuePoll';
import { navigate } from './router';
import { gameMomentNow } from './autoUpdate';
import { getSettings } from './settings';
import { joinerSet } from './joiner';
import { keptPings, pingsParam } from './regionPing';
import { breakNow, idleMs, joinerParams } from './gameBreak';
import { hangHere } from './hangBack';
import { setRankedPlay } from './placePark';
import { breakParams, pullReady, rankedBreakOn } from '../../shared/rankedBreak';
import { rkErr, rkHeard, rkHeldBack, rkHeldKeep, rkHere, rkIn, rkParams, rkPolls, rkPressed, rkStart, rkTick, rkWent, rkGoTo, rkGoesHere, rkWhere, type RkState } from './rankedRules';

/* (the switch is lib/rankedOn.ts, so the site's shell can read it without this file) */
import { rankedOn } from './rankedOn';
export { rankedOn };

const KEEP = 'tb:rk';
/* the ranked room this browser is in, kept past a closed tab for the room's seat hold (rankedRules.ts HOLD_MS) */
const HELD = 'tb:rkHeld';
let heldAt = 0;
function keepHeld() {
  const h = rkHeldKeep(state, Date.now());
  try {
    if (!h) localStorage.removeItem(HELD);
    /* (written at most every 10 s while playing) */
    else if (Date.now() - heldAt > 10_000) {
      heldAt = Date.now();
      localStorage.setItem(HELD, JSON.stringify(h));
    }
  } catch {
    /* storage blocked: a closed tab loses the way back, the seat is still held */
  }
}
let state: RkState = rkStart(rankedOn());
const subs = new Set<() => void>();
/* Several tabs of one browser share the line (lib/waitLine.ts, lib/queuePoll.ts): each shows a match, and only the tab
   where it was answered (Join, Ready, a vote, a seat taken) goes into the room; the others show Go back. here: ids
   answered in this tab; elsewhere: in another tab; offer: the last check or offer World showed */
const here = new Set<string>();
const elsewhere = new Set<string>();
let offer = '';
const note = (ids: Set<string>, id: string) => {
  if (ids.size > 20) ids.clear();
  ids.add(id);
};
function pressedHere(id: string) {
  note(here, id);
  tellPressed(id);
}
function set(next: RkState) {
  if (next === state) return;
  const was = rkIn(state);
  state = next;
  if (state.rk && (state.rk.s === 'check' || state.rk.s === 'sub')) offer = state.rk.id;
  try {
    if (rkIn(state)) sessionStorage.setItem(KEEP, '1');
    else if (was) sessionStorage.removeItem(KEEP);
  } catch {
    /* private window: a reload forgets the line, World drops it in 45 s */
  }
  /* (a ranked match under way: no Hangout place kept behind it, lib/placePark.ts) */
  setRankedPlay(state.rk?.s === 'play');
  for (const f of subs) f();
  if (state.on && state.rk) keepHeld();
  go();
}
export const rankedState = () => state;
/* the room the Ranked line sent this player to, while it plays (Add ping: game/joinUrl.ts joinGameKind) */
export const rankedPlayRoom = (): string | null => (state.rk?.s === 'play' ? state.rk.room : null);
/* moving from a Casual game to the ranked room at its next break (the dock's chip) */
export const rankedPulling = () => pulling();
/* the ranked game of the match this page plays in (its line status), for the match intro; Capture's: undefined */
export const rankedKindNow = (): RankedFamily | undefined => (state.rk?.s === 'play' ? state.rk.kind : undefined);
export function useRanked(): RkState {
  return useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), rankedState, rankedState);
}

/* (a Hangout place is free: not a game, leaving it never counts, lib/hangBack.ts; R8) */
const where = () => (hangHere() ? 'free' : rkWhere({ busy: busyPath(), phase: gameMomentNow()?.phase ?? null }));
const pings = () => pingsParam(keptPings());
/* the ranked pull's params (shared/rankedBreak.ts): the Casual game's moment, the idle time, a joiner room and team */
function brk(): string {
  if (!rankedBreakOn()) return '';
  const b = breakNow();
  return b ? breakParams(true, b.mo, idleMs()) + joinerParams(b) : '';
}
/* the ranked room this page is moving to from a Casual game, and when it heard the go */
let pullFor = '';
let pullAt = 0;
/* moving from a Casual game: the poll every second, so a sub found (P1b) is heard at once */
const pulling = () => rankedBreakOn() && state.rk?.s === 'play' && state.went !== state.rk.room && !!breakNow();
function take(rk: RankedStatus | null | undefined) {
  set(rkHeard(state, rk, Date.now()));
}

/* all ready (or a substitute seat taken): into the ranked room, leaving the casual game on purpose */
function go() {
  const room = rkGoTo(state);
  if (!room) return;
  /* (back in a held seat on the room's own page: nothing to leave) */
  /* (answered in another tab of this browser, or heard only from another tab's poll: that tab goes in) */
  if (rkHere(room, location.pathname) || !rkGoesHere(offer, here, elsewhere, viaShare)) {
    state = rkWent(state, room);
    return;
  }
  /* (the ranked pull: from a Casual game, at its first break, at most RANKED_BREAK.capMs after the go; the 1 s tick asks
     again until then. Not in a Casual game, or the switch off: at once, as before) */
  if (rankedBreakOn()) {
    const now = Date.now();
    if (pullFor !== room) {
      pullFor = room;
      pullAt = now;
    }
    const p = state.rk?.s === 'play' ? state.rk.pull : undefined;
    if (!pullReady(breakNow()?.mo ?? null, now - pullAt, { sub: !!p?.sub, look: !!p?.look })) return;
  }
  state = rkWent(state, room);
  /* (the casual game keeps this player's row for the time played: server-rs rankedmatch.rs) */
  leaveGameTo(`/g/${encodeURIComponent(room)}`, false, 'ranked');
}

/* the ranked pull's Go now: the move at once, as at its latest (a bot takes the Casual ball in place) */
export function rankedGoNow() {
  if (state.rk?.s !== 'play') return;
  pullFor = state.rk.room;
  pullAt = 0;
  go();
}

/* when this tab last asked World itself (a press): another tab's answer asked before it is older than this one's */
let sentAt = 0;
/* the answer being taken came from another tab's poll */
let viaShare = false;
function takeShared(v: RankedStatus | null, at: number) {
  /* (asked before this tab's own last press: older than what that press brought) */
  if (at < sentAt) return;
  viaShare = true;
  try {
    take(v);
  } finally {
    viaShare = false;
  }
}
async function send(path: string, body: Record<string, unknown>) {
  sentAt = Date.now();
  set({ ...state, busy: true, err: '' });
  try {
    const r = await api<{ rk: RankedStatus }>(`/ranked/${path}`, { method: 'POST', body });
    state = { ...state, busy: false };
    take(r.rk);
    if (rkPolls(state)) void pollWait();
  } catch (e) {
    const d = (e as { data?: { rk?: RankedStatus; need?: RankedNeed } }).data;
    if (d?.rk) state = rkHeard(state, d.rk, Date.now());
    set({ ...rkErr(state, (e as Error).message), ...(d?.need ? { need: d.need } : {}) });
  }
}

const SIZES = 'tb:rkSizes';
const sizesKey = () => `${SIZES}:${currentMe()?.id ?? 0}`;
function keptSizes(): RankedSizes {
  try {
    return parseRankedSizes(localStorage.getItem(sizesKey())) ?? 'team';
  } catch {
    return 'team';
  }
}
/* the choice as shown: World's while in line, else this browser's last one */
export const rankedSizes = (s: RkState = state): RankedSizes => (s.rk?.s === 'line' && s.rk.sz ? s.rk.sz : keptSizes());
/* a new choice: kept; in line, World is told at once (a join again keeps your place and the games you wait for) */
export function setRankedSizes(sz: RankedSizes) {
  try {
    localStorage.setItem(sizesKey(), sz);
  } catch {
    /* storage blocked: World still has it while you are in line */
  }
  if (state.rk?.s === 'line') return send('join', joinBody(state.rk.g ?? ['capture']));
  set({ ...state });
}
/* (games: the ranked lines to wait in, lib/rankedGames.ts: only sent with Eggball or Duel on; else as before) */
function joinBody(games?: readonly RankedFamily[]) {
  const regions = joinerSet(getSettings());
  const g = gamesParam(games);
  return { ...(regions.length ? { regions: regions.join(',') } : {}), pings: pings() || undefined, state: where(), sizes: keptSizes(), ...(g ? { games: g } : {}) };
}
/* (desktop alerts, RANKED_NOTIFY_LIVE: the Join press asks the browser once, before any await so the browser sees the
   press; RANKED_NOTIFY_REQUIRED refuses the join without the permission, lib/rankedNotify.ts) */
export function joinRanked(games?: readonly RankedFamily[]): Promise<void> {
  return send('join', joinBody(games));
}
export const leaveRanked = () => send('leave', {});
const GAME_PAGE = /^\/(play|watch|sandbox|tutorial)$|^\/(g|h|course)\//;
export async function joinRankedGo(games?: readonly RankedFamily[]) {
  await joinRanked(games);
  const p = location.pathname;
  if (rkIn(state) && p !== '/ranked' && !GAME_PAGE.test(p)) navigate('/ranked');
}
export function readyRanked(id: string) {
  pressedHere(id);
  set(rkPressed(state, id));
  return send('ready', { id });
}
export const declineRanked = (id: string) => send('decline', { id });
/* the pre-game lobby (World's RANKED_LOBBY_LIVE; the page draws it only when World's status carries one): a map vote
   (a vote before Join is a Join too), and a chat line, text or a quick chat id. A refused line comes back as its
   words for the lobby's own chat row ('' when sent), never the Ranked button's error */
export function voteRanked(id: string, map: string) {
  pressedHere(id);
  set(rkPressed(state, id));
  return send('vote', { id, map });
}
export async function chatRanked(id: string, line: { text: string } | { q: string }): Promise<string> {
  try {
    const r = await api<{ rk: RankedStatus }>('/ranked/chat', { method: 'POST', body: { id, ...line } });
    take(r.rk);
    return '';
  } catch (e) {
    const d = (e as { data?: { rk?: RankedStatus } }).data;
    if (d?.rk) take(d.rk);
    return (e as Error).message;
  }
}
/* Ready now: the short break after a ranked game ends early */
export const restNowRanked = () => send('now', {});
export const clearRankedErr = () => set({ ...state, err: '' });

/* one read of the rating after a ranked game ends (GET /api/ranked/me: the view and the last match) */
export interface RankedMe {
  /* (ties, seasonTies: the record's ties, rankedStore.ts rankedTies) */
  view: { games: number; wins: number; seasonGames: number; seasonWins: number; ties?: number; seasonTies?: number; shown: { placement: { played: number; of: number } } | { rating: number; tier: string; settling: boolean } };
  /* (game: its match page /m/<game>; exp: your side's expected chance, %; capped or covered: why the change was held) */
  /* (size: a side as played, bots: bot seats a side; both absent from an older World) */
  last: { id: string; room: string; result: 1 | 0 | -1; delta: number; after: number; ended: number; kind?: RankedFamily; game?: number; exp?: number; capped?: number | 'net'; covered?: true; size?: number; bots?: number } | null;
  lock: number;
  /* (with Eggball or Duel on: each game's view) */
  views?: Partial<Record<RankedFamily, RankedMe['view']>>;
}
export const rankedMe = () => api<RankedMe>('/ranked/me', { fresh: true }).then((x) => (keepMe(x), x));
/* the last /ranked/me this tab read (Play's Ranked button, the result after a ranked game), for the match intro's footer
   (game/matchIntro.ts): no request of its own. Kept per account in sessionStorage, so a reload into the game keeps it. */
const ME_KEY = 'tb.rankedMe';
const keepMe = (x: RankedMe) => {
  const id = currentMe()?.id;
  if (!id) return;
  try {
    sessionStorage.setItem(ME_KEY, JSON.stringify({ id, shown: x.view.shown }));
  } catch {}
};
export function rankedMeKept(): RankedMe['view']['shown'] | null {
  /* (dev builds: a browser test gives a local game's player a read with globalThis.__TB_RANKED_ME, scripts/ranked-ui-e2e.mjs) */
  const dev = import.meta.env?.DEV ? (globalThis as { __TB_RANKED_ME?: RankedMe['view']['shown'] }).__TB_RANKED_ME : undefined;
  if (dev) return dev;
  const id = currentMe()?.id;
  if (!id) return null;
  try {
    const k = JSON.parse(sessionStorage.getItem(ME_KEY) ?? 'null') as { id: number; shown: RankedMe['view']['shown'] } | null;
    return k && k.id === id && k.shown ? k.shown : null;
  } catch {
    return null;
  }
}

let started = false;
/* App.tsx: once, after the first paint */
export function startRanked() {
  if (started || !state.on) return;
  started = true;
  let kept = false;
  try {
    kept = sessionStorage.getItem(KEEP) === '1';
  } catch {
    kept = false;
  }
  /* (a closed page opened again within its ranked seat's hold: the same, and World's play takes it back in) */
  let held = null;
  try {
    held = rkHeldBack(JSON.parse(localStorage.getItem(HELD) || 'null'), Date.now());
  } catch {
    held = null;
  }
  /* (a reload in line: counted as in line until the first poll says otherwise) */
  if (kept || held) state = { ...state, rk: { s: 'line', n: 0, at: Date.now() }, heard: Date.now() };
  /* (in a pre-game lobby the poll runs every RANKED_LOBBY.pollMs, at most its 20 s; else every 3 s. With several tabs
     one polls for all, a tab in a game first; a hidden tab keeps the pace: lib/queuePoll.ts) */
  setWaitRider({ want: () => rkPolls(state), params: () => rkParams(state, where(), pings(), brk()), take: (v, at) => (at === undefined ? take(v ? v.rk ?? null : null) : takeShared(v ? v.rk ?? null : null, at)), every: () => ((state.rk?.s === 'check' && state.rk.lobby) || pulling() ? RANKED_LOBBY.pollMs : 3000), lead: () => where() === 'playing', pressed: (id) => note(elsewhere, id), poll: (hooks) => {
    const env = browserPollEnv();
    return env ? new SharedPoll(env, hooks) : null;
  } });
  /* (the pre-game lobby on: a tab coming back into view asks World at once, so a lobby that popped while the browser
     held this tab's timers back (a hidden tab polls rarely) shows now, with its sound and title, not at the next poll) */
  if (RANKED_LOBBY_LIVE) document.addEventListener('visibilitychange', () => {
    if (!document.hidden && rkPolls(state)) void pollWait();
  });
  /* the 45 s rule and the countdowns: a 1 s tick only while in line */
  setInterval(() => {
    if (!rkIn(state)) return;
    const n = rkTick(state, Date.now());
    /* (a new object each second: the countdowns and the time waited draw again) */
    set(n !== state ? n : { ...state });
  }, 1000);
}
