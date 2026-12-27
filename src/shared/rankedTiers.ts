import { TIERS, type TierId } from './ranks';

export const RANKED_TIERS2_LIVE: boolean = (globalThis as { __TB_RANKED_TIERS2?: boolean }).__TB_RANKED_TIERS2 ?? true;

export type RankedTierId = TierId | 'contender' | 'challenger';
/* (min: the band's lowest rating; for the top three, the floor. share: the top three's part of the board; least, most:
   Champion's place count limits) */
interface RankedTier { id: RankedTierId; name: string; color: string; min: number; share?: number; least?: number; most?: number }
const shared = (id: TierId) => TIERS.find((t) => t.id === id)!;
const band = (id: TierId, min: number): RankedTier => ({ id, name: shared(id).name, color: shared(id).color, min });
export const RANKED_TIERS: readonly RankedTier[] = [
  band('bronze', -Infinity),
  band('silver', 900),
  band('gold', 1025),
  band('platinum', 1150),
  band('diamond', 1275),
  { id: 'contender', name: 'Contender', color: '#a98bff', min: 1350, share: 0.04 },
  { id: 'challenger', name: 'Challenger', color: '#ff5a5f', min: 1400, share: 0.02 },
  { id: 'champion', name: 'Champion', color: shared('champion').color, min: 1450, share: 0.01, least: 1, most: 10 },
];
/* the tiers set by rating, and the three set by place, highest last */
export const RANKED_BANDS = RANKED_TIERS.slice(0, 5);
export const RANKED_TOP = RANKED_TIERS.slice(5);

/* the tiers in use: the eight with the switch on, else the shared six */
export const rankedTiers = (): readonly { id: string; name: string; color: string; min: number }[] => (RANKED_TIERS2_LIVE ? RANKED_TIERS : TIERS);
/* a tier's name and colour by its id, any id ever stored (a season end before this kept the shared six, all in here) */
export const rankedTierInfo = (id: string | null | undefined): RankedTier | undefined => RANKED_TIERS.find((t) => t.id === id) ?? (TIERS.find((t) => t.id === id) as RankedTier | undefined);
/* its place on the eight (-1: none): the shared six keep their order inside it, so two ids from either ladder compare
   alike with the switch on or off (a match page compares a stored tier with the one before it) */
export const rankedTierRank = (id: string | null | undefined): number => RANKED_TIERS.findIndex((t) => t.id === id);
export const RANKED_RULE = 2;
export const rankedRuleOf = (sh: { l?: number } | null | undefined): 1 | 2 => (sh?.l === RANKED_RULE ? 2 : 1);

/* places per top tier on a board of `of` players: each share rounded down, Champion at least 1 and at most 10 */
function rankedSlots(of: number): Record<'contender' | 'challenger' | 'champion', number> {
  const n = Math.max(0, Math.floor(of));
  const [contender, challenger, champion] = RANKED_TOP.map((t) => {
    const k = Math.floor(n * t.share!);
    return n ? Math.min(t.most ?? Infinity, Math.max(t.least ?? 0, k)) : 0;
  });
  return { contender, challenger, champion };
}

/* the lowest rating that holds each top tier on a board of `of` players, from the board's ratings highest first (at
   least rankedTopNeed(of) of them); Infinity: nobody can hold it. A tier's cut is the rating at its last place (the
   places above it counted in), never under its floor. */
export interface RankedCuts { of: number; contender: number; challenger: number; champion: number }
export const rankedTopNeed = (of: number) => {
  const s = rankedSlots(of);
  return s.champion + s.challenger + s.contender;
};
export function rankedCuts(of: number, top: readonly number[]): RankedCuts {
  const s = rankedSlots(of);
  const at = (k: number, floor: number) => (k > 0 && top.length ? Math.max(top[Math.min(k, top.length) - 1], floor) : Infinity);
  return { of, champion: at(s.champion, RANKED_TOP[2].min), challenger: at(s.champion + s.challenger, RANKED_TOP[1].min), contender: at(s.champion + s.challenger + s.contender, RANKED_TOP[0].min) };
}

/* the band a rating is in, Bronze to Diamond */
export function rankedBand(r: number): RankedTierId {
  let t = RANKED_BANDS[0];
  for (const x of RANKED_BANDS) if (r >= x.min) t = x;
  return t.id;
}
/* A rating's tier. `cuts`: the board's, for a player on the board (settled and active); without, the band. */
export function rankedTierFor(r: number, cuts?: RankedCuts | null): RankedTierId {
  if (cuts) {
    if (r >= cuts.champion) return 'champion';
    if (r >= cuts.challenger) return 'challenger';
    if (r >= cuts.contender) return 'contender';
  }
  return rankedBand(r);
}
/* the highest tier a rating could hold with every place open (the bands and the top three's floors) */
function rankedTierCeil(r: number): RankedTierId {
  let t = RANKED_TIERS[0];
  for (const x of RANKED_TIERS) if (r >= x.min) t = x;
  return t.id;
}
/* the tier someone had before a game ending at `after`, from the rating before it: the lower of the two, so a change
   ("Promoted to Contender") is said only when the rating before could not have held the tier after */
export function rankedTierBefore(after: RankedTierId, before: number): RankedTierId {
  const a = RANKED_TIERS.findIndex((t) => t.id === after), b = RANKED_TIERS.findIndex((t) => t.id === rankedTierCeil(before));
  return RANKED_TIERS[Math.min(a < 0 ? b : a, b)].id;
}
/* the higher of two tiers */
export const rankedTierMax = (a: RankedTierId, b: RankedTierId): RankedTierId =>
  RANKED_TIERS.findIndex((t) => t.id === a) >= RANKED_TIERS.findIndex((t) => t.id === b) ? a : b;

/* What a page shows for a rated player's tier: none while the rating settles (RD at the board's line or over; the
   switch on), else the tier. Off: the tier, settling or not, as before. */
export const shownTier = (sh: { tier: string; settling?: boolean }): string | null => (RANKED_TIERS2_LIVE && sh.settling ? null : sh.tier);

/* The rating bands drawn behind a rank-over-time chart (NEXT-SLICES S4, client/lib/seasonChartGeom.ts), lowest first:
   Bronze to Diamond, Diamond open above (Contender, Challenger and Champion go by place, so no rating draws them); the
   shared six with the switch off. A chart's promotions and drops are its line crossing these. */
export const chartBands = (): readonly { id: string; name: string; color: string; min: number }[] => (RANKED_TIERS2_LIVE ? RANKED_BANDS : TIERS);
export function chartTierCode(t: { tier: string | null; rule: 1 | 2 }): string {
  const k = t.tier ? rankedTierRank(t.tier) : -1;
  return k < 0 ? '-' : t.rule === 2 ? String(k) : 'abcdefgh'[k];
}
export function chartTierOf(code: string | undefined): { id: RankedTierId; rule: 1 | 2 } | null {
  if (!code || code === '-') return null;
  const d = '01234567'.indexOf(code), l = 'abcdefgh'.indexOf(code);
  return d >= 0 ? { id: RANKED_TIERS[d].id, rule: 2 } : l >= 0 ? { id: RANKED_TIERS[l].id, rule: 1 } : null;
}
export function chartBandOf(r: number): number {
  const b = chartBands();
  let k = 0;
  for (let i = 0; i < b.length; i++) if (r >= b[i].min) k = i;
  return k;
}
