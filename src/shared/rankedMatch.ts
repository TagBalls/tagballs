/* The shapes of the ranked matchup (GET /api/ranked/match) and the match page's ranked block (GET /api/match/<id>
   `ranked`, `rankedMine`): server/rankedMatchup.ts makes them, game/rankedMatchup.ts and ui/rankedMatchBlock.tsx draw
   them. Types only. */
import type { RankedFamily, RankedShown } from './ranked';

/* a person in the matchup (user: the account name the room's roster already has, PlayerInfo.user; hidden: a hidden
   profile, nothing more; form: the last results, newest first, 1 won, 0 tie, -1 lost or left; came: a substitute or a
   person in a bot's seat) */
export interface MatchupRow { user: string; side: 1 | 2; came?: number; you?: number; hidden?: number; shown?: RankedShown; form?: number[] }
/* your own stakes: the changes for a win, a loss and a tie of your side; capped: no gain on a win (that many wins over
   one of them today, or 'net'); covered: a loss costs nothing (you came in; with capped, both hold); placement: no
   number yet; late: a bot's seat you took, the room decides at the end. Absent: no numbers (the seats are not settled,
   a season ends during the game, or yours could still change: server/rankedMatchup.ts) */
export type MineStakes = { win: number; loss: number; tie: number; capped?: number | 'net'; covered?: true } | { placement: true } | { late: true };
/* edge: each side's expected chance in whole percent [red, blue], absent with no numbers */
export interface MatchupAnswer { game: RankedFamily; edge?: [number, number]; rows: MatchupRow[]; mine?: MineStakes }

/* (placed: this game ended their placement, "Placed in"; tierBefore: the tier they had, for "Promoted to") */
export interface RankedBlockPerson { user: string; side: number; result: number; left?: 1; came?: 1; hidden?: 1; before?: number; delta?: number; tier?: string; tierBefore?: string; placed?: 1; placement?: { n: number; of: number } }
/* (size: a side as played; bots: bot seats a side, fair matches) */
export interface RankedBlock { match: string; game: RankedFamily; size: number; bots?: number; season: number; edge?: [number, number]; people: RankedBlockPerson[] }
/* the signed-in player's own line: their side's expected chance, the result, the change (once placed), why it was held */
export interface RankedMineLine { result: number; exp?: number; delta?: number; capped?: number | 'net'; covered?: true }
