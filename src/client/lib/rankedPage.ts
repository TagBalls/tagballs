/* The ranked page's data (pages/Ranked.tsx, GET /api/ranked/page: server/rankedStore.ts rankedPageOf): what the "you"
   panel says, the last games' rows, the board's pinned row and the numbers "How ranked works" prints. Pure, no
   requests, no words (the page has them); scripts/ranked-page-test.ts checks every case and that each number is the
   rule's own constant, so the page cannot go stale. */
import { DODGE_LOCK_MS, LEAVE_LOCK_MS, RANKED, RANKED_LOBBY, RANKED_LOBBY_LIVE, RANKED_RULES, type RankedFamily } from '../../shared/ranked';
import { TIERS } from '../../shared/ranks';
import { RANKED_BANDS, RANKED_TIERS2_LIVE, RANKED_TOP, type RankedTierId } from '../../shared/rankedTiers';
import { RANKED_GATE } from '../../shared/rankedGate';
import { RANKED_BOT_SEATS, RANKED_FAIR, RANKED_FAIR_LIVE, rankedPool, rankedWindow } from '../../shared/rankedFair';
import type { RkBlock } from './rankedRules';
import type { SeasonChart, SeasonPast } from '../../shared/rankedSeasonLive';
import { placementRec, seasonRec, type Rec } from './rankedRecord';
import { replayFor } from './replayMatch';
import { BOARD_MIN, gamesToPlace } from '../../shared/boardMin';

type Shown = { placement: { played: number; of: number } } | { rating: number; tier: string; settling: boolean };
interface PageView { games: number; wins: number; seasonGames: number; seasonWins: number; ties?: number; seasonTies?: number; shown: Shown }
interface PageGame { id: string; ended: number; result: number; delta: number; side: number; left: boolean; map: string; mapName?: string; score?: [number, number]; game?: number }
interface PageSeason { n: number; name?: string; start: number; end: number }
/* (chart, seasons: the season chart and the finished seasons, sent only with RANKED_SEASON_LIVE: shared/rankedSeasonLive.ts) */
export interface RankedPageData { season: PageSeason; game?: RankedFamily; view?: PageView; graph?: { ended: number; r: number }[]; games?: PageGame[]; place?: number | null; placeOver?: number; chart?: SeasonChart | null; seasons?: SeasonPast[] }

/* What the "you" panel shows. null: still loading who you are or your numbers. */
export type YouState =
  | { k: 'guest' }
  /* (an account too new, or too few games as World last said: the line and its action; the board stays below) */
  | { k: 'blocked'; block: Exclude<RkBlock, { k: 'guest' }> }
  | { k: 'none' }
  | { k: 'placement'; played: number; of: number; rec: Rec }
  | { k: 'placed'; rating: number; tier: RankedTierId; settling: boolean; rec: Rec; place: number | null; placeOver: number | null; toPlace: number; toPlaceSeason: boolean; graph: { ended: number; r: number }[] };
export function youState(me: { created: number } | null | undefined, block: RkBlock | null, d: RankedPageData | null): YouState | null {
  if (me === undefined) return null;
  if (!me || block?.k === 'guest') return { k: 'guest' };
  if (block) return { k: 'blocked', block };
  const v = d?.view;
  if (!v) return null;
  if (v.games < 1) return { k: 'none' };
  const sh = v.shown;
  if ('placement' in sh) return { k: 'placement', played: sh.placement.played, of: sh.placement.of, rec: placementRec(v) ?? seasonRec(v) };
  /* (toPlace: ranked games of this game still to play before the board takes you (shared/boardMin.ts): whichever of its
     two counts is further away, games in all or this season's; toPlaceSeason: this season's is, so the line says so) */
  const all = gamesToPlace(v.games, BOARD_MIN.ranked), now = gamesToPlace(v.seasonGames, BOARD_MIN.rankedSeason);
  return { k: 'placed', rating: sh.rating, tier: sh.tier as RankedTierId, settling: sh.settling, rec: seasonRec(v), place: d?.place ?? null, placeOver: d?.place == null && d?.placeOver ? d.placeOver : null, toPlace: Math.max(all, now), toPlaceSeason: now > all, graph: (d?.graph ?? []).filter((p) => Number.isFinite(p.r)) };
}

/* the season line beside the title: whole days left (0 on its last day) and when it ends */
export function seasonLeft(s: PageSeason, now: number): { days: number; end: number } {
  return { days: Math.max(0, Math.floor((s.end - now) / 864e5)), end: s.end };
}

/* a last game's row: how it went (a leaver's game is a loss, said as left), the score from your side, the rating change
   (only once your rating shows: in placement no number moves on the page), the map's name and this browser's replay */
type GameResult = 'win' | 'loss' | 'tie' | 'left';
/* (game: the match page's id, /m/<game>, when World knows the match's saved game) */
export interface GameRow { id: string; ended: number; result: GameResult; score: [number, number] | null; delta: number | null; map: string; replay?: string; game?: number }
export function gameRows(games: readonly PageGame[], placed: boolean, mapName: (id: string) => string | null, replays: readonly { id: string; mapId: string; date: number; ticks: number }[] = []): GameRow[] {
  return games.map((g) => ({
    id: g.id,
    ended: g.ended,
    result: g.left ? 'left' : g.result > 0 ? 'win' : g.result < 0 ? 'loss' : 'tie',
    score: g.score && g.score.every((x) => Number.isFinite(x)) ? g.score : null,
    delta: placed ? Math.round(g.delta) : null,
    map: g.mapName || mapName(g.map) || g.map,
    ...(Number.isInteger(g.game) && g.game! > 0 ? { game: g.game } : {}),
    ...((): { replay?: string } => {
      const r = replayFor({ mapId: g.map, at: g.ended }, replays);
      return r ? { replay: r } : {};
    })(),
  }));
}

/* The board's pinned row: yours, under the page, when you are on this season's board but not on the page shown. A
   finished season's frozen board pins nothing (your final place is on your profile). */
/* (games, wins: this season's, as the board's win percent; all: ranked games of that game in all, the board's Games
   column: rankedLine.ts board) */
export interface PinRow { place: number; id: number; name: string; shown: string; rating: number; tier: string; games: number; wins: number; all?: number }
export function pinRow(me: { id: number; name: string; displayName?: string | null } | null | undefined, y: YouState | null, v: PageView | undefined): PinRow | null {
  if (!me || !v || y?.k !== 'placed' || y.place === null) return null;
  return { place: y.place, id: me.id, name: me.name, shown: me.displayName || me.name, rating: y.rating, tier: y.tier, games: v.seasonGames, wins: v.seasonWins, all: v.games };
}
export const pinShown = (rows: readonly { id: number }[], frozen: boolean, pin: PinRow | null | undefined): PinRow | null =>
  !pin || frozen || rows.some((r) => r.id === pin.id) ? null : pin;

/* The numbers "How ranked works" prints, each from the rule itself (shared/ranked.ts, shared/ranks.ts tiers, the
   account rule shared/rankedGate.ts). */
export function howNums() {
  return {
    /* (the pre-game lobby on: its Join time, and lobby: its words) */
    readyS: (RANKED_LOBBY_LIVE ? RANKED_LOBBY.ms : RANKED.readyMs) / 1000,
    lobby: RANKED_LOBBY_LIVE,
    accountDays: Math.round(RANKED_GATE.minAccountMs / 864e5),
    minGames: RANKED_GATE.minGames,
    minutes: RANKED_RULES.capture.minutes,
    caps: RANKED_RULES.capture.caps,
    placement: RANKED.placement,
    seasonPlacement: RANKED.seasonPlacement,
    start: RANKED.start,
    /* (a season starts at start + (lasting - start) * seasonCarry: this share of the way back to the start) */
    back: 1 - RANKED.seasonCarry,
    leaveMin: LEAVE_LOCK_MS.map((ms) => ms / 60_000),
    dodgeMin: DODGE_LOCK_MS.map((ms) => ms / 60_000),
    boardDays: Math.round(RANKED.boardIdleMs / 864e5),
    /* (the board's games: in all and this season, shared/boardMin.ts) */
    boardAll: BOARD_MIN.ranked,
    boardSeason: BOARD_MIN.rankedSeason,
    sameWins: RANKED.pairWinsPerDay,
    /* fair matches (shared/rankedFair.ts): on, with bot seats; the bot wait, the window at first, when it opens and the
       line size it needs; the season's pool (map ids: the page names them) */
    fair: RANKED_FAIR_LIVE,
    botSeats: RANKED_BOT_SEATS,
    side: RANKED_FAIR.minSide,
    botWaitS: RANKED_FAIR.botAfterMs / 1000,
    window: rankedWindow(0),
    openMin: RANKED_FAIR.openMs / 60_000,
    few: RANKED_FAIR.few,
    pool: (season: number) => rankedPool(season).maps.map((m) => m.id),
  };
}

/* The tiers as one scale: each tier's rating range (the lowest open below, the highest open above) and its share of
   the drawn width; the two open ends are drawn as wide as the narrowest closed tier. `at` places a rating on it (0..1).
   The ranked tiers (RANKED_TIERS2_LIVE, shared/rankedTiers.ts): Bronze to Diamond by rating as above, Diamond open
   above; then Contender, Challenger and Champion, each as wide as the narrowest band, with `top` (the board's top share
   that holds it, in percent, the tiers above counted in) and `min` its floor; `at` puts a top tier's holder in the
   middle of its own part and anyone else inside the bands. */
/* (top: percent of the board, a top tier only) */
interface ScaleTier { id: RankedTierId; name: string; color: string; min: number | null; max: number | null; w: number; top?: number }
export function tierScale(): { tiers: ScaleTier[]; at: (r: number, tier?: string) => number } {
  if (RANKED_TIERS2_LIVE) return rankedScale();
  const closed = TIERS.slice(1, -1).map((t, i) => TIERS[i + 2].min - t.min);
  const end = Math.min(...closed);
  const lo = TIERS[1].min - end, hi = TIERS[TIERS.length - 1].min + end;
  const tiers = TIERS.map((t, i) => {
    const min = i === 0 ? null : t.min;
    const max = i === TIERS.length - 1 ? null : TIERS[i + 1].min - 1;
    const from = min ?? lo, to = max === null ? hi : max + 1;
    return { id: t.id, name: t.name, color: t.color, min, max, w: (to - from) / (hi - lo) };
  });
  return { tiers, at: (r: number) => Math.max(0, Math.min(1, (r - lo) / (hi - lo))) };
}

function rankedScale(): { tiers: ScaleTier[]; at: (r: number, tier?: string) => number } {
  const B = RANKED_BANDS;
  const end = Math.min(...B.slice(1, -1).map((t, i) => B[i + 2].min - t.min));
  /* (drawn units: rating points over the bands, then one `end` for each top tier) */
  const lo = B[1].min - end, bandHi = B[B.length - 1].min + end, hi = bandHi + RANKED_TOP.length * end;
  const bands = B.map((t, i): ScaleTier => {
    const min = i === 0 ? null : t.min, max = i === B.length - 1 ? null : B[i + 1].min - 1;
    const from = min ?? lo, to = max === null ? bandHi : max + 1;
    return { id: t.id, name: t.name, color: t.color, min, max, w: (to - from) / (hi - lo) };
  });
  /* (each top tier's share with those above it: Contender 7, Challenger 3, Champion 1) */
  const top = RANKED_TOP.map((t, i): ScaleTier => ({ id: t.id, name: t.name, color: t.color, min: t.min, max: null, w: end / (hi - lo), top: Math.round(RANKED_TOP.slice(i).reduce((a, x) => a + x.share!, 0) * 100) }));
  const unit = (v: number) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  return {
    tiers: [...bands, ...top],
    at: (r, tier) => {
      const k = RANKED_TOP.findIndex((t) => t.id === tier);
      return k >= 0 ? unit(bandHi + (k + 0.5) * end) : unit(Math.min(r, bandHi - 1));
    },
  };
}
