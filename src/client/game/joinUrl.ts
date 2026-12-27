/* The address an online game's socket joins (pages/Play.tsx): who you are, the game asked for (a code, a room, Quick
   Play's mode and region by your pings), from the page's address, settings and this tab's last game. Apart from Play
   so the socket can open as the page starts (game/earlySocket.ts) with the very same address. */
import { getSettings, REGION_LABEL } from '../lib/settings';
import { doorFor } from './doorKeep';
import { isTouch } from '../lib/device';
import { isQueue, lineOf } from '../../shared/maps/queues';
import { isPlayQueue } from '../../shared/featured';
import { keptPings, pingsParam } from '../lib/regionPing';
import { guestId } from '../lib/guestId';
import { joinerSet, lookLine } from '../lib/joiner';
import { FIND_ON } from '../../shared/findGameLive';
import { isRustRoom, rustMarkOf, RUST_PARAM } from '../../shared/rustTest';
import type { GameKind } from './simLink';

/* The public game this tab was last in, kept for a minute after leaving it by refreshing (not by leaving on
   purpose: going to another page clears it). */
const LAST_GAME = 'tb:lastGame';
export function lastGame() {
  try {
    const v = JSON.parse(sessionStorage.getItem(LAST_GAME) ?? 'null') as { id: string; at: number } | null;
    return v && Date.now() - v.at < 60_000 && typeof v.id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(v.id) ? v.id : null;
  } catch {
    return null;
  }
}
const LEFT_GAME = 'tb:leftGame';
const LEFT_MS = 3 * 60_000;
/* (the last few, for the Games list's "You left", lib/shownGames.ts) */
const LEFT_KEEP = 5;
const okId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(id);
/* the games you left on purpose in the last LEFT_MS, newest first (an older single entry reads as one) */
export function leftGames(): { id: string; at: number }[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(LEFT_GAME) ?? 'null') as unknown;
    const list = (Array.isArray(raw) ? raw : raw ? [raw] : []) as { id?: unknown; at?: unknown }[];
    const now = Date.now();
    return list
      .filter((v): v is { id: string; at: number } => !!v && okId(v.id) && typeof v.at === 'number' && Number.isFinite(v.at) && now - v.at < LEFT_MS)
      .map((v) => ({ id: v.id, at: v.at }))
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}
export function noteLeftGame(id: string) {
  keepLastGame(null);
  if (!okId(id)) return;
  try {
    sessionStorage.setItem(LEFT_GAME, JSON.stringify([{ id, at: Date.now() }, ...leftGames().filter((v) => v.id !== id)].slice(0, LEFT_KEEP)));
  } catch {
    /* storage blocked: the pick may offer it again */
  }
}
function leftGame() {
  return leftGames()[0]?.id ?? null;
}
/* the game left on purpose last, and when (lib/keptShow.ts: a client made before that moment, in that game, is the one left) */
export function leftGameAt(): { id: string; at: number } | null {
  return leftGames()[0] ?? null;
}
export function keepLastGame(id: string | null) {
  try {
    if (id) sessionStorage.setItem(LAST_GAME, JSON.stringify({ id, at: Date.now() }));
    else sessionStorage.removeItem(LAST_GAME);
  } catch {
    /* storage blocked: no coming back after a refresh */
  }
}

export interface JoinOpts {
  code?: string;
  pw?: string;
  spectate?: boolean;
  roomId?: string;
}

/* what a join by these options is (game/simLink.ts GameKind, for Add ping). 'ranked': the room is one the Ranked queue
   sent this player to, known to the page before the socket opens (`ranked`: the Ranked line's room while it plays,
   lib/rankedLine.ts rankedPlayRoom, and a held seat in a Ranked line game, ui/waitDock.tsx heldLineRoom); compared
   with the code and the room id, so /g/<room>, /play?room=<room> and the rejoin all match. Otherwise a room by its code
   is 'private' (the server's own code test, worker.ts; a public room's name never fits it) and everything else is
   'public' (Quick Play, rated or not). Only 'ranked' is off for Add ping */
export function joinGameKind({ code, roomId }: JoinOpts, search = location.search, ranked: readonly (string | null | undefined)[] = []): GameKind {
  const id = (v: string | undefined) => !!v && ranked.some((r) => !!r && r === v);
  if (id(code) || id(roomId)) return 'ranked';
  return code && /^[a-z0-9]{3,12}$/.test(code) && !rustMarkOf(search) ? 'private' : 'public';
}

export function gameJoinUrl({ code, pw, spectate, roomId }: JoinOpts): string {
  const s = getSettings();
  const params = new URLSearchParams();
  if (code) params.set('code', code);
  if (code && pw) params.set('pw', pw);
  /* phones and tablets watch (and chat) for now: there's no playing without a keyboard */
  if (spectate || isTouch()) params.set('spectate', '1');
  if (roomId) params.set('room', roomId);
  /* through a world door: the door to arrive at (game/worldDoors.ts) */
  const door = code ? doorFor(code) : null;
  if (door) params.set('door', door);
  /* ?region= (the far server hint's Play nearer) is for this one game; else the Server setting */
  const oneRegion = new URLSearchParams(location.search).get('region');
  /* (Joiner settings: the regions ticked, lib/joiner.ts; one is a fixed Server, several go as regions=) */
  const set = joinerSet(s);
  const region = oneRegion && REGION_LABEL[oneRegion] ? oneRegion : set.length === 1 ? set[0] : 'auto';
  if (region && region !== 'auto') params.set('region', region);
  else if (!oneRegion && set.length > 1 && !code && !roomId) params.set('regions', set.join(','));
  /* (My region only: your own region's rooms) */
  else if (!oneRegion && !set.length && s.regionHome && !code && !roomId) params.set('home', '1');
  /* ?mode= (Home's Duel) is for this one join; else the Quick Play mode setting */
  /* (a folded line asks for its own: ?mode=nf is capture the flag's, shared/maps/queues.ts lineOf) */
  const oneMode = lineOf(new URLSearchParams(location.search).get('mode'));
  const playMode = lineOf(isPlayQueue(oneMode, isQueue) ? oneMode : s.playMode);
  if (!code && !roomId && playMode && playMode !== 'any') params.set('mode', playMode);
  /* the mini-games line (Mini-games page, Party): the mini-game asked for, on a public server room */
  const oneMap = new URLSearchParams(location.search).get('map');
  if (!code && !roomId && oneMode === 'mini' && oneMap && /^[a-z0-9-]{1,40}$/.test(oneMap)) params.set('map', oneMap);
  /* a refresh (or a dropped tab) within a minute goes back to the same public game: the server puts you back on
     your team after a short wait, if you still have a seat there */
  /* the end screen's New players: Quick Play into any other room than the one just left */
  const notRoom = new URLSearchParams(location.search).get('new');
  if (!code && !roomId && notRoom && /^[a-z0-9_-]{1,80}$/.test(notRoom)) params.set('not', notRoom);
  /* (the game you just left on purpose: not that one again, noteLeftGame) */
  const left = leftGame();
  if (!code && !roomId && !notRoom && left) params.set('not', left);
  /* Find a game: the region by your measured pings (lib/regionPing.ts, measured on Home), unless you picked a Server */
  if (!code && !roomId && (!region || region === 'auto') && set.length < 2 && !s.regionHome) {
    const pings = pingsParam(keptPings());
    if (pings) params.set('pings', pings);
  }
  /* a game by its code: the same pings, so a custom game goes to a Dedicated server only near enough (server/roomPlace.ts) */
  if (code) {
    const pings = pingsParam(keptPings());
    if (pings) params.set('pings', pings);
  }
  /* the Rust test room's marker (shared/rustTest.ts): every join of this page goes there or is told why */
  const rust = rustMarkOf(location.search);
  if (rust) params.set(RUST_PARAM, rust);
  if (!code && !roomId && !spectate && !oneRegion && !notRoom && !oneMap) {
    const last = lastGame();
    /* a one-off mode goes back only to a game of that mode (public room names carry it); a Rust test room only with
       its marker, and with the marker only one */
    if (last && last !== left && isRustRoom(last) === !!rust && (!isPlayQueue(oneMode, isQueue) || last.split('-')[2] === oneMode)) params.set('room', last);
  }
  /* a ranked seat the waiting line offered ("Join a ranked game in progress") */
  const seatTok = new URLSearchParams(location.search).get('seat');
  if (roomId && seatTok && /^[a-z0-9]{8,32}$/.test(seatTok)) params.set('seat', seatTok);
  /* who this browser is, so a guest can be recognized when they come back */
  params.set('gid', guestId());
  if (navigator.webdriver) params.set('auto', '1');
  /* a game your group started: the group says where you go (a team, or watching) */
  const grp = new URLSearchParams(location.search).get('group');
  if (grp && /^[a-z0-9]{6}$/.test(grp)) params.set('group', grp);
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws?${params}`;
}

/* A plain Find a game looks first (lib/joiner.ts lookPlan: the joiner for Capture, a While you wait pick for another
   line) and may go elsewhere (pages/Play.tsx), so nothing joins before it has looked: the early socket
   (game/earlySocket.ts) skips it too. Phones and tablets watch (gameJoinUrl), so they skip it. */
export function waitsFirst({ code, roomId, spectate }: JoinOpts): boolean {
  const s = getSettings();
  const q = new URLSearchParams(location.search);
  const plain = !code && !roomId && !spectate && !['map', 'region', 'new', 'wait', 'group', 'seat', 'room', RUST_PARAM].some((k) => q.has(k)) && q.get('mode') !== 'mini';
  return FIND_ON && plain && !isTouch() && !!lookLine(s) && !lastGame();
}
