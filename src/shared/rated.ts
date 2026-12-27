/* Rated games: the one place the rules live. records.ts uses gameRated and playerCounts to decide what's saved; the
   room uses gameRated and playerOutlook to tell players during the game (the badge and its notices). */
import { TICK_RATE } from './constants';
import type { RatedQueue } from './ranks';

interface QueueRules {
  /* people (not bots) on each team; exact: no more than that either (duels are 1 v 1 only) */
  perSide: number;
  exact: boolean;
  /* a real game: this long, or someone reaches minCaps */
  minTicks: number;
  minCaps: number;
  /* each player: at least this share of the game, and at least minPlayTicks of it */
  minShare: number;
  minPlayTicks: number;
}

/* CTF and Neutral flag: 2 v 2 or bigger, 3 minutes or 3 caps, each player half of it and 2 minutes */
const RATED_RULES: QueueRules = {
  perSide: 2,
  exact: false,
  minTicks: 3 * 60 * TICK_RATE,
  minCaps: 3,
  minShare: 0.5,
  minPlayTicks: 120 * TICK_RATE,
};
/* Duels: exactly 1 v 1 real players. A duel is first to 3 in 5 minutes (shared/maps DUEL_RULES), so 2 minutes or
   the 3rd cap makes it a real game, and each player needs half of it and 1 minute. */
const DUEL_RATED_RULES: QueueRules = {
  perSide: 1,
  exact: true,
  minTicks: 2 * 60 * TICK_RATE,
  minCaps: 3,
  minShare: 0.5,
  minPlayTicks: 60 * TICK_RATE,
};
/* OFM: exactly 1 v 1, won by hold time (shared/holdWin.ts), so caps never make it a real game (its score is seconds
   held): 2 minutes of play does, and each player needs half of it and 1 minute. */
const OFM_RATED_RULES: QueueRules = {
  perSide: 1,
  exact: true,
  minTicks: 2 * 60 * TICK_RATE,
  minCaps: Infinity,
  minShare: 0.5,
  minPlayTicks: 60 * TICK_RATE,
};
/* Ranked Eggball: rooms are 6 v 6; it counts with 4 or more real players a side, 3 minutes or 3 goals, each player half
   of it and 2 minutes */
const EGG_RATED_RULES: QueueRules = { ...RATED_RULES, perSide: 4 };
/* no queue given (older callers): capture the flag */
const rulesFor = (q?: RatedQueue | null): QueueRules => (q === 'duel' ? DUEL_RATED_RULES : q === 'ofm' ? OFM_RATED_RULES : q === 'egg' ? EGG_RATED_RULES : RATED_RULES);
/* the 1 v 1 queues (a leaver forfeits, no stand-in seat for the line) */
const isSoloRated = (q?: RatedQueue | null) => q === 'duel' || q === 'ofm';

/* Players see "ranked"; the code says "rated". why: a short line for players. code: what the client keys its notices
   on. need: people a side still missing; bots: bots are filling seats; start: the tick play began (live only). */
type RatedCode = 'custom' | 'private' | 'mode' | 'side' | 'pending' | 'guest' | 'statsOff' | 'late' | 'half' | 'short' | 'helped' | 'behind'
  /* ranked leaves and anti-abuse (room.ts seat holds): a group in the game, a rematch, staff moved someone into a
     seat, two players on one network or browser; for one player: they left and weren't back in time */
  | 'group' | 'rematch' | 'staff' | 'sameNet' | 'left';
/* queue: the rating it counts for (missing: a mode with no rating) */
export interface RatedVerdict { rated: boolean; code?: RatedCode; why?: string; need?: number; bots?: boolean; start?: number; queue?: RatedQueue }
/* counts: rated for this player. A counted game can still carry a note (helped, behind: a loss won't count). */
export interface PlayerVerdict { counts: boolean; code?: RatedCode; why?: string; sub?: boolean }

interface RatedGameFacts {
  isPrivate: boolean;
  /* a private game with custom rules */
  custom?: boolean;
  /* people on red and blue (bots don't count; guests do) */
  humans: [number, number];
  /* how long it has run (ticks of play) */
  ticks: number;
  score: [number, number];
  /* live only: bots on the teams, and the tick play began */
  bots?: number;
  start?: number;
  /* the rating it counts for (ranks.ts ratedQueueOf); null: a mode with no rating; missing: capture the flag */
  queue?: RatedQueue | null;
  /* a duel someone left (duelForfeits): it counts however short it was */
  forfeit?: boolean;
  /* anti-abuse (room.ts): someone on a team came in with a group; a public rematch; staff moved someone into a
     seat; two people in the game share a network or a browser. Each makes it unranked for everyone, for the rest
     of the game. */
  group?: boolean;
  rematch?: boolean;
  staff?: boolean;
  sameNet?: boolean;
}

interface RatedPlayerFacts {
  /* signed in (guests have no rating) */
  registered: boolean;
  statsOff?: boolean;
  playTicks: number;
  /* switched to help (teamSwitch.ts), or joined while behind: a loss isn't held against them */
  helped?: boolean;
  saveAttempt?: boolean;
  /* at the end: their team lost */
  lost?: boolean;
  /* leaver: left a ranked game and wasn't back before their seat was released (always a loss, at full K);
     replacement: took a seat once the game was under way (counts after REPLACE_MIN_TICKS, scaled by share) */
  role?: 'leaver' | 'replacement';
}

const say = <T extends object>(base: T, code: RatedCode, why: string) => ({ ...base, code, why });

const WHY: Record<RatedCode, string> = {
  custom: 'Custom game: not ranked',
  private: 'Private game: not ranked',
  mode: "This mode isn't ranked",
  side: 'Needs 2 players a side to be ranked',
  pending: 'Ranked once it runs 3 minutes or someone caps 3',
  guest: "Guests aren't ranked. Sign in to get a rating",
  statsOff: 'Stats off: not ranked',
  late: "You joined late: this one won't count for you",
  half: "You played under half of it: this one didn't count",
  short: "You played under 2 minutes: this one didn't count",
  helped: "Switched to help: a loss won't count",
  behind: "Joined behind: a loss won't count",
  group: "Group games aren't ranked",
  rematch: "Rematches aren't ranked",
  staff: 'Staff moved a player into a seat: not ranked',
  sameNet: 'Unranked: two players are on the same network',
  left: 'You left and didn\'t come back in time: counted as a loss',
};

const mins = (ticks: number) => {
  const m = ticks / (60 * TICK_RATE);
  return `${m} minute${m === 1 ? '' : 's'}`;
};
/* the lines that follow a queue's numbers (WHY has capture the flag's) */
function whyFor(code: 'side' | 'pending' | 'short' | 'tooShort' | 'crowd', r: QueueRules): string {
  switch (code) {
    case 'side': return r.perSide === 1 ? 'Needs an opponent to be ranked' : `Needs ${r.perSide} players a side to be ranked`;
    case 'crowd': return `${r === OFM_RATED_RULES ? 'OFM is' : 'Duels are'} ${r.perSide} v ${r.perSide} only: not ranked`;
    case 'pending': return Number.isFinite(r.minCaps) ? `Ranked once it runs ${mins(r.minTicks)} or someone caps ${r.minCaps}` : `Ranked once it runs ${mins(r.minTicks)}`;
    case 'short': return `You played under ${mins(r.minPlayTicks)}: this one didn't count`;
    case 'tooShort': return Number.isFinite(r.minCaps) ? `Too short: ranked games run ${mins(r.minTicks)} or reach ${r.minCaps} caps` : `Too short: ranked games run ${mins(r.minTicks)}`;
  }
}

/* Whether the game itself is rated, now (live) or at the end (ticks = its whole length). */
export function gameRated(g: RatedGameFacts): RatedVerdict {
  const no = { rated: false };
  if (g.custom) return say(no, 'custom', WHY.custom);
  if (g.isPrivate) return say(no, 'private', WHY.private);
  if (g.queue === null) return say(no, 'mode', WHY.mode);
  const queue: RatedQueue = g.queue ?? 'ctf';
  for (const c of ['group', 'rematch', 'staff', 'sameNet'] as const) if (g[c]) return say({ ...no, queue }, c, WHY[c]);
  const r = rulesFor(queue);
  const live = g.start !== undefined ? { start: g.start } : {};
  const short = r.perSide - Math.min(g.humans[0], g.humans[1]);
  if (short > 0) return { ...say({ ...no, queue }, 'side', whyFor('side', r)), need: short, ...(g.bots ? { bots: true } : {}) };
  if (r.exact && Math.max(g.humans[0], g.humans[1]) > r.perSide) return say({ ...no, queue }, 'side', whyFor('crowd', r));
  if (!g.forfeit && g.ticks < r.minTicks && Math.max(g.score[0], g.score[1]) < r.minCaps) return { ...say({ ...no, queue }, 'pending', whyFor('pending', r)), ...live };
  return { rated: true, queue, ...live };
}

/* The final word for one player once the game is over: does it change their rating (records.ts `ranked`)? */
export function playerCounts(game: RatedVerdict, g: { custom?: boolean; ticks: number; forfeit?: boolean }, p: RatedPlayerFacts): PlayerVerdict {
  const no = { counts: false };
  if (g.custom) return say(no, 'custom', WHY.custom);
  if (!p.registered) return say(no, 'guest', WHY.guest);
  if (p.statsOff) return say(no, 'statsOff', WHY.statsOff);
  const r = rulesFor(game.queue);
  if (!game.rated) return { counts: false, code: game.code, why: game.code === 'pending' ? whyFor('tooShort', r) : game.why };
  /* a forfeited duel counts for both, however long each played; so does a ranked leave that wasn't undone */
  if (g.forfeit) return { counts: true };
  if (p.role === 'leaver') return say({ counts: true }, 'left', WHY.left);
  if (p.role === 'replacement') return p.playTicks >= REPLACE_MIN_TICKS ? { counts: true, sub: true } : say(no, 'short', "You played under 1 minute: this one didn't count");
  const share = g.ticks > 0 ? p.playTicks / g.ticks : 0;
  if (share < r.minShare) return say(no, 'half', WHY.half);
  if (p.playTicks < r.minPlayTicks) return say(no, 'short', whyFor('short', r));
  if (p.lost && p.helped) return say(no, 'helped', "Switched to help: this loss didn't count");
  if (p.lost && p.saveAttempt) return say(no, 'behind', "Joined behind: this loss didn't count");
  return { counts: true };
}

/* In the personal end result: the rating before and after a rated game, or why it wasn't one. */
export interface RatedResult extends PlayerVerdict {
  before?: number;
  after?: number;
  /* rated games, this one included */
  games?: number;
  /* place on the queue's Rating board, once placed */
  rank?: number;
  /* the rating it moved (missing from older servers: capture the flag) */
  queue?: RatedQueue;
  /* what scaled the change (ratingDelta): "played 40%", "a man down 50%", "left" */
  note?: string;
  /* the ranked season it counted in (shared/rankedSeason.ts): its number (0 the preseason), the season rating before
     and after, ranked games this season (this one included), and the season board place once placed */
  season?: { n: number; before: number; after: number; games: number; rank?: number };
}

const clock = (ticks: number) => {
  const s = Math.max(1, Math.ceil(ticks / TICK_RATE));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const span = (ticks: number) => (ticks % (60 * TICK_RATE) === 0 ? `${ticks / (60 * TICK_RATE)} more minute${ticks === 60 * TICK_RATE ? '' : 's'}` : `${clock(ticks)} more`);

/* The live badge: ranked for you right now, and the line under it with what's missing, in real numbers. now: the
   server tick; played: your ticks of play so far (the live scoreboard). Without `you` (watching) it's the game's. */
export function liveRanked(game: RatedVerdict, you: PlayerVerdict | undefined, now: number, played: number): { ranked: boolean; why?: string } {
  const r = rulesFor(game.queue);
  const gameWhy = () => {
    if (game.code === 'side' && game.need) {
      if (game.bots) return `Needs ${r.perSide} v ${r.perSide} with real players (bots don't count)`;
      if (r.perSide === 1) return 'Waiting for an opponent';
      return `Needs ${game.need} more player${game.need === 1 ? '' : 's'} a side`;
    }
    if (game.code === 'pending' && game.start !== undefined) return Number.isFinite(r.minCaps) ? `Ranked after ${clock(game.start + r.minTicks - now)} more, or at ${r.minCaps} caps` : `Ranked after ${clock(game.start + r.minTicks - now)} more`;
    return game.why;
  };
  if (!you) return game.rated ? { ranked: true } : { ranked: false, why: gameWhy() };
  if (!you.counts) return { ranked: false, why: you.code === game.code ? gameWhy() : you.why };
  if (!game.rated) return { ranked: false, why: gameWhy() };
  /* to count if it ended now: the queue's minutes, and half of what's been played */
  const elapsed = game.start !== undefined ? Math.max(0, now - game.start) : 0;
  const need = Math.ceil((you.sub ? REPLACE_MIN_TICKS : Math.max(r.minPlayTicks, r.minShare * elapsed)) - played);
  if (need > 0) return { ranked: false, why: `Play ${span(Math.ceil(need / TICK_RATE) * TICK_RATE)} to count` };
  return { ranked: true, why: you.why };
}

/* a replacement counts once they've played this much */
const REPLACE_MIN_TICKS = 60 * TICK_RATE;

interface RatingFacts {
  /* the account's K for this queue before any scaling (32 while new, then 24) */
  k: number;
  /* 1 a win, 0.5 a tie, 0 a loss (a leaver's is a loss whatever this says) */
  score: number;
  /* the Elo expectation from the two sides' average ratings */
  expected: number;
  /* their ticks of play over the game's */
  share: number;
  role?: 'leaver' | 'replacement';
  /* a forfeited duel: both move in full */
  forfeit?: boolean;
  /* share of the game [their side, the other side] was a man down */
  down?: [number, number];
  afk?: boolean;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
/* The rating change and a short note on what scaled it ("played 40%", "a man down 50%", "idle: no gain", "left"). */
export function ratingDelta(f: RatingFacts): { delta: number; note?: string } {
  const notes: string[] = [];
  if (f.role === 'leaver') return { delta: f.k * (0 - f.expected), note: 'left' };
  const mult = f.forfeit ? 1 : Math.max(0, Math.min(1, f.share));
  if (mult < 0.995) notes.push(`played ${pct(mult)}`);
  let d = f.k * mult * (f.score - f.expected);
  const [mine, theirs] = (f.down ?? [0, 0]).map((x) => Math.max(0, Math.min(1, x)));
  if (d > 0) {
    if (f.afk) {
      d = 0;
      notes.push('idle: no gain');
    } else if (!f.forfeit && theirs >= 0.005) {
      d *= 1 - theirs;
      notes.push(`they were a man down ${pct(theirs)}`);
    }
  } else if (d < 0 && !f.forfeit && mine >= 0.005) {
    d *= 1 - mine;
    notes.push(`a man down ${pct(mine)}`);
  }
  return { delta: d, note: notes.length ? notes.join(', ') : undefined };
}

/* The in-app question before leaving a ranked game that counts (never a browser "leave site?" prompt). */
export function leaveWarning(o: { queue?: RatedQueue | null; holdSecs: number }) {
  const span = o.holdSecs % 60 === 0 ? `${o.holdSecs / 60} min` : `${o.holdSecs} s`;
  return isSoloRated(o.queue)
    ? { title: o.queue === 'ofm' ? 'Leave this ranked OFM game?' : 'Leave this ranked duel?', text: `Your seat is held for ${span}, then you forfeit and it counts as a loss.` }
    : { title: 'Leave this ranked game?', text: `Your seat is held for ${span}, then it counts as a loss.` };
}
