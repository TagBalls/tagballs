import { limit } from './limits';
import { avatarOfRow } from '../shared/avatars';
import type { Db, UserRow } from './db';
import { limited, randomToken } from './auth';
import { isMuted, MUTED_MSG } from './moderation';
import { isPlus } from './store';
import { isKid } from './privacy';
import { choice } from './privacyChoices';
import { sendGroupInvite } from './social';
import { afterSuggest, cleanGroupName, groupMap, suggestCard, suggestLimited, tryMap, voteSuggestion, votesView, type SuggestGroup } from './groupSuggest';
import type { MapDef } from '../shared/map';
import { BUILTIN_BY_ID, isQueue, lineLabel, lineOf, queueOf, type Queue } from '../shared/maps';
import type { GroupLinkInfo } from '../shared/seo';
import { MAX_PLAYERS_PER_TEAM } from '../shared/constants';
import { miniBotsFill, miniOf, miniTeamSize } from '../shared/minis';
import { winFor } from '../shared/mapGame';
import {
  GROUP_CHAT_MAX, GROUP_MAX, groupTitle, isGroupCode, isGroupCol, type GroupCol, type GroupGame, type GroupLine, type GroupMember, type GroupPrivate, type GroupPublic,
  type GroupListing, type GroupSeat, type GroupTotals, type GroupView,
} from '../shared/groups';
import { whereOf, type Where } from './regions';
import { MAP_QUEUE_MAX, QUEUE_MODES, isQueueMapId, type MapQueue, type MapQueueItem } from '../shared/mapQueue';
import { can, logStaff } from './staff';
import { cleanRules, hasCustomRules } from '../shared/rules';
import { cleanQueueSettings } from '../shared/mapQueue';
import { FLOOR_GAP_COPY, rustFloorGap } from './rustCustom';
import { cleanMinPing, isConfigId, type GroupConfig, type GroupPastGame } from '../shared/groups';
import type { PersonalResult, RecordPayload } from './records';
import { GROUP_NOM_ON } from '../shared/groupNomLive';
import { LOBBY_UNIFY_ON } from '../shared/lobbyUnifyLive';
import { splitChange, type GroupPatch } from '../shared/groupNext';
import { groupVoiceFacts, groupVoiceRelay, groupVoiceToggle, groupVoiceView, inGroupVoice } from './groupVoice';
import { networkOf } from '../shared/network';
import { GUEST_SLOW_MS, LINK_AGE_MS, hasLink } from '../shared/chatRules';
import { PLACE_BY_ID } from '../shared/hangoutPlaces';
import { seatOrder, sitOutsAfter, waitLine, type SitOuts } from '../shared/groupSeats';
import { teamCountFor } from '../shared/fourTeams';
import type { Presence } from '../shared/social';

export interface GroupHooks {
  createRoom(def: MapDef, name: string, req: Request): Promise<string> | string;
  /* who is in the group changed (someone joined, left, was removed, the group went), and whether the leader changed:
     World checks the group's private hangout world (api.ts privSweep, hangPrivate.ts) */
  changed?(code: string, leader: boolean): void;
  challengeRoom?(division: string, req: Request): Promise<{ code: string; name: string }>;
  /* `userId`: who picks it (someone else's private map is null for them, mapVisibility.ts) */
  resolveMap(id: string, userId?: number | null): MapDef | null;
  /* a public room with free seats for both sides ([n, 0] keeps everyone on one team), reserved for them, or a new
     one; `free` is each team's open seats (red, blue). null: no room can be made right now */
  publicRoom(o: { region: string; queue: Queue; map: string; sides: [number, number]; where?: Where }): Promise<{ room: string; free: [number, number] } | null> | { room: string; free: [number, number] } | null;
  /* a live game by id (public) or code (private), or null once it's gone; queueSpot: where its map queue is */
  roomState(id: string): { phase: string; map: string; queueSpot?: { at: number; next: number }; applied?: number } | null;
  /* a custom game's lobby (by code) switches to this map, as when its host picks one; true if it did */
  switchMap?(room: string, def: MapDef, by: string): Promise<boolean> | boolean;
  /* the group's custom game (by code) takes the group's map queue as it is now (Room.groupQueue) */
  setQueue?(room: string, queue: QueuePayload): Promise<boolean> | boolean;
  /* hosted.ts: the leader's live game on their own computer by its code, or null (not theirs, or gone) */
  hostedGame?(code: string, userId: number | null): { code: string } | null;
  /* the group's custom game (by code) takes the group's co-leaders as they are now, by member key (Room.groupCoHosts) */
  setCoHosts?(room: string, keys: string[]): Promise<boolean> | boolean;
  /* the group's custom game (by code) takes settings changed mid-game: `now` at once, `next` when its next game starts
     (Room.groupSettings, shared/groupNext.ts); what waits there and its count of waiting changes applied, or null */
  setSettings?(room: string, patch: { now: GroupPatch; next: GroupPatch }): Promise<{ pending: string[]; applied: number } | null> | { pending: string[]; applied: number } | null;
  /* Back to group (GroupView.lead): may this member come into the leader's place copy `room` by World's own rules (a
     private world's copy: only someone it lets in; a block with the leader: no). None given: no copy is named */
  mayFollow?(room: string, member: { userId: number | null; key: string }, leader: { userId: number | null }): boolean;
  seatedIn?(room: string, member: { userId: number | null; key: string }): boolean;
  /* the People sheet in a game (ui/peoplePanel.tsx, the poll's people=1): where these members are, as `viewer` may see
     them (social.ts presenceInGroup: Who can see when I'm online, blocks, the friends list's ways in); left out: none */
  membersAt?(viewer: number | null, userIds: number[]): Map<number, Presence>;
}

/* the queue as a room takes it: by is the leader's account, so the room can load their own private maps */
type QueuePayload = MapQueue & { by: number | null };

interface Member {
  id: number;
  key: string;
  userId: number | null;
  name: string;
  user?: string;
  flair?: string | null;
  plus?: boolean;
  /* under 13 (privacy.ts): a game hosted on someone's computer isn't shown to them (hosted.ts refuses them too) */
  kid?: boolean;
  /* Who can see when I'm online: not Everyone (privacyChoices.ts), read when they joined: not named as a public
     group's leader */
  quiet?: boolean;
  av?: string;
  col: GroupCol;
  ready: boolean;
  touch: boolean;
  joined: number;
  /* the last chat line before they joined: they see only lines after it (none: 0, a group saved before this) */
  from?: number;
  /* from the poll, not saved */
  seen: number;
  where: 'page' | 'game' | 'away';
  /* the game they're in (its id, or its code if private), from any of their tabs: the game itself, or a game kept
     running behind another page (lib/gameKeep.ts). `roomTab` reported it at `roomAt`; another tab's poll without a
     room leaves it for ROOM_KEEP_MS (the group is one per browser, lib/group.ts, so a group page in one tab and the
     game in another both poll) */
  room: string;
  roomAt: number;
  roomTab: string;
  /* the Hangouts place that game is (its place id), from the same poll; '' anywhere else (not saved) */
  place?: string;
}

interface Game extends Omit<GroupGame, 'join' | 'watch'> {
  room: string;
  started: number;
  /* where each member sent to it goes: 1 red, 2 blue, 0 watching, null wherever there's a seat */
  seats: Record<string, 0 | 1 | 2 | null>;
  /* the private game's settings were handed to its first member */
  applied: boolean;
  /* start the private game once this many are in */
  start: number;
  /* the one lobby (shared/lobbyUnifyLive.ts): a custom game started straight from the group's lobby, so the next Start
     may reuse its room (`again`: reused, its start count not handed over yet) */
  reuse?: boolean;
  again?: boolean;
  /* members sent to watch for want of a seat (shared/groupSeats.ts, group-third): their page puts them first in the
     room's line for the next seat (GroupView.wait, lib/groupWait.ts) */
  waits?: string[];
}

interface Group extends SuggestGroup {
  code: string;
  /* the leader's name for it (groupSuggest.ts cleanGroupName); none: "<leader>'s group" */
  name?: string;
  created: number;
  emptySince: number;
  leader: number;
  ids: number;
  lineIds: number;
  members: Member[];
  /* removed by the leader: they can't come back to this group */
  banned: string[];
  mode: 'public' | 'private';
  /* public: players in its games can open its page from the players list (private, the default: only a mark) */
  open?: boolean;
  /* a join code the leader sets (up to 32 characters); only the leader's view carries it */
  password?: string;
  /* accounts the leader invited: they join without the password */
  invited?: number[];
  /* made by Invite to group with no group (ui/groupInvite.tsx): private, and gone while nobody but its maker is in it
     once they leave their game or AUTO_WAIT_MS passes; a normal group once anyone else joins or they open its page */
  auto?: boolean;
  pub: GroupPublic;
  priv: GroupPrivate;
  vs: 'same' | 'against' | null;
  chat: GroupLine[];
  game: Game | null;
  gameSeq: number;
  /* co-leaders' member ids */
  co?: number[];
  /* the group's recent games, newest first (report) */
  past?: GroupPastGame[];
  /* setups saved in this group, newest first (ids in group_configs) */
  configs?: { id: string; name: string }[];
  /* settings changed while its game was on that wait for the next game (shared/groupNext.ts): `room` waits in the
     custom game's room until its count of applied changes passes `applied`; `group` waits for the next start here */
  next?: { room: string[]; group: string[]; applied: number };
  /* the leader took everyone in this game back to the group page (seq for the clients, once each) */
  back?: { seq: number; room: string; at: number; rooms?: string[]; far?: Record<string, string> };
  /* the leader went through a world door (seq for the clients, once each): members in that room follow */
  walk?: { seq: number; room: string; map: string; door: string; to: string; at: number; by?: string };
  /* who sat out a game for want of a seat, by member key (shared/groupSeats.ts): first for seats next time */
  sits?: SitOuts;
}

/* gone from the site this long: out of the group (the page polls every 2 s, games every 4, other pages every 10) */
const GONE_MS = 90_000;
/* counts as on the group page (moved into games the leader starts): a group page in a hidden tab, or behind another
   window, polls every 15 s (lib/group.ts schedule), so 20 s (it was 8 s, and such a member was left out of the game
   with nothing said: group-third) */
const ON_PAGE_MS = 20_000;
/* an empty group waits this long for someone to come back through the link */
const KEEP_EMPTY_MS = 10 * 60_000;
/* a group made only to send an invite, with nobody else in it: as long as an empty group is kept */
const AUTO_WAIT_MS = KEEP_EMPTY_MS;
/* a game just made may take a while to show up as running */
const GAME_GRACE_MS = 30_000;
/* members on the page are sent to a new game within this long of its start */
const GO_MS = 30_000;
/* "Back to group" from the leader: members still in that game are sent to the group page this long after */
const BACK_MS = 30_000;
const BACK_PER_MIN = limit('groups.BACK_PER_MIN');
/* a world door walk is followed this long */
const WALK_MS = 30_000;
/* the leader's poll is fresh this long for Back to group (a game polls every 4 s, a hidden tab every 15 s) */
const LEAD_SEEN_MS = 25_000;
/* a Hangouts place id as the poll reports it (shared/hangoutPlaces.ts ids) */
const PLACE_ID = /^[a-z0-9-]{1,24}$/;
/* a game reported by one tab stays theirs this long while their other tabs poll without one (a hidden game tab
   polls every 15 s) */
const ROOM_KEEP_MS = 40_000;
const MAX_GROUPS = 5000;
const CHAT_KEEP = 100;
/* past games a group keeps, and saved setups it lists */
const PAST_KEEP = 20;
const CONFIGS_KEEP = 12;
/* saved setups an account keeps; a guest's go after 30 days */
const CONFIGS_PER_USER = limit('groups.CONFIGS_PER_USER');
const GUEST_CONFIG_MS = 30 * 86_400_000;
const GID_RE = /^[A-Za-z0-9_-]{8,40}$/;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
/* the account as group voice sees it (groupVoice.ts GvUser): an account under 13 gets no group voice */
const gvUser = (u: UserRow | null) => (u ? { created: u.created, muted_until: u.muted_until, kid: isKid(u) } : null);
const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);

/* the body fields the routes read as one value (String(), Number(), ===): never an object or an array */
const SCALAR_FIELDS = ['gid', 'since', 'member', 'id', 'text', 'reason', 'name', 'map', 'line', 'pw', 'password', 'touch', 'open', 'on', 'mode', 'kind', 'op', 'col', 'room', 'door', 'to', 'i', 'from', 'vs'];
function badGroupBody(b: unknown): boolean {
  if (b === null || typeof b !== 'object' || Array.isArray(b)) return true;
  const r = b as Record<string, unknown>;
  for (const k of SCALAR_FIELDS) if (Object.hasOwn(r, k) && r[k] !== null && typeof r[k] === 'object') return true;
  const stack: object[] = [r];
  while (stack.length) {
    const o = stack.pop()!;
    if (Object.hasOwn(o, 'toString') || Object.hasOwn(o, 'valueOf')) return true;
    for (const v of Object.values(o)) if (v !== null && typeof v === 'object') stack.push(v);
  }
  return false;
}

const DEFAULT_PRIVATE: GroupPrivate = {
  mapId: 'harbor', list: null, timeLimitMin: 6, capLimit: 0, mercy: 3, teamSize: 4, bots: true, botLevel: 'expert', flagReset: 5, gravityStyle: 'classic', listed: true,
};

export class Groups {
  private groups = new Map<string, Group>();
  /* each member's group: joining another group leaves the first */
  private byKey = new Map<string, string>();
  private swept = 0;

  constructor(private db: Db, private hooks: GroupHooks) {
    const sql = db.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS groups (code TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)');
    /* saved setups (GroupConfig): the group's private settings, queue and rules as JSON */
    sql.exec('CREATE TABLE IF NOT EXISTS group_configs (id TEXT PRIMARY KEY, user_id INTEGER, by_name TEXT, name TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS group_configs_user ON group_configs (user_id, created)');
    const now = Date.now();
    sql.run('DELETE FROM groups WHERE at < ?', now - KEEP_EMPTY_MS - 60 * 60_000);
    for (const row of sql.all<{ code: string; data: string }>('SELECT code, data FROM groups')) {
      try {
        const g = JSON.parse(row.data) as Group;
        /* back from a restart: everyone gets a fresh grace period */
        for (const m of g.members) {
          m.seen = now;
          m.where = 'away';
          m.room = '';
          m.roomAt = 0;
          m.roomTab = '';
          this.byKey.set(m.key, g.code);
        }
        if (!g.members.length) g.emptySince = now;
        /* saved before group chat stopped being kept: its lines are cleared from the saved group, once */
        const hadChat = Array.isArray(g.chat) && g.chat.length > 0;
        g.chat = [];
        this.groups.set(g.code, g);
        if (hadChat) this.save(g);
      } catch {
        /* a row that doesn't read is dropped */
      }
    }
  }

  /* the accounts someone blocked (group voice links neither way: groupVoice.ts; newest first, as many as friends) */
  private voiceBlocks(userId: number) {
    return this.db.sql.all<{ b: number }>('SELECT blocked_id b FROM blocks WHERE user_id = ? ORDER BY at DESC LIMIT 1000', userId).map((x) => x.b);
  }

  private save(g: Group) {
    /* (without its chat: group chat lives in memory only) */
    const back = g.back ? (({ far: _f, ...b }) => b)(g.back) : undefined;
    const data = JSON.stringify({ ...g, chat: [], back, members: g.members.map(({ seen: _s, where: _w, room: _r, roomAt: _ra, roomTab: _rt, place: _p, ...m }) => m) });
    this.db.sql.run('INSERT OR REPLACE INTO groups (code, data, at) VALUES (?, ?, ?)', g.code, data, Date.now());
  }

  private drop(g: Group) {
    this.groups.delete(g.code);
    for (const m of g.members) if (this.byKey.get(m.key) === g.code) this.byKey.delete(m.key);
    this.db.sql.run('DELETE FROM groups WHERE code = ?', g.code);
    this.hooks.changed?.(g.code, true);
  }

  private note(g: Group, text: string) {
    g.chat.push({ id: ++g.lineIds, from: 0, name: '', text, at: Date.now(), sys: true });
    if (g.chat.length > CHAT_KEEP) g.chat.splice(0, g.chat.length - CHAT_KEEP);
  }

  /* members not seen for a while leave; groups empty for 10 minutes go */
  private sweep(force = false) {
    const now = Date.now();
    if (!force && now - this.swept < 5000) return;
    this.swept = now;
    for (const g of [...this.groups.values()]) {
      const gone = g.members.filter((m) => now - m.seen > GONE_MS);
      for (const m of gone) this.remove(g, m, `${m.name} left.`);
      /* (an invite's group: its maker alone and out of the game they made it in, or the invite unanswered) */
      const solo = g.auto ? g.members[0] : undefined;
      if (g.auto && (!solo || now - g.created > AUTO_WAIT_MS || (solo.roomAt > 0 && solo.where === 'away'))) this.drop(g);
      else if (!g.members.length && now - g.emptySince > KEEP_EMPTY_MS) this.drop(g);
    }
  }

  private remove(g: Group, m: Member, note: string) {
    const lead0 = g.leader;
    g.members = g.members.filter((x) => x !== m);
    if (this.byKey.get(m.key) === g.code) this.byKey.delete(m.key);
    this.note(g, note);
    const wasCo = !!g.co?.includes(m.id);
    if (wasCo) g.co = g.co!.filter((id) => id !== m.id);
    if (g.leader === m.id && g.members.length) {
      /* a co-leader first (the longest here), else whoever's been here longest */
      const byAge = [...g.members].sort((a, b) => a.joined - b.joined);
      const next = byAge.find((x) => g.co?.includes(x.id)) ?? byAge[0];
      g.leader = next.id;
      g.co = g.co?.filter((id) => id !== next.id);
      this.note(g, `${next.name} leads the group now.`);
      this.pushCoHosts(g);
    } else if (wasCo) this.pushCoHosts(g);
    if (!g.members.length) g.emptySince = Date.now();
    this.save(g);
    this.hooks.changed?.(g.code, g.leader !== lead0);
  }

  private guestName(g: Group) {
    const used = new Set(g.members.map((m) => m.name.toLowerCase()));
    for (let i = 0; i < 40; i++) {
      const n = 1 + Math.floor(Math.random() * 99);
      if (!used.has(`some ball ${n}`)) return `Some Ball ${n}`;
    }
    let n = 100;
    while (used.has(`some ball ${n}`)) n++;
    return `Some Ball ${n}`;
  }

  /* adds (or finds) a member; a string is why they can't join */
  private join(g: Group, key: string, user: UserRow | null, touch: boolean): Member | string {
    const now = Date.now();
    const had = g.members.find((m) => m.key === key);
    if (had) {
      had.touch = touch;
      if (touch && (had.col === 'red' || had.col === 'blue')) had.col = 'here';
      had.seen = now;
      return had;
    }
    if (g.banned.includes(key)) return 'You were removed from this group.';
    if (g.members.length >= GROUP_MAX) return 'This group is full.';
    /* one group at a time */
    const other = this.groups.get(this.byKey.get(key) ?? '');
    if (other && other !== g) {
      const om = other.members.find((m) => m.key === key);
      if (om) this.remove(other, om, `${om.name} left.`);
    }
    const m: Member = {
      id: ++g.ids, key, userId: user?.id ?? null, name: user ? user.display_name || user.name : this.guestName(g), user: user?.name,
      flair: user ? (user.flair === 'plus' && !isPlus(user) ? null : user.flair) : undefined, plus: user ? isPlus(user) || undefined : undefined,
      av: user ? avatarOfRow(user) : undefined, kid: isKid(user) || undefined, quiet: (user && choice(user, 'onlineWho') !== 'everyone') || undefined,
      col: 'here', ready: false, touch, joined: now, seen: now, where: 'page', room: '', roomAt: 0, roomTab: '', from: g.lineIds,
    };
    if (!g.members.length) g.leader = m.id;
    else delete g.auto;
    g.members.push(m);
    this.byKey.set(key, g.code);
    this.note(g, `${m.name} joined.`);
    this.save(g);
    this.hooks.changed?.(g.code, false);
    return m;
  }

  /* players: how many of the group play (not watching), so a mini-game's default size fits them all */
  private cleanPrivate(p: unknown, base: GroupPrivate, userId: number | null = null, players = 1): GroupPrivate | string {
    if (!p || typeof p !== 'object') return base;
    const s = p as Record<string, unknown>;
    const out: GroupPrivate = { ...base };
    if (typeof s.mapId === 'string' && s.mapId !== base.mapId) {
      if (!this.hooks.resolveMap(s.mapId, userId)) return 'No such map.';
      out.mapId = s.mapId;
    }
    out.timeLimitMin = clamp(s.timeLimitMin, 1, 30, base.timeLimitMin);
    out.capLimit = clamp(s.capLimit, 0, 20, base.capLimit);
    out.mercy = clamp(s.mercy, 0, 10, base.mercy);
    out.teamSize = clamp(s.teamSize, 1, MAX_PLAYERS_PER_TEAM, base.teamSize);
    out.flagReset = clamp(s.flagReset, 0, 15, base.flagReset);
    if (typeof s.bots === 'boolean') out.bots = s.bots;
    const mini = out.mapId !== base.mapId ? miniOf(this.hooks.resolveMap(out.mapId, userId)) : undefined;
    if (mini && s.teamSize === undefined) out.teamSize = Math.min(MAX_PLAYERS_PER_TEAM, Math.max(miniTeamSize(mini), Math.ceil(players / 2)));
    if (mini && s.bots === undefined) out.bots = miniBotsFill(mini);
    /* an Eggball map picked or left: the win follows the map's (shared/mapGame.ts winFor: first to 10, no mercy) when
       the group's was the old map's and the same change doesn't set them */
    if (out.mapId !== base.mapId && s.capLimit === undefined && s.mercy === undefined) {
      const a = winFor(this.hooks.resolveMap(base.mapId, userId)), b = winFor(this.hooks.resolveMap(out.mapId, userId));
      if (out.capLimit === a.capLimit && out.mercy === a.mercy) {
        out.capLimit = b.capLimit;
        out.mercy = b.mercy;
      }
    }
    if (typeof s.listed === 'boolean') out.listed = s.listed;
    if (typeof s.sandbox === 'boolean') out.sandbox = s.sandbox || undefined;
    if (s.botLevel === 'rookie' || s.botLevel === 'regular' || s.botLevel === 'elite' || s.botLevel === 'expert') out.botLevel = s.botLevel;
    if (s.gravityStyle === 'new' || s.gravityStyle === 'classic') out.gravityStyle = s.gravityStyle;
    /* team switching (RoomSettings.switching): fair (the default) is kept as none */
    if (s.switching === 'any' || s.switching === 'off') out.switching = s.switching;
    else if (s.switching === 'fair' || s.switching === null) out.switching = undefined;
    if (s.rules !== undefined) {
      const r = cleanRules(s.rules);
      out.rules = hasCustomRules(r) ? r : undefined;
    }
    if (s.minPing !== undefined) out.minPing = cleanMinPing(s.minPing) || undefined;
    /* Party mode (server/party.ts) */
    if (s.party === null) out.party = undefined;
    else if (s.party && typeof s.party === 'object') {
      /* and the games picked for its rotation (2 or more ids; the room checks them again) */
      const raw = (s.party as { games?: unknown }).games;
      const games = Array.isArray(raw) ? [...new Set(raw.filter((g): g is string => typeof g === 'string' && g.length <= 24))].slice(0, 64) : [];
      out.party = { rounds: clamp((s.party as { rounds?: unknown }).rounds, 3, 15, 8), ...(games.length >= 2 ? { games } : {}) };
    }
    if (s.list === null) out.list = null;
    else if (s.list && typeof s.list === 'object') {
      const l = s.list as Record<string, unknown>;
      const maps = Array.isArray(l.maps) ? l.maps.filter((x): x is string => typeof x === 'string').slice(0, 200) : base.list?.maps ?? [];
      if (typeof l.id !== 'string' || !maps.length) return 'That list is empty.';
      out.list = { id: l.id.slice(0, 40), name: String(l.name ?? '').slice(0, 40), shuffle: !!l.shuffle, maps };
    }
    return out;
  }

  private cleanPublic(p: unknown, base: GroupPublic): GroupPublic {
    if (!p || typeof p !== 'object') return base;
    const s = p as Record<string, unknown>;
    /* duels are 1 v 1, so not a group's pick */
    /* (a folded line is its own: 'nf' is capture the flag's, shared/maps lineOf) */
    const asked = lineOf(s.queue as string);
    const queue: Queue = isQueue(asked) && asked !== 'duel' ? asked : lineOf(base.queue);
    /* Quick Play together never picks the map (players can't choose public maps) */
    return { queue, map: '' };
  }

  private paths(g: Group, game: Game) {
    const q = `group=${g.code}`;
    /* hosted on the leader's computer (shared/hosted.ts): its own page, /h/<code> */
    if (game.hosted) return { join: `/h/${game.room}?${q}`, watch: `/h/${game.room}?watch=1&${q}` };
    return game.kind === 'public'
      ? { join: `/play?room=${encodeURIComponent(game.room)}&${q}`, watch: `/watch?room=${encodeURIComponent(game.room)}&${q}` }
      : { join: `/g/${game.room}?${q}`, watch: `/g/${game.room}?watch=1&${q}` };
  }

  /* people: the poll from an open People sheet (people=1): each other member's `at` (membersAt) */
  private view(g: Group, me: Member, since: number, admin = false, people = false): GroupView {
    const now = Date.now();
    const at = people && this.hooks.membersAt ? this.hooks.membersAt(me.userId, g.members.flatMap((m) => (m !== me && m.userId !== null ? [m.userId] : []))) : null;
    let game: GroupGame | null = null;
    let st0: ReturnType<GroupHooks['roomState']> = null;
    if (g.game) {
      const st = (st0 = this.hooks.roomState(g.game.room));
      if (!st && now - g.game.started > GAME_GRACE_MS) {
        g.game = null;
        this.save(g);
      } else if (g.game.hosted && me.kid) {
        /* (under 13: no game on someone's computer, so none to join or watch) */
      } else {
        const p = this.paths(g, g.game);
        game = { kind: g.game.kind, seq: g.game.seq, warmup: g.game.kind === 'private' && (st?.phase ?? 'warmup') === 'warmup', map: st?.map || g.game.map, ...p, ...(g.game.hosted ? { hosted: g.game.hosted } : {}), ...(g.game.reuse ? { straight: true } : {}) };
      }
    }
    const members: GroupMember[] = g.members.map((m) => ({
      id: m.id, name: m.name, user: m.user, flair: m.flair ?? undefined, plus: m.plus, av: m.av, col: m.col, ready: m.ready,
      where: now - m.seen > 25_000 ? 'away' : m.where,
      /* (in it, or with it kept running behind another page) */
      inGroupGame: m.where !== 'away' && !!g.game && !!m.room && m.room === g.game.room ? true : undefined,
      touch: m.touch || undefined,
      co: g.co?.includes(m.id) || undefined,
      ...(at && m.userId !== null && at.has(m.userId) ? { at: at.get(m.userId) } : {}),
    }));
    const { maps: _maps, ...listView } = g.priv.list ?? ({} as NonNullable<GroupPrivate['list']>);
    /* the map queue, and where the group's custom game is in it */
    const q = g.priv.queue;
    const spot = q?.maps.length && g.game?.kind === 'private' && st0 ? st0.queueSpot : undefined;
    const queue = q?.maps.length ? { maps: q.maps, loop: q.loop, ...(spot ? { at: Math.min(spot.at, q.maps.length - 1), next: spot.next < q.maps.length ? spot.next : -1 } : {}) } : undefined;
    const out: GroupView = {
      code: g.code, you: me.id, leader: g.leader, members, mode: g.mode, open: g.open || undefined, pub: g.pub,
      priv: { ...g.priv, list: g.priv.list ? { ...listView, n: g.priv.list.maps?.length ?? 0 } : null, queue },
      vs: g.vs, chat: g.chat.filter((l) => l.id > Math.max(since, me.from ?? 0) && (!me.kid || l.sys || !!l.map || l.from === me.id)), game,
      locked: !!g.password || undefined,
      password: g.password && (g.leader === me.id || admin) ? g.password : undefined,
      admin: admin || undefined,
      name: g.name,
      votes: votesView(g, me.key),
      past: g.past?.length ? { n: g.past.length, last: g.past[0].at } : undefined,
      configs: g.configs?.length ? g.configs : undefined,
      next: this.nextView(g, st0),
      /* group voice (groupVoice.ts): only for members in it; a listed group keeps new accounts listening */
      voice: groupVoiceView(g.members, me, !!(g.open || g.password), now, !!g.open),
    };
    /* the leader took everyone back: members still in that game go to the group page (once per seq) */
    /* (by the game they report, kept behind another page too; the client checks the room is the one it has) */
    const backRooms = g.back?.rooms ?? (g.back ? [g.back.room] : []);
    if (g.back && now - g.back.at < BACK_MS && !!me.room) {
      const near = backRooms.includes(me.room);
      if (near || g.back.far?.[me.key] === me.room) {
        out.back = g.back.seq;
        out.backRooms = [me.room];
        if (!near) out.backFar = true;
      }
    }
    /* the leader went through a world door: members in the room it was in follow (once per seq, for WALK_MS) */
    if (g.walk && now - g.walk.at < WALK_MS && me.room === g.walk.room && me.id !== g.leader) {
      const { seq, room, map, door, to } = g.walk;
      /* (into the walker's own place by a Home door: whose place, so members follow there and not into their own) */
      const home = door === 'home' && !to ? g.members.find((m) => m.key === g.walk!.by)?.user : undefined;
      out.walk = { seq, room, map, door, to, ...(home ? { home } : {}) };
    }
    /* where the leader is, for Back to group (ui/groupChip.tsx): with this member, or in a Hangouts place copy (its code:
       World lets the member follow there, leaderAt), or elsewhere in a game; nothing off a game */
    const L = me.id !== g.leader ? this.leaderPlayingIn(g, now) : null;
    if (L) {
      const here = !!me.room && me.room === L.room;
      const named = !here && !!L.place && !!this.hooks.mayFollow?.(L.room, { userId: me.userId, key: me.key }, { userId: L.userId });
      out.lead = { here, ...(named ? { place: L.place, room: L.room } : {}) };
    }
    /* watching the group's game for want of a seat: the game page puts you first in its line (lib/groupWait.ts) */
    if (g.game && game && g.game.waits?.includes(me.key)) out.wait = g.game.seq;
    /* only just after the start: a page opened later (another tab) shows the game instead of jumping into it */
    if (g.game && game && me.key in g.game.seats && now - g.game.started < GO_MS) {
      const seat = g.game.seats[me.key];
      out.go = { seq: g.game.seq, path: seat === 0 || me.touch ? game.watch : game.join };
    }
    return out;
  }

  /* A group link's preview (seo.ts, the Worker's page head for /group/<code>): its name, what it plays, how many are in
     it. Public facts only, as its chat card (info); null for no such group. */
  linkInfo(code: string): GroupLinkInfo | null {
    const g = isGroupCode(code) ? this.groups.get(code) : undefined;
    if (!g || !g.members.length) return null;
    const lead = g.members.find((m) => m.id === g.leader);
    const { plays, live, mode } = this.playsOf(g);
    return { code: g.code, name: groupTitle(g.name, lead?.name, 'A group'), plays, size: g.members.length, max: GROUP_MAX, ...(mode ? { mode } : {}), ...(g.password ? { locked: true } : {}), ...(live ? { live: true } : {}) };
  }
  /* what a group plays, for its link's preview and its chat card: "Quick Play, Capture the flag" or "Custom game on
     <map>", whether it's in a game now, and the mode its picture shows (seo.ts) */
  private playsOf(g: Group): { plays: string; live: boolean; mode?: string } {
    const def = g.mode === 'private' ? BUILTIN_BY_ID[g.priv.mapId] ?? this.hooks.resolveMap(g.priv.mapId, null) : null;
    const plays = g.mode === 'public' ? `Quick Play, ${g.pub.queue === 'any' ? 'any mode' : lineLabel(g.pub.queue)}` : def ? `Custom game on ${def.name}` : 'Custom game';
    const live = !!g.game && !!this.hooks.roomState(g.game.room);
    const mode = def ? def.mode : g.mode === 'public' && g.pub.queue !== 'any' ? String(g.pub.queue) : undefined;
    return { plays, live, ...(mode ? { mode } : {}) };
  }

  
  /* The group an account is in, for friends lists (social.ts friendsData): its name, and its code when anyone may
     join (public, no password) */
  groupOfUser(userId: number): { name: string; open: boolean; code?: string } | null {
    const g = this.groups.get(this.byKey.get(`u:${userId}`) ?? '');
    if (!g || !g.members.some((m) => m.userId === userId)) return null;
    const open = !!g.open && !g.password && g.members.length < GROUP_MAX;
    return { name: groupTitle(g.name, g.members.find((m) => m.id === g.leader)?.name, 'A group'), open, ...(open ? { code: g.code } : {}) };
  }

  
  /* the group's leader in a game now (polled within LEAD_SEEN_MS, reporting a room), or null */
  private leaderPlayingIn(g: Group, now = Date.now()): Member | null {
    const L = g.members.find((m) => m.id === g.leader);
    return L && L.room && L.where !== 'away' && now - L.seen < LEAD_SEEN_MS ? L : null;
  }
  /* For a member of a group whose leader is in Hangouts place copy `code` now (the leader's own poll says so): who the
     leader is, as World's seat book knows them, else null. Back to group's follow (ui/groupChip.tsx): World's Go lets
     the member into that copy past the strangers' cap only while its seat book holds the leader there (world.ts hangoutJoin `walked`),
     as a door walk does; a leader under 13 is followed only as a stranger (kid). */
  leaderAt(key: string, code: string): { user?: string; gid?: string; kid?: boolean } | null {
    const g = this.groups.get(this.byKey.get(key) ?? '');
    if (!g || !code || !g.members.some((m) => m.key === key)) return null;
    const L = this.leaderPlayingIn(g);
    if (!L || L.key === key || L.room !== code || !L.place) return null;
    const kid = L.kid ? { kid: true } : {};
    return L.userId !== null ? (L.user ? { user: L.user, ...kid } : null) : { gid: L.key.slice(2), ...kid };
  }

  /* Private hangout worlds (hangPrivate.ts): the group `key` (`u:<id>` or `g:<browser id>`) is a member of now, the
     group's leader as an account (null: a guest leads), and whether `key` leads it. The group's own record, never the
     page's word. */
  memberGroup(key: string): string | null {
    const g = this.groups.get(this.byKey.get(key) ?? '');
    return g && g.members.some((m) => m.key === key) ? g.code : null;
  }
  leaderAccount(code: string): number | null {
    const g = this.groups.get(code);
    return g?.members.find((m) => m.id === g.leader)?.userId ?? null;
  }
  /* the group's accounts by name (the friends path's under-13 rule: hangPrivate.ts privAccess) */
  memberNames(code: string): string[] {
    return this.groups.get(code)?.members.flatMap((m) => (m.user ? [m.user] : [])) ?? [];
  }
  guestNames(code: string): string[] {
    return this.groups.get(code)?.members.flatMap((m) => (m.userId === null ? [m.name] : [])) ?? [];
  }
  memberGids(code: string): string[] {
    return this.groups.get(code)?.members.flatMap((m) => (m.userId === null && m.key.startsWith('g:') ? [m.key.slice(2)] : [])) ?? [];
  }
  leads(code: string, key: string): boolean {
    const g = this.groups.get(code);
    return !!g && g.members.some((m) => m.key === key && m.id === g.leader);
  }

  /* The Groups tab on Games: public groups and locked private ones with someone in them, biggest first. Never the password; a locked
     group's custom game has no watch link (its room code would get past the password). */
  list(): GroupListing[] {
    const now = Date.now();
    const out: GroupListing[] = [];
    for (const g of this.groups.values()) {
      if ((!g.open && !g.password) || !g.members.length) continue;
      const lead = g.members.find((m) => m.id === g.leader);
      let game: GroupListing['game'] = null;
      if (g.game) {
        const st = this.hooks.roomState(g.game.room);
        if (st || now - g.game.started <= GAME_GRACE_MS) {
          const watch = g.game.kind === 'public' ? `/watch?room=${encodeURIComponent(g.game.room)}` : g.password ? undefined : `/${g.game.hosted ? 'h' : 'g'}/${g.game.room}?watch=1`;
          game = { kind: g.game.kind, warmup: g.game.kind === 'private' && (st?.phase ?? 'warmup') === 'warmup', map: st?.map || g.game.map, watch };
        }
      }
      let queue: Queue | null = g.pub.queue;
      let map = '';
      if (g.mode === 'private') {
        const def = BUILTIN_BY_ID[g.priv.mapId] ?? this.hooks.resolveMap(g.priv.mapId, null);
        queue = def ? queueOf(def) : null;
        map = def?.name ?? '';
      }
      out.push({
        code: g.code,
        name: g.name,
        /* (the public list never names an under-13 leader, or one who hides when they're online or playing) */
        leader: lead && !lead.kid && !lead.quiet ? { name: lead.name, user: lead.user, flair: lead.flair ?? undefined, plus: lead.plus } : null,
        size: g.members.length, max: GROUP_MAX, locked: !!g.password || undefined, mode: g.mode, queue, map, game,
      });
    }
    return out.sort((a, b) => b.size - a.size).slice(0, 100);
  }

  /* The Groups lobby's numbers (pages/Groups.tsx): every group with someone in it, private ones too (a count says nothing
     about which), and the people in them. Memory only, one pass; the answer rides GET /api/groups, cached at the edge. */
  totals(): GroupTotals {
    let groups = 0, players = 0;
    for (const g of this.groups.values()) {
      if (!g.members.length) continue;
      groups++;
      players += g.members.length;
    }
    return { groups, players };
  }

  /* the group whose custom game is the room `code`: its settings (World's placing, worker.ts placeCustom), or null */
  privateOf(code: string): GroupPrivate | null {
    for (const g of this.groups.values()) if (g.game?.kind === 'private' && g.game.room === code) return g.priv;
    return null;
  }
  /* the group's private game plays with bots off (World: a map the Rust room plays only without bots, worker.ts
     degrade), saved so the group's settings show it */
  botsOff(code: string): boolean {
    for (const g of this.groups.values()) {
      if (g.game?.kind !== 'private' || g.game.room !== code) continue;
      g.priv = { ...g.priv, bots: false };
      this.save(g);
      return true;
    }
    return false;
  }

  /* the group's private game plays a map of its list, ticked maps or queue as another (World: a map over a hard map
     limit plays Harbor, worker.ts servedMap), saved so the group's settings show what plays (tsoff8c-94b) */
  limitMaps(code: string, ids: readonly string[], to: string): boolean {
    for (const g of this.groups.values()) {
      if (g.game?.kind !== 'private' || g.game.room !== code) continue;
      const swap = (x: unknown) => (typeof x === 'string' && ids.includes(x) ? to : x);
      const priv = { ...g.priv } as GroupPrivate & { pool?: unknown };
      if (priv.list && Array.isArray(priv.list.maps)) priv.list = { ...priv.list, maps: priv.list.maps.map(swap) as typeof priv.list.maps };
      if (Array.isArray(priv.pool)) priv.pool = priv.pool.map(swap);
      if (priv.queue && Array.isArray(priv.queue.maps)) priv.queue = { ...priv.queue, maps: priv.queue.maps.map((e) => (e && ids.includes(e.mapId) ? { ...e, mapId: to, name: to === 'harbor' ? 'Harbor' : e.name } : e)) };
      g.priv = priv;
      this.save(g);
      return true;
    }
    return false;
  }

  /* A game room asks where a member of `code` goes (`room`: its id, or code for a private game). null when they
     aren't in that group or it isn't that group's game: they join like anyone else. `hold`: the room holds its lines
     for a member sent to watch until its players are in (server-rs group-hold), so it may be told `wait`. */
  seat(code: string, key: string, room: string, hold = false): GroupSeat | null {
    const g = this.groups.get(code);
    const m = g?.members.find((x) => x.key === key);
    if (!g || !m || !g.game || g.game.room !== room) return null;
    const game = g.game;
    let team: 0 | 1 | 2 | null | undefined = key in game.seats ? game.seats[key] : undefined;
    /* late: by their column */
    if (team === undefined) team = m.col === 'spec' ? 0 : game.kind === 'private' ? (m.col === 'red' ? 1 : m.col === 'blue' ? 2 : null) : null;
    if (m.touch) team = 0;
    const out: GroupSeat = { team: team ?? undefined, name: m.userId === null ? m.name : undefined };
    if (hold && team === 0 && !m.touch && game.waits?.includes(key)) out.wait = Object.values(game.seats).filter((s) => s !== 0).length;
    if (g.open) {
      const lead = g.members.find((x) => x.id === g.leader);
      out.open = { name: groupTitle(g.name, lead?.name), code: g.code };
    }
    /* the leader: the custom game's host; in Quick Play, theirs to end while only the group plays and to turn bots off
       (room.ts groupEnds, 'bots' force). It was sent for custom games only, so a public game's End game never took */
    out.leader = g.leader === m.id;
    if (game.kind === 'private') {
      if (g.co?.includes(m.id)) out.cohost = true;
      if (!game.applied) {
        game.applied = true;
        const p = g.priv;
        out.settings = {
          mapId: p.mapId, timeLimitMin: p.timeLimitMin, capLimit: p.capLimit, mercy: p.mercy, teamSize: p.teamSize, bots: p.bots, botLevel: p.botLevel,
          flagReset: p.flagReset, gravityStyle: p.gravityStyle, listed: p.listed, list: p.list ?? null,
          ...(p.sandbox ? { sandbox: true } : {}),
          ...(p.rules ? { rules: p.rules } : {}),
          ...(p.minPing ? { minPing: p.minPing } : {}),
          ...(p.party ? { party: p.party } : {}),
          ...(p.switching ? { switching: p.switching } : {}),
        };
        if (p.queue?.maps.length) out.settings.queue = this.queuePayload(g);
        if (game.start) out.start = game.start;
      } else if (game.again && game.start) {
        /* a reused room (start): it has the settings; it starts once everyone's back in */
        game.again = false;
        out.start = game.start;
      }
    }
    return out;
  }

  async route(req: Request, path: string, url: URL, user: UserRow | null, ip: string): Promise<Response | null> {
    if (path !== '/api/groups' && !path.startsWith('/api/groups/')) return null;
    this.sweep();
    const method = req.method;
    let b: Record<string, any> = {};
    if (method === 'POST') {
      const text = await req.text();
      if (text.length > 20_000) return json(413, { error: 'Too large.' });
      try {
        b = JSON.parse(text || '{}');
      } catch {
        b = {};
      }
      if (badGroupBody(b)) return json(400, { error: 'Bad request.' });
    }
    const gid = String((method === 'GET' ? url.searchParams.get('gid') : b.gid) ?? '');
    const key = user ? `u:${user.id}` : GID_RE.test(gid) ? `g:${gid}` : null;
    if (path === '/api/groups' && method === 'GET') return json(200, { groups: this.list(), total: this.totals() });
    if (path === '/api/groups/configs' || path.startsWith('/api/groups/configs/')) return this.configRoute(method, path, user);
    /* a group link's card in chat (ui/groupEmbed.tsx): public facts only, nothing changes; none for a group whose leader
       blocked you or you blocked */
    const info = /^\/api\/groups\/([^/]+)\/info$/.exec(path);
    if (info && method === 'GET') {
      const g = isGroupCode(info[1]) ? this.groups.get(info[1]) : undefined;
      const leader = g?.members.find((m) => m.id === g.leader);
      const blocked = !!(user && leader?.userId && leader.userId !== user.id && this.db.sql.get('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', leader.userId, user.id, user.id, leader.userId));
      if (!g || blocked) return json(404, { error: 'This group is gone.' });
      const { plays, live } = this.playsOf(g);
      return json(200, {
        code: g.code, name: groupTitle(g.name, leader?.name, 'A group'), size: g.members.length, max: GROUP_MAX, plays, live: live || undefined,
        full: g.members.length >= GROUP_MAX || undefined, locked: !!g.password || undefined,
        member: (!!key && g.members.some((m) => m.key === key)) || undefined, removed: (!!key && g.banned.includes(key)) || undefined,
      });
    }
    if (!key) return json(400, { error: 'Reload the page and try again.' });
    const touch = method === 'GET' ? url.searchParams.get('touch') === '1' : !!b.touch;

    if (path === '/api/groups') {
      if (method !== 'POST') return json(404, { error: 'Not found.' });
      if (limited(`group:${networkOf(ip)}`, limit('groups.group.count'), limit('groups.group.ms'))) return json(429, { error: 'You’ve made a lot of groups. Wait a few minutes.' });
      if (this.groups.size >= MAX_GROUPS) this.sweep(true);
      if (this.groups.size >= MAX_GROUPS) return json(503, { error: 'Too many groups right now. Try again in a minute.' });
      let code = '';
      for (let i = 0; i < 20 && (!code || this.groups.has(code)); i++) code = randomToken(12).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 6).padEnd(6, 'x');
      /* a saved setup's link (/setup/<id>): the new group starts on its custom game */
      let saved: GroupPrivate | null = null;
      if (b.config !== undefined) {
        const c = this.loadConfig(b.config, user?.id ?? null);
        if (typeof c === 'string') return json(404, { error: c });
        saved = c;
      }
      const priv = saved ?? this.cleanPrivate(b.priv, DEFAULT_PRIVATE, user?.id ?? null);
      const g: Group = {
        /* mode: 'private' starts on the custom game (the sandbox's Play with friends) */
        code, created: Date.now(), emptySince: Date.now(), leader: 0, ids: 0, lineIds: 0, members: [], banned: [], mode: b.mode === 'private' || saved ? 'private' : 'public',
        pub: this.cleanPublic(b.pub, { queue: 'any', map: '' }), priv: typeof priv === 'string' ? DEFAULT_PRIVATE : priv,
        vs: null, chat: [], game: null, gameSeq: 0,
        ...(b.auto === true ? { auto: true } : b.open === false ? {} : { open: true }),
      };
      this.groups.set(code, g);
      const m = this.join(g, key, user, touch);
      if (typeof m === 'string') return json(400, { error: m });
      return json(200, { code });
    }

    const parts = /^\/api\/groups\/([^/]+)(?:\/([a-z]+))?$/.exec(path);
    if (!parts || !isGroupCode(parts[1])) return json(404, { error: 'No such group.' });
    const g = this.groups.get(parts[1]);
    if (!g) return json(404, { error: 'This group is gone.' });
    const action = parts[2] ?? '';
    const me = g.members.find((m) => m.key === key);
    const admin = can(this.db.sql, user, 'admin');
    const title = () => groupTitle(g.name, g.members.find((m) => m.id === g.leader)?.name, 'a group');
    const staffLog = (act: string, target: { name: string; userId?: number | null } | null, detail = '') =>
      user && logStaff(this.db.sql, user, act, target?.userId ? { kind: 'user', ref: target.name, name: target.name, userId: target.userId } : { kind: 'group', ref: g.code, name: target?.name ?? title() }, [detail, target ? title() : ''].filter(Boolean).join(' · '), 'admin');

    if (!action && method === 'GET') {
      if (!me) {
        const leader = g.members.find((m) => m.id === g.leader);
        return json(200, { member: false, size: g.members.length, leader: leader?.name ?? null, full: g.members.length >= GROUP_MAX, removed: g.banned.includes(key) || undefined, locked: !!g.password || undefined });
      }
      me.seen = Date.now();
      const at = url.searchParams.get('at');
      me.where = at === 'game' ? 'game' : at === 'away' ? 'away' : 'page';
      /* (an invite's group whose maker opens its page: theirs now, kept as any group) */
      if (g.auto && me.where === 'page') {
        delete g.auto;
        this.save(g);
      }
      /* the game they're in: any tab's (a game kept running behind a page counts); another tab's poll without one
         doesn't clear it for a while (ROOM_KEEP_MS) */
      const room = String(url.searchParams.get('room') ?? '').slice(0, 80);
      const tab = String(url.searchParams.get('tab') ?? '').slice(0, 24);
      const place = String(url.searchParams.get('place') ?? '');
      if (room) {
        me.room = room;
        me.roomAt = me.seen;
        me.roomTab = tab;
        me.place = PLACE_ID.test(place) && !!PLACE_BY_ID[place] ? place : '';
      } else if (!tab || tab === me.roomTab || me.seen - me.roomAt > ROOM_KEEP_MS) me.room = me.place = '';
      /* (in voice: the accounts they blocked, again, so a block made meanwhile unlinks them: groupVoice.ts) */
      groupVoiceFacts(me, gvUser(user), user && inGroupVoice(me) ? this.voiceBlocks(user.id) : undefined);
      if (me.touch !== touch) {
        me.touch = touch;
        if (touch && (me.col === 'red' || me.col === 'blue')) me.col = 'here';
      }
      return json(200, { member: true, group: this.view(g, me, Number(url.searchParams.get('since')) || 0, admin, url.searchParams.get('people') === '1') });
    }
    if (action === 'past' && method === 'GET') {
      if (!me) return json(403, { error: 'Join the group first.' });
      return json(200, { past: this.pastView(g) });
    }
    if (method !== 'POST') return json(404, { error: 'Not found.' });
    if (limited(`gact:${key}`, limit('groups.gact.count'), limit('groups.gact.ms'))) return json(429, { error: 'Slow down a little.' });

    if (action === 'join') {
      /* a locked group: the password, unless you're in already or the leader invited you */
      const locked = !me && !!g.password && !(user && g.invited?.includes(user.id));
      if (locked && !admin) {
        const pw = typeof b.pw === 'string' ? b.pw.trim() : '';
        if (!pw) return json(403, { error: 'This group has a password.', need: 'password' });
        if (limited(`gpw:${g.code}:${networkOf(ip)}`, limit('groups.gpw.count'), limit('groups.gpw.ms'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
        if (pw !== g.password) return json(403, { error: 'Wrong password.', need: 'password' });
      }
      const m = this.join(g, key, user, touch);
      if (typeof m === 'string') return json(403, { error: m });
      /* an admin past the password, unless they gave it */
      if (locked && admin && (typeof b.pw !== 'string' || b.pw.trim() !== g.password)) staffLog('group join', null);
      return json(200, { group: this.view(g, m, 0, admin) });
    }
    if (!me) return json(403, { error: g.banned.includes(key) ? 'You were removed from this group.' : 'Join the group first.' });
    me.seen = Date.now();
    const leader = g.leader === me.id;
    /* the leader, or an admin acting as one */
    const lead = leader || admin;
    /* a co-leader: settings, maps, moving people, starting and removing (not the leader's own powers) */
    const co = !leader && !!g.co?.includes(me.id);
    const runs = lead || co;
    const asAdmin = !leader && admin;
    /* an admin acting as leader where a co-leader may act anyway: logged only when they aren't one */
    const runAsAdmin = asAdmin && !co;
    const target = () => g.members.find((m) => m.id === Number(b.member));
    const ok = () => {
      this.save(g);
      return json(200, { group: this.view(g, me, Number(b.since) || 0, admin) });
    };

    switch (action) {
      /* group voice (groupVoice.ts) */
      case 'voice': {
        /* (r: the browser holds relay servers; a public group connects others only through them, groupVoice.ts) */
        const friends = user && b.on ? this.db.sql.all<{ f: number }>('SELECT friend_id f FROM friends WHERE user_id = ? ORDER BY since DESC LIMIT 1000', user.id).map((x) => x.f) : [];
        const err = groupVoiceToggle(me, !!b.on, gvUser(user), Date.now(), b.r, friends, user && b.on ? this.voiceBlocks(user.id) : []);
        return err ? json(403, { error: err }) : json(200, { group: this.view(g, me, Number(b.since) || 0, admin) });
      }
      case 'rtc':
        groupVoiceRelay(g.members, me, b.to, b.k, b.d, !!(g.open || g.password), Date.now(), !!g.open);
        return json(200, { group: this.view(g, me, Number(b.since) || 0, admin) });
      case 'leave':
        this.remove(g, me, `${me.name} left.`);
        return json(200, { ok: true });
      /* a line someone reports: copied to message_reports for moderators (the chat itself isn't kept) */
      case 'report': {
        if (!user) return json(401, { error: 'Sign in to report.' });
        const line = g.chat.find((l) => l.id === Number(b.id) && !l.sys && l.id > (me.from ?? 0));
        if (!line) return json(404, { error: 'That line is gone.' });
        if (line.from === me.id) return json(400, { error: 'That’s your message.' });
        if (limited(`report:${user.id}`, limit('groups.report.count'), limit('groups.report.ms'))) return json(429, { error: 'Too many reports. Try again later.' });
        const sender = line.user ? this.db.userByName(line.user) : null;
        /* (an id of its own kind: group lines count from 1 in each group, so code and line go into one negative number) */
        const mid = -(1e15 + parseInt(g.code, 36) * 1e5 + (line.id % 1e5));
        this.db.sql.run(
          "INSERT OR IGNORE INTO message_reports (message_id, reporter_id, reporter, sender_id, sender, body, sent, reason, at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'group')",
          mid, user.id, user.name, sender?.id ?? 0, sender?.name ?? line.name, line.text, line.at, String(b.reason ?? '').slice(0, 200), Date.now(),
        );
        return json(200, { ok: true });
      }
      case 'chat': {
        if (user && isMuted(user)) return json(403, { error: MUTED_MSG });
        const text = String(b.text ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, GROUP_CHAT_MAX);
        if (!text) return json(400, { error: 'Say something.' });
        if (limited(`gchat:${key}`, limit('groups.gchat.count'), limit('groups.gchat.ms'))) return json(429, { error: 'Slow down.' });
        /* slurs aren't dropped from chat: each viewer's browser masks them (Hide slurs, shared/profanity.ts) */
        /* spam, as the waiting line's chat: no links from guests or new accounts, and
           guests one line every few seconds per network (a new browser id or rejoining doesn't reset it) */
        if ((!user || Date.now() - user.created < LINK_AGE_MS) && hasLink(text)) return json(400, { error: user ? 'New accounts can’t send links yet.' : 'Guests can’t send links.' });
        if (!user && limited(`gslow:${networkOf(ip)}`, limit('groups.gslow.count'), GUEST_SLOW_MS)) return json(429, { error: 'Guests can send one message every 3 seconds.' });
        g.chat.push({ id: ++g.lineIds, from: me.id, name: me.name, user: me.user, text, at: Date.now() });
        if (g.chat.length > CHAT_KEEP) g.chat.splice(0, g.chat.length - CHAT_KEEP);
        return ok();
      }
      case 'move': {
        const t = target();
        if (!t) return json(404, { error: 'They left.' });
        if (t !== me && !runs) return json(403, { error: 'Only the leader moves others.' });
        if (!isGroupCol(b.col)) return json(400, { error: 'Pick a column.' });
        if (t.touch && (b.col === 'red' || b.col === 'blue')) return json(400, { error: 'Phones and tablets watch.' });
        if (runAsAdmin && t !== me && t.col !== b.col) staffLog('group move', { name: t.user ?? t.name, userId: t.userId }, `to ${b.col}`);
        t.col = b.col;
        return ok();
      }
      case 'ready':
        me.ready = !!b.on;
        return ok();
      case 'settings': {
        if (!runs) return json(403, { error: 'Only the leader changes settings.' });
        if (!lead && typeof b.password === 'string') return json(403, { error: 'Only the leader sets the password.' });
        const was = { mode: g.mode, open: g.open, password: g.password, pub: JSON.stringify(g.pub), priv: JSON.stringify(g.priv), vs: g.vs };
        const before = { mode: g.mode, pub: g.pub, vs: g.vs, priv: g.priv };
        if (b.name !== undefined) {
          const n = cleanGroupName(b.name);
          if (typeof n !== 'string') return json(n.status, { error: n.error });
          if (n !== (g.name ?? '')) {
            /* (the name is words for everyone on the groups list: not while muted) */
            if (n && user && isMuted(user)) return json(403, { error: MUTED_MSG });
            if (runAsAdmin) staffLog('group rename', null, n ? `to ${n}` : 'name taken off');
            g.name = n || undefined;
            this.note(g, n ? `${me.name} named the group ${n}.` : `${me.name} took the group’s name off.`);
          }
        }
        if (b.mode === 'public' || b.mode === 'private') g.mode = b.mode;
        if (typeof b.open === 'boolean') g.open = b.open;
        /* the same rules as a custom game's password (room.ts): trimmed, up to 32; '' clears it */
        if (typeof b.password === 'string') g.password = b.password.trim().slice(0, 32) || undefined;
        if (b.pub) g.pub = this.cleanPublic(b.pub, g.pub);
        if (b.priv) {
          const p = this.cleanPrivate(b.priv, g.priv, me.userId, g.members.filter((x) => x.col !== 'spec').length);
          if (typeof p === 'string') return json(400, { error: p });
          g.priv = p;
        }
        if (b.vs === 'same' || b.vs === 'against' || b.vs === null) g.vs = b.vs;
        if (runAsAdmin) {
          const changed = [
            g.mode !== was.mode && (g.mode === 'private' ? 'custom game' : 'Quick Play'), g.open !== was.open && (g.open ? 'open' : 'closed'),
            g.password !== was.password && (g.password ? 'password set' : 'password off'), JSON.stringify(g.pub) !== was.pub && 'Quick Play mode',
            JSON.stringify(g.priv) !== was.priv && 'custom game settings', g.vs !== was.vs && 'teams',
          ].filter(Boolean);
          if (changed.length) staffLog('group settings', null, changed.join(', '));
        }
        /* a game on: what's safe applies now, the rest waits for the next game (shared/groupNext.ts); the room is told
           after this answers */
        if (GROUP_NOM_ON || LOBBY_UNIFY_ON) this.midGame(g, before);
        return ok();
      }
      case 'lead': {
        if (!lead) return json(403, { error: 'Only the leader can do that.' });
        const t = target();
        if (!t) return json(404, { error: 'They left.' });
        if (t.id === g.leader) return ok();
        if (asAdmin) staffLog('group lead', null, t === me ? '' : `to ${t.name}`);
        g.leader = t.id;
        if (g.co?.includes(t.id)) {
          g.co = g.co.filter((id) => id !== t.id);
          this.pushCoHosts(g);
        }
        this.note(g, `${t.name} leads the group now.`);
        this.hooks.changed?.(g.code, true);
        return ok();
      }
      case 'co': {
        const t = target();
        if (!t) return json(404, { error: 'They left.' });
        const on = b.on !== false;
        /* the leader (or an admin) makes and unmakes co-leaders; a co-leader may step down */
        if (!lead && !(t === me && !on)) return json(403, { error: 'Only the leader can do that.' });
        if (t.id === g.leader) return json(400, { error: 'They lead the group.' });
        if (on === !!g.co?.includes(t.id)) return ok();
        if (asAdmin && t !== me) staffLog('group co-leader', { name: t.user ?? t.name, userId: t.userId }, on ? 'made co-leader' : 'co-leader off');
        g.co = on ? [...(g.co ?? []), t.id].slice(-GROUP_MAX) : (g.co ?? []).filter((id) => id !== t.id);
        this.note(g, on ? `${t.name} is a co-leader now.` : t === me ? `${t.name} stepped down as co-leader.` : `${t.name} is no longer a co-leader.`);
        this.pushCoHosts(g);
        return ok();
      }
      case 'disband': {
        if (!admin) return json(403, { error: 'Admins only.' });
        staffLog('group disband', null, `${g.members.length} in it`);
        this.drop(g);
        return json(200, { ok: true });
      }
      case 'kick': {
        if (!runs) return json(403, { error: 'Only the leader can do that.' });
        const t = target();
        if (!t) return json(404, { error: 'They left.' });
        if (t === me) return json(400, { error: 'Use Leave.' });
        /* a co-leader never removes the leader or another co-leader */
        if (!lead && (t.id === g.leader || g.co?.includes(t.id))) return json(403, { error: 'Only the leader can remove leaders.' });
        if (runAsAdmin) staffLog('group kick', { name: t.user ?? t.name, userId: t.userId });
        g.banned = [...g.banned.slice(-50), t.key];
        this.remove(g, t, `${t.name} was removed.`);
        return ok();
      }
      case 'invite': {
        if (!user) return json(401, { error: 'Sign in to invite friends.' });
        const err = sendGroupInvite(this.db, user, String(b.name ?? ''), `/group/${g.code}`, g.name);
        if (err) return json(err.status, { error: err.error });
        /* the leader's invite gets past the password */
        const friend = lead ? this.db.userByName(String(b.name ?? '')) : null;
        if (friend) {
          g.invited = [...(g.invited ?? []).filter((x) => x !== friend.id).slice(-49), friend.id];
          this.save(g);
        }
        return json(200, { ok: true });
      }
      case 'suggest': {
        if (user && isMuted(user)) return json(403, { error: MUTED_MSG });
        const r = suggestCard(this.db.sql, (id, uid) => this.hooks.resolveMap(id, uid), String(b.map ?? ''), me.userId);
        if ('error' in r) return json(r.status, { error: r.error });
        const slow = suggestLimited(key);
        if (slow) return json(slow.status, { error: slow.error });
        g.chat.push({ id: ++g.lineIds, from: me.id, name: me.name, user: me.user, text: `suggested ${r.card.name}`, at: Date.now(), map: r.card });
        if (g.chat.length > CHAT_KEEP) g.chat.splice(0, g.chat.length - CHAT_KEEP);
        afterSuggest(g, r.card, me.userId);
        return ok();
      }
      case 'vote': {
        const bad = voteSuggestion(g, b.line, me.key, b.on !== false);
        return bad ? json(bad.status, { error: bad.error }) : ok();
      }
      case 'try': {
        if (!runs) return json(403, { error: 'Only the leader can do that.' });
        const r = tryMap(g, (id, uid) => this.hooks.resolveMap(id, uid), b.line, me.userId);
        if ('error' in r) return json(r.status, { error: r.error });
        const tried = { mode: g.mode, pub: g.pub, vs: g.vs, priv: g.priv };
        g.priv = { ...g.priv, mapId: r.def.id, list: null };
        g.mode = 'private';
        /* a custom game lobby already open switches too */
        let switched = false;
        if (g.game?.kind === 'private' && this.hooks.switchMap) {
          const st = this.hooks.roomState(g.game.room);
          if (st ? st.phase === 'warmup' : g.game.warmup) switched = await Promise.resolve(this.hooks.switchMap(g.game.room, r.def, me.name)).catch(() => false);
          if (switched) g.game.map = r.def.name;
        }
        /* a game on: its next game plays it (shared/groupNext.ts) */
        if (!switched && (GROUP_NOM_ON || LOBBY_UNIFY_ON)) await this.midGame(g, tried);
        this.note(g, switched ? `${me.name} switched the lobby to ${r.def.name}.` : `${me.name} picked ${r.def.name} for the custom game.`);
        if (runAsAdmin) staffLog('group settings', null, `map ${r.def.name}`);
        return ok();
      }
      case 'queue': {
        if (!runs) return json(403, { error: 'Only the leader changes the queue.' });
        const bad = this.editQueue(g, me, b);
        if (bad) return json(bad.status, { error: bad.error });
        if (runAsAdmin) staffLog('group settings', null, 'map queue');
        this.pushQueue(g);
        return ok();
      }
      case 'config': {
        if (b.op === 'save') {
          if (limited(`gcfg:${key}`, limit('groups.gcfg.count'), limit('groups.gcfg.ms'))) return json(429, { error: 'You’ve saved a lot of setups. Wait a while.' });
          const n = cleanGroupName(b.name);
          if (typeof n !== 'string') return json(n.status, { error: n.error.replace('Group names', 'Names') });
          if (!n) return json(400, { error: 'Name it first.' });
          const id = this.saveConfig(g, n, user);
          g.configs = [{ id, name: n }, ...(g.configs ?? []).filter((c) => c.id !== id)].slice(0, CONFIGS_KEEP);
          this.note(g, `${me.name} saved the setup ${n}.`);
          this.save(g);
          return json(200, { id, group: this.view(g, me, Number(b.since) || 0, admin) });
        }
        if (!runs) return json(403, { error: 'Only the leader can do that.' });
        if (b.op === 'forget') {
          g.configs = (g.configs ?? []).filter((c) => c.id !== b.id);
          return ok();
        }
        if (b.op !== 'load') return json(400, { error: 'Not a setup change.' });
        const c = this.loadConfig(b.id, me.userId);
        if (typeof c === 'string') return json(404, { error: c });
        const name = this.db.sql.get<{ name: string }>('SELECT name FROM group_configs WHERE id = ?', b.id)?.name ?? 'a setup';
        const loaded = { mode: g.mode, pub: g.pub, vs: g.vs, priv: g.priv };
        g.priv = c;
        g.mode = 'private';
        if (!g.configs?.some((x) => x.id === b.id)) g.configs = [{ id: b.id as string, name }, ...(g.configs ?? [])].slice(0, CONFIGS_KEEP);
        this.note(g, `${me.name} loaded the setup ${name}.`);
        if (runAsAdmin) staffLog('group settings', null, `setup ${name}`);
        /* the group's custom game plays its queue too (its other settings apply to the next game made, or with
           GROUP_NOM_ON now and next game as any change: shared/groupNext.ts) */
        this.pushQueue(g);
        if (GROUP_NOM_ON || LOBBY_UNIFY_ON) await this.midGame(g, loaded);
        return ok();
      }
      case 'back': {
        /* "Back to group" from the leader (or a co-leader, or an admin): everyone in the group's game comes back too */
        if (!runs) return json(403, { error: 'Only the leader can do that.' });
        /* the group's game, and the game the leader just left (Find a game can move a group into a fresh room after it
           started, so the group's record alone missed members there) */
        const named = typeof b.room === 'string' && b.room.length <= 80 ? b.room : '';
        const left = named && this.hooks.seatedIn?.(named, me) ? named : '';
        const now = Date.now();
        const far: Record<string, string> = {};
        for (const m of g.members) if (m.id !== me.id && !(co && m.id === g.leader) && m.room && m.where === 'game' && now - m.seen <= 25_000) far[m.key] = m.room;
        if (!g.game && !left && !Object.keys(far).length) return ok();
        /* (at most BACK_PER_MIN presses a minute per group: each pulls members out of the game they are in, B2) */
        if (limited(`gback:${g.code}`, BACK_PER_MIN, limit('groups.gback.ms'))) return json(429, { error: 'Wait a moment.' });
        g.back = { seq: (g.back?.seq ?? 0) + 1, room: g.game?.room ?? left, at: now, rooms: [...new Set([g.game?.room, left].filter((x): x is string => !!x))], far };
        if (runAsAdmin) staffLog('group back', null);
        this.note(g, `${me.name} took everyone back to the group.`);
        return ok();
      }
      case 'walk': {
        if (!runs) return json(403, { error: 'Only the leader can do that.' });
        const str = (v: unknown, n: number) => (typeof v === 'string' && v.length > 0 && v.length <= n ? v : '');
        const room = str(b.room, 80), map = str(b.map, 40), door = str(b.door, 24), to = str(b.to, 40);
        if (!room || !map || !door) return json(400, { error: 'Bad walk.' });
        g.walk = { seq: (g.walk?.seq ?? 0) + 1, room, map, door, to, at: Date.now(), by: me.key };
        return ok();
      }
      case 'start':
        if (!runs) return json(403, { error: 'Only the leader starts games.' });
        if (limited(`gstart:${g.code}`, limit('groups.gstart.count'), limit('groups.gstart.ms'))) return json(429, { error: 'Wait a moment.' });
        if (runAsAdmin) staffLog('group settings', null, `started ${b.kind === 'private' || b.kind === 'warmup' ? 'a custom game' : 'Quick Play'}`);
        return this.start(g, me, b, req);
    }
    return json(404, { error: 'Not found.' });
  }

  /* The leader's change to the map queue; a reason when it's refused. Maps are checked as the leader may open them
     (their own private ones too) and must be a mode custom games play. An index comes with its map, so a change made
     on a page that's behind is refused instead of hitting the wrong entry. */
  private editQueue(g: Group, me: Member, b: Record<string, any>): { status: number; error: string } | null {
    const q: MapQueue = { maps: [...(g.priv.queue?.maps ?? [])], loop: !!g.priv.queue?.loop };
    const at = (i: unknown, id?: unknown) => (Number.isInteger(i) && (i as number) >= 0 && (i as number) < q.maps.length && (id === undefined || q.maps[i as number].mapId === id) ? (i as number) : -1);
    const changed = { status: 409, error: 'The queue changed. Try again.' };
    switch (b.op) {
      case 'add': {
        if (q.maps.length >= MAP_QUEUE_MAX) return { status: 400, error: `The queue holds up to ${MAP_QUEUE_MAX} maps.` };
        const def = isQueueMapId(b.map) ? this.hooks.resolveMap(b.map, me.userId) : null;
        if (!def) return { status: 404, error: 'No such map.' };
        const mode = queueOf(def);
        if (!QUEUE_MODES.has(mode)) return { status: 400, error: `${def.name} can’t be played in a custom game.` };
        /* (port M4: a map the room refuses, rustFloorGap, never joins a queue; the room would refuse it when reached) */
        if (rustFloorGap(def as never)) return { status: 400, error: `${def.name}: ${FLOOR_GAP_COPY}` };
        const item: MapQueueItem = { mapId: def.id, name: def.name, mode };
        if (def.author) item.author = def.author.slice(0, 40);
        /* a roster entry: its own settings (the room applies them when the queue reaches it) */
        const settings = cleanQueueSettings(b.settings, MAX_PLAYERS_PER_TEAM);
        if (settings) item.settings = settings;
        q.maps.push(item);
        break;
      }
      case 'set': {
        /* one entry's own settings ({} or null: none, it keeps what the game has) */
        const i = at(b.i, b.map);
        if (i < 0) return changed;
        const settings = cleanQueueSettings(b.settings, MAX_PLAYERS_PER_TEAM);
        const { settings: _old, ...rest } = q.maps[i];
        q.maps[i] = settings ? { ...rest, settings } : rest;
        break;
      }
      case 'remove': {
        const i = at(b.i, b.map);
        if (i < 0) return changed;
        q.maps.splice(i, 1);
        break;
      }
      case 'move': {
        const from = at(b.from, b.map), to = at(b.to);
        if (from < 0 || to < 0) return changed;
        const [m] = q.maps.splice(from, 1);
        q.maps.splice(to, 0, m);
        break;
      }
      case 'clear':
        q.maps = [];
        break;
      case 'shuffle':
        for (let i = q.maps.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [q.maps[i], q.maps[j]] = [q.maps[j], q.maps[i]];
        }
        break;
      case 'loop':
        q.loop = !!b.on;
        break;
      default:
        return { status: 400, error: 'Not a queue change.' };
    }
    g.priv = { ...g.priv, queue: q.maps.length || q.loop ? q : undefined };
    return null;
  }

  /* ---------- settings changed mid-game (shared/groupNext.ts, behind GROUP_NOM_ON) ---------- */

  /* The leader changed settings while the group's game is on. A custom game on our server gets them at once: the
     room applies the safe ones now and keeps the rest for its next game (Room.groupSettings). Everything else (Quick
     Play, a game on the leader's computer, a champion challenge, what to play next) waits for the next start here. */
  private midGame(g: Group, before: { mode: Group['mode']; pub: GroupPublic; vs: Group['vs']; priv: GroupPrivate }) {
    const game = g.game;
    if (!game) return;
    const split = splitChange(before.priv, g.priv);
    const groupKeys: string[] = [];
    if (before.mode !== g.mode) groupKeys.push('mode');
    if (JSON.stringify(before.pub) !== JSON.stringify(g.pub)) groupKeys.push('pub');
    if (before.vs !== g.vs) groupKeys.push('vs');
    let roomKeys: string[] | null = null;
    let applied = g.next?.applied ?? 0;
    if (game.kind === 'private' && !game.hosted && split.nowKeys.length + split.nextKeys.length) {
      /* (not handed over yet: the first one in brings them all) */
      if (!game.applied) roomKeys = [];
      else if (this.hooks.setSettings) {
        /* (in the room's lobby everything applies at once; in a game, what splitChange keeps for the next one waits) */
        const st = this.hooks.roomState(game.room);
        roomKeys = st?.phase === 'warmup' ? [] : split.nextKeys.slice(0, 24);
        applied = st?.applied ?? applied;
        const t0 = Date.now(), seq = game.seq, sent = [...split.nowKeys, ...split.nextKeys];
        void Promise.resolve(this.hooks.setSettings(game.room, { now: split.now, next: split.next }))
          .catch(() => null)
          .then((r) => {
            
            /* (a later game, or the group gone: nothing to correct) */
            if (g.game?.seq !== seq || this.groups.get(g.code) !== g) return;
            const group = g.next?.group ?? [];
            const room = r ? r.pending.filter((k) => typeof k === 'string').slice(0, 24) : [];
            /* not taken: they go with the next game made */
            const all = r ? group : [...new Set([...group, ...sent])];
            g.next = room.length || all.length ? { room, group: all, applied: r ? r.applied : g.next?.applied ?? 0 } : undefined;
            this.save(g);
          });
      }
    }
    /* the room didn't take them (Quick Play, hosted, a challenge): they go with the next game made */
    if (roomKeys === null) groupKeys.push(...split.nextKeys, ...split.nowKeys);
    const group = [...new Set([...(g.next?.group ?? []), ...groupKeys])];
    const room = roomKeys ?? g.next?.room ?? [];
    g.next = room.length || group.length ? { room, group, applied } : undefined;
  }

  /* what waits for the next game, for the page; the room's part is done once its count of applied changes went up */
  private nextView(g: Group, st: ReturnType<GroupHooks['roomState']>): string[] | undefined {
    const n = g.next;
    if (!n) return undefined;
    if (!g.game) {
      g.next = undefined;
      return undefined;
    }
    if (n.room.length && st && (st.applied ?? 0) > n.applied) n.room = [];
    const keys = [...new Set([...n.room, ...n.group])];
    if (!keys.length) g.next = undefined;
    return keys.length ? keys : undefined;
  }

  private queuePayload(g: Group): QueuePayload {
    const q = g.priv.queue;
    const lead = g.members.find((m) => m.id === g.leader);
    return { maps: (q?.maps ?? []).map((m) => ({ mapId: m.mapId, name: m.name, mode: m.mode, ...(m.settings ? { settings: m.settings } : {}) })), loop: !!q?.loop, by: lead?.userId ?? null };
  }

  /* the group's custom game (once its settings were handed over) takes the co-leaders as they are now */
  private pushCoHosts(g: Group) {
    const game = g.game;
    if (!game || game.kind !== 'private' || game.hosted || !game.applied || !this.hooks.setCoHosts) return;
    const keys = g.members.filter((m) => g.co?.includes(m.id)).map((m) => m.key);
    void Promise.resolve(this.hooks.setCoHosts(game.room, keys)).catch(() => false);
  }

  /* ---------- past games ---------- */

  /* A saved game (records.ts, from World's record path or the Node server's) with someone from these groups in it:
     onto each group's past games. `results` holds the saved game's id when anyone signed in played (match page). */
  report(p: RecordPayload, results: Record<number, PersonalResult>) {
    if (!p.groups?.length) return;
    const game = Object.values(results).find((r) => r.game)?.game;
    const players = p.result.players
      .filter((x) => x.team === 1 || x.team === 2)
      .slice(0, 24)
      .map((x) => ({ name: x.name, team: x.team, ...(x.user ? { user: x.user } : {}), ...(x.bot ? { bot: true } : {}) }));
    for (const code of p.groups.slice(0, 8)) {
      const g = this.groups.get(String(code));
      if (!g) continue;
      const entry: GroupPastGame = {
        ...(game ? { game } : {}), at: Date.now(), mapId: p.mapId, map: p.mapName, mode: p.mode, score: [p.result.score[0], p.result.score[1]],
        winner: p.winner, ticks: p.ticks, kind: p.isPrivate ? 'private' : 'public', players,
      };
      g.past = [entry, ...(g.past ?? [])].slice(0, PAST_KEEP);
      this.save(g);
    }
  }

  /* the past games with a shared replay where someone shared one (same map and score, recorded during the game) */
  private pastView(g: Group): GroupPastGame[] {
    return (g.past ?? []).map((x) => {
      let replay: string | undefined;
      try {
        const from = x.at - Math.round((x.ticks * 1000) / 60) - 30_000;
        replay = this.db.sql.get<{ id: string }>('SELECT id FROM replay_shares WHERE map_id = ? AND date BETWEEN ? AND ? AND score = ? ORDER BY created LIMIT 1', x.mapId, from, x.at + 5000, JSON.stringify(x.score))?.id;
      } catch {
        /* no shared replays table (tests): no link */
      }
      return replay ? { ...x, replay } : x;
    });
  }

  /* ---------- saved setups (GroupConfig) ---------- */

  /* the group's setup as kept: its private settings and queue (without where a game is in it) */
  private configPriv(g: Group): GroupPrivate {
    const q = g.priv.queue;
    return { ...g.priv, queue: q?.maps.length ? { maps: q.maps.map((m) => ({ ...m })), loop: !!q.loop } : undefined };
  }

  private saveConfig(g: Group, name: string, user: UserRow | null): string {
    const sql = this.db.sql;
    const now = Date.now();
    sql.run('DELETE FROM group_configs WHERE user_id IS NULL AND created < ?', now - GUEST_CONFIG_MS);
    if (user) {
      /* an account keeps its newest CONFIGS_PER_USER */
      const old = sql.all<{ id: string }>('SELECT id FROM group_configs WHERE user_id = ? ORDER BY created DESC LIMIT -1 OFFSET ?', user.id, CONFIGS_PER_USER - 1);
      for (const r of old) sql.run('DELETE FROM group_configs WHERE id = ?', r.id);
    }
    let id = '';
    for (let i = 0; i < 20 && (!id || sql.get('SELECT 1 AS x FROM group_configs WHERE id = ?', id)); i++) id = randomToken(16).replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8).padEnd(8, 'x');
    sql.run('INSERT INTO group_configs (id, user_id, by_name, name, data, created) VALUES (?, ?, ?, ?, ?, ?)', id, user?.id ?? null, user?.name ?? null, name, JSON.stringify({ priv: this.configPriv(g) }), now);
    return id;
  }

  /* a saved setup as `userId` may play it: the settings checked again (its map must open for them) and the queue's
     maps that still do; a string says why not */
  private loadConfig(id: unknown, userId: number | null): GroupPrivate | string {
    if (!isConfigId(id)) return 'No such setup.';
    const row = this.db.sql.get<{ data: string }>('SELECT data FROM group_configs WHERE id = ?', id);
    if (!row) return 'This setup is gone.';
    let saved: Partial<GroupPrivate> = {};
    try {
      saved = (JSON.parse(row.data) as { priv?: Partial<GroupPrivate> }).priv ?? {};
    } catch {
      return 'This setup is gone.';
    }
    const priv = this.cleanPrivate({ ...saved, queue: undefined }, { ...DEFAULT_PRIVATE, mapId: '' }, userId);
    if (typeof priv === 'string') return 'That setup’s map is gone or private.';
    priv.queue = undefined;
    const items = Array.isArray(saved.queue?.maps) ? saved.queue!.maps : [];
    const maps: MapQueueItem[] = [];
    for (const e of items.slice(0, MAP_QUEUE_MAX)) {
      const def = isQueueMapId(e?.mapId) ? this.hooks.resolveMap(e.mapId, userId) : null;
      if (!def || !QUEUE_MODES.has(queueOf(def)) || rustFloorGap(def as never)) continue;
      const settings = cleanQueueSettings(e.settings, MAX_PLAYERS_PER_TEAM);
      maps.push({ mapId: def.id, name: def.name, mode: queueOf(def), ...(def.author ? { author: def.author.slice(0, 40) } : {}), ...(settings ? { settings } : {}) });
    }
    if (maps.length || saved.queue?.loop) priv.queue = { maps, loop: !!saved.queue?.loop };
    return priv;
  }

  private configView(row: { id: string; by_name: string | null; name: string; data: string; created: number }, userId: number | null): GroupConfig | null {
    const priv = this.loadConfig(row.id, userId);
    if (typeof priv === 'string') return null;
    return { id: row.id, name: row.name, ...(row.by_name ? { by: row.by_name } : {}), at: row.created, priv };
  }

  private configRoute(method: string, path: string, user: UserRow | null): Response {
    const sql = this.db.sql;
    type Row = { id: string; user_id: number | null; by_name: string | null; name: string; data: string; created: number };
    if (path === '/api/groups/configs') {
      if (method !== 'GET') return json(404, { error: 'Not found.' });
      if (!user) return json(200, { configs: [] });
      const rows = sql.all<Row>('SELECT * FROM group_configs WHERE user_id = ? ORDER BY created DESC LIMIT ?', user.id, CONFIGS_PER_USER);
      return json(200, { configs: rows.map((r) => this.configView(r, user.id)).filter(Boolean) });
    }
    const m = /^\/api\/groups\/configs\/([a-z0-9]+)(\/delete)?$/.exec(path);
    if (!m || !isConfigId(m[1])) return json(404, { error: 'No such setup.' });
    const row = sql.get<Row>('SELECT * FROM group_configs WHERE id = ?', m[1]);
    if (!row) return json(404, { error: 'This setup is gone.' });
    if (m[2]) {
      if (method !== 'POST') return json(404, { error: 'Not found.' });
      if (!user || row.user_id !== user.id) return json(403, { error: 'Only whoever saved it can remove it.' });
      sql.run('DELETE FROM group_configs WHERE id = ?', row.id);
      return json(200, { ok: true });
    }
    if (method !== 'GET') return json(404, { error: 'Not found.' });
    const view = this.configView(row, user?.id ?? null);
    if (!view) return json(404, { error: 'That setup’s map is gone or private.' });
    return json(200, { config: view, mine: !!user && row.user_id === user.id });
  }

  /* the group's custom game (once its settings were handed over) plays the queue as it is now */
  private pushQueue(g: Group) {
    const game = g.game;
    if (!game || game.kind !== 'private' || game.hosted || !game.applied || !this.hooks.setQueue) return;
    void Promise.resolve(this.hooks.setQueue(game.room, this.queuePayload(g))).catch(() => false);
  }

  private async start(g: Group, me: Member, b: Record<string, any>, req: Request): Promise<Response> {
    const now = Date.now();
    const kind = b.kind === 'private' || b.kind === 'warmup' ? b.kind : b.kind === 'challenge' && this.hooks.challengeRoom ? 'challenge' : 'public';
    /* only people on the page go (the leader pressing the button is) */
    const here = g.members.filter((m) => m === me || (m.where === 'page' && now - m.seen < ON_PAGE_MS));
    const seats: Record<string, 0 | 1 | 2 | null> = {};
    /* members left without a seat (shared/groupSeats.ts): they watch this game, first in its line for the next seat */
    const waits: string[] = [];
    /* the order seats go in: whoever sat out the group's last game first (shared/groupSeats.ts seatOrder) */
    const order = (list: Member[]) => seatOrder(list.map((m) => ({ key: m.key, side: m.col === 'red' || m.col === 'blue', m })), g.sits, g.gameSeq).map((x) => x.m);
    let game: Game;
    if (kind === 'public') {
      let red = here.filter((m) => m.col === 'red' && !m.touch);
      const blue = here.filter((m) => m.col === 'blue' && !m.touch);
      /* phones and tablets watch, and Watching (group-third: a phone on Just here stayed on the page) */
      const watch = here.filter((m) => m.col === 'spec' || m.touch);
      /* Just here comes along too (group-third: it stayed on the page with nothing said): after Red and Blue, on the
         group's team while it has seats, else wherever there is one, else watching first in line; nobody picked a side
         (a new group, or a group of one): everyone just here plays, on one team */
      let extra = here.filter((m) => m.col === 'here' && !m.touch);
      if (!red.length && !blue.length) {
        red = extra;
        extra = [];
      }
      if (!red.length && !blue.length) return json(400, { error: 'Put someone on Red or Blue first.' });
      let vs: 'same' | 'against' = 'same';
      if (red.length && blue.length) {
        const pick = b.vs === 'same' || b.vs === 'against' ? b.vs : g.vs;
        if (!pick) return json(200, { ask: true });
        vs = pick;
        g.vs = pick;
      }
      const players = [...red, ...blue];
      const sides: [number, number] = vs === 'against' ? [red.length, blue.length] : [players.length + extra.length, 0];
      /* the leader's Server setting, or near them (regions.ts) */
      const where = whereOf(req.headers);
      const pick = await this.hooks.publicRoom({ region: where.region, queue: g.pub.queue, map: '', sides, where });
      if (!pick) return json(503, { error: 'Servers are busy right now. Try again in a minute.' });
      const [fr, fb] = pick.free;
      /* (a seat each, then the room's own pick for the rest while seats are left, then watching: group-third. Before, the
         room seated whoever came in first and the rest watched, so who watched was who loaded slowest) */
      const rest = (list: Member[], left: number) => {
        for (const m of order(list)) {
          if (left-- > 0) seats[m.key] = null;
          else (seats[m.key] = 0), waits.push(m.key);
        }
      };
      if (vs === 'against') {
        const straight = fr >= red.length && fb >= blue.length;
        if (!straight && !(fb >= red.length && fr >= blue.length)) return json(400, { error: 'Not enough seats for both sides. Try Same team or a custom game.' });
        for (const m of red) seats[m.key] = straight ? 1 : 2;
        for (const m of blue) seats[m.key] = straight ? 2 : 1;
        rest(extra, fr + fb - red.length - blue.length);
      } else {
        const team: 1 | 2 = fr >= fb ? 1 : 2;
        let room = team === 1 ? fr : fb;
        /* together where seats allow; the rest wherever there's one (the other team); past every seat, watching */
        const all = order([...players, ...extra]);
        const side = all.filter(() => room-- > 0);
        for (const m of side) seats[m.key] = team;
        rest(all.slice(side.length), fr + fb - side.length);
      }
      for (const m of watch) seats[m.key] = 0;
      game = { kind: 'public', seq: ++g.gameSeq, warmup: false, map: '', room: pick.room, started: now, seats, applied: true, start: 0 };
    } else if (kind === 'challenge') {
      /* a champion challenge: everyone on the page goes, on red (the room keeps blue for the bot and seats who fits);
         the room keeps its own settings, so the group's aren't handed over */
      for (const m of here) seats[m.key] = m.touch || m.col === 'spec' ? 0 : 1;
      let made: { code: string; name: string };
      const t0 = Date.now();
      try {
        made = await this.hooks.challengeRoom!(String(b.division ?? ''), req);
        
      } catch (e) {
        return json(400, { error: (e as Error).message });
      }
      game = { kind: 'private', seq: ++g.gameSeq, warmup: false, map: made.name, room: made.code, started: now, seats, applied: true, start: 0 };
    } else {
      /* a custom game takes everyone on the page; Just here gets whichever seat is open */
      const going = here;
      for (const m of going) seats[m.key] = m.touch || m.col === 'spec' ? 0 : m.col === 'red' ? 1 : m.col === 'blue' ? 2 : null;
      /* more playing than the game's seats (Team size a side, its teams): who plays goes in turns, the rest watch it
         first in line (group-third; the room moves whoever does not fit their column, as before). A sandbox or Party
         seats as it does */
      const players = going.filter((m) => seats[m.key] !== 0);
      const cap = g.priv.sandbox || g.priv.party ? 0 : g.priv.teamSize * teamCountFor(this.hooks.resolveMap(g.priv.mapId, me.userId) ?? undefined, g.priv.rules);
      if (cap > 0 && players.length > cap) for (const m of order(players).slice(cap)) (seats[m.key] = 0), waits.push(m.key);
      /* the one lobby: the room from the last Start, back in its lobby after the game, plays again (its map queue and
         list carry on; settings changed here since reached it through midGame) */
      const prev = g.game;
      const st = LOBBY_UNIFY_ON && kind === 'private' && b.where !== 'hosted' && prev?.reuse && !prev.hosted ? this.hooks.roomState(prev.room) : null;
      if (prev && st && st.phase === 'warmup') {
        game = { ...prev, seq: ++g.gameSeq, warmup: false, map: st.map || prev.map, started: now, seats, applied: true, start: going.length, again: true };
        return this.started(g, me, kind, game, b, waits);
      }
      const def = groupMap(g, (id, uid) => this.hooks.resolveMap(id, uid), g.priv.mapId, me.userId);
      if (!def) return json(404, { error: 'That map is gone. Pick another.' });
      /* Where: hosted on the leader's computer (the desktop app started it first, hosted.ts), else our server */
      const hosted = b.where === 'hosted' ? this.hooks.hostedGame?.(String(b.hosted ?? ''), me.userId) ?? null : null;
      if (b.where === 'hosted' && !hosted) return json(400, { error: 'Start hosting in the desktop app first.' });
      let code: string;
      const t0 = Date.now();
      try {
        code = hosted ? hosted.code : await this.hooks.createRoom(def, groupTitle(g.name, me.name), req);
      } catch (e) {
        return json(503, { error: (e as Error).message });
      }
      /* (the room's part of a Start: its row in World, or a box's or the league's answer; the room itself starts after) */
      if (!hosted) {}
      game = { kind: 'private', seq: ++g.gameSeq, warmup: kind === 'warmup', map: def.name, room: code, started: now, seats, applied: false, start: kind === 'private' ? going.length : 0, ...(hosted ? { hosted: me.name } : {}), ...(LOBBY_UNIFY_ON && kind === 'private' && !hosted ? { reuse: true } : {}) };
    }
    return this.started(g, me, kind, game, b, waits);
  }

  /* a game just made (or a room reused): everyone's seats are in, the chat says so */
  private started(g: Group, me: Member, kind: string, game: Game, b: Record<string, any>, waits: string[] = []): Response {
    /* (who watches for want of a seat: first in that game's line, and first for seats at the next start) */
    game.waits = waits.length ? waits : undefined;
    g.sits = sitOutsAfter(g.sits, waits, game.seq, g.members.map((m) => m.key));
    g.game = game;
    /* a new game takes every setting as it is now */
    g.next = undefined;
    for (const m of g.members) m.ready = false;
    this.note(g, kind === 'public' ? `${me.name} started Quick Play.` : kind === 'challenge' ? `${me.name} started a champion challenge.` : g.priv.sandbox ? `${me.name} opened a sandbox.` : `${me.name} made a custom game.`);
    const line = waitLine(waits.map((k) => g.members.find((m) => m.key === k)?.name ?? '').filter(Boolean));
    if (line) this.note(g, line);
    this.save(g);
    return json(200, { ok: true, group: this.view(g, me, Number(b.since) || 0) });
  }
}
