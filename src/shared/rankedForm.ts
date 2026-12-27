import { RANKED, RANKED_RULES, takesOne, takesTeam, type RankedRule, type RankedSizes } from './ranked';
import { RANKED_FAIR, fairShape, rankedWindow, splitCost } from './rankedFair';
import { RANKED_QUEUE, bestBlock, holdUntil, type Soon } from './rankedQueue';

export interface Cand {
  userId: number;
  /* lasting rating (matchmaking's number) */
  r: number;
  /* networkOf(ip): at most one person per network in a match */
  net: string;
  /* in line since (kept when a ready check sends them back to the front) */
  joined: number;
  /* the regions they may play in (their ticked set, or every region with a server) */
  regions: readonly string[];
  /* ping per region (measured, else estimated) */
  ping: Readonly<Record<string, number>>;
  /* a short break after a ranked game until then (World's clock): skipped here, place kept, no window waits for them */
  rest?: number;
  /* the match sizes they accept (absent: team games only) */
  sizes?: RankedSizes;
}
/* (bots: bot seats a side, fair matches only; side counts people) */
interface Formed { region: string; side: number; teams: [Cand[], Cand[]]; split: string; worst: number; bots?: number; seed?: number }
/* Fair matches' context (World: rankedLine.ts fairOpts): whether a region seats bots (RANKED_BOT_SEATS and its servers
   name ranked-match, and the game seats bots), team sizes under the minimum some pool map is tagged for (people a side),
   whether a 1 v 1 may form, the rating window on */
export interface FairOpts { bots: (region: string) => boolean; small: readonly number[]; one: boolean; window: boolean }
/* (holds: the ranked queue's holds this pass, shared/rankedQueue.ts: a list's key, until when, its people; only with `q`) */
interface FormOut { matches: Formed[]; waitUntil: number | null; gather: Record<string, Gather>; holds?: { k: string; until: number; users: number[] }[] }
/* The ranked queue's options (shared/rankedQueue.ts, RANKED_QUEUE_LIVE; World: rankedLine.ts): the games in each region
   whose people come back soon, and the latest moment each person may still be held to (World's per-person record;
   absent: now + holdMaxMs), and the games World forms after this one in the same tick (`later`, in its order: each one's
   line as it stands before this pass, its regions, windows, size rule and fair options, exactly as World will pass
   them), so the never-fewer check counts the whole tick. Absent: as before, byte for byte */
export interface QueueOpts { soon: Readonly<Record<string, readonly Soon[]>>; capOf?: (userId: number) => number; later?: readonly LaterPass[] }
export interface LaterPass { line: readonly Cand[]; regions: readonly string[]; gather: Readonly<Record<string, Gather>>; rule: Rule; fair?: FairOpts }

const pingLimit = (c: Pick<Cand, 'joined'>, now: number) => (now - c.joined >= RANKED.openAfterMs ? RANKED.pingOpenMs : RANKED.pingMs);
export const fitsRanked = (c: Cand, r: string, now: number) => c.regions.includes(r) && (c.ping[r] ?? Infinity) <= pingLimit(c, now);
const byLine = (a: Cand, b: Cand) => a.joined - b.joined || a.userId - b.userId;

function onePerNet(list: readonly Cand[]): Cand[] {
  const seen = new Set<string>();
  return list.filter((c) => !seen.has(c.net) && !!seen.add(c.net));
}

/* a split's name: the user ids of the side holding the lowest id, then the other's */
export const splitKey = (a: readonly Cand[], b: readonly Cand[]) => {
  const [x, y] = [a.map((c) => c.userId).sort((p, q) => p - q), b.map((c) => c.userId).sort((p, q) => p - q)];
  return (x[0] < y[0] ? [x, y] : [y, x]).map((s) => s.join('.')).join('|');
};

export function splitTeams(people: readonly Cand[], last: string | null = null, fair = false, seed?: number): { teams: [Cand[], Cand[]]; split: string; gap: number } {
  const n = people.length, side = n >> 1;
  const opts: { a: Cand[]; b: Cand[]; gap: number; cost: number; key: string }[] = [];
  /* subsets of size `side` holding people[0] (the mirror of each is the same split) */
  const pick = (from: number, chosen: number[]) => {
    if (chosen.length === side) {
      const a = chosen.map((i) => people[i]), b = people.filter((_, i) => !chosen.includes(i));
      const avg = (t: Cand[]) => t.reduce((s, c) => s + c.r, 0) / t.length;
      const gap = Math.abs(avg(a) - avg(b));
      opts.push({ a, b, gap, cost: fair ? splitCost(a.map((c) => c.r), b.map((c) => c.r)) : gap, key: splitKey(a, b) });
      return;
    }
    for (let i = from; i < n; i++) pick(i + 1, [...chosen, i]);
  };
  pick(1, [0]);
  opts.sort((p, q) => p.cost - q.cost);
  const best = opts[0];
  const near = last ? opts.filter((o) => o.key !== last && o.cost <= best.cost + RANKED.splitNear) : [];
  const from = near.length ? near : opts;
  let o = from[0];
  if (seed !== undefined) {
    const ties = from.filter((x) => x.cost <= from[0].cost + 1e-6);
    o = ties[seededInt(seed, ties.length)];
  }
  return { teams: [o.a, o.b], split: o.key, gap: o.gap };
}
/* a match's tie-break seed (FNV-1a over its people's ids, in line order, and the moment it formed) */
export function splitSeed(ids: readonly number[], now: number): number {
  let h = 0x811c9dc5;
  for (const x of [...ids, now]) for (const ch of String(x) + ',') h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h;
}
/* a whole number under n from a seed (mulberry32's step) */
function seededInt(seed: number, n: number): number {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
}

/* the gather window of a region (19:45): opened when the line there first makes a legal match; `since` restarts once
   (`again`) when the side steps up; `side` is the side seen last */
export interface Gather { start: number; since: number; side: number; again?: true }
/* when a gathering match goes: a 1 v 1 after oneVOneMs without a fourth; else gatherMs from `since`, at most
   gatherCapMs from `start` */
const gatherEnds = (g: Gather) => (g.side === 1 ? g.start + RANKED.oneVOneMs : Math.min(g.since + RANKED.gatherMs, g.start + RANKED.gatherCapMs));
function stepGather(was: Gather | undefined, side: number, now: number): Gather {
  if (!was) return { start: now, since: now, side };
  /* (a 1 v 1 that became a 2 v 2 or more: a new legal match, its own window) */
  if (was.side === 1 && side > 1) return { start: now, since: now, side };
  if (side > was.side && !was.again) return { start: was.start, since: now, side, again: true };
  return { ...was, side };
}

/* Fair matches' rating window (shared/rankedFair.ts rankedWindow): `fit` in line order cut, one per network, to the
   people within the window of the earliest member it can form a match around (`ok`): each member in line order is
   tried as the one the window is centred on, with the window their own wait gives. Off, or fewer than RANKED_FAIR.few
   networks in `fit`: the whole list. null: no window forms a match. */
function fairList(fit: readonly Cand[], now: number, window: boolean, ok: (list: Cand[]) => boolean): Cand[] | null {
  const all = onePerNet(fit);
  if (!window || all.length < RANKED_FAIR.few) return ok(all) ? all : null;
  for (const h of all) {
    const w = rankedWindow(now - h.joined);
    const list = onePerNet(fit.filter((c) => Math.abs(c.r - h.r) <= w));
    if (ok(list)) return list;
  }
  return null;
}

/* a gather window's key: the region for its team game, region|1 for its 1 v 1 */
const winKey = (r: string, side: number) => (side === 1 ? `${r}|1` : r);

type Rule = Pick<RankedRule, 'side' | 'least' | 'max' | 'sizes'> & { bots?: boolean };
/* one pass's context, the same for every list in it; `later`: the later games of the tick (QueueOpts.later), each with
   its line in line order without anyone on a break, its own context and the bound on its part of a reach */
interface PassCx { now: number; gather: Readonly<Record<string, Gather>>; rule: Rule; fair?: FairOpts; later?: { pool: Cand[]; regions: readonly string[]; cx: PassCx; max: number }[] }
/* one pass's state so far: the people not yet formed (line order), the matches formed, the people held this pass (a
   window gathering for them, or a hold), the windows open after this pass (`next`), the lists a match formed in this
   pass (their window starts fresh), the lists a match was legal in, the lists a hold kept, the earliest moment World
   must look again, and the holds. `count`: the never-fewer check's copy, which only counts matches (no teams) */
interface PassState { pool: Cand[]; matches: Formed[]; held: Set<number>; next: Record<string, Gather>; formedIn: Set<string>; legal: Set<string>; heldK: Set<string>; waitUntil: number | null; holds?: FormOut['holds']; count?: true }
/* the match the pass forms next: its region, list key, list, the people it takes, side, worst ping and bot seats */
interface Choice { r: string; k: string; list: Cand[]; take: Cand[]; side: number; worst: number; bots?: number }

const until = (st: PassState, t: number) => {
  st.waitUntil = st.waitUntil === null ? t : Math.min(st.waitUntil, t);
};

/* `line`: every member counted (whatever they are doing); `gather`: the windows from the last pass (World keeps them in
   memory; lost on a restart, which opens them again: at most one more window). Back: the matches to send a ready
   check now, the windows still open, and the earliest moment one ends (World ticks then). */
export function formRanked(line: readonly Cand[], regions: readonly string[], now: number, gather: Readonly<Record<string, Gather>> = {}, rule: Rule = RANKED_RULES.capture, fair?: FairOpts, q?: QueueOpts): FormOut {
  /* (on a break: left out entirely, so a match full without them goes as if they were not there; World ticks again at
     the first break's end) */
  const resting = line.filter((c) => (c.rest ?? 0) > now);
  const st: PassState = {
    pool: line.filter((c) => !((c.rest ?? 0) > now)).sort(byLine),
    matches: [],
    held: new Set(),
    next: {},
    formedIn: new Set(),
    legal: new Set(),
    heldK: new Set(),
    waitUntil: resting.length ? Math.min(...resting.map((c) => c.rest!)) : null,
  };
  const cx: PassCx = { now, gather, rule, ...(fair ? { fair } : {}) };
  if (q?.later?.length) cx.later = q.later.map((l) => ({ pool: l.line.filter((c) => !((c.rest ?? 0) > now)).sort(byLine), regions: l.regions, cx: { now, gather: l.gather, rule: l.rule, ...(l.fair ? { fair: l.fair } : {}) }, max: RANKED_QUEUE.fewerMaxBig }));
  passLoop(st, regions, cx, q);
  /* a window this pass did not reach (its region's head went elsewhere) stays open while that list can still play */
  for (const [k, g] of Object.entries(gather)) if (!(k in st.next) && !st.formedIn.has(k) && st.legal.has(k)) {
    st.next[k] = g;
    until(st, gatherEnds(g));
  }
  return { matches: st.matches, waitUntil: st.waitUntil, gather: st.next, ...(st.holds ? { holds: st.holds } : {}) };
}

/* (the connected part of `pool` over `regions`: from the regions in `rs` and those the people in `ids` fit, everyone
   who fits one of them, and again every region one of them fits, until nothing is added; null once it holds more than
   `max` people (the bound: the caller goes in line order). O(pool x regions x rounds)) */
function partOf(pool: readonly Cand[], regions: readonly string[], now: number, rs: Set<string>, ids: ReadonlySet<number> | null, max: number) {
  if (ids) for (const c of pool) if (ids.has(c.userId)) for (const x of regions) if (fitsRanked(c, x, now)) rs.add(x);
  let ps: Cand[] = [];
  for (let grew = true; grew;) {
    grew = false;
    ps = rs.size ? pool.filter((c) => regions.some((x) => rs.has(x) && fitsRanked(c, x, now))) : [];
    if (ps.length > max) return null;
    for (const x of regions) if (!rs.has(x) && ps.some((c) => fitsRanked(c, x, now))) {
      rs.add(x);
      grew = true;
    }
  }
  return { people: ps, regions: regions.filter((x) => rs.has(x)) };
}

/* the people and regions a choice of match in region `r` can change, this pass's and each later game's of the tick */
interface Reach { people: Cand[]; regions: readonly string[]; later: { people: Cand[]; regions: readonly string[] }[] }

/* (the ranked queue: the people and regions a match in region `r` can change. This pass: everyone in the pool who fits
   `r`, and again everyone who fits a region one of them fits, until nothing is added: the connected part of the pass
   holding `r`; a match elsewhere takes nobody from it and touches none of its windows, so only these people's games
   can differ between two choices of a match in `r`. With later games in the tick (cx.later), whoever the choice can
   take or leave is in their lines too: each later game's connected part holding any of these people (its line less
   whoever this pass has formed), and again this pass's parts holding any of theirs, across every game, until nothing
   is added. null when this pass's part holds more than `max` people, or a later game's more than its own bound.
   O(pool x regions x rounds) a game) */
function reachOf(st: PassState, regions: readonly string[], r: string, cx: PassCx, max: number): Reach | null {
  const { now } = cx;
  let g = partOf(st.pool, regions, now, new Set([r]), null, max);
  if (!g) return null;
  if (!cx.later?.length) return { ...g, later: [] };
  const formed = new Set<number>();
  for (const m of st.matches) for (const t of m.teams) for (const c of t) formed.add(c.userId);
  const pools = cx.later.map((l) => (formed.size ? l.pool.filter((c) => !formed.has(c.userId)) : l.pool));
  const ids = new Set(g.people.map((c) => c.userId));
  for (;;) {
    const was = ids.size;
    const later: Reach['later'] = [];
    for (let h = 0; h < pools.length; h++) {
      const part = partOf(pools[h], cx.later[h].regions, now, new Set(), ids, cx.later[h].max);
      if (!part) return null;
      later.push(part);
      for (const c of part.people) ids.add(c.userId);
    }
    g = partOf(st.pool, regions, now, new Set(g.regions), ids, max);
    if (!g) return null;
    for (const c of g.people) ids.add(c.userId);
    if (ids.size === was) return { ...g, later };
  }
}

/* (the ranked queue's never-fewer check P2-A and P2-X1: whether
   forming `b` now leaves this tick fewer games than forming `t`, line order, would. Each choice is played out by this
   pass's own loop (passLoop, line order, no `q`) on a copy of the pass's state: its windows (World's, the ones opened
   or formed in this pass), the people held so far, bot seats, sizes and 1 v 1s exactly as the real pass sees them, over
   the connected part the choice can reach (reachOf); then each later game of the tick in World's order, line order
   from a fresh state as World starts it, over its part less whoever the earlier passes of the copy formed. Every later
   match the real passes form is checked the same way, so by induction the tick never forms fewer games than line
   order in every pass (a hold aside). Cost: two line-order runs of the rest of the tick over the reached people) */
function fewerAfter(st: PassState, reach: Reach, cx: PassCx, p: Choice, b: readonly Cand[]): boolean {
  const games = (take: readonly Cand[]) => {
    const sim: PassState = { pool: [...reach.people], matches: [], held: new Set(st.held), next: { ...st.next }, formedIn: new Set(st.formedIn), legal: new Set(), heldK: new Set(st.heldK), waitUntil: null, count: true };
    formMatch(sim, cx, p, take);
    passLoop(sim, reach.regions, cx);
    let n = sim.matches.length;
    if (reach.later.length) {
      const gone = new Set<number>();
      for (const m of sim.matches) for (const c of m.teams[0]) gone.add(c.userId);
      reach.later.forEach((part, h) => {
        if (!part.people.length) return;
        const l: PassState = { pool: part.people.filter((c) => !gone.has(c.userId)), matches: [], held: new Set(), next: {}, formedIn: new Set(), legal: new Set(), heldK: new Set(), waitUntil: null, count: true };
        passLoop(l, part.regions, cx.later![h].cx);
        n += l.matches.length;
        for (const m of l.matches) for (const c of m.teams[0]) gone.add(c.userId);
      });
    }
    return n;
  };
  return games(b) < games(p.take);
}

/* a match formed: whoever is left in its list starts a fresh window, and so does the region's other list when someone
   taken was in it too; a window gathering this pass for other people is left alone */
function formMatch(st: PassState, cx: PassCx, p: Choice, take: readonly Cand[]) {
  if (!st.heldK.has(p.k)) {
    delete st.next[p.k];
    st.formedIn.add(p.k);
  }
  const other = winKey(p.r, p.side === 1 ? 2 : 1);
  if (cx.rule.sizes && take.some((c) => (p.side === 1 ? takesTeam(c.sizes) : takesOne(c.sizes)))) st.formedIn.add(other);
  if (st.count) st.matches.push({ region: p.r, side: p.side, teams: [[...take], []], split: '', worst: p.worst });
  else {
    const seed = cx.fair ? splitSeed(take.map((c) => c.userId), cx.now) : undefined;
    const t = splitTeams(take, null, !!cx.fair, seed);
    st.matches.push({ region: p.r, side: p.side, teams: t.teams, split: t.split, worst: p.worst, ...(p.bots ? { bots: p.bots } : {}), ...(seed !== undefined ? { seed } : {}) });
  }
  const gone = new Set(take.map((c) => c.userId));
  st.pool = st.pool.filter((c) => !gone.has(c.userId));
}

const sameSet = (a: readonly Cand[], b: readonly Cand[]) => a.length === b.length && a.every((c) => b.includes(c));

/* the pass: match after match, the earliest in line first, until no list can play */
function passLoop(st: PassState, regions: readonly string[], cx: PassCx, q?: QueueOpts) {
  const { now, gather, rule, fair } = cx;
  const { held, next, formedIn, legal, heldK } = st;
  /* (each region's people in line order and its legal lists, worked out once and again only when they can change: the
     pool only loses the people a match takes (formMatch) and `held` only grows, and a region's lists read nothing else
     that changes in a pass, so a region is worked out again when it lost someone, and every region when anyone was
     newly held. The same lists in the same order as working out every region on every step, which cost O(pool x
     regions) a step: P2-X2) */
  type L = { r: string; k: string; list: Cand[]; side: number; bots?: number };
  const byR = new Map(regions.map((r) => [r, st.pool.filter((c) => fitsRanked(c, r, now))] as const));
  const done = new Map<string, L[]>();
  let pool = st.pool, heldN = held.size;
  /* the legal lists of region r: with Match sizes (Capture) a team game from those who accept one (4 or more) and a
     1 v 1 from those who accept one (2 or more); else one list by the game's size rule */
  const listsOf = (r: string): L[] => {
    const out: L[] = [];
    const fit = byR.get(r)!.filter((c) => !held.has(c.userId));
    if (fair) {
      /* (people a side the list's size rule gives, then the fair shape: 0 when no match may form) */
      /* (bot seats once the list's earliest has waited RANKED_FAIR.botAfterMs; World ticks again when that comes) */
      const bots = rule.bots !== false && fair.bots(r);
      const shapeOf = (list: Cand[], team: boolean) => {
        if (!team) return list.length >= 2 && fair.one ? { side: 1, bots: 0 } : null;
        const people = list.length >= rule.least ? rule.side(list.length) : 0;
        const s = people ? fairShape(people, bots && now - list[0].joined >= RANKED_FAIR.botAfterMs, fair.small) : null;
        return s && (!rule.sizes || s.side >= 2) ? s : null;
      };
      if (bots) for (const c of fit) if (c.joined + RANKED_FAIR.botAfterMs > now) {
        until(st, c.joined + RANKED_FAIR.botAfterMs);
        break;
      }
      const add = (from: Cand[], k: string, team: boolean) => {
        const w = fairList(from, now, fair.window, (l) => !!shapeOf(l, team));
        const s = w && shapeOf(w, team);
        if (w && s) out.push({ r, k, list: w, side: s.side, ...(s.bots ? { bots: s.bots } : {}) });
      };
      if (!rule.sizes) add(fit, r, true);
      else {
        add(fit.filter((c) => takesTeam(c.sizes)), winKey(r, 2), true);
        add(fit.filter((c) => takesOne(c.sizes)), winKey(r, 1), false);
      }
      return out;
    }
    if (!rule.sizes) {
      const list = onePerNet(fit);
      const side = list.length >= rule.least ? rule.side(list.length) : 0;
      if (side) out.push({ r, k: r, list, side });
      return out;
    }
    const team = onePerNet(fit.filter((c) => takesTeam(c.sizes)));
    const ts = rule.side(team.length);
    if (ts >= 2) out.push({ r, k: winKey(r, 2), list: team, side: ts });
    const one = onePerNet(fit.filter((c) => takesOne(c.sizes)));
    if (one.length >= 2) out.push({ r, k: winKey(r, 1), list: one, side: 1 });
    return out;
  };
  for (;;) {
    if (st.pool !== pool) {
      pool = st.pool;
      const live = new Set(pool);
      for (const [r, l] of byR) {
        const left = l.filter((c) => live.has(c));
        if (left.length !== l.length) {
          byR.set(r, left);
          done.delete(r);
        }
      }
    }
    if (held.size !== heldN) {
      heldN = held.size;
      done.clear();
    }
    const lists: L[] = [];
    for (const r of regions) {
      let x = done.get(r);
      if (!x) done.set(r, (x = listsOf(r)));
      lists.push(...x);
    }
    if (!lists.length) break;
    for (const x of lists) legal.add(x.k);
    const head = lists.map((x) => x.list[0]).sort(byLine)[0];
    let pickR: Choice | null = null;
    for (const x of lists) {
      if (x.list[0] !== head) continue;
      const take = x.list.slice(0, 2 * x.side);
      const worst = Math.max(...take.map((c) => c.ping[x.r] ?? Infinity));
      if (!pickR || x.side > pickR.side || (x.side === pickR.side && worst < pickR.worst)) pickR = { ...x, take, worst };
    }
    const p = pickR!;
    /* (a 1 v 1 of two who accept only a 1 v 1: nothing bigger can come for them, so no window) */
    const at = !!rule.sizes && p.side === 1 && p.take.every((c) => c.sizes === 'one');
    /* short of the biggest side (4 v 4 in Capture): the gather window, in case more come (everyone in its list is held:
       nobody jumps the head elsewhere; people outside that list, who could not play in it, are not held) */
    if (p.side < rule.max && !at) {
      /* (a second list for a window already gathering this pass, people sharing networks with it: held with it) */
      if (p.k in next) {
        for (const c of p.list) held.add(c.userId);
        continue;
      }
      const g = stepGather(next[p.k] ?? (formedIn.has(p.k) ? undefined : gather[p.k]), p.side, now);
      const ends = gatherEnds(g);
      if (now < ends) {
        next[p.k] = g;
        for (const c of p.list) held.add(c.userId);
        until(st, ends);
        continue;
      }
    }
    /* (the ranked queue, `q`: the match is the block closest in rating holding the head and anyone in line starveMs,
       not the first in line order, unless that leaves this pass fewer games than line order would (fewerAfter: one
       per network can strand two of a network in the rest, a block can take people another region needed, a short
       game whose window ran out can lose its people); and it may wait for a game in its region that ends soon:
       holdUntil, only its own people held, each at most holdMaxMs from their own first hold) */
    if (q) {
      /* (the never-fewer check plays the rest of the pass out twice over the people it can reach for each match: the
         split is tried only while those people (reachOf: the region's, and everyone sharing a region with them; one
         region alone: the region's) number at most RANKED_QUEUE.fewerMaxN, fewerMaxBig for 4 v 4 or more; past it,
         line order, which can never form fewer games, and the split again once they are down to that size, later in
         the same pass too: round 2 C6) */
      const max = p.side >= 4 ? RANKED_QUEUE.fewerMaxBig : RANKED_QUEUE.fewerMaxN;
      /* (the list is part of the reach: over the bound already, no need to look further) */
      const reach = p.list.length > p.take.length && p.list.length <= max ? reachOf(st, regions, p.r, cx, max) : null;
      if (reach) {
        const starving = new Set(p.list.filter((c) => now - c.joined >= RANKED_QUEUE.starveMs).map((c) => c.userId));
        const b = bestBlock(p.list, p.take.length, head.userId, starving);
        if (b && (sameSet(b, p.take) || !fewerAfter(st, reach, cx, p, b))) {
          p.take = b;
          p.worst = Math.max(...b.map((c) => c.ping[p.r] ?? Infinity));
        }
      }
      const h = holdUntil({ take: p.take, pool: p.list, soon: q.soon[p.r] ?? [], head: head.userId, now, ...(q.capOf ? { capOf: q.capOf } : {}) });
      if (h && now < h.until) {
        if (!(p.k in next)) {
          const was = formedIn.has(p.k) ? undefined : gather[p.k];
          next[p.k] = { ...(was ?? { start: now, since: now, side: p.side }), side: p.side };
        }
        heldK.add(p.k);
        for (const u of h.users) held.add(u);
        (st.holds ??= []).push({ k: p.k, until: h.until, users: h.users });
        until(st, h.until);
        continue;
      }
    }
    formMatch(st, cx, p, p.take);
  }
}
