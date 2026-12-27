/* The ranked matchup on the match intro (game/eggLineup.tsx IntroCard; World's answer: server/rankedMatchup.ts). One
   request per match, made when the intro first shows in a ranked game you play (the status says `play` with its room):
   none in a casual game, as a spectator, in a replay or on a page past the intro. World answers once the room's own
   report says its game has started and you are in it (about 2 s after the countdown begins); a refusal is asked again
   up to four times, 1.5 s apart, inside the 10 s countdown. Kept per room for the page's life, so a remount or the
   leaving motion asks nothing again. Missing (an older World, a failed read): the intro as before.
   The drawing is eggLineup.tsx's; scripts/ranked-matchup-e2e.mjs checks both with World's real numbers. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { rankedState } from '../lib/rankedLine';
import { shownTier } from '../../shared/rankedTiers';
import type { MatchupAnswer, MatchupRow, MineStakes } from '../../shared/rankedMatch';

const kept = new Map<string, MatchupAnswer | null>();
const ASK_TRIES = 5, ASK_GAP_MS = 1500;
const asked = new Set<string>();
/* rooms whose intro the player closed (Esc or a click) */
const closed = new Set<string>();

/* (dev builds: a browser test gives a local game a matchup with globalThis.__TB_RANKED_MATCHUP, scripts/ranked-matchup-e2e.mjs) */
const devMatchup = (): MatchupAnswer | null =>
  import.meta.env?.DEV ? ((globalThis as { __TB_RANKED_MATCHUP?: MatchupAnswer }).__TB_RANKED_MATCHUP ?? null) : null;

/* the room of the ranked game you are playing, or null */
const playRoom = (): string | null => {
  const rk = rankedState().rk;
  return rk?.s === 'play' ? rk.room : import.meta.env?.DEV && devMatchup() ? 'dev' : null;
};

/* the matchup for the game on screen (on: a ranked game you play), and closing it */
export function useMatchup(on: boolean): { mu: MatchupAnswer | null; closed: boolean; close: () => void } {
  const room = on ? playRoom() : null;
  const [, bump] = useState(0);
  useEffect(() => {
    if (!room || asked.has(room)) return;
    asked.add(room);
    const dev = devMatchup();
    if (dev) {
      kept.set(room, dev);
      bump((x) => x + 1);
      return;
    }
    const ask = (n: number): void => {
      api<MatchupAnswer>(`/ranked/match?room=${encodeURIComponent(room)}`, { fresh: true }).then(
        (x) => {
          kept.set(room, x && Array.isArray(x.rows) ? x : null);
          bump((v) => v + 1);
        },
        () => {
          if (n < ASK_TRIES) setTimeout(() => ask(n + 1), ASK_GAP_MS);
          else kept.set(room, null);
        },
      );
    };
    ask(1);
  }, [room]);
  return {
    mu: room ? kept.get(room) ?? null : null,
    closed: !!room && closed.has(room),
    close: () => {
      if (!room) return;
      closed.add(room);
      bump((x) => x + 1);
    },
  };
}

/* a roster row's matchup row: by the account name (people only) */
export function rowFor(mu: MatchupAnswer | null, r: { user?: string; you: boolean; bot: boolean }): MatchupRow | undefined {
  if (!mu || r.bot) return undefined;
  return mu.rows.find((x) => (r.you && x.you) || (!!r.user && x.user === r.user));
}

/* what a row shows beside the name: a tier mark and rating, or the placement game (played + 1 of the count), or nothing
   (a hidden profile, or no row) */
/* (tier: null while the rating settles, the ranked tiers: shared/rankedTiers.ts shownTier) */
type RowStat = { k: 'rated'; tier: string | null; rating: number } | { k: 'placement'; n: number; of: number } | null;
export function rowStat(x: MatchupRow | undefined): RowStat {
  const s = x?.shown;
  if (!s || x?.hidden) return null;
  if ('placement' in s) return { k: 'placement', n: Math.min(s.placement.of, s.placement.played + 1), of: s.placement.of };
  return { k: 'rated', tier: shownTier(s), rating: s.rating };
}

/* the last results as dots, oldest first so they read left to right (w won, l lost or left, t tie) */
export const formDots = (form: readonly number[] | undefined): ('w' | 'l' | 't')[] =>
  [...(form ?? [])].slice(0, 5).reverse().map((r) => (r > 0 ? 'w' : r < 0 ? 'l' : 't'));

/* the edge line: "Even match" when the favourite's chance is 45 to 55%, else that side and its chance */
type EdgeLine = { k: 'even' } | { k: 'fav'; side: 1 | 2; n: number };
export function edgeLine(edge: readonly [number, number] | undefined): EdgeLine | null {
  if (!edge || !edge.every((x) => Number.isFinite(x))) return null;
  const side: 1 | 2 = edge[0] >= edge[1] ? 1 : 2;
  const n = edge[side - 1];
  return n <= 55 ? { k: 'even' } : { k: 'fav', side, n };
}
/* the red share of the bar under the teams (0..100), from both sides' chances */
export const edgeShare = (edge: readonly [number, number]) => Math.round((100 * edge[0]) / Math.max(1, edge[0] + edge[1]));

/* your stakes line: the numbers, or why a number is held; none in placement, in a bot's seat or with no numbers
   (covered on capped: a capped substitute, "Loss costs nothing" in place of the loss) */
type StakesLine = { k: 'stakes'; win: number; loss: number } | { k: 'capped'; n: number | null; loss: number; covered?: true } | { k: 'covered'; win: number } | null;
export function stakesLine(m: MineStakes | undefined): StakesLine {
  if (!m || !('win' in m)) return null;
  if (m.capped !== undefined) return { k: 'capped', n: typeof m.capped === 'number' ? m.capped : null, loss: m.loss, ...(m.covered ? { covered: true as const } : {}) };
  if (m.covered) return { k: 'covered', win: m.win };
  return { k: 'stakes', win: m.win, loss: m.loss };
}
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `-${Math.abs(n)}` : '0');
