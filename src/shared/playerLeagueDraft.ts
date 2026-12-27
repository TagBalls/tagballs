/* Player league tiers and the draft (LEAGUES-L2, behind PL_TIERS_ON: shared/playerLeaguesTiersLive.ts). The pure rules
   the server (server/playerLeague/draft.ts) and the pages share, pinned by scripts/player-league-draft-test.ts. No I/O.
   - Tiers: Major (0), Minor (1), Novice (2). How many a season runs comes from its sign-ups (tierCount); staff can
     set it. One sign-up covers every tier.
   - Novice: under PLD.noviceMinutes of competitive play (ranked games' play time plus league games as a starter; the
     server sums them, server/playerLeague/draft.ts competitiveMinutes). A novice may ask to enter the Novice draft only.
   - The draft: per tier, top tier first, a snake (the order reverses each round) in a random order whose seed is kept
     and shown once the draft is over. Players not picked in one tier fall to the next tier's pool. A pick has a timer;
     when it runs out the site picks for the team (autoPick: the highest rating shown, then the lower id). A team whose
     picks the site made PLD.awayAfter times running is away: its next turns get PLD.awaySec until its captain picks.
   - A player a League manager removes mid-draft: the pick is released (kept for its number, off the board) and its
     team picks once more at the end of the round on the clock (draftRelease); after the draft is over, the place is
     open for a free agent instead.
   - Each step returns a new state or a refusal (a string); nothing here reads the clock. */

/* ---------- numbers ---------- */

export const PLD = {
  /* sign-ups (not held) at which a season runs two and three tiers */
  twoTiersAt: 32,
  threeTiersAt: 64,
  /* novice: under this many minutes of competitive play (the classic leagues' novice line is 110 minutes too) */
  noviceMinutes: 110,
  /* a pick's timer, seconds (staff set it per season) */
  pickSec: { min: 10, max: 300, def: 60 },
  /* subs a roster may hold past its starters (staff set it; the roster is at most PL.rosterMax) */
  subs: { min: 0, max: 2, def: 2 },
  /* tier nights (0 Sunday), in the league's zone at its time: Major Sunday, Minor Monday, Novice Tuesday */
  nights: [0, 1, 2] as readonly number[],
  /* a team auto-picked this many times running is away; its turns then last awaySec */
  awayAfter: 2,
  awaySec: 10,
  /* sign-ups a season with tiers takes at most (L1's 200 stays when the switch is off) */
  maxSignups: 1000,
  /* the draft page: viewers poll the state every pollMs while live (an unchanged state answers in a few bytes); past
     watchCap viewers in the last 10 s, viewers who aren't captains or staff are asked to poll every slowPollMs */
  pollMs: 2000,
  slowPollMs: 10_000,
  watchCap: 200,
} as const;

export const PL_TIER_KEYS = ['major', 'minor', 'novice'] as const;
/* the tier words on every page ("Major league") and on the switcher ("Major") */
export const PL_TIER_WORDS = ['Major', 'Minor', 'Novice'] as const;
export const tierWord = (t: number) => `${PL_TIER_WORDS[t] ?? PL_TIER_WORDS[0]} league`;
/* a tier from a page address or a body: 'minor' or 1 → 1; anything else → 0 */
export const plTier = (v: unknown): number => {
  const i = typeof v === 'string' ? (PL_TIER_KEYS as readonly string[]).indexOf(v) : typeof v === 'number' && Number.isInteger(v) ? v : -1;
  return i >= 0 && i < PL_TIER_KEYS.length ? i : 0;
};

/* tiers a season runs: staff's choice (1 to 3), else by sign-ups: under 32 one, 32 to 63 two, 64 or more three */
export function tierCount(signups: number, override = 0): 1 | 2 | 3 {
  if (override === 1 || override === 2 || override === 3) return override;
  return signups >= PLD.threeTiersAt ? 3 : signups >= PLD.twoTiersAt ? 2 : 1;
}
export const isNovice = (competitiveMinutes: number) => competitiveMinutes < PLD.noviceMinutes;

/* a roster's size and the rounds of its draft (the captain is already on it) */
export const rosterSize = (teamSize: number, subs: number, cap = 6) => Math.max(1, Math.min(cap, teamSize + subs));
export const draftRounds = (teamSize: number, subs: number, cap = 6) => rosterSize(teamSize, subs, cap) - 1;

/* ---------- who is in which pool ---------- */

export interface PlEntrant {
  id: number;
  /* the rating shown to captains (ranked Capture rating, else the casual one) */
  rating: number;
  novice: boolean;
  /* asked for the Novice draft only (counts only when the season has a Novice tier and they are a novice) */
  noviceOnly: boolean;
}
/* may this player be drafted in `tier` of a season running `tiers` tiers (taken players aside) */
export function inTier(p: PlEntrant, tier: number, tiers: number): boolean {
  if (tier < 0 || tier >= tiers) return false;
  const novice = tiers === 3;
  if (novice && tier === 2) return p.novice;
  if (novice && p.noviceOnly && p.novice) return false;
  return true;
}
/* the tier an undrafted player is a free agent in: the lowest they fell to (a novice: Novice when there is one) */
export const homeTier = (p: PlEntrant, tiers: number) => (tiers === 3 && p.novice ? 2 : Math.min(tiers - 1, 1));
/* the pool of `tier`: in it and not taken, best rated first (the auto-pick's order) */
export function poolOf(all: readonly PlEntrant[], tier: number, tiers: number, taken: ReadonlySet<number>): PlEntrant[] {
  return all.filter((p) => !taken.has(p.id) && inTier(p, tier, tiers)).sort(byRating);
}
const byRating = (a: PlEntrant, b: PlEntrant) => b.rating - a.rating || a.id - b.id;
const autoPick = (pool: readonly PlEntrant[]): PlEntrant | null => (pool.length ? [...pool].sort(byRating)[0] : null);

/* ---------- order ---------- */

/* the team picking at pick n (0 based) of the plain snake: round r goes forward when r is even, backward when odd */
function snakeTeam(order: readonly number[], n: number): number {
  const t = order.length, r = Math.floor(n / t), i = n % t;
  return order[r % 2 ? t - 1 - i : i];
}

/* ---------- the draft ---------- */

interface PlPick {
  n: number;
  team: number;
  user: number;
  /* made by the site (the timer ran out) */
  auto: boolean;
  at: number;
  /* who picked (a captain or co-captain; 0: the site) */
  by: number;
  /* released: the player was removed mid-draft (the number stays taken, the board leaves it off) */
  gone?: boolean;
}
/* an extra turn: `team` picks once more at the end of `round` (after any extra turns already there), for the pick
   numbered `from` that was released */
export interface PlExtra {
  team: number;
  round: number;
  from: number;
}
type PlDraftStatus = 'live' | 'paused' | 'done';
export interface PlDraftState {
  status: PlDraftStatus;
  /* team ids in the first round's order */
  order: number[];
  rounds: number;
  pickMs: number;
  /* the pick on the clock runs out at deadline (live); left: what was left of it when paused */
  deadline: number;
  left: number;
  /* picks[i].n === i */
  picks: PlPick[];
  /* auto-picks running, by team (PLD.awayAfter or more: away) */
  misses: Record<number, number>;
  /* extra turns for released picks, in the order they were given */
  extra?: PlExtra[];
}
export const isAway = (st: PlDraftState, team: number) => (st.misses[team] ?? 0) >= PLD.awayAfter;
const turnMs = (st: PlDraftState, team: number) => (isAway(st, team) ? Math.min(st.pickMs, PLD.awaySec * 1000) : st.pickMs);

/* every turn of the draft in order: the snake, each extra turn at the end of its round. An extra turn is always given
   past the pick on the clock, so the turns already picked never move. */
export function draftSlots(st: PlDraftState): { team: number; round: number }[] {
  const t = st.order.length;
  const seq: { team: number; round: number }[] = [];
  for (let n = 0; n < t * st.rounds; n++) seq.push({ team: snakeTeam(st.order, n), round: Math.floor(n / t) + 1 });
  for (const e of st.extra ?? []) {
    let at = seq.length;
    for (let i = seq.length - 1; i >= 0; i--) {
      if (seq[i].round === e.round) {
        at = i + 1;
        break;
      }
    }
    seq.splice(at, 0, { team: e.team, round: e.round });
  }
  return seq;
}

/* the pick on the clock, or null when every turn is picked or the pool is empty */
export function onClock(st: PlDraftState, poolSize: number): { n: number; team: number; round: number } | null {
  const n = st.picks.length;
  if (!st.order.length || poolSize <= 0) return null;
  const seq = draftSlots(st);
  if (n >= seq.length) return null;
  return { n, team: seq[n].team, round: seq[n].round };
}

/* after a change: done when nothing is left to pick, else the clock for the next team */
function next(st: PlDraftState, poolSize: number, now: number): PlDraftState {
  const c = onClock(st, poolSize);
  if (!c) return { ...st, status: 'done', deadline: 0, left: 0 };
  if (st.status === 'paused') return { ...st, left: turnMs(st, c.team) };
  return { ...st, status: 'live', deadline: now + turnMs(st, c.team), left: 0 };
}

/* A pick. `pool`: who may still be picked in this tier (poolOf: taken players out). `n` is the pick the captain saw on
   the clock, so a second press, or a press racing another, can never land on the next pick. */
export function draftPick(st: PlDraftState, pool: readonly PlEntrant[], a: { team: number; user: number; n: number; now: number; by: number; auto?: boolean }): PlDraftState | string {
  if (st.status === 'done') return 'The draft is over.';
  if (st.status === 'paused') return 'The draft is paused.';
  const c = onClock(st, pool.length);
  if (!c) return 'The draft is over.';
  if (a.n !== c.n) return 'That pick is made.';
  if (a.team !== c.team) return 'Not your turn.';
  if (!a.auto && a.now > st.deadline) return 'Time ran out.';
  if (st.picks.some((p) => p.user === a.user)) return 'Already picked.';
  if (!pool.some((p) => p.id === a.user)) return 'Not in this draft.';
  const picks = [...st.picks, { n: c.n, team: c.team, user: a.user, auto: !!a.auto, at: a.now, by: a.auto ? 0 : a.by }];
  const misses = { ...st.misses, [c.team]: a.auto ? (st.misses[c.team] ?? 0) + 1 : 0 };
  return next({ ...st, picks, misses }, pool.length - 1, a.now);
}

/* the timer ran out: the site picks for the team on the clock (one pick a call; the next gets a full timer) */
export function draftExpire(st: PlDraftState, pool: readonly PlEntrant[], now: number): PlDraftState {
  if (st.status !== 'live' || now < st.deadline) return st;
  const c = onClock(st, pool.length);
  const p = autoPick(pool);
  if (!c || !p) return next(st, 0, now);
  const r = draftPick(st, pool, { team: c.team, user: p.id, n: c.n, now, by: 0, auto: true });
  return typeof r === 'string' ? st : r;
}

/* staff removed the player picked at `n`: the pick is released (its number stays, the board leaves it off) and its team
   gets one extra turn at the end of the round on the clock. A draft that is over gets no extra turn: the team's
   roster has an open place for a free agent. The pick on the clock and its timer don't change. */
export function draftRelease(st: PlDraftState, n: number): PlDraftState | string {
  const p = st.picks[n];
  if (!p || p.n !== n) return 'No such pick.';
  if (p.gone) return 'That pick is released.';
  const picks = st.picks.map((x) => (x.n === n ? { ...x, gone: true } : x));
  const seq = draftSlots(st), c = st.picks.length;
  if (st.status === 'done' || c >= seq.length) return { ...st, picks };
  return { ...st, picks, extra: [...(st.extra ?? []), { team: p.team, round: seq[c].round, from: n }] };
}
export function draftPause(st: PlDraftState, now: number): PlDraftState | string {
  if (st.status !== 'live') return st.status === 'paused' ? 'The draft is paused.' : 'The draft is over.';
  return { ...st, status: 'paused', left: Math.max(0, st.deadline - now), deadline: 0 };
}
