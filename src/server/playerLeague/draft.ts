/* Player league tiers, captains, the draft and free agents (LEAGUES-L2, behind PL_TIERS_ON; the rules are
   shared/playerLeagueDraft.ts, the tables store.ts: pl_captains, pl_draft, pl_picks). Called by PlayerLeagues
   (index.ts), which owns the routes, the staff log and the tick.
 - Tiers: a season runs tierCount(sign-ups) tiers (staff may set 1 to 3); the count is fixed when the Major draft opens.
 - Captains: a League manager approves sign-ups who ticked "I can captain", per tier (a Novice captain must be a
   novice). Opening a tier's draft makes one team per captain (a name the captain can change, the captain on it).
 - The draft: state in pl_draft (the order, the clock, auto-picks running, a version) and pl_picks (one row a pick);
   every change is one transaction that checks the version it read, so two requests can never both land a pick, and a
   World restart resumes at the same pick with the same clock (the alarm comes back for the deadline: nextDeadline).
   A pick is a roster row at once (starter while the team has fewer than its size, then sub).
 - Free agents: once a tier's draft is over, the sign-ups nobody picked whose lowest tier is that one; a captain or
   co-captain adds one while the roster has room.
 - Released picks: a League manager removing a player mid-draft releases their pick (kept for its number, off the
   board) and their team picks once more at the end of the round on the clock (shared draftRelease); once the draft is
   over the place is open for a free agent instead.
 - Pages never name accounts hidden from others (privacy.ts profileHidden) or deleted: they are left out of pools and
   free agents and shown as "Deleted player" (id 0) on the board. Nights show only to the season's captains (who
   still have a sign-up, or lead a team) and staff.
 - Only seasons taking sign-ups have a draft that runs: cancel and start close a season's drafts (index.ts), and the
   alarm's reads (nextDeadline, expireDue) join on that, so a dead season can never wake World or hold up another's. */
import type { Db, Sql, UserRow } from '../db';
import type { PlSeasonRow, PlLeagueRow, PlDraftRow, PlPickRow, PlSignupRow, PlTeamRow } from './store';
import { profileHidden } from '../privacy';
import { chunkedAll } from '../sqlChunks';
import { atomic } from '../sqlAtomic';
import { TICK_RATE } from '../../shared/constants';
import { PL, PL_COLORS, nightsList, plTierName, type PlDraftTeam, type PlDraftView, type PlPlayer, type PlPoolRow, type PlSeasonView, type PlSettings, type PlTierView, type PlLeagueView, type PlTeamLite } from '../../shared/playerLeague';
import { PLD, PL_TIER_KEYS, PL_TIER_WORDS, draftExpire, draftPause, draftPick, draftRelease, draftSlots, homeTier, inTier, isAway, isNovice, onClock, poolOf, rosterSize, draftRounds, tierCount, type PlDraftState, type PlEntrant, type PlExtra } from '../../shared/playerLeagueDraft';

/* what the draft needs from PlayerLeagues */
export interface PlCtx {
  db: Db;
  sql: Sql;
  settingsOf(s: PlSeasonRow): PlSettings;
  seasonRow(id: number): PlSeasonRow | null;
  users(ids: number[]): Map<number, UserRow>;
  player(u: UserRow | undefined, id: number): PlPlayer;
  wake(at: number): void;
}

type Entry = PlEntrant & { su: PlSignupRow };

/* ---------- novice ---------- */

/* Competitive minutes: ranked games' play time (game_players.play, in sim ticks: TICK_RATE a second, as records.ts
   writes it and every other reader divides; the newest 200 rated games are plenty to pass 110 minutes) plus league
   games played as a starter of a team (each the season's minutes; forfeits and void games count nothing). Two indexed
   reads (gp_user; pl_roster_user then pl_matches by season). */
export function competitiveMinutes(sql: Sql, userId: number): number {
  let ticks = 0, league = 0;
  try {
    ticks = sql.get<{ s: number | null }>('SELECT SUM(play) s FROM (SELECT play FROM game_players WHERE user_id = ? AND ranked = 1 ORDER BY ended DESC LIMIT 200)', userId)?.s ?? 0;
  } catch {
    ticks = 0;
  }
  try {
    league = sql.get<{ m: number | null }>(
      "SELECT SUM(COALESCE(json_extract(s.settings, '$.minutes'), 10)) m FROM pl_roster r JOIN pl_seasons s ON s.id = r.season JOIN pl_matches m ON m.season = r.season AND (m.a = r.team OR m.b = r.team) JOIN pl_games g ON g.match = m.id WHERE r.user = ? AND r.role = 'starter' AND g.status = 'done' AND g.forfeit IS NULL",
      userId,
    )?.m ?? 0;
  } catch {
    league = 0;
  }
  return Math.floor(ticks / (TICK_RATE * 60)) + league;
}

/* ---------- reads ---------- */

const draftRow = (sql: Sql, season: number, tier: number) => sql.get<PlDraftRow>('SELECT * FROM pl_draft WHERE season = ? AND tier = ?', season, tier) ?? null;
export const draftOpened = (sql: Sql, season: number) => !!sql.get('SELECT 1 x FROM pl_draft WHERE season = ? LIMIT 1', season);

function stateOf(sql: Sql, d: PlDraftRow): PlDraftState {
  const picks = sql.all<PlPickRow>('SELECT * FROM pl_picks WHERE season = ? AND tier = ? AND n IS NOT NULL ORDER BY n', d.season, d.tier);
  let order: number[] = [], misses: Record<number, number> = {}, extra: PlExtra[] = [];
  try {
    order = JSON.parse(d.ord);
    misses = JSON.parse(d.misses);
    extra = JSON.parse(d.extra || '[]');
  } catch {
    /* (written by this file only) */
  }
  return {
    status: d.status as PlDraftState['status'], order, rounds: d.rounds, pickMs: d.pick_ms, deadline: d.deadline, left: d.left_ms, misses, extra,
    picks: picks.map((p) => ({ n: p.n!, team: p.team, user: p.user, auto: !!p.auto, at: p.at, by: p.by, ...(p.gone ? { gone: true } : {}) })),
  };
}

/* the tiers a season runs now: fixed once the Major draft opened (settings.tiers), else staff's choice, else sign-ups */
export function tiersOf(ctx: PlCtx, s: PlSeasonRow): number {
  const set = ctx.settingsOf(s);
  const n = ctx.sql.get<{ n: number }>('SELECT COUNT(*) n FROM pl_signups WHERE season = ? AND held = 0', s.id)?.n ?? 0;
  return tierCount(n, set.tiers);
}

/* ranked Capture rating (once rated), else the casual one; public ranked stats (board_totals) */
function stats(sql: Sql, ids: number[]) {
  const rated = new Map<number, { r: number; games: number }>();
  const board = new Map<number, { games: number; wins: number; captures: number; returns: number; prevent: number }>();
  if (!ids.length) return { rated, board };
  try {
    for (const x of chunkedAll<{ user_id: number; r: number; games: number }>(sql, ids, (q) => `SELECT user_id, r, games FROM ranked_ratings WHERE family = 'capture' AND user_id IN ${q}`)) rated.set(x.user_id, x);
  } catch {
    /* (no ranked tables in a bare test database) */
  }
  try {
    for (const x of chunkedAll<{ user_id: number; games: number; wins: number; captures: number; returns: number; prevent: number }>(sql, ids, (q) => `SELECT user_id, games, wins, captures, returns, prevent FROM board_totals WHERE user_id IN ${q}`)) board.set(x.user_id, x);
  } catch {
    /* (as above) */
  }
  return { rated, board };
}
const shownRating = (u: UserRow | undefined, r: { r: number; games: number } | undefined) => Math.round(r && r.games > 0 ? r.r : u?.rating ?? 1000);

/* every sign-up who can be drafted or added: not held, not banned now, not marked under 13, not hidden from others.
   only: just these accounts (a page asking for a few rows back). A sign-up never counted (cmin -1: from before the
   tiers) is counted once and stored. */
function entries(ctx: PlCtx, s: PlSeasonRow, now: number, only?: readonly number[]): { list: Entry[]; users: Map<number, UserRow> } {
  const su = only
    ? only.length ? chunkedAll<PlSignupRow>(ctx.sql, [...only], (q) => `SELECT * FROM pl_signups WHERE season = ${Number(s.id)} AND held = 0 AND user IN ${q} ORDER BY at, user`) : []
    : ctx.sql.all<PlSignupRow>('SELECT * FROM pl_signups WHERE season = ? AND held = 0 ORDER BY at, user', s.id);
  const users = ctx.users(su.map((x) => x.user));
  const { rated } = stats(ctx.sql, su.map((x) => x.user));
  const list: Entry[] = [];
  for (const x of su) {
    const u = users.get(x.user);
    if (!u || (u.banned_until ?? 0) > now || (u as { age_band?: string | null }).age_band === 'u13' || profileHidden(u)) continue;
    if (x.cmin < 0) {
      x.cmin = competitiveMinutes(ctx.sql, x.user);
      ctx.sql.run('UPDATE pl_signups SET cmin = ? WHERE season = ? AND user = ? AND cmin < 0', x.cmin, s.id, x.user);
    }
    const novice = isNovice(x.cmin);
    list.push({ id: x.user, rating: shownRating(u, rated.get(x.user)), novice, noviceOnly: novice && !!x.novice_only, su: x });
  }
  return { list, users };
}
/* who can't be drafted in `tier` of a season running `tiers`: captains of a running tier, players picked or added (any
   tier). A captain approved for a tier the season no longer runs is a plain player of its lowest tier: out of every
   other tier's pool, in that one's (and its free agents). */
function takenOf(sql: Sql, season: number, tier: number, tiers: number): Set<number> {
  const t = new Set<number>();
  for (const r of sql.all<{ user: number; c: number }>('SELECT user, tier c FROM pl_captains WHERE season = ? UNION ALL SELECT user, -1 c FROM pl_picks WHERE season = ?', season, season)) {
    if (r.c < tiers || tier !== tiers - 1) t.add(r.user);
  }
  return t;
}
function poolNow(ctx: PlCtx, s: PlSeasonRow, tier: number, now: number, only?: readonly number[]) {
  const e = entries(ctx, s, now, only);
  const tiers = tiersOf(ctx, s);
  return { pool: poolOf(e.list, tier, tiers, takenOf(ctx.sql, s.id, tier, tiers)), ...e };
}

/* ---------- writes ---------- */

/* Writes the step from `a` to `b` (picks added or taken back, their roster rows, the clock, extra turns) in one
   transaction, only if the draft row is still at version `ver`. 'changed': something else changed it first (the
   caller answers "try again"); 'full': a pick would put a roster past its size (nothing written). A player taken back
   who was the team's co-captain stops being it. */
const FULL = new Error('pl roster full');
function persist(ctx: PlCtx, s: PlSeasonRow, tier: number, ver: number, a: PlDraftState, b: PlDraftState, now: number): true | 'changed' | 'full' {
  const set = ctx.settingsOf(s);
  const size = rosterSize(set.teamSize, set.subs, PL.rosterMax);
  try {
    return atomic(ctx.sql, () => {
      if (ctx.sql.run('UPDATE pl_draft SET status = ?, deadline = ?, left_ms = ?, misses = ?, extra = ?, ver = ver + 1, ended = ? WHERE season = ? AND tier = ? AND ver = ?', b.status, b.deadline, b.left, JSON.stringify(b.misses), JSON.stringify(b.extra ?? []), b.status === 'done' ? now : 0, s.id, tier, ver).changes !== 1) return 'changed' as const;
      for (const p of a.picks.slice(b.picks.length)) {
        ctx.sql.run('DELETE FROM pl_picks WHERE season = ? AND tier = ? AND n = ?', s.id, tier, p.n);
        ctx.sql.run('DELETE FROM pl_roster WHERE team = ? AND user = ?', p.team, p.user);
        ctx.sql.run('UPDATE pl_teams SET co = 0 WHERE id = ? AND co = ?', p.team, p.user);
      }
      for (const p of b.picks.slice(a.picks.length)) {
        const on = ctx.sql.get<{ n: number; st: number }>("SELECT COUNT(*) n, COALESCE(SUM(role = 'starter'), 0) st FROM pl_roster WHERE team = ?", p.team) ?? { n: 0, st: 0 };
        if (on.n >= size) throw FULL;
        ctx.sql.run('INSERT INTO pl_picks (season, tier, n, team, user, auto, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', s.id, tier, p.n, p.team, p.user, p.auto ? 1 : 0, p.by, p.at);
        ctx.sql.run('INSERT INTO pl_roster (team, season, user, role, since) VALUES (?, ?, ?, ?, ?)', p.team, s.id, p.user, on.st < set.teamSize ? 'starter' : 'sub', now);
      }
      return true as const;
    });
  } catch (e) {
    if (e === FULL) return 'full';
    throw e;
  }
}

/* Every live draft of a season taking sign-ups whose clock ran out: the site picks for that team (World's alarm and
   every league request). Paged by (deadline, season, tier), so however many are due none waits behind another. */
export function expireDue(ctx: PlCtx, now: number) {
  let dl = -Infinity, sid = 0, tier = -1;
  for (let page = 0; page < 25; page++) {
    const due = ctx.sql.all<PlDraftRow>(
      "SELECT d.* FROM pl_draft d JOIN pl_seasons s ON s.id = d.season WHERE d.status = 'live' AND d.deadline <= ? AND s.status = 'signup' AND (d.deadline > ? OR (d.deadline = ? AND (d.season > ? OR (d.season = ? AND d.tier > ?)))) ORDER BY d.deadline, d.season, d.tier LIMIT 20",
      now, dl, dl, sid, sid, tier,
    );
    for (const d of due) {
      const s = ctx.seasonRow(d.season);
      if (s?.status === 'signup') expireOne(ctx, s, d, now);
    }
    if (due.length < 20) return;
    ({ deadline: dl, season: sid, tier } = due[due.length - 1]);
  }
}
function expireOne(ctx: PlCtx, s: PlSeasonRow, d: PlDraftRow, now: number) {
  const st = stateOf(ctx.sql, d);
  if (st.status !== 'live' || now < st.deadline) return;
  const { pool } = poolNow(ctx, s, d.tier, now);
  const b = draftExpire(st, pool, now);
  if (b === st) return;
  const r = persist(ctx, s, d.tier, d.ver, st, b, now);
  if (r === true) ctx.wake(b.status === 'live' ? b.deadline : now + 1000);
  /* (a roster already full on its own turn can't happen through the routes; if the table says so, the draft pauses for a
     League manager rather than retry every wake) */
  else if (r === 'full') {
    const p = draftPause(st, now);
    if (typeof p !== 'string') persist(ctx, s, d.tier, d.ver, st, p, now);
  }
}
/* the earliest clock of a live draft of a season taking sign-ups (World's alarm), else Infinity */
export function nextDeadline(sql: Sql): number {
  try {
    return sql.get<{ d: number | null }>("SELECT MIN(d.deadline) d FROM pl_draft d JOIN pl_seasons s ON s.id = d.season WHERE d.status = 'live' AND s.status = 'signup'")?.d ?? Infinity;
  } catch {
    return Infinity;
  }
}

/* ---------- staff ---------- */

/* A League manager removed `userId`'s sign-up (index.ts leave, in its transaction): a draft pick of theirs is released
   (shared draftRelease: off the board, an extra turn for the team at the end of the round on the clock, or an open
   place once the draft is over); a free agent's add goes (the place opens again). Their roster row, sign-up, captain
   approval and co-captain mark go in leave(). Returns a line for the staff log, or ''. */
export function releasePick(ctx: PlCtx, s: PlSeasonRow, userId: number, now: number): string {
  const p = ctx.sql.get<PlPickRow>('SELECT * FROM pl_picks WHERE season = ? AND user = ?', s.id, userId);
  if (!p || p.gone) return '';
  if (p.n === null) {
    ctx.sql.run('DELETE FROM pl_picks WHERE season = ? AND user = ?', s.id, userId);
    ctx.sql.run('UPDATE pl_draft SET ver = ver + 1 WHERE season = ? AND tier = ?', s.id, p.tier);
    return `${PL_TIER_WORDS[p.tier]} free agent place open`;
  }
  const d = draftRow(ctx.sql, s.id, p.tier);
  if (!d) return '';
  const st = stateOf(ctx.sql, d);
  const b = draftRelease(st, p.n);
  if (typeof b === 'string') return '';
  ctx.sql.run('UPDATE pl_draft SET extra = ?, ver = ver + 1 WHERE season = ? AND tier = ?', JSON.stringify(b.extra ?? []), s.id, p.tier);
  ctx.sql.run('UPDATE pl_picks SET gone = 1 WHERE season = ? AND tier = ? AND n = ?', s.id, p.tier, p.n);
  void now;
  return (b.extra?.length ?? 0) > (st.extra?.length ?? 0) ? `${PL_TIER_WORDS[p.tier]} pick ${p.n + 1} released: an extra pick at the end of round ${b.extra![b.extra!.length - 1].round}` : `${PL_TIER_WORDS[p.tier]} pick ${p.n + 1} released: a place for a free agent`;
}

/* ---------- captains ---------- */

/* the team this account leads in a tier (its captain, or its co-captain while on its roster now), or null */
const teamLedBy = (sql: Sql, season: number, tier: number, userId: number) =>
  sql.get<PlTeamRow>('SELECT t.* FROM pl_teams t WHERE t.season = ? AND t.tier = ? AND (t.captain = ? OR (t.co = ? AND EXISTS (SELECT 1 FROM pl_roster r WHERE r.team = t.id AND r.user = ?))) LIMIT 1', season, tier, userId, userId, userId) ?? null;

/* a captain's (or co-captain's) pick; `n` is the pick they saw on the clock, `player` the user id */
export function pick(ctx: PlCtx, s: PlSeasonRow, tier: number, u: UserRow, b: Record<string, unknown>, now: number): string | null {
  if (s.status !== 'signup') return 'The season has started.';
  const d0 = draftRow(ctx.sql, s.id, tier);
  if (!d0) return 'That draft hasn’t opened.';
  /* (a clock that ran out first: the site's pick lands, and this one is refused as made) */
  expireOne(ctx, s, d0, now);
  const d = draftRow(ctx.sql, s.id, tier)!;
  const team = teamLedBy(ctx.sql, s.id, tier, u.id);
  if (!team) return 'Only captains pick.';
  const st = stateOf(ctx.sql, d);
  const { pool } = poolNow(ctx, s, tier, now);
  const n = typeof b.n === 'number' && Number.isInteger(b.n) ? b.n : -1;
  const player = typeof b.player === 'number' && Number.isInteger(b.player) ? b.player : 0;
  const r = draftPick(st, pool, { team: team.id, user: player, n, now, by: u.id });
  if (typeof r === 'string') return r;
  const w = persist(ctx, s, tier, d.ver, st, r, now);
  if (w === 'full') return 'Your roster is full.';
  if (w !== true) return 'That pick is made.';
  if (r.status === 'live') ctx.wake(r.deadline);
  return null;
}

/* free agents of a tier: once its draft is over, the sign-ups nobody picked whose lowest tier is this one */
function freeOf(ctx: PlCtx, s: PlSeasonRow, tier: number, now: number, only?: readonly number[]) {
  if (draftRow(ctx.sql, s.id, tier)?.status !== 'done') return { free: [] as Entry[], users: new Map<number, UserRow>() };
  const tiers = tiersOf(ctx, s);
  const { list, users } = entries(ctx, s, now, only);
  const taken = takenOf(ctx.sql, s.id, tier, tiers);
  for (const r of ctx.sql.all<{ user: number }>('SELECT user FROM pl_roster WHERE season = ?', s.id)) taken.add(r.user);
  return { free: list.filter((p) => !taken.has(p.id) && homeTier(p, tiers) === tier && inTier(p, tier, tiers)).sort((a, b) => b.rating - a.rating || a.id - b.id), users };
}

/* a captain (or co-captain) adds a free agent while the roster has room (sign-ups still open after the draft, or a
   running season) */
export function addFree(ctx: PlCtx, s: PlSeasonRow, team: PlTeamRow, u: UserRow, b: Record<string, unknown>, now: number): string | null {
  if (s.status !== 'signup' && s.status !== 'running') return 'This season is over.';
  if (teamLedBy(ctx.sql, s.id, team.tier, u.id)?.id !== team.id) return 'Only captains add players.';
  const player = typeof b.player === 'number' && Number.isInteger(b.player) ? b.player : 0;
  const { free } = freeOf(ctx, s, team.tier, now);
  if (!free.some((p) => p.id === player)) return 'Not a free agent of this tier.';
  const set = ctx.settingsOf(s);
  return atomic(ctx.sql, () => {
    const count = ctx.sql.get<{ n: number }>('SELECT COUNT(*) n FROM pl_roster WHERE team = ?', team.id)?.n ?? 0;
    if (count >= rosterSize(set.teamSize, set.subs, PL.rosterMax)) return 'Your roster is full.';
    if (ctx.sql.get('SELECT 1 x FROM pl_roster WHERE season = ? AND user = ?', s.id, player)) return 'Already on a team.';
    const starters = ctx.sql.get<{ n: number }>("SELECT COUNT(*) n FROM pl_roster WHERE team = ? AND role = 'starter'", team.id)?.n ?? 0;
    ctx.sql.run('INSERT INTO pl_picks (season, tier, n, team, user, auto, by, at) VALUES (?, ?, NULL, ?, ?, 0, ?, ?)', s.id, team.tier, team.id, player, u.id, now);
    ctx.sql.run('INSERT INTO pl_roster (team, season, user, role, since) VALUES (?, ?, ?, ?, ?)', team.id, s.id, player, starters < set.teamSize ? 'starter' : 'sub', now);
    ctx.sql.run('UPDATE pl_draft SET ver = ver + 1 WHERE season = ? AND tier = ?', s.id, team.tier);
    return null;
  });
}

/* ---------- views ---------- */

export function tierViews(ctx: PlCtx, l: PlLeagueRow, s: PlSeasonRow): PlTierView[] {
  const n = tiersOf(ctx, s);
  const out: PlTierView[] = [];
  for (let t = 0; t < n; t++) {
    const d = draftRow(ctx.sql, s.id, t);
    const own = plTierName(l.slug, t);
    const fin = ctx.sql.get<{ a: number; b: number; id: number }>("SELECT id, a, b FROM pl_matches WHERE season = ? AND tier = ? AND kind = 'final' AND status = 'done' AND a IS NOT NULL", s.id, t);
    let champion: PlTeamLite | null = null;
    if (fin) {
      const wins = ctx.sql.all<{ winner: string }>("SELECT winner FROM pl_games WHERE match = ? AND status = 'done'", fin.id);
      const a = wins.filter((w) => w.winner === 'a').length, b = wins.filter((w) => w.winner === 'b').length;
      const c = ctx.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', b > a ? fin.b : fin.a);
      champion = c ? { id: c.id, name: c.name, color: c.color } : null;
    }
    out.push({
      tier: t, key: PL_TIER_KEYS[t], word: PL_TIER_WORDS[t], short: own?.[0] ?? null, long: own?.[1] ?? null,
      teams: ctx.sql.get<{ n: number }>('SELECT COUNT(*) n FROM pl_teams WHERE season = ? AND tier = ?', s.id, t)?.n ?? 0,
      captains: ctx.sql.get<{ n: number }>('SELECT COUNT(*) n FROM pl_captains WHERE season = ? AND tier = ?', s.id, t)?.n ?? 0,
      draft: (d?.status as PlTierView['draft']) ?? null, champion,
    });
  }
  return out;
}

function poolRows(ctx: PlCtx, list: Entry[], users: Map<number, UserRow>, nights: boolean): PlPoolRow[] {
  const { board } = stats(ctx.sql, list.map((p) => p.id));
  const per = (x: number, g: number) => (g > 0 ? Math.round((x / g) * 10) / 10 : 0);
  return list.map((p) => {
    const b = board.get(p.id);
    const g = b?.games ?? 0;
    return {
      ...ctx.player(users.get(p.id), p.id), rating: p.rating, games: g, win: g ? Math.round(((b?.wins ?? 0) / g) * 100) : 0,
      caps: per(b?.captures ?? 0, g), returns: per(b?.returns ?? 0, g), prevent: per(b?.prevent ?? 0, g), novice: p.novice, noviceOnly: p.noviceOnly,
      ...(nights ? { nights: nightsList(p.su.nights) } : {}),
    };
  });
}

/* How many look at a draft now (the poll cap): key → last seen, and whether that viewer polls fast whatever the count
   (a captain, co-captain or League manager, as their last full answer found). The count is kept as viewers come and
   swept once a second (not a walk of every viewer on every poll). */
const watching = new Map<string, { t: number; fast: boolean }>();
let seen = 0, swept = 0;
function watchers(key: string, now: number, fast?: boolean): { n: number; fast: boolean } {
  const had = watching.get(key);
  if (!had || now - had.t > 10_000) seen++;
  const w = { t: now, fast: fast ?? had?.fast ?? false };
  watching.set(key, w);
  if (now - swept >= 1000 || now < swept) {
    swept = now;
    seen = 0;
    for (const [k, x] of watching) {
      if (now - x.t > 10_000) watching.delete(k);
      else seen++;
    }
  }
  return { n: seen, fast: w.fast };
}
const everyOf = (key: string, now: number, fast?: boolean) => {
  const w = watchers(key, now, fast);
  return w.n > PLD.watchCap && !w.fast ? PLD.slowPollMs : PLD.pollMs;
};

/* A poll that sends the version it has (`v`), answered before anything is built: one statement (the league, its season
   and the tier's draft row in one indexed read). null: not the same (or no draft row): the caller builds the answer. */
export function pollSame(sql: Sql, slug: string, n: number | null, tier: number, v: number, key: string, now: number): { same: true; now: number; every: number } | null {
  const r = n
    ? sql.get<{ ver: number }>('SELECT d.ver FROM pl_leagues l JOIN pl_seasons s ON s.league = l.id AND s.n = ? JOIN pl_draft d ON d.season = s.id AND d.tier = ? WHERE l.slug = ?', n, tier, slug)
    : sql.get<{ ver: number }>('SELECT d.ver FROM pl_leagues l JOIN pl_seasons s ON s.id = (SELECT id FROM pl_seasons WHERE league = l.id ORDER BY n DESC LIMIT 1) JOIN pl_draft d ON d.season = s.id AND d.tier = ? WHERE l.slug = ?', tier, slug);
  if (!r || r.ver !== v) return null;
  return { same: true, now, every: everyOf(key, now) };
}

/* The draft page's answer. `v`: the version the page has (unchanged: a few bytes); `pool`: send who can be picked and
   the free agents (the page asks once, then only for players it lacks: `only`, a few ids, answered as `part`). */
export function draftView(
  ctx: PlCtx, league: PlLeagueView, season: PlSeasonView, s: PlSeasonRow, tier: number, user: UserRow | null, staff: boolean, o: { v?: number; pool?: boolean; key: string; only?: number[] }, now: number,
): PlDraftView | { same: true; now: number; every: number } {
  const d = draftRow(ctx.sql, s.id, tier);
  const team = user ? teamLedBy(ctx.sql, s.id, tier, user.id) : null;
  /* (nights: a captain of the season who still has a sign-up, or whoever leads a team now; staff) */
  const captain = !!team || (!!user && !!ctx.sql.get('SELECT 1 x FROM pl_captains c JOIN pl_signups su ON su.season = c.season AND su.user = c.user WHERE c.season = ? AND c.user = ?', s.id, user.id));
  const every = everyOf(o.key, now, !!team || staff);
  if (d && o.v === d.ver && !o.pool) return { same: true, now, every };
  const set = ctx.settingsOf(s);
  const base = { league, season, tier, rounds: d?.rounds ?? draftRounds(set.teamSize, set.subs, PL.rosterMax), pickSec: Math.round((d?.pick_ms ?? set.pickSec * 1000) / 1000), now, every, you: { team: team?.id ?? null, staff } };
  if (!d) return { ...base, status: 'none', teams: [], deadline: 0, left: 0, picks: 0, total: 0, clock: null, seed: null, v: -1 };
  const st = stateOf(ctx.sql, d);
  const teams = ctx.sql.all<PlTeamRow>('SELECT * FROM pl_teams WHERE season = ? AND tier = ?', s.id, tier);
  const all = ctx.sql.all<PlPickRow>('SELECT * FROM pl_picks WHERE season = ? AND tier = ? ORDER BY n IS NULL, n, at', s.id, tier);
  const roster = ctx.sql.all<{ team: number; n: number }>('SELECT team, COUNT(*) n FROM pl_roster WHERE season = ? GROUP BY team', s.id);
  const users = ctx.users([...all.map((p) => p.user), ...teams.map((t) => t.captain ?? 0)]);
  /* (an account deleted or waiting to be: no id, no name) */
  const shown = (id: number): PlPlayer => {
    const u = users.get(id);
    return !u || profileHidden(u) ? { id: 0, name: 'Deleted player', displayName: null, flair: null } : ctx.player(u, id);
  };
  const size = rosterSize(set.teamSize, set.subs, PL.rosterMax);
  const byId = new Map(teams.map((t) => [t.id, t]));
  const out: PlDraftTeam[] = st.order.map((id) => {
    const t = byId.get(id);
    return {
      id, name: t?.name ?? '?', color: t?.color ?? PL_COLORS[7], captain: t?.captain ? shown(t.captain) : null, away: isAway(st, id),
      picks: all.filter((p) => p.team === id && !p.gone).map((p) => ({ n: p.n, auto: !!p.auto, player: shown(p.user) })), open: Math.max(0, size - (roster.find((r) => r.team === id)?.n ?? 0)),
    };
  });
  const view: PlDraftView = {
    ...base, status: st.status, teams: out, deadline: st.deadline, left: st.left, picks: st.picks.length, total: draftSlots(st).length,
    clock: st.status === 'done' ? null : onClock(st, Infinity), seed: st.status === 'done' ? d.seed : null, v: d.ver,
  };
  const gone = all.filter((p) => p.gone && users.get(p.user) && !profileHidden(users.get(p.user))).map((p) => p.user);
  if (gone.length) view.gone = gone;
  if (o.pool) {
    const nights = staff || captain;
    if (st.status !== 'done') {
      const p = poolNow(ctx, s, tier, now, o.only);
      view.pool = poolRows(ctx, p.pool as Entry[], p.users, nights);
    } else {
      const f = freeOf(ctx, s, tier, now, o.only);
      view.free = poolRows(ctx, f.free, f.users, nights);
    }
    if (o.only) view.part = true;
  }
  return view;
}

