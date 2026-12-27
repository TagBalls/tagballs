/* Your group (pages/Group.tsx, server/groups.ts) on the client: one small store and the poll. The poll runs while
 you're in a group, wherever you are on the site: every 2 s on the group page, 4 s in a game, 10 s elsewhere. It
 says where you are, brings new group chat (shown in game chat too), and takes you to the game the leader starts. */
import { useSyncExternalStore } from 'react';
import { api } from './api';
import { askLeaveFirst, navigate, rankedLeaveAsk } from './router';
import { isTouch } from './device';
import { guestId } from '../ui/online';
import { isGamePath } from './social';
import { doneLeaving, endKept, gameAway, leavingGame } from './gameKeep';
import { TEAM_SPEC } from '../../shared/constants';
import type { GameClient } from '../game/client';
import type { GroupLine, GroupView } from '../../shared/groups';

/* a chat line with when it arrived here (performance.now(); -Infinity for lines from before this page load) */
export type GroupChatLine = GroupLine & { got: number };

interface State {
  code: string | null;
  view: GroupView | null;
  lines: GroupChatLine[];
  /* why the group ended for you (removed, gone) */
  ended: string;
}

const KEY = 'tb:group';
const GO_KEY = 'tb:groupGo';
let state: State = { code: readCode(), view: null, lines: [], ended: '' };
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  subs.forEach((s) => s());
};

/* Your group, for every tab of this browser (localStorage): the server keeps one group per account or browser id, so a
   group joined in one tab (the in-game group mark opens its page in a new tab) is the game tab's too. Kept per tab
   before, which left a game tab not knowing about a group joined elsewhere: no group settings, Back to group or End
   game there, and the group never heard which game they were in, so the leader's Back to group passed them by. */
function readCode() {
  try {
    return localStorage.getItem(KEY) ?? sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function writeCode(code: string | null) {
  try {
    if (code) localStorage.setItem(KEY, code);
    else localStorage.removeItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage off: this tab still knows */
  }
}
/* the last game start followed, per group (any tab), so coming back to the page doesn't send you again */
function wentTo(code: string) {
  try {
    const v = JSON.parse(localStorage.getItem(GO_KEY) ?? '{}') as Record<string, number>;
    return v[code] ?? 0;
  } catch {
    return 0;
  }
}
function markWent(code: string, seq: number) {
  try {
    const v = JSON.parse(localStorage.getItem(GO_KEY) ?? '{}') as Record<string, number>;
    v[code] = seq;
    localStorage.setItem(GO_KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

export const groupState = () => state;
/* (outside React: game/groupVoice.ts) */
export function subscribeGroup(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}
/* poll every second until then (group voice setting up its connections: game/groupVoice.ts) */
let fastUntil = 0;
export function groupPollFast(ms: number) {
  const was = fastUntil > performance.now();
  fastUntil = Math.max(fastUntil, performance.now() + ms);
  if (!was && !busy) schedule();
}
const LEADER_LEFT_MS = 4000;
export function groupLeaderLeft(ms = LEADER_LEFT_MS) {
  fastUntil = Math.max(fastUntil, performance.now() + ms);
  void pollGroup();
}

export function useGroup() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => state,
  );
}

/* the game you're in now, for the poll (Play.tsx): its id, or its code if private; kept while the game runs behind
   another page (lib/gameKeep.ts) */
let gameRoom = '';
/* this tab, for the poll: the server keeps the game a tab reported while your other tabs poll without one */
const TAB = Math.random().toString(36).slice(2, 10);
export function setGroupRoom(room: string) {
  if (room !== gameRoom) gamePlace = '';
  gameRoom = room;
}
/* the Hangouts place that game is (its id; game/worldDoors.ts sets it), for the leader's Back to group follow: members
   may follow the leader into that copy (server/groups.ts leaderAt) */
let gamePlace = '';
export function setGroupPlace(id: string) {
  gamePlace = gameRoom ? id : '';
}
/* the game this tab reports to the group (a world door's walk names it: game/worldDoors.ts) */
export const groupRoomNow = () => gameRoom;
/* the leader went through a world door from this tab's room (game/worldDoors.ts follows) */
type Walk = NonNullable<GroupView['walk']>;
let onWalk: ((w: Walk) => void) | null = null;
export function setGroupWalk(cb: ((w: Walk) => void) | null) {
  onWalk = cb;
}
const walkSeen = new Map<string, number>();

/* the People sheet is open (ui/peoplePanel.tsx): the poll asks where each member is too (people=1), at the poll's own
   rate: no request added */
let people = 0;
export function setGroupPeople(on: boolean) {
  people = Math.max(0, people + (on ? 1 : -1));
  if (on && people === 1 && state.code) void pollGroup();
}

let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
/* asked while a poll was out: poll again right after it */
let again = false;
let first = true;

const where = () => {
  const p = location.pathname;
  if (state.code && p === `/group/${state.code}`) return 'page';
  return isGamePath(p) ? 'game' : 'away';
};
const since = () => state.lines[state.lines.length - 1]?.id ?? 0;
const gid = () => guestId();

/* `asked`: this view answers a poll that asked people=1; any other answer (an action's, a poll from before the sheet
   opened) keeps the members' last `at` while the sheet is open, so a group chat line doesn't blank their places */
function adopt(view: GroupView, asked = false) {
  if (people && !asked && state.view) {
    const was = new Map(state.view.members.map((m) => [m.id, m.at]));
    view = { ...view, members: view.members.map((m) => (m.at || !was.get(m.id) ? m : { ...m, at: was.get(m.id) })) };
  }
  const known = new Set(state.lines.map((l) => l.id));
  const now = first ? -Infinity : performance.now();
  first = false;
  const fresh = view.chat.filter((l) => !known.has(l.id)).map((l) => ({ ...l, got: now }));
  set({ view, lines: fresh.length ? [...state.lines, ...fresh].slice(-100) : state.lines, ended: '' });
  /* the leader started a game with you in it: go, once, if you're on the page */
  if (view.go && where() === 'page' && view.go.seq > wentTo(view.code)) {
    markWent(view.code, view.go.seq);
    navigate(view.go.path);
  } else if (view.go && where() !== 'page' && view.go.seq > wentTo(view.code)) markWent(view.code, view.go.seq);
  /* the leader went through a world door from this tab's room: follow, once */
  if (view.walk && view.walk.seq > (walkSeen.get(view.code) ?? 0)) {
    walkSeen.set(view.code, view.walk.seq);
    if (where() === 'game' && view.walk.room === gameRoom) onWalk?.(view.walk);
  }
  /* the leader took everyone back to the group page: from that game, once (this tab's game only: another tab of yours
     may be the one in it) */
  if (view.back && view.back > (backSeen.get(view.code) ?? 0) && (!view.backRooms || view.backRooms.includes(gameRoom))) {
    backSeen.set(view.code, view.back);
    const to = `/group/${view.code}`;
    /* (out of the game for good, not kept running behind the page: lib/gameKeep.ts) */
    if (where() === 'game') {
      leavingGame();
      if (rankedLeaveAsk(to)) doneLeaving();
      else navigate(to, false, true);
    } else if (gameRoom && gameAway() && !view.backFar) endKept();
  }
}
/* the last "everyone back" followed, per group (this tab) */
const backSeen = new Map<string, number>();

/* "Back to group" in a game: the leader (or a co-leader, or an admin) brings everyone in the group's game along, once
   they're out of it themselves (the leave question may come first; Stay keeps everyone where they are) */
export function backToGroup(force = false) {
  const { code, view } = state;
  if (!code) return;
  /* (it ends the game you're in: not kept in the background, lib/gameKeep.ts) */
  leavingGame();
  const to = `/group/${code}`;
  const me = view?.members.find((m) => m.id === view.you);
  /* (the game being left: the server sends back everyone in it, and in the group's game; Find a game may have moved the
     group into a fresh room since it started, so the group's own record of its room can be out of date) */
  const left = gameRoom;
  const recall = (!!view?.game || !!left) && (view?.leader === view?.you || !!view?.admin || !!me?.co);
  const go = () => {
    if (recall) sendBack(code, left);
    navigate(to, false, true);
  };
  if (!force && askLeaveFirst(to, go)) return;
  go();
}

/* "Back to group" on the group page (the leader, a co-leader or an admin): everyone in the group's game comes back,
   and a game of yours kept running behind the page ends too */
export function recallGroup() {
  const { code } = state;
  if (!code) return;
  const left = gameRoom;
  if (gameAway()) endKept();
  sendBack(code, left);
}

/* the leader's Back to group to the server (keepalive: it outlives this page, a fresh load included) */
function sendBack(code: string, left: string) {
  backSeen.set(code, (state.view?.back ?? 0) + 1);
  const body = JSON.stringify({ ...(left ? { room: left } : {}), gid: gid(), since: since() });
  void fetch(`/api/groups/${code}/back`, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body })
    .then((r) => (r.ok ? (r.json() as Promise<{ group?: GroupView }>) : null))
    .then((r) => {
      if (r?.group && state.code === code) adopt(r.group);
    })
    .catch(() => {});
}

export async function pollGroup() {
  const code = state.code;
  if (busy) {
    again = true;
    return;
  }
  if (!code) return schedule();
  busy = true;
  again = false;
  clearTimeout(timer);
  try {
    const at = where();
    const q = new URLSearchParams({ gid: gid(), since: String(since()), at, tab: TAB });
    /* (a game kept running behind this page too: you're still in it) */
    if (gameRoom) q.set('room', gameRoom);
    if (gameRoom && gamePlace) q.set('place', gamePlace);
    if (isTouch()) q.set('touch', '1');
    const asked = people > 0;
    if (asked) q.set('people', '1');
    const r = await api<{ member: boolean; group?: GroupView; removed?: boolean }>(`/groups/${code}?${q}`);
    if (state.code !== code) return;
    if (r.member && r.group) adopt(r.group, asked);
    else if (r.removed) endGroup('You were removed from this group.');
    /* timed out: on the page you're put back in; elsewhere you're out */
    else if (at === 'page') set({ view: null });
    else endGroup('You left the group.');
  } catch (e) {
    const msg = (e as Error).message;
    if (state.code === code && /gone|No such group/.test(msg)) endGroup('This group is gone.');
  } finally {
    busy = false;
    if (again) void pollGroup();
    else schedule();
  }
}

function schedule() {
  clearTimeout(timer);
  if (!state.code) return;
  const w = where();
  const slow = document.hidden ? 15_000 : w === 'page' ? 2000 : w === 'game' ? 4000 : 10_000;
  const ms = fastUntil > performance.now() ? Math.min(slow, 1000) : slow;
  timer = setTimeout(pollGroup, ms);
}

/* you're in this group now (made it, or joined through the link) */
export function enterGroup(code: string, view?: GroupView) {
  if (state.code !== code) {
    first = !view;
    writeCode(code);
    set({ code, view: null, lines: [], ended: '' });
  }
  if (view) adopt(view);
  void pollGroup();
}

function endGroup(why: string) {
  writeCode(null);
  clearTimeout(timer);
  set({ code: null, view: null, lines: [], ended: why });
}

export async function makeGroup(body: Record<string, unknown> = {}) {
  const r = await api<{ code: string }>('/groups', { method: 'POST', body: { ...body, gid: gid(), touch: isTouch() } });
  first = false;
  /* the group page polls once it's open, so the group sees you there */
  writeCode(r.code);
  set({ code: r.code, view: null, lines: [], ended: '' });
  return r.code;
}

/* a locked group's password, kept for that group in this tab so a rejoin (timed out, reload) doesn't ask again */
const pwKey = (code: string) => `tb:gpw:${code}`;
function storedPw(code: string) {
  try {
    return sessionStorage.getItem(pwKey(code)) ?? '';
  } catch {
    return '';
  }
}

/* joining a locked group without the right password throws an Error whose message says so (isPasswordError) */
export const isPasswordError = (msg: string) => /has a password|Wrong password/.test(msg);

export async function joinGroup(code: string, password?: string) {
  const pw = password ?? storedPw(code);
  const r = await api<{ group: GroupView }>(`/groups/${code}/join`, { method: 'POST', body: { gid: gid(), touch: isTouch(), ...(pw ? { pw } : {}) } });
  if (pw) {
    try {
      sessionStorage.setItem(pwKey(code), pw);
    } catch {
      /* storage off: asked again next time */
    }
  }
  first = true;
  if (state.code !== code) {
    writeCode(code);
    set({ code, view: null, lines: [], ended: '' });
  }
  adopt(r.group);
  schedule();
  return r.group;
}

export async function leaveGroup() {
  const code = state.code;
  if (!code) return;
  endGroup('');
  await api(`/groups/${code}/leave`, { method: 'POST', body: { gid: gid() } }).catch(() => {});
}

/* any member action; the answer is the group as it is now */
export async function groupAction<T = { group?: GroupView; ask?: boolean }>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const code = state.code;
  if (!code) throw new Error('You’re not in a group.');
  const r = await api<T & { group?: GroupView }>(`/groups/${code}/${action}`, { method: 'POST', body: { ...body, gid: gid(), since: since() } });
  if (r.group && state.code === code) adopt(r.group);
  return r;
}

export const sendGroupChat = (text: string) => groupAction('chat', { text });

document.addEventListener('visibilitychange', () => {
  if (!state.code) return;
  if (!document.hidden) void pollGroup();
  else schedule();
});
/* another tab joined or left a group (writeCode): this one follows */
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  const code = e.newValue;
  if (code && code !== state.code) enterGroup(code);
  else if (!code && state.code) endGroup('');
});
/* a page change: poll soon, so the group sees where you are */
window.addEventListener('popstate', () => state.code && setTimeout(pollGroup, 50));
if (state.code) void pollGroup();

/* End game for you in this game: the host (or a co-host) of a custom game, or a group's leader in a public game only
   their group plays (room.ts groupEnds; bots aside), while it's on. The Esc menu, the corner, the in-game group
   settings and the group page ask this. */
export function groupEnds(client: GameClient) {
  const v = state.view, n = client.me?.group?.n;
  if (!v || !n || client.room?.private || v.leader !== v.you || v.game?.kind !== 'public') return false;
  return [...client.players.values()].every((p) => p.bot || p.spare || p.team === TEAM_SPEC || p.group?.n === n);
}
export function canEndGame(client: GameClient) {
  const r = client.room, ph = client.state.phase;
  if (!r || r.sandbox || client.end) return false;
  if (r.private && (client.me?.host || client.me?.cohost)) return ph === 'countdown' || ph === 'playing' || ph === 'overtime';
  return groupEnds(client) && (ph === 'playing' || ph === 'overtime');
}
