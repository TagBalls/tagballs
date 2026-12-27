
/* ---------- numbers ---------- */

export const PL = {
  /* a season's match format (staff set it per season while sign-ups are open): games a match, minutes a game, players
     a side in the room; no cap limit, no mercy, overtime on (the scrim seat's room rules) */
  games: { min: 1, max: 5, def: 2 },
  minutes: { min: 1, max: 30, def: 10 },
  teamSize: { min: 1, max: 6, def: 4 },
  /* a roster: starters plus subs, at most this many */
  rosterMax: 6,
  /* a match room's no-show deadline after it opens; a game's room gone this long past it without a record: settled
     from who came (seat asks), and a game that started but never reported is void after voidMs */
  noShowMs: 10 * 60_000,
  goneMs: 3 * 60_000,
  voidMs: 3 * 3600_000,
  /* a game whose room went away with both sides there gets a fresh room this many times, then it is a double forfeit;
     a match not over a week after its time is a double forfeit for every game left (the plan's end of week) */
  maxReopens: 2,
  weekMs: 7 * 864e5,
  /* sign-up bar: as Cups' and ranked's (account age, finished games) */
  minAccountMs: 3 * 864e5,
  minGames: 10,
  /* a season at most this many teams (round robin weeks grow with it) and sign-ups */
  maxTeams: 16,
  maxSignups: 200,
} as const;

export type PlSeasonStatus = 'signup' | 'running' | 'done' | 'cancelled';
type PlMatchKind = 'rr' | 'final' | 'third';
type PlMatchStatus = 'wait' | 'live' | 'done';
type PlGameStatus = 'live' | 'done' | 'void';
export type PlSide = 'a' | 'b';

export interface PlSettings {
  games: number;
  minutes: number;
  teamSize: number;
  /* built-in Capture the flag maps, game n plays maps[(n - 1) % length]; empty: one drawn per game from the rotation */
  maps: string[];
  /* L2, read only for a season with tiers (`tiered`; shared/playerLeaguesTiersLive.ts, playerLeagueDraft.ts): tiers 0 by
     sign-ups (fixed when the first draft opens), else 1 to 3; the Minor and Novice nights (0 Sunday; Major plays on the league's night); a pick's timer; subs a
     roster may hold past its starters. Tiers, team size and subs are fixed once a draft opened. */
  tiers: number;
  nights: number[];
  pickSec: number;
  subs: number;
  /* the season runs tiers and the draft: set when it opens while the tiers switch is on, kept until it ends whatever the
     switch does later (staff can't change it) */
  tiered?: boolean;
}
export const PL_DEFAULT_SETTINGS: PlSettings = { games: PL.games.def, minutes: PL.minutes.def, teamSize: PL.teamSize.def, maps: [], tiers: 0, nights: [1, 2], pickSec: 60, subs: 2 };

/* the leagues the site runs, made once (server/playerLeague/store.ts): a region's own night and zone */
interface PlLeagueSeed {
  slug: string;
  /* the league's initials, its name on every page ("MLTB"); long: the words they stand for, shown once beside them */
  name: string;
  long: string;
  /* the room region match rooms open in (server/regions.ts) */
  region: string;
  /* 0 Sunday .. 6 Saturday, in `tz` */
  night: number;
  hour: number;
  minute: number;
  tz: string;
  /* tiers with their own initials (North America: MLTB, mLTB, NLTB); others show the tier words inside the league */
  tierNames?: readonly (readonly [short: string, long: string])[];
}
export const PL_LEAGUES: readonly PlLeagueSeed[] = [
  {
    slug: 'mltb', name: 'MLTB', long: 'Major League TagBalls', region: 'enam', night: 0, hour: 20, minute: 0, tz: 'America/New_York',
    tierNames: [['MLTB', 'Major League TagBalls'], ['mLTB', 'minor League TagBalls'], ['NLTB', 'Novice League TagBalls']],
  },
  { slug: 'eltb', name: 'ELTB', long: 'European League TagBalls', region: 'weur', night: 0, hour: 20, minute: 0, tz: 'Europe/Berlin' },
  { slug: 'oltb', name: 'OLTB', long: 'Oceanic League TagBalls', region: 'oc', night: 0, hour: 20, minute: 0, tz: 'Australia/Sydney' },
];
/* the first addresses (L1: /leagues/na, /leagues/eu) and a short one for Oceania: each still opens its league */
export const PL_SLUG_ALIAS: Readonly<Record<string, string>> = { na: 'mltb', eu: 'eltb', oc: 'oltb' };
export const plSlug = (s: string) => PL_SLUG_ALIAS[s.toLowerCase()] ?? s.toLowerCase();
/* the league a room region's players see first */
export const plPick = (region: string) => (region === 'weur' ? 'eltb' : region === 'oc' || region === 'apac' ? 'oltb' : 'mltb');
/* "MLTB · Major League TagBalls" (a league renamed by staff someday keeps its initials alone) */
export const plLong = (slug: string) => PL_LEAGUES.find((l) => l.slug === slug)?.long ?? '';
/* a tier's own initials and words where the league has them (MLTB, mLTB, NLTB), else null */
export const plTierName = (slug: string, tier: number) => PL_LEAGUES.find((l) => l.slug === slug)?.tierNames?.[tier] ?? null;
export const PL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/* team colors staff pick from (the room's side colors stay red and blue; this is the team's own) */
export const PL_COLORS = ['#d63b3b', '#2f6fde', '#2f9e5b', '#c98a12', '#8b4fd6', '#1f9fb0', '#d6559b', '#6b7280'] as const;

/* ---------- sign-up ---------- */

export const PL_NOT_OPEN = 'Sign-ups are closed.';
/* why this account can't sign up, or null (server/playerLeague: account age, finished games, a ban, an account marked
   under 13: 13 and over only, no under-13 mode) */
export function plSignupWhy(o: { ageMs: number; games: number; banned: boolean; under13: boolean }): string | null {
  if (o.under13) return 'Leagues are for players 13 and over.';
  if (o.banned) return 'Banned accounts can’t sign up.';
  if (o.ageMs < PL.minAccountMs) return `Sign-ups open when your account is ${Math.round(PL.minAccountMs / 864e5)} days old.`;
  if (o.games < PL.minGames) return `Sign-ups open after ${PL.minGames} games.`;
  return null;
}

/* nights as a bit set (bit 0 Sunday) from a list of day numbers */
export const nightsBits = (v: unknown): number => (Array.isArray(v) ? v : []).reduce((m: number, d) => (Number.isInteger(d) && d >= 0 && d <= 6 ? m | (1 << d) : m), 0);
export const nightsList = (bits: number): number[] => [0, 1, 2, 3, 4, 5, 6].filter((d) => bits & (1 << d));

/* team names: as Teams' (letters, numbers, spaces and a few marks), 3 to 24 */
export const PL_TEAM_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} .'&-]{1,22}[\p{L}\p{N}.']$/u;
export const cleanTeamName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);

/* ---------- the schedule ---------- */

/* A round robin by the circle method: every team meets every other once, one match each a week (an odd count: one
   team sits out each week). Returns weeks of [a, b] pairs, ids as given. 4 teams: 3 weeks of 2; 3 teams: 3 weeks of 1. */
function roundRobin<T>(teams: readonly T[]): [T, T][][] {
  const list: (T | null)[] = [...teams];
  if (list.length < 2) return [];
  if (list.length % 2) list.push(null);
  const n = list.length;
  const weeks: [T, T][][] = [];
  const ring = list.slice(1);
  for (let w = 0; w < n - 1; w++) {
    const row = [list[0], ...ring];
    const week: [T, T][] = [];
    for (let i = 0; i < n / 2; i++) {
      const x = row[i], y = row[n - 1 - i];
      if (x === null || y === null) continue;
      /* (home and away swap by week, so nobody is always side a) */
      week.push(w % 2 ? [y, x] : [x, y]);
    }
    weeks.push(week);
    ring.unshift(ring.pop()!);
  }
  return weeks;
}

/* The season's matches: the round robin, then a final week (1 v 2, and 3 v 4 with 4 teams or more) whose teams are
   set from the standings once every round robin match is done. */
export function seasonPlan(teamIds: readonly number[]): { week: number; kind: PlMatchKind; a: number | null; b: number | null }[] {
  const rr = roundRobin(teamIds);
  const out: { week: number; kind: PlMatchKind; a: number | null; b: number | null }[] = [];
  rr.forEach((wk, i) => wk.forEach(([a, b]) => out.push({ week: i + 1, kind: 'rr', a, b })));
  if (teamIds.length >= 2) {
    const last = rr.length + 1;
    out.push({ week: last, kind: 'final', a: null, b: null });
    if (teamIds.length >= 4) out.push({ week: last, kind: 'third', a: null, b: null });
  }
  return out;
}

/* ---------- time zones ---------- */

/* the zone's offset from UTC at instant t, in ms (Intl: Workers and Node have every zone) */
function tzOffset(t: number, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}
/* a wall clock time in a zone as an instant */
function zoned(y: number, m: number, d: number, hh: number, mm: number, tz: string): number {
  const guess = Date.UTC(y, m, d, hh, mm);
  let t = guess - tzOffset(guess, tz);
  t = guess - tzOffset(t, tz);
  return t;
}
/* the same wall clock time in the zone `weeks` weeks after t (8 pm stays 8 pm across a clock change) */
export function weeksLater(t: number, weeks: number, tz: string): number {
  if (!weeks) return t;
  const l = new Date(t + tzOffset(t, tz));
  return zoned(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + 7 * weeks, l.getUTCHours(), l.getUTCMinutes(), tz) + (t % 60_000);
}
/* the first `night` at hh:mm in the zone at or after `after`, and the same night `weeks` weeks later (wall clock) */
export function nightAt(after: number, night: number, hh: number, mm: number, tz: string, weeks = 0): number {
  const local = new Date(after + tzOffset(after, tz));
  const ahead = (night - local.getUTCDay() + 7) % 7;
  let t = zoned(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + ahead, hh, mm, tz);
  if (t < after) t = zoned(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + ahead + 7, hh, mm, tz);
  return weeksLater(t, weeks, tz);
}

/* ---------- standings ---------- */

/* one settled game for the table: side a and b's team ids, caps, who won (null: tied with nobody ahead, it counts for
   nobody), overtime, and a forfeit (the side that didn't show; both: neither showed) */
export interface PlGameResult {
  a: number;
  b: number;
  scoreA: number;
  scoreB: number;
  winner: PlSide | null;
  ot: boolean;
  forfeit?: PlSide | 'both' | null;
}
interface PlStandingRow {
  team: number;
  played: number;
  w: number;
  otw: number;
  otl: number;
  l: number;
  pts: number;
  /* caps for and against (forfeits count none) */
  cf: number;
  ca: number;
  diff: number;
  /* placed by the season's seeded draw: level on every tiebreak with a team next to it */
  tied?: true;
}
/* points a game: 3 a win, 2 an overtime win, 1 an overtime loss, 0 a loss (a forfeit win is a win) */
const PL_POINTS = { w: 3, otw: 2, otl: 1, l: 0 } as const;

/* a stable draw for teams level on every tiebreak: by the season's seed (made when the season opens) */
const drawKey = (seed: number, team: number) => {
  let h = (seed ^ Math.imul(team, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
};

/* The table: per game 3, 2, 1, 0 (PL_POINTS). Order: points, then among teams level on points their points in the games
   between them (head to head), then cap difference, then caps scored, then the season's seeded draw (marked tied). A
   double forfeit is a loss for both; a forfeit win counts no caps. */
export function standings(teamIds: readonly number[], games: readonly PlGameResult[], seed: number): PlStandingRow[] {
  const rows = new Map<number, PlStandingRow>(teamIds.map((t) => [t, { team: t, played: 0, w: 0, otw: 0, otl: 0, l: 0, pts: 0, cf: 0, ca: 0, diff: 0 }]));
  /* points a team took from each game against a given opponent (head to head) */
  const h2h = new Map<string, number>();
  const addH = (t: number, o: number, p: number) => h2h.set(`${t}:${o}`, (h2h.get(`${t}:${o}`) ?? 0) + p);
  for (const g of games) {
    const ra = rows.get(g.a), rb = rows.get(g.b);
    if (!ra || !rb) continue;
    ra.played++;
    rb.played++;
    if (g.forfeit) {
      if (g.forfeit === 'both') {
        ra.l++;
        rb.l++;
        continue;
      }
      const [w, l] = g.forfeit === 'a' ? [rb, ra] : [ra, rb];
      w.w++;
      w.pts += PL_POINTS.w;
      l.l++;
      addH(w.team, l.team, PL_POINTS.w);
      continue;
    }
    ra.cf += g.scoreA;
    ra.ca += g.scoreB;
    rb.cf += g.scoreB;
    rb.ca += g.scoreA;
    if (!g.winner) continue;
    const [w, l] = g.winner === 'a' ? [ra, rb] : [rb, ra];
    if (g.ot) {
      w.otw++;
      w.pts += PL_POINTS.otw;
      l.otl++;
      l.pts += PL_POINTS.otl;
      addH(w.team, l.team, PL_POINTS.otw);
      addH(l.team, w.team, PL_POINTS.otl);
    } else {
      w.w++;
      w.pts += PL_POINTS.w;
      l.l++;
      addH(w.team, l.team, PL_POINTS.w);
    }
  }
  for (const r of rows.values()) r.diff = r.cf - r.ca;
  const all = [...rows.values()].sort((x, y) => y.pts - x.pts);
  const out: PlStandingRow[] = [];
  for (let i = 0; i < all.length; ) {
    let j = i + 1;
    while (j < all.length && all[j].pts === all[i].pts) j++;
    const group = all.slice(i, j);
    const ids = group.map((r) => r.team);
    const hh = (t: number) => ids.reduce((s, o) => s + (o === t ? 0 : h2h.get(`${t}:${o}`) ?? 0), 0);
    const key = (r: PlStandingRow) => [hh(r.team), r.diff, r.cf];
    group.sort((x, y) => {
      const kx = key(x), ky = key(y);
      for (let k = 0; k < kx.length; k++) if (kx[k] !== ky[k]) return ky[k] - kx[k];
      return drawKey(seed, x.team) - drawKey(seed, y.team);
    });
    for (let k = 1; k < group.length; k++) {
      if (key(group[k]).join() === key(group[k - 1]).join()) {
        group[k].tied = true;
        group[k - 1].tied = true;
      }
    }
    out.push(...group);
    i = j;
  }
  return out;
}

/* A game's result from the room's saved game: who won (the room's winner; a tie, which a match room ends only when a
   side emptied, goes to the side with more people at the end; level: nobody), and overtime. Red is side a in odd
   games, side b in even ones (colors swap each game). */
export function plOutcome(o: { winner: number; overtime?: boolean; score: [number, number]; people: [number, number]; red: PlSide }): { winner: PlSide | null; ot: boolean; scoreA: number; scoreB: number } {
  const redWon = o.winner === 1 ? true : o.winner === 2 ? false : o.people[0] !== o.people[1] ? o.people[0] > o.people[1] : null;
  const blue: PlSide = o.red === 'a' ? 'b' : 'a';
  const winner = redWon === null ? null : redWon ? o.red : blue;
  const [scoreA, scoreB] = o.red === 'a' ? o.score : [o.score[1], o.score[0]];
  return { winner, ot: !!o.overtime, scoreA, scoreB };
}

/* ---------- views (the API's answers) ---------- */

export interface PlPlayer {
  id: number;
  name: string;
  displayName: string | null;
  flair: string | null;
}
export interface PlTeamLite {
  id: number;
  name: string;
  color: string;
}
export interface PlLeagueView extends PlLeagueSeed {
  id: number;
}
export interface PlSeasonView {
  id: number;
  n: number;
  status: PlSeasonStatus;
  settings: PlSettings;
  /* the week now (the first with a match not done), of `weeks`; 0 before the schedule */
  week: number;
  weeks: number;
  signups: number;
  teams: number;
  /* the final's winner once the season is over (the top tier's with tiers) */
  champion: PlTeamLite | null;
  /* L2 (tiers switch on): the tiers this season runs, top first */
  tiers?: PlTierView[];
}
export interface PlTierView {
  tier: number;
  /* 'major' | 'minor' | 'novice' (the page address) and its word ("Major") */
  key: string;
  word: string;
  /* the tier's own initials where the league has them (mLTB), else null */
  short: string | null;
  long: string | null;
  teams: number;
  captains: number;
  draft: 'live' | 'paused' | 'done' | null;
  champion: PlTeamLite | null;
}
export interface PlGameView {
  id: number;
  n: number;
  status: PlGameStatus;
  map: string;
  mapName: string;
  /* side a's caps, side b's */
  score: [number, number] | null;
  winner: PlSide | null;
  ot: boolean;
  forfeit: PlSide | 'both' | null;
  manual: boolean;
  /* a level final's one extra game: first cap wins, overtime if none (cap limit 1) */
  decider?: true;
  join?: string;
  watch?: string;
}
export interface PlMatchView {
  id: number;
  week: number;
  kind: PlMatchKind;
  at: number;
  status: PlMatchStatus;
  a: PlTeamLite | null;
  b: PlTeamLite | null;
  /* games won by side a and b */
  wins: [number, number];
  games: PlGameView[];
  join?: string;
  watch?: string;
}
export interface PlStandingView extends PlStandingRow {
  name: string;
  color: string;
}
export interface PlYou {
  signedUp: boolean;
  captain: boolean;
  nights: number[];
  team: PlTeamLite | null;
  /* your next match not done, with its join link while live */
  match: PlMatchView | null;
  why: string | null;
  /* the sign-up shares a network with another and waits for a League manager */
  held?: true;
  staff?: true;
  /* L2: under the novice line (may ask for the Novice draft only), and asked */
  novice?: boolean;
  noviceOnly?: boolean;
}
export interface PlHome {
  league: PlLeagueView;
  season: PlSeasonView | null;
  /* the tier shown (0 without tiers) */
  tier: number;
  standings: PlStandingView[];
  matches: PlMatchView[];
  you: PlYou | null;
}
export interface PlTeamPage {
  league: PlLeagueView;
  season: PlSeasonView;
  team: PlTeamLite & { captain: number | null; co?: number | null; tier?: number; players: (PlPlayer & { role: 'starter' | 'sub' })[] };
  row: PlStandingView | null;
  matches: PlMatchView[];
  canRename: boolean;
  /* L2: the captain may name a co-captain */
  canCo?: boolean;
}
export interface PlMatchPage {
  league: PlLeagueView;
  season: PlSeasonView;
  match: PlMatchView;
  rosters: [PlTeamPage['team'] | null, PlTeamPage['team'] | null];
}
export interface PlSchedule {
  league: PlLeagueView;
  season: PlSeasonView | null;
  tier: number;
  weeks: { week: number; at: number; matches: PlMatchView[] }[];
}
export interface PlLeagueCard {
  slug: string;
  name: string;
  long: string;
  season: { n: number; status: PlSeasonStatus } | null;
}

/* ---------- the draft (L2; GET /api/leagues/<slug>/draft) ---------- */

/* a player in a draft pool or the free agents: public stats only (ranked games: board_totals), the rating shown,
   novice; nights only to that season's captains and staff */
export interface PlPoolRow extends PlPlayer {
  rating: number;
  games: number;
  /* win share in percent; caps, returns and prevent seconds a game (ranked games) */
  win: number;
  caps: number;
  returns: number;
  prevent: number;
  novice: boolean;
  noviceOnly: boolean;
  nights?: number[];
}
export interface PlDraftTeam extends PlTeamLite {
  captain: PlPlayer | null;
  away: boolean;
  /* the players picked so far, in pick order (free agents with n null) */
  picks: { n: number | null; auto: boolean; player: PlPlayer }[];
  /* open roster places (free agents may fill them once the draft is over) */
  open: number;
}
export interface PlDraftView {
  league: PlLeagueView;
  season: PlSeasonView;
  tier: number;
  /* none: not opened yet */
  status: 'none' | 'live' | 'paused' | 'done';
  /* teams in the first round's order */
  teams: PlDraftTeam[];
  rounds: number;
  pickSec: number;
  /* the server's clock when it answered, the pick's end (live) and what is left of it (paused), in ms */
  now: number;
  deadline: number;
  left: number;
  picks: number;
  total: number;
  clock: { n: number; team: number; round: number } | null;
  /* the order's seed, once the draft is over */
  seed: number | null;
  /* the version: a poll that sends it back gets { same: true } while nothing changed */
  v: number;
  /* poll again in this many ms (longer while many watch) */
  every: number;
  you: { team: number | null; staff: boolean };
  /* who can still be picked (with ?pool=1); free agents once the draft is over */
  pool?: PlPoolRow[];
  free?: PlPoolRow[];
  /* with ?pool=1&ids=: pool or free holds only those players (the page adds them to what it has) */
  part?: boolean;
  /* players whose picks were released (removed by a League manager mid-draft): out of the pool a page holds */
  gone?: number[];
}
