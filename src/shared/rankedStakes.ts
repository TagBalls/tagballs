/* What a ranked match is worth to each person in it, before it is played. Pure; the server works it out (rankedStore.ts rankedStakesFor) from the
   stored ratings, never from anything a page sends.

   Exact by construction: the record (rankedStore.ts recordRankedMatch) rates a match with glickoMatch and then applies
   rankedApplied; this runs the same two on the same ratings for each result a side can have. glickoMatch rates each
   person against the other side as one opponent with their own score only, so a person's change for "my side won"
   does not depend on anyone else's result (a teammate who leaves takes a loss without moving yours).
   scripts/ranked-stakes-test.ts: for 500 simulated matches the stake for the result that happened equals the change
   recorded, to the last bit. */
import { glickoEdge, glickoMatch, type Glicko } from './glicko2';

/* a seat as the record rates it: the rating before (time away and a season's first game already in the RD), its side,
   and the record's caps (noGain: same-pair or same-network wins today; noLoss: a substitute, or a late seat a bot held;
   afk: the room's AFK rule, known only at the end) */
interface StakeSeat extends Glicko { userId: number; side: 1 | 2; noGain?: boolean; noLoss?: boolean; afk?: boolean }
export interface Stake { userId: number; win: number; loss: number; tie: number }

/* the rating a seat ends on: a capped gain or a covered loss keeps the rating it had (the record's own rule) */
export function rankedApplied(before: number, after: number, s: { afk?: boolean; noGain?: boolean; noLoss?: boolean }): number {
  const up = after > before;
  return ((s.afk || s.noGain) && up) || (s.noLoss && !up) ? before : after;
}

/* each seat's change for a win, a loss and a tie of their side (a leaver's result is a loss), and each side's
   expected score [side 1, side 2] */
export function rankedStakes(seats: readonly StakeSeat[], tau: number): { edge: [number, number]; stakes: Stake[] } {
  const g = seats.map((p) => ({ r: p.r, rd: p.rd, vol: p.vol, side: (p.side === 1 ? 0 : 1) as 0 | 1 }));
  /* side 1 wins, a tie, side 2 wins: everyone's new rating in each */
  const run = (s1: number) => glickoMatch(g.map((p) => ({ ...p, s: p.side === 0 ? s1 : 1 - s1 })), tau);
  const [one, tie, two] = [run(1), run(0.5), run(0)];
  const stakes = seats.map((p, i) => {
    const won = p.side === 1 ? one[i] : two[i];
    const lost = p.side === 1 ? two[i] : one[i];
    return {
      userId: p.userId,
      win: rankedApplied(p.r, won.r, p) - p.r,
      loss: rankedApplied(p.r, lost.r, p) - p.r,
      tie: rankedApplied(p.r, tie[i].r, p) - p.r,
    };
  });
  return { edge: glickoEdge(g), stakes };
}

