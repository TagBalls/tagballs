import { limit } from './limits';
import type { UserRow } from './db';
import { limited, limitedAll } from './auth';
import { GUEST_SLOW_MS, LINK_AGE_MS, hasLink } from '../shared/chatRules';
import { isMuted, MUTED_MSG } from './moderation';
import { isKid } from './privacy';
/* (JOINER_SOLO_FAST: its own lines, apart from the joiner's imports below) */
import { JOINER_SOLO_FAST_ON } from '../shared/joinerLive';
import { soloOf } from '../shared/joinerRules';
/* (JOINER_SOLO_NOW: its own lines too) */
/* (JOIN_DIRECT: the found answer's goto, its own lines) */
import { DIRECT_REUSE_MS, type DirectGo } from '../shared/joinDirect';
/* (JOINER_SITOUT_CAP: its own lines too) */
import { JOINER_SITOUT_CAP_ON } from '../shared/joinerLive';
import { capEta } from '../shared/joinerRules';
import { KID_MSG } from '../shared/age';
import type { Queue } from '../shared/maps';
import { CROSS_MAX_MS, REGIONS, accepts, estPing, isRegion, parsePings, parseRegionSet, whereOf, type Pings, type Region, type Where } from './regions';
import { CROSS_REGION_LIVE } from '../shared/findGameLive';
import { WAIT_CHAT_MAX, WAIT_DUEL, WAIT_EGG, ownLine, takesAny, WAIT_HIDE_AT, WAIT_LABEL, WAIT_MAX, WAIT_MIN, WAIT_SHOW_AT, isWaitMode, isWaitSetting, type WaitLine, type WaitMode, type WaitSetting, type WaitView } from '../shared/waiting';
import { networkOf, wakeNetOf } from '../shared/network';
import type { Waker } from '../shared/regionWake';
import { PLACE_HOLD_MS, type HoldAsk } from './placeFresh';
import { JOINER2_ON } from '../shared/joinerLive';
import { JOINER_DECK, JR, deckMode, fitsAt, isJoinerRoom, plan, subPick, type JMode, type JRoom, type JRule, type JWaiter } from '../shared/joinerRules';
import { SEAT_LINE, seatLineOn, type SeatLineView } from '../shared/seatLine';
import { RANKED_BREAK } from '../shared/rankedBreak';
import { NextRate } from './nextRate';

export interface WaitHooks {
  /* hold: this game may be held for a health read (none of its players is spent, placeFresh.ts "An idle site"): World
     sets hold.held when it gives no room for that reason; the pass skips that game and goes on, with no "busy" note */
  freshRoom(o: { region: string; queue: Queue; n: number; wakers?: readonly Waker[]; hold?: HoldAsk }): Promise<string | null> | string | null;
  /* the most people in one public game going now (for hiding the line while games have players) */
  busiest?(): number;
  setting?(): string | null;
  /* `by`: the admin who changed it (the audit log) */
  setSetting?(v: WaitSetting, by?: UserRow): void;
  isAdmin?(u: UserRow): boolean;
  /* more for the public view, the same for everyone: the ranked summary by region while ranked is on (rankedLine.ts
     summary, at most one pass per 5 s; null adds nothing) */
  publicMore?(): Partial<WaitView> | null;
  /* The Casual joiner (JOINER2_LIVE, shared/joinerRules.ts): a fresh joiner room (`pub-…-j…`, World's `once`) in `region`
     for `mode` holding `n` people; null when none can be made */
  joinerRoom?(o: { region: string; mode: JMode; n: number; bots: boolean; wakers?: readonly Waker[]; hold?: HoldAsk }): Promise<string | null> | string | null;
  /* the live joiner rooms (rule 2's open seats) */
  joinerRooms?(): JRoom[];
  /* the plan skipped a lone player due a game, no try made (World's placeRefusals.ts): seated in a game elsewhere, held
     for a people game, or another rule */
  planSkip?(region: string, why: 'here' | 'capped' | 'other'): void;
  /* people seated in live games, by region (the joiner panel's Playing; bots never counted) */
  playing?(): Record<string, number>;
  /* the secret the pool signs its wait tokens with (a page's re-join after a World restart keeps its wait, jToken); none:
     one made per start (a restart then resets waits, as before) */
  secret?(): string | undefined;
  /* (N4) a joiner room's seats and people as its last report has them, for a watcher there asking for a seat; null: World
     does not know it */
  jSeat?(room: string): JSeat | null;
  nextBar?(key: string): 'next-ranked' | 'next-group' | null;
  /* JOIN_DIRECT (shared/joinDirect.ts): the game server's address and a signed ticket for `key`'s seat in `room`, World's
     own checks for a join by name passed (worker.ts jGoto); null: the page takes the hop */
  jGoto?(o: { key: string; room: string; ip: string; headers: Headers; gid: string | null }): Promise<Omit<DirectGo, 'age'> | null>;
}
export interface JSeat { seated: number; teamSize: number; open: boolean; live: boolean; people: readonly { u?: number; g?: string; spec?: boolean }[] }

interface WaitOptions {
  min?: number;
  max?: number;
  /* out of line when not heard from in this long */
  goneMs?: number;
  /* most people in line from one network */
  perIp?: number;
  /* the Casual joiner on (default: the switch, JOINER2_ON) */
  joiner2?: boolean;
  /* the clock (tests) */
  clock?: () => number;
  /* the joiner's own tick (off in tests: they call tick themselves) */
  timers?: boolean;
  /* seats held for everyone the pool sends until they sit (default on; off only as a test's planted control) */
  holds?: boolean;
  /* fairness at odd counts: sit-out credit and who is left out (default on; off only as a test's planted control) */
  fair?: boolean;
  /* S8, the seat line for a joiner room's watchers (default: the switch, shared/seatLine.ts seatLineOn) */
  seatLine?: boolean;
  /* (tests: one part of the fairness off at a time, each a planted mutation) */
  fairOff?: 'credit' | 'last' | 'rooms' | 'settle';
  /* alone with nobody within reach, a bot game at JR.soloAt (default: the switch, JOINER_SOLO_FAST_ON, on) */
  soloFast?: boolean;
  /* alone in its queue and region, a bot game in the pass of the join (default: the switch, JOINER_SOLO_NOW_ON, off) */
  soloNow?: boolean;
  /* the found answer's goto for a page that asks (default: the switch, JOIN_DIRECT_ON, off) */
  direct?: boolean;
  /* no more than JR.capRun bot games in a row, then held for a people game (default: the switch, JOINER_SITOUT_CAP_ON) */
  sitoutCap?: boolean;
}

interface Waiter {
  id: number;
  key: string;
  userId: number | null;
  name: string;
  user?: string;
  mode: WaitMode;
  joined: number;
  seen: number;
  region: string;
  /* the Server they picked, or where they are on auto (regions.ts): which regions' games they can be put in */
  where: Where;
  ip: string;
  /* the tab closed or reloaded: left out of games, and out of line in AWAY_MS unless it polls again */
  away?: boolean;
  /* the last chat line before they got in line: they see only lines after it */
  from: number;
  /* a game with them in it was held for a health read, first at heldAt (set once, only ever moved earlier: a game's
     players take its earliest); holdOver: spent, never held again in this stay in line (placeFresh.ts "An idle site") */
  heldAt?: number;
  holdOver?: true;
  /* the joiner (look: true): its Joiner settings, a ticked set of regions and measured pings (Automatic) */
  look?: { set: Region[] | null; pings: Pings | null };
  /* in the Casual joiner's pool (JOINER2_LIVE): only its rules place them (shared/joinerRules.ts) */
  j2?: true;
  /* its signed wait token (jToken): its page sends it back on a re-join, so a World restart keeps its wait */
  jt?: string;
  /* JOINER_SITOUT_CAP: held for a people game, they chose bots now for this wait (POST /api/wait/bots) */
  botsNow?: true;
  nextNow?: true;
  /* the pass (its jPassAt) could not make their game, or stopped before it, no server free: back in the pool, the view
     says why while no later pass has run */
  noRoom?: number;
  /* the earliest "game by" a view gave this wait, and whether it was solo fast's: a later one says why (view, `later`) */
  byMin?: number;
  bySolo?: boolean;
}

const wakersOf = (players: readonly Waiter[]): Waker[] => players.map((w) => ({ net: wakeNetOf(w.ip), user: w.userId, near: w.where.near ?? null }));

/* the joiner's extras on a join (route: look, regions, home, pings) */
interface LookOpts { set?: Region[] | null; pings?: Pings | null }

interface Sent {
  room: string;
  path: string;
  mode: WaitMode;
  n: number;
  at: number;
  inProgress?: boolean;
  /* made for a joiner's look: turning it down (Stay here) is not a dodge */
  look?: boolean;
  /* the Casual joiner's game: the pages vote bots on (rules 5 and 6) */
  bots?: boolean;
  /* the Casual joiner sent them (a seat or a fresh room), and when they entered the pool (their wait, kept if the seat
     falls through: jBack) */
  j?: true;
  joined?: number;
  /* (join-switch) the pool entry it was, for one seated in a game with bots (here): put back in the pool if the game it
     was sent to stops giving it more people before it gets there (jRecheck) */
  w?: Waiter;
  /* (JOIN_DIRECT) the network it joined the pool from (networkOf), and the goto World answered with (or null) and when */
  net?: string;
  dg?: { at: number; g: Promise<Omit<DirectGo, 'age'> | null> };
}

/* may this person be put in a game in region r: a look's ticked set only; a look on Automatic anywhere within
   CROSS_MAX_MS (measured, else estimated) while CROSS_REGION_LIVE; otherwise the line's own rule (regions.ts accepts) */
function fitsRegion(w: { where: Where; look?: Waiter['look'] }, r: string): boolean {
  if (w.look?.set) return w.look.set.includes(r as Region);
  if (w.look && CROSS_REGION_LIVE && !w.where.picked && isRegion(r)) return r === w.where.region || (w.look.pings?.[r] ?? estPing(w.where, r)) <= CROSS_MAX_MS;
  return accepts(w.where, r);
}

/* A released seat in a ranked game under way (room.ts seat holds): offered to the first person in line who fits. */
export interface OpenSeat {
  room: string;
  region: string;
  /* the rated queue ('egg': the ranked Eggball line, egg6) */
  queue: 'ctf' | 'nf' | 'egg';
  token: string;
  /* until then (ms) the room keeps it for the line; it offers again while the seat stays open */
  until: number;
}

const GONE_MS = limit('waiting.GONE_MS');
/* a joiner room a person was sent to is never offered to them again by rule 2 for this long (a game is 6 min at most) */
const JR_LAST_MS = limit('waiting.JR_LAST_MS');
/* a poll runs the joiner's pass at most this often (joins and the tick always do); the polls' copy of the pool, this old */
const JR_POLL_PASS_MS = limit('waiting.JR_POLL_PASS_MS');
/* a poll sweeps the line at most this often (F7; the tick and every join still sweep) */
const SWEEP_EVERY_MS = limit('waiting.SWEEP_EVERY_MS');
/* the Casual pool's index for what polls show is rebuilt at most this often while the pool changes */
const JR_INDEX_MS = limit('waiting.JR_INDEX_MS');
/* a game made for you is waiting for you this long */
const SENT_MS = limit('waiting.SENT_MS');
const JR_NEXT_RATE = { n: 6, ms: 60_000, wait: 3000 } as const;
/* (join-switch) a joiner room's report counts as now for where someone is seated this long (World's ROOM_STALE_MS,
   server/reportPace.ts: a room reports at once on a join or leave, and drops after three missed beats) */
const ROOM_HEARD_MS = limit('waiting.ROOM_HEARD_MS');
/* the Casual joiner: a refused or lost seat keeps its wait this long for the page's re-join (jBack); someone who left a
   joiner room gets back in by name this long (a reload, a dropped socket); a wait token proves a wait at most this old */
const JR_BACK_MS = limit('waiting.JR_BACK_MS');
const JR_TOKEN_MS = limit('waiting.JR_TOKEN_MS');
/* a sit-out credit's stamp counts this long (a game with bots and back) */
const JR_CREDIT_MS = limit('waiting.JR_CREDIT_MS');
/* (JOINER_SITOUT_CAP) one's game in a joiner room so far (server/waiting.ts jTurns) */
type JTurn = { room: string; at: number; n: number; play: number; people: number; bots: [number, number][]; chose?: true; full?: true };
/* (JOINER_SITOUT_CAP) a stint shorter than this in a game that filled is no sit-out (jTurnEnd) */
const JR_SHORT_MS = limit('waiting.JR_SHORT_MS');
/* a joiner room's region, from its name (`pub-<region>-<line>-j…`) */
const regionOfRoom = (room: string) => /^pub-([a-z]+)-/.exec(room)?.[1] ?? '';
/* (fairness) each wait's tie-break draw: a hash of the key and its first join */
const tieOf = (key: string, joined: number) => {
  let h = 2166136261 ^ joined;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};
const JR_NAMED = { ms: 15_000, live: 2, net: 12, key: 6, win: 10 * 60_000 } as const;
/* joins to the Casual pool per 10 minutes (F3: a pool join happens at Play, at every game's end, on a Joiner settings
   change and after a dropped poll: about 6 in 10 minutes with short games): a signed-in account 60 and a guest 60 (ten
   times that), guests on one network 240 (a class of 30 at 6 each is 180), everyone on one network 600 (a school or a
   phone carrier's shared address with 100 players). The old line keeps its 30 per network */
const JR_JOINS = { win: 10 * 60_000, account: 60, guest: 60, guestNet: 240, net: 600 } as const;
/* guests in the Casual pool from one network (a class of 30 and spares; accounts are not counted by network); the old
   line keeps perIp per exact address */
const JR_NET_GUESTS = limit('waiting.JR_NET_GUESTS');
/* World's own answer to a joiner room's seat it never held, its page goes back to the line (worker.ts match) */
export const JOINER_FULL_MSG = 'That game filled up. Back in line.';
/* (N11, N2) the same for someone the pool did not send there (a friend's Join, a link): no line, just why; a joiner
   game World no longer knows */
export const JOINER_TAKEN_MSG = 'That game is full.';
export const JOINER_GONE_MSG = 'That game has ended.';
/* (jAdmit's answers: in; refused and sent back to the line with the wait kept (the pool sent them); refused) */
type JAdmit = 'ok' | 'back' | 'full';
/* S8: one watcher in a joiner room's seat line (go: when a seat was held for them; m: the untaken turns in a row its seat
   had before, G2; net: a guest's network as last asked from, G1) */
interface LineEntry { key: string; at: number; seen: number; go?: number; m?: number; net?: string }
/* a tab that closed or reloaded keeps its spot this long (a reload polls again within it) */
const AWAY_MS = limit('waiting.AWAY_MS');
const CHAT_KEEP = limit('waiting.CHAT_KEEP');
const MAX_LINE = limit('waiting.MAX_LINE');
const GID_RE = /^[A-Za-z0-9_-]{8,40}$/;
/* queue dodging: 2 games turned down in 10 minutes, 2 minutes out of line */
const DODGE = { max: 2, windowMs: 10 * 60_000, waitMs: 2 * 60_000 };

/* how many of an ascending list are at most v */
function countLE(l: readonly number[] | undefined, v: number) {
  if (!l) return 0;
  let lo = 0;
  let hi = l.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (l[m] <= v) lo = m + 1;
    else hi = m;
  }
  return lo;
}
type Looking = { all: number; by: Record<string, number>; egg: { all: number; by: Record<string, number> } };
interface Idx {
  line: Waiter[];
  len: number;
  ver: number;
  byKey: Map<string, Waiter>;
  counts: Record<WaitMode, number>;
  /* in the line but not in the Casual pool (the old line's people); in the Casual pool and not away */
  old: number;
  j2: number;
  looking: Looking;
}
/* the Casual pool by region and wait bucket (nobody away): who, join times ascending; per region, how many fit it at any
   time; per widening step and region, the join times of those who fit it from that step on */
interface JIdx {
  of: Idx;
  at: number;
  keys: Set<string>;
  jJoined: number[];
  fixed: Map<string, number>;
  steps: Map<string, number[]>[];
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export class Waiting {
  private line: Waiter[] = [];
  private sent = new Map<string, Sent>();
  private seats = new Map<string, OpenSeat>();
  /* turning down a game the line made (Leave line on the Game ready pop-up): DODGE.max in DODGE.windowMs keeps you
     out of line for DODGE.waitMs */
  private dodges = new Map<string, number[]>();
  private chat: WaitLine[] = [];
  private ids = 0;
  private lineIds = 0;
  private starts: number[] = [];
  private matching = false;
  /* a kick that came while a pass ran: one more pass after it */
  private kicked = false;
  /* the one hold timer: at the earliest held player's heldAt + PLACE_HOLD_MS (holdDue); null while nobody is held */
  private holdT: ReturnType<typeof setTimeout> | null = null;
  private holdDue = 0;
  /* the games World held since the last kick or hold timer, by region, line and players: not asked again until then
     (World's answer cannot change before a read lands), so a burst of polls costs World nothing */
  private holdMemo = new Set<string>();
  private busyNote = 0;
  /* auto: games had players last time we looked (hidden until the busiest is down to WAIT_SHOW_AT) */
  private gamesBusy = false;
  private min: number;
  private max: number;
  private goneMs: number;
  private perIp: number;
  /* the Casual joiner (JOINER2_LIVE): on, its clock, its tick, the seats it sent lately per room, each region's next
     deck slot, and its counters (memory only: waits by region and games by rule, nothing stored) */
  readonly j2On: boolean;
  private clock: () => number;
  private timers: boolean;
  private jTimer: ReturnType<typeof setTimeout> | null = null;
  /* F1: a seat held for everyone the pool sent (a seat or a fresh room), by person, until World sees them seated there
     (jReport), they leave, turn it down, are sent elsewhere, or JR.holdMs passes; `joined`: their wait, kept if the seat
     falls through */
  /* (until: when it runs out; pool: the pool sent them, `joined` their wait; net: a stranger's seat taken by name, from
     that network (JR_NAMED); neither: their own seat back by name) */
  private jHold = new Map<string, { room: string; n: number; until: number; joined: number; pool?: true; net?: string; line?: true }>();
  private holds: boolean;
  /* a wait kept for a re-join: refused at the room (full), watching there by mistake, arrived after its end, or its room
     closed; only for someone World itself bumped, never older than JR_TOKEN_MS (N3) */
  private jBack = new Map<string, { joined: number; at: number }>();
  /* (N3) when each one's last wait ended (sent to a game, seated in one, or left the line): a wait token from before it
     is spent */
  private jDone = new Map<string, number>();
  /* fairness at odd counts (shared/joinerRules.ts, "Fairness"). Memory only. jCredit: sit-outs not made up, the last
     one's time and its signed stamp for the page (jc, made when a poll asks); jOut: the last sit-out, the wait it was in
     (one a wait) and the last one before that wait; jOuts: sit-outs counted (a newcomer starts at jOutsFloor, the fewest
     in the pool); jSeatAt: the people game each one last sat down in; jRoomOf: the joiner room each one last played in;
     jEndAt: when a joiner room's game ended; jSpent: when a credit was last made up (an older stamp is spent) */
  private fair: boolean;
  private fairOff: WaitOptions['fairOff'];
  private soloFast: boolean;
  private soloNow: boolean;
  private direct: boolean;
  /* JOINER_SITOUT_CAP (shared/joinerRules.ts "No more than two bot games in a row"). Memory only. jTurn: each one's game
     now (its room, the last report's time and people in it, ms played, ms of it with JR.peopleMin or more people, and
     the spans with fewer; chose: they took bots themselves); jRun: sit-outs in a row, as scripts/joiner-fair-sim.ts
     counts them (a game mostly with fewer than JR.peopleMin people, most of it while a people game played in its region;
     a game they chose bots for neither counts nor ends it); jChose: sent to a game with bots they chose (botsNow), until
     its first report. jPeopleOf / jPeopleN / jPeopleSpans: the joiner rooms with JR.peopleMin or more seated now, how
     many per region, and when each region had one (the last JR_CREDIT_MS) */
  private sitoutCap: boolean;
  private jTurn = new Map<string, JTurn>();
  private jPeopleOf = new Map<string, string>();
  private jPeopleN = new Map<string, number>();
  private jPeopleSpans = new Map<string, [number, number][]>();
  private jRun = new Map<string, { n: number; at: number }>();
  private jChose = new Map<string, number>();
  private bootAt = 0;
  private jRunPre = new Set<string>();
  private jStamp = new Map<string, { s: string; v: string }>();
  private jCredit = new Map<string, { n: number; at: number; jc?: string; stay?: number }>();
  private jOut = new Map<string, { at: number; stay: number; prev?: number }>();
  private jOuts = new Map<string, number>();
  private jOutsFloor = 0;
  /* each one's wait now and the one before it (their first joins), so "sat out on their last turn" is known */
  private jStay = new Map<string, { cur: number; prev?: number; at: number }>();
  private jSeatAt = new Map<string, { room: string; at: number }>();
  private jRoomOf = new Map<string, string>();
  private jEndAt = new Map<string, number>();
  private jSpent = new Map<string, number>();
  /* who is seated in each joiner room now (its last report), and who left one lately (back in by name, jAdmit) */
  private jIn = new Map<string, { keys: Set<string>; at: number; live?: boolean }>();
  private jPlacing = new Map<string, Waiter>();
  /* (line entries marked nextNow, at least: jReport looks for marks only when there may be one) */
  private jMarks = 0;
  /* (Next game, D5 a, the live-room rule: each key's last Next-made game with bots: its room, last heard (made or
     reported), seated there once (`in`), over for them (`done`: ended, left after sitting, closed or not heard
     ROOM_HEARD_MS). jNextRooms: room to the keys whose last one it is. D5 b, the rate, is jNextRate: its own age-only
     log, nextRate.ts; the two share no structure and nothing here shrinks the rate log) */
  private jNextMade = new Map<string, { room: string; heard: number; in?: true; done?: true; asking?: true }>();
  private jNextRate = new NextRate(JR_NEXT_RATE.n, JR_NEXT_RATE.ms);
  private jNextSwept = 0;
  private jNextRooms = new Map<string, Set<string>>();
  /* (join-switch) the joiner room each one was last reported seated in (read through jIn: hereOf), and each joiner room
     whose game had one person seated and bots at its last report while it played: that person */
  private jHere = new Map<string, string>();
  private jAlone = new Map<string, string>();
  private jGone = new Map<string, { room: string; at: number }>();
  private sweptAt = 0;
  private jDeck = new Map<string, number>();
  private jWaits = new Map<string, number[]>();
  private jRules: Record<JRule, number> = { 1: 0, 2: 0, 4: 0, 5: 0, 6: 0 };
  /* left the pool while a pass was making their room (join and leave spam): not sent there */
  private jLeft = new Set<string>();
  /* the joiner room each was last sent to (never sent back there by rule 2), for JR_LAST_MS */
  private jLast = new Map<string, { room: string; at: number; joined: number }>();
  private jPassAt = 0;
  /* S8 (shared/seatLine.ts): each joiner room's watchers in line for a seat, in order; go: when a seat was held for them
     (memory only) */
  private seatLine: boolean;
  private jLines = new Map<string, LineEntry[]>();
  private jBar = new Map<string, Set<string>>();
  private jBarNet = new Map<string, Map<string, Set<string>>>();
  private jMiss = new Map<string, number[]>();
  private jOpen = new Map<string, number>();
  /* S8, G2: per joiner room, the away players World refused while the line held a seat there (back within JR_BACK_MS):
     a seat the line leaves is held for them first (JR_NAMED.ms), so the pool's next pass can't take it first */
  private jOwed = new Map<string, { key: string; until: number }[]>();
  /* P1b (shared/rankedBreak.ts): subs asked for seats a ranked match pulls out of a joiner game's overtime, by ticket:
     the room, the side, the ranked player leaving it (who), until when one is looked for, who was sent (memory only) */
  private jSubs = new Map<string, { room: string; team: 1 | 2; who: string; at: number; until: number; to?: string }>();

  constructor(private hooks: WaitHooks, opts: WaitOptions = {}) {
    this.min = Math.max(2, opts.min ?? WAIT_MIN);
    this.max = Math.max(this.min, opts.max ?? WAIT_MAX);
    this.goneMs = opts.goneMs ?? GONE_MS;
    this.perIp = opts.perIp ?? 8;
    this.j2On = opts.joiner2 ?? JOINER2_ON;
    this.soloFast = this.j2On && (opts.soloFast ?? JOINER_SOLO_FAST_ON);
    this.soloNow = this.j2On && (opts.soloNow ?? false);
    this.direct = this.j2On && (opts.direct ?? false);
    this.sitoutCap = this.j2On && (opts.sitoutCap ?? JOINER_SITOUT_CAP_ON);
    this.clock = opts.clock ?? (() => Date.now());
    this.bootAt = this.clock();
    this.timers = opts.timers ?? true;
    this.holds = opts.holds ?? true;
    this.fair = opts.fair ?? true;
    this.fairOff = opts.fairOff;
    this.seatLine = this.j2On && (opts.seatLine ?? seatLineOn());
  }

  private note(text: string) {
    this.chat.push({ id: ++this.lineIds, from: 0, name: '', text, at: Date.now(), sys: true });
    if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
  }

  /* people not heard from in 30 s leave; old hand-offs go */
  sweep(now = Date.now()) {
    this.sweptAt = now;
    if (this.line.some((w) => now - w.seen > this.goneMs)) this.line = this.line.filter((w) => now - w.seen <= this.goneMs);
    this.holdFollow();
    for (const [k, s] of this.sent) if (now - s.at > SENT_MS) this.sent.delete(k);
    this.starts = this.starts.filter((t) => now - t < 3600_000);
    for (const [k, b] of this.jBack) if (now - b.at > JR_BACK_MS) this.jBack.delete(k);
    for (const [k, h] of this.jHold) if (now >= h.until) this.jHold.delete(k);
    if (this.jDone.size > 5000) for (const [k, t] of this.jDone) if (now - t > JR_TOKEN_MS) this.jDone.delete(k);
    for (const m of [this.jOut, this.jSeatAt, this.jCredit, this.jStay, this.jTurn, this.jRun]) if (m.size > (m === this.jRun ? 1000 : 5000)) for (const [k, t] of m) if (now - t.at > JR_CREDIT_MS) m.delete(k);
    if (this.jStamp.size > 5000) this.jStamp.clear();
    if (this.jRunPre.size > 5000) this.jRunPre.clear();
    if (this.jChose.size > 2000) for (const [k, t] of this.jChose) if (now - t > JR.holdMs) this.jChose.delete(k);
    if (this.jSpent.size > 5000) for (const [k, t] of this.jSpent) if (now - t > JR_CREDIT_MS) this.jSpent.delete(k);
    if (this.jOuts.size > 5000) for (const k of this.jOuts.keys()) if (!this.jOut.has(k)) this.jOuts.delete(k);
    if (this.jEndAt.size > 2000) for (const [r, t] of this.jEndAt) if (now - t > JR_LAST_MS) this.jEndAt.delete(r);
    if (this.jRoomOf.size > 5000) for (const [k, r] of this.jRoomOf) if (!this.jIn.has(r) && !this.jEndAt.has(r)) this.jRoomOf.delete(k);
    if (this.jGone.size > 2000) for (const [k, g] of this.jGone) if (now - g.at > JR_BACK_MS) this.jGone.delete(k);
  }

  members() {
    this.sweep();
    return this.line.map((w) => ({ userId: w.userId, gid: w.userId === null && w.key.startsWith('g:') ? w.key.slice(2) : null, mode: w.mode, joined: w.joined }));
  }

  lookingByRegion(): Looking {
    return this.index().looking;
  }
  private lookingNow(): Looking {
    const count = (fits: (m: WaitMode) => boolean) => {
      const ws = this.line.filter((w) => !w.away && fits(w.mode));
      const by: Record<string, number> = Object.fromEntries(REGIONS.map((r) => [r, 0]));
      for (const w of ws) for (const r of w.look?.set?.length ? w.look.set : [w.region]) if (r in by) by[r]++;
      return { all: ws.length, by };
    };
    /* (casual Eggball's the same way, beside it: the joiner shows how many look for each game in each region) */
    return { ...count((m) => m === 'any' || m === 'ctf' || m === 'nf'), egg: count((m) => m === 'egg') };
  }

  counts(): Record<WaitMode, number> {
    return { ...this.index().counts };
  }

  /* ---------- the line's index (F7: a poll's work does not grow with the line) ---------- */
  /* Two parts. The line's own (exact): everyone by key, the counts, the looks by region, how many are in the Casual pool
     and how many are not; rebuilt when the line changed (a join, a leave, someone away or back, a pass), simple counting
     only. The Casual pool's (for what a poll shows: "game by", the region count, the place): by region and wait bucket
     (joinerRules fitsAt, step by step: fits at any time; within 150 ms from 10 s; within 250 ms from 20 s), so each is a
     few binary searches; rebuilt at most every JR_INDEX_MS while the pool changes. Matching never reads it: a pass reads
     the pool itself */
  private ver = 0;
  private idx: Idx | null = null;
  private jIdx: JIdx | null = null;
  private index(): Idx {
    const i = this.idx;
    if (i && i.line === this.line && i.len === this.line.length && i.ver === this.ver) return i;
    const counts = { any: 0, ctf: 0, nf: 0, duel: 0, egg6: 0, egg: 0 } as Record<WaitMode, number>;
    const byKey = new Map<string, Waiter>();
    let old = 0;
    let j2 = 0;
    for (const w of this.line) {
      counts[w.mode]++;
      byKey.set(w.key, w);
      if (!w.j2) old++;
      else if (!w.away) j2++;
    }
    this.idx = { line: this.line, len: this.line.length, ver: this.ver, byKey, counts, old, j2, looking: this.lookingNow() };
    return this.idx;
  }
  private poolIndex(now: number): JIdx {
    const i = this.index();
    const j = this.jIdx;
    if (j && (j.of === i || (now - j.at < JR_INDEX_MS && now >= j.at))) return j;
    const jJoined: number[] = [];
    const keys = new Set<string>();
    const fixed = new Map<string, number>();
    const steps = JR.widen.map(() => new Map<string, number[]>());
    for (const w of this.line) {
      if (!w.j2 || w.away) continue;
      jJoined.push(w.joined);
      keys.add(w.key);
      const jw = this.jWaiter(w);
      if (jw.set) for (const r of jw.set) fixed.set(r, (fixed.get(r) ?? 0) + 1);
      else {
        fixed.set(jw.home, (fixed.get(jw.home) ?? 0) + 1);
        if (jw.pinned) continue;
        for (const [r, ms] of Object.entries(jw.ping)) {
          if (r === jw.home) continue;
          const k = JR.widen.findIndex((st) => ms <= st.ms);
          if (k < 0) continue;
          const m = steps[k];
          const l = m.get(r) ?? [];
          l.push(w.joined);
          m.set(r, l);
        }
      }
    }
    jJoined.sort((x, y) => x - y);
    for (const m of steps) for (const l of m.values()) l.sort((x, y) => x - y);
    this.jIdx = { of: i, at: now, keys, jJoined, fixed, steps };
    return this.jIdx;
  }
  private find(key: string) {
    const i = this.idx;
    /* (the line changed since the last index: one plain look, as before; the next poll's view rebuilds it) */
    if (!i || i.line !== this.line || i.len !== this.line.length || i.ver !== this.ver) return this.line.find((w) => w.key === key);
    return i.byKey.get(key);
  }
  /* people in the Casual pool who fit region r at time t (joinerRules fitsAt, counted from the index) */
  private fitN(i: JIdx, r: string, t: number) {
    let n = i.fixed.get(r) ?? 0;
    JR.widen.forEach((s, k) => (n += countLE(i.steps[k].get(r), t - s.at)));
    return n;
  }
  /* joinerRules gameBy from the index ("0:12 · game by 0:30"): the same answer, without reading the pool, but never
     `now`: past the rules' time it stays that time and the view says why. `inIdx`: this waiter is counted in the index already */
  private gameByIdx(w: JWaiter, now: number, inIdx: boolean) {
    const i = this.poolIndex(now);
    const tq = Math.max(now, w.joined + JR.shortAt);
    let best = 0;
    for (const r of w.set && w.set.length ? w.set : [w.home, ...Object.keys(w.ping)]) if (fitsAt(w, r, tq)) best = Math.max(best, this.fitN(i, r, tq) + (inIdx ? 0 : 1));
    const oldest = Math.min(w.joined, i.jJoined[0] ?? w.joined);
    const by = best >= JR.peopleMin ? oldest + JR.peopleAt : best >= JR.shortMin ? Math.min(w.joined, oldest) + JR.shortAt : w.joined + JR.aloneAt;
    return Math.min(by, w.joined + JR.aloneAt);
  }
  /* JOINER_SOLO_FAST: alone in the pool with nobody within reach, "game by 0:03" (null: the rules' gameBy). Read only
     while the pool holds this one waiter */
  private soloBy(w: JWaiter, now: number, inIdx: boolean): number | null {
    if (!this.soloFast || !inIdx || this.index().j2 !== 1 || now - w.joined >= JR.aloneAt) return null;
    return soloOf(w, [w], this.jRoomsNow(now), this.hooks.playing?.() ?? {}, this.heldNow(now)) ? w.joined + JR.soloAt : null;
  }
  private jRoomsSeen: { at: number; rooms: readonly JRoom[] } | null = null;
  private jRoomsNow(now: number): readonly JRoom[] {
    const s = this.jRoomsSeen;
    if (s && now >= s.at && now - s.at < JR_POLL_PASS_MS * 2) return s.rooms;
    const rooms = this.hooks.joinerRooms?.() ?? [];
    this.jRoomsSeen = { at: now, rooms };
    return rooms;
  }
  /* the region where the most could play with this waiter now, and how many (it included): the circle's "1 of 4 ·
     US West" for the Casual pool, from the index */
  private jWith(w: JWaiter, now: number, inIdx: boolean): { region: string; n: number } {
    const i = this.poolIndex(now);
    let best = { region: w.home, n: 0 };
    for (const r of w.set && w.set.length ? w.set : [w.home, ...Object.keys(w.ping)]) {
      if (!fitsAt(w, r, now)) continue;
      const n = this.fitN(i, r, now) + (inIdx ? 0 : 1);
      if (n > best.n) best = { region: r, n };
    }
    return { region: best.region, n: Math.max(1, best.n) };
  }
  /* the next time a rule could fire in the pool without anyone new (joinerRules nextDue: each waiter's 10, 20 and 30 s);
     after a pass or a join only, never on a poll */
  private jNextDue(now: number): number | null {
    let due: number | null = null;
    /* (JOINER_SOLO_FAST: one waiter alone in the pool, also at JR.soloAt) */
    const solo = this.soloFast && this.index().j2 === 1;
    for (const w of this.line) {
      if (!w.j2 || w.away) continue;
      for (const t of solo ? [JR.soloAt, JR.peopleAt, JR.shortAt, JR.aloneAt] : [JR.peopleAt, JR.shortAt, JR.aloneAt]) {
        const at = w.joined + t;
        if (at > now && (due === null || at < due)) due = at;
      }
    }
    return due;
  }

  /* who could play `mode` together: that line and, for a Capture line, the "any mode" one (Capture's wait; never a
     duel or an Eggball game), first come first served */
  private pool(mode: WaitMode) {
    return this.line.filter((w) => !w.away && !w.j2 && (w.mode === mode || (takesAny(mode) && w.mode === 'any'))).sort((a, b) => a.joined - b.joined || a.id - b.id);
  }

  /* people a game needs, and takes at most */
  private minOf = (mode: WaitMode) => (mode === 'duel' ? WAIT_DUEL : mode === 'egg6' ? WAIT_EGG.min : this.min);
  private maxOf = (mode: WaitMode) => (mode === 'duel' ? WAIT_DUEL : mode === 'egg6' ? WAIT_EGG.max : this.max);

  /* how many more until a game starts for someone in `mode` */
  private need(mode: WaitMode) {
    const best = mode === 'any' ? Math.max(this.near(this.pool('ctf')).players.length, this.near(this.pool('nf')).players.length) : this.near(this.pool(mode)).players.length;
    return Math.max(0, this.minOf(mode) - best);
  }

  /* The region where the most of `pool` can play together (in line order): someone who picked a Server only in
     that region, on auto also a near enough one (regions.ts accepts). Ties: the one most of them are in, then
     whoever waited longest. */
  private near(pool: Waiter[]): { region: string; players: Waiter[] } {
    let best: { region: string; players: Waiter[]; home: number } = { region: pool[0]?.region ?? 'wnam', players: [], home: 0 };
    const regions = new Set<string>(pool.flatMap((w) => [w.region, ...(w.look?.set ?? [])]).filter((r) => (REGIONS as readonly string[]).includes(r)));
    for (const r of regions) {
      const players = pool.filter((w) => fitsRegion(w, r));
      const home = players.filter((w) => w.region === r).length;
      if (players.length > best.players.length || (players.length === best.players.length && (home > best.home || (home === best.home && (players[0]?.joined ?? 0) < (best.players[0]?.joined ?? 0))))) best = { region: r, players, home };
    }
    /* regions this doesn't know (tests, development): everyone together, as before */
    if (!best.players.length) best = { region: this.regionOf(pool), players: pool, home: 0 };
    return best;
  }

  private guestName() {
    const used = new Set(this.line.map((w) => w.name.toLowerCase()));
    for (let i = 0; i < 40; i++) {
      const n = 1 + Math.floor(Math.random() * 99);
      if (!used.has(`some ball ${n}`)) return `Some Ball ${n}`;
    }
    let n = 100;
    while (used.has(`some ball ${n}`)) n++;
    return `Some Ball ${n}`;
  }

  /* Gets in line (or changes mode, keeping your place in time). A string is why not. */
  /* (since: the Casual pool's kept wait for a new entry, the route's checked token or jBack; never after now) */
  join(key: string, user: UserRow | null, mode: WaitMode, at: string | Where, ip: string, now = Date.now(), look?: LookOpts, j2 = false, since?: number): Waiter | string {
    const where: Where = typeof at === 'string' ? { region: at as Where['region'], picked: false } : at;
    const region = where.region;
    this.sent.delete(key);
    this.jHold.delete(key);
    const had = this.find(key);
    this.ver++;
    if (had) {
      had.seen = now;
      had.away = false;
      had.region = region;
      had.where = where;
      had.look = look ? { set: look.set ?? null, pings: look.pings ?? null } : undefined;
      if (had.mode !== mode) had.mode = mode;
      if (j2) had.j2 = true;
      else delete had.j2;
      return had;
    }
    if (this.line.length >= MAX_LINE) return 'The line is full. Try again in a minute.';
    /* (the Casual pool: guests by network, a class's worth; accounts never by network. The old line: per address) */
    if (j2 && this.j2On) {
      const net = networkOf(ip);
      if (!user && ip && this.line.filter((w) => w.j2 && w.userId === null && networkOf(w.ip) === net).length >= JR_NET_GUESTS) return 'Too many guests in line from your network. Sign in to play.';
    } else if (ip && this.line.filter((w) => w.ip === ip).length >= this.perIp) return 'Too many people in line from your network.';
    const w: Waiter = {
      id: ++this.ids, key, userId: user?.id ?? null, name: user ? user.display_name || user.name : this.guestName(), user: user?.name,
      mode, joined: j2 && since !== undefined && since <= now ? since : now, seen: now, region, where, ip, from: this.lineIds, ...(look ? { look: { set: look.set ?? null, pings: look.pings ?? null } } : {}), ...(j2 ? { j2: true as const } : {}),
    };
    this.line.push(w);
    return w;
  }

  /* out of line, and a game made for you is given up (a dodge, unless it was a seat in a game under way) */
  leave(key: string, now = Date.now()) {
    if (this.matching) this.jLeft.add(key);
    this.line = this.line.filter((w) => w.key !== key);
    this.holdFollow();
    this.jHold.delete(key);
    this.jBack.delete(key);
    if (this.j2On) this.jEnd(key, this.clock());
    const s = this.sent.get(key);
    if (s && !s.inProgress && !s.look) this.dodges.set(key, [...(this.dodges.get(key) ?? []).filter((t) => now - t < DODGE.windowMs), now]);
    this.sent.delete(key);
  }
  /* still kept out after turning games down: ms left, else 0 */
  dodgeWait(key: string, now = Date.now()) {
    const d = (this.dodges.get(key) ?? []).filter((t) => now - t < DODGE.windowMs);
    if (d.length < DODGE.max) return 0;
    return Math.max(0, d[d.length - 1] + DODGE.waitMs - now);
  }

  /* the tab closed or reloaded: not put in a game, out of line in a few seconds unless it polls again */
  away(key: string, now = Date.now()) {
    const w = this.find(key);
    if (!w) return;
    this.ver++;
    w.away = true;
    w.seen = Math.min(w.seen, now - this.goneMs + AWAY_MS);
  }

  /* A ranked game's released seat (room.ts): the first in that queue's line (or Any) who can play in its region gets
     a "Join a ranked game in progress" pop-up. Someone in line at once, or the next poll. */
  offerSeat(o: OpenSeat, now = Date.now()) {
    if ((o.queue !== 'ctf' && o.queue !== 'nf' && o.queue !== 'egg') || typeof o.token !== 'string' || !/^[a-z0-9]{8,32}$/.test(o.token) || typeof o.room !== 'string') return false;
    this.seats.set(o.token, { room: o.room, region: o.region, queue: o.queue, token: o.token, until: Math.min(now + 60_000, Number(o.until) || now + 30_000) });
    this.fillSeats(now);
    return true;
  }
  private fillSeats(now = Date.now()) {
    for (const [token, seat] of this.seats) {
      if (now > seat.until) {
        this.seats.delete(token);
        continue;
      }
      const w = this.pool(seat.queue === 'egg' ? 'egg6' : seat.queue).find((x) => x.region === seat.region || fitsRegion(x, seat.region));
      if (!w) continue;
      this.seats.delete(token);
      this.line = this.line.filter((x) => x.key !== w.key);
      this.sent.set(w.key, { room: seat.room, path: `/play?room=${encodeURIComponent(seat.room)}&seat=${token}`, mode: seat.queue === 'egg' ? 'egg6' : seat.queue, n: 1, at: now, inProgress: true });
    }
    this.holdFollow();
  }

  /* Starts every game the line can fill: the mode with the most people who fit it first. */
  /* (soft: from a poll: the joiner's pass at most every JR_POLL_PASS_MS, its tick and joins do the rest) */
  async match(soft = false): Promise<number> {
    if (this.matching) return 0;
    this.matching = true;
    this.jLeft.clear();
    let made = 0;
    /* (a poll that runs no pass leaves the timer as it is: its cost does not grow with the pool, F7) */
    let passed = !soft;
    this.fillSeats();
    try {
      const due = !soft || this.clock() - this.jPassAt >= JR_POLL_PASS_MS;
      if (due && (this.jLines.size || this.jSubs.size)) this.jLinePass(this.clock());
      if (this.j2On && this.index().j2 && due) {
        passed = true;
        made += await this.joinerPass();
      } else if (due && (this.jLines.size || this.jSubs.size)) this.jPassAt = this.clock();
      /* (players whose game was held this pass: left out of the rest of it; the hold's end runs a pass, kick or holdT) */
      const heldKeys = new Set<string>();
      for (let guard = 0; guard < 50; guard++) {
        /* (with the Casual joiner on, nobody in the old line: nothing more to read) */
        if (this.j2On && !this.index().old) break;
        /* per mode, the people who can play together in one region (near: picked Servers, distance) */
        const pools = (['ctf', 'nf', 'duel', 'egg6', 'egg'] as const).map((m) => ({ mode: m, ...this.near(heldKeys.size ? this.pool(m).filter((w) => !heldKeys.has(w.key)) : this.pool(m)) })).filter((p) => p.players.length >= this.minOf(p.mode));
        if (!pools.length) break;
        /* the bigger crowd, then whoever has waited longest */
        pools.sort((a, b) => b.players.length - a.players.length || a.players[0].joined - b.players[0].joined);
        const { mode, region } = pools[0];
        const players = pools[0].players.slice(0, this.maxOf(mode));
        /* a game in the picked mode if anyone picked it, else any mode */
        const queue: WaitMode = players.some((w) => w.mode === mode) ? mode : 'any';
        const keys = new Set(players.map((w) => w.key));
        this.line = this.line.filter((w) => !keys.has(w.key));
        let room: string | null = null;
        const ask = { held: false };
        try {
          room = await this.askHeld(`l|${region}|${queue}`, players, (hold) => this.hooks.freshRoom({ region, queue, n: players.length, wakers: wakersOf(players), ...(hold ? { hold } : {}) }), ask);
        } catch (e) {
          console.error('waiting room: could not make a game', e);
        }
        if (!room) {
          /* back in line where they were; try again on the next poll (held: the rest of this pass goes on) */
          this.line.push(...players.filter((w) => !this.jLeft.has(w.key) && !this.line.some((x) => x.key === w.key)));
          if (ask.held) {
            for (const w of players) heldKeys.add(w.key);
            continue;
          }
          if (Date.now() - this.busyNote > 60_000) this.note('Servers are busy. Still waiting.');
          this.busyNote = Date.now();
          break;
        }
        const now = Date.now();
        const path = `/play?room=${encodeURIComponent(room)}`;
        for (const w of players) this.sent.set(w.key, { room, path, mode: queue, n: players.length, at: now, ...(w.look ? { look: true } : {}) });
        this.starts.push(now);
        made++;
        this.note(`${players.length} players went into a ${queue === 'any' ? 'game' : WAIT_LABEL[queue].toLowerCase() + ' game'}.`);
      }
    } finally {
      this.matching = false;
      if (passed) this.arm();
      this.armHold();
      if (this.kicked) (this.kicked = false, void this.match().catch(() => {}));
    }
    return made;
  }
  /* ---------- games held for a health read (the states and the bound: placeFresh.ts "An idle site") ---------- */

  /* is anyone in line held now (World asks before it kicks; during a pass its players are out of the line: yes) */
  private holdFollow() {
    if (this.holdT !== null && !this.matching) this.armHold();
  }
  holding(): boolean {
    return this.matching || this.line.some((w) => w.heldAt !== undefined && !w.holdOver);
  }
  /* a Dedicated process's health read landed while someone is held (World's holdKick): every held game is asked again
     in a pass now, or right after the one running */
  kick() {
    this.holdMemo.clear();
    if (this.matching) this.kicked = true;
    else if (this.holding()) void this.match().catch(() => {});
  }
  /* ask for a game's room. It may be held only while none of its players is spent (by the timer's mark, or by the
     clock); held: all its players take its earliest heldAt, and until the next kick or hold timer the same game is
     not asked again. out.held: no room because it is held */
  private async askHeld(id: string, players: readonly Waiter[], make: (hold?: HoldAsk) => Promise<string | null> | string | null, out: { held: boolean }): Promise<string | null> {
    const now = this.clock();
    for (const w of players) if (w.heldAt !== undefined && !w.holdOver && now >= w.heldAt + PLACE_HOLD_MS) w.holdOver = true;
    if (players.some((w) => w.holdOver)) return make();
    const memo = `${id}|${players.map((w) => w.key).sort().join()}`;
    if (!this.holdMemo.has(memo)) {
      const hold: HoldAsk = {};
      const room = await make(hold);
      if (room || !hold.held) return room;
    }
    let at = Infinity;
    for (const w of players) if (w.heldAt !== undefined) at = Math.min(at, w.heldAt);
    if (at === Infinity) at = now;
    for (const w of players) w.heldAt = at;
    this.holdMemo.add(memo);
    out.held = true;
    return null;
  }
  private armHold() {
    let due = Infinity;
    for (const w of this.line) if (w.heldAt !== undefined && !w.holdOver) due = Math.min(due, w.heldAt + PLACE_HOLD_MS);
    if (due === Infinity) this.holdMemo.clear();
    if (this.holdT !== null && (due !== this.holdDue || !this.timers)) (clearTimeout(this.holdT), (this.holdT = null));
    if (due === Infinity || this.holdT !== null || !this.timers) return;
    this.holdDue = due;
    this.holdT = setTimeout(() => {
      this.holdT = null;
      for (const w of this.line) if (w.heldAt !== undefined && w.heldAt + PLACE_HOLD_MS <= due) w.holdOver = true;
      this.holdMemo.clear();
      if (this.matching) this.kicked = true;
      else void this.match().catch(() => {});
    }, Math.min(PLACE_HOLD_MS, Math.max(0, due - this.clock())));
  }

  /* ---------- the Casual joiner (JOINER2_LIVE; the rules: shared/joinerRules.ts) ---------- */

  /* a pool entry as the rules see it: its regions (a ticked set; My region only or a picked Server pins it) and round
     trips (measured by the page, else estimated from where it is) */
  private hereOf(key: string, now: number): { room: string; others: number } | undefined {
    const room = this.jHere.get(key);
    const v = room ? this.jIn.get(room) : undefined;
    if (!room || !v || v.keys.size !== 1 || !v.keys.has(key) || this.jAlone.get(room) !== key || now - v.at > ROOM_HEARD_MS) return undefined;
    return { room, others: 0 };
  }
  /* Next game (D2 f): seated in a joiner room whose last report was live, heard within ROOM_HEARD_MS, its end not past
     (by the room list as the last pass read it): the press is early, World has not heard that game end yet */
  private liveSeat(key: string, now: number): boolean {
    const room = this.jHere.get(key);
    const v = room ? this.jIn.get(room) : undefined;
    if (!room || !v?.live || !v.keys.has(key) || now - v.at > ROOM_HEARD_MS) return false;
    const r = this.jRoomsSeen?.rooms.find((x) => x.id === room);
    return !(r && typeof r.ends === 'number' && r.ends <= now);
  }
  private jWaiter(w: Waiter): JWaiter {
    const ping: Record<string, number> = {};
    for (const r of REGIONS) ping[r] = w.look?.pings?.[r] ?? (isRegion(w.where.region) ? estPing(w.where, r) : 999);
    const last = this.jLast.get(w.key);
    const o = this.fair ? this.jOut.get(w.key) : undefined;
    const st = this.fair ? this.jStay.get(w.key) : undefined;
    const fair = this.fair ? { credit: this.fairOff === 'credit' ? undefined : this.jCredit.get(w.key)?.n, outLast: this.fairOff !== 'last' && !!o && st?.cur === w.joined && st.prev !== undefined && o.stay === st.prev, outs: this.jOuts.get(w.key) ?? this.jOutsFloor, lastOut: o && (o.stay === w.joined ? o.prev : o.at), seatedAt: this.jSeatAt.get(w.key)?.at, tie: tieOf(w.key, w.joined) } : {};
    const cap = this.sitoutCap && !w.botsNow && this.runOf(w.key, w.joined, this.clock()) >= JR.capRun;
    const nx = this.nextOn(w);
    const here = this.j2On && !nx ? this.hereOf(w.key, this.clock()) : undefined;
    return { key: w.key, joined: w.joined, home: w.region, set: w.look?.set?.length ? w.look.set : null, pinned: !w.look?.set?.length && w.where.picked, ping, ...(last && this.clock() - last.at < JR_LAST_MS ? { not: last.room } : {}), ...fair, ...(cap ? { cap: true } : {}), ...(here ? { here } : {}), ...(nx ? { now: true } : {}) };
  }
  /* Next game pressed and its game of its own allowed now (D5): the key's last Next-made game with bots is over for it,
     and fewer than JR_NEXT_RATE.n made for it in JR_NEXT_RATE.ms */
  private nextOn(w: Waiter): boolean {
    if (!w.nextNow) return false;
    const now = this.clock();
    return !this.nextLive(w.key, now) && this.nextWait(w.key, now) === 0;
  }
  /* (the key's last Next-made game with bots still live for it: not ended, not left, not closed, heard lately) */
  private nextLive(key: string, now: number): boolean {
    const e = this.jNextMade.get(key);
    if (!e || e.done) return false;
    if (now - e.heard <= ROOM_HEARD_MS) return true;
    this.nextDone(key, e);
    return false;
  }
  private nextDone(key: string, e: { room: string; done?: true; asking?: true }) {
    e.done = true;
    delete e.asking;
    const ks = this.jNextRooms.get(e.room);
    if (ks && ks.delete(key) && !ks.size) this.jNextRooms.delete(e.room);
  }
  /* (invariant 10: a Next-made room ask issued for the key: counted now in the rate log, live (`asking`) until bound
     or failed; the stamp goes by age alone) */
  private nextAsk(key: string, now: number) {
    this.jNextRate.allow(key, now);
    const was = this.jNextMade.get(key);
    if (was && !was.done) this.nextDone(key, was);
    this.jNextMade.set(key, { room: '', heard: now, asking: true });
  }
  private nextBind(key: string, room: string, at: number) {
    const e = this.jNextMade.get(key);
    if (!e || !e.asking) return;
    delete e.asking;
    delete e.done;
    e.room = room;
    e.heard = at;
    const ks = this.jNextRooms.get(room) ?? new Set<string>();
    ks.add(key);
    this.jNextRooms.set(room, ks);
  }
  /* (bounded maps: at most every 5 s, a live-room entry goes once its room is over for the key (ended, left, closed, or
     not heard ROOM_HEARD_MS), never while its ask is out; jNextRooms loses a key as its room goes over. The rate log
     is pruned by age alone: a key goes once its newest creation is JR_NEXT_RATE.ms old) */
  nextSweep(now = this.clock(), force = false) {
    if (!force && now - this.jNextSwept < 5_000) return;
    this.jNextSwept = now;
    for (const k of [...this.jNextMade.keys()]) {
      const e = this.jNextMade.get(k)!;
      if (e.asking) continue;
      if (!this.nextLive(k, now)) this.jNextMade.delete(k);
    }
    this.jNextRate.prune(now);
    for (const [r, ks] of this.jNextRooms) if (!ks.size) this.jNextRooms.delete(r);
  }
    /* (ms until the key may have another Next-made room by the rate cap; 0: now) */
  private nextWait(key: string, now: number): number {
    return this.jNextRate.wait(key, now);
  }
  private jPool() {
    return this.line.filter((w) => w.j2 && !w.away);
  }
  /* seats held per room now: everyone the pool sent there and not seated yet, and seats taken by name not reported yet
     (jHold, JR.holdMs and JR_NAMED.ms at most) */
  heldNow(now = this.clock()): Map<string, number> {
    const out = new Map<string, number>();
    for (const [k, h] of this.jHold) {
      if (now >= h.until) {
        this.jHold.delete(k);
        continue;
      }
      out.set(h.room, (out.get(h.room) ?? 0) + h.n);
    }
    return out;
  }
  /* (line: a seat held for a watcher in a room's seat line, S8, kept while they watch and never renewed) */
  private hold(key: string, room: string, n: number, joined: number, until: number, o: { pool?: true; net?: string; line?: true } = {}) {
    if (this.holds) this.jHold.set(key, { room, n, until, joined, ...o });
  }
    /* (N3) this one's wait ended now: a wait token minted before it no longer counts */
  private jEnd(key: string, now: number) {
    this.jDone.set(key, now);
  }
  /* (N3) a wait kept for a re-join (someone World bumped): never older than a token could prove */
  private keepWait(key: string, joined: number, now: number) {
    this.jBack.set(key, { joined: Math.max(joined, now - JR_TOKEN_MS), at: now });
  }
  /* the pool sent this one to `room` (a hold, the send, or its record lately, N10): their wait then, else undefined */
  private poolWait(key: string, room: string, now: number): number | undefined {
    const h = this.jHold.get(key);
    if (h?.room === room && h.pool && now < h.until) return h.joined;
    const s = this.sent.get(key);
    if (s?.j && s.room === room && s.joined !== undefined && now - s.at <= SENT_MS) return s.joined;
    const l = this.jLast.get(key);
    return l?.room === room && now - l.at < JR_BACK_MS ? l.joined : undefined;
  }
  /* (N2) the pool's hold and send for `room` let go; someone the pool sent keeps their wait for the line (jBack) */
  private jRelease(key: string, room: string, now: number, keep: boolean): boolean {
    const kept = this.poolWait(key, room, now);
    if (this.jHold.get(key)?.room === room) this.jHold.delete(key);
    if (this.sent.get(key)?.room === room) this.sent.delete(key);
    if (keep && kept !== undefined) this.keepWait(key, kept, now);
    return kept !== undefined;
  }

  /* World heard a joiner room's report (worker.ts reportOne): who is in it (its people, `spec` for a spectator) and its
     seats (cap: two teams). Someone held a seat for, now seated in a live game: the hold and the send are done. Watching
     there while it was full, or arrived after its game ended: the hold goes and, if the pool sent them, their wait is kept
     for their page's re-join (jBack). Watching with a seat free is their own choice: the hold goes, no kept wait (N3).
     Who left it is remembered a moment, so a reload or a dropped socket gets back in (jAdmit) */
  /* (bots: the bots in it, its report's count; join-switch's "alone with bots", hereOf) */
  jReport(room: string, people: readonly { u?: number; g?: string; spec?: boolean }[] | undefined, phase: string, now = this.clock(), cap = 8, bots = 0) {
    if (!this.j2On) return;
    const live = phase === 'countdown' || phase === 'playing' || phase === 'overtime';
    const seated = new Set<string>();
    const keyOf = (p: { u?: number; g?: string }) => (Number.isInteger(p.u) ? `u:${p.u}` : typeof p.g === 'string' && p.g ? `g:${p.g}` : null);
    for (const p of people ?? []) if (!p.spec) seated.add(keyOf(p) ?? '');
    seated.delete('');
    const full = seated.size >= cap;
    /* (Next game, D5: a key's last Next-made room is over for it once its game ended, or it sat there and left) */
    const nk = this.jNextRooms.get(room);
    if (nk)
      for (const k of [...nk]) {
        const e = this.jNextMade.get(k);
        if (!e || e.room !== room) { nk.delete(k); continue; }
        e.heard = now;
        if (phase === 'ended' || (e.in && !seated.has(k))) this.nextDone(k, e);
        else if (seated.has(k) && live) e.in = true;
      }
    for (const p of people ?? []) {
      const key = keyOf(p);
      if (!key) continue;
      const h = this.jHold.get(key);
      if (!h || h.room !== room) continue;
      if (!p.spec && live) {
        this.jHold.delete(key);
        if (this.sent.get(key)?.room === room) this.sent.delete(key);
      } else if (h.line && p.spec && live) {
        continue;
      } else this.jRelease(key, room, now, !live || full);
    }
    /* (fairness: where each one plays and when its game ended; seated in a people game, the sit-outs are made up) */
    if (this.fair && live) {
      for (const k of seated) this.jRoomOf.set(k, room);
      if (seated.size >= JR.peopleMin)
        for (const k of seated) {
          if (this.jSeatAt.get(k)?.room !== room) this.jSeatAt.set(k, { room, at: now });
          if (this.jCredit.delete(k)) this.jSpent.set(k, now);
        }
    } else if (this.fair && phase === 'ended' && !this.jEndAt.has(room)) this.jEndAt.set(room, now);
    /* (S8: a watcher in this room's line now seated, or no longer in it, is out of the line, the seat held for one who
       left let go at once; seated, their one turn is back (jBar); the game over, the line and the turns go) */
    const L = this.jLines.get(room);
    if (L) {
      const watching = new Set<string>();
      if (live) for (const p of people ?? []) if (p.spec) watching.add(keyOf(p) ?? '');
      const ended: LineEntry[] = [];
      let left = L.filter((x) => {
        if (watching.has(x.key)) return true;
        if (!seated.has(x.key) && this.lineHold(x.key, room, now)) this.jHold.delete(x.key);
        if (live && x.go !== undefined) ended.push(x);
        return false;
      });
      /* (G1, G2: a turn over by leaving the room, not seated: not taken) */
      for (const x of ended) this.lineMissed(room, x, now, seated.has(x.key));
      left = left.filter((x) => !this.netBarred(room, x));
      if (left.length) this.jLines.set(room, left);
      else this.jLines.delete(room);
    }
    const bar = this.jBar.get(room);
    if (bar && live) for (const k of seated) bar.delete(k);
    if (!live) this.jBar.delete(room);
    /* (G1: a turn seen taken late, its seat reported after its hold ran out, bars no network) */
    const nets = this.jBarNet.get(room);
    if (nets && live)
      for (const [n, ks] of [...nets]) {
        for (const k of seated) ks.delete(k);
        if (!ks.size) nets.delete(n);
      }
    if (!live) this.jLineGameOver(room);
    const was = this.jIn.get(room);
    if (this.sitoutCap) {
      this.jPeopleSet(room, live && seated.size >= JR.peopleMin, now);
      this.jTurns(room, was?.keys, seated, live, now);
    }
    if (was) for (const k of was.keys) if (!seated.has(k)) this.jGone.set(k, { room, at: now });
    if (seated.size) this.jIn.set(room, { keys: seated, at: now, live });
    else this.jIn.delete(room);
    for (const k of seated) this.jHere.set(k, room);
    /* (Next game, D3: seated in a live game, a mark on the key's line entry goes) */
    if (live && this.jMarks) for (const k of seated) {
      const e = this.find(k);
      if (e?.nextNow) {
        delete e.nextNow;
        this.jMarks--;
        this.ver++;
      }
    }
    if (live) {
      if (seated.size === 1 && bots > 0) this.jAlone.set(room, [...seated][0]);
      else this.jAlone.delete(room);
    }
    if (this.jAlone.size > 2000) for (const r of this.jAlone.keys()) if (!this.jIn.has(r)) this.jAlone.delete(r);
    if (this.jHere.size > 5000) for (const [k, r] of this.jHere) if (!this.jIn.get(r)?.keys.has(k)) this.jHere.delete(k);
    /* (a room that stopped reporting without closing, a crash: forgotten after 15 minutes) */
    if (this.jIn.size > 2000) for (const [r, v] of this.jIn) if (now - v.at > JR_LAST_MS) this.jIn.delete(r);
  }
  /* A join to a joiner room by name (worker.ts match): a room never takes more people than seats. Only a real socket
     join with a browser id or an account (sock, key; N1, N7). In: someone seated in it; someone it holds a seat for while
     its one game is on (the hold renewed, N5; a finished room's next game refuses them, N8); someone back within
     JR_BACK_MS of leaving it (a reload, a dropped socket) or the pool sent here lately (a slow page, N10), while a seat is
     free (N6); else a free seat nobody holds (a friend's Join, a link), held JR_NAMED.ms, at most JR_NAMED.live per
     network (N1). Refused: 'back' for someone the pool sent here (their wait kept for the line), else 'full'. `open`:
     its one game has not ended and takes people (countdown, playing); `live`: not ended (overtime too) */
  jAdmit(key: string | null, room: string, f: { seated: number; teamSize: number; open: boolean; inRoom: boolean; live?: boolean; sock?: boolean; net?: string }, now = this.clock()): JAdmit {
    if (!key) return 'full';
    if (f.inRoom) return 'ok';
    /* (a request that never became a socket changes nothing: no hold made, kept or let go) */
    if (!f.sock) return 'full';
    const live = f.live ?? f.open;
    if (this.jLines.has(room)) this.jLinePass(now, room);
    const h = this.jHold.get(key);
    if (h && h.room === room && now < h.until && live) {
      if (!h.line) h.until = Math.max(h.until, now + JR_NAMED.ms);
      this.jEnd(key, now);
      return 'ok';
    }
    const free = f.open ? f.teamSize * 2 - Math.max(0, f.seated) - (this.heldNow(now).get(room) ?? 0) : 0;
    const pool = this.poolWait(key, room, now);
    if (free >= 1) {
      const gone = this.jGone.get(key);
      const back = gone?.room === room && now - gone.at < JR_BACK_MS;
      if (back || pool !== undefined) {
        this.hold(key, room, 1, pool ?? now, now + JR_NAMED.ms, pool !== undefined ? { pool: true } : {});
      } else {
        /* (a stranger by name: JR_NAMED's caps, counted only when a hold is made) */
        const net = f.net ?? '';
        let mine = 0;
        for (const x of this.jHold.values()) if (x.net === net && now < x.until) mine++;
        if (mine >= JR_NAMED.live) return 'full';
        if (limitedAll([[`jnamedk:${key}`, JR_NAMED.key, JR_NAMED.win], [`jnamedn:${net}`, JR_NAMED.net, JR_NAMED.win]])) return 'full';
        this.hold(key, room, 1, now, now + JR_NAMED.ms, { net });
      }
      /* (in the pool meanwhile: playing now, out of it) */
      if (this.find(key)?.j2) (this.line = this.line.filter((w) => w.key !== key)), this.holdFollow();
      this.jEnd(key, now);
      return 'ok';
    }
    if (this.seatLine && f.open) this.lineOwe(key, room, now);
    return this.jRelease(key, room, now, true) ? 'back' : 'full';
  }
  /* (N4) a page of someone the pool sent here asks only to watch: their own choice, so the hold and the send go and no
     wait is kept */
  jWatch(key: string | null, room: string, now = this.clock()) {
    if (key && !this.lineHold(key, room, now)) this.jRelease(key, room, now, false);
  }
  /* (N2) a joiner room World does not know any more, asked for by name: whatever the pool held there for this one goes,
     their wait kept; true when the pool had sent them */
  jUnknown(key: string | null, room: string, now = this.clock()): boolean {
    return !!key && this.jRelease(key, room, now, true);
  }
  /* a joiner room closed (its report gone, or World stopped hearing it): who was in it may still come back by name a
     moment; every seat held there and every send to it goes at once, and those the pool sent keep their wait (N2) */
  jClosed(room: string, now = this.clock()) {
    for (const k of [...(this.jNextRooms.get(room) ?? [])]) { const e = this.jNextMade.get(k); if (e) this.nextDone(k, e); }
    this.jNextRooms.delete(room);
    this.jLines.delete(room);
    this.jBar.delete(room);
    this.jLineGameOver(room);
    for (const [t, sub] of [...this.jSubs]) if (sub.room === room) this.jSubs.delete(t);
    const was = this.jIn.get(room);
    if (this.sitoutCap) {
      this.jPeopleSet(room, false, now);
      this.jTurns(room, was?.keys, new Set(), false, now);
    }
    if (was) for (const k of was.keys) this.jGone.set(k, { room, at: now });
    this.jIn.delete(room);
    this.jAlone.delete(room);
    this.jEndAt.delete(room);
    for (const [k, h] of [...this.jHold]) if (h.room === room) this.jRelease(k, room, now, true);
    for (const [k, s] of [...this.sent]) if (s.j && s.room === room) this.jRelease(k, room, now, true);
  }
  /* (JOINER_SITOUT_CAP) a joiner room's report: each one's time there so far, counted with the people it had since the
     last report; who left it, or everyone once its game is over, ends their game there (jTurnEnd); who sat down in it
     starts one */
  private jTurns(room: string, was: ReadonlySet<string> | undefined, seated: ReadonlySet<string>, live: boolean, now: number) {
    const step = (k: string) => {
      const t = this.jTurn.get(k);
      if (!t || t.room !== room) return null;
      const dt = Math.max(0, now - t.at);
      t.play += dt;
      if (t.n >= JR.peopleMin) t.people += dt;
      else if (dt > 0) {
        const last = t.bots[t.bots.length - 1];
        if (last && last[1] === t.at) last[1] = now;
        else if (t.bots.length < 64) t.bots.push([t.at, now]);
      }
      t.at = now;
      return t;
    };
    for (const k of was ?? []) {
      if (live && seated.has(k)) continue;
      const t = step(k);
      if (t) this.jTurnEnd(k, t, now);
    }
    if (!live) return;
    for (const k of seated) {
      const t = step(k);
      if (t) {
        t.n = seated.size;
        if (t.n >= JR.peopleMin) t.full = true;
      } else {
        const old = this.jTurn.get(k);
        if (old) this.jTurnEnd(k, old, now);
        const chose = this.jChose.delete(k);
        this.jTurn.set(k, { room, at: now, n: seated.size, play: 0, people: 0, bots: [], ...(chose ? { chose: true as const } : {}), ...(seated.size >= JR.peopleMin ? { full: true as const } : {}) });
      }
    }
  }
  private jTurnEnd(key: string, t: JTurn, now: number) {
    this.jTurn.delete(key);
    const people = t.play > 0 && t.people * 2 >= t.play;
    if (t.chose && !people) return;
    if (t.full && !people && t.play < JR_SHORT_MS) return;
    if (!t.chose && this.turnOut(t, now)) this.jRun.set(key, { n: Math.min(99, this.runOf(key, now, now) + 1), at: now });
    else this.jRun.set(key, { n: 0, at: now });
  }
  private turnOut(t: JTurn, now: number): boolean {
    const region = regionOfRoom(t.room);
    const dt = Math.max(0, now - t.at);
    const play = t.play + dt;
    if (play <= 0) return t.n < JR.peopleMin && (this.jPeopleN.get(region) ?? 0) > 0;
    const people = t.people + (t.n >= JR.peopleMin ? dt : 0);
    const bots = t.n < JR.peopleMin && dt > 0 ? [...t.bots, [t.at, now] as [number, number]] : t.bots;
    let left = 0;
    const spans = this.jPeopleSpansOf(region, now);
    for (const [a, b] of bots) for (const [c, d] of spans) left += Math.max(0, Math.min(b, d) - Math.max(a, c));
    return people * 2 < play && left * 2 >= play;
  }
  private runOf(key: string, joined: number, now: number): number {
    const r = this.jRun.get(key);
    let n = r && joined - r.at < JR_CREDIT_MS ? r.n : 0;
    const t = this.jTurn.get(key);
    if (t && !t.chose && !t.full && this.turnOut(t, now)) n++;
    return n;
  }
  /* (JOINER_SITOUT_CAP) this joiner room has JR.peopleMin or more seated now, or not: its region's people spans */
  private jPeopleSet(room: string, on: boolean, now: number) {
    if (this.jPeopleOf.has(room) === on) return;
    const region = regionOfRoom(room);
    const n = this.jPeopleN.get(region) ?? 0;
    const spans = this.jPeopleSpans.get(region) ?? [];
    if (on) {
      this.jPeopleOf.set(room, region);
      this.jPeopleN.set(region, n + 1);
      if (n === 0) spans.push([now, Infinity]);
    } else {
      this.jPeopleOf.delete(room);
      this.jPeopleN.set(region, Math.max(0, n - 1));
      if (n === 1 && spans.length) spans[spans.length - 1][1] = now;
    }
    while (spans.length && spans[0][1] < now - JR_CREDIT_MS) spans.shift();
    this.jPeopleSpans.set(region, spans);
    if (this.jPeopleOf.size > 5000) this.jPeopleOf.clear(), this.jPeopleN.clear();
  }
  private jPeopleSpansOf(region: string, now: number): [number, number][] {
    return (this.jPeopleSpans.get(region) ?? []).map(([a, b]) => [a, Math.min(b, now)]);
  }
    private jSent(key: string, room: string, joined: number, now: number) {
    this.jLast.set(key, { room, at: now, joined });
    this.jEnd(key, now);
    if (this.jLast.size > 5000) for (const [k, v] of this.jLast) if (now - v.at > JR_LAST_MS) this.jLast.delete(k);
  }
  private jNote(w: Waiter, region: string, rule: JRule, now: number) {
    this.jRules[rule]++;
    const l = this.jWaits.get(region) ?? [];
    l.push(Math.max(0, now - w.joined));
    if (l.length > 200) l.splice(0, l.length - 200);
    this.jWaits.set(region, l);
  }
  /* (join-switch) someone sent from a seat in a game with bots, not there yet (the 5 s notice, the end screen's floor): if
     the game no longer gives them more people than where they sit (the others it was for left the line, turned it down
     or left the room), the send is taken back and they are back in the pool where they were, still seated. The page
     sees its game gone and keeps playing (lib/waitLine.ts take). Seated in that game already, or no longer seated where
     they were: nothing changes. */
  private jMovers = new Set<string>();
  private jRecheck(now: number) {
    if (!this.jMovers.size) return;
    const held = this.heldNow(now);
    for (const k of [...this.jMovers]) {
      const s = this.sent.get(k);
      const h = s?.j && s.w && now - s.at <= SENT_MS ? this.hereOf(k, now) : undefined;
      const there = s ? this.jIn.get(s.room) : undefined;
      if (!s || !h || h.room === s.room || there?.keys.has(k)) {
        this.jMovers.delete(k);
        continue;
      }
      /* (the people seated there now, and those still on their way: seats held, less its own) */
      const mine = this.jHold.get(k);
      const others = (there?.keys.size ?? 0) + (held.get(s.room) ?? 0) - (mine?.room === s.room && now < mine.until ? mine.n : 0);
      if (others > h.others) continue;
      this.jMovers.delete(k);
      this.sent.delete(k);
      if (mine?.room === s.room) this.jHold.delete(k);
      if (!this.find(k)) {
        this.line.push({ ...s.w!, seen: now, away: false, heldAt: undefined, holdOver: undefined });
        this.ver++;
      }
    }
  }
  /* One pass: seats in live joiner games, then fresh rooms (each region's next deck slot). A room that can't be made
     puts its people back where they were; the next tick tries again. */
  /* (EU-PLACE B1/B2: alone in the pool, due a solo game by the clock and soloOf, yet in no make or seat: still seated in
     a game elsewhere (here), held for a people game (capped), or another rule; once per wait, so a poll every 500 ms
     counts one) */
  private jSkipNoted = '';
  private jSkipCheck(jw: JWaiter, p: ReturnType<typeof plan>, rooms: readonly JRoom[], held: ReadonlyMap<string, number>, now: number) {
    const waited = now - jw.joined;
    if (waited < JR.soloAt || waited >= JR.aloneAt) return;
    if (p.makes.some((m) => m.keys.includes(jw.key)) || p.seats.some((st) => st.key === jw.key)) return;
    const k = `${jw.key}:${jw.joined}`;
    if (this.jSkipNoted === k) return;
    if (!soloOf(jw, [jw], rooms, this.hooks.playing?.() ?? {}, held)) return;
    this.jSkipNoted = k;
    this.hooks.planSkip?.(jw.home, jw.here ? 'here' : jw.cap ? 'capped' : 'other');
  }
  private async joinerPass(): Promise<number> {
    const now = this.clock();
    this.jPassAt = now;
    this.jRecheck(now);
    const ws = this.jPool();
    if (!ws.length) return 0;
    this.jLeft.clear();
    const byKey = new Map(ws.map((w) => [w.key, w]));
    const live = this.hooks.joinerRooms?.() ?? [];
    this.jRoomsSeen = { at: now, rooms: live };
    let rooms: readonly JRoom[] = live;
    if (this.fair) {
      let floor = Infinity;
      for (const w of ws) floor = Math.min(floor, this.jOuts.get(w.key) ?? Infinity);
      this.jOutsFloor = floor === Infinity ? 0 : floor;
    }
    const jws = ws.map((w) => this.jWaiter(w));
    /* (fairness, shared/joinerRules.ts: back from a game that just ended, placed with the others from it; a game with
       bots someone with a sit-out plays in, and when they are back) */
    if (this.fair) {
      const byId = new Map(live.map((r) => [r.id, r]));
      for (const jw of jws) {
        const r = this.jRoomOf.get(jw.key);
        if (!r) continue;
        let end = this.jEndAt.get(r);
        /* (its game over by the clock, its report not heard yet) */
        const lr = end === undefined ? byId.get(r) : undefined;
        if (lr && lr.phase === 'playing' && typeof lr.ends === 'number' && lr.ends <= now) end = lr.ends;
        if (end !== undefined && !jw.now && jw.joined >= end - 2000 && end + JR.settleMs > now && this.fairOff !== 'settle') jw.settle = end + JR.settleMs;
      }
      if (this.jCredit.size && this.fairOff !== 'rooms') {
        rooms = live.map((r) => {
          const keys = r.humans < JR.peopleMin ? this.jIn.get(r.id)?.keys : undefined;
          let owed = false;
          for (const k of keys ?? []) if (this.jCredit.has(k) && !byKey.has(k)) owed = true;
          if (!owed) return r;
          const back = r.phase === 'playing' && typeof r.ends === 'number' ? r.ends + JR.settleMs : r.phase === 'ended' || r.spent ? (this.jEndAt.get(r.id) ?? now) + JR.settleMs : Infinity;
          return { ...r, creditBack: back };
        });
      }
    }
    const held = this.heldNow(now);
    const p = plan(jws, rooms, now, held, this.soloFast || this.soloNow ? { playing: this.soloFast ? (this.hooks.playing?.() ?? {}) : {}, ...(this.soloFast ? {} : { fast: false }), ...(this.soloNow ? { now: true } : {}) } : undefined);
    /* (a lone player due a game that the plan did not place: counted once a wait, World's placeRefusals.ts) */
    if (this.soloFast && this.hooks.planSkip && jws.length === 1) this.jSkipCheck(jws[0], p, rooms, held, now);
    /* (fairness: a sit-out, one a wait. Left out: in the pool, ready and fitting the region of a people game someone else
       was put in (a people start, or seats that leave a game with JR.peopleMin or more): the rules' choice, counted and
       given priority. Put in a game with bots (rules 5 and 6, or a seat in a game left under JR.peopleMin): priority only,
       as when nobody else was free) */
    if (this.fair) {
      const byJ = new Map(jws.map((jw) => [jw.key, jw]));
      const placed = new Set<string>();
      const people = new Set<string>();
      for (const m of p.makes) {
        for (const k of m.keys) {
          placed.add(k);
          if (m.bots && !byKey.get(k)?.botsNow) this.jSitOut(k, byJ.get(k)!.joined, now, false);
        }
        if (!m.bots) people.add(m.region);
      }
      const cnt = new Map<string, number>();
      const roomBy = p.seats.length ? new Map(rooms.map((r) => [r.id, r])) : null;
      for (const s of p.seats) cnt.set(s.room, (cnt.get(s.room) ?? (roomBy!.get(s.room)?.humans ?? 0) + (held.get(s.room) ?? 0)) + s.n);
      for (const s of p.seats) {
        placed.add(s.key);
        if (cnt.get(s.room)! < JR.peopleMin) {
          if (!byKey.get(s.key)?.botsNow) this.jSitOut(s.key, byJ.get(s.key)!.joined, now, false);
        }
        else people.add(roomBy!.get(s.room)?.region ?? '');
      }
      const regs = [...people];
      if (regs.length)
        for (const jw of jws)
          if (!placed.has(jw.key) && !(jw.settle! > now && now - jw.joined < JR.peopleAt) && regs.some((r) => fitsAt(jw, r, now))) this.jSitOut(jw.key, jw.joined, now, true);
    }
    if (p.seats.length) {
      const seated = new Set(p.seats.map((s) => s.key));
      this.line = this.line.filter((x) => !seated.has(x.key));
    }
    for (const st of p.seats) {
      const w = byKey.get(st.key)!;
      /* (Next game pressed: the player chose to move on, no second check, as for a made game below) */
      const seatedNow = !w.nextNow && !!this.hereOf(st.key, now);
      this.sent.set(st.key, { room: st.room, path: `/play?room=${encodeURIComponent(st.room)}`, mode: 'any', n: st.n, at: now, j: true, joined: w.joined, net: networkOf(w.ip), ...(seatedNow ? { w } : {}) });
      if (seatedNow) this.jMovers.add(st.key);
      if (w.botsNow) this.jChose.set(st.key, now);
      this.hold(st.key, st.room, st.n, w.joined, now + JR.holdMs, { pool: true });
      this.jSent(st.key, st.room, w.joined, now);
      this.jNote(w, rooms.find((r) => r.id === st.room)?.region ?? w.region, 2, now);
    }
    let made = 0;
    for (const m of p.makes) {
      const players = m.keys.map((k) => byKey.get(k)).filter((w): w is Waiter => !!w && !(m.bots && w.nextNow && this.nextLive(w.key, now)));
      if (!players.length) continue;
      const keys = new Set(players.map((w) => w.key));
      this.line = this.line.filter((w) => !keys.has(w.key));
      /* (Next game, D2 b: out of the line across the room ask below: a join or a press for them waits for this answer) */
      for (const w of players) this.jPlacing.set(w.key, w);
      /* (Next game, D5, invariant 10: the one place a Next-made creation is counted, as the ask is issued and before any
         await: the key's rate entry and its live slot. Nothing after (a leave, a press, a second tab, a failed ask)
         takes the rate entry back before its window ends; a failed ask frees only the live slot) */
      const nexts = m.bots ? players.filter((w) => w.nextNow) : [];
      for (const w of nexts) this.nextAsk(w.key, now);
      try {
      const slot = this.jDeck.get(m.region) ?? 0;
      const mode = deckMode(JOINER_DECK, slot);
      let room: string | null = null;
      const ask = { held: false };
      try {
        const wakers = wakersOf(players);
        room = await this.askHeld(`j|${m.region}|${mode}|${m.bots ? 1 : 0}`, players, (hold) => (this.hooks.joinerRoom ? this.hooks.joinerRoom({ region: m.region, mode, n: m.n, bots: m.bots, wakers, ...(hold ? { hold } : {}) }) : this.hooks.freshRoom({ region: m.region, queue: mode, n: m.n, wakers, ...(hold ? { hold } : {}) })), ask);
      } catch (e) {
        console.error('joiner: could not make a game', e);
      }
      if (!room) {
        for (const w of nexts) { const e = this.jNextMade.get(w.key); if (e && e.asking) this.nextDone(w.key, e); }
        /* (the view's "Servers are busy" for this pass: this game's players, and those of the games after it, which this
           pass stops before; a later pass clears it, waiting.ts view `late`) */
        for (const mm of p.makes.slice(p.makes.indexOf(m))) for (const k of mm.keys) { const w = byKey.get(k); if (w) w.noRoom = now; }
        this.line.push(...players.filter((w) => !this.jLeft.has(w.key) && !this.line.some((x) => x.key === w.key)));
        /* (held for a health read: the other regions' games in this pass go on) */
        if (ask.held) continue;
        if (now - this.busyNote > 60_000) this.note('Servers are busy. Still waiting.');
        this.busyNote = now;
        break;
      }
      this.jDeck.set(m.region, slot + 1);
      const at = this.clock();
      const path = `/play?room=${encodeURIComponent(room)}${m.bots ? '&jb=1' : ''}`;
      /* (left meanwhile, or back in line as a new join: not sent) */
      const go = players.filter((w) => !this.jLeft.has(w.key) && !this.line.some((x) => x.key === w.key));
      /* (join-switch: checked again now the room is made, with who is still going: someone seated in a game with bots
         goes only if strictly more people go with them than are where they sit now; else back in the pool, seated) */
      for (let i = 0; i <= JR.full; i++) {
        /* (Next game pressed, nextNow: the player chose to move on, never held where they sit) */
        const stay = go.filter((w) => { const h = !w.nextNow && this.hereOf(w.key, at); return !!h && go.length - 1 <= h.others; });
        if (!stay.length) break;
        for (const w of stay) {
          go.splice(go.indexOf(w), 1);
          this.line.push(w);
          this.ver++;
        }
      }
      /* (bound to the room whether or not they are still going: a leave during the ask keeps it their live room) */
      for (const w of nexts) this.nextBind(w.key, room, at);
      /* (pressed, then left during the ask: not moved, but the room stays theirs: held and named for them, so a press
         or a join while it is held gets that same room (F5), never a new one) */
      for (const w of nexts)
        if (!go.includes(w) && !this.sent.has(w.key)) {
          this.sent.set(w.key, { room, path, mode: 'any', n: m.n, at, bots: true, j: true, joined: w.joined, net: networkOf(w.ip) });
          this.hold(w.key, room, 1, w.joined, at + JR.holdMs, { pool: true });
        }
      for (const w of go) {
        /* (nextNow: no second check before they leave their seat, jRecheck) */
        const seatedNow = !w.nextNow && !!this.hereOf(w.key, at);
        this.sent.set(w.key, { room, path, mode: 'any', n: m.n, at, ...(m.bots ? { bots: true } : {}), j: true, joined: w.joined, net: networkOf(w.ip), ...(seatedNow ? { w } : {}) });
        if (seatedNow) this.jMovers.add(w.key);
        if (w.botsNow && m.bots) this.jChose.set(w.key, at);
        this.hold(w.key, room, 1, w.joined, at + JR.holdMs, { pool: true });
        this.jSent(w.key, room, w.joined, at);
        this.jNote(w, m.region, m.rule, at);
      }
      this.starts.push(at);
      made++;
      } finally {
        for (const k of m.keys) this.jPlacing.delete(k);
      }
    }
    this.nextSweep(now);
    return made;
  }
  /* ---------- S8: the seat line; P1b: overtime subs ---------- */
  private jLinePass(now: number, only?: string) {
    if (!this.j2On) return;
    const held = this.heldNow(now);
    const rooms = only !== undefined ? [only] : [...new Set([...this.jLines.keys(), ...[...this.jSubs.values()].map((x) => x.room)])];
    for (const room of rooms) this.jLineRoom(room, now, held);
  }
  /* (a seat the line holds for `key` in `room` now) */
  private lineHold(key: string, room: string, now: number): boolean {
    const h = this.jHold.get(key);
    return !!h && h.room === room && !!h.line && now < h.until;
  }
  /* (G1: a guest waiting for a turn whose network is barred from this room's line) */
  private netBarred(room: string, x: LineEntry): boolean {
    return x.go === undefined && x.key.startsWith('g:') && !!x.net && !!this.jBarNet.get(room)?.has(x.net);
  }
  /* (G1, G2: a turn over and out of the line; `taken`: its watcher is seated there now) */
  private lineMissed(room: string, x: LineEntry, now: number, taken: boolean) {
    if (taken) return;
    const m = (x.m ?? 0) + 1;
    if (m >= SEAT_LINE.tries) this.jOpen.set(room, (this.jOpen.get(room) ?? 0) + 1);
    else {
      const c = this.jMiss.get(room) ?? [];
      c.push(m);
      this.jMiss.set(room, c);
    }
    if (!x.net || !x.key.startsWith('g:')) return;
    let nets = this.jBarNet.get(room);
    if (!nets) this.jBarNet.set(room, (nets = new Map()));
    let ks = nets.get(x.net);
    if (!ks) nets.set(x.net, (ks = new Set()));
    ks.add(x.key);
  }
  /* (G2: an away player refused while the line holds a seat in `room` for another: owed the next seat it leaves) */
  private lineOwe(key: string, room: string, now: number) {
    const gone = this.jGone.get(key);
    if (gone?.room !== room || now - gone.at >= JR_BACK_MS) return;
    let line = false;
    for (const [k, h] of this.jHold) if (k !== key && h.line && h.room === room && now < h.until) line = true;
    if (!line) return;
    const o = (this.jOwed.get(room) ?? []).filter((x) => x.key !== key && now < x.until);
    o.push({ key, until: gone.at + JR_BACK_MS });
    this.jOwed.set(room, o);
  }
  /* (the room's game over or the room closed: its line's G1, G2 records go) */
  private jLineGameOver(room: string) {
    this.jBarNet.delete(room);
    this.jMiss.delete(room);
    this.jOpen.delete(room);
    this.jOwed.delete(room);
  }
  private jLineRoom(room: string, now: number, held: Map<string, number>) {
    const L = this.jLines.get(room);
    const subs = this.jSubs.size ? [...this.jSubs].filter(([, x]) => x.room === room) : [];
    if (!L && !subs.length) return;
    const info = this.hooks.jSeat?.(room) ?? null;
    /* (in line: heard from lately, or on their turn while its seat is held; a turn over is counted, G1 and G2) */
    const ended: LineEntry[] = [];
    let keep = (L ?? []).filter((x) => {
      if (x.go === undefined) return now - x.seen <= SEAT_LINE.seenMs;
      if (this.lineHold(x.key, room, now)) return true;
      ended.push(x);
      return false;
    });
    if (info?.live) for (const x of ended) this.lineMissed(room, x, now, !!this.jIn.get(room)?.keys.has(x.key));
    keep = keep.filter((x) => !this.netBarred(room, x));
    if (!info?.live || !keep.length) {
      for (const x of keep) if (this.lineHold(x.key, room, now)) this.jHold.delete(x.key);
      this.jLines.delete(room);
      keep = [];
    } else this.jLines.set(room, keep);
    for (const [t, sub] of subs) this.jSubRoom(t, sub, info, keep, now, held);
    if (!this.seatLine || !info?.live) return;
    /* (G2: the seats the line gave up stay given up until someone fills them; each free seat carries its untaken turns) */
    const open = info.teamSize * 2 - info.seated - (held.get(room) ?? 0);
    const given = Math.min(this.jOpen.get(room) ?? 0, Math.max(0, open));
    if (given) this.jOpen.set(room, given);
    else this.jOpen.delete(room);
    let free = open - given;
    const carry = this.jMiss.get(room);
    if (carry && carry.length > Math.max(0, free)) carry.length = Math.max(0, free);
    for (const x of keep) {
      if (free < 1) break;
      if (x.go !== undefined) continue;
      this.lineTurn(room, x, now, held, carry?.shift() ?? 0);
      free--;
    }
    if (carry && !carry.length) this.jMiss.delete(room);
    /* (G2: what the line leaves, the away players it kept out first, each held JR_NAMED.ms as their own seat back) */
    const owed = this.jOwed.get(room);
    if (!owed) return;
    let left = Math.max(0, free) + given;
    const still = owed.filter((x) => now < x.until && !this.jIn.get(room)?.keys.has(x.key));
    while (left > 0 && still.length) {
      const x = still.shift()!;
      if (this.jHold.get(x.key)?.room === room) continue;
      this.hold(x.key, room, 1, now, now + JR_NAMED.ms);
      held.set(room, (held.get(room) ?? 0) + 1);
      left--;
    }
    if (still.length) this.jOwed.set(room, still);
    else this.jOwed.delete(room);
  }
  /* (a watcher's turn: their seat held, tagged; their one turn this game used; m: its seat's untaken turns before, G2) */
  private lineTurn(room: string, x: LineEntry, now: number, held: Map<string, number>, m = 0) {
    x.go = now;
    x.m = m;
    let bar = this.jBar.get(room);
    if (!bar) this.jBar.set(room, (bar = new Set()));
    bar.add(x.key);
    this.hold(x.key, room, 1, now, now + SEAT_LINE.holdMs, { line: true });
    held.set(room, (held.get(room) ?? 0) + 1);
    /* (in the pool meanwhile: placed now, out of it) */
    if (this.find(x.key)?.j2) (this.line = this.line.filter((w) => w.key !== x.key)), this.holdFollow();
  }
  /* S8: a watcher of joiner room `room` asks for its next free seat (on) or leaves its line (the seat held for them let
     go at once); their place now. One line at a time (joining another room's leaves the last); at most SEAT_LINE.max a
     room; one turn a game (place 0 once it came and they did not sit); `net`: a guest's network (G1: refused, place 0,
     while it is barred from this room's line) */
  seatLineAsk(key: string, room: string, on: boolean, now = this.clock(), net?: string): SeatLineView {
    for (const [r, L] of [...this.jLines]) {
      if (r === room && on) continue;
      const i = L.findIndex((x) => x.key === key);
      if (i < 0) continue;
      if (this.lineHold(key, r, now)) this.jHold.delete(key);
      const [x] = L.splice(i, 1);
      /* (G1, G2: a turn over by leaving the line, not seated: not taken) */
      if (x.go !== undefined) {
        this.lineMissed(r, x, now, !!this.jIn.get(r)?.keys.has(key));
        const left = L.filter((y) => !this.netBarred(r, y));
        L.splice(0, L.length, ...left);
      }
      if (!L.length) this.jLines.delete(r);
    }
    if (!on) return { place: 0, n: this.jLines.get(room)?.length ?? 0 };
    const L = this.jLines.get(room) ?? [];
    let me = L.find((x) => x.key === key);
    const guestNet = key.startsWith('g:') && net ? net : undefined;
    if (!me) {
      if (L.length >= SEAT_LINE.max || this.jBar.get(room)?.has(key) || (guestNet && this.jBarNet.get(room)?.has(guestNet))) return { place: 0, n: L.length };
      me = { key, at: now, seen: now };
      L.push(me);
      this.jLines.set(room, L);
    }
    me.seen = now;
    if (guestNet) me.net = guestNet;
    this.jLinePass(now, room);
    const now2 = this.jLines.get(room) ?? [];
    const i = now2.findIndex((x) => x.key === key);
    if (i < 0) return { place: 0, n: now2.length };
    return { place: i + 1, n: now2.length, ...(now2[i].go !== undefined && this.lineHold(key, room, now) ? { go: true as const } : {}) };
  }
  /* P1b: one sub ticket's pass (jLinePass) */
  private jSubRoom(t: string, sub: { room: string; who: string; at: number; until: number; to?: string }, info: JSeat | null, line: LineEntry[], now: number, held: Map<string, number>) {
    if (now - sub.at > 60_000) {
      this.jSubs.delete(t);
      return;
    }
    if (sub.to || now >= sub.until || this.subFree(sub.room, info, held) < 1) return;
    const next = this.seatLine ? line.find((x) => x.go === undefined) : undefined;
    if (next) {
      this.lineTurn(sub.room, next, now, held);
      sub.to = next.key;
      return;
    }
    const byKey = new Map(this.jPool().map((x) => [x.key, x]));
    const after = (info?.seated ?? 0) + 1 - (this.jIn.get(sub.room)?.keys.has(sub.who) ? 1 : 0);
    const pick = subPick([...byKey.values()].filter((x) => x.key !== sub.who).map((x) => this.jWaiter(x)).filter((x) => !x.cap || after >= JR.peopleMin), sub.room, sub.room.split('-')[1] ?? '', now);
    const w = pick && byKey.get(pick.key);
    if (!w) return;
    this.line = this.line.filter((x) => x.key !== w.key);
    this.holdFollow();
    this.sent.set(w.key, { room: sub.room, path: `/play?room=${encodeURIComponent(sub.room)}`, mode: 'any', n: 1, at: now, j: true, joined: w.joined, net: networkOf(w.ip) });
    this.hold(w.key, sub.room, 1, w.joined, now + JR.holdMs, { pool: true });
    held.set(sub.room, (held.get(sub.room) ?? 0) + 1);
    this.jSent(w.key, sub.room, w.joined, now);
    this.jNote(w, sub.room.split('-')[1] ?? w.region, 2, now);
    sub.to = w.key;
    this.ver++;
  }
  private subFree(room: string, info: JSeat | null, held: Map<string, number>, who?: string): number {
    if (!info?.live || info.open) return 0;
    const keys = this.jIn.get(room)?.keys;
    const leaving = new Set<string>();
    for (const x of this.jSubs.values()) if (x.room === room && keys?.has(x.who)) leaving.add(x.who);
    if (who && keys?.has(who)) leaving.add(who);
    return info.teamSize * 2 - info.seated + leaving.size - (held.get(room) ?? 0);
  }
  jSubFor(room: string, team: 1 | 2, now = this.clock(), user?: number): string | null {
    if (!this.j2On || !isJoinerRoom(room) || !Number.isInteger(user)) return null;
    const who = `u:${user}`;
    if (!this.jIn.get(room)?.keys.has(who)) return null;
    if (this.subFree(room, this.hooks.jSeat?.(room) ?? null, this.heldNow(now), who) < 1) return null;
    const t = `js${(++this.ids).toString(36)}${now.toString(36)}`;
    this.jSubs.set(t, { room, team, who, at: now, until: now + RANKED_BREAK.subMs });
    this.jLinePass(now, room);
    return t;
  }
  /* P1b: that ticket's sub is on the way (held or sent); looks again (that room only) while it may */
  jSubSent(ticket: string, now = this.clock()): boolean {
    const sub = this.jSubs.get(ticket);
    if (!sub) return false;
    if (!sub.to && now < sub.until) this.jLinePass(now, sub.room);
    return !!sub.to;
  }
  
  /* ---------- F6: wait tokens (a page's re-join after a World restart keeps its wait) ---------- */
  private jKeyP: Promise<CryptoKey> | null = null;
  private async jSig(s: string): Promise<string> {
    if (!this.jKeyP) {
      const secret = this.hooks.secret?.() || `${crypto.randomUUID()}${crypto.randomUUID()}`;
      this.jKeyP = crypto.subtle.importKey('raw', new TextEncoder().encode(`joiner-wait|${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    }
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await this.jKeyP, new TextEncoder().encode(s)));
    let out = '';
    for (const b of sig.slice(0, 15)) out += String.fromCharCode(b);
    return btoa(out).replace(/\+/g, '-').replace(/\//g, '_');
  }
  /* `<first join, base 36>.<signature of the key and it>` */
  private async jToken(key: string, joined: number) {
    const t = Math.max(0, Math.floor(joined)).toString(36);
    return `${t}.${await this.jSig(`${key}|${t}`)}`;
  }
  /* the first-join time a token proves for this key (null: none, malformed, another key's or another World's, or older
     than JR_TOKEN_MS) */
  private async jTokenAt(key: string, tok: unknown, now: number): Promise<number | null> {
    if (typeof tok !== 'string' || tok.length > 40) return null;
    const m = /^([0-9a-z]{1,11})\.([A-Za-z0-9_-]{20})$/.exec(tok);
    if (!m) return null;
    const t = parseInt(m[1], 36);
    if (!Number.isFinite(t) || t > now || now - t > JR_TOKEN_MS) return null;
    const want = await this.jSig(`${key}|${m[1]}`);
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ m[2].charCodeAt(i);
    return diff === 0 ? t : null;
  }

  /* (fairness) a sit-out, at most one in a wait (`stay`: its first join): priority (the credit) either way; `chosen`
     (left out while someone else got a people game) is also counted and is what "sat out last turn" means */
  private jSitOut(key: string, stay: number, now: number, chosen: boolean) {
    const c = this.jCredit.get(key);
    if (c?.stay !== stay) this.jCredit.set(key, { n: Math.min(9, (c?.n ?? 0) + 1), at: now, stay });
    const o = this.jOut.get(key);
    if (!chosen || o?.stay === stay) return;
    this.jOut.set(key, { at: now, stay, prev: o?.at });
    this.jOuts.set(key, (this.jOuts.get(key) ?? this.jOutsFloor) + 1);
  }
  /* the credit's stamp for this one's page, made when its poll or join answers (never in the pass) */
  private async jcFill(key: string | null) {
    if (key && this.fair && this.sitoutCap) return this.jStampFill(key);
    const c = key && this.fair ? this.jCredit.get(key) : undefined;
    if (c && !c.jc) c.jc = await this.jCreditStamp(key!, c.n, c.at);
  }
  private async jStampFill(key: string) {
    const now = this.clock();
    const c = this.jCredit.get(key);
    const r = this.jRun.get(key);
    const rn = r && now - r.at < JR_CREDIT_MS ? r.n : 0;
    if (!c && !rn) return void this.jStamp.delete(key);
    const v = `${c ? c.n : 0}.${c ? Math.floor(c.at).toString(36) : '0'}.${rn}.${rn ? Math.floor(r!.at).toString(36) : '0'}`;
    if (this.jStamp.get(key)?.v === v) return;
    this.jStamp.set(key, { v, s: `${v}.${await this.jSig(`credit|${key}|${v}`)}` });
  }
  private async jStampAt(key: string, jc: unknown, now: number): Promise<{ credit: { n: number; at: number } | null; run: { n: number; at: number } | null } | null> {
    if (typeof jc !== 'string' || jc.length > 64) return null;
    const m = /^([0-9])\.([0-9a-z]{1,11})\.([0-9]{1,2})\.([0-9a-z]{1,11})\.([A-Za-z0-9_-]{20})$/.exec(jc);
    if (!m) {
      const c = await this.jCreditAt(key, jc, now);
      return c ? { credit: c, run: null } : null;
    }
    const v = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
    const want = await this.jSig(`credit|${key}|${v}`);
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ m[5].charCodeAt(i);
    if (diff !== 0) return null;
    const cn = Number(m[1]), cat = parseInt(m[2], 36), rn = Number(m[3]), rat = parseInt(m[4], 36);
    const credit = cn > 0 && Number.isFinite(cat) && cat <= now && now - cat <= JR_CREDIT_MS && cat > (this.jSpent.get(key) ?? -Infinity) ? { n: cn, at: cat } : null;
    const run = rn > 0 && Number.isFinite(rat) && rat <= now && now - rat < JR_CREDIT_MS && rat < this.bootAt ? { n: rn, at: rat } : null;
    return { credit, run };
  }
  /* a sit-out credit's stamp: `<n>.<when, base 36>.<signature>`; the page sends it back on a join, so a World restart
     keeps the credit */
  private async jCreditStamp(key: string, n: number, at: number) {
    const t = Math.floor(at).toString(36);
    return `${n}.${t}.${await this.jSig(`credit|${key}|${n}|${t}`)}`;
  }
  /* the credit a stamp proves for this key now (null: none, malformed, another key's, too old, or spent since) */
  private async jCreditAt(key: string, jc: unknown, now: number): Promise<{ n: number; at: number } | null> {
    if (typeof jc !== 'string' || jc.length > 40) return null;
    const m = /^([1-9])\.([0-9a-z]{1,11})\.([A-Za-z0-9_-]{20})$/.exec(jc);
    if (!m) return null;
    const at = parseInt(m[2], 36);
    if (!Number.isFinite(at) || at > now || now - at > JR_CREDIT_MS || at <= (this.jSpent.get(key) ?? -Infinity)) return null;
    const want = await this.jSig(`credit|${key}|${m[1]}|${m[2]}`);
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ m[3].charCodeAt(i);
    return diff === 0 ? { n: Number(m[1]), at } : null;
  }

  /* the pool's tick while anyone waits in it: every JR.tickMs, and at each waiter's next rule time (10, 20, 30 s) */
  private arm() {
    if (!this.timers || !this.j2On) return;
    if (this.jTimer) clearTimeout(this.jTimer);
    this.jTimer = null;
    if (!this.index().j2) return;
    const now = this.clock();
    const due = this.jNextDue(now);
    const ms = Math.max(20, Math.min(JR.tickMs, due === null ? JR.tickMs : due - now));
    this.jTimer = setTimeout(() => {
      this.jTimer = null;
      void this.tick().catch(() => {});
    }, ms);
  }
  /* one tick (the timer's, or a test's with its own clock) */
  async tick(): Promise<number> {
    this.sweep(this.clock());
    return this.match();
  }
  /* the joiner's counters (memory only): waits by region (p50, p90, longest, s) and games by rule */
  joinerStats(): { by: Record<string, { n: number; p50: number; p90: number; max: number }>; rules: Record<JRule, number> } {
    const by: Record<string, { n: number; p50: number; p90: number; max: number }> = {};
    for (const [r, l] of this.jWaits) {
      const v = [...l].sort((a, b) => a - b);
      const q = (f: number) => Math.round(v[Math.min(v.length - 1, Math.floor(f * v.length))] / 100) / 10;
      by[r] = { n: v.length, p50: q(0.5), p90: q(0.9), max: Math.round(v[v.length - 1] / 100) / 10 };
    }
    return { by, rules: { ...this.jRules } };
  }

  /* a look's company now: the region where the most people who could play with it are, and how many (you included):
     the widget's "1 of 4 · US West" */
  private lookWith(me: Waiter): { region: string; n: number } {
    let best = { region: me.region, n: 1 };
    for (const m of me.mode === 'any' ? (['ctf', 'nf'] as const) : [me.mode]) {
      const pool = this.pool(m);
      /* (the regions a game could be made in, as match's near() sees them: where people are, and their ticked sets) */
      const order = [...new Set(pool.flatMap((w) => [w.region, ...(w.look?.set ?? [])]))].filter((r) => (REGIONS as readonly string[]).includes(r) && fitsRegion(me, r)).sort((a, b) => Number(b === me.region) - Number(a === me.region) || estPing(me.where, a as Region) - estPing(me.where, b as Region));
      for (const r of order) {
        const n = pool.filter((w) => fitsRegion(w, r)).length;
        if (n > best.n) best = { region: r, n };
      }
    }
    return best;
  }

  /* where most of them are (ties: whoever waited longest) */
  private regionOf(ws: Waiter[]) {
    const n = new Map<string, number>();
    for (const w of ws) n.set(w.region, (n.get(w.region) ?? 0) + 1);
    let best = ws[0]?.region ?? 'wnam';
    for (const w of ws) if ((n.get(w.region) ?? 0) > (n.get(best) ?? 0)) best = w.region;
    return best;
  }

  setting(): WaitSetting {
    const s = this.hooks.setting?.() ?? null;
    return isWaitSetting(s) ? s : 'auto';
  }

  /* new people may get in line */
  open(): boolean {
    const s = this.setting();
    if (s !== 'auto') return s === 'on';
    const n = this.hooks.busiest?.() ?? 0;
    if (this.gamesBusy ? n <= WAIT_SHOW_AT : n >= WAIT_HIDE_AT) this.gamesBusy = !this.gamesBusy;
    return !this.gamesBusy;
  }

  /* what someone not in line sees: the counts and whether it's open, nobody's place */
  publicView(): WaitView {
    const more = this.hooks.publicMore?.();
    return more ? { ...this.view(null, 0), ...more } : this.view(null, 0);
  }

  /* kid: the viewer is under 13 (privacy.ts isKid): no line another person typed, only the line's own notes (the room's
     rule, server-rs chat.rs; kid-wait-chat-test) */
  view(key: string | null, since: number, admin = false, kid = false): WaitView {
    const counts = this.counts();
    const me = key ? this.find(key) : undefined;
    let you: WaitView['you'] = null;
    if (me?.j2 && this.j2On) {
      /* (the Casual pool, from the index: its place by wait, the region where the most could play with it now, and its
         latest start under the rules; jt, its wait token) */
      const now = this.clock();
      const jw = this.jWaiter(me);
      const inIdx = this.poolIndex(now).keys.has(me.key) && !me.away;
      const { region, n } = this.jWith(jw, now, inIdx);
      const place = countLE(this.poolIndex(now).jJoined, me.joined - 1) + 1;
      /* (JOINER_SITOUT_CAP: held for a people game, when it should start, "Next game with people · about 1:40") */
      const cap = jw.cap ? capEta(jw, this.jRoomsNow(now), now, this.heldNow(now), (r) => this.fitN(this.poolIndex(now), r, now + JR.aloneAt)) : null;
      const solo = this.soloBy(jw, now, inIdx);
      const due = solo ?? this.gameByIdx(jw, now, inIdx);
      const prev = me.byMin;
      if (prev === undefined || due < prev) {
        me.byMin = due;
        me.bySolo = solo !== null;
      }
      const moved = prev !== undefined && due > prev + 999;
      const shown = moved ? due : me.byMin!;
      const late = cap === null && shown <= now ? (me.noRoom !== undefined && me.noRoom === this.jPassAt ? ('busy' as const) : this.jPassAt < shown ? ('start' as const) : ('wait' as const)) : undefined;
      const later = !late && moved ? (me.bySolo && solo === null ? ('near' as const) : ('fewer' as const)) : undefined;
      const by = late ? Math.min(due, me.byMin!) : shown;
      you = { id: me.id, mode: me.mode, place, need: Math.max(0, this.min - n), since: me.joined, name: me.name, at: region, with: n, j2: true, by, ...(late ? { late } : {}), ...(later ? { later } : {}), ...(me.jt ? { jt: me.jt } : {}), ...(cap !== null ? { cap } : {}), ...(me.nextNow ? { next: true as const } : {}) };
    } else if (!me && key && this.jPlacing.has(key)) {
      const p = this.jPlacing.get(key)!;
      you = { id: p.id, mode: p.mode, place: 1, need: 0, since: p.joined, name: p.name, j2: true, placing: true, ...(p.nextNow ? { next: true as const } : {}) };
    } else if (me) {
      const place = this.line.filter((w) => w.mode === me.mode).sort((a, b) => a.joined - b.joined || a.id - b.id).indexOf(me) + 1;
      you = { id: me.id, mode: me.mode, place, need: this.need(me.mode), since: me.joined, name: me.name, ...(me.look ? (({ region, n }) => ({ at: region, with: n }))(this.lookWith(me)) : {}) };
    }
    const s = key ? this.sent.get(key) : undefined;
    const jc = key && this.fair && this.j2On ? (this.sitoutCap ? this.jStamp.get(key)?.s : this.jCredit.get(key)?.jc) : undefined;
    return {
      ...(jc ? { jc } : {}),
      counts, total: this.line.length, min: this.min, max: this.max, you, looking: this.lookingByRegion(),
      go: s ? { path: s.path, room: s.room, mode: s.mode, n: s.n, ...(s.inProgress ? { inProgress: true } : {}), ...(s.bots ? { bots: true } : {}) } : null,
      chat: me ? this.chat.filter((l) => l.id > Math.max(since, me.from) && (!kid || l.sys || l.from === me.id)) : [],
      started: this.starts.length,
      open: this.open(),
      duelOpen: this.setting() !== 'off',
      ...(admin ? { setting: this.setting() } : {}),
      /* (the joiner panel's Playing by region; staff: the joiner's counters) */
      ...(this.j2On ? { jn: { playing: this.hooks.playing?.() ?? {} } } : {}),
      ...(this.j2On && admin ? { jstat: this.joinerStats() } : {}),
    };
  }

  private async withDirect(v: WaitView, key: string | null, asked: boolean, ip: string, headers: Headers, now: number, gid: string | null): Promise<WaitView> {
    if (!asked || !v.go || !key || !this.direct || !this.hooks.jGoto) return v;
    const s = this.sent.get(key);
    if (!s?.j || s.room !== v.go.room || !s.net || s.net !== networkOf(ip)) return v;
    const h = this.jHold.get(key);
    if (!h?.pool || h.line || h.room !== s.room || now >= h.until) return v;
    if (!s.dg || now < s.dg.at || now - s.dg.at >= DIRECT_REUSE_MS) s.dg = { at: now, g: this.hooks.jGoto({ key, room: s.room, ip, headers, gid }).catch(() => null) };
    const d = s.dg;
    const g = await d.g;
    /* (sent elsewhere meanwhile: this answer's game is not that one) */
    if (this.sent.get(key) !== s) return v;
    return g ? { ...v, go: { ...v.go, dg: { ...g, age: Math.max(0, this.clock() - d.at) } } } : v;
  }

  /* (`extra`: more for the poll's answer: the ranked line's status, rankedLine.ts pollFor; null adds nothing) */
  async route(req: Request, path: string, url: URL, user: UserRow | null, ip: string, extra?: () => Promise<Record<string, unknown> | null>): Promise<Response | null> {
    if (path !== '/api/wait' && !path.startsWith('/api/wait/')) return null;
    const now = this.clock();
    /* (a poll sweeps at most once a second while the Casual joiner is on; anything else every time, as before) */
    if (!this.j2On || path !== '/api/wait' || now - this.sweptAt >= SWEEP_EVERY_MS || now < this.sweptAt) this.sweep(now);
    const method = req.method;
    let b: Record<string, any> = {};
    if (method === 'POST') {
      const text = await req.text();
      if (text.length > 4000) return json(413, { error: 'Too large.' });
      try {
        b = JSON.parse(text || '{}');
      } catch {
        b = {};
      }
    }
    const gid = String((method === 'GET' ? url.searchParams.get('gid') : b.gid) ?? '');
    const key = user ? `u:${user.id}` : GID_RE.test(gid) ? `g:${gid}` : null;
    const admin = !!user && !!this.hooks.isAdmin?.(user);
    const kid = isKid(user);

    /* the line as anyone watching it sees it (no place, chat or game): the Worker caches it for a few seconds and the
       combined poll carries it (lists=wait), so watching the line never reaches World */
    if (path === '/api/wait/public') {
      if (method !== 'GET') return json(405, { error: 'Not allowed.' });
      return json(200, this.publicView());
    }
    if (path === '/api/wait') {
      if (method !== 'GET') return json(405, { error: 'Not allowed.' });
      const me = key ? this.find(key) : undefined;
      if (me) {
        me.seen = now;
        if (me.away) this.ver++;
        me.away = false;
      }
      /* a game the line can fill (someone's poll after a hiccup with the servers) */
      if (this.seats.size) this.fillSeats(now);
      /* (join-switch: a page about to leave its seat for a game the pool sent it to asks once more, lib/waitLine.ts
         joinReady: that game checked again first) */
      if (this.j2On && key && this.jMovers.has(key)) this.jRecheck(this.clock());
      if (this.line.length >= Math.min(this.min, WAIT_DUEL) || (this.j2On && this.line.some((w) => w.j2))) await this.match(true);
      await this.jcFill(key);
      const view = await this.withDirect(this.view(key, Number(url.searchParams.get('since')) || 0, admin, kid), key, url.searchParams.get('dg') === '1', ip, req.headers, now, GID_RE.test(gid) ? gid : null);
      const more = extra ? await extra() : null;
      return json(200, more ? { ...view, ...more } : view);
    }
    if (method !== 'POST') return json(405, { error: 'Not allowed.' });
    if (path === '/api/wait/setting') {
      if (!admin) return json(403, { error: 'Admins only.' });
      if (!isWaitSetting(b.setting)) return json(400, { error: 'Pick auto, on or off.' });
      this.hooks.setSetting?.(b.setting, user ?? undefined);
      return json(200, this.view(key, 0, true, kid));
    }
    if (!key) return json(400, { error: 'Reload the page and try again.' });
    if (limited(`wact:${key}`, limit('waiting.wact.count'), limit('waiting.wact.ms'))) return json(429, { error: 'Slow down a little.' });
    const action = path.slice('/api/wait/'.length);
    let nextJoin = false;
    switch (action) {
      case 'next': {
        if (!this.j2On) return json(404, { error: 'Not found.' });
        const s = this.sent.get(key);
        if ((s?.j && now - s.at <= SENT_MS) || this.jPlacing.has(key)) return json(200, this.view(key, Number(b.since) || 0, admin, kid));
        const bar = this.hooks.nextBar?.(key) ?? null;
        if (bar === 'next-ranked') return json(409, { error: "You're in the Ranked queue.", code: bar });
        if (bar === 'next-group') return json(409, { error: "You're in a group.", code: bar });
        let watch = !!this.jHold.get(key)?.line;
        if (!watch) for (const L of this.jLines.values()) if (L.some((x) => x.key === key)) watch = true;
        if (watch) return json(409, { error: "You're in line for a seat here.", code: 'next-watch' });
        if (this.liveSeat(key, now)) return json(202, { wait: 500 });
        /* (D5 rate cap: past JR_NEXT_RATE.n Next-made rooms in JR_NEXT_RATE.ms, "not yet": no mark, the page resends) */
        const capWait = this.nextWait(key, now);
        if (capWait > 0) return json(202, { wait: Math.max(500, Math.min(JR_NEXT_RATE.wait, capWait)), not: 'next-rate' });
        const me = this.find(key);
        if (me?.j2) {
          if (!me.nextNow) {
            me.nextNow = true;
            this.jMarks++;
            this.ver++;
            await this.match();
          }
          return json(200, this.view(key, Number(b.since) || 0, admin, kid));
        }
        b = { ...b, mode: 'any', look: true, j2: true };
        nextJoin = true;
      }
      // falls through: no Casual line entry, the join path with j2 (same limits and token), then the mark
      case 'join': {
        const j2Ask = this.j2On && b.j2 === true;
        /* (Next game, D2 b: being placed now: nothing new, the view says placing) */
        if (j2Ask && this.jPlacing.has(key)) return json(200, this.view(key, Number(b.since) || 0, admin, kid));
        /* F5: Play again while "Game found" shows (a reload, a second tab or device): the same game, never a second one */
        if (j2Ask) {
          const s = this.sent.get(key);
          const h = this.jHold.get(key);
          if (s?.j && h && h.room === s.room && now < h.until) return json(200, this.view(key, Number(b.since) || 0, admin, kid));
        }
        /* F3: the Casual pool is joined at every game's end: per account (and per guest), with a high ceiling per network;
           refused, the page keeps its line and tries again by itself after `retry` s (lib/waitLine.ts) */
        if (j2Ask) {
          const net = networkOf(ip);
          const no = limitedAll(
            user
              ? [[`wjoinu:${user.id}`, JR_JOINS.account, JR_JOINS.win], [`wjoinn:${net}`, JR_JOINS.net, JR_JOINS.win]]
              : [[`wjoing:${key}`, JR_JOINS.guest, JR_JOINS.win], [`wjoingn:${net}`, JR_JOINS.guestNet, JR_JOINS.win], [`wjoinn:${net}`, JR_JOINS.net, JR_JOINS.win]],
          );
          if (no) {
            const retry = Math.max(10, Math.min(60, Math.ceil(no.ms / 1000)));
            return json(429, { error: 'Lots of joins from your network. Trying again soon.', retry });
          }
        } else if (limited(`wjoin:${networkOf(ip)}`, limit('waiting.wjoin.count'), limit('waiting.wjoin.ms'))) return json(429, { error: 'Wait a few minutes and try again.' });
        const mode: WaitMode = isWaitMode(b.mode) ? b.mode : 'any';
        /* the joiner's look (team lines only): its Joiner settings */
        const look: LookOpts | undefined = b.look === true && !ownLine(mode) ? { set: parseRegionSet(typeof b.regions === 'string' ? b.regions : null), pings: parsePings(typeof b.pings === 'string' ? b.pings : null) } : undefined;
        const dodged = this.dodgeWait(key, now);
        if (dodged && !this.line.some((w) => w.key === key)) return json(429, { error: `You turned down 2 games. Back in line in ${Math.ceil(dodged / 1000)} s.` });
        /* closed to new people while games have players; someone already in line can still switch modes */
        if (!look && (ownLine(mode) ? this.setting() === 'off' : !this.open()) && !this.line.some((w) => w.key === key)) return json(409, { error: this.setting() === 'off' ? 'The waiting room is closed right now.' : 'Games are going now. Jump in with Quick Play.', closed: true });
        const at = whereOf(req.headers);
        /* (My region only: your own region, as a picked Server) */
        if (look && !look.set && b.home === true) at.picked = true;
        /* (the Casual joiner's pool: a look from a page with the switch on, while World has it on too) */
        const j2 = this.j2On && b.j2 === true && !!look && mode === 'any';
        /* F6: a re-join after a World restart (or after being swept) keeps its wait: the page sends its token (World's
           own signed first-join time) and its own wait so far; never more than the token proves. A seat that fell
           through keeps the wait World held (jBack) */
        let since: number | undefined;
        let jt: string | undefined;
        if (j2 && !this.find(key)) {
          const t = await this.jTokenAt(key, b.jt, now);
          /* (N3: one wait per token: from before this one's last game, send or leave, it is spent) */
          if (t !== null && t >= (this.jDone.get(key) ?? -Infinity)) {
            const jw = Number(b.jw);
            since = now - Math.max(0, Math.min(now - t, Number.isFinite(jw) ? jw : now - t));
            jt = b.jt as string;
          }
          /* (a sit-out credit World no longer has, a restart: the page's stamp) */
          if (this.fair && this.sitoutCap) {
            const st = b.jc === undefined ? null : await this.jStampAt(key, b.jc, now);
            if (st?.credit && !this.jCredit.has(key)) this.jCredit.set(key, st.credit);
            const own = this.jRun.get(key);
            if (st?.run && !this.jRunPre.has(key) && own?.n !== 0) {
              this.jRunPre.add(key);
              this.jRun.set(key, { n: Math.min(99, st.run.n + (own && now - own.at < JR_CREDIT_MS ? own.n : 0)), at: Math.max(st.run.at, own?.at ?? -Infinity) });
            }
          } else if (this.fair && !this.jCredit.has(key)) {
            const c = await this.jCreditAt(key, b.jc, now);
            if (c) this.jCredit.set(key, { ...c, jc: b.jc as string });
          }
          const back = this.jBack.get(key);
          if (back && now - back.at < JR_BACK_MS) since = Math.min(since ?? now, Math.max(back.joined, now - JR_TOKEN_MS));
          this.jBack.delete(key);
        }
        const w = this.join(key, user, mode, at, ip, now, look, j2, since);
        if (typeof w === 'string') return json(400, { error: w });
        if (this.fair && w.j2) {
          const st = this.jStay.get(key);
          if (st?.cur !== w.joined) this.jStay.set(key, { cur: w.joined, prev: st?.cur, at: now });
        }
        if (w.j2 && !w.jt) w.jt = jt ?? (await this.jToken(key, w.joined));
        if (nextJoin && w.j2 && !w.nextNow) {
          w.nextNow = true;
          this.jMarks++;
        }
        await this.match();
        await this.jcFill(key);
        return json(200, await this.withDirect(this.view(key, Number(b.since) || 0, admin, kid), key, b.dg === true, ip, req.headers, this.clock(), GID_RE.test(gid) ? gid : null));
      }
      /* (N4) watching a Casual joiner game and taking a team: the same seat check as a join by name (jAdmit); the page
         sends its team pick only after this says yes (lib/joinerStray.ts joinerTeamAsk) */
      case 'seat': {
        const room = typeof b.room === 'string' ? b.room : '';
        const info = this.j2On && isJoinerRoom(room) ? this.hooks.jSeat?.(room) : null;
        const watching = !!info?.people.some((p) => p.spec && (user ? p.u === user.id : p.g === gid));
        if (!info || !watching) return json(409, { error: JOINER_TAKEN_MSG });
        const a = this.jAdmit(key, room, { seated: info.seated, teamSize: info.teamSize, open: info.open, live: info.live, inRoom: false, sock: true, net: networkOf(ip) }, now);
        return a === 'ok' ? json(200, { ok: true }) : json(409, { error: JOINER_TAKEN_MSG });
      }
      /* S8 (shared/seatLine.ts): a watcher of a joiner room in line for its next free seat (on), or out of it; the page asks
         every SEAT_LINE.pollMs while in line. Only a watcher there (its report), at most N asks a minute */
      case 'line': {
        const room = typeof b.room === 'string' ? b.room : '';
        if (!this.seatLine || !key || !isJoinerRoom(room)) return json(404, { error: 'Not found.' });
        if (limited(`jline:${key}`, limit('waiting.jline.count'), limit('waiting.jline.ms'))) return json(429, { error: 'Slow down.' });
        const info = this.hooks.jSeat?.(room);
        const watching = !!info?.people.some((p) => p.spec && (user ? p.u === user.id : p.g === gid));
        if (b.on !== false && (!info?.live || !watching)) return json(409, { error: JOINER_TAKEN_MSG });
        /* (G1: a guest's network, the rate limits' key, kept in memory for that game only) */
        return json(200, this.seatLineAsk(key, room, b.on !== false, now, user ? undefined : networkOf(ip)));
      }
      /* JOINER_SITOUT_CAP: held for a people game, play with bots now instead (their choice for this wait: no sit-out
         counted for it, nobody else moved) */
      case 'bots': {
        if (!this.sitoutCap) return json(404, { error: 'Not found.' });
        const me = this.find(key);
        if (!me?.j2) return json(404, { error: 'Not in line.' });
        if (!me.botsNow) {
          me.botsNow = true;
          this.ver++;
        }
        await this.match();
        return json(200, this.view(key, Number(b.since) || 0, admin, kid));
      }
      case 'leave':
        if (b.away) this.away(key, now);
        else this.leave(key);
        return json(200, { ok: true });
      case 'chat': {
        /* under 13: quick chat only, and the line has none (privacy.ts privacyRefusal answers first in api.ts) */
        if (kid) return json(403, { error: KID_MSG.chat });
        const me = this.line.find((w) => w.key === key);
        if (!me) return json(403, { error: 'Get in line to chat.' });
        if (user && isMuted(user)) return json(403, { error: MUTED_MSG });
        const text = String(b.text ?? '').replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '').replace(/\s+/g, ' ').trim().slice(0, WAIT_CHAT_MAX);
        if (!text) return json(400, { error: 'Say something.' });
        if (limited(`wchat:${key}`, limit('waiting.wchat.count'), limit('waiting.wchat.ms'))) return json(429, { error: 'Slow down.' });
        /* slurs aren't dropped from chat: each viewer's browser masks them (Hide slurs, shared/profanity.ts) */
        /* spam: no links from guests or new accounts (shared/chatRules.ts) */
        if ((!user || now - user.created < LINK_AGE_MS) && hasLink(text)) return json(400, { error: user ? 'New accounts can’t send links yet.' : 'Guests can’t send links.' });
        if (!user && limited(`wslow:${networkOf(ip)}`, limit('waiting.wslow.count'), GUEST_SLOW_MS)) return json(429, { error: 'Guests can send one message every 3 seconds.' });
        me.seen = now;
        this.chat.push({ id: ++this.lineIds, from: me.id, name: me.name, user: me.user, text, at: now });
        if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
        return json(200, this.view(key, Number(b.since) || 0, admin, kid));
      }
    }
    return json(404, { error: 'Not found.' });
  }
}
