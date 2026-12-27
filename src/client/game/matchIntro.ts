/* A ranked match's intro before kickoff (game/eggLineup.tsx draws it, the same component as Eggball's lineup card):
   both teams facing each other, the mode and size, the map, and for you only your placement game or your tier and
   rating. Plain logic, no drawing, so scripts/ranked-ui-test.ts runs it in Node.

   What it reads, all already on the page (no request of its own): the room's roster (PlayerInfo: name, ball, flair,
   title, bot, the seat a bot holds for someone who left), the state's `ranked` and phase, the room's team size, and
   your own last ranked read (lib/rankedLine.ts rankedMeKept). Other players' tiers are not in the roster: without World's
   matchup (game/rankedMatchup.ts, players only, after everyone pressed Ready) their rows show none and nobody's rating
   but your own reaches the DOM; with it every person's tier, rating and form show, as on the board.

   When: the first seconds of the room's start countdown only (muVisible below, one rule with the casual matchup), never
   in play. Casual modes: none today (they have the casual matchup); a mode put in INTRO_CASUAL gets the intro in casual
   games too. */
import { TICK_RATE, TIMING } from '../../shared/constants';
import type { PlayerInfo } from '../../shared/protocol';
import { shownTier } from '../../shared/rankedTiers';
import { lineupRows, lineupShows, type LineupRow } from './eggUi';

/* casual modes with the intro (none yet: add a mode id, e.g. 'ctf') */
const INTRO_CASUAL: readonly string[] = [];

const MU_SHOW_MS = 5000;
const MU_SHARE = 0.4;
const MU_CLEAR_MS = 3000;
const MU_MIN_MS = 1500;
/* the countdown's length: the room's (constants.ts TIMING, nextgame.rs START_COUNTDOWN and FIRST_COUNTDOWN, 10 s each),
   or longer when this page first saw more left than that (the state carries no length) */
const COUNT_MS = (Math.max(TIMING.startCountdown, TIMING.firstCountdown) / TICK_RATE) * 1000;
export const muLen = (seenMs: number) => Math.max(COUNT_MS, seenMs);
const muShowMs = (lenMs: number) => Math.min(MU_SHOW_MS, MU_SHARE * lenMs);
/* the time left to kickoff at which the panel goes (lenMs: the countdown's length; seenMs: the time left when this page
   first saw it); Infinity: it never shows */
export function muHideAt(lenMs: number, seenMs: number): number {
  const from = Math.min(lenMs, seenMs);
  const at = Math.max(MU_CLEAR_MS, from - muShowMs(lenMs));
  return from - at < MU_MIN_MS ? Infinity : at;
}
export const muVisible = (leftMs: number, lenMs: number, seenMs: number) => leftMs > 0 && leftMs > muHideAt(lenMs, seenMs);
/* rows a side (custom sizes go to 8; past that "+N") */
const INTRO_MAX = 8;

export type Seat = { k: 'p'; r: LineupRow; tier?: string } | { k: 'open'; key: string };
interface IntroSides { red: Seat[]; blue: Seat[]; size: number; more: [number, number]; dense: boolean }

/* both sides in the lineup's order (people, then bots), each filled with open seats up to the team size (a seat World is
   still filling, or a substitute's); your row gets your tier when you have one */
export function introSides(players: Iterable<PlayerInfo>, you: number, teamSize: number | undefined, myTier?: string | null): IntroSides {
  const l = lineupRows(players, you);
  const want = Math.min(INTRO_MAX, Math.max(teamSize ?? 0, l.red.length, l.blue.length));
  const side = (rows: LineupRow[], k: string): Seat[] => [
    ...rows.map((r): Seat => (r.you && myTier ? { k: 'p', r, tier: myTier } : { k: 'p', r })),
    ...Array.from({ length: Math.max(0, want - rows.length) }, (_, i): Seat => ({ k: 'open', key: `${k}${i}` })),
  ];
  return { red: side(l.red, 'r'), blue: side(l.blue, 'b'), size: want, more: l.more, dense: want > 5 };
}

/* your footer: a placement game (the one about to start: played + 1, of the server's count), else your tier and rating;
   none when you watch or the page has no ranked read of yours */
export type Shown = { placement: { played: number; of: number } } | { rating: number; tier: string; settling: boolean };
/* (tier: null while the rating settles, the ranked tiers: shared/rankedTiers.ts shownTier) */
type IntroFoot = { k: 'placement'; n: number; of: number } | { k: 'rated'; tier: string | null; rating: number } | null;
export function introFoot(o: { playing: boolean; shown: Shown | null | undefined }): IntroFoot {
  if (!o.playing || !o.shown) return null;
  if ('placement' in o.shown) return { k: 'placement', n: Math.min(o.shown.placement.of, o.shown.placement.played + 1), of: o.shown.placement.of };
  return { k: 'rated', tier: shownTier(o.shown), rating: o.shown.rating };
}
export const footTier = (s: Shown | null | undefined) => (s && 'tier' in s ? shownTier(s) : null);

/* which card the countdown has: the intro (ranked, or a casual mode in INTRO_CASUAL), the casual matchup, or none (and
   none outside the countdown; when in it, muVisible) */
type IntroKind = 'intro' | 'lineup' | null;
export function introKind(o: { ranked: boolean; mode?: string; phase?: string }): IntroKind {
  if (o.phase !== 'countdown') return null;
  const intro = o.ranked || (!!o.mode && INTRO_CASUAL.includes(o.mode));
  return intro ? 'intro' : lineupShows(o.mode, o.phase) ? 'lineup' : null;
}

/* the mode's name in the header: Capture for the flag modes, Eggball for both Eggball lines, else the room's own label */
/* (kind: the ranked game World formed it for, from this player's line status: a ranked Duel says Duel, though its map
   is a flag map; absent, as before) */
type IntroMode = 'capture' | 'egg' | 'duel' | null;
export const introMode = (mode: string | undefined, kind?: string): IntroMode => (kind === 'duel' ? 'duel' : mode === 'ctf' || mode === 'nf' ? 'capture' : mode === 'egg' || mode === 'egg6' ? 'egg' : null);
