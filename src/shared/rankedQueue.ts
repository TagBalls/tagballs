
import { RANKED_READY_MS } from './ranked';

export const RANKED_QUEUE = {
  /* the rating spread (best minus worst) a match may have at once, and how it widens with the longest wait in it */
  spreadBase: 250,
  spreadStep: 100,
  spreadStepMs: 30_000,
  /* a hold must narrow the head's match by at least this many points */
  gain: 100,
  /* the longest a match that could form is held for a game about to end */
  holdMaxMs: 90_000,
  /* the people of a game that ends are counted back this long after its clock ends (the break, RANKED.restMs, plus a
     poll), when World works out a hold */
  backMs: 25_000,
  /* in line this long: in the next match formed, never held */
  starveMs: 180_000,
  /* a replacement's own time to accept: the Ready card's (shared/ranked.ts RANKED_READY_MS) */
  inviteMs: RANKED_READY_MS,
  /* replacements a check may make, and its longest life with them */
  maxReplace: 4,
  lifeMs: 90_000,
  /* a room report older than this causes no hold (rooms report on a change and every 8 s at least: server-rs
     worldcalls.rs, reportPace.ts; about four report periods) */
  clockStaleMs: 30_000,
  /* the exhaustive partition's limits (people in one region's list, matches at once) */
  maxN: 48,
  maxK: 3,
  /* the split is tried only while the people it can reach (the region's and everyone sharing a region with them)
     number at most this many (its never-fewer-games check plays the rest of the pass out twice for each match: 122 ms
     a pass at 400 unbounded); past it, line order. fewerMaxBig for a match of 4 v 4 or more (a quarter as many matches
     per person to check, and bestBlock's blocks of 8 are cheap), so one person shared with a busy region turns the
     split off for a small one later */
  fewerMaxN: 48,
  fewerMaxBig: 96,
};

/* the spread a match may have at once for the longest wait in it (ms): 250 at first, 100 more each 30 s */
const allowedSpread = (waitMs: number): number =>
  RANKED_QUEUE.spreadBase + RANKED_QUEUE.spreadStep * Math.floor(Math.max(0, waitMs) / RANKED_QUEUE.spreadStepMs);
const spreadOf = (rs: readonly number[]): number => (rs.length ? Math.max(...rs) - Math.min(...rs) : 0);

interface QCand { userId: number; r: number; joined: number }

export function bestBlock<C extends QCand>(list: readonly C[], size: number, head: number, must: ReadonlySet<number> = new Set()): C[] | null {
  if (size <= 0 || list.length < size) return null;
  const want = new Set([head, ...must]);
  /* (rating, then the order a tie's places are filled in) */
  const s = [...list].sort((a, b) => a.r - b.r || +(b.userId === head) - +(a.userId === head) || +want.has(b.userId) - +want.has(a.userId) || a.joined - b.joined || a.userId - b.userId);
  const n = s.length;
  if (want.size > Math.min(RANKED_QUEUE.maxK, Math.floor(n / size)) * size) return null;
  const hi = s.findIndex((c) => c.userId === head);
  if (hi < 0) return null;
  /* (tie groups: equal ratings; each place i is in group grp[i], first[g] and last[g] its first and last places; pre[i]
     the join times of its group from first to i, the people a tie's covered places go to; need[g]: its wanted people,
     places a block must cover) */
  const grp: number[] = [], first: number[] = [], last: number[] = [], pre: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!i || s[i].r !== s[i - 1].r) first.push(i);
    grp.push(first.length - 1);
    last[first.length - 1] = i;
    pre.push(s[i].joined + (i && grp[i - 1] === grp[i] ? pre[i - 1] : 0));
  }
  const need: number[] = first.map(() => 0);
  for (let i = 0; i < n; i++) if (want.has(s[i].userId)) need[grp[i]]++;
  const hg = grp[hi];
  /* (as many matches as the line holds, up to maxK; one when the line is over maxN; fewer only when no partition of
     that many covers every must) */
  const most = Math.min(RANKED_QUEUE.maxK, Math.floor(n / size), n > RANKED_QUEUE.maxN ? 1 : Infinity);
  /* (whole steps: a total of maxK spreads stays under 2^53, where doubles hold whole numbers exactly) */
  let top = 0;
  for (const c of s) top = Math.max(top, Math.abs(c.r));
  let unit = 1e9;
  while (unit > 1e-12 && top * unit * 2 * RANKED_QUEUE.maxK * 4 > 2 ** 53) unit /= 10;
  const q = s.map((c) => Math.round(c.r * unit));
  const sp = (i: number) => q[i + size - 1] - q[i];
  const spans = (i: number) => grp[i] <= hg && grp[i + size - 1] >= hg;
  /* (the table: per place i, blocks left j, the places of i's tie covered before i (c) and whether the suffix still
     needs a block over the head's tie spreading exactly v (f), the least cost and join time of the places from i on,
     and whether a block starts at i; Infinity: no way) */
  /* (T: the largest tie; P: the (place, tie count) pairs a run visits) */
  let T = 1, P = 0;
  for (let g = 0; g < first.length; g++) {
    const t = last[g] - first[g] + 1;
    T = Math.max(T, t);
    P += (t * (t + 1)) / 2;
  }
  const K = most + 1;
  const ix = (i: number, j: number, c: number, f: number) => (((i * K + j) * T + c) << 1) | f;
  const cells = (n + 1) * K * T * 2;
  const cost = new Float64Array(cells), join = new Float64Array(cells), go = new Uint8Array(cells);
  /* (a block from i with c of i's tie covered before it: the tie count where it ends, its join times into `bj`; -1 when
     it closes a tie short of its wanted people) */
  let bj = 0;
  const cover = (i: number, c: number) => {
    bj = 0;
    for (let p = i; p < i + size; p++) {
      const h = grp[p];
      bj += s[first[h] + c].joined;
      c++;
      if (p === last[h]) {
        if (c < need[h]) return -1;
        c = 0;
      }
    }
    return c;
  };
  /* (blocks over the head's tie, the head's block's possible places, in order) */
  const heads: number[] = [];
  for (let a = 0; a + size <= n; a++) if (spans(a)) heads.push(a);
  /* the best partition of k blocks whose blocks over the head's tie all spread v or more, one exactly v (so the head's
     block spreads v: the first of those), as its blocks' first places, or null */
  const run = (k: number, v: number): number[] | null => {
    let h0 = n, h1 = -1;
    for (const a of heads) if (sp(a) === v) {
      h0 = Math.min(h0, a);
      h1 = a;
    }
    cost.fill(Infinity);
    cost[ix(n, 0, 0, 0)] = 0;
    join[ix(n, 0, 0, 0)] = 0;
    for (let i = n - 1; i >= 0; i--) {
      const g = grp[i], end = i === last[g];
      const can = i + size <= n && (!spans(i) || sp(i) >= v), hit = can && spans(i) && sp(i) === v;
      for (let f = 0; f < 2; f++) {
        /* (none left to put down: no way; none down yet: never reached) */
        if (f ? i > h1 : i < h0 + size) continue;
        for (let j = 0; j < K; j++) for (let c = 0; c <= i - first[g]; c++) {
          let bc = Infinity, bjn = 0, bgo = 0;
          /* (leave place i out) */
          if (!end || c >= need[g]) {
            const t = ix(i + 1, j, end ? 0 : c, f);
            bc = cost[t];
            bjn = join[t];
          }
          if (can && j >= 1) {
            const cc = cover(i, c);
            if (cc >= 0) {
              const t = ix(i + size, j - 1, cc, hit ? 0 : f);
              if (cost[t] !== Infinity) {
                const tc = sp(i) + cost[t], tj = bj + join[t];
                /* (a tie: the block here, so the partition whose blocks come first) */
                if (tc < bc || (tc === bc && tj <= bjn)) {
                  bc = tc;
                  bjn = tj;
                  bgo = 1;
                }
              }
            }
          }
          const at = ix(i, j, c, f);
          cost[at] = bc;
          join[at] = bjn;
          go[at] = bgo;
        }
      }
    }
    if (cost[ix(0, k, 0, 1)] === Infinity) return null;
    const starts: number[] = [];
    for (let i = 0, j = k, c = 0, f = 1; i < n;) {
      if (go[ix(i, j, c, f)]) {
        starts.push(i);
        if (spans(i) && sp(i) === v) f = 0;
        c = cover(i, c);
        i += size;
        j--;
      } else {
        if (i === last[grp[i]]) c = 0;
        i++;
      }
    }
    return starts;
  };
  type Best = { cost: number; mine: number; join: number; at: number };
  let best: Best | null = null;
  /* (one partition, its blocks' first places in order, against the best so far, as the enumeration always compared:
     exactly, the first on a full tie) */
  const leaf = (starts: readonly number[]) => {
    const cov = new Map<number, number>();
    for (const st of starts) for (let j = st; j < st + size; j++) cov.set(grp[j], (cov.get(grp[j]) ?? 0) + 1);
    for (let g = 0; g < need.length; g++) if (need[g] && (cov.get(g) ?? 0) < need[g]) return;
    const cost = starts.reduce((t, i) => t + sp(i), 0);
    /* (the head's block: of the blocks holding a place of its tie, the narrowest; the first on a tie) */
    let at = -1;
    for (const st of starts) if (spans(st) && (at < 0 || sp(st) < sp(at))) at = st;
    if (at < 0) return;
    const mine = sp(at);
    let join = 0;
    for (const [g, k] of cov) join += pre[first[g] + k - 1];
    const b = best as Best | null;
    if (!b || cost < b.cost || (cost === b.cost && (mine < b.mine || (mine === b.mine && join < b.join)))) best = { cost, mine, join, at };
  };
  const walk = (from: number, starts: number[], left: number) => {
    if (left === 0) return leaf(starts);
    for (let i = from; i <= n - size * left; i++) walk(i + size, [...starts, i], left - 1);
  };
  const vs = [...new Set(heads.map(sp))];
  const binom = (m: number, k: number) => {
    let x = 1;
    for (let i = 1; i <= k; i++) x = (x * (m - k + i)) / i;
    return x;
  };
  for (let k = most; k >= 1 && !best; k--) {
    /* (every partition when they are few, else each spread's best from the dynamic program, compared in the
       enumeration's order: the same block either way) */
    if (binom(n - k * (size - 1), k) * k <= vs.length * P * (k + 1)) {
      walk(0, [], k);
      continue;
    }
    const found: number[][] = [];
    for (const v of vs) {
      const st = run(k, v);
      if (st) found.push(st);
    }
    found.sort((x, y) => {
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
      return 0;
    });
    for (const starts of found) leaf(starts);
  }
  if (!best) return null;
  /* (the people of the head's block: per tie it holds places of, the first of that tie in fill order) */
  const st = (best as { at: number }).at;
  const out: C[] = [];
  for (let j = st; j < st + size; ) {
    const g = grp[j];
    let k = 0;
    while (j < st + size && grp[j] === g) j++, k++;
    out.push(...s.slice(first[g], first[g] + k));
  }
  return out;
}

/* a game in the region whose people come back soon: when (World's clock) and their ratings */
export interface Soon { at: number; rs: readonly number[] }

/* Whether the head's match should wait (R1 HOLD), and until when. take: the match that would form now; pool: everyone
   it could form from (take included); capOf: the latest moment each person may still be held to (World keeps, per
   person, the first moment a hold took them: blocking item 3; absent: now + holdMaxMs). Back: the moment to form anyway
   (the soonest game whose people narrow the head's match by `gain`, capped by everyone held) and who is held: the
   match and anyone in line the narrower match would use (blocking item 2: nobody else); or null: form now. */
export function holdUntil(o: { take: readonly QCand[]; pool: readonly QCand[]; soon: readonly Soon[]; head: number; now: number; capOf?: (userId: number) => number }): { until: number; users: number[] } | null {
  const { take, pool, now } = o;
  if (!take.length || !o.soon.length) return null;
  const s0 = spreadOf(take.map((c) => c.r));
  const longest = Math.max(...take.map((c) => now - c.joined));
  if (s0 <= allowedSpread(longest)) return null;
  if (pool.some((c) => now - c.joined >= RANKED_QUEUE.starveMs)) return null;
  const capOf = (u: number) => o.capOf?.(u) ?? now + RANKED_QUEUE.holdMaxMs;
  const cap0 = Math.min(...take.map((c) => capOf(c.userId)));
  if (now >= cap0) return null;
  const starving = new Set<number>();
  const extra: QCand[] = [];
  let fake = -1;
  for (const g of [...o.soon].filter((g) => g.at <= cap0).sort((a, b) => a.at - b.at)) {
    for (const r of g.rs) extra.push({ userId: fake--, r, joined: g.at });
    const b = bestBlock([...pool, ...extra], take.length, o.head, starving);
    if (!b || spreadOf(b.map((c) => c.r)) + RANKED_QUEUE.gain > s0) continue;
    const more = b.filter((c) => c.userId >= 0 && !take.some((t) => t.userId === c.userId)).map((c) => c.userId);
    const cap = Math.min(cap0, ...more.map(capOf));
    if (now >= cap || g.at > cap) continue;
    return { until: Math.max(now, Math.min(cap, g.at)), users: [...take.map((c) => c.userId), ...more] };
  }
  return null;
}

/* Whether a ranked room's last report still counts for a hold (blocking item 4), and when its people are back in line
   (World's clock), or null: no hold from it. A report older than clockStaleMs (`at`, when World heard it): none. At its
   end screen: back backMs after it was FIRST seen ended (`endedAt`, else `seen`, the line's own first sight), never
   renewed. In play with a clock: back backMs after the clock ends. Overtime, countdown, no clock, or a back time
   already passed: none. */
export function backAt(ck: { phase?: string; ends?: number; at?: number; endedAt?: number } | null | undefined, now: number, seen?: number): number | null {
  if (!ck) return null;
  if (typeof ck.at === 'number' && now - ck.at > RANKED_QUEUE.clockStaleMs) return null;
  const end = ck.phase === 'ended' ? (typeof ck.endedAt === 'number' ? ck.endedAt : seen ?? now) : ck.phase === 'playing' && typeof ck.ends === 'number' && Number.isFinite(ck.ends) ? ck.ends : null;
  if (end === null) return null;
  const back = end + RANKED_QUEUE.backMs;
  return back > now ? back : null;
}

/* R6 REPLACE: the line member for one empty seat of `side` (0 or 1) in teams `teams` (ratings by id in `r`), from
   `cands` (in line order, already fit for the match: its region, ping, sizes, game, not resting, not locked, no network
   in the match). Each is scored by the teams' splitCost with them in the seat; the lowest wins, ties to the earliest in
   line. Only within the spread the match allows (its longest wait) or no wider than it already is. null: nobody. */
export function replacementFor(o: { teams: readonly [readonly number[], readonly number[]]; side: 0 | 1; r: ReadonlyMap<number, number>; cands: readonly QCand[]; longestMs: number; cost: (a: readonly number[], b: readonly number[]) => number }): QCand | null {
  const rr = (u: number) => o.r.get(u) ?? 0;
  const all = [...o.teams[0], ...o.teams[1]].map(rr);
  const lim = Math.max(allowedSpread(o.longestMs), spreadOf(all));
  let pick: { c: QCand; cost: number } | null = null;
  for (const c of o.cands) {
    if (spreadOf([...all, c.r]) > lim) continue;
    const a = o.teams[0].map(rr), b = o.teams[1].map(rr);
    (o.side ? b : a).push(c.r);
    const cost = o.cost(a, b);
    if (!pick || cost < pick.cost - 1e-9) pick = { c, cost };
  }
  return pick?.c ?? null;
}

