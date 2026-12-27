/* Pair stats, the shapes and the sums both sides share (server/pairStats.ts reads them, the profile and /compare draw
   them). Pure: no imports. */

/* games together (or against) before someone lists as a teammate or rival */
export const PAIR_MIN = 10;
/* how far back a player's games are read: their newest PAIR_SCAN saved games */
export const PAIR_SCAN = 2000;
/* rows a list shows */
export const PAIR_SHOW = 25;

/* a person in a list: games, and wins and losses seen from the profile's player (ties are the rest) */
export interface PairRow { name: string; displayName: string | null; flair: string | null; games: number; wins: number; losses: number }
export interface PairLists { teammates: PairRow[]; rivals: PairRow[]; min: number }

/* one group of games two players shared: k 'c' casual (a public game) or 'r' ranked; m the mode; same 1 on one team;
   n games, w and l wins and losses of the first player */
export interface PairBucket { k: 'c' | 'r'; m: string; same: 0 | 1; n: number; w: number; l: number }
export interface PairPerson { name: string; displayName: string | null; flair: string | null }
export interface CompareOut { a: PairPerson; b: PairPerson; buckets: PairBucket[]; scan: number }

export type PairKind = 'all' | 'casual' | 'ranked';
export type PairMode = 'all' | 'ctf' | 'nf';
interface Record3 { n: number; w: number; l: number }

/* the record together and against under a filter, from the first player's side */
export function foldPairs(buckets: readonly PairBucket[], kind: PairKind = 'all', mode: PairMode = 'all'): { together: Record3; against: Record3 } {
  const together = { n: 0, w: 0, l: 0 }, against = { n: 0, w: 0, l: 0 };
  for (const b of buckets) {
    if (kind === 'casual' && b.k !== 'c') continue;
    if (kind === 'ranked' && b.k !== 'r') continue;
    if (mode !== 'all' && b.m !== mode) continue;
    const t = b.same ? together : against;
    t.n += b.n, (t.w += b.w), (t.l += b.l);
  }
  return { together, against };
}

/* win share with ties as half, as the profile's tables count it; null with no games */
export const pairPct = (r: { games?: number; n?: number; wins?: number; w?: number; losses?: number; l?: number }): number | null => {
  const n = r.games ?? r.n ?? 0, w = r.wins ?? r.w ?? 0, l = r.losses ?? r.l ?? 0;
  return n ? Math.round(((w + (n - w - l) / 2) / n) * 100) : null;
};
