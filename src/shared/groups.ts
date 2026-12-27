/* Groups (party lobbies): types shared by the server (server/groups.ts) and the page (client/pages/Group.tsx). */
import type { Queue } from './maps';
import type { RoomList } from './protocol';
import type { MapQueueView } from './mapQueue';
import type { Rules } from './rules';
import type { GroupVoiceView } from './voice';
import type { Presence } from './social';

export const GROUP_MAX = 12;
export const GROUP_CHAT_MAX = 200;
export const isGroupCode = (c: string | null | undefined): c is string => !!c && /^[a-z0-9]{6}$/.test(c);

/* the group's own name, set by the leader (2 to 32 characters); without one it's "<leader>'s group" */
export const GROUP_NAME_MIN = 2;
export const GROUP_NAME_MAX = 32;
export const groupTitle = (name: string | undefined | null, leader: string | undefined | null, none = 'Group') => name || (leader ? `${leader}’s group` : none);
/* map suggestions in group chat (server/groups.ts): one per 5 s, 20 per 10 minutes per member */
export const SUGGEST_GAP_MS = 5000;
export const SUGGEST_BURST = { n: 20, ms: 10 * 60_000 };

/* the four columns: Red, Blue, Spectating, Just here (hanging out on the page) */
export type GroupCol = 'red' | 'blue' | 'spec' | 'here';
export const GROUP_COLS: GroupCol[] = ['red', 'blue', 'spec', 'here'];
export const isGroupCol = (c: unknown): c is GroupCol => typeof c === 'string' && (GROUP_COLS as string[]).includes(c);

/* the private game the group would make: the same fields as a private lobby */
export interface GroupPrivate {
  mapId: string;
  list?: RoomList | null;
  timeLimitMin: number;
  capLimit: number;
  mercy: number;
  teamSize: number;
  bots: boolean;
  botLevel: 'rookie' | 'regular' | 'elite' | 'expert';
  flagReset: number;
  gravityStyle: 'new' | 'classic';
  listed: boolean;
  /* a sandbox (shared/sandbox.ts): no clock, bots and tools in a panel, nothing recorded; the leader hosts it */
  sandbox?: boolean;
  /* maps the group's custom games play after the lobby's map (shared/mapQueue.ts); the leader edits it through
     POST /api/groups/<code>/queue, never through settings. While the group's game runs, `at` and `next` say where it is.
     Each entry may carry its own settings (a roster: shared/mapQueue.ts MapQueueSettings). */
  queue?: MapQueueView;
  /* the advanced settings changed from the default (shared/rules.ts); none: standard rules (XP, never ranked) */
  rules?: Rules;
  /* Minimum ping, ms (RoomSettings.minPing): the room holds a faster player's inputs so everyone plays at this ping
     or more; 0 or none: off */
  minPing?: number;
  /* Party mode (server/party.ts): a random mini-game each round, points across rounds */
  party?: { rounds: number; games?: string[] };
  /* switching teams mid-game (RoomSettings.switching); none: fair */
  switching?: 'any' | 'off';
}

/* Minimum ping choices (ms) on the group page and in the lobby; the server takes any 0 to MIN_PING_MAX in 10s */
export const MIN_PING_STEPS = [0, 50, 100, 150, 200] as const;
export const MIN_PING_MAX = 300;
export const cleanMinPing = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(MIN_PING_MAX, Math.round(v / 10) * 10)) : 0);

/* a game the group played (server/groups.ts report, after records.ts saved it), newest first on the group page */
export interface GroupPastGame {
  /* the saved game (match page /m/<id>); none when nobody signed in played */
  game?: number;
  at: number;
  mapId: string;
  map: string;
  mode: string;
  score: [number, number];
  /* 1 red, 2 blue, 0 a draw */
  winner: number;
  ticks: number;
  /* the group's custom game, or Quick Play together */
  kind: 'public' | 'private';
  players: { name: string; team: number; user?: string; bot?: boolean }[];
  /* a shared replay of it (/r/<id>), when someone shared one (GET .../past only) */
  replay?: string;
}

/* a saved custom game setup (server/groups.ts): the group's settings, map queue (roster) and rules under a name, kept
   on the server so a link (/setup/<id>) can open a group with it or load it into yours */
export interface GroupConfig {
  id: string;
  name: string;
  /* who saved it (account name), none for guests */
  by?: string;
  at: number;
  priv: GroupPrivate;
}
export const isConfigId = (x: unknown): x is string => typeof x === 'string' && /^[a-z0-9]{8}$/.test(x);

/* public play: the Quick Play mode and an optional map */
export interface GroupPublic {
  queue: Queue;
  map: string;
}

export interface GroupMember {
  id: number;
  name: string;
  /* their small picture (shared/avatars.ts) */
  av?: string;
  /* account name (profile link); guests have none */
  user?: string;
  flair?: string | null;
  plus?: boolean;
  col: GroupCol;
  ready: boolean;
  /* page: on the group page; game: in a game (the group's if `inGroupGame`); away: elsewhere on the site */
  where: 'page' | 'game' | 'away';
  inGroupGame?: boolean;
  /* a phone or tablet: watches instead of playing */
  touch?: boolean;
  /* a co-leader: settings, maps, starting games and kicking, but not the leader's own powers (server/groups.ts) */
  co?: boolean;
  /* where they are, for an open People sheet (the poll's people=1): as you may see them (server/social.ts
     presenceInGroup); none: hidden, offline, a guest, or not asked */
  at?: Presence;
}

export interface GroupLine {
  id: number;
  /* the member's id when said, 0 for the group's own notes (joined, left, started a game) */
  from: number;
  name: string;
  user?: string;
  text: string;
  at: number;
  sys?: boolean;
  /* a map suggestion: shown as a card (the leader can Try it); `text` says it in plain words for game chat */
  map?: GroupMapCard;
}

export interface GroupMapCard {
  id: string;
  name: string;
  /* the maker ('' when unknown) */
  author: string;
  mode: Queue;
  /* a private map its maker suggested: only they (and the room) can load it */
  private?: boolean;
}

export interface GroupGame {
  kind: 'public' | 'private';
  seq: number;
  /* private games still in warmup */
  warmup: boolean;
  map: string;
  /* where to go to play, and to watch */
  join: string;
  watch: string;
  /* hosted on the leader's computer (shared/hosted.ts): the host's name */
  hosted?: string;
  /* the one lobby (shared/lobbyUnifyLive.ts): started straight from the group's lobby, which members go back to after */
  straight?: boolean;
}

export interface GroupView {
  code: string;
  /* the leader's name for the group; none: "<leader>'s group" (groupTitle) */
  name?: string;
  you: number;
  leader: number;
  members: GroupMember[];
  mode: 'public' | 'private';
  /* a public group: players in its games can open its page (and join) from the players list */
  open?: boolean;
  /* joining asks for a password (members already in, and friends the leader invited, skip it) */
  locked?: boolean;
  password?: string;
  /* you're an admin: the leader's controls are yours too (server/groups.ts) */
  admin?: boolean;
  pub: GroupPublic;
  priv: GroupPrivate;
  /* public play with both Red and Blue filled: one team, or against each other (asked once) */
  vs: 'same' | 'against' | null;
  chat: GroupLine[];
  game: GroupGame | null;
  /* the game this member was just sent to (the client goes there once per seq) */
  go?: { seq: number; path: string };
  /* you watch the group's game (its seq) for want of a seat (shared/groupSeats.ts): the game page puts you first in its
     line for the next one (lib/groupWait.ts) */
  wait?: number;
  /* the leader took everyone in the group's game back to the group page: go there, once per seq */
  back?: number;
  /* the game that "back" is from, this member's own (the client leaves only a game it has in it) */
  backRooms?: string[];
  /* that game is not the group's nor the one the leader left: left only where leaving costs nothing (never a ranked
     game) */
  backFar?: true;
  walk?: { seq: number; room: string; map: string; door: string; to: string; home?: string };
  /* where the leader is, for a member (ui/groupChip.tsx Back to group): `here` in this member's game; `place` and `room`
     only while the leader is in a Hangouts place copy (World lets a member follow the leader there by the group's record:
     groups.ts leaderAt); nothing while the leader is not in a game */
  lead?: { here: boolean; place?: string; room?: string };
  /* 👍 votes on the map suggestions still in chat, by line id (always whole, unlike `chat`) */
  votes?: Record<number, { n: number; mine?: boolean }>;
  /* past games: how many, and the newest one's end (the page fetches GET .../past when it changes) */
  past?: { n: number; last: number };
  /* setups saved in this group (GroupConfig), newest first */
  configs?: { id: string; name: string }[];
  /* settings changed while the group's game is on that wait for its next game (shared/groupNext.ts NEXT_LABEL keys) */
  next?: string[];
  /* group voice (shared/voice.ts, server/groupVoice.ts): only while you're in it */
  voice?: GroupVoiceView;
}

/* a group in the Groups tab on Games (GET /api/groups): public ones, and private ones with a password (locked); a
   private group with no password is never listed */
export interface GroupListing {
  code: string;
  name?: string;
  leader: { name: string; user?: string; flair?: string | null; plus?: boolean } | null;
  size: number;
  max: number;
  locked?: boolean;
  /* what the leader picked: Quick Play together (its mode) or a custom game (its map's mode) */
  mode: 'public' | 'private';
  queue: Queue | null;
  map: string;
  /* the group's game now; `watch` is left out for a locked group's custom game */
  game: { kind: 'public' | 'private'; warmup: boolean; map: string; watch?: string } | null;
}

/* GET /api/groups's total: groups with someone in them (private ones too) and the people in them (pages/Groups.tsx) */
export interface GroupTotals {
  groups: number;
  players: number;
}

/* the server's answer to a game room asking where a group member goes */
export interface GroupSeat {
  team?: 0 | 1 | 2;
  /* group-hold: sent to watch for want of a seat (game.waits), told only to a room that asked with `hold` (server-rs
     groups.rs group_wait): how many members World seated in that game; the room keeps that many seats at most for the
     ones still on the way, then puts the watcher first */
  wait?: number;
  /* a guest's group name, used in the game if it's free there */
  name?: string;
  /* the group's leader hosts the private game */
  leader?: boolean;
  /* a co-leader: the room gives them the host's settings, start and kick (room.ts coHosts) */
  cohost?: boolean;
  /* the group's private settings, sent to the first member in */
  settings?: Record<string, unknown>;
  /* start the private game once this many are in (or soon after) */
  start?: number;
  /* a public group's name and code, shown with this member in the game (private groups send neither) */
  open?: { name: string; code: string };
}
