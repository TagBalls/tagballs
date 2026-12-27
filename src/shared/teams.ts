/* Teams and scrims: numbers and shapes shared by the server (server/teams.ts, server/scrimRoom.ts) and the pages
   (client/pages/Team.tsx, client/ui/teams.tsx). */
import type { Presence, SocialUser } from './social';
import type { TierId } from './ranks';

export const TEAM_MAX = 8;
/* teams one account can be in */
export const TEAMS_PER_PLAYER = 3;
/* starters at most (the biggest scrim is 4v4) */
export const STARTERS_MAX = 4;
export const SCRIM_SIZES = [2, 3, 4] as const;
export const SCRIM_MODES = ['ctf', 'nf'] as const;
export type ScrimMode = (typeof SCRIM_MODES)[number];
/* a side with nobody there this long after the accept forfeits */
export const NO_SHOW_MS = 10 * 60_000;
/* an unanswered challenge lapses */
export const CHALLENGE_TTL_MS = 24 * 3600_000;
/* open challenges a team may have sent at once */
export const OPEN_CHALLENGES = 3;
/* team chat: messages kept per team, and the longest one */
export const TEAM_CHAT_KEEP = 200;
export const TEAM_CHAT_MAX = 200;
/* a message to a team's captains from someone outside it (a bell notice, which keeps 200 characters with the name and tag) */
export const TEAM_NOTE_MAX = 140;

export const TEAM_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 .'&-]{1,22}[A-Za-z0-9.])$/;
export const TEAM_TAG_RE = /^[A-Za-z0-9]{2,4}$/;
export const cleanTeamName = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, ' ');
export const cleanTag = (v: unknown) => String(v ?? '').trim();

/* the palette: id and color */
export const TEAM_COLORS: { id: string; hex: string; name: string }[] = [
  { id: 'ember', hex: '#e8590c', name: 'Ember' },
  { id: 'gold', hex: '#e0a100', name: 'Gold' },
  { id: 'lime', hex: '#5fa924', name: 'Lime' },
  { id: 'teal', hex: '#0f9488', name: 'Teal' },
  { id: 'sky', hex: '#2f8fe0', name: 'Sky' },
  { id: 'violet', hex: '#7c4ddb', name: 'Violet' },
  { id: 'rose', hex: '#d6336c', name: 'Rose' },
  { id: 'slate', hex: '#5c6b7a', name: 'Slate' },
];
export const TEAM_COLOR_BY_ID: Record<string, string> = Object.fromEntries(TEAM_COLORS.map((c) => [c.id, c.hex]));
export const isTeamColor = (c: unknown): c is string => typeof c === 'string' && c in TEAM_COLOR_BY_ID;

export type TeamRole = 'captain' | 'co' | 'member';
export type TeamSlot = 'starter' | 'sub';

/* a team as lists show it */
export interface TeamLite {
  tag: string;
  name: string;
  color: string;
  members: number;
  wins: number;
  losses: number;
}

/* a team's Elo (shared/ranks.ts): tier null until TEAM_PLACEMENT scrims; rank: place on the Teams board */
export interface TeamRank {
  rating: number;
  rated: number;
  tier: TierId | null;
  rank: number | null;
}

export interface TeamMemberView extends SocialUser {
  role: TeamRole;
  slot: TeamSlot;
  joined: number;
  presence: Presence;
}

export type ScrimStatus = 'asked' | 'declined' | 'cancelled' | 'expired' | 'set' | 'done' | 'forfeit' | 'void';

export interface ScrimView {
  id: number;
  status: ScrimStatus;
  /* this team challenged (red side), or was challenged (blue side) */
  home: boolean;
  vs: { tag: string; name: string; color: string };
  size: number;
  mode: ScrimMode;
  /* map name, or '' for any map of the mode (until a map is picked at the accept) */
  map: string;
  minutes: number;
  caps: number;
  at: number;
  /* set: where to play or watch, and when a side with nobody there forfeits */
  join?: string;
  watch?: string;
  deadline?: number;
  /* done or forfeit: won, lost or a draw; the score as this team, them */
  result?: 'won' | 'lost' | 'draw';
  score?: [number, number];
}

export interface TeamView extends TeamLite {
  created: number;
  roster: TeamMemberView[];
  /* your place in it, or null */
  you: { role: TeamRole; slot: TeamSlot } | null;
  /* you were invited and haven't answered */
  invited: boolean;
  /* captains only: invites waiting for an answer */
  pending?: SocialUser[];
  draws: number;
  /* asked (both ways) and set, newest first */
  open: ScrimView[];
  /* played or forfeited, newest first */
  recent: ScrimView[];
  rank: TeamRank;
  /* members: team chat messages you haven't read */
  unread?: number;
}

export interface MyTeams {
  /* unread: team chat messages you haven't read */
  teams: (TeamLite & { role: TeamRole; slot: TeamSlot; live?: boolean; unread?: number })[];
  invites: (TeamLite & { by: SocialUser | null })[];
}

/* the bell (notify.ts): what a team notification is about, and whether it still wants an answer */
export interface TeamNote {
  kind: 'invite' | 'challenge' | 'ready';
  tag: string;
  color: string;
  vs?: { tag: string; color: string };
  size?: number;
  scrim?: number;
  pending: boolean;
}

/* the in-game tag beside a name (scrims only) */
export interface TeamTagInfo {
  tag: string;
  color: string;
  /* a captain of that team (they can start the scrim) */
  cap?: boolean;
}

/* home base's answer to a private room asking whether it holds a scrim (server/scrimRoom.ts) */
export interface ScrimSeat {
  id: number;
  /* already decided (played, forfeited or called off): nothing more happens in this room */
  over: boolean;
  size: number;
  deadline: number;
  /* red, blue: each side's team and its members (starters seat first) */
  sides: [ScrimSide, ScrimSide];
  settings: { timeLimitMin: number; capLimit: number; teamSize: number };
  /* a ranked match's room (rankedLine.ts seat; server-rs rankedmatch.rs, feat ranked-match): World's match id and
     each side's bot seats; an older tb-rooms plays it as a plain scrim. `ot: 'plain'` (feat ranked-ot): overtime without
     Juke Juice or the longer respawn, rules otherwise untouched so the game stays ranked. `mercy` (feat ranked-lead,
     Capture only, with capLimit 0): the lead that ends the game */
  ranked?: { match: string; bots: [number, number]; game?: import("./ranked").RankedFamily; ot?: 'plain'; mercy?: number };
  /* a player league game's room (server/playerLeague/ seat): World's match and game number; the room plays it as a
     plain scrim (no room change) */
  league?: { match: number; game: number };
}
interface ScrimSide {
  team: number;
  tag: string;
  name: string;
  color: string;
  members: { id: number; starter: boolean; captain: boolean }[];
}

/* the room's view for the lobby (RoomInfo.scrim) */
export interface ScrimRoomInfo {
  tags: [TeamTagInfo, TeamTagInfo];
  size: number;
  deadline: number;
  /* the game was played or the scrim is decided */
  over: boolean;
}

/* ---------- team chat (members only) ---------- */

export interface TeamChatLine {
  id: number;
  at: number;
  text: string;
  /* the account name (profile link, ignores) and the name to show */
  user: string;
  name: string;
  level: number;
  plus?: boolean;
  mine?: boolean;
}
export interface TeamChatData {
  lines: TeamChatLine[];
  canPost: boolean;
  mutedUntil?: number;
}

/* ---------- history ---------- */

/* one scrim on the History tab: who played for this team (null for scrims saved before rosters were kept, and for
   forfeits), and the rating change it brought */
export interface TeamHistoryRow extends ScrimView {
  players: SocialUser[] | null;
  rating?: { before: number; after: number };
}
export interface TeamTotals {
  played: number;
  wins: number;
  losses: number;
  draws: number;
  /* scrims this team won or lost by forfeit */
  forfeitWins: number;
  forfeitLosses: number;
  /* wins out of every decided scrim, 0 to 100 (null before any) */
  winRate: number | null;
  /* the newest run of one result ('won' or 'lost'; a draw ends a run), and the longest run of wins */
  streak: { result: 'won' | 'lost'; n: number } | null;
  best: number;
}
export interface TeamHistory {
  rows: TeamHistoryRow[];
  totals: TeamTotals;
  cups?: TeamCupRow[];
}
/* finish: 1 champion, 2 runner-up, 3 semifinalist, 0 out earlier */
export interface TeamCupRow {
  id: number;
  name: string;
  start: number;
  finish: 0 | 1 | 2 | 3;
  players: SocialUser[];
}

/* ---------- the Teams board (Leaders) ---------- */

export interface TeamBoardRow {
  tag: string;
  name: string;
  color: string;
  rating: number;
  tier: TierId;
  wins: number;
  losses: number;
  draws: number;
  /* when its last scrim ended */
  last: number;
}
