import { useSyncExternalStore } from 'react';
import type { GameClient } from '../game/client';

/* ---------- the game shown (Play.tsx sets it) ---------- */

let game: GameClient | null = null;
const subs = new Set<() => void>();

export function frameGame(client: GameClient | null) {
  game = client;
  subs.forEach((f) => f());
  return () => {
    if (game !== client) return;
    game = null;
    subs.forEach((f) => f());
  };
}

/* outside React (lib/chatUnread.ts) */
export const frameGameNow = () => game;
export function onFrameGame(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}

export function useFrameGame() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => game,
  );
}

/* Calls `fn` when the canvas changes size on its own (the page resized), not on its first report. The
   observer runs after layout, so nothing is read in the frame loop. Returns the stop. */
export function watchCanvasSize(canvas: HTMLCanvasElement, fn: () => void) {
  if (typeof ResizeObserver === 'undefined') return () => {};
  let w = canvas.clientWidth, h = canvas.clientHeight;
  const ro = new ResizeObserver((list) => {
    const r = list[list.length - 1].contentRect;
    if (Math.round(r.width) === Math.round(w) && Math.round(r.height) === Math.round(h)) return;
    w = r.width;
    h = r.height;
    fn();
  });
  ro.observe(canvas);
  return () => ro.disconnect();
}

/* ---------- the game chat's channel ---------- */
type ChatChannel = 'all' | 'team' | 'group' | 'squad';
type ChatCtx = 'group' | 'game';
const ctxOf = (inGroup: boolean): ChatCtx => (inGroup ? 'group' : 'game');
let channel: ChatChannel | null = null;
/* the context `channel` was picked in: a new context starts on its own remembered channel */
let channelCtx: ChatCtx | null = null;
const chanSubs = new Set<() => void>();

/* the channel last picked or sent on, per context (rememberChannel), kept in this browser */
const CHAN_KEY = 'tb:chatChannels';
let remembered: Record<ChatCtx, ChatChannel> = (() => {
  const out: Record<ChatCtx, ChatChannel> = { group: 'all', game: 'all' };
  try {
    const v = JSON.parse(localStorage.getItem(CHAN_KEY) ?? '{}') as Record<string, unknown>;
    for (const k of ['group', 'game'] as const) if (v[k] === 'team' || (v[k] === 'group' && k === 'group')) out[k] = v[k] as ChatChannel;
  } catch {
    /* none kept */
  }
  return out;
})();
/* picked (Tab, a click on the channel) or sent on: Enter opens on it next time in this context */
function rememberChannel(c: ChatChannel, inGroup: boolean) {
  const k = ctxOf(inGroup);
  if (c === 'squad' || (c === 'group' && !inGroup) || remembered[k] === c) return;
  remembered = { ...remembered, [k]: c };
  try {
    localStorage.setItem(CHAN_KEY, JSON.stringify(remembered));
  } catch {
    /* not kept; fine for this visit */
  }
}
/* the channel Enter opens on */
export const defaultChannel = (inGroup: boolean): ChatChannel => remembered[ctxOf(inGroup)];

export function setChatChannel(c: ChatChannel, inGroup?: boolean) {
  const k = inGroup === undefined ? channelCtx : ctxOf(inGroup);
  if (channel === c && channelCtx === k) return;
  channel = c;
  channelCtx = k;
  chanSubs.forEach((f) => f());
}
/* picked by hand: the box follows, and it's remembered */
export function pickChannel(c: ChatChannel, inGroup: boolean) {
  setChatChannel(c, inGroup);
  rememberChannel(c, inGroup);
}

/* ---------- a game on (the top bar slides away while one is played) ---------- */
/* where the game shown is: 'live' being played (its countdown too), 'end' its end screen, 'idle' anything else (no
   game, its lobby or warmup). Checked twice a second (never per frame) */
type GameStage = 'idle' | 'live' | 'end';
let stageNow: GameStage = 'idle';
const stageSubs = new Set<() => void>();
let stageTimer: ReturnType<typeof setInterval> | null = null;
const stageOf = (c: GameClient | null): GameStage => {
  if (!c) return 'idle';
  const ph = c.state.phase;
  return c.end ? 'end' : ph === 'countdown' || ph === 'playing' || ph === 'overtime' ? 'live' : 'idle';
};
function checkStage() {
  const now = stageOf(game);
  /* (a walk through a world door ends with the next room being played: the same update, so the top bar never shows between) */
  const hopEnds = now === 'live' && !!hop && game !== hop.from;
  if (now === stageNow && !hopEnds) return;
  stageNow = now;
  if (hopEnds) doorHop(false);
  stageSubs.forEach((f) => f());
}
/* (a new game shown is read at once, not at the next tick) */
subs.add(checkStage);
function onStage(cb: () => void) {
  stageSubs.add(cb);
  if (!stageTimer) {
    checkStage();
    stageTimer = setInterval(checkStage, 500);
  }
  return () => {
    stageSubs.delete(cb);
    if (!stageSubs.size && stageTimer) {
      clearInterval(stageTimer);
      stageTimer = null;
    }
  };
}
export function useGameStage(): GameStage {
  return useSyncExternalStore(onStage, () => stageNow);
}
/* the game shown is being played: not its lobby or warmup, not the end screen */
export const useGameLive = () => useGameStage() === 'live';

/* ---------- the end's replay (the top bar waits for it) ---------- */
/* the finale may still start (Play.tsx starts it on the room's end within FIN_START_MS when the game ended on a cap):
   the room's state not in yet, or it says the game ended on a cap (endHold.finale) whose cap may still be on its way;
   from a room without endHold, only when the cap is already here. Never with Show replays off, after the finale's own
   decision (`decided`: started, skipped, or an end kept across a reload), or past FIN_START_MS */
export const FIN_START_MS = 2500;
export function replayMay(o: { decided: boolean; sinceEnd: number; replays: boolean; ended: boolean; endHold?: { finale?: 1 } | null; capNearEnd: boolean }) {
  if (o.decided || !o.replays || o.sinceEnd >= FIN_START_MS) return false;
  if (!o.ended) return true;
  return o.endHold ? !!o.endHold.finale : o.capNearEnd;
}
/* the top bar shown by itself (not pulled down): in the lobby, warmup or no game; at the end once the page has seen it
   (two frames on, so the frame loop has held it first) and no replay holds it */
export const barAutoOf = (stage: GameStage, endSeen: boolean, held: boolean) => stage === 'idle' || (stage === 'end' && endSeen && !held);
let replayHold: GameClient | null = null;
const holdSubs = new Set<() => void>();
export function holdBarForReplay(client: GameClient, on: boolean) {
  const next = on ? client : replayHold === client ? null : replayHold;
  if (next === replayHold) return;
  replayHold = next;
  holdSubs.forEach((f) => f());
}
const replayHeld = (client: GameClient | null) => !!client && replayHold === client;
/* the game shown holds the top bar away for its replay */
export function useReplayHold() {
  const client = useFrameGame();
  useSyncExternalStore(
    (cb) => {
      holdSubs.add(cb);
      return () => void holdSubs.delete(cb);
    },
    () => replayHold,
  );
  return replayHeld(client);
}

/* ---------- a walk through a world door (game/worldDoors.ts) ---------- */
/* From the door's answer until the next room is being played, the page stays in the game's own look: the frame keeps the
   top bar away (no entry wait, no bar between the two rooms: ui/playFrame.tsx), so the HUD's rows never move. Ends by
   itself after HOP_MAX_MS (the join failed or the room is a lobby: the bar comes back as on any page). */
const HOP_MAX_MS = 8000;
let hop: { from: GameClient | null; t: ReturnType<typeof setTimeout> } | null = null;
let hopped = false;
const hopSubs = new Set<() => void>();
export function doorHop(on: boolean) {
  if (!on && !hop) return;
  if (hop) clearTimeout(hop.t);
  hop = on ? { from: game, t: setTimeout(() => doorHop(false), HOP_MAX_MS) } : null;
  if (on) hopped = true;
  hopSubs.forEach((f) => f());
}
export const doorHopNow = () => !!hop;
/* this tab has walked through a door: the hints a game shows once on entry stay away in the rooms after it */
export const doorHopped = () => hopped;
function onDoorHop(cb: () => void) {
  hopSubs.add(cb);
  return () => void hopSubs.delete(cb);
}
export function useDoorHop() {
  return useSyncExternalStore(onDoorHop, doorHopNow);
}
