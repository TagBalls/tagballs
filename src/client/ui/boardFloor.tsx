/* A board's floor (shared/boardMin.ts) on the Leaders page and More stats: "From 100 games." under the board, and
   your own row while you are under it ("37 more games to place"), never a rank. The server sends `you` only when
   you are signed in and the board has a floor (server/matchStats.ts boardYou). Leaders' styles (ratedBadge.css lb-you). */
/* (rank and value: your place and rate once listed, on the Win rate board only: server/last300.ts last300You) */
export interface FloorYou { games: number; need: number; rank?: number; value?: number }

export const floorNote = (min: number) => (min > 0 ? `From ${min.toLocaleString('en')} games.` : '');
export const floorEmpty = (min: number) => `Nobody has ${min.toLocaleString('en')} games yet.`;
const toPlace = (n: number) => `${n.toLocaleString('en')} more ${n === 1 ? 'game' : 'games'} to place`;

export function FloorYouRow({ you }: { you: FloorYou | null | undefined }) {
  if (!you || !(you.need > 0)) return null;
  return (
    <div className="panel lb-you lbp-you" data-testid="lb-floor-you">
      <span className="lb-you-k">You</span>
      <span data-testid="lb-floor-need">{toPlace(you.need)}</span>
    </div>
  );
}
