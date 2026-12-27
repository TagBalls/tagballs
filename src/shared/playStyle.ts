import { TICK_RATE } from './constants';
import { RATED_QUEUE_LABEL } from './ranks';

export type StyleQueue = 'ctf' | 'nf' | 'egg';
export type StyleView = 'all' | StyleQueue;
export const STYLE_QUEUES: StyleQueue[] = ['ctf', 'nf', 'egg'];
export const STYLE_VIEWS: StyleView[] = ['all', 'ctf', 'nf', 'egg'];
/* ranked games in a mode (the last STYLE_WINDOW count) before a player gets a card there and counts for others' (the
   same as a rating's placement, shared/ranks.ts PLACEMENT_GAMES) */
export const STYLE_MIN_GAMES = 10;
/* players with that many before a mode's standings mean anything */
const STYLE_MIN_PLAYERS = 10;
/* each player's newest ranked games per mode that count (the profile's "last 300" record) */
export const STYLE_WINDOW = 300;

/* the switch's names: the ranked boards' own (shared/ranks.ts RATED_QUEUE_LABEL) */
export const styleViewLabel = (v: StyleView) => (v === 'all' ? 'Overall' : RATED_QUEUE_LABEL[v]);

/* A player's sums over their counted games in one mode (or all three). hold, prevent and play are in ticks, as in
   game_players. The deeper stats (assists, good handoffs, blocks) weren't kept for the oldest games: deepPlay is the
   play time in games that kept them. off, def and sup add up the game ratings of games they were rated in (rated). */
export interface StyleSums {
  games: number; wins: number; play: number; captures: number; grabs: number; drops: number; hold: number; tags: number;
  pops: number; returns: number; prevent: number; assists: number; goodHandoffs: number; blocks: number; deepPlay: number;
  off: number; def: number; sup: number; rated: number;
}
const SUM_KEYS = ['games', 'wins', 'play', 'captures', 'grabs', 'drops', 'hold', 'tags', 'pops', 'returns', 'prevent', 'assists', 'goodHandoffs', 'blocks', 'deepPlay', 'off', 'def', 'sup', 'rated'] as const satisfies readonly (keyof StyleSums)[];
export const emptySums = (): StyleSums => Object.fromEntries(SUM_KEYS.map((k) => [k, 0])) as unknown as StyleSums;
export function addSums(into: StyleSums, s: StyleSums): StyleSums {
  for (const k of SUM_KEYS) into[k] += s[k];
  return into;
}

/* one saved game's row, as game_players holds it (null deep stats or ratings: not kept for that game) */
export interface StyleRow {
  result: number; play: number; captures: number; grabs: number; drops: number; hold: number; tags: number; pops: number;
  returns: number; prevent: number; assists: number | null; good_handoffs: number | null; blocks: number | null;
  score: number; off: number | null; def: number | null; sup: number | null;
}
/* (rated in a game: the overall score is over 0; anyone who played too little of it shows 0, shared/rating.ts) */
export function addRow(s: StyleSums, r: StyleRow): StyleSums {
  s.games++;
  if (r.result === 1) s.wins++;
  s.play += r.play, (s.captures += r.captures), (s.grabs += r.grabs), (s.drops += r.drops), (s.hold += r.hold), (s.tags += r.tags);
  s.pops += r.pops, (s.returns += r.returns), (s.prevent += r.prevent);
  if (r.assists !== null) (s.assists += r.assists), (s.goodHandoffs += r.good_handoffs ?? 0), (s.blocks += r.blocks ?? 0), (s.deepPlay += r.play);
  if (r.score > 0 && r.off !== null && r.def !== null && r.sup !== null) (s.off += r.off), (s.def += r.def), (s.sup += r.sup), s.rated++;
  return s;
}

const MIN = TICK_RATE * 60;
const perMin = (n: number, play: number) => (play > 0 ? n / (play / MIN) : null);
const share = (n: number, play: number) => (play > 0 ? n / play : null);
const avg = (n: number, of: number) => (of > 0 ? n / of : null);
const fix = (v: number, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toString();
const pct = (v: number) => `${Math.round(v * 100)}%`;

interface StyleAxis {
  key: string;
  /* one plain word on the card */
  label: string;
  /* what it measures (the label's hover) */
  tip: string;
  /* the archetype a player whose best side this is gets */
  type: string;
  /* the rate; null when it can't be worked out (no time played, no rated games, deep stats never kept) */
  value: (s: StyleSums) => number | null;
  /* the rate in words, for the hover: "0.31 a minute" */
  show: (v: number) => string;
}
const a = (key: string, label: string, tip: string, type: string, value: StyleAxis['value'], show: StyleAxis['show']): StyleAxis => ({ key, label, tip, type, value, show });
const winner = a('winner', 'Winner', 'Ranked games won', 'The game winner', (s) => avg(s.wins, s.games), (v) => `${pct(v)} won`);
const capper = a('capper', 'Capper', 'Caps a minute', 'The closer', (s) => perMin(s.captures, s.play), (v) => `${fix(v)} caps a minute`);
const carrier = (what: string) => a('carrier', 'Carrier', `Time with the ${what}`, 'The runner', (s) => share(s.hold, s.play), (v) => `${pct(v)} of the time with the ${what}`);

/* six sides per view, in drawing order (the first at the top, then clockwise) */
export const STYLE_AXES: Record<StyleView, StyleAxis[]> = {
  /* over all three modes: the game ratings (shared/rating.ts, the same scale in every mode) and three plain rates */
  all: [
    a('attack', 'Attack', 'Average attack rating in a game', 'The spearhead', (s) => avg(s.off, s.rated), (v) => `${fix(v, 0)} attack rating`),
    a('scorer', 'Scorer', 'Caps and goals a minute', 'The closer', (s) => perMin(s.captures, s.play), (v) => `${fix(v)} a minute`),
    a('tagger', 'Tagger', 'Tags a minute', 'The hunter', (s) => perMin(s.tags, s.play), (v) => `${fix(v)} tags a minute`),
    a('defense', 'Defense', 'Average defense rating in a game', 'The anchor', (s) => avg(s.def, s.rated), (v) => `${fix(v, 0)} defense rating`),
    a('support', 'Support', 'Average support rating in a game', 'The glue', (s) => avg(s.sup, s.rated), (v) => `${fix(v, 0)} support rating`),
    winner,
  ],
  /* two flags */
  ctf: [
    capper,
    carrier('flag'),
    a('returner', 'Returner', 'Returns a minute', 'The wall', (s) => perMin(s.returns, s.play), (v) => `${fix(v)} returns a minute`),
    a('guard', 'Guard', 'Time guarding your flag with enemies near', 'The sentry', (s) => share(s.prevent, s.play), (v) => `${pct(v)} of the time guarding`),
    a('helper', 'Helper', 'Assists a minute', 'The playmaker', (s) => perMin(s.assists, s.deepPlay), (v) => `${fix(v)} assists a minute`),
    winner,
  ],
  /* one flag: popping the carrier takes the flag, so grabs hold steals too */
  nf: [
    capper,
    carrier('flag'),
    a('grabber', 'Grabber', 'Flag grabs a minute, steals included', 'The pickpocket', (s) => perMin(s.grabs, s.play), (v) => `${fix(v)} grabs a minute`),
    a('tagger', 'Tagger', 'Tags a minute', 'The hunter', (s) => perMin(s.tags, s.play), (v) => `${fix(v)} tags a minute`),
    a('passer', 'Passer', 'Good handoffs a minute', 'The playmaker', (s) => perMin(s.goodHandoffs, s.deepPlay), (v) => `${fix(v)} good handoffs a minute`),
    a('blocker', 'Blocker', 'Blocks for your carrier a minute', 'The bodyguard', (s) => perMin(s.blocks, s.deepPlay), (v) => `${fix(v)} blocks a minute`),
  ],
  /* Eggball: goals are captures, catches (passes, interceptions, a tackle's egg) are grabs, tackles are tags, and a
     drop is the egg lost to a pop (server/eggball.ts) */
  egg: [
    a('scorer', 'Scorer', 'Goals a minute', 'The striker', (s) => perMin(s.captures, s.play), (v) => `${fix(v)} goals a minute`),
    carrier('egg'),
    a('catcher', 'Catcher', 'Catches a minute, interceptions included', 'The magnet', (s) => perMin(s.grabs, s.play), (v) => `${fix(v)} catches a minute`),
    a('tackler', 'Tackler', 'Tackles a minute', 'The hammer', (s) => perMin(s.tags, s.play), (v) => `${fix(v)} tackles a minute`),
    a('handler', 'Handler', 'Time holding the egg for each one lost', 'Safe hands', (s) => s.hold / TICK_RATE / Math.max(1, s.drops), (v) => `${fix(v, 0)} s held per egg lost`),
    winner,
  ],
};
/* no side stands out (the best and the worst within this) */
const ALL_ROUNDER_SPREAD = 15;
const ALL_ROUNDER = 'The all-rounder';

/* every rate of a view, in STYLE_AXES order */
export const ratesOf = (view: StyleView, s: StyleSums): (number | null)[] => STYLE_AXES[view].map((x) => x.value(s));

/* Cut points of a sorted-or-not list of rates: all of them, sorted, up to `max`; past that, `max` evenly spaced
   quantiles (the first the lowest, the last the highest). A standing read from them is off by about 100 / max at most. */
export function cutsOf(values: readonly number[], max = 101): number[] {
  const v = values.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (v.length <= max) return v;
  return Array.from({ length: max }, (_, i) => v[Math.round((i * (v.length - 1)) / (max - 1))]);
}
/* first index whose cut is >= x (lower) or > x (upper) */
function bound(c: readonly number[], x: number, upper: boolean) {
  let lo = 0, hi = c.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (upper ? c[m] <= x : c[m] < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}
/* where `x` stands on the cuts, 0 to 100: the share below it plus half the share level with it (so a tie sits in the
   middle of its group, and someone level with everyone stands at 50). null with no cuts. */
function standingIn(cuts: readonly number[], x: number | null): number | null {
  if (x === null || !Number.isFinite(x) || !cuts.length) return null;
  const below = bound(cuts, x, false), level = bound(cuts, x, true) - below;
  return Math.round(((below + level / 2) / cuts.length) * 100);
}

/* The archetype: the best side's, or the all-rounder's when no side stands out; the best two sides by name (highest
   first, the earlier side on a tie). Sides with no standing are left out; none at all: no archetype. */
export function archetypeOf(view: StyleView, standings: readonly (number | null)[]): { type: string | null; best: string[] } {
  const axes = STYLE_AXES[view];
  const have = standings.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null && !!axes[x.i]);
  if (!have.length) return { type: null, best: [] };
  const order = have.slice().sort((x, y) => y.v - x.v || x.i - y.i);
  const best = order.slice(0, 2).map((x) => axes[x.i].label);
  const spread = order[0].v - order[order.length - 1].v;
  return { type: have.length > 1 && spread <= ALL_ROUNDER_SPREAD ? ALL_ROUNDER : axes[order[0].i].type, best };
}

/* ---------- the profile's answer (GET /api/profile/<name>, `playStyle`) ---------- */
export interface StyleViewCard {
  /* their counted ranked games in this view (the last STYLE_WINDOW per mode) */
  games: number;
  /* players the standings are against */
  players: number;
  /* a standing per side (STYLE_AXES order), or null below STYLE_MIN_GAMES games or STYLE_MIN_PLAYERS players */
  s: (number | null)[] | null;
  /* their own rates per side, for the hover (null: can't be worked out) */
  r: (number | null)[];
}
export interface StyleCard {
  /* when the standings were last worked out (ms; 0 never) */
  at: number;
  min: number;
  views: Partial<Record<StyleView, StyleViewCard>>;
}
/* the saved cut points (server/playStyle.ts) */
export interface StyleCuts {
  v: 1;
  at: number;
  views: Partial<Record<StyleView, { n: number; cuts: number[][] }>>;
}

/* a player's card from their sums per mode and the cut points: a view for each mode they have a ranked game in, and
   Overall over those; nothing at all when they have none */
export function styleCard(sums: Partial<Record<StyleQueue, StyleSums>>, cuts: StyleCuts | null): StyleCard | null {
  const played = STYLE_QUEUES.filter((q) => (sums[q]?.games ?? 0) > 0);
  if (!played.length) return null;
  const all = emptySums();
  for (const q of played) addSums(all, sums[q]!);
  const views: StyleCard['views'] = {};
  for (const [v, s] of [['all', all], ...played.map((q) => [q, sums[q]!])] as [StyleView, StyleSums][]) {
    const r = ratesOf(v, s);
    const c = cuts?.views[v];
    const players = c?.n ?? 0;
    const ok = s.games >= STYLE_MIN_GAMES && players >= STYLE_MIN_PLAYERS;
    views[v] = { games: s.games, players, s: ok ? r.map((x, i) => standingIn(c!.cuts[i] ?? [], x)) : null, r: r.map((x) => (x === null ? null : Math.round(x * 1e4) / 1e4)) };
  }
  return { at: cuts?.at ?? 0, min: STYLE_MIN_GAMES, views };
}
