
import { JR_FLOOR_MS } from './joinerLive';

export const JR = {
  full: 8,
  peopleAt: 10_000,
  peopleMin: 6,
  shortAt: 20_000,
  shortMin: 2,
  aloneAt: 30_000,
  widen: [
    { at: 10_000, ms: 150 },
    { at: 20_000, ms: 250 },
  ],
  /* rule 2: a live game takes joiners only with this much play left */
  seatLeftMs: 120_000,
  /* everyone the pool sends (a fresh room or a seat in a running game) holds their seat from the send until World sees
     them seated in that room's report, or this long: the slow path is a poll (3 s), the end screen's floor (10 s, the
     5 s notice runs inside it) and a slow load (a cold page, the game's code, a far server: up to 30 s), so 45 s; the
     hold goes at once when they sit, leave the line, turn it down or are sent elsewhere (server/waiting.ts jHold) */
  holdMs: 45_000,
  /* the pool's own tick while anyone waits; also at each waiter's next rule time (so 10, 20 and 30 s are exact) */
  tickMs: 2000,
  /* J2: back in the pool at the end of a joiner game; the next game no sooner than this after the end, unless Next game */
  floorMs: JR_FLOOR_MS,
  /* the notice before a found game takes you there */
  noticeMs: 5000,
  /* fairness at odd counts (the rules' "Fairness" note below): everyone back from one game is placed together this long
     after its end (inside the end screen's floor, so nobody goes later for it) */
  settleMs: 3000,
  /* a game with bots in which someone with a sit-out plays takes people from the pool first while this much is left */
  creditSeatMs: 20_000,
  /* JOINER_SOLO_FAST (shared/joinerLive.ts, on): alone with nobody within reach, rule 6 at this instead of aloneAt */
  soloAt: 3000,
  /* JOINER_SITOUT_CAP (shared/joinerLive.ts): this many games in a row mostly with bots and the next is a people game,
     held for one at most this long from the join */
  capRun: 2,
  capHoldMs: 600_000,
} as const;

/* the modes a region's games take in turn. J1: CTF and NF alternate; J3 adds Eggball slots and the `joiner-deck` setting */
export const JOINER_DECK = ['ctf', 'nf'] as const;
export type JMode = 'ctf' | 'nf';
export const deckMode = (deck: readonly JMode[], i: number): JMode => deck[((i % deck.length) + deck.length) % deck.length] ?? 'ctf';

/* a joiner game's room: `pub-<region>-<line>-j<stamp>[_<map>]` (worker.ts freshRoom with `j`) */
/* (F4: `jb<stamp>`, a short game (rules 5 and 6) on a tb-rooms build whose /healthz names JOINER_BOTS_FEAT: the room
   opens with bots in its empty seats, server-rs net.rs, so no page vote is needed; elsewhere `j` and the pages' vote) */
export const JOINER_BOTS_FEAT = 'joiner-bots';
export const isJoinerRoom = (id: unknown): boolean => typeof id === 'string' && /^pub-[a-z]+-[a-z0-9]+-j[a-z0-9]+(?:_|$)/.test(id);

export interface JWaiter {
  key: string;
  /* entered the pool (ms) */
  joined: number;
  /* the waiter's own region */
  home: string;
  /* a ticked set of regions: only those, never widened */
  set: readonly string[] | null;
  /* My region only: never widened */
  pinned?: boolean;
  /* round trip to each region (measured, else estimated), ms */
  ping: Readonly<Record<string, number>>;
  /* people in this entry (a group), 1 by default */
  n?: number;
  /* the joiner room this entry was last sent to: never sent back there by rule 2 (its game just ended for them, and a
     room whose end World has not heard of yet still looks live) */
  not?: string;
  /* fairness at odd counts (the "Fairness" note at the top): sit-outs not made up yet (left out of a people game, or put
     in a game with bots; a group: its worst member's). Never stored: World's memory, also in a signed stamp the page
     sends back (server/waiting.ts) */
  credit?: number;
  /* its last wait before this one had a sit-out it was left out for (made up or not) */
  outLast?: boolean;
  /* sit-outs counted for fairness (a newcomer starts level with the fewest in the pool; World forgets after 15 minutes
     away), the last one before this wait (ms) */
  outs?: number;
  lastOut?: number;
  seatedAt?: number;
  /* back from a game that just ended: placed from this time (its end + JR.settleMs) with the others from it */
  settle?: number;
  /* the last tie-break among those equal on all of the above: a number World draws for each wait, so no one (a slow
     page, a late join) loses every tie */
  tie?: number;
  /* JOINER_SITOUT_CAP: its last JR.capRun games were mostly with bots: held for a people game (capHeld) */
  cap?: boolean;
  /* still seated in a game (World's last report of it, its end screen too: the room plays on): the room and the other
     people seated there. Placed only where strictly more people are (gains): never a game of its own (rule 6, the 3 s
     game), never back into its own room (the "Seated already" note at the top) */
  here?: { room: string; others: number };
  now?: boolean;
}

export interface JRoom {
  id: string;
  region: string;
  /* people seated in it now, from its last report (0 before its first: everyone sent there is still held) and bots */
  humans: number;
  bots: number;
  teamSize: number;
  phase: string;
  /* when the phase ends (ms) */
  ends?: number;
  /* its one game has ended (World's `once`) */
  spent?: boolean;
  /* people on each team now, when known */
  sides?: [number, number];
  /* a game with bots in which someone with a sit-out plays (fairness): when they are back in the pool, ms (its end plus
     JR.settleMs; Infinity while not known) */
  creditBack?: number;
}

export type JRule = 1 | 2 | 4 | 5 | 6;
interface JMake { region: string; keys: string[]; n: number; bots: boolean; rule: JRule }
interface JSeat { key: string; room: string; n: number; bot: boolean }
interface JPlan { seats: JSeat[]; makes: JMake[] }

const size = (w: JWaiter) => Math.max(1, w.n ?? 1);
/* a move for `w` into a game with `others` people besides it is worth it: not seated (here), or strictly more people
   than where it is seated now */
const gains = (w: JWaiter, others: number): boolean => !w.here || others > w.here.others;
/* a seat in room r for `w`: the people seated there now (from its report, less those this pass moves out of it; held
   seats are people not there yet) beat where it is, and it is not its own room */
const seatGains = (w: JWaiter, r: JRoom, leaving: ReadonlyMap<string, number>): boolean => !w.here || (r.id !== w.here.room && gains(w, r.humans - (leaving.get(r.id) ?? 0)));

/* the widest round trip this waiter takes now (-1: its own region only) */
function reachMs(w: JWaiter, now: number): number {
  if ((w.set && w.set.length) || w.pinned) return -1;
  let max = -1;
  for (const s of JR.widen) if (now - w.joined >= s.at) max = s.ms;
  return max;
}

/* may this waiter be put in a game in region r now */
export function fitsAt(w: JWaiter, r: string, now: number): boolean {
  if (w.set && w.set.length) return w.set.includes(r);
  if (r === w.home) return true;
  const max = reachMs(w, now);
  return max >= 0 && (w.ping[r] ?? Infinity) <= max;
}

/* seats a joiner room can take now for an entry of n (none: not a live joiner game with 2 min left and people in it) */
function openSeats(r: JRoom, now: number, held = 0, n = 1, leftMs: number = JR.seatLeftMs): { people: number; bot: number } {
  const none = { people: 0, bot: 0 };
  if (!isJoinerRoom(r.id) || r.spent) return none;
  if (r.phase !== 'countdown' && r.phase !== 'playing') return none;
  if (r.humans + held < 1) return none;
  if (r.phase === 'playing' && (typeof r.ends !== 'number' || r.ends - now < leftMs)) return none;
  const free = Math.max(0, r.teamSize * 2 - r.humans - held);
  if (free < n) return none;
  /* a group needs n on one team: with the sides known, the emptier team's room (less what is held) */
  if (n > 1) {
    if (!r.sides) return none;
    const side = Math.max(r.teamSize - r.sides[0], r.teamSize - r.sides[1]) - held;
    if (side < n) return none;
  }
  const bot = Math.min(free, Math.max(0, r.bots));
  return { people: free - bot, bot };
}

/* a before b, key by key */
const lexLess = (a: readonly number[], b: readonly number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};
const order = (a: JWaiter, b: JWaiter) => a.joined - b.joined || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
const fairCmp = (a: JWaiter, b: JWaiter) => +!!b.cap - +!!a.cap || (b.credit ?? 0) - (a.credit ?? 0);
const later = (x: number | undefined, y: number | undefined) => (x === y ? 0 : x === undefined ? 1 : y === undefined ? -1 : y - x);
const outCmp = (a: JWaiter, b: JWaiter) => +!!b.outLast - +!!a.outLast || (b.outs ?? 0) - (a.outs ?? 0) || later(a.lastOut, b.lastOut) || -later(a.seatedAt, b.seatedAt) || (a.tie ?? 0) - (b.tie ?? 0);
const prio = (a: JWaiter, b: JWaiter) => fairCmp(a, b) || ((a.credit ?? 0) > 0 ? 0 : outCmp(a, b)) || order(a, b);

/* P1b's one seat in an overtime (server/waiting.ts jSubRoom): the pool's own order for a seat (prio: a sit-out not made up
   first, then the rest of the fairness, then the line's order), one person (no group), fitting the room's region now,
   never sent back to the room they just left (not, JR_LAST_MS) */
export function subPick(ws: readonly JWaiter[], room: string, region: string, now: number): JWaiter | undefined {
  let best: JWaiter | undefined;
  for (const w of ws) {
    if (size(w) !== 1 || w.not === room || !fitsAt(w, region, now)) continue;
    if (!best || prio(w, best) < 0) best = w;
  }
  return best;
}
/* every region this waiter could be placed in at some time (its set, home and every pinged region) */
const regionsOf = (w: JWaiter) => (w.set && w.set.length ? [...w.set] : [w.home, ...Object.keys(w.ping)]);

/* take entries in order while they fit in `cap` people (an entry that would overflow is skipped, never split); `first`
   goes first, and entries `skip` says are taken (or are `first`) are passed over */
function fill(list: readonly JWaiter[], cap: number, skip: (w: JWaiter) => boolean = () => false, first?: JWaiter): { took: JWaiter[]; n: number } {
  const took: JWaiter[] = [];
  let n = 0;
  if (first && size(first) <= cap) {
    took.push(first);
    n += size(first);
    if (n === cap) return { took, n };
  }
  for (const w of list) {
    if (w === first || skip(w) || n + size(w) > cap) continue;
    took.push(w);
    n += size(w);
    if (n === cap) break;
  }
  return { took, n };
}

/* fill, then leave out anyone seated whom that game would not give more people (gains), and fill again without them:
   a seated waiter only goes into a start with strictly more people than it has now. At most one pass per left-out
   entry (a start holds JR.full at most); with nobody seated it is fill */
function gainFill(list: readonly JWaiter[], cap: number, skip: (w: JWaiter) => boolean, first?: JWaiter): { took: JWaiter[]; n: number } {
  const out = new Set<string>();
  for (let i = 0; i <= JR.full; i++) {
    const f = fill(list, cap, out.size ? (x) => skip(x) || out.has(x.key) : skip, first && !out.has(first.key) ? first : undefined);
    const bad = f.took.filter((x) => !gains(x, f.n - size(x)));
    if (!bad.length) return f;
    for (const x of bad) out.add(x.key);
  }
  return { took: [], n: 0 };
}

/* rule 6's region: your own (a ticked set: your region if ticked, else the nearest ticked) */
const ownRegion = (w: JWaiter) => (w.set && w.set.length ? (w.set.includes(w.home) ? w.home : [...w.set].sort((a, b) => (w.ping[a] ?? 999) - (w.ping[b] ?? 999))[0]) : w.home);

/* JOINER_SOLO_FAST (shared/joinerLive.ts, on): `w` is alone. One person (not a group), nobody else in the pool, and in
   every region it could ever be put in (its widest reach, JR.widen's last step, or its ticked set) nobody playing a game
   (`playing`: people seated in live games by region, the panel's Playing) and no joiner room with anyone in it or on the
   way (`held`: seats sent, people not seated yet), whatever its phase (an ended game's people are back in moments). */
export function soloOf(w: JWaiter, all: readonly JWaiter[], rooms: readonly JRoom[], playing: Readonly<Record<string, number>>, held: ReadonlyMap<string, number> = new Map()): boolean {
  if (size(w) !== 1 || all.length !== 1 || all[0].key !== w.key) return false;
  const widest = w.joined + JR.aloneAt;
  const reach = new Set(regionsOf(w).filter((r) => fitsAt(w, r, widest)));
  for (const r of reach) if ((playing[r] ?? 0) > 0) return false;
  for (const r of rooms) if (reach.has(r.region) && r.humans + (held.get(r.id) ?? 0) > 0) return false;
  return true;
}

/* JOINER_SOLO_NOW (shared/joinerLive.ts, off): `w` is alone in its queue and region. One person (not a group), not
   seated in a game (`here`), and nobody else in the pool who could ever share a region with it (both at their widest
   reach, JR.widen's last step, or a ticked set). People playing elsewhere do not count: when they are back in the pool
   rule 2 seats them in its game (a few) or rule 1 starts theirs (eight). */
function soloNowOf(w: JWaiter, all: readonly JWaiter[]): boolean {
  if (size(w) !== 1 || w.here) return false;
  const reach = new Set(regionsOf(w).filter((r) => fitsAt(w, r, w.joined + JR.aloneAt)));
  for (const x of all) {
    if (x.key === w.key) continue;
    for (const r of new Set(regionsOf(x))) if (reach.has(r) && fitsAt(x, r, x.joined + JR.aloneAt)) return false;
  }
  return true;
}

/* JOINER_SITOUT_CAP: a people game (JR.peopleMin people in it or on the way): its one game on, or just over (its
   people on their way back to the pool) */
const peopleGame = (r: JRoom, held: ReadonlyMap<string, number>) => r.humans + (held.get(r.id) ?? 0) >= JR.peopleMin && (r.spent || r.phase === 'ended' || r.phase === 'countdown' || r.phase === 'playing' || r.phase === 'overtime');
/* the people games `w` could ever be put in (its widest reach) */
const peopleFor = (w: JWaiter, rooms: readonly JRoom[], held: ReadonlyMap<string, number>) => {
  const widest = w.joined + JR.aloneAt;
  return rooms.filter((r) => peopleGame(r, held) && fitsAt(w, r.region, widest));
};
/* people in the pool who could ever play in region r (settling ones too): plan's own count, World's from its index */
type PoolN = (region: string) => number;
const poolCount = (pool: readonly JWaiter[]): PoolN => {
  const memo = new Map<string, number>();
  return (r) => {
    let n = memo.get(r);
    if (n === undefined) {
      n = 0;
      for (const x of pool) if (fitsAt(x, r, x.joined + JR.aloneAt)) n += size(x);
      memo.set(r, n);
    }
    return n;
  };
};
/* JR.peopleMin or more in the pool who could play in a region `w` could ever be put in */
const poolPeople = (w: JWaiter, n: PoolN) => {
  for (const r of new Set(regionsOf(w))) if (fitsAt(w, r, w.joined + JR.aloneAt) && n(r) >= JR.peopleMin) return true;
  return false;
};
function capHeld(w: JWaiter, rooms: readonly JRoom[], now: number, held: ReadonlyMap<string, number> = new Map(), pool: PoolN = () => 0): boolean {
  return !!w.cap && now - w.joined < JR.capHoldMs && (poolPeople(w, pool) || peopleFor(w, rooms, held).length > 0);
}
export function capEta(w: JWaiter, rooms: readonly JRoom[], now: number, held: ReadonlyMap<string, number> = new Map(), pool: PoolN = () => 0): { at?: number; by?: number } | null {
  if (!capHeld(w, rooms, now, held, pool)) return null;
  const by = w.joined + JR.capHoldMs;
  const games = peopleFor(w, rooms, held);
  /* (soon: enough for a people game in the pool, less the open seats World gives first in games short of people within
     its reach) */
  const widest = w.joined + JR.aloneAt;
  const short = rooms.reduce((a, r) => (!r.spent && (r.phase === 'countdown' || r.phase === 'playing') && !peopleGame(r, held) && fitsAt(w, r.region, widest) ? a + Math.max(0, r.teamSize * 2 - r.humans - (held.get(r.id) ?? 0)) : a), 0);
  for (const rg of new Set(regionsOf(w))) if (fitsAt(w, rg, widest) && pool(rg) - short >= JR.peopleMin) return {};
  let at = Infinity;
  for (const r of games) if ((r.phase === 'playing' || r.phase === 'overtime') && typeof r.ends === 'number' && r.ends > now) at = Math.min(at, r.ends + JR.settleMs);
  return at < by ? { at } : { by };
}

/* One pass of the rules over the pool and the live rooms at `now`. `held`: seats already sent per room (rule 2).
   `solo`: JOINER_SOLO_FAST on, with the people playing by region (soloOf); without it the rules are exactly as above. */
/* (`solo.now`: JOINER_SOLO_NOW on, soloNowOf) */
export function plan(all: readonly JWaiter[], rooms: readonly JRoom[], now: number, held: ReadonlyMap<string, number> = new Map(), solo?: { playing: Readonly<Record<string, number>>; now?: boolean; fast?: boolean }): JPlan {
  /* (back from a game that just ended: placed with the others from it, JR.settleMs after its end; never someone who has
     waited JR.peopleAt already) */
  const settling = (w: JWaiter) => w.settle !== undefined && w.settle > now && now - w.joined < JR.peopleAt;
  const waiters = all.some((w) => w.settle !== undefined) ? all.filter((w) => !settling(w)) : all;
  /* (JOINER_SITOUT_CAP: held for a people game, in no game with bots this pass) */
  const capped = all.some((w) => w.cap) ? ((n) => new Set(waiters.filter((w) => capHeld(w, rooms, now, held, n)).map((w) => w.key)))(poolCount(all)) : null;
  const isCapped = (w: JWaiter) => !!capped?.has(w.key);
  /* (seats this step gave someone held, in a room that stays under JR.peopleMin people: given back) */
  const unseatCapped = (from: number) => {
    if (!capped) return;
    for (let i = seats.length - 1; i >= from; i--) {
      const st = seats[i];
      if (!capped.has(st.key) || (rooms.find((r) => r.id === st.room)?.humans ?? 0) + (hold.get(st.room) ?? 0) >= JR.peopleMin) continue;
      seats.splice(i, 1);
      taken.delete(st.key);
      const h = waiters.find((x) => x.key === st.key)?.here;
      if (h) leaving.set(h.room, (leaving.get(h.room) ?? 0) - st.n);
      hold.set(st.room, (hold.get(st.room) ?? 0) - st.n);
    }
  };
  const byJoin = [...waiters].sort(order);
  const left = [...waiters].sort(prio);
  const taken = new Set<string>();
  const seats: JSeat[] = [];
  const makes: JMake[] = [];
  const free = () => left.filter((w) => !taken.has(w.key));
  const isTaken = (w: JWaiter) => taken.has(w.key);
  /* (who fits each region now, in line order, made once per pass: a pass's work grows with the pool, not its square) */
  const fitList = new Map<string, JWaiter[]>();
  for (const w of left)
    for (const r of new Set(regionsOf(w))) {
      if (!fitsAt(w, r, now)) continue;
      const l = fitList.get(r);
      if (l) l.push(w);
      else fitList.set(r, [w]);
    }
  const fits = (r: string) => fitList.get(r) ?? [];
  /* the regions in the order the pool names them (who is free first, their regions first: the tie order of rule 1) */
  const every = new Set(left.flatMap(regionsOf));
  const regionOrder = () => {
    const out = new Set<string>();
    for (const w of left) {
      if (taken.has(w.key)) continue;
      for (const r of regionsOf(w)) out.add(r);
      if (out.size === every.size) break;
    }
    return out;
  };
  /* (seated entries this pass moves out of their rooms, per room: those rooms have that many fewer for a seat) */
  const leaving = new Map<string, number>();
  const leave = (w: JWaiter) => w.here && leaving.set(w.here.room, (leaving.get(w.here.room) ?? 0) + size(w));
  const make = (region: string, took: JWaiter[], n: number, bots: boolean, rule: JRule) => {
    for (const w of took) (taken.add(w.key), leave(w));
    makes.push({ region, keys: took.map((w) => w.key), n, bots, rule });
  };
  const hold = new Map(held);
  const seat = (w: JWaiter, room: JRoom, bot: boolean) => {
    taken.add(w.key);
    leave(w);
    hold.set(room.id, (hold.get(room.id) ?? 0) + size(w));
    seats.push({ key: w.key, room: room.id, n: size(w), bot });
  };

  /* (fairness: the extras' games with bots, and a region's people starts held for the soonest of them, or for someone
     with a sit-out back from one and still settling) */
  const credit = rooms.filter((r) => r.creditBack !== undefined);
  const late = waiters === all ? [] : all.filter((w) => (w.credit ?? 0) > 0 && settling(w));
  let onHold = (_took: readonly JWaiter[]) => false;
  if (credit.length || late.length) {
    /* (per region once: a pass stays linear in the pool however many such games there are) */
    const memo = new Map<string, { n: number; oldest: number }>();
    const stat = (r: string) => {
      let m = memo.get(r);
      if (!m) memo.set(r, (m = fits(r).reduce((a, w) => ({ n: a.n + size(w), oldest: isCapped(w) ? a.oldest : Math.min(a.oldest, w.joined) }), { n: 0, oldest: now })));
      return m;
    };
    const fitN = (r: string) => stat(r).n;
    const oldest = (r: string) => stat(r).oldest;
    const due = (r: string, back: number) => now < back && back <= oldest(r) + JR.aloneAt && fitN(r) < 2 * JR.full;
    const soon = (c: JRoom) => due(c.region, c.creditBack!);
    /* (a start is held when anyone in it could play in such a region: widening never takes them round it) */
    const held1 = [...new Set([...credit.filter(soon).map((c) => c.region), ...late.filter((w) => due(w.home, w.settle!)).map((w) => w.home)])];
    if (held1.length) onHold = (took) => took.some((w) => held1.some((r) => fitsAt(w, r, now)));
    /* the extras' game first: its open seats (with JR.creditSeatMs left) before any fresh start in its region */
    const cur = new Map<string, number>();
    const from = seats.length;
    for (const c of credit) {
      const o1 = openSeats(c, now, hold.get(c.id) ?? 0, 1, JR.creditSeatMs);
      if (soon(c) || o1.people + o1.bot === 0) continue;
      const l = fits(c.region);
      /* (from the region's first entry not taken yet) */
      let i = cur.get(c.region) ?? 0;
      while (i < l.length && taken.has(l[i].key)) i++;
      cur.set(c.region, i);
      for (; i < l.length; i++) {
        const w = l[i];
        if (taken.has(w.key) || w.not === c.id || !seatGains(w, c, leaving)) continue;
        const o = openSeats(c, now, hold.get(c.id) ?? 0, size(w), JR.creditSeatMs);
        if (o.people + o.bot === 0) break;
        if (o.people + o.bot >= size(w)) seat(w, c, o.people < size(w));
      }
    }
    unseatCapped(from);
  }

  /* 1. full games: the region where the most fit first (ties: whoever waited longest) */
  for (let guard = 0; guard < 1000; guard++) {
    let best: { region: string; took: JWaiter[]; n: number } | null = null;
    for (const r of regionOrder()) {
      const f = gainFill(fits(r), JR.full, isTaken);
      if (f.n !== JR.full || onHold(f.took)) continue;
      /* (the region whose start takes someone with a sit-out first; else whoever waited longest) */
      const k = best ? fairCmp(f.took[0], best.took[0]) : -1;
      if (!best || k < 0 || (k === 0 && f.took[0].joined < best.took[0].joined)) best = { region: r, ...f };
    }
    if (!best) break;
    make(best.region, best.took, best.n, false, 1);
  }

  /* 2. open seats in live joiner games: people short first, then bot seats; your region, nearer, fuller */
  /* (only rooms with a seat now; a room filled meanwhile is skipped by openSeats) */
  const open = rooms.filter((r) => { const o = openSeats(r, now, hold.get(r.id) ?? 0, 1); return o.people + o.bot > 0; });
  const from2 = seats.length;
  for (const w of open.length ? free() : []) {
    let pick: { room: JRoom; bot: boolean; k: number[] } | null = null;
    for (const r of open) {
      if (r.id === w.not || !fitsAt(w, r.region, now) || !seatGains(w, r, leaving)) continue;
      const o = openSeats(r, now, hold.get(r.id) ?? 0, size(w));
      if (o.people + o.bot < size(w)) continue;
      const bot = o.people < size(w);
      const k = [bot ? 1 : 0, r.region === w.home ? 0 : 1, w.ping[r.region] ?? 999, -r.humans];
      if (!pick || lexLess(k, pick.k)) pick = { room: r, bot, k };
    }
    if (!pick) continue;
    seat(w, pick.room, pick.bot);
  }
  unseatCapped(from2);

  /* (JOINER_SOLO_FAST: alone with nobody within reach, rule 6 now, from JR.soloAt; an open seat above came first) */
  if (solo && solo.fast !== false && all.length === 1) {
    const w = all[0];
    if (!taken.has(w.key) && !isCapped(w) && !w.here && now - w.joined >= JR.soloAt && now - w.joined < JR.aloneAt && soloOf(w, all, rooms, solo.playing, hold)) make(ownRegion(w), [w], size(w), true, 6);
  }
  /* (JOINER_SOLO_NOW: alone in its queue and region, rule 6 in this pass; an open seat above came first, so whoever
     arrives next joins this game instead of starting another) */
  if (solo?.now)
    for (const w of byJoin) if (!taken.has(w.key) && !isCapped(w) && now - w.joined < JR.aloneAt && soloNowOf(w, all)) make(ownRegion(w), [w], size(w), true, 6);

  /* 4 to 6, by the oldest waiter's time */
  for (const w of byJoin) {
    if (taken.has(w.key)) continue;
    const waited = now - w.joined;
    if (waited < JR.peopleAt) break;
    /* the region where the most can play with this waiter (ties: its home, then its nearer) */
    let best: { region: string; took: JWaiter[]; n: number; k: number[] } | null = null;
    for (const r of regionsOf(w)) {
      if (!fitsAt(w, r, now)) continue;
      const f = gainFill(fits(r), JR.full, isTaken, w);
      /* (seated, and no start here gives it more people: not this region) */
      if (!f.took.includes(w)) continue;
      const k = [-f.n, r === w.home ? 0 : 1, w.ping[r] ?? 999];
      if (!best || lexLess(k, best.k)) best = { region: r, ...f, k };
    }
    if (!best) continue;
    if (best.n >= JR.peopleMin && onHold(best.took)) continue;
    if (best.n >= JR.full) make(best.region, best.took, best.n, false, 1);
    else if (best.n >= JR.peopleMin) make(best.region, best.took, best.n, false, 4);
    else {
      /* (a game with bots: nobody held for a people game goes in it) */
      if (isCapped(w)) continue;
      if (capped && best.took.some(isCapped)) best = { ...best, ...gainFill(fits(best.region), JR.full, (x) => isTaken(x) || isCapped(x), w) };
      if (!best.took.includes(w)) continue;
      if (waited >= JR.shortAt && best.n >= JR.shortMin) make(best.region, best.took, best.n, true, 5);
      /* (seated in a game with bots already: never one of its own, it plays on where it is) */
      else if (waited >= JR.aloneAt && !w.here) {
        /* alone: your own region (a ticked set: your region if ticked, else the nearest ticked) */
        make(ownRegion(w), [w], size(w), true, 6);
      }
    }
  }
  /* (Next game pressed, `now`: nothing above placed it, a game of its own with bots in this pass) */
  for (const w of byJoin) if (w.now && !taken.has(w.key) && !isCapped(w)) make(ownRegion(w), [w], size(w), true, 6);
  return { seats, makes };
}

