/* The matchup before a ranked game and the ranked block on its match page.
   Every number comes from stored rows on the server: ratings, results, the stakes (rankedStore.ts rankedStakesFor,
   the record's own maths) and the edge. Nothing a page sends is read but the room's code and the game's id.

   Matchup (GET /api/ranked/match?room=<code>, rankedLine.ts): worked out once when a match's room is made and again
   when its seats change (a substitute, a bot's seat taken), kept on the group (memory and ranked_line_state). Served
   only to the people playing in it, once the room's own report says its game has started (the start countdown, play
   or overtime) and the asker is in the room now, until it is recorded; 403 otherwise, the same answer as for someone
   not in it. Having been in the room is not enough (come in, leave, wait for the others: still refused), and the room
   starts only with everyone in at once or at the deadline, after which leaving is a loss: nobody learns who they play
   or what it is worth while staying away is free. Each sees everyone's row and only their own stakes.
   Numbers (the stakes and the edge) only where they equal what the record will apply:
   - worked out at both ends of the span checked: from now (the pending record is written at the same time) to
     RANKED_PENDING_MS, 3 hours, later. A person whose stakes differ between the two (a 7-day idle step, a cap's 24 h
     window passing, or someone else's idle step moving the pooled RD) shows none, and the edge only when it is the
     same; the same at both ends means the same all through, as the season, idle steps and cap windows only step one
     way. Equal, they are the stakes at the game's expected end. A record is rated whenever it comes (an overtime has no
     time limit), so a game recorded more than 3 hours after its matchup was worked out can differ: none ever has.
   - a season ending in that time: no stakes and no edge for anyone (the record rates in the new season);
   - the seats not settled (rankedLine.ts steady): someone not yet come (a substitute is sought at the deadline), a
     substitute wanted or offered, a bot's seat a person can still take, or someone with no rating yet in this game
     whose seed from the old Elo can still move (rankedStore.ts seedCanMove: a casual game they left has not sent its
     record, casualLeft.ts): none for anyone, as a seat change moves every side's average. Once settled (the record
     came), a later read works it out again and has them.
   Not foreseeable, so not covered: a substitute for someone the room calls idle during the game, and the room's AFK
   rule (no gain), both known only after kickoff. scripts/ranked-stakes-test.ts proves every number shown equals the
   change applied, the reviews' drift cases included.
   Who sees what follows the profile's rules: a hidden profile (under 13, leaving: privacy.ts profileHidden) shows no
   rating, tier or form to anyone else, as its ranked tile is refused; a player whose activity is not shown to this
   viewer (profileDays.ts daysShown: under 13, "Show my activity" off, or they block the viewer) shows form only from
   games before today (UTC), as the profile's ranked results do. Names are not sent: rows carry the account name the
   room's roster already has (PlayerInfo.user), so the page puts each on its row.
   Cost: when formed or a seat changes, twice (both ends) two key reads a seat (ratings) and two for the caps, and one
   indexed read of the last 5 results; a read of the matchup: one read of the people's accounts, one blocks key read
   per other person (daysShown), rarely one indexed read for a hidden form, a key read a person (seed check) and one
   more for each with no rating yet in this game, and the room's report from memory.

   Match page block (GET /api/match/<id>, matchStats.ts): the game's ranked match by its id (ranked_matches.game_id),
   an older one by the unique pairing (rankedStore.ts matchOfGame), then the match's rows by its key. Public, as
   ratings are on the board and profiles, with the same hidden-profile rule; kept with the match page's own cache. The
   signed-in player's own line ("Expected 42% to win. Won: +14.") and any cap are added per request, never cached or shown to
   anyone else. */
import type { Db, Sql, UserRow } from './db';
import type { RankedFamily, RankedShown } from '../shared/ranked';
import { tierFor } from '../shared/ranks';
import { rankedRuleOf, rankedTierBefore, type RankedTierId } from '../shared/rankedTiers';
import type { MatchupAnswer, MatchupRow, MineStakes, RankedBlock, RankedBlockPerson, RankedMineLine } from '../shared/rankedMatch';
import { asOfDay } from '../shared/profileDays';
import { profileHidden } from './privacy';
import { daysShown } from './profileDays';
import { matchOfGame, rankedStakesFor, type RankedExpect } from './rankedStore';
import { IN_JSON, jsonList } from './sqlChunks';

/* one person in a formed match, as kept on the group (u: account id, never sent; nl: a loss costs nothing, a
   substitute; open: their stakes differ across the time the record can land, so none are shown) */
interface MuRow { u: number; side: 1 | 2; shown: RankedShown; form: number[]; came?: 1; bot?: 1; nl?: 1; open?: 1; win: number; loss: number; tie: number; cap: number }
/* (edge: null when it differs across that time; season: a season ends in it; seed: worked out while someone's seed
   could still move, rankedLine.ts works it out again once it cannot) */
export interface Matchup { at: number; edge: [number, number] | null; rows: MuRow[]; season?: 1; seed?: 1 }

const FORM_N = 5;
const formOf = (sql: Sql, u: number, family: RankedFamily, before?: number) =>
  sql.all<{ result: number }>(
    `SELECT p.result FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ?${before ? ' AND p.ended < ?' : ''} AND m.family = ? ORDER BY p.ended DESC LIMIT ?`,
    ...(before ? [u, before, family, FORM_N] : [u, family, FORM_N])).map((x) => x.result);

/* the matchup of a match's seats (the pending row's, in its order) for a record landing between `at` and `last`; the
   people only (taken off: left out). seed: someone's seed could still move (rankedLine.ts seedOpen) */
const sameStake = (a: { win: number; loss: number; tie: number }, b: { win: number; loss: number; tie: number }) => Object.is(a.win, b.win) && Object.is(a.loss, b.loss) && Object.is(a.tie, b.tie);
export function matchupOf(db: Db, family: RankedFamily, seats: RankedExpect['seats'], at: number, last: number, seed = false): Matchup {
  const a = rankedStakesFor(db, family, seats, at);
  const b = last > at ? rankedStakesFor(db, family, seats, last, at) : a;
  const rows = a.rows.flatMap((x, i): MuRow[] => {
    if (x.seat.out) return [];
    const y = b.rows[i];
    return [{
      u: x.seat.userId, side: x.seat.side, shown: x.shown, form: formOf(db.sql, x.seat.userId, family),
      ...(x.seat.sub || x.seat.bot ? { came: 1 as const } : {}), ...(x.seat.bot ? { bot: 1 as const } : {}), ...(x.seat.sub ? { nl: 1 as const } : {}),
      ...(sameStake(x.stake, y.stake) ? {} : { open: 1 as const }), win: y.stake.win, loss: y.stake.loss, tie: y.stake.tie, cap: y.cap,
    }];
  });
  const edge = Object.is(a.edge[0], b.edge[0]) && Object.is(a.edge[1], b.edge[1]) ? b.edge : null;
  return { at, edge, rows, ...(a.season !== b.season ? { season: 1 as const } : {}), ...(seed ? { seed: 1 as const } : {}) };
}

const mineOf = (r: MuRow): MineStakes => {
  if ('placement' in r.shown) return { placement: true };
  /* (a person in a bot's seat: the room decides at the end whether a loss counts) */
  if (r.bot) return { late: true };
  /* (a capped substitute: no gain on a win, and a loss costs nothing: both said) */
  return { win: Math.round(r.win), loss: Math.round(r.loss), tie: Math.round(r.tie), ...(r.cap > 0 ? { capped: r.cap } : r.cap === -1 ? { capped: 'net' as const } : {}), ...(r.cap === -2 || r.nl ? { covered: true as const } : {}) };
};

/* each side's expected chance in whole percent */
const pct = (e: [number, number]): [number, number] => [Math.round(e[0] * 100), Math.round(e[1] * 100)];

/* the matchup as `viewer` may see it (they are in the match and in its room: the caller checks); steady: the seats are
   settled (rankedLine.ts steady), else no stakes or edge for anyone */
export function matchupFor(db: Db, mu: Matchup, viewer: UserRow, family: RankedFamily, now = Date.now(), steady = true): MatchupAnswer {
  const sql = db.sql;
  const names = accountsOf(sql, mu.rows.map((r) => r.u));
  const rows = mu.rows.flatMap((r): MatchupRow[] => {
    const acc = names.get(r.u);
    if (!acc) return [];
    const base = { user: acc.name, side: r.side, ...(r.came ? { came: 1 } : {}) };
    if (r.u === viewer.id) return [{ ...base, you: 1, shown: r.shown, form: r.form }];
    if (profileHidden(acc)) return [{ ...base, hidden: 1 }];
    return [{ ...base, shown: r.shown, form: daysShown(sql, acc, viewer) ? r.form : formOf(sql, r.u, family, asOfDay(now)) }];
  });
  const me = mu.rows.find((r) => r.u === viewer.id);
  const nums = steady && !mu.season && !mu.seed;
  return { game: family, rows, ...(nums && mu.edge ? { edge: pct(mu.edge) } : {}), ...(nums && me && !me.open ? { mine: mineOf(me) } : {}) };
}

/* the accounts of these ids, one read (the rows the privacy rules read) */
function accountsOf(sql: Sql, ids: number[]): Map<number, UserRow> {
  if (!ids.length) return new Map();
  return new Map(sql.all<UserRow>(`SELECT * FROM users WHERE id IN ${IN_JSON}`, jsonList([...new Set(ids)])).map((u) => [u.id, u]));
}

/* ---------- the match page's ranked block ---------- */
type BlockRow = { user_id: number; side: number; result: number; delta: number; left_game: number; came: number; shown: string | null; cap: number };

/* the block for a saved game, or null when it was not a ranked match; `own`: each person's private part (their cap),
   by account id, for the viewer's line only */
type Own = { cap: number; came: number; result: number; delta: number; side: number; placed: boolean };
export function rankedBlockOf(sql: Sql, g: { id: number; map_id: string; ended: number; winner: number; private: number }): { block: RankedBlock; own: Map<number, Own> } | null {
  const id = matchOfGame(sql, g);
  if (!id) return null;
  const m = sql.get<{ family: string; season: number; side: number; e1: number | null; e2: number | null; bots: number | null }>('SELECT family, season, side, e1, e2, bots FROM ranked_matches WHERE id = ?', id);
  if (!m) return null;
  const rows = sql.all<BlockRow>('SELECT user_id, side, result, delta, left_game, came, shown, cap FROM ranked_match_players WHERE match_id = ? ORDER BY side, delta DESC, user_id', id);
  const accs = accountsOf(sql, rows.map((r) => r.user_id));
  const own = new Map<number, Own>();
  const people = rows.flatMap((r): RankedBlockPerson[] => {
    const acc = accs.get(r.user_id);
    if (!acc) return [];
    const base: RankedBlockPerson = { user: acc.name, side: r.side, result: r.result, ...(r.left_game ? { left: 1 as const } : {}), ...(r.came ? { came: 1 as const } : {}) };
    let shown: (RankedShown & { l?: number }) | null = null;
    try {
      shown = r.shown ? (JSON.parse(r.shown) as RankedShown & { l?: number }) : null;
    } catch {
      shown = null;
    }
    own.set(r.user_id, { cap: r.cap, came: r.came, result: r.result, delta: r.delta, side: r.side, placed: !!shown && 'rating' in shown });
    if (profileHidden(acc)) return [{ ...base, hidden: 1 }];
    if (!shown) return [base];
    if ('placement' in shown) return [{ ...base, placement: { n: shown.placement.played, of: shown.placement.of } }];
    const d = Math.round(r.delta);
    const rule = rankedRuleOf(shown);
    if (rule === 2 && shown.settling) return [{ ...base, before: shown.rating - d, delta: d }];
    /* (placed: this game ended their placement, so they had no tier before it) */
    if ((shown as { placed?: number }).placed) return [{ ...base, before: shown.rating - d, delta: d, tier: shown.tier, placed: 1 }];
    return [{ ...base, before: shown.rating - d, delta: d, tier: shown.tier, tierBefore: tierAt(rule, shown.tier, shown.rating - d) }];
  });
  const block: RankedBlock = { match: id, game: m.family as RankedFamily, size: m.side + (m.bots ?? 0), ...(m.bots ? { bots: m.bots } : {}), season: m.season, ...(m.e1 !== null && m.e2 !== null ? { edge: pct([m.e1, m.e2]) } : {}), people };
  return { block, own };
}

/* the signed-in player's own line under the block: their side's expected chance, the result and change, and why a
   change was held (their own cap only) */
export function rankedMine(b: RankedBlock, own: Own | undefined): RankedMineLine | undefined {
  if (!own) return undefined;
  return { result: own.result, ...(b.edge ? { exp: b.edge[own.side - 1] } : {}), ...(own.placed ? { delta: Math.round(own.delta) } : {}), ...heldWhy(own.cap, own.came, own.result, own.delta) };
}

/* why a change was held, for its own player only: no gain on a win (the cap column: a count, or -1 the network's), or
   a loss that cost nothing (-2: came in late; a capped substitute keeps the cap in the column, so came and no change) */
export function heldWhy(cap: number, came: number, result: number, delta: number): { capped?: number | 'net'; covered?: true } {
  if (result > 0 && cap > 0) return { capped: cap };
  if (result > 0 && cap === -1) return { capped: 'net' };
  if (result < 0 && (cap === -2 || (came > 0 && delta === 0))) return { covered: true };
  return {};
}

/* the tier before a game, from the rating before it, by the rule its row was stored under (the ranked tiers: never above
   the tier after unless the rating before held it by the bands and floors, so "Promoted to Contender" is never said of
   someone who could have been one; the shared six: their band) */
const tierAt = (rule: 1 | 2, after: RankedTierId, r: number) => (rule === 2 ? rankedTierBefore(after, r) : tierFor(r).id);
