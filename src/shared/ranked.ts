/* Ranked: the queue's rules and the rating's numbers, shared by World and the page. Off until
   RANKED_LIVE: nothing reads or writes the ranked tables while it is false (server/rankedStore.ts). */
import { JOINER2_ON } from './joinerLive';
import { tierFor } from './ranks';
import { RANKED_TIERS2_LIVE, rankedTierFor, type RankedCuts, type RankedTierId } from './rankedTiers';

export const RANKED_LIVE: boolean = (globalThis as { __TB_RANKED?: boolean }).__TB_RANKED ?? true;

export const RANKED_READY_MS = 20_000;

export const RANKED_CARRY = { ms: 180_000, cancelMs: 3000, seenMs: 10_000 };
/* the carry rule, pure: a press (acc, World's clock) at most RANKED_CARRY.ms ago and the page heard from within seenMs */
export const carries = (acc: number | undefined, seen: number, now: number): boolean => acc !== undefined && acc <= now && now - acc <= RANKED_CARRY.ms && now - seen <= RANKED_CARRY.seenMs;

export type RankedFamily = 'capture' | 'egg' | 'duel';
export const RANKED_FAMILIES: readonly RankedFamily[] = ['capture', 'egg', 'duel'];
export const isRankedFamily = (x: unknown): x is RankedFamily => x === 'capture' || x === 'egg' || x === 'duel';
/* a line of ranked games as the page sends it (POST /api/ranked/join `games`, "capture,duel"): the known ones in `on`,
   in that order, each once; none known: null (Capture, as a page that sends none) */
export function parseRankedGames(x: unknown, on: readonly RankedFamily[]): RankedFamily[] | null {
  if (typeof x !== 'string' || x.length > 40) return null;
  const want = new Set(x.split(','));
  const g = on.filter((f) => want.has(f));
  return g.length ? g : null;
}

export const RANKED = {
  /* Glicko-2: start, the system constant, the RD a new rating has and the RD time away can reach */
  start: 1000,
  startRd: 350,
  startVol: 0.06,
  tau: 0.5,
  /* a player with SEED_MIN_GAMES rated Capture games of the old Elo starts from it with this RD */
  seededRd: 150,
  seedMinGames: 10,
  /* one rating period of time away: the RD grows by one step per idle week */
  idleMs: 7 * 864e5,
  /* games with no number shown: a new rating, and each season */
  placement: 10,
  seasonPlacement: 5,
  /* a season starts halfway back to `start` from the lasting rating; the lasting RD is at least this then */
  seasonCarry: 0.5,
  seasonRd: 150,
  /* on the board only with RD under this */
  boardRd: 150,
  readyMs: RANKED_READY_MS,
  /* a seat offered in a game under way (a substitute's or a bot's): kept short, the room holds the seat 30 s */
  offerMs: 15_000,
  backToBack: JOINER2_ON ? 1 : 3,
  restMs: 20_000,
  gatherMs: 10_000,
  gatherCapMs: 20_000,
  oneVOneMs: 20_000,
  botsAt2v2: 1,
  botSeatUntilMs: 6 * 60_000,
  /* a person who takes a bot's seat at most this many seconds into the game is rated as normal; later, a win counts
     and a loss costs nothing (half the time limit) */
  botSeatFullS: (8 * 60) / 2,
  /* a ring of accounts on one network: after this many wins in a day over opponents from one network, a win over that
     network gains nothing (the same-pair cap, widened to the network) */
  netWinsPerDay: 3,
  /* off the board after this long without a ranked game; back on with the next one */
  boardIdleMs: 14 * 864e5,
  pingMs: 120,
  pingOpenMs: 180,
  openAfterMs: 60_000,
  /* back to back: another split within this many points is taken over the same split twice in a row */
  splitNear: 50,
  /* the line is checked this often from the poll path (and when a member turns free); a member not heard from in
     goneMs is out of line */
  tickMs: 5000,
  goneMs: 45_000,
  /* a formed match's people have this long to come into its room (the room plays with who came, or calls it off) */
  arriveMs: 60_000,
  /* a formed match with no result after this long is given up (its people go back to the line) */
  matchMaxMs: 40 * 60_000,
  /* room making failed (servers busy): the line waits this long before forming again */
  busyMs: 30_000,
  /* win trading at low population: after this many wins over the same person in a day, a win over them gains nothing */
  pairWinsPerDay: 3,
  summaryMs: 5000,
  activeMs: 10 * 60_000,
  waitWindowMs: 15 * 60_000,
  waitSamples: 3,
  /* the time limit and caps of a ranked game (the scrim defaults) */
  minutes: 8,
  caps: 3,
  lead: 5,
};

export const RANKED_LOBBY_LIVE: boolean = (globalThis as { __TB_RANKED_LOBBY?: boolean }).__TB_RANKED_LOBBY ?? true;
export const RANKED_TEAMCHAT_LIVE: boolean = (globalThis as { __TB_RANKED_TEAMCHAT?: boolean }).__TB_RANKED_TEAMCHAT ?? true;
export const RANKED_LOBBY = { ms: RANKED_READY_MS, nextMs: 15_000, goMs: 3000, maps: 3, chatKeep: 30, chatMax: 140, pollMs: 1000 };
/* the quick chat lines a lobby offers (shared/quickChat.ts ids; team lines go to your team only) */
export const LOBBY_QUICK = ['glhf', 'nice', 'thanks', 'sorry', 'noprob', 'wow', 'defending', 'goingin'] as const;
/* one seat as a lobby member sees it: a person's name once they joined (and always your own), a bot's seat */
export interface LobbySeat { in: boolean; name?: string; me?: true; bot?: true }
/* a chat line: text (13+ only, never sent to an under-13 account) or a quick chat id */
/* (user: the sender's account name, so the page hides a line from someone the viewer blocks or ignores at once) */
export interface LobbyLine { id: number; name: string; user?: string; side: 1 | 2; text?: string; q?: string; me?: true }
/* (vote: yours; pick: the map the vote chose, once it closed (the room is being made; counts frozen); go: when the
   game goes, World's clock, once everyone joined and voted; kid: quick chat only; of: the lobby's length in ms) */
/* (the ranked pull, shared/rankedBreak.ts: ot, the names of members in a Casual game's overtime; auto, World counted
   you as joined from your Casual game, so Not now is still yours to press) */
export interface RankedLobby { maps: { id: string; name: string; n: number; flag?: 'ctf' | 'nf' }[]; vote?: string; pick?: string; teams: [LobbySeat[], LobbySeat[]]; you: 1 | 2; chat: LobbyLine[]; go?: number; kid?: true; of: number; ot?: string[]; auto?: true }

/* people per side for `n` free people in one region: 4 v 4 at 8, down to 1 v 1 at 2; 0: no match */
const matchSide = (n: number): number => (n >= 8 ? 4 : n >= 6 ? 3 : n >= 4 ? 2 : n >= 2 ? 1 : 0);
/* people per side of a team game (2 v 2 and up) for `n` people who accept team games; 0 under 4 */
export const teamSide = (n: number): number => (n >= 4 ? matchSide(n) : 0);

export type RankedSizes = 'team' | 'one' | 'both';
export const parseRankedSizes = (x: unknown): RankedSizes | null => (x === 'team' || x === 'one' || x === 'both' ? x : null);
export const takesTeam = (s: RankedSizes | undefined) => s !== 'one';
export const takesOne = (s: RankedSizes | undefined) => s === 'one' || s === 'both';
/* the choice from its two switches (team games, 1 v 1); both off is not a choice: team games */
export const rankedSizesOf = (team: boolean, one: boolean): RankedSizes => (one ? (team ? 'both' : 'one') : 'team');

/* What the matcher (shared/rankedForm.ts) would make for a viewer who accepts `sizes`, from the people who can be
   matched in one region (one per network, none on a break): `p` who accept team games, `d` who accept a 1 v 1 (people
   who take both count in each; default every one of `p`). size, the match it forms now, per side as played (a 2 v 2 in
   a region with ranked bots is a 3 v 3, RANKED.botsAt2v2); next, the next bigger one the viewer accepts (0: none, 4 v 4
   is the most) and more, the people it still needs. Team games only: a 1 v 1 is never said. 1 v 1 only: the 1 v 1 or
   how many it needs. Both: the team numbers once a team game can form; else a 1 v 1 forming says what the 2 v 2 needs,
   and with neither, whichever needs fewer (a tie: the team game). The gather windows only wait for the bigger match: no
   time changes the numbers. */
/* (fill, of: fair matches' words, shared/rankedFair.ts FairNext) */
interface RankedNext { size: number; next: number; more: number; fill?: number; of?: number }
export function rankedNext(p: number, bots: boolean, sizes: RankedSizes, d = p): RankedNext {
  const played = (side: number) => (side === 2 && bots ? side + RANKED.botsAt2v2 : side);
  const team = (n: number) => played(teamSide(n));
  const bigger = (size: number) => {
    for (const at of [4, 6, 8]) if (at > p && team(at) > size) return { next: team(at), more: at - p };
    return { next: 0, more: 0 };
  };
  if (sizes === 'one') return d >= 2 ? { size: 1, next: 0, more: 0 } : { size: 0, next: 1, more: 2 - d };
  const size = team(p);
  if (size || sizes === 'team') return { size, ...bigger(size) };
  if (d >= 2) return { size: 1, ...bigger(0) };
  const t = bigger(0);
  return 2 - d < t.more ? { size: 0, next: 1, more: 2 - d } : { size: 0, ...t };
}
/* Eggball: 6 v 6 at 12, down to 2 v 2 at 4 (with a bot a side where the
   servers seat them: 3 v 3, as Capture); no 1 v 1 (a passing game) */
const eggSide = (n: number): number => (n >= 12 ? 6 : n >= 10 ? 5 : n >= 8 ? 4 : n >= 6 ? 3 : n >= 4 ? 2 : 0);
/* Each ranked game's fixed rules (the room's settings, nobody changes them) and its size rule: `side` people a side for
   n free people in one region, `least` people a match needs, `max` the biggest side (short of it a gather window waits
   for more), `bots` whether a 2 v 2 gets a bot a side (RANKED.botsAt2v2), `subs` whether a seat left idle or empty is
   offered to the line. Capture: RANKED.minutes and caps, matchSide (unchanged). Eggball: the Eggball lines' 6 minutes
   in two halves with added time and overtime (no cap limit: server-rs base.rs line "egg6"). Duel: the Duel line's
   3 minutes and 3 caps (shared/maps DUEL_RULES), 1 v 1 always, no bots, no substitutes (a side empty a minute
   forfeits: server-rs rankedmatch.rs, FEATS ranked-modes). */
/* (sizes: the player's Match sizes apply, team games and a 1 v 1 formed apart: Capture only; Duel is 1 v 1 by nature,
   Eggball 2 v 2 and up) */
export interface RankedRule { minutes: number; caps: number; side: (n: number) => number; least: number; max: number; bots: boolean; subs: boolean; sizes?: boolean }
export const RANKED_RULES: Record<RankedFamily, RankedRule> = {
  capture: { get minutes() { return RANKED.minutes; }, get caps() { return RANKED.caps; }, side: matchSide, least: 2, max: 4, bots: true, subs: true, sizes: true },
  egg: { minutes: 6, caps: 0, side: eggSide, least: 4, max: 6, bots: true, subs: true },
  duel: { minutes: 3, caps: 3, side: (n) => (n >= 2 ? 1 : 0), least: 2, max: 1, bots: false, subs: false },
};
export const RANKED_GAME_NAME: Record<RankedFamily, string> = { capture: 'Capture the flag', egg: 'Eggball', duel: 'Duel' };
/* rankedNext by another game's size rule (Eggball's and Duel's summaries): the same numbers, the next bigger match
   up to that game's biggest side; a 2 v 2 with a bot a side only in a game that seats bots */
export function rankedNextOf(p: number, bots: boolean, rule: Pick<RankedRule, 'side' | 'max' | 'bots'>): { size: number; next: number; more: number } {
  const played = (side: number) => (side === 2 && bots && rule.bots ? side + RANKED.botsAt2v2 : side);
  const size = played(rule.side(p));
  for (let at = p + 1; at <= 2 * rule.max; at++) if (played(rule.side(at)) > size) return { size, next: played(rule.side(at)), more: at - p };
  return { size, next: 0, more: 0 };
}

/* Out of line after a missed ready check (nth inside the last hour, 1-based) or a ranked leave (nth inside a day). */
export const DODGE_LOCK_MS = [60_000, 5 * 60_000, 15 * 60_000];
export const LEAVE_LOCK_MS = [5 * 60_000, 15 * 60_000, 30 * 60_000];
export const lockFor = (ladder: readonly number[], nth: number) => (nth <= 0 ? 0 : ladder[Math.min(nth, ladder.length) - 1]);

export type RankedState = 'free' | 'end' | 'playing';
export const isRankedState = (x: unknown): x is RankedState => x === 'free' || x === 'end' || x === 'playing';
/* why someone is out of line: missed or turned down a ready check, left a ranked game */
export type RankedWhy = 'dodge' | 'left';
/* a line note, shown once: a ready check fell through and you are first again; World restarted during your check;
   servers were busy; your 3 games together are done; someone left your match; someone did not join the lobby */
export type RankedNote = 'back' | 'restart' | 'busy' | 'done' | 'left' | 'nojoin';
export type RankedStatus =
  | { s: 'out'; lock?: number; why?: RankedWhy }
  /* (rest: ms left of the break after a ranked game, counted from this answer: World's time, never the page's clock) */
  /* (sz: the match sizes World holds for you, Match sizes; absent from an older World: team games) */
  /* (g: the ranked games this player waits for, only when not Capture alone) */
  /* (hold: the ranked queue, shared/rankedQueue.ts: a match for you is held for a ranked game about to end, for closer
     teams, until then at the latest (World's clock); absent when off or not held) */
  | { s: 'line'; n: number; at: number; wide?: true; note?: RankedNote; alone?: true; rest?: number; sz?: RankedSizes; g?: RankedFamily[]; hold?: number }
  /* (kind: the ranked game, only when not Capture; bots: bot seats a side, so a 2 v 2 with 1 plays 3 v 3; flag: a flag
     map's kind; both absent from an older World) */
  /* (lobby: the pre-game lobby, RANKED_LOBBY_LIVE; absent: a plain ready check) */
  /* (carry: RANKED_CARRY_LIVE, your Ready from the match before counted for this one: until then (World's clock) you
     may still back out with no lock; absent when not carried or the window is over) */
  | { s: 'check'; id: string; ends: number; side: number; map: string; ready: number; of: number; me: boolean; game: number; at?: number; made?: number; kind?: RankedFamily; bots?: number; flag?: 'ctf' | 'nf'; lobby?: RankedLobby; rq?: { rep: number; nu?: true }; carry?: number }
  /* (rq: the ranked queue, shared/rankedQueue.ts: rep, seats refilled from the line so far; nu, you were invited into a
     seat someone did not take, with your own time to accept (ends); absent when off) */
  /* (join: someone on your side is coming in, a substitute or a person for a bot's seat) */
  /* (the ranked pull, shared/rankedBreak.ts: pull, you are moving from a Casual game: a sub is on the way (sub) or being
     looked for (look); wait, others still on their way from one: name, seconds since the go, overtime) */
  | { s: 'play'; room: string; side: 1 | 2; game: number; join?: true; kind?: RankedFamily; pull?: { sub?: true; look?: true }; wait?: { name: string; s: number; ot?: true }[] }
  /* a seat in a ranked game under way, offered for RANKED.readyMs (POST /api/ranked/ready or /decline with its id):
     a win counts, a loss costs nothing. bot: a bot's seat in a 2 v 2, offered to two at once (one a side): both say
     yes or neither joins; rated as normal when taken in the first half (RANKED.botSeatFullS) */
  | { s: 'sub'; id: string; room: string; side: 1 | 2; ends: number; game: number; bot?: true; kind?: RankedFamily };

export type RankedNeed = { k: 'age'; ms: number } | { k: 'games'; n: number };
/* (fair matches: fill, the seconds until bot seats may fill a team game short of 8, 0 once they may, size 0 till then;
   of, people only: the people a 4 v 4 needs; both absent from an older World) */
export interface RankedSummary { state: 'active' | 'quiet'; wait?: number; need: number; n?: number; size?: number; next?: number; more?: number; one?: RankedNext; both?: RankedNext; seat?: true; fill?: number; of?: number }

/* what a player sees of a rating: placement games left (no number), or the rating and its tier */
export type RankedShown = { placement: { played: number; of: number } } | { rating: number; tier: RankedTierId; settling: boolean };
/* (a rating seeded from the old Elo skips the new-rating placement; its season placement still applies) */
/* (cuts: the season board's top-tier cuts, given only for a player on that board, shared/rankedTiers.ts; the ranked
   tiers with RANKED_TIERS2_LIVE, the shared ones without) */
export function rankedShown(o: { r: number; rd: number; games: number; seasonGames: number; seeded?: boolean; cuts?: RankedCuts | null }): RankedShown {
  if (!o.seeded && o.games < RANKED.placement) return { placement: { played: o.games, of: RANKED.placement } };
  if (o.seasonGames < RANKED.seasonPlacement) return { placement: { played: o.seasonGames, of: RANKED.seasonPlacement } };
  return { rating: Math.round(o.r), tier: RANKED_TIERS2_LIVE ? rankedTierFor(o.r, o.cuts) : tierFor(o.r).id, settling: o.rd >= RANKED.boardRd };
}
