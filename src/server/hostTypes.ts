/* What the room hosts and their callers share without the room itself: the account a room seats (UserLite), a room's
   line in the rooms list (RoomSummary), a socket's handlers and the two "you joined elsewhere" lines. A leaf: types
   and two strings, no engine (host.ts, the TypeScript room's host, re-exports them for its own importers). */
import type { BoardTitle } from '../shared/boardTitles';
import type { RatedQueue } from '../shared/ranks';
import type { RoomRuns } from '../shared/roomRuns';
import type { Cosmetics } from '../shared/unlocks';

export interface UserLite {
  id: number;
  /* the reserved, unique account name (profile link) */
  name: string;
  /* optional display name; games show it instead of `name` when set */
  display?: string | null;
  xp: number;
  flair: string | null;
  cosmetics?: Cosmetics;
  owned?: string[];
  plus?: boolean;
  unlockLevel?: number;
  /* users.admin: may switch the map of any room */
  admin?: boolean;
  mod?: boolean;
  staff?: boolean;
  /* times prestiged (prestige.ts) */
  prestige?: number;
  /* last week's board title (shared/boardTitles.ts) */
  board?: BoardTitle;
  /* the profile flag they picked (profileFlag.ts, shared/countries.ts); never for an account under 13 */
  flag?: string;
  /* account settings: hide their degree in games; don't save their games to stats, rating or win rate */
  hideDegree?: boolean;
  statsOff?: boolean;
  /* staff: don't show "Moderator watching" while they spectate (their own choice) */
  hideWatching?: boolean;
  /* Privacy's "Who can see when I'm online" not Everyone (the chat panel's Invisible): a place never shows them "In a
     game" (server-rs net.rs mark_in_game) */
  hideOnline?: boolean;
  /* moderation: in-game chat is dropped until then (ms); a banned account is refused */
  mutedUntil?: number;
  /* an account under 13 (privacy.ts): quick chat only, no voice */
  kid?: boolean;
  banned?: boolean;
  /* chatGuard.ts: when the account was made (whispers to strangers wait while it's new); its friends (newest first,
     api.ts FRIENDS_TO_ROOMS), also for voice (server/voice.ts voiceClose: friends connect without a relay) */
  created?: number;
  friends?: number[];
  /* the accounts they blocked (newest first, api.ts): voice links neither way (server-rs voice.rs) */
  blocks?: number[];
  /* rating per ranked queue they've played rated (server/ranks.ts): public games mix fresh teams by it (shared/remix.ts) */
  ratings?: Partial<Record<RatedQueue, number>>;
  shuffle?: { keys: string[]; note: string };
  petLvs?: Record<string, number>;
  petHappy?: string[];
  /* your color in games without teams (shared/ffaColors.ts): the pick and the Ball colors you own (palette indices) */
  ffaWant?: number;
  ffaOk?: number[];
  petNames?: Record<string, string>;
  /* a picked profile picture (shared/avatars.ts) */
  avatar?: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  custom: boolean;
  code: string | null;
  map: string;
  mapId: string;
  mode: string;
  phase: string;
  humans: number;
  bots: number;
  teamSize: number;
  score: [number, number];
  region: string;
  v: number;
  queue: string;
  /* a private game with a password */
  locked?: boolean;
  /* when its phase ends (epoch ms), if it has a clock */
  ends?: number;
  /* someone in it chose their region: gathered only within it (merge.ts) */
  pinned?: boolean;
  /* a public room's home mode (shared/maps MIX_LINES) and the mode it plays now (another while a detour is on) */
  homeMode?: string;
  modeNow?: string;
  plus?: boolean;
  /* every spectator place taken (shared/spectators.ts): the Games list's Spectate is off, and a join to spectate
     picks another game (worker.ts match) */
  specFull?: boolean;
  /* who's in it (people only, players then spectators): shown in the Games list */
  people?: { name: string; team: number; user?: string; plus?: boolean }[];
  /* a group's custom game with a map queue: where it is (the group page shows the next map) */
  queueSpot?: { at: number; next: number };
  /* a group's custom game: how many times the group's waiting settings went on (Room.groupSettings) */
  groupApplied?: number;
  /* a ranked game under way: seats only from matchmaking (groups and links go elsewhere) */
  rankedLock?: boolean;
  /* a Hangout room (room.ts makeHangout): Home's Hangout button joins one with space */
  hang?: boolean;
  place?: number;
  /* where it runs: Dedicated or Cloud (shared/roomRuns.ts) */
  runsOn?: RoomRuns;
}

export interface ConnHandlers {
  onMessage(data: string | ArrayBuffer | Uint8Array): void;
  onClose(): void;
}
