import { limit } from './limits';
import type { Db, UserRow } from './db';
import type { RecordPayload } from './records';
import { TICK_RATE } from '../shared/constants';
import { DELETED_MAKER } from '../shared/mapPin';
import type { MapDef } from '../shared/map';
import type { ScrimSeat } from '../shared/teams';
import { BUILTIN_BY_ID, rotationFor } from '../shared/maps';
import { RANKED_GATE } from '../shared/rankedGate';
import { networkOf } from '../shared/network';
import { DODGE_LOCK_MS, LEAVE_LOCK_MS, LOBBY_QUICK, RANKED, RANKED_GAME_NAME, RANKED_LIVE, RANKED_CARRY, RANKED_LOBBY, RANKED_LOBBY_LIVE, RANKED_RULES, carries, RANKED_TEAMCHAT_LIVE, isRankedFamily, isRankedState, lockFor, parseRankedGames, parseRankedSizes, rankedNext, rankedNextOf, takesOne, takesTeam, teamSide, type LobbyLine, type RankedFamily, type RankedLobby, type RankedNeed, type RankedSizes, type RankedNote, type RankedState, type RankedStatus, type RankedSummary, type RankedWhy } from '../shared/ranked';
import { fitsRanked, formRanked, splitKey, splitSeed, splitTeams, type Cand, type FairOpts, type Gather, type LaterPass, type QueueOpts } from '../shared/rankedForm';
import { RANKED_BOT_SEATS, RANKED_FAIR, RANKED_FAIR_LIVE, botLevelFor, fairNext, fairNextOf, fairShape, rankedPool, rankedSizeOk, splitCost, RANKED_MAP_SIZES, type FairNext } from '../shared/rankedFair';
import type { BotLevel } from '../shared/protocol';
import { REGIONS, estPing, parsePings, parseRegionSet, type Pings, type Region, type Where } from './regions';
import { RANKED_PENDING_MS, gameOfMatch, seedCanMove, rankedGraph, rankedPageOf, rankedPast, rankedSeasonChart, rankedSeasonsOf, rankedPastSeasons, rankedTies, rankedView, rankedCutsOf, RANKED_BOARD_SQL, rankedBoardArgs, ratingOf, rankedExpect, rankedOnRecord, seatLeft, type RankedOutcome, type RankedRecordIn } from './rankedStore';
import { rankedSeasonNow, seasonExtCached } from './rankedSeasons';
import { seasonEnd, seasonLook, seasonStart, type SeasonExtends } from '../shared/seasons';
import { boardPage, limitSql, pagedJson, type At } from './boardPages';
import { parsePage } from '../shared/paging';
import { tierFor } from '../shared/ranks';
import { rankedTierFor } from '../shared/rankedTiers';
import { heldWhy, matchupFor, matchupOf, type Matchup } from './rankedMatchup';
import { ROOM_UNKNOWN } from './casualLeft';
import { RANKED_SEASON_LIVE } from '../shared/rankedSeasonLive';
import { daysShown } from './profileDays';
import { asOfDay } from '../shared/profileDays';
import { isKid } from './privacy';
import { limited } from './auth';
import { quickPhrase, isTeamPhrase } from '../shared/quickChat';
import { CHAT_BURST, CHAT_BURST_MS, LINK_AGE_MS, REPEAT_MS, hasLink } from '../shared/chatRules';
import { MUTED_MSG } from '../shared/social';
import { KID_MSG } from '../shared/age';
import { IN_JSON, jsonList } from './sqlChunks';
import { RANKED_BREAK, autoJoins, parseBreak, rankedBreakOn, type RkMoment } from '../shared/rankedBreak';
import { RANKED_QUEUE, backAt, replacementFor, type Soon } from '../shared/rankedQueue';
import type { RqHow } from '../shared/rankedQueueLog';
import { rqLogEnsure, rqLogWrite } from './rankedQueueLog';

interface RankedHooks {
  /* a private Dedicated room in `region` for this map; throws when servers are busy */
  createRoom(def: MapDef, name: string, region: string): Promise<string> | string;
  /* regions with a Dedicated server (ROOM_HOSTS); empty: every region */
  regions?(): readonly string[];
  /* tests: the map for a side size (and ranked game) */
  pickMap?(side: number, kind: RankedFamily): string;
  /* the region's Dedicated servers name the FEATS `ranked-match` (server-rs rankedmatch.rs: bot seats in a ranked
     game); false or absent: a 2 v 2 plays with no bot seats */
  rankedBots?(region: string): boolean;
  /* the region's Dedicated servers name the FEATS `ranked-modes` (server-rs rankedmatch.rs: Eggball and Duel ranked
     rooms); false: that region forms no Eggball or Duel match. Absent (tests): every region */
  modesIn?(region: string): boolean;
  /* the region's Dedicated servers name the FEATS `ranked-ot` (server-rs rankedmatch.rs plain_ot: overtime without
     Juke Juice or the longer respawn); the seat then says `ot: 'plain'`. Absent or false: no `ot`, today's overtime (a
     room before ranked-ot ignores the field anyway) */
  plainOtIn?(region: string): boolean;
  /* the region's Dedicated servers name the FEATS `ranked-lead` (server-rs rankedmatch.rs lr_start: the seat's
     `ranked.mercy` is the lead that ends the game); a Capture seat then says `mercy: RANKED.lead` with no cap limit.
     Absent or false: first to RANKED.caps, as before (a room before ranked-lead plays the scrim's mercy 0) */
  leadIn?(region: string): boolean;
  /* a room as its own last report says it is now (World's presence, worker.ts reportOne: within about 2 s of a join, a
     leave or a phase change): its phase and the accounts in it now. Absent or null: not known, so not started */
  roomNow?(code: string): { phase?: string; users: readonly number[] } | null;
  /* a casual game this account left during play has not sent its record yet (casualLeft.ts); absent: none */
  casualOpen?(user: number): boolean;
  /* P1b (shared/rankedBreak.ts): a sub for the seat ranked player `user` leaves in a Casual joiner game in overtime, asked
     of the joiner's pool (server/waiting.ts jSubFor, which checks the room's own report has them there): its ticket, or
     null when not; and whether that ticket's sub is on the way (sent or held) */
  subFor?(room: string, team: 1 | 2, now: number, user: number): string | null;
  subSent?(ticket: string, now: number): boolean;
  /* the ranked queue (shared/rankedQueue.ts): a ranked room's phase and when that phase ends (the room's clock), from its
     own last report (worker.ts reportOne: the room summary's `phase` and `ends`); at: when World heard that report;
     endedAt: when World first heard it at its end screen. Absent or null: not known, no hold (rankedQueue.ts backAt) */
  roomClock?(code: string): { phase?: string; ends?: number; at?: number; endedAt?: number } | null;
}
/* a room's phases once its game has started: the start countdown (cups.rs scrim_start, when everyone was in at once or
   the deadline passed with someone on each side), play and overtime */
const STARTED = new Set(['countdown', 'playing', 'overtime']);

interface Member {
  u: number;
  r: number;
  net: string;
  joined: number;
  /* the regions they ticked (a set, multi-region joining), or null: every region with a server */
  regions: Region[] | null;
  pings: Pings | null;
  where: Where;
  note?: RankedNote;
  rest?: number;
  sizes?: RankedSizes;
  g?: RankedFamily[];
  /* memory only */
  seen: number;
  /* null after a World restart until their next poll (not counted till then) */
  state: RankedState | null;
  check?: string;
  group?: string;
  offer?: string;
  /* the ranked pull (shared/rankedBreak.ts), memory only: the moment and idle time the page's last poll said (absent: not
     in a Casual game), and the Casual joiner room and team it plays in (P1b) */
  brk?: { mo: RkMoment; idle: number };
  jr?: { room: string; team: 1 | 2 };
  /* accept carries over (RANKED_CARRY_LIVE): World's time of this member's last Ready (or Join) press in a check that
     did not start; kept in the row, so a reload or a World restart keeps it; gone with the entry (leaving, a miss) and
     when a match they are in starts */
  acc?: number;
}
/* (kind: the ranked game, absent: Capture) */
/* (bots: bot seats a side, fair matches: the matcher's shape, kept to the room) */
/* (seed: the split's tie-break seed, fair matches: shared/rankedForm.ts splitSeed, kept with the check and its group) */
/* (the pre-game lobby, RANKED_LOBBY_LIVE, only when on: lobby 1; at: when it opened; maps: the vote's maps (map stays ''
   until the vote picks one when the vote closes, just before the room is made: from then on no vote counts); votes:
   each one's map by user id (memory only: never in the saved row, saveCheck); goAt: when it goes, once everyone joined
   and voted. Who is who for its chat is memory only too (People): a restart calls the lobby off and reads none of it) */
/* (auto: lobby members World counted as joined from a Casual game, the ranked pull; memory only, never in the row) */
interface Check { id: string; users: number[]; ready: number[]; ends: number; region: string; side: number; teams: [number[], number[]]; split: string; map: string; game: number; group?: string; kind?: RankedFamily; bots?: number; seed?: number; lobby?: 1; at?: number; maps?: string[]; votes?: Record<string, string>; goAt?: number; auto?: number[]; q?: Rq; nets?: string[]; carry?: number[]; carryTo?: number }
/* (nets: the ranked queue's refill, memory only, never in the row: the network of everyone who did not accept this check
   so far, so a freed seat never goes to a housemate of any of them round 2 C5b) */
/* (q: the ranked queue's replacements, shared/rankedQueue.ts, only when on: t0, when the check first went out; rep,
   replacements made; nu, the people invited as replacements still to answer) */
interface Rq { t0: number; rep: number; nu?: number[] }
/* a member a ranked match pulled out of a Casual game at its go, memory only: when, their shown name, in overtime, and
   the pool's sub ticket (P1b) */
interface Pull { at: number; name?: string; ot?: true; sub?: string }
/* a lobby's people, memory only (never stored): names: each one's shown name; accts: account names (the page hides a
   line from someone the viewer blocks or ignores at once, as a game does); kids: under-13 accounts (quick chat only, no
   text sent to them); hide: [viewer, sender] pairs whose lines the viewer never gets (a block either way, the viewer's
   ignore); mute: that read failed, so no chat in this lobby */
interface People { names?: Record<string, string>; accts?: Record<string, string>; kids?: number[]; hide?: [number, number][]; mute?: 1 }
/* a lobby's chat (memory only, gone with the check or a restart): the last RANKED_LOBBY.chatKeep lines; each sender's
   recent send times, for the burst limit */
interface Talk { seq: number; lines: { id: number; u: number; text?: string; q?: string; at: number }[]; times: Map<number, number[]> }
/* (maps: a lobby's three maps, the same ones again) */
interface Redo { at: number; region: string; kind: RankedFamily; side: number; bots: number; map: string; teams: [number[], number[]]; split: string; maps?: string[] }
const redoKey = (users: readonly number[]) => [...users].sort((a, b) => a - b).join('.');
/* (out: taken off for idling or not coming, for a substitute in `subs`; want: still needing a substitute; nets: every
   network that has played in it) */
/* (bots: bot seats a side when it was made; joins: who came in during the game, a substitute or, bot, a person for a
   bot's seat, and when World seated them; nb: each person's network hash; outSide: the side of each one taken off) */
/* (botLevel: the bots' level, fair matches, from the people's average rating when the room was made) */
interface Group { id: string; users: number[]; teams: [number[], number[]]; split: string; side: number; region: string; room: string; match: string; map: string; game: number; made: number; came: number[]; out: number[]; subs: number[]; want: number[]; nets: string[]; asked: number[]; bots?: number; joins?: Join[]; nb?: Record<string, string>; outSide?: Record<string, 1 | 2>; kind?: RankedFamily; mu?: Matchup; botLevel?: BotLevel; seed?: number }
interface Join { u: number; at: number; bot?: true; sought?: true }
/* a seat offered to a line member: `for` is the player it replaces (0, bot: a bot's seat, one person at a time) */
interface Offer { id: string; gid: string; room: string; side: 1 | 2; for: number; to: number; ends: number; bot?: true }
interface Lock { until: number; why: RankedWhy; dodges: number[]; leaves: number[] }
interface Meas { line: number; r: Map<number, number>; w: number[]; hold: number; next: 0 | 1; dec: number; out: number }

const HOUR = 3600_000, DAY = 864e5;
/* the ranked games a member waits for (absent: Capture alone) */
const wantsGame = (m: { g?: RankedFamily[] }, kind: RankedFamily) => (m.g ? m.g.includes(kind) : kind === 'capture');
/* (a match of `kind` with `side` people a side is one this member accepts: a game they wait for and, in Capture, a size
   they accept, a 1 v 1 or a team game (Match sizes); Eggball and Duel have no size choice) */
const accepts = (m: { sizes?: RankedSizes; g?: RankedFamily[] } | undefined, kind: RankedFamily, side: number) =>
  (!m || wantsGame(m, kind)) && (kind !== 'capture' || (side === 1 ? takesOne(m?.sizes) : takesTeam(m?.sizes)));
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const rid = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
/* a network's hash for the ranked tables (FNV-1a, 32 bits): the address itself is never stored with a match */
function netHash(net: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < net.length; i++) h = Math.imul(h ^ net.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/* the maps for a side size: Duel maps for 1 v 1, else the Capture rotation (both flag kinds). Eggball: the Eggball
   rotation's maps that fit `side` a side (their spawn tiles a side, at least 4: server-rs eggline.rs egg_fits); Duel:
   the Duel map. */
function rankedMaps(side: number, kind: RankedFamily = 'capture'): string[] {
  if (kind === 'duel') return rotationFor('duel').filter((id) => BUILTIN_BY_ID[id]);
  if (kind === 'egg') return rotationFor('egg').filter((id) => BUILTIN_BY_ID[id] && eggFits(BUILTIN_BY_ID[id]) >= side);
  const ids = side === 1 ? rotationFor('duel') : [...new Set([...rotationFor('ctf'), ...rotationFor('nf')])];
  return ids.filter((id) => BUILTIN_BY_ID[id]);
}
/* server-rs eggline.rs egg_fits: spawn areas fit 6 a side, else the side with fewer spawn tiles, never under 4 */
function eggFits(def: MapDef): number {
  if ((def as { spawnZones?: unknown[] }).spawnZones?.length) return 6;
  let r = 0, b = 0;
  for (const row of def.tiles) for (const c of row) { if (c === 'r') r++; else if (c === 'b') b++; }
  return Math.max(4, Math.min(r, b));
}
/* Fair matches (shared/rankedFair.ts): the maps a ranked game of `side` a side (as played, bots included) may play:
   Capture's team games from the season's pool, a 1 v 1 from the Duel maps, Eggball and Duel from their own; each only
   at a size the map allows (rankedSizeOk: untagged 4 v 4 and up, tagged only its sizes) */
function rankedFairMaps(side: number, kind: RankedFamily, season: number): string[] {
  const from = kind === 'capture' && side > 1 ? rankedPool(season).maps.map((m) => m.id).filter((id) => BUILTIN_BY_ID[id]) : rankedMaps(side, kind);
  return from.filter((id) => rankedSizeOk(id, side));
}
const kindOf = (x: { kind?: RankedFamily }): RankedFamily => x.kind ?? 'capture';
/* a ranked game other than Capture: its key in the memory maps kept by region (Capture's keys stay the bare region) */
const kr = (kind: RankedFamily, r: string) => (kind === 'capture' ? r : `${kind}:${r}`);

export class RankedLine {
  readonly live: boolean;
  /* fair matches and their bot seats (shared/rankedFair.ts RANKED_FAIR_LIVE, RANKED_BOT_SEATS; tests pass either) */
  readonly fair: boolean;
  readonly botSeats: boolean;
  /* the pre-game lobby (shared/ranked.ts RANKED_LOBBY_LIVE; tests pass it): off, the ready check as before */
  readonly lobby: boolean;
  /* the ranked pull from Casual (shared/rankedBreak.ts RANKED_BREAK_LIVE; tests pass it): off, a Join press as before */
  readonly brk: boolean;
  /* accept carries over (shared/ranked.ts RANKED_CARRY_LIVE; tests pass it): off, everyone is asked again */
  readonly carryOn: boolean;
  /* (members whose turn-down right now costs no lock: a carried Ready backed out of inside RANKED_CARRY.cancelMs) */
  private carryFree = new Set<number>();
  /* the ranked queue (shared/rankedQueue.ts RANKED_QUEUE_LIVE; tests pass it; fair matches only): off, as before */
  readonly queue: boolean;
  /* each line member's hold (until when, World's clock) from the last tick, memory only */
  private holdOf = new Map<number, number>();
  /* the ranked queue's cap per person (blocking item 3): the first moment a hold took each line member, kept while they
     stay in line (the list dropping below a match, others leaving or joining, a seat offer change nothing), dropped
     when they leave the line or play; -Infinity: in line when this World started (never held: a restart cannot start
     a hold again). Memory only, at most one entry a member */
  private held0 = new Map<number, number>();
  /* the measurement's hold (logEnd's `hold`): per game, the people the last pass held, until when, and since when they
     have been held in an unbroken run of passes. A match formed from people the last pass held logs min(now, until) -
     since; one formed with nobody held last pass logs 0, whatever held0 says. Memory only,
     replaced every pass */
  private holdRun = new Map<RankedFamily, Map<number, { until: number; since: number }>>();
  /* when this World first saw each ranked game's room at its end screen, by group id, when the room's report does not
     say (rankedQueue.ts backAt); memory only, one entry a running group */
  private endSeen = new Map<string, number>();
  /* each running group's members pulled out of a Casual game, by group id (memory only) */
  private pulls = new Map<string, Map<number, Pull>>();
  /* its chat team only (shared/ranked.ts RANKED_TEAMCHAT_LIVE; tests pass it): off, team quick lines to the team only */
  readonly teamChat: boolean;
  /* the checks whose ranked room World is making now (go awaits createRoom), by id: a decline or leave for one waits
     for it to settle first */
  private going = new Map<string, Promise<void>>();
  /* each open lobby's chat and people, by check id (memory only) */
  private talk = new Map<string, Talk>();
  private people = new Map<string, People>();
  /* the ranked games that form (Capture first, then Duel, then Eggball: the order a player in several lines is taken) */
  readonly games: RankedFamily[];
  private loaded = false;
  private members = new Map<number, Member>();
  private checks = new Map<string, Check>();
  private groups = new Map<string, Group>();
  private byRoom = new Map<string, string>();
  private locks = new Map<number, Lock>();
  private offers = new Map<string, Offer>();
  private lastTick = 0;
  private busyUntil = 0;
  private ticking = false;
  /* gather windows by region (memory: a restart opens them again) and when the first ends */
  private gather: Record<string, Gather> = {};
  /* Eggball's and Duel's, by game */
  private gatherK: Partial<Record<RankedFamily, Record<string, Gather>>> = {};
  private gatherUntil: number | null = null;
  /* accepted a ready check or a seat from inside a casual game: when (key x:<u>), so its record excuses the leave */
  private excused = new Map<number, number>();
  private reach = new Map<string, string[]>();
  private formedAt: Record<string, { at: number; wait: number }[]> = {};
  private sum: { at: number; v: Record<string, RankedSummary> } | null = null;
  private sumK: Partial<Record<RankedFamily, { at: number; v: Record<string, RankedSummary> }>> = {};
  /* when each person's last ranked game ended (its record), memory only, kept RANKED.restMs: the break's start, also
     for someone who left the line during that game and joins again */
  private played = new Map<number, number>();
  /* fair matches' checks that did not go, by their people (Redo) */
  private redo = new Map<string, Redo>();
  /* counters for the simulation and ops */
  readonly stats = { formed: 0, checks: 0, rooms: 0, recorded: 0, reads: 0, writes: 0 };
  /* the ranked queue's measurement (shared/rankedQueueLog.ts), by check id, memory only until the check ends (logEnd
     writes its row): waiting in the region and each one's wait when it formed, the ratings it formed with (and of
     each refill), the hold, presses of Not now or leaving, and everyone out of it so far. Its row needs no read */
  private meas = new Map<string, Meas>();

  /* the clock the routes read (tests pin it; the season and the idle cut follow it) */
  private clock: () => number;
  /* the season chart and past seasons on the page's and the profile's reads (shared/rankedSeasonLive.ts) */
  private seasonChart: boolean;

  constructor(private db: Db, private hooks: RankedHooks, opts: { live?: boolean; now?: () => number; egg?: boolean; duel?: boolean; fair?: boolean; botSeats?: boolean; seasonChart?: boolean; carry?: boolean; lobby?: boolean; teamChat?: boolean; brk?: boolean; queue?: boolean } = {}) {
    this.live = opts.live ?? RANKED_LIVE;
    this.lobby = opts.lobby ?? RANKED_LOBBY_LIVE;
    this.brk = this.lobby && (opts.brk ?? rankedBreakOn());
    this.carryOn = opts.carry ?? false;
    this.teamChat = opts.teamChat ?? RANKED_TEAMCHAT_LIVE;
    this.seasonChart = opts.seasonChart ?? RANKED_SEASON_LIVE;
    this.fair = opts.fair ?? RANKED_FAIR_LIVE;
    this.botSeats = opts.botSeats ?? RANKED_BOT_SEATS;
    this.queue = this.fair && (opts.queue ?? false);
    this.games = ['capture', ...((opts.duel ?? false) ? ['duel' as const] : []), ...((opts.egg ?? false) ? ['egg' as const] : [])];
    this.clock = opts.now ?? Date.now;
  }

  /* ---------- storage ---------- */
  private save(k: string, v: unknown) {
    this.stats.writes++;
    this.db.sql.run('INSERT INTO ranked_line_state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
  }
  private drop(k: string) {
    this.stats.writes++;
    this.db.sql.run('DELETE FROM ranked_line_state WHERE k = ?', k);
  }
  /* a check's row: everything a restart reads back; a lobby's votes stay in memory (a restart calls it off) */
  private saveCheck(c: Check) {
    const { votes: _v, auto: _a, nets: _n, ...row } = c;
    this.save(`c:${c.id}`, row);
  }
  private saveMember(m: Member) {
    this.save(`m:${m.u}`, { u: m.u, r: m.r, net: m.net, joined: m.joined, regions: m.regions, pings: m.pings, where: m.where, note: m.note, ...(m.rest ? { rest: m.rest } : {}), ...(m.acc ? { acc: m.acc } : {}), ...(m.sizes && m.sizes !== 'team' ? { sizes: m.sizes } : {}), ...(m.g ? { g: m.g } : {}) });
  }
  /* the ranked games a member waits for */
  private wants(m: Member, kind: RankedFamily): boolean {
    return wantsGame(m, kind);
  }
  private on(kind: RankedFamily) {
    return this.games.includes(kind);
  }
  /* World started: everything back from the table; open ready checks are called off with no lock */
  private ensure(now: number) {
    if (this.loaded) return;
    this.loaded = true;
    const sql = this.db.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS ranked_line_state (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    rqLogEnsure(sql);
    this.stats.reads++;
    const cut: Check[] = [];
    for (const row of sql.all<{ k: string; v: string }>('SELECT k, v FROM ranked_line_state')) {
      const v = JSON.parse(row.v);
      if (row.k.startsWith('m:')) {
        /* (a game switched off since: out of that line; waiting for no game that is on: out of line, no lock) */
        if (Array.isArray(v.g)) {
          v.g = (v.g as unknown[]).filter((k): k is RankedFamily => isRankedFamily(k) && this.on(k));
          if (!v.g.length) {
            this.drop(row.k);
            continue;
          }
          if (v.g.length === 1 && v.g[0] === 'capture') delete v.g;
        }
        this.members.set(v.u, { ...v, seen: now, state: null });
        if (this.queue) this.held0.set(v.u, -Infinity);
      }
      else if (row.k.startsWith('c:')) cut.push(v);
      else if (row.k.startsWith('g:')) {
        this.groups.set(v.id, v);
        this.byRoom.set(v.room, v.id);
      } else if (row.k.startsWith('l:')) this.locks.set(Number(row.k.slice(2)), v);
      else if (row.k.startsWith('o:')) this.offers.set(v.id, v);
      else if (row.k.startsWith('x:')) this.excused.set(Number(row.k.slice(2)), v);
    }
    for (const o of this.offers.values()) { const m = this.members.get(o.to); if (m) m.offer = o.id; }
    for (const g of this.groups.values()) for (const u of g.users) { const m = this.members.get(u); if (m) m.group = g.id; }
    for (const c of cut) {
      this.drop(`c:${c.id}`);
      this.logEnd(c, now, 'restart', 0);
      /* a back-to-back check's group goes back to the line with it */
      const g = c.group ? this.groups.get(c.group) : undefined;
      if (g) this.endGroup(g, now, 'restart', false);
      for (const u of c.users) {
        const m = this.members.get(u);
        if (!m) continue;
        m.note = 'restart';
        this.saveMember(m);
      }
    }
  }

  /* ---------- what a player sees ---------- */
  private lock(u: number, now: number): Lock | null {
    const l = this.locks.get(u);
    return l && l.until > now ? l : null;
  }
  status(u: number, now = Date.now()): RankedStatus {
    this.ensure(now);
    const m = this.members.get(u);
    if (!m) {
      const l = this.lock(u, now);
      return l ? { s: 'out', lock: l.until, why: l.why } : { s: 'out' };
    }
    const c = m.check ? this.checks.get(m.check) : undefined;
    if (c) {
      /* (bots: the bot seats a side the match will play with, the rule go() seats them by; flag: a flag map's kind) */
      const bots = this.botsOf(c);
      const mode = BUILTIN_BY_ID[c.map]?.mode;
      return { s: 'check', id: c.id, ends: c.ends, side: c.side, map: BUILTIN_BY_ID[c.map]?.name ?? c.map, ready: c.ready.length, of: c.users.length, me: c.ready.includes(u), game: c.game, at: m.joined, made: c.at ?? c.ends - RANKED.readyMs, ...(c.kind ? { kind: c.kind } : {}), ...(bots ? { bots } : {}), ...(mode === 'ctf' || mode === 'nf' ? { flag: mode } : {}), ...(c.lobby ? { lobby: this.lobbyView(c, u, bots) } : {}), ...(c.q ? { rq: { rep: c.q.rep, ...(c.q.nu?.includes(u) ? { nu: true as const } : {}) } } : {}), ...(c.carry?.includes(u) && now < (c.carryTo ?? 0) ? { carry: c.carryTo } : {}) };
    }
    const o = m.offer ? this.offers.get(m.offer) : undefined;
    if (o) {
      const og = this.groups.get(o.gid);
      return { s: 'sub', id: o.id, room: o.room, side: o.side, ends: o.ends, game: og?.game ?? 1, ...(o.bot ? { bot: true as const } : {}), ...(og?.kind ? { kind: og.kind } : {}) };
    }
    const g = m.group ? this.groups.get(m.group) : undefined;
    if (g) {
      const side = g.teams[0].includes(u) ? 1 : 2;
      /* someone on this side is coming in (seated by World, not in the room yet) */
      const join = (g.joins ?? []).some((j) => j.u !== u && g.teams[side - 1].includes(j.u) && !g.came.includes(j.u) && now - j.at < RANKED.arriveMs);
      return { s: 'play', room: g.room, side, game: g.game, ...(join ? { join: true as const } : {}), ...(g.kind ? { kind: g.kind } : {}), ...(this.brk ? this.pullView(g, u, now) : {}) };
    }
    const note = m.note;
    m.note = undefined;
    let n = 0;
    for (const x of this.members.values()) if (!x.group) n++;
    if (m.rest && m.rest <= now) m.rest = undefined;
    return { s: 'line', n, at: m.joined, ...(m.rest ? { rest: m.rest - now } : {}), ...(now - m.joined >= RANKED.openAfterMs ? { wide: true as const } : {}), ...(note ? { note } : {}), ...(this.alone(m) ? { alone: true as const } : {}), sz: m.sizes ?? 'team', ...(m.g ? { g: m.g } : {}), ...(this.queue && (this.holdOf.get(u) ?? 0) > now ? { hold: this.holdOf.get(u)! } : {}) };
  }

  /* A lobby as member `u` sees it (shared/ranked.ts RankedLobby): both teams (a name once that one joined, and your own
     always; bot seats as bots), the maps with their votes, your vote, the chat lines you may see, when it goes. Memory
     only. Lines: none from someone you block or ignore or who blocks you; to an under-13 account only quick chat; your
     own team's only (teamChat; off: a team quick line only to its team). Nobody else ever gets a lobby's lines: only
     its members have a lobby in their status. */
  private lobbyView(c: Check, u: number, bots: number): RankedLobby {
    const P = this.people.get(c.id) ?? {};
    const you: 1 | 2 = c.teams[0].includes(u) ? 1 : 2;
    const seat = (id: number) => {
      const joined = c.ready.includes(id);
      const name = P.names?.[id];
      return { in: joined, ...((joined || id === u) && name ? { name } : {}), ...(id === u ? { me: true as const } : {}) };
    };
    const teams = c.teams.map((t) => [...t.map(seat), ...Array.from({ length: bots }, () => ({ in: true, bot: true as const }))]) as RankedLobby['teams'];
    const votes = c.votes ?? {};
    const maps = (c.maps ?? []).map((id) => {
      const mode = BUILTIN_BY_ID[id]?.mode;
      return { id, name: BUILTIN_BY_ID[id]?.name ?? id, n: Object.values(votes).filter((v) => v === id).length, ...(mode === 'ctf' || mode === 'nf' ? { flag: mode } : {}) };
    });
    const kid = !!P.kids?.includes(u);
    const hidden = new Set((P.hide ?? []).filter(([a]) => a === u).map(([, b]) => b));
    const sideOf = (id: number): 1 | 2 => (c.teams[0].includes(id) ? 1 : 2);
    const chat: LobbyLine[] = [];
    for (const l of this.talk.get(c.id)?.lines ?? []) {
      if (l.u !== u && hidden.has(l.u)) continue;
      if (l.text !== undefined && kid) continue;
      if (this.teamChat && sideOf(l.u) !== you) continue;
      const p = l.q ? quickPhrase(l.q) : null;
      if (p && isTeamPhrase(p) && sideOf(l.u) !== you) continue;
      chat.push({ id: l.id, name: P.names?.[l.u] ?? '', ...(P.accts?.[l.u] ? { user: P.accts[l.u] } : {}), side: sideOf(l.u), ...(l.text !== undefined ? { text: l.text } : { q: l.q }), ...(l.u === u ? { me: true as const } : {}) });
    }
    /* (the ranked pull: who is in a Casual game's overtime, by name, so the lobby can say a sub is being found) */
    /* (only members who joined, as the seats name them, and never one the viewer hides) */
    const ot = this.brk ? c.users.filter((x) => c.ready.includes(x) && !hidden.has(x) && this.members.get(x)?.brk?.mo === 'ot').map((x) => P.names?.[x] ?? '').filter(Boolean) : [];
    return { maps, ...(votes[u] ? { vote: votes[u] } : {}), ...(c.map ? { pick: c.map } : {}), teams, you, chat, ...(c.goAt ? { go: c.goAt } : {}), ...(kid ? { kid: true as const } : {}), of: c.ends - (c.at ?? c.ends), ...(ot.length ? { ot } : {}), ...(c.auto?.includes(u) ? { auto: true as const } : {}) };
  }
  /* The ranked pull (shared/rankedBreak.ts) in a 'play' status. To a member pulled from a Casual game who has not come
     yet: whether the pool's sub is on the way (sub) or being looked for (look), P1b. To everyone in the match: who is
     still on their way from a Casual game (name, seconds since the go, overtime), up to capMs and 15 s more; after that
     the room's own rules for not coming apply. Memory only, O(group) */
  private pullView(g: Group, u: number, now: number): { pull?: { sub?: true; look?: true }; wait?: { name: string; s: number; ot?: true }[] } {
    const ps = this.pulls.get(g.id);
    if (!ps) return {};
    const out: { pull?: { sub?: true; look?: true }; wait?: { name: string; s: number; ot?: true }[] } = {};
    const me = ps.get(u);
    if (me && !g.came.includes(u)) out.pull = me.sub ? (this.hooks.subSent?.(me.sub, now) ? { sub: true } : { look: true }) : {};
    const wait = [...ps].filter(([x, p]) => x !== u && !g.came.includes(x) && p.name && now - p.at < RANKED_BREAK.capMs + 15_000).map(([, p]) => ({ name: p.name!, s: Math.max(0, Math.floor((now - p.at) / 1000)), ...(p.ot ? { ot: true as const } : {}) }));
    if (wait.length) out.wait = wait;
    return out;
  }

  /* nobody else in line and no open bot seat within this member's reach (every region they may play in, at the widened
     ping limit RANKED.pingOpenMs), from the last tick: O(regions) a call */
  private alone(m: Member): boolean {
    for (const kind of this.games) {
      if (!this.wants(m, kind)) continue;
      const c = this.cand(m, this.regionsFor(kind));
      for (const r of c.regions) {
        if ((c.ping[r] ?? Infinity) > RANKED.pingOpenMs) continue;
        if ((this.reach.get(kr(kind, r)) ?? []).some((n) => n !== m.net)) return false;
        for (const g of this.groups.values()) if (g.region === r && kindOf(g) === kind && this.seatFor(g, m)) return false;
      }
    }
    return true;
  }
  /* a running match's bot seat this member could be offered (or is being offered) now */
  private seatFor(g: Group, m: Member): boolean {
    return !!g.bots && accepts(m, kindOf(g), 2) && !g.asked.includes(m.u) && !g.nets.includes(m.net) && (this.botOpen(g, 0) > 0 || this.botOpen(g, 1) > 0) && g.made + RANKED.botSeatUntilMs > this.lastTick;
  }

  /* The public summary by region (WaitView.rs, shared/ranked.ts RankedSummary), worked out at most every
     RANKED.summaryMs from what World holds in memory: no reads, no writes. Cost: O(members x regions) once per 5 s. */
  isMember(userId: number): boolean {
    return this.members.has(userId);
  }
  summary(now = Date.now()): Record<string, RankedSummary> | null {
    if (!this.live) return null;
    this.ensure(now);
    if (this.sum && now - this.sum.at < RANKED.summaryMs) return this.sum.v;
    const v = this.sumFor('capture', now);
    this.sum = { at: now, v };
    return v;
  }
  /* Eggball's and Duel's summaries (WaitView.rsg), the same fields by region, only for the games that are on: null when
     none is (Capture's own stays WaitView.rs, unchanged) */
  summaryGames(now = Date.now()): Partial<Record<RankedFamily, Record<string, RankedSummary>>> | null {
    if (!this.live || this.games.length < 2) return null;
    this.ensure(now);
    const out: Partial<Record<RankedFamily, Record<string, RankedSummary>>> = {};
    for (const kind of this.games) {
      if (kind === 'capture') continue;
      const was = this.sumK[kind];
      if (was && now - was.at < RANKED.summaryMs) out[kind] = was.v;
      else this.sumK[kind] = { at: now, v: (out[kind] = this.sumFor(kind, now)) };
    }
    return out;
  }
  private sumFor(kind: RankedFamily, now: number): Record<string, RankedSummary> {
    const all = this.regionsFor(kind);
    const line: Cand[] = [];
    for (const m of this.members.values()) if (!m.check && !m.group && !m.offer && m.state !== null && this.wants(m, kind)) line.push(this.cand(m, all));
    const v: Record<string, RankedSummary> = {};
    for (const r of all) {
      const fit = line.filter((c) => fitsRanked(c, r, now));
      const nets = new Set(fit.map((c) => c.net));
      const free = fit.filter((c) => !((c.rest ?? 0) > now));
      const bots = !!this.hooks.rankedBots?.(r);
      let form: Pick<RankedSummary, 'size' | 'next' | 'more' | 'one' | 'both' | 'fill' | 'of'>, need: number;
      if (this.fair) {
        /* (fair matches: the same fields by fairShape, bot seats only where this World seats them) */
        const fo = this.fairOpts(kind);
        const fb = fo.bots(r);
        if (kind === 'capture') {
          const p = new Set(free.filter((c) => takesTeam(c.sizes)).map((c) => c.net)).size, d = new Set(free.filter((c) => takesOne(c.sizes)).map((c) => c.net)).size;
          form = { ...fairNext(p, fb, 'team', d, fo.small, fo.one), one: fairNext(p, fb, 'one', d, fo.small, fo.one), both: fairNext(p, fb, 'both', d, fo.small, fo.one) };
          if (p < 2 * RANKED_FAIR.minSide) {
            const team = free.filter((c) => takesTeam(c.sizes));
            const left = team.length ? Math.min(...team.map((c) => c.joined)) + RANKED_FAIR.botAfterMs - now : 0;
            const fill = Math.max(0, Math.ceil(left / 1000));
            const honest = (x: FairNext): FairNext => (x.size >= 2 ? (fill > 0 ? { size: 0, next: 0, more: 0, fill } : { ...x, fill: 0 }) : x);
            if (fb) form = { ...honest(form as FairNext), one: form.one, both: honest(form.both as FairNext) };
            else if (!fo.small.length) form = { ...form, of: 2 * RANKED_FAIR.minSide, both: { ...(form.both as FairNext), of: 2 * RANKED_FAIR.minSide } };
          }
          const t = fairNext(new Set(fit.filter((c) => takesTeam(c.sizes)).map((c) => c.net)).size, fb, 'team', 0, fo.small, false);
          const oneNets = new Set(fit.filter((c) => takesOne(c.sizes)).map((c) => c.net)).size;
          need = t.size || (fo.one && oneNets >= 2) ? 0 : fo.one ? Math.min(2 - oneNets, t.more || Infinity) : t.more;
        } else {
          form = fairNextOf(new Set(free.map((c) => c.net)).size, fb, RANKED_RULES[kind], fo.small);
          const t = fairNextOf(nets.size, fb, RANKED_RULES[kind], fo.small);
          need = t.size ? 0 : t.more;
        }
      } else if (kind === 'capture') {
        /* (the matcher's view: one per network, none on a break, by the sizes they accept: p team games, d a 1 v 1) */
        const p = new Set(free.filter((c) => takesTeam(c.sizes)).map((c) => c.net)).size, d = new Set(free.filter((c) => takesOne(c.sizes)).map((c) => c.net)).size;
        form = { ...rankedNext(p, bots, 'team'), one: rankedNext(p, bots, 'one', d), both: rankedNext(p, bots, 'both', d) };
        /* (0: some match can form now; else what a 1 v 1 needs among those who accept one) */
        const oneNets = new Set(fit.filter((c) => takesOne(c.sizes)).map((c) => c.net)).size;
        need = teamSide(new Set(fit.filter((c) => takesTeam(c.sizes)).map((c) => c.net)).size) || oneNets >= 2 ? 0 : 2 - oneNets;
      } else {
        /* (Eggball's and Duel's by their own size rule; Match sizes are Capture's) */
        form = rankedNextOf(new Set(free.map((c) => c.net)).size, bots, RANKED_RULES[kind]);
        need = Math.max(0, RANKED_RULES[kind].least - nets.size);
      }
      const seat = [...this.groups.values()].some((g) => g.region === r && kindOf(g) === kind && !!g.bots && now - g.made < RANKED.botSeatUntilMs && (this.botOpen(g, 0) > 0 || this.botOpen(g, 1) > 0));
      const fk = kr(kind, r);
      const formed = (this.formedAt[fk] ??= []).filter((x) => now - x.at < RANKED.waitWindowMs);
      this.formedAt[fk] = formed;
      const recent = formed.some((x) => now - x.at < RANKED.activeMs);
      const waits = formed.map((x) => x.wait).sort((a, b) => a - b);
      const wait = waits.length >= RANKED.waitSamples ? Math.round(waits[waits.length >> 1] / 5000) * 5 : undefined;
      v[r] = { state: recent || need === 0 ? 'active' : 'quiet', need, n: fit.length, ...form, ...(wait !== undefined ? { wait } : {}), ...(seat ? { seat: true as const } : {}) };
    }
    return v;
  }

  /* why this account can't join, or null (signed in, account age, finished games: the cup rule); `need`: how far along
     it is, for the page's explainer (ui/rankedPanel.tsx: "7 of 10 games"; the games read is the same capped one) */
  private whyNot(user: UserRow, now: number): { why: string; need: RankedNeed } | null {
    if (now - user.created < RANKED_GATE.minAccountMs) return { why: `Ranked opens when your account is ${Math.round(RANKED_GATE.minAccountMs / DAY)} days old.`, need: { k: 'age', ms: now - user.created } };
    this.stats.reads++;
    const games = this.db.sql.get<{ n: number }>('SELECT COUNT(*) n FROM (SELECT 1 FROM game_players WHERE user_id = ? LIMIT ?)', user.id, RANKED_GATE.minGames)?.n ?? 0;
    return games < RANKED_GATE.minGames ? { why: `Ranked opens after ${RANKED_GATE.minGames} games.`, need: { k: 'games', n: games } } : null;
  }

  /* (games: the ranked games to wait for, "capture,duel"; absent: Capture alone, as before. Rating per game, so a
     member's `r` is Capture's: each game's own pass reads its rating, rankedLine.ts candFor. sizes: Capture's match
     sizes) */
  async join(user: UserRow, o: { regions?: string | null; pings?: string | null; state?: unknown; sizes?: unknown; games?: string | null }, where: Where, ip: string, now = Date.now()): Promise<{ error?: string; need?: RankedNeed; rk: RankedStatus }> {
    this.ensure(now);
    const games = o.games != null ? parseRankedGames(o.games, this.games) : undefined;
    if (games === null) return { error: 'That ranked game is not open.', rk: this.status(user.id, now) };
    const why = this.whyNot(user, now);
    if (why) return { error: why.why, need: why.need, rk: this.status(user.id, now) };
    const l = this.lock(user.id, now);
    if (l) return { error: `Back in line in ${Math.ceil((l.until - now) / 60_000)} min.`, rk: this.status(user.id, now) };
    const regions = parseRegionSet(o.regions ?? null);
    const pings = parsePings(o.pings ?? null);
    /* (Match sizes: said, or kept from the entry; a new entry that says nothing: team games only) */
    const sizes = parseRankedSizes(o.sizes);
    let m = this.members.get(user.id);
    const g = games && !(games.length === 1 && games[0] === 'capture') ? games : undefined;
    if (m) {
      if (sizes) m.sizes = sizes;
      m.regions = regions;
      m.pings = pings ?? m.pings;
      m.where = where;
      m.seen = now;
      if (games) m.g = g;
    } else {
      this.stats.reads++;
      m = { u: user.id, r: ratingOf(this.db.sql, user.id).r, net: networkOf(ip) || `u${user.id}`, joined: now, regions, pings, where, seen: now, state: null, ...(sizes && sizes !== 'team' ? { sizes } : {}), ...(g ? { g } : {}) };
      /* (back in line just after a ranked game: the rest of its break) */
      const end = this.played.get(user.id);
      if (end !== undefined && end + RANKED.restMs > now) m.rest = end + RANKED.restMs;
      this.members.set(user.id, m);
    }
    this.saveMember(m);
    m.state = isRankedState(o.state) ? o.state : (m.state ?? 'free');
    await this.tick(now, true);
    return { rk: this.status(user.id, now) };
  }

  async leave(u: number, now = Date.now()): Promise<RankedStatus> {
    this.ensure(now);
    /* (its room being made: settled first, then this leave is a ranked game's leave or a plain one) */
    const pend = this.going.get(this.members.get(u)?.check ?? '');
    if (pend) await pend.catch(() => {});
    const m = this.members.get(u);
    if (!m) return this.status(u, now);
    const c = m.check ? this.checks.get(m.check) : undefined;
    /* leaving during a ready check turns it down */
    if (c) {
      this.declined(c);
      await this.turnDown(c, u, now);
      await this.tick(now, true);
      return this.status(u, now);
    }
    const o = m.offer ? this.offers.get(m.offer) : undefined;
    this.members.delete(u);
    for (const run of this.holdRun.values()) run.delete(u);
    /* (an open seat offer goes to the next one) */
    if (o) this.endOffer(o, now);
    /* in a ranked game: out of line once it ends (no next game together) */
    this.drop(`m:${u}`);
    return this.status(u, now);
  }

  /* the poll (GET /api/wait?rk=<state>&rp=<pings>): memory only, no reads or writes; the line is checked at most every
     tickMs, and when a gather window ends */
  /* (b: the ranked pull's moment and idle time, and the Casual joiner room and team, from the page: shared/rankedBreak.ts) */
  async poll(u: number, state: unknown, pings: string | null, now = Date.now(), b?: { mo?: string | null; ia?: string | null; rr?: string | null; rt?: string | null }): Promise<RankedStatus> {
    this.ensure(now);
    const m = this.members.get(u);
    /* (heard from for the first time since a World restart: counted from now, the line checked at once) */
    let back = false;
    if (m) {
      m.seen = now;
      back = m.state === null && isRankedState(state);
      if (isRankedState(state)) m.state = state;
      const p = parsePings(pings);
      if (p) m.pings = p;
      if (this.brk) {
        m.brk = parseBreak(b?.mo, b?.ia) ?? undefined;
        const team = b?.rt === '1' ? 1 : b?.rt === '2' ? 2 : 0;
        m.jr = m.brk && team && typeof b?.rr === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(b.rr) ? { room: b.rr, team } : undefined;
        const c = m.check ? this.checks.get(m.check) : undefined;
        if (c) this.autoJoin(c, now);
      }
    }
    await this.tick(now, back);
    return this.status(u, now);
  }
  /* a real Ready or Join press: its time kept on the entry (one row write per press) */
  private accepted(u: number, now: number) {
    if (!this.carryOn) return;
    const m = this.members.get(u);
    if (!m) return;
    m.acc = now;
    this.saveMember(m);
  }
  /* a new check or a refill's invite: each member whose last press is within RANKED_CARRY.ms and whose page was heard
     from within seenMs counts as ready at once ("Match found", straight in). They may back out with no lock until
     carryTo (cancelMs); the check never goes before then. A carried Ready is not a press: it does not renew `acc` */
  private carryIn(c: Check, now: number) {
    if (now >= c.ends || (c.goAt && now >= c.goAt) || (c.lobby && c.map)) return;
    let any = false;
    for (const u of c.users) {
      const m = this.members.get(u);
      if (!m || c.ready.includes(u) || !carries(m.acc, m.seen, now)) continue;
      c.ready.push(u);
      (c.carry ??= []).push(u);
      any = true;
    }
    if (!any) return;
    c.carryTo = now + RANKED_CARRY.cancelMs;
    if (c.lobby) this.arm(c, now);
    this.saveCheck(c);
  }
  /* a carried member whose page went quiet (RANKED_BREAK.quietMs) by the go is not ready: the usual no-show (the dodge
     lock), so a closed tab is never sent into a ranked game on an old press */
  private carryQuiet(c: Check, now: number) {
    for (const u of c.carry ?? []) if (now - (this.members.get(u)?.seen ?? 0) > RANKED_BREAK.quietMs) c.ready = c.ready.filter((x) => x !== u);
  }
  /* a plain check everyone is ready for whose carry window is over: the tick runs then */
  private carryWaits(now: number): boolean {
    if (!this.carryOn) return false;
    for (const c of this.checks.values()) if (!c.lobby && c.carryTo !== undefined && now >= c.carryTo && now < c.ends && c.ready.length === c.users.length) return true;
    return false;
  }
  /* turning a check down (Not now, a decline, leaving the line): out of line, the dodge lock; a carried Ready backed
     out of before carryTo costs no lock. The seat is refilled or the check ends as before */
  private async turnDown(c: Check, u: number, now: number) {
    const free = !!c.carry?.includes(u) && now < (c.carryTo ?? 0);
    if (free) this.carryFree.add(u);
    try {
      if (!this.refill(c, [u], now)) await this.endCheck(c, now, [u], c.lobby ? 'nojoin' : 'back');
    } finally {
      this.carryFree.delete(u);
    }
  }

  /* The ranked pull's auto join (shared/rankedBreak.ts autoJoins): lobby members playing a Casual game with input in the
     last activeMs count as joined, as a Join press would (the vote and chat open to them), until the lobby goes. Never
     after its go time, once its map is fixed, or for a plain ready check. The leave from the Casual game is excused at
     the go (goNow), not here: a lobby that falls through excuses nothing */
  private autoJoin(c: Check, now: number) {
    if (!this.brk || !c.lobby || now >= c.ends || (c.goAt && now >= c.goAt) || c.map) return;
    let any = false;
    for (const u of c.users) {
      const m = this.members.get(u);
      if (!m || c.ready.includes(u) || now - m.seen > RANKED_BREAK.quietMs || !autoJoins(m.state, m.brk)) continue;
      c.ready.push(u);
      (c.auto ??= []).push(u);
      any = true;
    }
    if (!any) return;
    this.arm(c, now);
    this.saveCheck(c);
  }

  async ready(u: number, id: string, now = Date.now()): Promise<RankedStatus> {
    this.ensure(now);
    const o = this.offers.get(id);
    if (o && o.to === u && now < o.ends) {
      this.noteExcuse(u, now);
      if (!o.bot) this.takeSub(o, now);
      else this.takeBot(o, now);
      return this.status(u, now);
    }
    const c = this.checks.get(id);
    /* (the ranked pull: counted as joined from a Casual game, then pressed Join too: joined by the press, as anyone who
       pressed, so a quiet page at the go still plays) */
    if (c && now < c.ends && c.users.includes(u) && c.ready.includes(u) && c.auto?.includes(u)) this.pressed(c, u, now);
    if (c && now < c.ends && c.users.includes(u) && !c.ready.includes(u)) {
      this.noteExcuse(u, now);
      c.ready.push(u);
      this.accepted(u, now);
      /* (a lobby: everyone in does not go at once, the vote decides when: arm) */
      if (c.lobby) this.arm(c, now);
      this.saveCheck(c);
      if (c.ready.length === c.users.length && !c.lobby && now >= (c.carryTo ?? 0)) await this.go(c, now);
    }
    await this.tick(now);
    return this.status(u, now);
  }

  /* (the ranked pull) an auto join's own press (Join or a vote): no longer an auto join, the casual leave excused at the
     press as for anyone who pressed */
  private pressed(c: Check, u: number, now: number) {
    this.noteExcuse(u, now);
    this.accepted(u, now);
    c.auto = c.auto!.filter((x) => x !== u);
    if (!c.auto.length) delete c.auto;
  }

  /* ---------- the pre-game lobby (shared/ranked.ts RANKED_LOBBY) ---------- */
  /* everyone joined and voted (a lobby of one map needs no votes): it goes RANKED_LOBBY.goMs from now, never after its
     end; set once, so a vote changed in those seconds still counts but never holds it */
  /* (the ranked pull: a member counted as joined from a Casual game has no vote to wait for, it abstains) */
  private arm(c: Check, now: number) {
    if (c.goAt || c.ready.length !== c.users.length) return;
    if ((c.maps?.length ?? 0) > 1 && !c.users.every((x) => c.votes?.[x] || c.auto?.includes(x) || c.carry?.includes(x))) return;
    c.goAt = Math.min(c.ends, Math.max(now + RANKED_LOBBY.goMs, c.carryTo ?? 0));
  }
  /* a lobby's time is up (its go time, or its end): anyone not joined out with the dodge lock and the rest first in
     line ('nojoin'); else the voted map and the room. Joined is joined: a page that went quiet after Join (closed,
     asleep, a blip) still plays, and the ranked game's own rules for not coming apply */
  private async lobbyDue(c: Check, now: number) {
    if (now < (c.goAt ?? c.ends)) return;
    /* (the ranked pull: an auto join whose page went quiet is not joined, today's rule for not joining: the site never
       sends a closed tab into a ranked game it joined it to) */
    for (const u of c.auto ?? []) if (now - (this.members.get(u)?.seen ?? 0) > RANKED_BREAK.quietMs) c.ready = c.ready.filter((x) => x !== u);
    this.carryQuiet(c, now);
    const gone = c.users.filter((u) => !c.ready.includes(u));
    if (gone.length) return this.refill(c, gone, now) ? undefined : this.endCheck(c, now, gone, 'nojoin');
    /* (the vote closes here: the map is fixed and shown, no vote or line counts after it; the chat and names stay
       for the card until the room is made) */
    c.map = this.voted(c);
    await this.go(c, now);
  }
  /* the vote's map, worked out once when the vote closes: the most votes; a tie (or no votes: all of them tied) by a
     draw made then, from the runtime's secure random numbers, which nothing a member is sent can foretell */
  private voted(c: Check): string {
    const maps = c.maps ?? [];
    const n = maps.map((id) => Object.values(c.votes ?? {}).filter((v) => v === id).length);
    const best = Math.max(0, ...n);
    const tied = maps.filter((_, i) => n[i] === best);
    return tied[tied.length > 1 ? this.draw(tied.length) : 0] ?? c.map;
  }
  /* a fair whole number under n from crypto.getRandomValues (tests may set their own) */
  private draw(n: number): number {
    const lim = Math.floor(0x1_0000_0000 / n) * n;
    const a = new Uint32Array(1);
    do crypto.getRandomValues(a); while (a[0] >= lim);
    return a[0] % n;
  }
  /* any lobby whose time is up (the tick runs then, not only every RANKED.tickMs): O(checks) */
  private lobbyWaits(now: number): boolean {
    if (!this.lobby) return false;
    for (const c of this.checks.values()) if (c.lobby && now >= (c.goAt ?? c.ends)) return true;
    return false;
  }
  /* a vote (POST /api/ranked/vote {id, map}): one each, changeable until the end; a vote before Join is a Join too.
     Votes live in memory (a restart calls the lobby off anyway): the row is written only when the vote joins */
  async vote(u: number, id: string, map: string, now = Date.now()): Promise<RankedStatus> {
    this.ensure(now);
    const c = this.checks.get(id);
    /* (closed at the go time, and once the map is fixed while the room is made: L2, L3) */
    if (c?.lobby && now < c.ends && !(c.goAt && now >= c.goAt) && !c.map && c.users.includes(u) && c.maps?.includes(map) && c.votes?.[u] !== map) {
      const join = !c.ready.includes(u);
      if (join) {
        this.noteExcuse(u, now);
        c.ready.push(u);
        this.accepted(u, now);
      } else if (c.auto?.includes(u)) this.pressed(c, u, now);
      (c.votes ??= {})[u] = map;
      this.arm(c, now);
      if (join) this.saveCheck(c);
    }
    await this.tick(now);
    return this.status(u, now);
  }
  /* a chat line (POST /api/ranked/chat {id, text} or {id, q}): the joined people of an open lobby only, by the room's
     chat rules (server-rs chat.rs): under 13, quick chat only; muted, refused; CHAT_BURST lines in CHAT_BURST_MS; no
     links from accounts under a day old; the same line again within REPEAT_MS dropped. Slurs are masked in each
     viewer's browser, as in a game. Memory only, never stored. */
  say(user: UserRow, id: string, b: { text?: unknown; q?: unknown }, now = Date.now()): { error?: string; rk: RankedStatus } {
    this.ensure(now);
    const u = user.id;
    const c = this.checks.get(id);
    const no = (error: string) => ({ error, rk: this.status(u, now) });
    if (!c?.lobby || now >= c.ends || c.goAt && now >= c.goAt || c.map || !c.users.includes(u)) return no('That lobby is over.');
    if (!c.ready.includes(u)) return no('Join to chat.');
    const P = this.people.get(c.id) ?? {};
    if (P.mute) return no('Chat is off for this match.');
    let text: string | undefined, q: string | undefined;
    if (typeof b.q === 'string') {
      if (!(LOBBY_QUICK as readonly string[]).includes(b.q) || !quickPhrase(b.q)) return no('Not a quick chat line.');
      q = b.q;
    } else {
      if (P.kids?.includes(u)) return no(KID_MSG.chat);
      text = String(b.text ?? '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '').replace(/\s+/g, ' ').trim().slice(0, RANKED_LOBBY.chatMax);
      if (!text) return no('Say something.');
    }
    if ((user.muted_until ?? 0) > now) return no(MUTED_MSG);
    const t: Talk = this.talk.get(c.id) ?? { seq: 0, lines: [], times: new Map() };
    this.talk.set(c.id, t);
    const times = (t.times.get(u) ?? []).filter((x) => now - x < CHAT_BURST_MS);
    if (times.length >= CHAT_BURST) return no('Slow down.');
    if (text !== undefined && now - user.created < LINK_AGE_MS && hasLink(text)) return no('New accounts can’t send links yet.');
    times.push(now);
    t.times.set(u, times);
    /* (the same line again soon: dropped, as in a game) */
    if (t.lines.some((l) => l.u === u && now - l.at < REPEAT_MS && (text !== undefined ? l.text === text : l.q === q))) return { rk: this.status(u, now) };
    t.lines.push({ id: ++t.seq, u, ...(text !== undefined ? { text } : { q }), at: now });
    if (t.lines.length > RANKED_LOBBY.chatKeep) t.lines.splice(0, t.lines.length - RANKED_LOBBY.chatKeep);
    return { rk: this.status(u, now) };
  }
  /* the people of a new lobby, in two reads: shown names and under-13 accounts; who hides whom (blocks both ways,
     ignores one way). A failed read: no names (seats show as joined or not) and no chat in that lobby */
  private lobbyPeople(users: readonly number[]): People {
    try {
      this.stats.reads += 2;
      const list = jsonList(users);
      const rows = this.db.sql.all<UserRow>(`SELECT * FROM users WHERE id IN ${IN_JSON}`, list);
      const names = Object.fromEntries(rows.map((r) => [r.id, (r.display_name || r.name) as string]));
      const accts = Object.fromEntries(rows.map((r) => [r.id, r.name]));
      const kids = rows.filter((r) => isKid(r)).map((r) => r.id);
      const hide: [number, number][] = [];
      for (const r of this.db.sql.all<{ a: number; b: number; k: number }>(
        `SELECT user_id a, blocked_id b, 1 k FROM blocks WHERE user_id IN ${IN_JSON} AND blocked_id IN ${IN_JSON} UNION ALL SELECT user_id a, ignored_id b, 0 k FROM ignores WHERE user_id IN ${IN_JSON} AND ignored_id IN ${IN_JSON}`, list, list, list, list)) {
        hide.push([r.a, r.b]);
        if (r.k) hide.push([r.b, r.a]);
      }
      return { names, accts, ...(kids.length ? { kids } : {}), ...(hide.length ? { hide } : {}) };
    } catch (e) {
      console.error('ranked lobby people', e);
      return { mute: 1 };
    }
  }
  /* the vote's maps: RANKED_LOBBY.maps of the pool this match may play, none played last by anyone in it while enough
     are left (the existing rule), in a random order */
  private pickMaps(side: number, kind: RankedFamily, users: readonly number[], now: number): string[] {
    const shuffle = (xs: string[]) => {
      for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; }
      return xs;
    };
    const pool = this.fair ? rankedFairMaps(side, kind, rankedSeasonNow(this.db, now)) : rankedMaps(side, kind);
    if (this.hooks.pickMap) {
      const first = this.hooks.pickMap(side, kind);
      return [first, ...shuffle(pool.filter((id) => id !== first))].slice(0, RANKED_LOBBY.maps);
    }
    const last = this.fair ? this.lastMaps(users) : new Set<string>();
    return [...shuffle(pool.filter((id) => !last.has(id))), ...shuffle(pool.filter((id) => last.has(id)))].slice(0, RANKED_LOBBY.maps);
  }

  async decline(u: number, id: string, now = Date.now()): Promise<RankedStatus> {
    this.ensure(now);
    const o = this.offers.get(id);
    if (o && o.to === u) {
      this.endOffer(o, now);
      return this.status(u, now);
    }
    /* (its room being made: settled first; made, this decline is too late and changes nothing) */
    const pend = this.going.get(id);
    if (pend) await pend.catch(() => {});
    const c = this.checks.get(id);
    if (c && c.users.includes(u)) {
      this.declined(c);
      await this.turnDown(c, u, now);
      await this.tick(now, true);
    }
    return this.status(u, now);
  }

  /* Ready now: the break ends early (a no-op otherwise; the line is checked only when one ended) */
  async restNow(u: number, now = Date.now()): Promise<RankedStatus> {
    this.ensure(now);
    const m = this.members.get(u);
    if (m?.rest) {
      const was = m.rest > now;
      m.rest = undefined;
      this.saveMember(m);
      if (was) await this.tick(now, true);
    }
    return this.status(u, now);
  }

  /* ---------- the line ---------- */
  private allRegions(): string[] {
    const box = this.hooks.regions?.() ?? [];
    return box.length ? REGIONS.filter((r) => box.includes(r)) : [...REGIONS];
  }
  /* the regions a ranked game forms in: Capture every one with a server; Eggball and Duel only where the servers name
     ranked-modes */
  private regionsFor(kind: RankedFamily): string[] {
    const all = this.allRegions();
    return kind === 'capture' || !this.hooks.modesIn ? all : all.filter((r) => this.hooks.modesIn!(r));
  }
  /* a member's rating in a game other than Capture (Member.r is Capture's): read once a game, kept in memory */
  private rk = new Map<string, number>();
  private ratingFor(m: Member, kind: RankedFamily): number {
    if (kind === 'capture') return m.r;
    const k = `${kind}:${m.u}`;
    let r = this.rk.get(k);
    if (r === undefined) {
      this.stats.reads++;
      r = ratingOf(this.db.sql, m.u, kind).r;
      this.rk.set(k, r);
    }
    return r;
  }
  /* a person's rating in `kind` (a member; anyone else: the start) */
  private rOf(u: number, kind: RankedFamily): number {
    const m = this.members.get(u);
    return m ? this.ratingFor(m, kind) : RANKED.start;
  }
  /* Fair matches' context for the matcher (shared/rankedForm.ts FairOpts): bot seats where RANKED_BOT_SEATS is on and the
     region's servers seat them; the team sizes under the minimum a map this game can play is tagged for; a 1 v 1 when
     a 1 v 1 map is tagged (Capture's Match sizes; Duel's maps are); the rating window on */
  private fairOpts(kind: RankedFamily): FairOpts {
    const tagged = new Set<number>();
    const ids = kind === 'capture' ? rankedPool(rankedSeasonNow(this.db, this.clock())).maps.map((m) => m.id) : rankedMaps(RANKED_RULES[kind].max, kind);
    for (const id of ids) for (const n of RANKED_MAP_SIZES[id] ?? []) if (n < RANKED_FAIR.minSide && (kind !== 'capture' || n >= 2)) tagged.add(n);
    const one = kind === 'capture' ? rankedFairMaps(1, 'capture', 0).length > 0 : kind === 'duel';
    return { bots: (r) => this.botSeats && RANKED_RULES[kind].bots && !!this.hooks.rankedBots?.(r), small: [...tagged].sort((a, b) => a - b), one, window: true };
  }
  /* bot seats a side for a ready check: fair matches, the matcher's shape (none when the region stopped seating bots:
     go() calls the match off then); else a 2 v 2 gets RANKED.botsAt2v2 where the servers seat bots */
  private botsOf(c: Check): number {
    if (this.fair) return c.bots ?? 0;
    return c.side === 2 && RANKED_RULES[kindOf(c)].bots && RANKED.botsAt2v2 > 0 && this.hooks.rankedBots?.(c.region) ? RANKED.botsAt2v2 : 0;
  }
  /* what the pending record keeps of the bot seats (fair matches): how many a side and their level */
  private botsRec(g: Group): { bots?: number; botLevel?: string } {
    return this.fair && g.bots ? { bots: g.bots, ...(g.botLevel ? { botLevel: g.botLevel } : {}) } : {};
  }
  private candFor(m: Member, all: readonly string[], kind: RankedFamily): Cand {
    const c = this.cand(m, all);
    return kind === 'capture' ? c : { ...c, r: this.ratingFor(m, kind) };
  }
  private cand(m: Member, all: readonly string[]): Cand {
    const ok = m.where.picked ? [m.where.region] : m.regions ?? all;
    const regions = all.filter((r) => ok.includes(r as Region));
    const ping: Record<string, number> = {};
    for (const r of regions) ping[r] = m.pings?.[r as Region] ?? estPing(m.where, r as Region);
    return { userId: m.u, r: m.r, net: m.net, joined: m.joined, regions, ping, ...(m.rest ? { rest: m.rest } : {}), ...(m.sizes ? { sizes: m.sizes } : {}) };
  }

  /* sweep, time out checks and games, form matches; `force`: a join or a check ended (a gather window's end forces too) */
  async tick(now = Date.now(), force = false) {
    this.ensure(now);
    if (!this.live || this.ticking || (!force && now - this.lastTick < RANKED.tickMs && !(this.gatherUntil !== null && now >= this.gatherUntil) && !this.lobbyWaits(now) && !this.carryWaits(now))) return;
    this.ticking = true;
    try {
      this.lastTick = now;
      for (const m of [...this.members.values()]) {
        if (!m.check && !m.group && now - m.seen > RANKED.goneMs) {
          this.members.delete(m.u);
          this.drop(`m:${m.u}`);
        }
      }
      for (const c of [...this.checks.values()]) {
        /* (one ended while an earlier one's room was being made: gone) */
        if (!this.checks.has(c.id)) continue;
        if (c.lobby) await this.lobbyDue(c, now);
        else if (c.carryTo !== undefined && now >= c.carryTo && now < c.ends && (this.carryQuiet(c, now), c.ready.length === c.users.length)) await this.go(c, now);
        else if (now >= c.ends && !this.refill(c, c.users.filter((u) => !c.ready.includes(u)), now)) await this.endCheck(c, now);
      }
      for (const o of [...this.offers.values()]) if (now >= o.ends) this.endOffer(o, now);
      for (const g of [...this.groups.values()]) {
        /* (no record this long after the room was made: back to the line, its pending record kept, so a late record
           is still rated; never while its room still reports its game under way, an overtime has no time limit, nor
           while World has just started and not heard from its rooms yet: casualLeft.ts roomNowOf 'unknown') */
        const rn = now - g.made > RANKED.matchMaxMs ? this.hooks.roomNow?.(g.room) : null;
        if (now - g.made > RANKED.matchMaxMs && !STARTED.has(rn?.phase ?? '') && rn?.phase !== ROOM_UNKNOWN) {
          this.endGroup(g, now, 'back', true);
          continue;
        }
        if (now >= g.made + RANKED.arriveMs && RANKED_RULES[kindOf(g)].subs) for (const u of g.users) if (!g.came.includes(u) && !g.asked.includes(u)) this.seekSub(g.room, u, now);
        /* (someone seated during the game who has not come in arriveMs: a substitute for them) */
        for (const j of g.joins ?? []) {
          if (j.sought || now < j.at + RANKED.arriveMs || g.came.includes(j.u) || !g.users.includes(j.u)) continue;
          j.sought = true;
          this.seekSub(g.room, j.u, now);
        }
        for (const u of g.want) if (![...this.offers.values()].some((x) => x.gid === g.id && x.for === u)) this.offerSub(g, u, now);
        if (g.bots && now - g.made < RANKED.botSeatUntilMs) this.offerBots(g, now);
      }
      for (const [u, at] of [...this.excused]) if (now - at > HOUR) this.unexcuse(u);
      for (const [u, at] of [...this.played]) if (now - at >= RANKED.restMs) this.played.delete(u);
      for (const [k, r] of [...this.redo]) if (now - r.at >= RANKED_FAIR.redoMs) this.redo.delete(k);
      for (const k of [...this.rk.keys()]) if (!this.members.has(Number(k.slice(k.indexOf(':') + 1)))) this.rk.delete(k);
      for (const [u, l] of [...this.locks]) {
        if (l.until <= now && !l.dodges.some((t) => now - t < HOUR) && !l.leaves.some((t) => now - t < DAY)) {
          this.locks.delete(u);
          this.drop(`l:${u}`);
        }
      }
      this.reach.clear();
      for (const kind of this.games) {
        const all = this.regionsFor(kind);
        for (const m of this.members.values()) {
          if (m.check || m.group || m.offer || !this.wants(m, kind)) continue;
          const c = this.cand(m, all);
          for (const r of c.regions) {
            if ((c.ping[r] ?? Infinity) > RANKED.pingOpenMs) continue;
            const nets = this.reach.get(kr(kind, r)) ?? [];
            if (nets.length < 2 && !nets.includes(m.net)) this.reach.set(kr(kind, r), [...nets, m.net]);
          }
        }
      }
      if (now < this.busyUntil) return;
      /* each game in turn, Capture first: everyone in that line, whatever they are doing (state unknown, after a World
         restart until their next poll: not yet), not already taken by a check this pass (one in several lines takes the
         first match that forms and is out of the others till it is over) */
      let until: number | null = null;
      if (this.queue) {
        this.holdOf.clear();
        for (const u of this.held0.keys()) if (!this.members.has(u) || this.members.get(u)!.group) this.held0.delete(u);
      }
      const lineOf = (kind: RankedFamily, all: readonly string[]) => {
        const line: Cand[] = [];
        for (const m of this.members.values()) if (!m.check && !m.group && !m.offer && m.state !== null && this.wants(m, kind)) line.push(this.candFor(m, all, kind));
        return line;
      };
      for (const [gi, kind] of this.games.entries()) {
        const all = this.regionsFor(kind);
        /* (the measurement: waiting in each region this pass, counted once a region a match formed in) */
        const waiting = new Map<string, number>();
        const line = lineOf(kind, all);
        const was = kind === 'capture' ? this.gather : this.gatherK[kind] ?? {};
        /* (the ranked queue: the games formed after this one this tick, each as its own pass will see it less whoever
           this pass forms, so the never-fewer check counts the whole tick: P2-X1) */
        const later = this.queue ? this.games.slice(gi + 1).map((k): LaterPass => { const ra = this.regionsFor(k); return { line: lineOf(k, ra), regions: ra, gather: k === 'capture' ? this.gather : this.gatherK[k] ?? {}, rule: RANKED_RULES[k], fair: this.fairOpts(k) }; }) : [];
        const out = this.fair ? formRanked(line, all, now, was, RANKED_RULES[kind], this.fairOpts(kind), this.queue ? { ...this.soonOf(kind, now), ...(later.length ? { later } : {}) } : undefined) : kind === 'capture' ? formRanked(line, all, now, was) : formRanked(line, all, now, was, RANKED_RULES[kind]);
        if (kind === 'capture') this.gather = out.gather;
        else this.gatherK[kind] = out.gather;
        if (out.waitUntil !== null) until = until === null ? out.waitUntil : Math.min(until, out.waitUntil);
        const last = this.queue ? this.holdRun.get(kind) : undefined;
        const run = new Map<number, { until: number; since: number }>();
        for (const h of out.holds ?? []) for (const u of h.users) {
          this.holdOf.set(u, Math.max(this.holdOf.get(u) ?? 0, h.until));
          if (!this.held0.has(u)) this.held0.set(u, now);
          run.set(u, { until: Math.max(run.get(u)?.until ?? 0, h.until), since: last?.get(u)?.since ?? now });
        }
        if (this.queue) {
          if (run.size) this.holdRun.set(kind, run);
          else this.holdRun.delete(kind);
        }
        for (const f of out.matches) {
          this.stats.formed++;
          /* (the summary's wait: the median of its people's time from joining the line to this ready check) */
          const w = f.teams.flat().map((c) => now - c.joined).sort((a, b) => a - b);
          (this.formedAt[kr(kind, f.region)] ??= []).push({ at: now, wait: w[w.length >> 1] });
          if (kind === 'capture') this.sum = null;
          else delete this.sumK[kind];
          const ck = this.startCheck(f.teams.map((t) => t.map((c) => c.userId)) as [number[], number[]], f.region, f.side, f.split, 1, now, undefined, kind, f.bots ?? 0, f.seed);
          let n = waiting.get(f.region);
          if (n === undefined) waiting.set(f.region, (n = line.filter((c) => fitsRanked(c, f.region, now)).length));
          this.formed(ck, f.teams.flat(), n, 0, now, last);
        }
      }
      this.gatherUntil = until;
    } finally {
      this.ticking = false;
    }
  }

  /* (users: fair matches never repeat the last ranked map any of them played: one key read each, ranked_mp_user; all
     of the pool excluded: any of it) */
  private pickMap(side: number, kind: RankedFamily, users: readonly number[] = [], now = Date.now()): string {
    if (this.hooks.pickMap) return this.hooks.pickMap(side, kind);
    if (this.fair) {
      const pool = rankedFairMaps(side, kind, rankedSeasonNow(this.db, now));
      const last = this.lastMaps(users);
      const fresh = pool.filter((id) => !last.has(id));
      const from = fresh.length ? fresh : pool;
      return from[Math.floor(Math.random() * from.length)] ?? '';
    }
    const pool = rankedMaps(side, kind);
    return pool[Math.floor(Math.random() * pool.length)] ?? '';
  }

  /* the last ranked map each of `users` played: one key read each */
  private lastMaps(users: readonly number[]): Set<string> {
    const last = new Set<string>();
    for (const u of users) {
      this.stats.reads++;
      const m = this.db.sql.get<{ map_id: string }>('SELECT m.map_id FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ? ORDER BY p.ended DESC LIMIT 1', u)?.map_id;
      if (m) last.add(m);
    }
    return last;
  }

  /* (bots: bot seats a side, fair matches) */
  private startCheck(teams: [number[], number[]], region: string, side: number, split: string, game: number, now: number, group?: string, kind: RankedFamily = 'capture', bots = 0, seed?: number): Check {
    /* (Eggball's map fits the side with its bot seats: 2 v 2 plays 3 v 3; fair: the side as played, bots included) */
    const seats = this.fair ? side + bots : kind === 'egg' && side === 2 ? side + RANKED.botsAt2v2 : side;
    /* (the same people as a fair check that did not go, within RANKED_FAIR.redoMs, in the same shape: its map and teams) */
    const r = this.fair && !group ? this.redo.get(redoKey([...teams[0], ...teams[1]])) : undefined;
    const again = r && now - r.at < RANKED_FAIR.redoMs && r.region === region && r.kind === kind && r.side === side && r.bots === bots ? r : undefined;
    if (again) {
      teams = [[...again.teams[0]], [...again.teams[1]]];
      split = again.split;
    }
    const users = [...teams[0], ...teams[1]];
    /* (a lobby: its own length, back to back shorter; no map yet, three to vote on, the same three for the same people
       again; who is who for its chat) */
    const lob = this.lobby;
    const c: Check = { id: rid('rc'), users, ready: [], ends: now + (lob ? (group ? RANKED_LOBBY.nextMs : RANKED_LOBBY.ms) : RANKED.readyMs), region, side, teams, split, map: lob ? '' : again?.map ?? this.pickMap(seats, kind, this.fair ? users : [], now), game, ...(group ? { group } : {}), ...(kind !== 'capture' ? { kind } : {}), ...(this.fair && bots ? { bots } : {}), ...(seed !== undefined ? { seed } : {}) };
    if (lob) {
      Object.assign(c, { lobby: 1, at: now, maps: again?.maps?.length ? again.maps : this.pickMaps(seats, kind, users, now), votes: {} });
      this.people.set(c.id, this.lobbyPeople(users));
    }
    this.checks.set(c.id, c);
    this.stats.checks++;
    for (const u of c.users) {
      const m = this.members.get(u);
      if (m) {
        m.check = c.id;
        m.note = undefined;
      }
    }
    this.saveCheck(c);
    if (this.brk) this.autoJoin(c, now);
    if (this.carryOn) this.carryIn(c, now);
    return c;
  }

  /* a check that won't go: those not ready (or `out`) leave the line, locked unless it was a back-to-back check (a
     group that stops after a game is not dodging); the rest are first in line again */
  /* (note: what the rest are told; a lobby someone did not join: 'nojoin') */
  /* (how: the measurement's word for it, shared/rankedQueueLog.ts: busy when no server could make the room) */
  private async endCheck(c: Check, now: number, out?: number[], note: RankedNote = 'back', how: RqHow = 'fell') {
    this.checks.delete(c.id);
    this.talk.delete(c.id);
    this.people.delete(c.id);
    /* (a lobby that fell through: its people are back in line now, so the public summary is worked out again on its next
       read, never "just you in line" beside "You are first in line") */
    if (c.lobby) {
      if (kindOf(c) === 'capture') this.sum = null;
      else delete this.sumK[kindOf(c)];
    }
    if (this.fair && !c.group && (c.map || c.maps?.length)) this.redo.set(redoKey(c.users), { at: now, region: c.region, kind: kindOf(c), side: c.side, bots: c.bots ?? 0, map: c.map, teams: c.teams, split: c.split, ...(c.maps ? { maps: c.maps } : {}) });
    this.drop(`c:${c.id}`);
    const gone = out ?? c.users.filter((u) => !c.ready.includes(u));
    this.logEnd(c, now, how, gone.length);
    const g = c.group ? this.groups.get(c.group) : undefined;
    for (const u of gone) {
      this.members.delete(u);
      this.drop(`m:${u}`);
      if (!g && !this.carryFree.has(u)) this.addLock(u, 'dodge', now);
    }
    if (g) this.endGroup(g, now, 'back', true);
    for (const u of c.users) {
      const m = this.members.get(u);
      if (!m || gone.includes(u)) continue;
      m.check = undefined;
      /* (a back-to-back group's people are back in line from now: the group's word) */
      m.note = g ? 'back' : note;
      this.saveMember(m);
    }
  }

  /* The ranked queue's hold (shared/rankedQueue.ts HOLD): the ranked games of `kind` in each region whose people come
     back to the line soon, by the room's own report (rankedQueue.ts backAt: fresh, in play with a clock or first seen
     at its end screen, back time still ahead); only its people still in line, and only when the group goes back to the
     line after this game (back to back); only games World still runs. With each person's cap (held0). O(groups) */
  private soonOf(kind: RankedFamily, now: number): QueueOpts {
    const soon: Record<string, Soon[]> = {};
    for (const id of this.endSeen.keys()) if (!this.groups.has(id)) this.endSeen.delete(id);
    for (const g of this.groups.values()) {
      if (kindOf(g) !== kind || g.game < RANKED.backToBack) continue;
      const ck = this.hooks.roomClock?.(g.room);
      if (ck?.phase === 'ended') {
        if (!this.endSeen.has(g.id)) this.endSeen.set(g.id, now);
      } else this.endSeen.delete(g.id);
      const at = backAt(ck, now, this.endSeen.get(g.id));
      if (at === null) continue;
      const rs = g.users.filter((u) => { const m = this.members.get(u); return m?.group === g.id && this.wants(m, kind); }).map((u) => this.rOf(u, kind));
      if (rs.length) (soon[g.region] ??= []).push({ at, rs });
    }
    return { soon, capOf: (u) => (this.held0.get(u) ?? now) + RANKED_QUEUE.holdMaxMs };
  }

  /* The ranked queue's refill (shared/rankedQueue.ts REPLACE): each of `gone` leaves the check as today (out of line, the
     dodge lock) and their seat goes to the line member who keeps the teams fairest, invited with RANKED_QUEUE.inviteMs
     to accept; those who accepted stay accepted, the vote stays open. false, nothing changed: off, a back-to-back check,
     past maxReplace or lifeMs, or nobody to invite for some seat; the caller then ends the check as today (those who
     accepted first in line, place kept) */
  private refill(c: Check, gone: number[], now: number): boolean {
    if (!this.queue || c.group || !gone.length || !gone.every((u) => c.users.includes(u))) return false;
    const q: Rq = c.q ?? { t0: c.at ?? c.ends - RANKED.readyMs, rep: 0 };
    if (q.rep + gone.length > RANKED_QUEUE.maxReplace || now + RANKED_QUEUE.inviteMs - q.t0 > RANKED_QUEUE.lifeMs) return false;
    const kind = kindOf(c);
    const all = this.regionsFor(kind);
    const stay = c.users.filter((u) => !gone.includes(u));
    /* (one per network, and never on the network of anyone who did not accept this check, in this refill or an earlier
       one: no passing a seat to a housemate) */
    const goneNets = gone.map((u) => this.members.get(u)?.net ?? `u${u}`);
    const nets = new Set([...stay.map((u) => this.members.get(u)?.net ?? `u${u}`), ...goneNets, ...(c.nets ?? [])]);
    const teams: [number[], number[]] = [c.teams[0].filter((u) => !gone.includes(u)), c.teams[1].filter((u) => !gone.includes(u))];
    const r = new Map<number, number>(stay.map((u) => [u, this.rOf(u, kind)]));
    const longest = Math.max(0, ...stay.map((u) => now - (this.members.get(u)?.joined ?? now)));
    /* (who may be invited: in this game's line, free, heard from, not on a break or locked, fits the match's region,
       ping and size) */
    const pool: Member[] = [];
    for (const m of this.members.values()) {
      if (m.check || m.group || m.offer || m.state === null || now - m.seen > RANKED.goneMs || !this.wants(m, kind) || (m.rest ?? 0) > now || this.lock(m.u, now)) continue;
      if (!accepts(m, kind, c.side) || !fitsRanked(this.candFor(m, all, kind), c.region, now)) continue;
      pool.push(m);
    }
    pool.sort((a, b) => a.joined - b.joined || a.u - b.u);
    const picks: number[] = [];
    for (const u of gone) {
      const side: 0 | 1 = c.teams[0].includes(u) ? 0 : 1;
      const cands = pool.filter((m) => !picks.includes(m.u) && !nets.has(m.net)).map((m) => ({ userId: m.u, r: this.ratingFor(m, kind), joined: m.joined }));
      const p = replacementFor({ teams, side, r, cands, longestMs: longest, cost: splitCost });
      if (!p) return false;
      picks.push(p.userId);
      teams[side].push(p.userId);
      r.set(p.userId, p.r);
      nets.add(this.members.get(p.userId)!.net);
    }
    this.rebalance(c, teams, picks, r);
    c.nets = [...new Set([...(c.nets ?? []), ...goneNets])];
    const k = this.meas.get(c.id);
    if (k) {
      k.out += gone.length;
      for (const u of picks) k.r.set(u, r.get(u)!);
    }
    for (const u of gone) {
      this.members.delete(u);
      this.drop(`m:${u}`);
      if (!this.carryFree.has(u)) this.addLock(u, 'dodge', now);
    }
    c.users = [...teams[0], ...teams[1]];
    c.teams = teams;
    const ids = (t: number[]) => t.map((userId) => ({ userId }) as Cand);
    c.split = splitKey(ids(teams[0]), ids(teams[1]));
    c.ready = c.ready.filter((u) => !gone.includes(u));
    if (c.votes) for (const u of gone) delete c.votes[u];
    if (c.auto) {
      c.auto = c.auto.filter((u) => !gone.includes(u));
      if (!c.auto.length) delete c.auto;
    }
    if (c.carry) {
      c.carry = c.carry.filter((u) => !gone.includes(u));
      if (!c.carry.length) delete c.carry;
    }
    delete c.goAt;
    c.ends = Math.max(c.ends, now + RANKED_QUEUE.inviteMs);
    c.q = { t0: q.t0, rep: q.rep + gone.length, nu: [...(q.nu ?? []).filter((u) => !gone.includes(u)), ...picks] };
    for (const u of picks) {
      const m = this.members.get(u)!;
      m.check = c.id;
      m.note = undefined;
    }
    if (c.lobby) {
      this.people.set(c.id, this.lobbyPeople(c.users));
      /* (the lines of those gone leave with them) */
      const t = this.talk.get(c.id);
      if (t) t.lines = t.lines.filter((l) => !gone.includes(l.u));
    }
    this.saveCheck(c);
    if (this.brk) this.autoJoin(c, now);
    if (this.carryOn) this.carryIn(c, now);
    return true;
  }

  /* After a refill (the ranked queue), the fairest teams the check may still show: a plain ready check shows nobody their
     team, so all of it is split again (splitTeams, the check's seed) when that lowers splitCost; a lobby has shown
     every invited player their side from its first answer (lobbyView `you`), so only the new people, not yet shown,
     are placed: the best of their orders over the empty seats. In place on `teams` */
  private rebalance(c: Check, teams: [number[], number[]], picks: readonly number[], r: ReadonlyMap<number, number>) {
    const cost = (t: readonly [readonly number[], readonly number[]]) => splitCost(t[0].map((u) => r.get(u) ?? 0), t[1].map((u) => r.get(u) ?? 0));
    if (!c.lobby) {
      const people = [...teams[0], ...teams[1]].map((userId) => ({ userId, r: r.get(userId) ?? 0 }) as Cand);
      const t = splitTeams(people, null, true, c.seed);
      const best: [number[], number[]] = [t.teams[0].map((x) => x.userId), t.teams[1].map((x) => x.userId)];
      if (cost(best) < cost(teams) - 1e-9) {
        teams[0] = best[0];
        teams[1] = best[1];
      }
      return;
    }
    if (picks.length < 2) return;
    const seats = picks.map((u) => (teams[0].includes(u) ? 0 : 1));
    const fixed: [number[], number[]] = [teams[0].filter((u) => !picks.includes(u)), teams[1].filter((u) => !picks.includes(u))];
    let best = { cost: cost(teams), order: [...picks] };
    const perm = (left: number[], order: number[]) => {
      if (!left.length) {
        const t: [number[], number[]] = [[...fixed[0]], [...fixed[1]]];
        order.forEach((u, i) => t[seats[i]].push(u));
        const k = cost(t);
        if (k < best.cost - 1e-9) best = { cost: k, order };
        return;
      }
      for (const u of left) perm(left.filter((x) => x !== u), [...order, u]);
    };
    perm([...picks], []);
    teams[0] = [...fixed[0]];
    teams[1] = [...fixed[1]];
    best.order.forEach((u, i) => teams[seats[i]].push(u));
  }

  /* ---------- the measurement (shared/rankedQueueLog.ts) ---------- */
  /* a check just sent: who waited how long, the ratings it formed with, waiting in the region (`line`), and the hold:
     how long this match was held, the longest run of its people the last pass held (`held`, holdRun), each to the
     hold's end or now, whichever is first; 0 when the last pass held none of them, and always with the switch off. Each
     hold ends by its people's cap (held0 + holdMaxMs, holdUntil), so this is never over holdMaxMs */
  private formed(c: Check, people: readonly Cand[], line: number, next: 0 | 1, now: number, held?: ReadonlyMap<number, { until: number; since: number }>) {
    let hold = 0;
    if (this.queue && held) for (const p of people) { const e = held.get(p.userId); if (e) hold = Math.max(hold, Math.min(now, e.until) - e.since); }
    this.meas.set(c.id, { line, r: new Map(people.map((p) => [p.userId, p.r])), w: next ? [] : people.map((p) => Math.max(0, Math.round((now - p.joined) / 1000))).sort((a, b) => a - b), hold, next, dec: 0, out: 0 });
  }
  /* Not now, or leaving the line, during check `c` */
  private declined(c: Check) {
    const k = this.meas.get(c.id);
    if (k) k.dec++;
  }
  /* the check's row, as it ends (`gone`: out of it now, besides any refilled earlier): written in the caller's step, with
     the check row's delete; no read. After a restart nothing of its start is known: ratings, waits and the line left
     out */
  private logEnd(c: Check, now: number, how: RqHow, gone: number) {
    const k = this.meas.get(c.id);
    this.meas.delete(c.id);
    const out = (k?.out ?? 0) + gone;
    const dec = Math.min(k?.dec ?? 0, out);
    const rs = k ? c.users.map((u) => k.r.get(u)).filter((x): x is number => x !== undefined) : [];
    const mean = (t: number[]) => { const xs = t.map((u) => k?.r.get(u)).filter((x): x is number => x !== undefined); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
    const m0 = mean(c.teams[0]), m1 = mean(c.teams[1]);
    rqLogWrite(this.db.sql, {
      at: now, region: c.region, game: kindOf(c), side: c.side, bots: this.fair ? c.bots ?? 0 : 0, line: k ? k.line : null, n: c.users.length,
      spread: rs.length ? Math.round(Math.max(...rs) - Math.min(...rs)) : null, gap: m0 !== null && m1 !== null ? Math.round(Math.abs(m0 - m1)) : null,
      waits: k?.w ?? [], hold: k?.hold ?? 0, rep: c.q?.rep ?? 0, declined: dec, missed: out - dec, how, next: k ? k.next : c.group ? 1 : 0, q: this.queue ? 1 : 0,
    });
  }

  private addLock(u: number, why: RankedWhy, now: number) {
    const l = this.locks.get(u) ?? { until: 0, why, dodges: [], leaves: [] };
    if (why === 'dodge') {
      l.dodges = [...l.dodges.filter((t) => now - t < HOUR), now];
      l.until = Math.max(l.until, now + lockFor(DODGE_LOCK_MS, l.dodges.length));
    } else {
      l.leaves = [...l.leaves.filter((t) => now - t < DAY), now];
      l.until = Math.max(l.until, now + lockFor(LEAVE_LOCK_MS, l.leaves.length));
    }
    l.why = why;
    this.locks.set(u, l);
    this.save(`l:${u}`, l);
  }

  /* everyone ready: the room, the group, the pending record (`going` while the room is made) */
  private async go(c: Check, now: number) {
    if (this.going.has(c.id) || !this.checks.has(c.id)) return;
    const p = this.goNow(c, now);
    this.going.set(c.id, p);
    try {
      await p;
    } finally {
      this.going.delete(c.id);
    }
  }
  private async goNow(c: Check, now: number) {
    const def = BUILTIN_BY_ID[c.map];
    let room: string;
    try {
      if (!def) throw new Error('no map');
      /* (fair matches: bot seats formed where the servers no longer seat bots would play under the minimum: called off
         as busy, everyone first in line again) */
      if (this.fair && c.bots && !this.fairOpts(kindOf(c)).bots(c.region)) throw new Error('no bot seats');
      const n = c.side + (this.fair ? c.bots ?? 0 : 0);
      room = await this.hooks.createRoom(def, c.kind === 'duel' ? 'Ranked duel' : c.kind === 'egg' ? `Ranked ${RANKED_GAME_NAME.egg} ${n} v ${n}` : `Ranked ${n} v ${n}`, c.region);
    } catch {
      /* servers busy: nobody's fault; everyone first in line again, and the line rests a little */
      this.busyUntil = now + RANKED.busyMs;
      c.ready = [...c.users];
      await this.endCheck(c, now, [], 'back', 'busy');
      for (const u of c.users) { const m = this.members.get(u); if (m) m.note = 'busy'; }
      return;
    }
    const names = this.people.get(c.id)?.names;
    this.checks.delete(c.id);
    this.talk.delete(c.id);
    this.people.delete(c.id);
    this.drop(`c:${c.id}`);
    const old = c.group ? this.groups.get(c.group) : undefined;
    if (old) this.byRoom.delete(old.room);
    const nets = c.users.map((u) => this.members.get(u)?.net ?? `u${u}`);
    /* (bot seats only where the servers play them: with older servers 4 or 5 play a plain 2 v 2) */
    const kind = kindOf(c);
    const bots = this.botsOf(c);
    /* (fair matches: the bots' level from the people's average rating in this game, the room's one level) */
    const botLevel = this.fair && bots ? botLevelFor(c.users.reduce((t, u) => t + this.rOf(u, kind), 0) / Math.max(1, c.users.length)) : undefined;
    const nb = Object.fromEntries(c.users.map((u, i) => [u, netHash(nets[i])]));
    const g: Group = { id: old?.id ?? rid('rg'), users: c.users, teams: c.teams, split: c.split, side: c.side, region: c.region, room, match: rid('rm'), map: c.map, game: c.game, made: now, came: [], out: [], subs: [], want: [], nets: [...new Set([...(old?.nets ?? []), ...nets])], asked: [], bots, joins: [], nb, outSide: {}, ...(c.kind ? { kind: c.kind } : {}), ...(botLevel ? { botLevel } : {}), ...(c.seed !== undefined ? { seed: c.seed } : {}) };
    this.groups.set(g.id, g);
    this.byRoom.set(room, g.id);
    this.stats.rooms++;
    this.matchup(g, now);
    for (const u of g.users) {
      const m = this.members.get(u);
      if (m) {
        m.check = undefined;
        m.group = g.id;
        /* (accept carries over: a match that starts uses up the press) */
        if (m.acc) {
          m.acc = undefined;
          this.saveMember(m);
        }
      }
    }
    this.save(`g:${g.id}`, g);
    this.stats.writes++;
    this.logEnd(c, now, 'started', 0);
    if (this.brk) this.pullOut(g, c, names, now);
    rankedExpect(this.db.sql, room, { id: g.match, family: kind, seats: this.seatsOf(g), ...this.botsRec(g) }, now);
  }

  /* The ranked pull at the go: everyone whose page said a Casual moment (shared/rankedBreak.ts) leaves that game at its
     first break. Auto joins playing a Casual game have the leave excused now, as a Join press does (noteExcuse: only
     while their state is playing). Overtime: a sub asked of the Casual joiner's pool for their seat (P1b) */
  private pullOut(g: Group, c: Check, names: Record<string, string> | undefined, now: number) {
    const ps = new Map<number, Pull>();
    for (const u of g.users) {
      const m = this.members.get(u);
      if (!m?.brk || now - m.seen > RANKED_BREAK.quietMs) continue;
      if (c.auto?.includes(u)) this.noteExcuse(u, now);
      const ot = m.brk.mo === 'ot';
      const sub = ot && m.jr ? this.hooks.subFor?.(m.jr.room, m.jr.team, now, u) ?? null : null;
      ps.set(u, { at: now, ...(names?.[u] ? { name: names[u] } : {}), ...(ot ? { ot: true as const } : {}), ...(sub ? { sub } : {}) });
    }
    if (ps.size) this.pulls.set(g.id, ps);
    else this.pulls.delete(g.id);
  }

  /* the matchup (rankedMatchup.ts), worked out from the seats the pending record gets (seatsOf, same order, written at
     the same `now`) for a record landing from now to RANKED_PENDING_MS later; kept on the group, saved with it by the
     caller. A failed read leaves none: the intro shows as before */
  private matchup(g: Group, now: number) {
    try {
      g.mu = matchupOf(this.db, kindOf(g), this.seatsOf(g), now, now + RANKED_PENDING_MS, this.seedOpen(g));
      this.stats.reads++;
    } catch (e) {
      g.mu = undefined;
      console.error('ranked matchup', e);
    }
  }

  /* someone with no rating yet in this game whose seed from the old Elo can still move before the record (rankedStore.ts
     seedCanMove: a casual game they left, excused or not, can land and rate them), moving everyone's stakes. Two key
     reads each */
  private seedOpen(g: Group): boolean {
    return g.users.some((u) => seedCanMove(this.db.sql, u, kindOf(g), this.excused.has(u) || !!this.hooks.casualOpen?.(u)));
  }
  /* the seats are settled, so the matchup's numbers are what the record will apply (rankedMatchup.ts): everyone has
     come, no substitute wanted or offered, no bot's seat a person can still take, no seed that can still move */
  private steady(g: Group, now: number): boolean {
    if (!g.users.every((u) => g.came.includes(u)) || g.want.length) return false;
    for (const o of this.offers.values()) if (o.gid === g.id) return false;
    if (g.bots && now - g.made < RANKED.botSeatUntilMs && (this.botOpen(g, 0) > 0 || this.botOpen(g, 1) > 0)) return false;
    return !this.seedOpen(g);
  }

  /* who sits where for the pending record: the people on each side (a substitute, a person in a bot's seat), then
     those taken off; each with their network's hash */
  private seatsOf(g: Group) {
    const joined = new Map((g.joins ?? []).map((j) => [j.u, j]));
    return [
      ...g.teams.flatMap((t, i) => t.map((userId) => ({ userId, side: (i + 1) as 1 | 2, ...(g.nb?.[userId] ? { net: g.nb[userId] } : {}), ...(g.subs.includes(userId) ? { sub: true } : {}), ...(joined.get(userId)?.bot ? { bot: true } : {}) }))),
      ...g.out.map((userId) => ({ userId, side: g.outSide?.[userId] ?? this.sideWas(g, userId), ...(g.nb?.[userId] ? { net: g.nb[userId] } : {}), out: true })),
    ];
  }

  /* a group's games are over: its people still in line go back to it (`fresh`: in line from now) */
  private endGroup(g: Group, now: number, note: RankedNote | undefined, fresh: boolean) {
    this.groups.delete(g.id);
    this.pulls.delete(g.id);
    if (this.byRoom.get(g.room) === g.id) this.byRoom.delete(g.room);
    this.drop(`g:${g.id}`);
    for (const o of [...this.offers.values()]) if (o.gid === g.id) this.endOffer(o, now, false);
    for (const u of g.users) {
      const m = this.members.get(u);
      if (!m || m.group !== g.id) continue;
      m.group = undefined;
      m.check = undefined;
      m.note = note;
      m.seen = now;
      if (fresh) m.joined = now;
      /* (the break, from the end of their last game: only after a game that ended, its record in) */
      const end = this.played.get(u);
      if (end !== undefined && end + RANKED.restMs > now) m.rest = end + RANKED.restMs;
      this.saveMember(m);
    }
  }

  /* ---------- the room's side ---------- */
  /* World's scrim-seat for a ranked room: who sits where, the rules fixed (nobody hosts: scrim rooms) */
  seat(code: string, user: number | null, now = Date.now()): ScrimSeat | null {
    if (!this.live) return null;
    this.ensure(now);
    const gid = this.byRoom.get(code);
    const g = gid ? this.groups.get(gid) : undefined;
    if (!g) return null;
    if (user !== null && g.users.includes(user) && !g.came.includes(user)) {
      g.came.push(user);
      this.save(`g:${g.id}`, g);
    }
    const side = (k: 0 | 1) => ({ team: 0, tag: k ? 'Blue' : 'Red', name: k ? 'Blue' : 'Red', color: k ? '#2f6fde' : '#d63b3b', members: g.teams[k].map((id) => ({ id, starter: true, captain: false })) });
    const bots = g.bots ?? 0;
    /* (each game's fixed rules; Eggball's and Duel's room is told its game: server-rs rankedmatch.rs, ranked-modes) */
    const rule = RANKED_RULES[kindOf(g)];
    /* (ranked-lead: Capture ends at a lead of RANKED.lead, no cap limit, where the servers play it; Eggball and Duel keep
       their own) */
    const lead = kindOf(g) === 'capture' && !!this.hooks.leadIn?.(g.region);
    return { id: 0, over: false, size: g.side, deadline: g.made + RANKED.arriveMs, sides: [side(0), side(1)], settings: { timeLimitMin: rule.minutes, capLimit: lead ? 0 : rule.caps, teamSize: g.side + bots, ...(bots && g.botLevel ? { botLevel: g.botLevel } : {}) }, ranked: { match: g.match, bots: [bots, bots], ...(g.kind ? { game: g.kind } : {}), ...(this.hooks.plainOtIn?.(g.region) ? { ot: 'plain' as const } : {}), ...(lead ? { mercy: RANKED.lead } : {}) } };
  }
  /* the ranked game a ranked match's room plays (worker.ts: Eggball and Duel rooms only on a process naming ranked-modes) */
  gameOf(code: string): RankedFamily | null {
    const gid = this.live ? this.byRoom.get(code) : undefined;
    const g = gid ? this.groups.get(gid) : undefined;
    return g ? kindOf(g) : null;
  }

  /* a ranked match's room code (worker.ts places it only on a process naming ranked-match: rustCustom.ts) */
  holds(code: string): boolean {
    return this.live && this.byRoom.has(code);
  }

  /* the room's no-show call (a side with nobody at the deadline): no match; who never came left it */
  noShow(code: string, missing: [boolean, boolean], now = Date.now()) {
    if (!this.live || (!missing[0] && !missing[1])) return;
    this.ensure(now);
    const gid = this.byRoom.get(code);
    const g = gid ? this.groups.get(gid) : undefined;
    if (!g) return;
    this.stats.writes++;
    this.db.sql.run('DELETE FROM ranked_pending WHERE room = ?', code);
    for (const u of g.users) {
      if (g.came.includes(u)) continue;
      this.addLock(u, 'left', now);
      if (this.members.delete(u)) this.drop(`m:${u}`);
    }
    this.endGroup(g, now, 'left', false);
  }

  /* World's /record for a room: the rating once per match id (rankedOnRecord), then leavers locked and the group's
     next game (a back-to-back check) or back to the line */
  /* (gameId: the saved game recordGame made from this record, worker.ts: kept on the match row for its match page) */
  async onRecord(room: string | null, p: RankedRecordIn, now = Date.now(), gameId?: number): Promise<RankedOutcome[] | null> {
    if (!this.live || !room) return null;
    this.ensure(now);
    const pend = this.db.sql.get<{ seats: string }>('SELECT seats FROM ranked_pending WHERE room = ?', room);
    const out = rankedOnRecord(this.db, room, p, now, gameId);
    if (out) this.stats.recorded++;
    /* (an Eggball or Duel rating moved: read again when next needed) */
    if (out && this.rk.size) for (const o of out) for (const k of this.games) this.rk.delete(`${k}:${o.userId}`);
    const gid = this.byRoom.get(room);
    const g = gid ? this.groups.get(gid) : undefined;
    if (!g) return out;
    /* (the game is over: each one's break starts now, once they are back in line) */
    for (const u of g.users) this.played.set(u, now);
    if (!out || !pend) {
      /* (a match called off unrated, rankedStore.ts rankedUnbacked: who never came still takes the leave lock) */
      if (pend) {
        for (const u of g.users) {
          if (g.came.includes(u)) continue;
          this.addLock(u, 'left', now);
          if (this.members.delete(u)) this.drop(`m:${u}`);
        }
      }
      this.endGroup(g, now, 'back', true);
      return out;
    }
    for (const o of out) {
      const m = this.members.get(o.userId);
      if (m && kindOf(g) === 'capture') {
        m.r = o.r;
        this.saveMember(m);
      }
    }
    const seats = JSON.parse(pend.seats) as { userId: number; side: 1 | 2; out?: boolean }[];
    /* (a player taken off for a substitute was locked then) */
    const left = seats.filter((s) => !(s as { out?: boolean }).out && seatLeft(p, s)).map((s) => s.userId);
    for (const u of left) {
      this.addLock(u, 'left', now);
      if (this.members.delete(u)) this.drop(`m:${u}`);
    }
    const still = g.users.filter((u) => this.members.get(u)?.group === g.id);
    /* (an odd number, a bot seat taken on one side: plays on as that 2 v 2 with a bot only where the servers still seat
       bots; elsewhere back to the line) */
    const odd = !this.fair && g.users.length % 2 === 1 && !this.hooks.rankedBots?.(g.region);
    /* (someone who no longer accepts this game or size, changed during the game: back to the line) */
    const unwilling = g.users.some((u) => !accepts(this.members.get(u), kindOf(g), g.side));
    if (left.length || odd || unwilling || g.game >= RANKED.backToBack || still.length !== g.users.length) {
      this.endGroup(g, now, left.length ? 'left' : 'done', true);
      return out;
    }
    const kind = kindOf(g);
    const all = this.regionsFor(kind);
    const waiter = [...this.members.values()].some((m) => !m.check && !m.group && !m.offer && m.state !== null && accepts(m, kind, g.side) && !g.nets.includes(m.net) && fitsRanked(this.cand(m, all), g.region, now));
    if (waiter) {
      this.endGroup(g, now, undefined, true);
      return out;
    }
    const half = g.users.length / 2;
    const shape = this.fair && Number.isInteger(half) ? fairShape(half, this.fairOpts(kind).bots(g.region), this.fairOpts(kind).small) : null;
    if (this.fair && (!shape || shape.side !== half)) {
      this.endGroup(g, now, 'done', false);
      return out;
    }
    /* back to back: one ready check, teams rebalanced (not the last split when another is close) */
    this.byRoom.delete(g.room);
    const seed = this.fair ? splitSeed(g.users, now) : undefined;
    const t = splitTeams(g.users.map((u) => this.candFor(this.members.get(u)!, all, kind)), g.split, this.fair, seed);
    for (const u of g.users) this.members.get(u)!.seen = now;
    /* (a 2 v 2 whose bot seats people took plays on as 3 v 3 of people; one taken: 3 against 2 and a bot, sides 2) */
    const ck = this.startCheck(t.teams.map((x) => x.map((c) => c.userId)) as [number[], number[]], g.region, Math.floor(g.users.length / 2), t.split, g.game + 1, now, g.id, kind, shape?.bots ?? 0, seed);
    /* (the measurement: those waiting besides the group, who play there now) */
    const n = [...this.members.values()].filter((m) => !m.check && !m.group && !m.offer && m.state !== null && accepts(m, kind, g.side) && fitsRanked(this.cand(m, all), g.region, now)).length;
    this.formed(ck, t.teams.flat(), n, 1, now);
    return out;
  }

  private noteExcuse(u: number, now: number) {
    if (this.members.get(u)?.state !== 'playing') return;
    this.excused.set(u, now);
    this.save(`x:${u}`, now);
  }
  private unexcuse(u: number) {
    if (this.excused.delete(u)) this.drop(`x:${u}`);
  }
  excuse(g: Pick<RecordPayload, 'ticks' | 'players' | 'leaveLoss' | 'quit' | 'forfeit'>, now = Date.now()): number[] {
    if (!this.live) return [];
    this.ensure(now);
    if (!this.excused.size) return [];
    const began = now - ((g.ticks || 0) / TICK_RATE) * 1000 - 5000;
    const ids = new Set<number>([...(g.players ?? []).filter((p) => p.forfeit).map((p) => p.userId), ...(g.leaveLoss ?? []).map((l) => l.userId), ...(Array.isArray(g.quit) ? g.quit : [])].filter((u): u is number => typeof u === 'number'));
    const out = [...ids].filter((u) => { const at = this.excused.get(u); return at !== undefined && at >= began && at <= now; });
    if (!out.length) return [];
    const ex = new Set(out);
    if (g.leaveLoss) g.leaveLoss = g.leaveLoss.filter((l) => !ex.has(l.userId));
    if (Array.isArray(g.quit)) g.quit = g.quit.filter((u) => !ex.has(u));
    if (!g.forfeit) for (const p of g.players ?? []) if (p.forfeit && p.userId !== null && ex.has(p.userId)) delete p.forfeit;
    for (const u of out) this.unexcuse(u);
    return out;
  }

  seekSub(code: string, idle: number, now = Date.now()): boolean {
    if (!this.live) return false;
    this.ensure(now);
    const gid = this.byRoom.get(code);
    const g = gid ? this.groups.get(gid) : undefined;
    if (!g || !g.users.includes(idle)) return false;
    /* (Duel: no substitutes; the room ends a duel whose side is empty a minute as that side's forfeit) */
    if (!RANKED_RULES[kindOf(g)].subs) return false;
    if (!g.asked.includes(idle)) g.asked.push(idle);
    if (!g.want.includes(idle)) g.want.push(idle);
    this.save(`g:${g.id}`, g);
    if (![...this.offers.values()].some((o) => o.gid === g.id && o.for === idle)) this.offerSub(g, idle, now);
    return true;
  }
  private offerSub(g: Group, idle: number, now: number) {
    const all = this.regionsFor(kindOf(g));
    const tried = new Set(g.asked.filter((u) => !g.users.includes(u)));
    let best: Member | null = null;
    for (const m of this.members.values()) {
      if (m.check || m.group || m.offer || m.state === null || (m.rest ?? 0) > now || tried.has(m.u) || g.nets.includes(m.net) || !accepts(m, kindOf(g), g.side)) continue;
      if (!this.cand(m, all).regions.includes(g.region) || !fitsRanked(this.cand(m, all), g.region, now)) continue;
      if (!best || m.joined < best.joined || (m.joined === best.joined && m.u < best.u)) best = m;
    }
    if (!best) return;
    const o: Offer = { id: rid('ro'), gid: g.id, room: g.room, side: g.teams[0].includes(idle) ? 1 : 2, for: idle, to: best.u, ends: now + RANKED.offerMs };
    this.offers.set(o.id, o);
    best.offer = o.id;
    /* (asked: someone offered once is not offered this game again) */
    g.asked.push(best.u);
    this.save(`g:${g.id}`, g);
    this.save(`o:${o.id}`, o);
  }
  private endOffer(o: Offer, now: number, retry = true) {
    if (!this.offers.has(o.id)) return;
    this.offers.delete(o.id);
    this.drop(`o:${o.id}`);
    const m = this.members.get(o.to);
    if (m?.offer === o.id) m.offer = undefined;
    const g = this.groups.get(o.gid);
    /* (a bot's seat turned down or let go: the next free member on the next tick; this one is not asked again this game) */
    if (o.bot) return;
    if (retry && g && g.want.includes(o.for)) this.offerSub(g, o.for, now);
  }
  /* the substitute said yes: on the roster in the idle player's place (the room moves the idle one to watch when the
     substitute joins: scrim-seat's fresh roster), the pending record says who is which; the idle one takes the leave */
  private takeSub(o: Offer, now: number) {
    this.offers.delete(o.id);
    this.drop(`o:${o.id}`);
    const g = this.groups.get(o.gid);
    const m = this.members.get(o.to);
    if (m) m.offer = undefined;
    if (!g || !m || !g.users.includes(o.for)) return;
    const k = o.side - 1;
    g.teams[k] = g.teams[k].map((u) => (u === o.for ? m.u : u));
    g.users = g.users.map((u) => (u === o.for ? m.u : u));
    g.out.push(o.for);
    (g.outSide ??= {})[o.for] = o.side;
    g.subs.push(m.u);
    g.want = g.want.filter((u) => u !== o.for);
    g.nets.push(m.net);
    (g.nb ??= {})[m.u] = netHash(m.net);
    (g.joins ??= []).push({ u: m.u, at: now });
    m.group = g.id;
    this.matchup(g, now);
    this.save(`g:${g.id}`, g);
    this.addLock(o.for, 'left', now);
    if (this.members.delete(o.for)) this.drop(`m:${o.for}`);
    this.stats.writes++;
    rankedExpect(this.db.sql, g.room, { id: g.match, family: kindOf(g), seats: this.seatsOf(g), ...this.botsRec(g) }, now);
  }

  /* bot seats left on side k (0 or 1) */
  private botOpen(g: Group, k: 0 | 1) {
    return g.bots ? g.side + g.bots - g.teams[k].length : 0;
  }
  private offerBots(g: Group, now: number) {
    const open = ([0, 1] as const).filter((k) => this.botOpen(g, k) > [...this.offers.values()].filter((x) => x.gid === g.id && x.bot && x.side === k + 1).length);
    if (!open.length) return;
    const all = this.regionsFor(kindOf(g));
    /* (one per network: not the network of anyone in the match or holding an open seat offer for it) */
    const pend = new Set([...this.offers.values()].filter((x) => x.gid === g.id).map((x) => this.members.get(x.to)?.net));
    const free: Member[] = [];
    for (const m of this.members.values()) {
      if (m.check || m.group || m.offer || m.state === null || (m.rest ?? 0) > now || g.asked.includes(m.u) || g.nets.includes(m.net) || pend.has(m.net) || !accepts(m, kindOf(g), 2)) continue;
      const c = this.cand(m, all);
      if (c.regions.includes(g.region) && fitsRanked(c, g.region, now)) free.push(m);
    }
    free.sort((a, b) => a.joined - b.joined || a.u - b.u);
    const rOf = (m: Member | undefined) => (m ? this.ratingFor(m, kindOf(g)) : RANKED.start);
    const avg = (k: 0 | 1) => g.teams[k].reduce((t, u) => t + rOf(this.members.get(u)), 0) / Math.max(1, g.teams[k].length);
    const sides = [...open].sort((a, b) => avg(a) - avg(b) || a - b);
    const pick: Member[] = [];
    for (const m of free) if (pick.length < sides.length && !pick.some((x) => x.net === m.net)) pick.push(m);
    if (!pick.length) return;
    /* (two at once: the higher rating to the side averaging lower) */
    if (pick.length === 2 && rOf(pick[1]) > rOf(pick[0])) pick.reverse();
    pick.forEach((m, i) => {
      const o: Offer = { id: rid('ro'), gid: g.id, room: g.room, side: (sides[i] + 1) as 1 | 2, for: 0, to: m.u, ends: now + RANKED.offerMs, bot: true };
      this.offers.set(o.id, o);
      m.offer = o.id;
      g.asked.push(m.u);
      this.save(`o:${o.id}`, o);
    });
    this.save(`g:${g.id}`, g);
  }
  /* said yes: on that side's roster (the room seats them in place of that side's bot, each side on its own: scrim-seat's
     fresh roster), in the pending record as a person in a bot's seat */
  private takeBot(o: Offer, now: number) {
    this.offers.delete(o.id);
    this.drop(`o:${o.id}`);
    const m = this.members.get(o.to);
    if (m?.offer === o.id) m.offer = undefined;
    const g = this.groups.get(o.gid);
    const k = (o.side - 1) as 0 | 1;
    if (!g || !m || m.check || m.group || this.botOpen(g, k) <= 0) return;
    m.group = g.id;
    g.teams[k].push(m.u);
    g.users.push(m.u);
    g.nets.push(m.net);
    (g.nb ??= {})[m.u] = netHash(m.net);
    (g.joins ??= []).push({ u: m.u, at: now, bot: true });
    this.matchup(g, now);
    this.save(`g:${g.id}`, g);
    this.sum = null;
    this.stats.writes++;
    rankedExpect(this.db.sql, g.room, { id: g.match, family: kindOf(g), seats: this.seatsOf(g), ...this.botsRec(g) }, now);
  }
  private sideWas(g: Group, u: number): 1 | 2 {
    const row = this.db.sql.get<{ seats: string }>('SELECT seats FROM ranked_pending WHERE room = ?', g.room);
    const s = row ? (JSON.parse(row.seats) as { userId: number; side: 1 | 2 }[]).find((x) => x.userId === u) : undefined;
    return s?.side ?? 1;
  }

  
  /* ---------- routes ---------- */
  /* POST /api/ranked/join {regions?, pings?, state?, sizes? (Match sizes: team, one or both; absent: kept, or team), games? ("capture,duel"; absent: Capture)}, /leave, /ready {id}, /decline {id}, /now (the break ends), and with the lobby on /vote {id, map}, /chat {id, text | q}: { rk }
     or { error, rk } (every one under the API's per-network limit, api.ts) */
  async route(req: Request, path: string, user: UserRow | null, ip: string, where: Where): Promise<Response | null> {
    if (!this.live || !path.startsWith('/api/ranked/')) return null;
    if (req.method === 'GET') return this.read(path, new URL(req.url), user);
    if (req.method !== 'POST') return json(405, { error: 'Not allowed.' });
    if (!user) return json(401, { error: 'Sign in to play ranked.' });
    const text = await req.text();
    if (text.length > 2000) return json(413, { error: 'Too large.' });
    let b: Record<string, unknown> = {};
    try {
      b = JSON.parse(text || '{}');
    } catch {
      b = {};
    }
    const now = this.clock();
    const act = path.slice('/api/ranked/'.length);
    if (act === 'join') {
      const r = await this.join(user, { regions: typeof b.regions === 'string' ? b.regions : null, pings: typeof b.pings === 'string' ? b.pings : null, state: b.state, sizes: b.sizes, ...(typeof b.games === 'string' ? { games: b.games } : {}) }, where, ip, now);
      return json(r.error ? 400 : 200, r);
    }
    if (act === 'leave') return json(200, { rk: await this.leave(user.id, now) });
    if (act === 'ready') return json(200, { rk: await this.ready(user.id, String(b.id ?? ''), now) });
    if (act === 'decline') return json(200, { rk: await this.decline(user.id, String(b.id ?? ''), now) });
    /* (the pre-game lobby: a vote, at most N a minute; a chat line) */
    if (act === 'vote' && this.lobby) return limited(`rkvote:${user.id}`, limit('rankedLine.rkvote.count'), limit('rankedLine.rkvote.ms')) ? json(429, { error: 'Slow down.' }) : json(200, { rk: await this.vote(user.id, String(b.id ?? ''), String(b.map ?? ''), now) });
    if (act === 'chat' && this.lobby) {
      const r = this.say(user, String(b.id ?? ''), { text: b.text, q: b.q }, now);
      return json(r.error ? 400 : 200, r);
    }
    if (act === 'now') return json(200, { rk: await this.restNow(user.id, now) });
    return json(404, { error: 'Not found.' });
  }

  /* the days an admin added to seasons (no season table yet: the plain calendar) */
  private ext(): SeasonExtends {
    try {
      return seasonExtCached(this.db.sql);
    } catch {
      return {};
    }
  }
  private read(path: string, url: URL, user: UserRow | null): Response {
    const act = path.slice('/api/ranked/'.length);
    const now = this.clock();
    const season = rankedSeasonNow(this.db, now);
    /* (?game=egg|duel: that game's rating and board, when it is on; else Capture's, as before) */
    const q = url.searchParams.get('game');
    const fam: RankedFamily = isRankedFamily(q) && this.on(q) ? q : 'capture';
    const more = this.games.length > 1;
    if (act === 'me') {
      if (!user) return json(401, { error: 'Sign in to play ranked.' });
      this.ensure(now);
      /* (game: its match page /m/<game>; exp: your side's expected chance in whole percent; cap: why a change was held,
         your own only: the result card's "why" line) */
      const lastRow = this.db.sql.get<{ id: string; room: string; result: number; delta: number; after: number; ended: number; game_id: number | null; v: number; map_id: string; winner: number; e: number | null; cap: number; came: number; side: number; bots: number }>(
        'SELECT m.id, m.room, p.result, p.delta, p.r_after after, p.ended, m.game_id, m.v, m.map_id, m.winner, CASE p.side WHEN 1 THEN m.e1 ELSE m.e2 END e, p.cap, p.came, m.side, m.bots FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ? ORDER BY p.ended DESC LIMIT 1', user.id);
      const last = lastRow ? (({ game_id: _g, v: _v, map_id: _m, winner: _w, e, cap, came, side, bots, ...x }) => {
        const game = gameOfMatch(this.db.sql, lastRow);
        const why = heldWhy(cap, came, x.result, x.delta);
        return { ...x, ...(game ? { game } : {}), ...(e !== null ? { exp: Math.round(e * 100) } : {}), ...why, ...(this.fair ? { size: side + (bots ?? 0), ...(bots ? { bots } : {}) } : {}) };
      })(lastRow) : null;
      /* (with more than one game on: the last match's game, and every game's view for Play's ranked panel) */
      const kind = more && last ? this.db.sql.get<{ family: string }>('SELECT family FROM ranked_matches WHERE id = ?', last.id)?.family : undefined;
      /* (each record's ties: the result after a game shows the season's record with it) */
      const ties = rankedTies(this.db.sql, user.id);
      return json(200, { view: rankedView(this.db, user.id, fam, season, ties, now), last: last ? { ...last, ...(kind && kind !== 'capture' ? { kind } : {}) } : null, lock: this.lock(user.id, now)?.until ?? 0, ...(more ? { views: Object.fromEntries(this.games.map((k) => [k, rankedView(this.db, user.id, k, season, ties, now)])) } : {}) });
    }
    /* the matchup of the match you are playing (rankedMatchup.ts): only its people, once they are in its room and
       everyone has come or the minute to come is up (the room's start countdown), until it is recorded. Before that the
       same answer as for someone not in it: nothing to stay away by */
    if (act === 'match') {
      if (!user) return json(401, { error: 'Sign in to play ranked.' });
      this.ensure(now);
      const gid = this.byRoom.get(url.searchParams.get('room') ?? '');
      const g = gid ? this.groups.get(gid) : undefined;
      const r = g ? this.hooks.roomNow?.(g.room) : null;
      const open = !!g && g.teams.some((t) => t.includes(user.id)) && !!r && STARTED.has(r.phase ?? '') && r.users.includes(user.id);
      if (!g || !open) return json(403, { error: 'Not your match.' });
      /* (worked out while a seed could still move, and now it cannot: again, with the seed the record will read) */
      if (g.mu?.seed && !this.seedOpen(g)) {
        this.matchup(g, now);
        this.save(`g:${g.id}`, g);
      }
      if (!g.mu) return json(404, { error: 'No matchup.' });
      return json(200, matchupFor(this.db, g.mu, user, kindOf(g), now, this.steady(g, now)));
    }
    if (act === 'user') {
      const id = Number(url.searchParams.get('id'));
      if (!Number.isInteger(id) || id <= 0) return json(400, { error: 'Bad id.' });
      /* (a hidden profile's is refused before this: privacy.ts privacyRefusal, profileHidden) */
      const ties = rankedTies(this.db.sql, id);
      /* (the season chart and the finished seasons, shared/rankedSeasonLive.ts: the chart whole for the player and
         for a viewer shown their days; anyone else gets it as of the start of the UTC day, as the profile is) */
      const sc = (k: RankedFamily) => {
        if (!this.seasonChart) return {};
        const owner = this.db.userById(id);
        if (!owner) return {};
        const before = daysShown(this.db.sql, owner, user) ? undefined : asOfDay(now);
        return { chart: rankedSeasonChart(this.db, id, k, season, season > 0 ? seasonStart(season, this.ext()) : 0, before), seasons: rankedSeasonsOf(this.db.sql, id, k) };
      };
      if (!more) return json(200, { view: rankedView(this.db, id, 'capture', season, ties, now), graph: rankedGraph(this.db.sql, id, 100), past: rankedPast(this.db.sql, id, 'capture', 20, ties), ...sc('capture') });
      /* (more than one game on: Capture's as before, its graph Capture's only, and each game's view, graph and past) */
      const per = Object.fromEntries(this.games.map((k) => [k, { view: rankedView(this.db, id, k, season, ties, now), graph: rankedGraph(this.db.sql, id, 100, k), past: rankedPast(this.db.sql, id, k, 20, ties), ...sc(k) }]));
      return json(200, { ...per.capture, games: per });
    }
    /* the ranked page (/ranked): the season's name and end for anyone; signed in, your own view, this season's graph,
       last games and board place (rankedStore.ts rankedPageOf: its reads and cost). Never another account's. */
    if (act === 'page') {
      const ext = this.ext();
      const info = season > 0 ? { n: season, name: seasonLook(season).name, start: seasonStart(season, ext), end: seasonEnd(season, ext) } : { n: 0, start: 0, end: seasonStart(1, ext) };
      if (!user) return json(200, { season: info, game: fam });
      const ties = rankedTies(this.db.sql, user.id);
      return json(200, { season: info, game: fam, view: rankedView(this.db, user.id, fam, season, ties, now), ...rankedPageOf(this.db, user.id, fam, season, info.start, now),
        ...(this.seasonChart ? { chart: rankedSeasonChart(this.db, user.id, fam, season, info.start), seasons: rankedSeasonsOf(this.db.sql, user.id, fam) } : {}) });
    }
    if (act === 'board') {
      const past = rankedPastSeasons(this.db.sql, fam);
      /* a finished season: its frozen board (rankedSeasonEnd.ts), in its final order */
      const want = Number(url.searchParams.get('season'));
      if (Number.isInteger(want) && want !== season && past.includes(want)) {
        const run = (at: At) => this.db.sql.all<{ id: number; name: string; shown: string; place: number; r: number; tier: string; games: number; wins: number; total_n: number }>(
          `SELECT COALESCE(u.id, 0) id, COALESCE(u.name, '') name, COALESCE(NULLIF(u.display_name, ''), u.name, ?) shown, e.place, e.r, e.tier, e.games, e.wins, COUNT(*) OVER () total_n
           FROM ranked_season_ends e LEFT JOIN users u ON u.id = e.user_id WHERE e.family = ? AND e.season = ? ORDER BY e.place ${limitSql(at)}`, DELETED_MAKER, fam, want);
        const p = boardPage(run, parsePage(url.searchParams.get('page')));
        const rows = p.rows.map((r) => ({ place: r.place, id: r.id, name: r.name, shown: r.shown, rating: Math.round(r.r), tier: r.tier, games: r.games, wins: r.wins }));
        return json(200, { ...pagedJson({ ...p, rows }), season: want, now: season, past, frozen: true, ...(fam !== 'capture' ? { game: fam } : {}) });
      }
      /* (place: the place rule, rankedStore.ts placeOf: equal shown ratings share a place, 1 2 2 4) */
      const run = (at: At) => this.db.sql.all<{ id: number; name: string; shown: string; r: number; games: number; wins: number; all_n: number; total_n: number; place_n: number }>(
        `SELECT u.id, u.name, COALESCE(NULLIF(u.display_name, ''), u.name) shown, s.r, s.games, s.wins, g.games all_n, COUNT(*) OVER () total_n, RANK() OVER (ORDER BY ROUND(s.r) DESC) place_n FROM ranked_seasons s
         JOIN ranked_ratings g ON g.user_id = s.user_id AND g.family = s.family JOIN users u ON u.id = s.user_id
         WHERE s.family = ? AND s.season = ? AND ${RANKED_BOARD_SQL} ORDER BY s.r DESC, s.user_id ${limitSql(at)}`,
        fam, season, ...rankedBoardArgs(now));
      const p = boardPage(run, parsePage(url.searchParams.get('page')));
      const cuts = rankedCutsOf(this.db, fam, season, now, true);
      const rows = p.rows.map((r) => ({ place: r.place_n, id: r.id, name: r.name, shown: r.shown, rating: Math.round(r.r), tier: cuts ? rankedTierFor(r.r, cuts) : tierFor(r.r).id, games: r.games, wins: r.wins, all: r.all_n }));
      return json(200, { ...pagedJson({ ...p, rows }), season, now: season, past, ...(fam !== 'capture' ? { game: fam } : {}) });
    }
    return json(404, { error: 'Not found.' });
  }

  /* the waiting room's poll carries the ranked status when the page asks for it (?rk=<state>, signed in) */
  async pollFor(user: UserRow | null, url: URL): Promise<{ rk: RankedStatus } | null> {
    const q = url.searchParams;
    if (!this.live || !user || !q.has('rk')) return null;
    return { rk: await this.poll(user.id, q.get('rk'), q.get('rp'), undefined, { mo: q.get('mo'), ia: q.get('ia'), rr: q.get('rr'), rt: q.get('rt') }) };
  }
}
