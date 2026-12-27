import type { BotLevel } from './protocol';

/* Off again in one step: `?? false` */
export const RANKED_FAIR_LIVE: boolean = (globalThis as { __TB_RANKED_FAIR?: boolean }).__TB_RANKED_FAIR ?? true;
/* Ranked people only: `?? false` (with RANKED_FAIR_LIVE on, a team game then needs 8 people) */
export const RANKED_BOT_SEATS: boolean = (globalThis as { __TB_RANKED_BOT_SEATS?: boolean }).__TB_RANKED_BOT_SEATS ?? true;

export const RANKED_FAIR = {
  /* the smallest team game on an untagged map, people and bots a side */
  minSide: 4,
  /* people a side in a game with bot seats, at least */
  minPeople: 2,
  /* the rating window (scripts/ranked-fair-sim.ts): `base` at first, `step` more every `stepMs` the longest waiter in it
     has waited, none after `openMs`; and none in a region with fewer than `few` people who could play there */
  base: 200,
  step: 100,
  stepMs: 15_000,
  openMs: 120_000,
  few: 12,
  /* bot seats only once the earliest in line for that match has waited this long (then the gather window, as before):
     the line's existing "waited long enough" time, RANKED.openAfterMs (the ping limit widens then too) */
  botAfterMs: 60_000,
  redoMs: 10 * 60_000,
  /* splitCost's weight on the gaps between the two best and the two worst players */
  spread: 0.5,
};

/* The rating window for a wait (ms): within this much of the player in the match who has waited longest */
export const rankedWindow = (waitMs: number): number =>
  waitMs >= RANKED_FAIR.openMs ? Infinity : RANKED_FAIR.base + RANKED_FAIR.step * Math.floor(Math.max(0, waitMs) / RANKED_FAIR.stepMs);

/* A split's cost (lower is fairer): the gap in average rating, plus `spread` times the gap between the sides' best
   players and the gap between their worst. 1800+1000+200 against 1000+1000+1000: averages even, cost 800 (was 0). */
export function splitCost(a: readonly number[], b: readonly number[]): number {
  const avg = (t: readonly number[]) => t.reduce((s, r) => s + r, 0) / t.length;
  const gap = Math.abs(avg(a) - avg(b));
  return gap + RANKED_FAIR.spread * (Math.abs(Math.max(...a) - Math.max(...b)) + Math.abs(Math.min(...a) - Math.min(...b)));
}

/* Per-map ranked sizes (people and bots a side as played). A map not listed plays 4 v 4 and up only. Tagged: only the
   sizes listed. Duel: the Duel line's map (1 v 1); Open Field Masters: the OFM line's map (server-rs base.rs line "ofm":
   1 v 1, 2 minutes, no cap limit, the hold-time win; no ranked OFM game exists yet, so it is tagged for when one does). */
export const RANKED_MAP_SIZES: Readonly<Record<string, readonly number[]>> = {
  'tp-duel': [1],
  'tp-open-field-masters': [1],
};
/* a ranked game of `side` a side may form on this map */
export const rankedSizeOk = (mapId: string, side: number): boolean => {
  const t = RANKED_MAP_SIZES[mapId];
  return t ? t.includes(side) : side >= RANKED_FAIR.minSide;
};

type RankedFlag = 'ctf' | 'nf';
interface RankedPool { from: number; name: string; maps: readonly { id: string; flag: RankedFlag }[] }
const RANKED_POOLS: readonly RankedPool[] = [
  {
    from: 1,
    name: 'Season 1 pool',
    maps: [
      { id: 'tp-asida', flag: 'ctf' },
      { id: 'tp-audacity-2', flag: 'ctf' },
      { id: 'tp-bezoar', flag: 'ctf' },
      { id: 'tp-oti-jardim', flag: 'ctf' },
      { id: 'tp-thicket-2', flag: 'ctf' },
      { id: 'tp-plasma-2026', flag: 'nf' },
      { id: 'tp-gasbop', flag: 'nf' },
      { id: 'tp-pound-cake', flag: 'nf' },
      { id: 'tp-wombo-combo-2026', flag: 'nf' },
    ],
  },
];
export const rankedPool = (season: number): RankedPool => {
  let p = RANKED_POOLS[0];
  for (const x of RANKED_POOLS) if (x.from <= season) p = x;
  return p;
};

/* A bot seat's level from the rating of the people it plays with (the room has one level for all its bots: server-rs
   custom.rs botLevel). Bands by tier (shared/ranks.ts): under Silver Rookie, Silver Regular, Gold and Platinum Elite,
   Diamond and up Expert (was always Expert). The room takes rookie, regular, elite or expert from a seat. */
const BOT_BANDS: readonly { min: number; level: BotLevel }[] = [
  { min: -Infinity, level: 'rookie' },
  { min: 850, level: 'regular' },
  { min: 975, level: 'elite' },
  { min: 1225, level: 'expert' },
];
export function botLevelFor(avg: number): BotLevel {
  let l: BotLevel = 'rookie';
  for (const b of BOT_BANDS) if (avg >= b.min) l = b.level;
  return l;
}

/* A team game's shape for `people` a side (the most the line gives, by the game's size rule): people and bots a side,
   or null when none may form. Down from `people`: a full side (minSide or more) as it is; else, with bot seats, that
   many people and bots to minSide when the bots are no more than the people; else a size some map in the pool is tagged
   for (`small`). Never under minPeople a side with bots. */
export function fairShape(people: number, bots: boolean, small: readonly number[] = []): { side: number; bots: number } | null {
  for (let p = people; p >= 1; p--) {
    if (p >= RANKED_FAIR.minSide) return { side: p, bots: 0 };
    if (bots && p >= RANKED_FAIR.minPeople && RANKED_FAIR.minSide - p <= p) return { side: p, bots: RANKED_FAIR.minSide - p };
    if (small.includes(p)) return { side: p, bots: 0 };
  }
  return null;
}

/* The summary's numbers with fair matches (shared/ranked.ts rankedNext's fields, the same meaning): `p` people one per
   network who accept team games, `d` who accept a 1 v 1, `bots` bot seats in the region, `small` the team sizes a pool
   map is tagged for, `one` a 1 v 1 may form. size: the match that forms now, as played (bots included); next and more:
   the next bigger one the viewer accepts and the people it still needs (4 v 4 is the most: with bot seats nothing bigger
   comes once a match can form). */
/* (fill, of: the summary's honest words, rankedLine.ts sumFor: seconds until bot seats may fill (0: forming with bots),
   and the people a team game of people needs) */
export interface FairNext { size: number; next: number; more: number; fill?: number; of?: number }
const teamPeople = (n: number) => (n >= 8 ? 4 : n >= 2 ? n >> 1 : 0);
export function fairNext(p: number, bots: boolean, sizes: 'team' | 'one' | 'both', d: number, small: readonly number[], one: boolean): FairNext {
  const team = (n: number) => {
    const s = teamPeople(n) >= 2 ? fairShape(teamPeople(n), bots, small) : null;
    return s && s.side >= 2 ? s.side + s.bots : 0;
  };
  const bigger = (size: number) => {
    for (let at = p + 1; at <= 2 * RANKED_FAIR.minSide; at++) if (team(at) > size) return { next: team(at), more: at - p };
    return { next: 0, more: 0 };
  };
  const oneNeed = one ? { size: 0, next: 1, more: Math.max(0, 2 - d) } : { size: 0, next: 0, more: 0 };
  if (sizes === 'one') return one && d >= 2 ? { size: 1, next: 0, more: 0 } : oneNeed;
  const size = team(p);
  if (size || sizes === 'team') return { size, ...bigger(size) };
  if (one && d >= 2) return { size: 1, ...bigger(0) };
  const t = bigger(0);
  return one && 2 - d < t.more ? oneNeed : { size: 0, ...t };
}
/* Eggball's and Duel's summaries with fair matches: by their own size rule (`side` people a side for n, `max` the
   biggest side, `least` people a match needs, `bots` whether it seats bots), as played */
export function fairNextOf(p: number, bots: boolean, rule: { side: (n: number) => number; max: number; least: number; bots: boolean }, small: readonly number[]): FairNext {
  const played = (n: number) => {
    const people = n >= rule.least ? rule.side(n) : 0;
    const s = people ? fairShape(people, bots && rule.bots, small) : null;
    return s ? s.side + s.bots : 0;
  };
  const size = played(p);
  for (let at = p + 1; at <= 2 * rule.max; at++) if (played(at) > size) return { size, next: played(at), more: at - p };
  return { size, next: 0, more: 0 };
}
