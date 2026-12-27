/* Friends, presence and direct messages: the shapes the API sends (server: src/server/social.ts). */

import type { TeamNote } from './teams';
import type { CallMark } from './calls';

export const MAX_FRIENDS = 500;
export const MAX_DM = 500;

export interface SocialUser {
  name: string;
  displayName: string | null;
  flair: string | null;
  level: number;
  plus?: boolean;
  /* their small picture (shared/avatars.ts): a picked picture or their ball */
  av?: string;
}

/* What a friend is doing. `game`: in a room; join and watch are site paths, null when the room is private and unlisted. */
/* busy: they set themselves Unavailable (settings.chatBusy): shown as Unavailable, never joinable or watchable from
   chat (join and watch are null, no group code), and invites to them are refused */
export type Presence =
  | { state: 'offline' }
  | { state: 'site'; busy?: true }
  | { state: 'game'; map: string; custom: boolean; join: string | null; watch: string | null; mode?: string; full?: boolean; place?: { owner: string }; busy?: true; ranked?: true };
/* ranked: a ranked game under way (the room's rankedLock): seats only from the ranked line, so no Join (Spectate stays) */
/* the group a friend is in (friends list, server/groups.ts groupOfUser): its name; its code only when anyone may join */
export interface FriendGroup {
  name: string;
  open: boolean;
  code?: string;
}

export interface Friend extends SocialUser {
  since: number;
  presence: Presence;
  /* unread messages from them */
  unread: number;
  /* the group they're in, if any (shows online friends only) */
  group?: FriendGroup;
  /* last on the site or in a game (ms), and their last saved game; null when unknown or they hide when they're online */
  lastOn?: number | null;
  lastGame?: LastGame | null;
}

/* a player's most recent saved game. result: 1 won, -1 lost, 0 neither (a tie, or a loss that didn't count) */
export interface LastGame {
  map: string;
  mode: string;
  at: number;
  result: number;
}

/* GET /api/users/<name>/seen: what a profile shows. All null when they hide when they're online. */
export interface SeenData {
  state: 'game' | 'site' | 'offline' | null;
  lastOn: number | null;
  lastGame: LastGame | null;
}

/* "just now", "5 min ago", "3 h ago", "2 days ago", then a date */
export function agoText(t: number, now = Date.now()) {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400);
  if (d < 7) return `${d} ${d === 1 ? 'day' : 'days'} ago`;
  const at = new Date(t);
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (at.getFullYear() !== new Date(now).getFullYear()) opts.year = 'numeric';
  return `${at.toLocaleDateString('en-US', opts)}`;
}

export interface FriendsData {
  friends: Friend[];
  incoming: (SocialUser & { at: number })[];
  outgoing: (SocialUser & { at: number })[];
  blocked: (SocialUser & { at: number })[];
  /* ignored: you don't see their chat, emotes, horns, requests or messages (one way, they aren't told) */
  ignored: (SocialUser & { at: number })[];
  /* the room you're in now, if any: friends can be invited to it */
  inGame: { map: string; custom: boolean } | null;
  /* "Show when I'm online" */
  showOnline: boolean;
}

export type Relation = 'self' | 'friend' | 'outgoing' | 'incoming' | 'blocked' | 'none';

export interface DmMessage {
  id: number;
  mine: boolean;
  text: string;
  at: number;
  /* read by them (your messages only) */
  read?: boolean;
  /* a game invite: where to go */
  invite?: { map: string; join: string };
  /* deleted by its sender: no text, a quiet "Message deleted" in its place */
  deleted?: boolean;
  about?: any;
}

export interface Conversation extends SocialUser {
  last: { text: string; at: number; mine: boolean; invite?: boolean; deleted?: boolean };
  unread: number;
}

/* GET /api/social: the light poll for badges and toasts */
export interface SocialPoll {
  unread: number;
  requests: number;
  /* newest unread messages and requests, for toasts */
  messages: { id: number; from: SocialUser; text: string; at: number; invite?: boolean }[];
  newRequests: (SocialUser & { at: number })[];
  gifts?: { id: number; from: SocialUser; item: string; text: string; at: number }[];
  /* unread notifications (the bell) */
  notes?: number;
  /* changes when your block list does (count.latest): pages reload the friends list, so chat hides blocked players
     even when the block came from another tab */
  blocks?: string;
  /* your community's chat: its newest line id (server/communityChat.ts; members only, while communities are on) */
  cm?: number;
  /* chats with a few friends that have lines you haven't read: [chat id, unread lines] (server/friendChats.ts; left
     out when none) */
  fc?: [number, number][];
  /* your voice call and the calls ringing you (server/calls.ts; shared/calls.ts) */
  vc?: CallMark;
  /* voice calls are off (VOICE_CALLS): no Call buttons; a call you're in has ended */
  co?: 1;
}

/* ---------- who's online (GET /api/online) ---------- */

export interface OnlinePlayer extends SocialUser {
  presence: Presence;
}

export interface OnlineData {
  /* the Home card most played by people this week, for its "Popular" tag (server/sitestats.ts popularLine): one or none */
  popular?: 'ctf' | 'gravity' | 'egg' | 'mini' | null;
  /* the course Home's Gravity card plays alone (server/courseList.ts featuredCourse, shared/courses.ts) */
  course?: { id: string; name: string };
  /* people with the site open or in a game: accounts once each, guests by browser or game connection */
  online: number;
  /* of those, in a game room (playing or watching) */
  inGames: number;
  /* how many games have anyone in them */
  games?: number;
  /* guests, counted but never listed */
  guests: number;
  /* signed-in players online (counted; only your friends are named) */
  registered?: number;
  /* ?list=1: your friends who are online and show it; everyone else is only counted (registered, guests) */
  players?: OnlinePlayer[];
  hidden?: number;
  /* ?list=1: your other friends, most recently on first (at most OFFLINE_LIST), and how many more there are */
  offline?: OfflineFriend[];
  offlineMore?: number;
}

export const OFFLINE_LIST = 30;

export interface OfflineFriend extends SocialUser {
  lastOn: number | null;
  lastGame: LastGame | null;
}

/* ---------- global chat (GET/POST /api/chat) ---------- */

export const MAX_CHAT = 200;
export const CHAT_KEEP = 100;

export interface ChatMessage {
  id: number;
  at: number;
  text: string;
  /* the same message sent again in a row: shown once with a count */
  repeat?: number;
  /* account name (/u/<user>) and the name shown */
  user: string;
  name: string;
  flair: string | null;
  level: number;
  plus?: boolean;
  /* uses their reserved account name: green and bold, like in games */
  reserved?: boolean;
  mine?: boolean;
}

export interface ChatData {
  /* changes whenever the list does; send it back and an unchanged list comes back as { rev, same: true } */
  rev: string;
  same?: boolean;
  messages?: ChatMessage[];
  /* signed in: may post, or muted until (ms; MOD_FOREVER = for good) */
  canPost: boolean;
  mutedUntil?: number;
}


export const BANNED_MSG = 'This account is banned.';
export const MUTED_MSG = 'You’re muted.';

/* "until" for mutes and bans that never end */
export const MOD_FOREVER = 8_640_000_000_000_000;

/* ---------- notifications (GET /api/notifications) ---------- */

export type NoteKind = 'request' | 'accepted' | 'message' | 'invite' | 'notice' | 'call' | 'gift' | 'wall' | 'forum';

export interface Note {
  id: number;
  kind: NoteKind;
  at: number;
  read: boolean;
  /* who it's from; null for site notices */
  actor: SocialUser | null;
  /* message: how many from them */
  count?: number;
  /* request: still waiting for your answer */
  pending?: boolean;
  /* invite: the map and where to go */
  map?: string;
  join?: string;
  /* notice: what to say */
  text?: string;
  /* forum (server/forumHome.ts): the thread's title, and why you hear of it */
  title?: string;
  why?: 'mention' | 'reply' | 'follow';
  /* notice: a flair to show beside it (an achievement) */
  flair?: string;
  /* notice, a reminder (server/reminders.ts): when the event is, and the text with {when} for the reader's own zone */
  when?: number;
  tpl?: string;
  item?: string;
  private?: boolean;
  wish?: boolean;
  thanked?: boolean;
  /* teams (teams.ts): a team invite, a scrim challenge or a scrim that's ready, and whether it still wants an answer */
  team?: TeamNote;
  /* an invite to edit or view someone's map (mapShares.ts), and whether it still wants an answer */
  share?: { doc: string; map: string; role: 'editor' | 'viewer'; pending: boolean; active?: boolean };
}
