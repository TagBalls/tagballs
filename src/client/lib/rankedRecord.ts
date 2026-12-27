/* A ranked record: wins, losses, ties and the win percent, from the counts World keeps (rankedStore.ts: games and wins
   per game and season, ties from each match's result; a leaver's result is a loss, an idle player takes the side's).
   The profile's tile, the Leaders board and the result after a game. Pure, no requests. */
import { t } from '../../i18n/t/game';
import { RANKED } from '../../shared/ranked';

export interface Rec { w: number; l: number; d: number; n: number }
const whole = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.floor(x)) : 0);

/* games, wins and ties as a record (bad or missing counts are 0; wins and ties never more than the games) */
export function recOf(games: unknown, wins: unknown, ties: unknown = 0): Rec {
  const n = whole(games);
  const w = Math.min(n, whole(wins));
  const d = Math.min(n - w, whole(ties));
  return { w, l: n - w - d, d, n };
}
export const recSum = (rs: readonly Rec[]): Rec => rs.reduce((a, r) => ({ w: a.w + r.w, l: a.l + r.l, d: a.d + r.d, n: a.n + r.n }), { w: 0, l: 0, d: 0, n: 0 });

/* the win share to show, a whole percent as a fraction (0.56), or null with no games. A tie counts as not won. Never
   100% short of winning every game, never 0% with a win in it. */
export function winShare(r: Rec): number | null {
  if (r.n < 1) return null;
  let p = Math.round((100 * r.w) / r.n);
  if (r.w < r.n && p === 100) p = 99;
  if (r.w > 0 && p === 0) p = 1;
  return p / 100;
}

/* "31 W 24 L" (ties only when there are some: "31 W 24 L 1 T") */
export const recText = (r: Rec) => (r.d ? t('game.rankedPanel.recTie', { w: r.w, l: r.l, d: r.d }) : t('game.rankedPanel.rec', { w: r.w, l: r.l }));
/* "31 W 24 L, 56%"; with no games, nothing */
export function recPctText(r: Rec): string {
  const p = winShare(r);
  return p === null ? '' : t('game.rankedPanel.recPct', { rec: recText(r), p });
}
/* the board's cell: "56%", or a dash with no games */
export function pctText(games: unknown, wins: unknown): string {
  const p = winShare(recOf(games, wins));
  return p === null ? '–' : t('game.rankedPanel.pct', { p });
}

interface ViewCounts { games: number; wins: number; seasonGames: number; seasonWins: number; ties?: number; seasonTies?: number; shown: { placement: { played: number; of: number } } | { rating: number; tier: string; settling: boolean } }
export const allRec = (v: ViewCounts) => recOf(v.games, v.wins, v.ties);
export const seasonRec = (v: ViewCounts) => recOf(v.seasonGames, v.seasonWins, v.seasonTies);
/* the placement games' record so far: a new rating's (10 games, every game so far) or the season's (5 games) */
export function placementRec(v: ViewCounts): Rec | null {
  const sh = v.shown;
  if (!('placement' in sh)) return null;
  return sh.placement.of === RANKED.placement && sh.placement.played === v.games ? allRec(v) : seasonRec(v);
}
