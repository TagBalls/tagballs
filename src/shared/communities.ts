/* Communities: the numbers, rules and shapes shared by World (server/communities.ts) and the pages
   (pages/Communities.tsx, pages/Community.tsx). The switch is COMMUNITIES_ON (shared/communitiesLive.ts). */
import { dropInvisible } from './bio';
import { staffyName } from './names';
import { blockedText } from './slurs';
import type { Presence, SocialUser } from './social';

export { COMMUNITIES_ON } from './communitiesLive';

export const COMMUNITY_MAX = 10_000;
/* officers: 5, and one more per OFFICERS_PER members, up to OFFICERS_MAX */
const OFFICERS_BASE = 5;
const OFFICERS_PER = 100;
const OFFICERS_MAX = 50;
export const officersMax = (members: number) => Math.min(OFFICERS_MAX, OFFICERS_BASE + Math.floor(Math.max(0, members) / OFFICERS_PER));
/* asks waiting on one community, and one player's asks out at once */
export const REQUESTS_MAX = 100;
export const ASKS_PER_PLAYER = 3;
/* invites waiting on one community (by name, friends only) */
export const INVITES_MAX = 40;
/* the member list: a page of people (shared/paging.ts PER.people), by a cursor (no count of the rows before it) */
export const MEMBERS_PER = 40;
/* leaving: this long before joining another; removed: this long before that one again */
export const LEAVE_COOLDOWN_MS = 12 * 3600_000;
export const REMOVED_MS = 7 * 86_400_000;
/* making one: account age and level; the name and tag change once a week */
export const CREATE_AGE_MS = 3 * 86_400_000;
export const CREATE_LEVEL = 5;
export const RENAME_MS = 7 * 86_400_000;
/* an ask turned down: this long before asking that community again (a link or an invite still works) */
export const DECLINED_MS = 3 * 86_400_000;
export const ABOUT_MAX = 140;
/* the list: a page of cards */
export const LIST_PER = 24;

export type JoinMode = 'open' | 'request' | 'invite';
export const JOIN_MODES: readonly JoinMode[] = ['open', 'request', 'invite'];
export const isJoinMode = (v: unknown): v is JoinMode => JOIN_MODES.includes(v as JoinMode);
export type CommunityRole = 'owner' | 'officer' | 'member';

/* the permission set: fixed, small, the same for every community */
export type CommunityPower = 'edit' | 'officers' | 'transfer' | 'disband' | 'answer' | 'invite' | 'remove' | 'removeOfficer' | 'link';
const POWERS: Record<CommunityRole, readonly CommunityPower[]> = {
  owner: ['edit', 'officers', 'transfer', 'disband', 'answer', 'invite', 'remove', 'removeOfficer', 'link'],
  officer: ['answer', 'invite', 'remove', 'link'],
  member: [],
};
export const mayDo = (role: CommunityRole | null | undefined, p: CommunityPower) => !!role && POWERS[role].includes(p);

/* languages and regions a community says it plays in (the list's filters) */
export const COMMUNITY_LANGS = ['en', 'es', 'fr', 'pt', 'de', 'ja', 'other'] as const;
export type CommunityLang = (typeof COMMUNITY_LANGS)[number];
export const COMMUNITY_REGIONS = ['na', 'eu', 'sa', 'asia', 'oc', 'any'] as const;
export type CommunityRegion = (typeof COMMUNITY_REGIONS)[number];

/* names: as team names, ASCII only (look-alike letters from other alphabets can't pass as another community) */
const COMMUNITY_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 .'&-]{1,22}[A-Za-z0-9.])$/;
const COMMUNITY_TAG_RE = /^[A-Za-z0-9]{2,4}$/;
export const cleanName = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
export const cleanTag = (v: unknown) => String(v ?? '').trim().toUpperCase();
/* the about line: one line; full-width and other compatibility forms read as plain letters (NFKC), then the bio's
   invisible-character rule (shared/bio.ts dropInvisible), so "disc<word joiner>ord" is "discord"; no links */
export const cleanAbout = (v: unknown) =>
  dropInvisible(String(v ?? '').normalize('NFKC')).replace(/\s+/g, ' ').trim();
/* (any "word.xx/" too: bit.ly/x, youtu.be/x, dsc.gg/x) */
export const LINKY = /https?:|www\.|\.(com|net|org|gg|io|xyz|ru|me|co|tv|ly|be)\b|\.[a-z]{2,}\/|discord|t\.me\//i;

/* a name's key for "taken": case, spaces and marks dropped, digits and I/l/rn read as the letters they pass for, so
   "Night Owls", "NIGHT-OWLS" and "N1ght 0wls" are one name */
export const nameKey = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/8/g, 'b').replace(/rn/g, 'm').replace(/i/g, 'l');
/* tags kept for the site, staff and bots, by pattern over the name key (so MODZ, M0DZ, ADMS, STFF, GMS, TB1 are all
   caught without a longer list): staff words anywhere in it, the site's and bots' words at its start, "AI" alone */
const RESERVED_TAG = /mod|adm|sta?f|dev|^(?:tb|tgb|tp|gm|sys|bot|cpu|tag|bal|off|help|news|nul)|^al$/;

type Problem = 'name' | 'nameWord' | 'tag' | 'tagWord' | 'about' | 'aboutLink';
export function nameProblem(name: string): Problem | null {
  if (!COMMUNITY_NAME_RE.test(name)) return 'name';
  /* (a letter said three times or more reads as two: "Stafff" is "Staff") */
  if (/^some\s*ball\b/i.test(name) || blockedText(name) || staffyName(name) || staffyName(name.replace(/(.)\1{2,}/gi, '$1$1')) || /tag\s*balls?/i.test(name.replace(/[^a-z]/gi, ' '))) return 'nameWord';
  return null;
}
export function classicGameblem(tag: string): Problem | null {
  if (!COMMUNITY_TAG_RE.test(tag)) return 'tag';
  if (blockedText(tag) || staffyName(tag) || RESERVED_TAG.test(nameKey(tag))) return 'tagWord';
  return null;
}
export function aboutProblem(about: string): Problem | null {
  if (about.length > ABOUT_MAX) return 'about';
  if (blockedText(about)) return 'nameWord';
  if (LINKY.test(about)) return 'aboutLink';
  return null;
}

/* the emblem: one of the team colors and one flair the maker has (shared/flairs.ts); no uploads */
export interface Emblem {
  color: string;
  flair: string | null;
}

export interface CommunityLite {
  id: number;
  name: string;
  tag: string;
  emblem: Emblem;
  about: string;
  mode: JoinMode;
  lang: CommunityLang;
  region: CommunityRegion;
  members: number;
  /* members on in the last 7 days (real last-seen times) */
  active: number;
  created: number;
}
export interface CommunityMember extends SocialUser {
  role: CommunityRole;
  joined: number;
  /* where they are now (server/social.ts presenceOfUsers, from memory: no read per member) */
  presence?: Presence;
}
export interface CommunityView extends CommunityLite {
  roster: CommunityMember[] | null;
  /* the cursor for the page after `roster` (none: that was all) */
  rosterNext?: string;
  staff?: Record<string, CommunityRole>;
  /* members on now (on the site or in a game) and in a game, and up to 3 of them (playing first) */
  online?: number;
  playing?: number;
  now?: CommunityMember[];
  /* the chat's slow mode in seconds (officers' choice, never under slowFloor of the size) */
  slow?: number;
  /* officers: their friends who are already members (the Invite place leaves them out) */
  friendsIn?: string[];
  /* (members: the chat's newest line id and the lines from others after where you read up to, for the Chat place) */
  you: { role: CommunityRole; joined: number; last?: number; unread?: number } | null;
  /* what you can do from outside: join, ask, asked (waiting), invited, or why not */
  door: 'join' | 'ask' | 'asked' | 'invited' | 'full' | 'closed' | 'member' | 'elsewhere' | 'cooldown' | 'kid' | 'out';
  requests?: (SocialUser & { at: number })[];
  invites?: SocialUser[];
  link?: string;
  /* staff: hidden from lists */
  hidden?: boolean;
  renameAt?: number;
}
/* one page of the member list; `next`: the cursor for the page after (none: the end) */
export interface MemberPage {
  rows: CommunityMember[];
  next?: string;
  total: number;
  page: number;
}
export interface CommunityList {
  rows: CommunityLite[];
  total: number;
  page: number;
  per: number;
}
export interface MyCommunity {
  community: CommunityLite | null;
  role: CommunityRole | null;
  invites: (CommunityLite & { by: string | null })[];
  asks: number[];
  /* until when you can't join another (after leaving) */
  cooldown: number;
  canCreate: boolean;
  /* (answer: the age question is unanswered or skipped) */
  why?: 'age' | 'level' | 'kid' | 'member' | 'answer';
}
/* the tag beside a name on lists and profiles */
export interface CommunityTag {
  id: number;
  tag: string;
  name: string;
  color: string;
}

/* the last CHAT_KEEP lines a community; CHAT_MAX characters a line; 1 line per CHAT_GAP_MS and CHAT_PER_MIN a minute */
export const CHAT_KEEP = 300;
export const CHAT_MAX = 200;
export const CHAT_GAP_MS = 1200;
export const CHAT_PER_MIN = 30; /* example value */
/* slow mode: one line per this many seconds per person. Officers pick a step; a big community never goes under its
   floor (500 people typing at once is a wall, not a chat) */
export const SLOW_STEPS = [0, 3, 5, 10, 30, 60, 120] as const;
export const slowFloor = (members: number) => (members >= 5000 ? 5 : members >= 1000 ? 3 : 0);
export const slowOf = (set: number, members: number) => Math.max(slowFloor(members), SLOW_STEPS.includes(set as never) ? set : 0);
const DOT_LIKE = /[\u3002\uff61\ufe52\uff0e\u2024\u06d4\u0589\u1362\u2e3c\u00b7\u2027\u30fb\u0387\u2219\u22c5]/g;
export const linkPlain = (t: string) => t.normalize('NFKC').replace(DOT_LIKE, '.');
/* lines kept for officers' look at one member's lines: CHAT_KEEP, more for a big one (the page reads CHAT_KEEP) */
export const chatStore = (members: number) => Math.min(3000, Math.max(CHAT_KEEP, Math.floor(members / 2)));
/* officers: one member's recent lines, a page */
export const CHAT_BY_PER = 25;
/* officers mute a member in this chat for one of these (minutes); 0 lifts it */
export const CHAT_MUTES = [10, 60, 1440] as const;
export const CHAT_MUTE_MAX_MIN = 7 * 1440;
export interface CommunityChatLine {
  id: number;
  at: number;
  text: string;
  /* the account name (links, mute) and the name shown */
  user: string;
  name: string;
  level: number;
  plus?: boolean;
  mine?: boolean;
}
export interface CommunityChatData {
  lines: CommunityChatLine[];
  /* changes on every new line, removal or mute; the page sends it back and an unchanged one answers `same` */
  rev: number;
  same?: true;
  /* the page's lines are stale (World started again): replace them with these */
  reset?: true;
  /* lines removed since the page's rev */
  gone?: number[];
  /* the newest line's id, and where you had read up to before this answer */
  last: number;
  read: number;
  canPost: boolean;
  /* slow mode: one line per this many seconds (none: off) */
  slow?: number;
  /* why not: muted on the site (until) or in this community (until), or under 13 */
  why?: 'muted' | 'chatMuted' | 'kid';
  until?: number;
}
