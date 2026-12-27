import { limit } from '../limits';
import type { Db, UserRow } from '../db';
import type { RecordPayload } from '../records';
import type { MapDef } from '../../shared/map';
import type { ScrimSeat } from '../../shared/teams';
import { limited } from '../auth';
import { can, logStaff } from '../staff';
import { forgetNoteCounts, notify } from '../notify';
import { atomic } from '../sqlAtomic';
import { profileHidden } from '../privacy';

import { chunkedAll } from '../sqlChunks';
import { isRegion } from '../regions';
import { blockedText } from '../wordfilter';
import { BUILTIN_BY_ID, queueOf, rotationFor } from '../../shared/maps';
import { formTeams, teamNames } from '../../shared/bracket';
import { PLAYER_LEAGUES_ON } from '../../shared/playerLeaguesLive';
import { PL_TIERS_ON } from '../../shared/playerLeaguesTiersLive';
import { PLD, PL_TIER_WORDS, plTier } from '../../shared/playerLeagueDraft';
import { addFree, competitiveMinutes, draftOpened, draftView, expireDue, nextDeadline, pick, pollSame, releasePick, tierViews, tiersOf, type PlCtx } from './draft';
import { PL, PL_COLORS, PL_DEFAULT_SETTINGS, PL_NOT_OPEN, PL_SLUG_ALIAS, PL_TEAM_NAME_RE, cleanTeamName, plLong, plPick, plSlug, nightAt, nightsBits, nightsList, plOutcome, plSignupWhy, seasonPlan, standings, weeksLater, type PlGameResult, type PlGameView, type PlHome, type PlLeagueCard, type PlLeagueView, type PlMatchPage, type PlMatchView, type PlPlayer, type PlSchedule, type PlSeasonStatus, type PlSeasonView, type PlSettings, type PlSide, type PlStandingView, type PlTeamLite, type PlTeamPage, type PlYou } from '../../shared/playerLeague';
import { plSchema, type PlGameRow, type PlLeagueRow, type PlMatchRow, type PlRosterRow, type PlSeasonRow, type PlSignupRow, type PlTeamRow } from './store';

interface PlHooks {
  /* a private room for a league game in `region`; returns its code (throws when servers are busy: the next tick tries) */
  createRoom(def: MapDef, name: string, region: string): Promise<string> | string;
  /* a live room by code: its phase, or null when it isn't running (it opens at the first join) */
  roomState(code: string): { phase: string } | null;
  /* something is due at `at` (Cloudflare: bring the alarm forward) */
  wake?(at: number): void;
}

type TeamFull = PlTeamPage['team'];
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
const isCtfMap = (id: unknown): id is string => typeof id === 'string' && !!BUILTIN_BY_ID[id] && queueOf(BUILTIN_BY_ID[id]) === 'ctf';
const ctfMaps = () => rotationFor('ctf').filter(isCtfMap);
const TICK_GAP = 1000;
/* the room's short team tag (scoreboard, lobby): the name's initials, 2 to 4 letters ("Crimson Comets": CC) */
const tagOf = (name: string) => {
  const words = name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w));
  const ini = words.map((w) => [...w][0]).join('').toUpperCase().slice(0, 4);
  return ini.length >= 2 ? ini : [...name.replace(/[^\p{L}\p{N}]/gu, '')].slice(0, 3).join('').toUpperCase() || '?';
};
const LIVE_EVERY = 15_000;
const DAY = 864e5;
/* the due and live reads go this many rows a page, at most PAGES pages a tick */
const PAGE = 20, PAGES = 25;
/* the staff log's actor for what the site does on its own (a captain who left) */
const SITE = { id: 0, admin: 0, name: 'Leagues' };
/* games won by side a and b */
const winsOf = (games: PlGameRow[]): [number, number] => [games.filter((g) => g.status === 'done' && g.winner === 'a').length, games.filter((g) => g.status === 'done' && g.winner === 'b').length];
/* the next game of a match to open: the first n up to `count` not there yet; a final level after them: one decider */
function nextGameN(kind: string, count: number, games: PlGameRow[]): number | null {
  const have = new Set(games.map((g) => g.n));
  for (let n = 1; n <= count; n++) if (!have.has(n)) return n;
  if (kind === 'final' && !have.has(count + 1)) {
    const [a, b] = winsOf(games.filter((g) => g.n <= count));
    if (a === b) return count + 1;
  }
  return null;
}

/* teams by hand and Balance stop once a draft opened (a League manager takes a pick back instead) */
const DRAFTED = 'Teams come from the draft now.';
/* the poll limits, a minute: a viewer (an account, or a signed-out page's own token), and an address */
const POLL_MAX = limit('index.POLL_MAX'), POLL_ADDR_MAX = limit('index.POLL_ADDR_MAX');
const TOKEN_RE = /^[a-z0-9]{8,16}$/;
const nameProblem = (name: string) => (!PL_TEAM_NAME_RE.test(name) ? 'Team names are 3 to 24 letters, numbers, spaces, dots, dashes, apostrophes or &.' : blockedText(name) ? 'Pick another name.' : null);

function cleanPlSettings(b: Record<string, unknown> | undefined, base: PlSettings = PL_DEFAULT_SETTINGS): PlSettings {
  const o = b ?? {};
  const maps = Array.isArray(o.maps) ? [...new Set(o.maps.filter(isCtfMap))].slice(0, 5) : base.maps.filter(isCtfMap);
  const nights = Array.isArray(o.nights) && o.nights.length === 2 ? o.nights.map((d, i) => int(d, 0, 6, base.nights[i] ?? PLD.nights[i + 1])) : (base.nights ?? []).length === 2 ? base.nights : PL_DEFAULT_SETTINGS.nights;
  return {
    games: int(o.games, PL.games.min, PL.games.max, base.games),
    minutes: int(o.minutes, PL.minutes.min, PL.minutes.max, base.minutes),
    teamSize: int(o.teamSize, PL.teamSize.min, PL.teamSize.max, base.teamSize),
    maps,
    tiers: int(o.tiers, 0, 3, base.tiers ?? 0),
    nights,
    pickSec: int(o.pickSec, PLD.pickSec.min, PLD.pickSec.max, base.pickSec ?? PLD.pickSec.def),
    subs: int(o.subs, PLD.subs.min, PLD.subs.max, base.subs ?? PLD.subs.def),
    /* (never from a body: set when the season opens, kept) */
    ...(base.tiered === true ? { tiered: true } : {}),
  };
}

export class PlayerLeagues {
  /* rooms of games being played (holds(), worker.ts placing): loaded at start, kept as games open and settle */
  private live = new Set<string>();
  private ticked = 0;
  private ticking = false;

  /* the draft's view of this (draft.ts) */
  private ctx: PlCtx;

  /* tiersOn: new seasons open with tiers (the switch); a season keeps what it opened with (tiered()) */
  constructor(private db: Db, private hooks: PlHooks, readonly on: boolean = PLAYER_LEAGUES_ON, readonly tiersOn: boolean = on && PL_TIERS_ON) {
    plSchema(db.sql);
    const self = this;
    this.ctx = {
      db, get sql() { return db.sql; }, settingsOf: (s) => this.settingsOf(s), seasonRow: (id) => this.seasonRow(id), users: (ids) => this.users(ids), player: (u, id) => this.player(u, id),
      wake: (at) => self.hooks.wake?.(Math.max(Date.now() + 200, at)),
    };
    for (const r of db.sql.all<{ room: string }>("SELECT room FROM pl_games WHERE status = 'live' AND room != ''")) this.live.add(r.room);
  }

  private get sql() {
    return this.db.sql;
  }

  /* ---------- reads ---------- */

  private leagueBySlug(slug: string) {
    return this.sql.get<PlLeagueRow>('SELECT * FROM pl_leagues WHERE slug = ?', plSlug(slug)) ?? null;
  }
  private leagueView(l: PlLeagueRow): PlLeagueView {
    return { id: l.id, slug: l.slug, name: l.name, long: plLong(l.slug), region: l.region, night: l.night, hour: l.hour, minute: l.minute, tz: l.tz };
  }
  /* the season shown: by number, else the newest */
  private seasonOf(l: PlLeagueRow, n?: number | null) {
    if (n) return this.sql.get<PlSeasonRow>('SELECT * FROM pl_seasons WHERE league = ? AND n = ?', l.id, n) ?? null;
    return this.sql.get<PlSeasonRow>('SELECT * FROM pl_seasons WHERE league = ? ORDER BY n DESC LIMIT 1', l.id) ?? null;
  }
  /* does this season run tiers and the draft (opened with them; see playerLeaguesTiersLive.ts) */
  private tiered(s: PlSeasonRow | null | undefined): boolean {
    return !!s && this.settingsOf(s).tiered === true;
  }
  settingsOf(s: PlSeasonRow): PlSettings {
    try {
      const o = JSON.parse(s.settings);
      /* (the stored mark is the season's own: kept as read; a body can't set it, cleanPlSettings) */
      return cleanPlSettings(o, o?.tiered === true ? { ...PL_DEFAULT_SETTINGS, tiered: true } : PL_DEFAULT_SETTINGS);
    } catch {
      return { ...PL_DEFAULT_SETTINGS };
    }
  }
  private teamsOf(season: number) {
    return this.sql.all<PlTeamRow>('SELECT * FROM pl_teams WHERE season = ? ORDER BY seed, id', season);
  }
  private rosterOf(season: number) {
    return this.sql.all<PlRosterRow>('SELECT * FROM pl_roster WHERE season = ?', season);
  }
  private matchesOf(season: number) {
    return this.sql.all<PlMatchRow>('SELECT * FROM pl_matches WHERE season = ? ORDER BY week, id', season);
  }
  private gamesOf(matchIds: number[]) {
    return matchIds.length ? chunkedAll<PlGameRow>(this.sql, matchIds, (q) => `SELECT * FROM pl_games WHERE match IN ${q} ORDER BY match, n`) : [];
  }
  users(ids: number[]) {
    const out = new Map<number, UserRow>();
    const uniq = [...new Set(ids)];
    if (uniq.length) for (const u of chunkedAll<UserRow>(this.sql, uniq, (q) => `SELECT * FROM users WHERE id IN ${q}`)) out.set(u.id, u);
    return out;
  }
  player(u: UserRow | undefined, id: number): PlPlayer {
    return u ? { id, name: u.name, displayName: u.display_name || null, flair: u.flair ?? null } : { id, name: 'Deleted player', displayName: null, flair: null };
  }

  /* a season's settled games for the table (round robin and final week alike; void ones count for nobody) */
  private results(matches: PlMatchRow[], games: PlGameRow[], only?: (m: PlMatchRow) => boolean): PlGameResult[] {
    const byId = new Map(matches.map((m) => [m.id, m]));
    const out: PlGameResult[] = [];
    for (const g of games) {
      const m = byId.get(g.match);
      if (!m || g.status !== 'done' || m.a === null || m.b === null || (only && !only(m))) continue;
      out.push({ a: m.a, b: m.b, scoreA: g.score_a, scoreB: g.score_b, winner: (g.winner as PlSide | null) ?? null, ot: !!g.ot, forfeit: (g.forfeit as PlGameResult['forfeit']) ?? null });
    }
    return out;
  }
  private table(s: PlSeasonRow, teams: PlTeamRow[], matches: PlMatchRow[], games: PlGameRow[]): PlStandingView[] {
    const byId = new Map(teams.map((t) => [t.id, t]));
    /* (the standings are the round robin's: the final week decides places 1 to 4 on its own) */
    return standings(teams.map((t) => t.id), this.results(matches, games, (m) => m.kind === 'rr'), s.seed).map((r) => ({ ...r, name: byId.get(r.team)?.name ?? '?', color: byId.get(r.team)?.color ?? PL_COLORS[7] }));
  }
  private seasonView(s: PlSeasonRow, matches?: PlMatchRow[]): PlSeasonView {
    const ms = matches ?? this.matchesOf(s.id);
    const weeks = ms.reduce((w, m) => Math.max(w, m.week), 0);
    const open = ms.find((m) => m.status !== 'done');
    const signups = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM pl_signups WHERE season = ?', s.id)?.n ?? 0;
    const teams = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM pl_teams WHERE season = ?', s.id)?.n ?? 0;
    const ch = s.champion ? this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', s.champion) : undefined;
    return { id: s.id, n: s.n, status: s.status as PlSeasonStatus, settings: this.settingsOf(s), week: open ? open.week : weeks, weeks, signups, teams, champion: ch ? { id: ch.id, name: ch.name, color: ch.color } : null };
  }
  private gameView(g: PlGameRow, decider = false): PlGameView {
    const live = g.status === 'live' && !!g.room;
    return {
      ...(decider ? { decider: true as const } : {}),
      id: g.id, n: g.n, status: g.status as PlGameView['status'], map: g.map, mapName: BUILTIN_BY_ID[g.map]?.name ?? g.map,
      score: g.status === 'done' && !g.forfeit ? [g.score_a, g.score_b] : null, winner: (g.winner as PlSide | null) ?? null, ot: !!g.ot,
      forfeit: (g.forfeit as PlGameView['forfeit']) ?? null, manual: !!g.manual,
      ...(live ? { join: `/g/${g.room}`, watch: `/g/${g.room}?watch=1` } : {}),
    };
  }
  /* count: the season's games a match (a final's game past it is the decider) */
  private matchView(m: PlMatchRow, teams: Map<number, PlTeamRow>, games: PlGameRow[], count = Infinity): PlMatchView {
    const lite = (id: number | null): PlTeamLite | null => {
      const t = id === null ? undefined : teams.get(id);
      return t ? { id: t.id, name: t.name, color: t.color } : null;
    };
    const mine = games.filter((g) => g.match === m.id).map((g) => this.gameView(g, m.kind === 'final' && g.n > count));
    const wins: [number, number] = [mine.filter((g) => g.status === 'done' && g.winner === 'a').length, mine.filter((g) => g.status === 'done' && g.winner === 'b').length];
    const cur = mine.find((g) => g.join);
    return { id: m.id, week: m.week, kind: m.kind as PlMatchView['kind'], at: m.at, status: m.status as PlMatchView['status'], a: lite(m.a), b: lite(m.b), wins, games: mine, ...(cur ? { join: cur.join, watch: cur.watch } : {}) };
  }
  /* hide: a public page, so accounts hidden from others are left off and deleted ones show no id (the staff view
     keeps them); a co-captain shows only while on the team */
  private teamFull(t: PlTeamRow, roster: PlRosterRow[], users: Map<number, UserRow>, hide = false, tiered = false): TeamFull {
    const mine = roster.filter((r) => r.team === t.id && !(hide && profileHidden(users.get(r.user)))).sort((a, b) => (a.role === b.role ? 0 : a.role === 'starter' ? -1 : 1));
    const gone = (id: number) => hide && !users.get(id);
    const co = t.co && mine.some((r) => r.user === t.co) && !gone(t.co) ? t.co : null;
    return {
      id: t.id, name: t.name, color: t.color, captain: t.captain !== null && gone(t.captain) ? null : t.captain, ...(tiered ? { co, tier: t.tier ?? 0 } : {}),
      players: mine.map((r) => ({ ...this.player(users.get(r.user), gone(r.user) ? 0 : r.user), role: r.role === 'sub' ? 'sub' : 'starter' })),
    };
  }

  /* ---------- the tick ---------- */

  /* when tick() next has something to do */
  /* (only running seasons' matches, and drafts of seasons taking sign-ups: a cancelled or finished season leaves
     nothing to wake for; a tiered season's draft runs on whatever the switch says now) */
  nextWake(now = Date.now()): number {
    if (!this.on) return Infinity;
    const draft = nextDeadline(this.sql);
    return Math.min(draft === Infinity ? Infinity : Math.max(now + 200, draft + 50), this.matchWake(now));
  }
  private matchWake(now: number): number {
    if (this.live.size || this.sql.get("SELECT 1 x FROM pl_matches m JOIN pl_seasons s ON s.id = m.season WHERE m.status = 'live' AND s.status = 'running' LIMIT 1")) return now + LIVE_EVERY;
    const next = this.sql.get<{ at: number }>("SELECT m.at FROM pl_matches m JOIN pl_seasons s ON s.id = m.season WHERE m.status = 'wait' AND m.a IS NOT NULL AND s.status = 'running' ORDER BY m.at LIMIT 1");
    return next ? Math.max(now + 1000, next.at + 500) : Infinity;
  }

  /* Opens rooms for matches that are due, opens each next game, settles rooms gone without a record. Safe to call often. */
  async tick(now = Date.now(), force = false) {
    if (!this.on || this.ticking || (!force && now - this.ticked < TICK_GAP)) return;
    this.ticking = true;
    this.ticked = now;
    try {
      /* draft clocks that ran out (the site picks) */
      expireDue(this.ctx, now);
      /* due matches of running seasons, paged by (at, id) so a page that can't open (busy servers) never hides the next */
      let at = -Infinity, id = 0;
      for (let p = 0; p < PAGES; p++) {
        const due = this.sql.all<PlMatchRow>(
          "SELECT m.* FROM pl_matches m JOIN pl_seasons s ON s.id = m.season WHERE m.status = 'wait' AND m.at <= ? AND m.a IS NOT NULL AND m.b IS NOT NULL AND s.status = 'running' AND (m.at > ? OR (m.at = ? AND m.id > ?)) ORDER BY m.at, m.id LIMIT ?",
          now, at, at, id, PAGE,
        );
        for (const m of due) {
          if (now >= m.at + PL.weekMs) this.expire(m, now);
          else await this.openGame(m, 1, now);
        }
        if (due.length < PAGE) break;
        ({ at, id } = due[due.length - 1]);
      }
      let after = 0;
      for (let p = 0; p < PAGES; p++) {
        const live = this.sql.all<PlMatchRow>("SELECT m.* FROM pl_matches m JOIN pl_seasons s ON s.id = m.season WHERE m.status = 'live' AND s.status = 'running' AND m.id > ? ORDER BY m.id LIMIT ?", after, PAGE);
        for (const m of live) await this.progress(m, now);
        if (live.length < PAGE) break;
        after = live[live.length - 1].id;
      }
    } catch (e) {
      console.error('player leagues', e);
    } finally {
      this.ticking = false;
    }
  }

  seasonRow(id: number) {
    return this.sql.get<PlSeasonRow>('SELECT * FROM pl_seasons WHERE id = ?', id) ?? null;
  }
  private leagueRow(id: number) {
    return this.sql.get<PlLeagueRow>('SELECT * FROM pl_leagues WHERE id = ?', id) ?? null;
  }

  /* game n's room (reopen: a fresh room for that live game). The writes after the await re-read the rows: a staff
     result, a void or a cancel that came in meanwhile wins, and the room made goes unused (no seat answers for it). */
  private async openGame(m: PlMatchRow, n: number, now: number, reopen?: PlGameRow) {
    const s = this.seasonRow(m.season);
    const l = s ? this.leagueRow(s.league) : null;
    if (!s || !l || s.status !== 'running' || m.a === null || m.b === null) return;
    const set = this.settingsOf(s);
    const pool = ctfMaps();
    const map = set.maps.length ? set.maps[(n - 1) % set.maps.length] : pool[(m.id * 7 + n * 3) % Math.max(1, pool.length)] ?? 'harbor';
    const def = BUILTIN_BY_ID[map] ?? BUILTIN_BY_ID.harbor;
    const ta = this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', m.a), tb = this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', m.b);
    let code: string;
    try {
      code = await this.hooks.createRoom(def, `${ta?.name ?? '?'} vs ${tb?.name ?? '?'}`.slice(0, 60), isRegion(l.region) ? l.region : 'wnam');
    } catch (e) {
      console.error('player leagues: no room for match', m.id, (e as Error).message);
      return;
    }
    const red: PlSide = n % 2 ? 'a' : 'b';
    const opened = atomic(this.sql, () => {
      const s2 = this.seasonRow(m.season);
      const m2 = this.sql.get<PlMatchRow>('SELECT * FROM pl_matches WHERE id = ?', m.id);
      if (s2?.status !== 'running' || !m2 || m2.status === 'done') return false;
      if (reopen) return this.sql.run("UPDATE pl_games SET room = ?, opened = ?, came_a = 0, came_b = 0, reopens = reopens + 1 WHERE id = ? AND status = 'live' AND room = ?", code, now, reopen.id, reopen.room).changes > 0;
      if (this.sql.get("SELECT 1 x FROM pl_games WHERE match = ? AND (n = ? OR status = 'live')", m.id, n)) return false;
      this.sql.run('INSERT INTO pl_games (match, n, map, room, red, status, opened) VALUES (?, ?, ?, ?, ?, ?, ?)', m.id, n, def.id, code, red, 'live', now);
      this.sql.run("UPDATE pl_matches SET status = 'live' WHERE id = ?", m.id);
      return true;
    });
    if (!opened) return;
    if (reopen?.room) this.live.delete(reopen.room);
    this.live.add(code);
    const what = n > set.games ? 'deciding game' : set.games > 1 ? `game ${n}` : 'match';
    this.matchNote(m, (vs) => `League ${what} vs ${vs?.name ?? '?'} is ready. Join now.`, `/g/${code}`, now, [ta, tb]);
    this.hooks.wake?.(now + LIVE_EVERY);
  }

  /* one notice row per player per match a day: the newest line and link replace the last (read again as new). The
     old row goes and the new one is written by notify, so both pass its under-13 gate (kidText.ts; kid-text-test's
     writers check) */
  private matchNote(m: PlMatchRow, text: (vs: PlTeamRow | undefined) => string, join: string, now: number, teams?: [PlTeamRow | undefined, PlTeamRow | undefined]) {
    const [ta, tb] = teams ?? [this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', m.a ?? 0), this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', m.b ?? 0)];
    for (const r of this.sql.all<PlRosterRow>('SELECT * FROM pl_roster WHERE team IN (?, ?)', m.a ?? 0, m.b ?? 0)) {
      const data = { text: text(r.team === m.a ? tb : ta), join, plMatch: m.id };
      const had = this.sql.get<{ id: number }>("SELECT id FROM notifications WHERE user_id = ? AND created >= ? AND kind = 'notice' AND json_extract(data, '$.plMatch') = ? ORDER BY id DESC LIMIT 1", r.user, now - DAY, m.id);
      if (had) {
        this.sql.run('DELETE FROM notifications WHERE id = ?', had.id);
        /* (notify's kept-row counts: counted again at the next notice) */
        forgetNoteCounts(this.sql);
      }
      notify(this.sql, r.user, 'notice', null, data);
    }
  }

  /* a live match: its game in play (gone rooms), else the next game, else done */
  private async progress(m: PlMatchRow, now: number) {
    const s = this.seasonRow(m.season);
    if (!s || s.status !== 'running') return;
    if (now >= m.at + PL.weekMs) {
      this.expire(m, now);
      return;
    }
    const games = this.sql.all<PlGameRow>('SELECT * FROM pl_games WHERE match = ? ORDER BY n', m.id);
    const live = games.find((g) => g.status === 'live');
    if (live) {
      await this.checkGone(live, now);
      return;
    }
    /* (by n, never past the season's count, or a level final's one decider) */
    const next = nextGameN(m.kind, this.settingsOf(s).games, games);
    if (next !== null) {
      /* (a game a league manager set before the match's time: the rest still wait for it) */
      if (m.at <= now) await this.openGame(m, next, now);
      return;
    }
    this.finish(s, m, now);
  }

  /* a match over: done (a final crowns the champion), then the season moves on */
  private finish(s: PlSeasonRow, m: PlMatchRow, now: number) {
    if (this.sql.run("UPDATE pl_matches SET status = 'done' WHERE id = ? AND status != 'done'", m.id).changes && m.kind === 'final') this.crown(s.id, m.id);
    this.seasonProgress(s, now);
  }

  /* the final's winner on games won; level (or never played): side a, first in the table */
  private crown(season: number, matchId: number) {
    const m = this.sql.get<PlMatchRow>('SELECT * FROM pl_matches WHERE id = ?', matchId);
    /* (the season's champion is the top tier's; a lower tier's comes from its final on read: draft.ts tierViews) */
    if (!m || m.kind !== 'final' || m.a === null || m.b === null || m.status !== 'done' || (m.tier ?? 0) !== 0) return;
    const [a, b] = winsOf(this.gamesOf([m.id]));
    this.sql.run('UPDATE pl_seasons SET champion = ? WHERE id = ?', b > a ? m.b : m.a, season);
  }

  /* the end of a match's week with games left: each a double forfeit (the plan's rule), the match done */
  private expire(m: PlMatchRow, now: number) {
    const s = this.seasonRow(m.season);
    if (!s || s.status !== 'running' || m.a === null || m.b === null) return;
    const count = this.settingsOf(s).games;
    const games = this.sql.all<PlGameRow>('SELECT * FROM pl_games WHERE match = ? ORDER BY n', m.id);
    for (const g of games) if (g.status === 'live') this.settle(g, { status: 'done', forfeit: 'both' }, now);
    const have = new Set(games.map((g) => g.n));
    for (let n = 1; n <= count; n++) {
      if (!have.has(n)) this.sql.run("INSERT OR IGNORE INTO pl_games (match, n, map, room, red, status, opened, ended, forfeit) VALUES (?, ?, '', '', ?, 'done', ?, ?, 'both')", m.id, n, n % 2 ? 'a' : 'b', now, now);
    }
    this.finish(s, m, now);
  }

  /* a game's room gone without a record: past the deadline, settled from who came; started and never reported: void */
  private async checkGone(g: PlGameRow, now: number) {
    let st: { phase: string } | null = null;
    try {
      st = g.room ? this.hooks.roomState(g.room) : null;
    } catch {
      st = null;
    }
    if (st) {
      if (st.phase !== 'warmup' && now > g.opened + PL.voidMs) this.settle(g, { status: 'void' }, now);
      return;
    }
    if (now < g.opened + PL.noShowMs + PL.goneMs) return;
    const a = g.came_a > 0, b = g.came_b > 0;
    if (a && b) {
      /* both came and the room went away without a game: a fresh room for this game, PL.maxReopens times; then a
         double forfeit */
      if (g.reopens >= PL.maxReopens) {
        this.settle(g, { status: 'done', forfeit: 'both' }, now);
        return;
      }
      const m = this.sql.get<PlMatchRow>('SELECT * FROM pl_matches WHERE id = ?', g.match);
      if (m) await this.openGame(m, g.n, now, g);
      return;
    }
    this.settle(g, { status: 'done', forfeit: !a && !b ? 'both' : a ? 'b' : 'a' }, now);
  }

  /* a game decided (once: the write needs it live) */
  private settle(g: PlGameRow, r: { status: 'done' | 'void'; forfeit?: PlSide | 'both'; winner?: PlSide | null; scoreA?: number; scoreB?: number; ot?: boolean }, now: number): boolean {
    const winner = r.forfeit ? (r.forfeit === 'both' ? null : r.forfeit === 'a' ? 'b' : 'a') : r.winner ?? null;
    const changed = this.sql.run(
      "UPDATE pl_games SET status = ?, forfeit = ?, winner = ?, score_a = ?, score_b = ?, ot = ?, ended = ? WHERE id = ? AND status = 'live'",
      r.status, r.forfeit ?? null, winner, r.scoreA ?? 0, r.scoreB ?? 0, r.ot ? 1 : 0, now, g.id,
    ).changes;
    if (!changed) return false;
    if (g.room) this.live.delete(g.room);
    this.hooks.wake?.(now + 1000);
    return true;
  }

  /* the round robin over: the final week's teams from the standings; every match over: the season is done */
  private seasonProgress(s: PlSeasonRow, now: number) {
    const every = this.matchesOf(s.id);
    /* (each tier's final week from its own table; one tier without the tiers switch) */
    for (const tier of [...new Set(every.map((m) => m.tier ?? 0))]) {
      const matches = every.filter((m) => (m.tier ?? 0) === tier);
      const rrOpen = matches.some((m) => m.kind === 'rr' && m.status !== 'done');
      const finals = matches.filter((m) => m.kind !== 'rr' && m.a === null);
      if (rrOpen || !finals.length) continue;
      const teams = this.teamsOf(s.id).filter((t) => (t.tier ?? 0) === tier);
      const rows = this.table(s, teams, matches, this.gamesOf(matches.map((m) => m.id)));
      for (const f of finals) {
        const [x, y] = f.kind === 'final' ? [rows[0], rows[1]] : [rows[2], rows[3]];
        /* (a round robin that ran late: the final's week starts now, so its week's end can't come first) */
        if (x && y) this.sql.run('UPDATE pl_matches SET a = ?, b = ?, at = MAX(at, ?) WHERE id = ? AND a IS NULL', x.team, y.team, now, f.id);
        /* (no team for third place: nothing to play) */
        else this.sql.run("UPDATE pl_matches SET status = 'done' WHERE id = ?", f.id);
      }
      this.hooks.wake?.(now + 1000);
    }
    if (this.sql.all<{ id: number }>("SELECT id FROM pl_matches WHERE season = ? AND status != 'done' LIMIT 1", s.id).length === 0) {
      this.sql.run("UPDATE pl_seasons SET status = 'done', ended = ? WHERE id = ? AND status = 'running'", now, s.id);
    }
  }

  /* ---------- the room's side ---------- */

  /* does the room `code` hold a league game (worker.ts placing: a scrim-seated room) */
  holds(code: string): boolean {
    return this.on && this.live.has(code);
  }

  private gameByRoom(code: string) {
    return code ? this.sql.get<PlGameRow>("SELECT * FROM pl_games WHERE room = ? AND room != '' ORDER BY id DESC LIMIT 1", code) ?? null : null;
  }

  /* World's scrim-seat for a league game's room: who sits where (null: not a league room) */
  seat(code: string, userId: number | null, now = Date.now()): ScrimSeat | null {
    if (!this.on || !code) return null;
    const g = this.gameByRoom(code);
    if (!g) return null;
    const m = this.sql.get<PlMatchRow>('SELECT * FROM pl_matches WHERE id = ?', g.match);
    const s = m ? this.seasonRow(m.season) : null;
    if (!m || !s || m.a === null || m.b === null) return null;
    const set = this.settingsOf(s);
    const teams = new Map(this.sql.all<PlTeamRow>('SELECT * FROM pl_teams WHERE id IN (?, ?)', m.a, m.b).map((t) => [t.id, t]));
    const roster = this.sql.all<PlRosterRow>('SELECT * FROM pl_roster WHERE team IN (?, ?)', m.a, m.b);
    const side = (team: number) => {
      const t = teams.get(team);
      const mine = roster.filter((r) => r.team === team).sort((x, y) => (x.role === y.role ? 0 : x.role === 'starter' ? -1 : 1));
      return { team: 0, tag: tagOf(t?.name ?? '?'), name: t?.name ?? '?', color: t?.color ?? PL_COLORS[7], members: mine.map((r) => ({ id: r.user, starter: r.role !== 'sub', captain: t?.captain === r.user })) };
    };
    const [red, blue] = g.red === 'b' ? [m.b, m.a] : [m.a, m.b];
    /* who came, for a room gone without a record */
    if (userId !== null && g.status === 'live') {
      const onA = roster.some((r) => r.team === m.a && r.user === userId), onB = roster.some((r) => r.team === m.b && r.user === userId);
      if (onA) this.sql.run('UPDATE pl_games SET came_a = ? WHERE id = ? AND came_a = 0', now, g.id);
      else if (onB) this.sql.run('UPDATE pl_games SET came_b = ? WHERE id = ? AND came_b = 0', now, g.id);
    }
    return {
      id: 0, over: g.status !== 'live', size: set.teamSize, deadline: g.opened + PL.noShowMs, sides: [side(red), side(blue)],
      /* (a level final's decider: first cap wins, the room's overtime if nobody caps in time) */
      settings: { timeLimitMin: set.minutes, capLimit: g.n > set.games ? 1 : 0, teamSize: set.teamSize }, league: { match: m.id, game: g.n },
    };
  }

  /* the room's no-show call at its deadline: missing[0] red had nobody, missing[1] blue */
  noShow(code: string, missing: [boolean, boolean], now = Date.now()): string {
    if (!this.on) return 'off';
    if (!missing[0] && !missing[1]) return 'nobody missing';
    const g = this.gameByRoom(code);
    if (!g) return 'not a league room';
    if (g.status !== 'live') return 'already settled';
    const blue: PlSide = g.red === 'a' ? 'b' : 'a';
    const forfeit: PlSide | 'both' = missing[0] && missing[1] ? 'both' : missing[0] ? (g.red as PlSide) : blue;
    return this.settle(g, { status: 'done', forfeit }, now) ? 'ok' : 'already settled';
  }

  /* A saved game from a room host (worker.ts /record, `room` from that call): a league game's result, once. Returns
     'ok' or why it was refused. */
  report(room: string | null, p: RecordPayload | null | undefined, now = Date.now()): string {
    if (!this.on) return 'off';
    if (!room || !p || typeof p !== 'object' || !p.result) return 'no room';
    const tm = p.teamMatch;
    if (!tm || tm.room !== room) return 'not this room’s match record';
    if (p.isPrivate === false) return 'a public game';
    const g = this.gameByRoom(room);
    if (!g) return 'not a league room';
    if (g.status !== 'live') return 'already settled';
    const m = this.sql.get<PlMatchRow>('SELECT * FROM pl_matches WHERE id = ?', g.match);
    const s = m ? this.seasonRow(m.season) : null;
    if (!m || !s || s.status !== 'running') return 'no running season';
    const sc = p.result.score ?? [0, 0];
    const score: [number, number] = [int(sc[0], 0, 999, 0), int(sc[1], 0, 999, 0)];
    const people = (t: number) => (p.result.players ?? []).filter((x) => !x.bot && x.team === t).length;
    const o = plOutcome({ winner: Number(p.winner) || 0, overtime: !!p.overtime, score, people: [people(1), people(2)], red: g.red as PlSide });
    if (!this.settle(g, { status: 'done', winner: o.winner, scoreA: o.scoreA, scoreB: o.scoreB, ot: o.ot && !!o.winner }, now)) return 'already settled';
    const ta = this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', m.a), tb = this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', m.b);
    const line = o.winner ? `${(o.winner === 'a' ? ta : tb)?.name ?? '?'} won ${o.winner === 'a' ? `${o.scoreA}-${o.scoreB}` : `${o.scoreB}-${o.scoreA}`}${o.ot ? ' in overtime' : ''}.` : `${ta?.name ?? '?'} and ${tb?.name ?? '?'} tied.`;
    this.matchNote(m, () => `League game ${g.n}: ${line}`, '/leagues', now, [ta, tb]);
    return 'ok';
  }

  /* ---------- sign-up ---------- */

  private signupWhy(u: UserRow, now: number): string | null {
    const games = this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM (SELECT 1 FROM game_players WHERE user_id = ? LIMIT 10)', u.id)?.n ?? 0;
    return plSignupWhy({ ageMs: now - u.created, games, banned: (u.banned_until ?? 0) > now, under13: (u as { age_band?: string | null }).age_band === 'u13' });
  }

  signup(l: PlLeagueRow, u: UserRow, b: Record<string, unknown>, now = Date.now()): string | null {
    const s = this.seasonOf(l);
    if (!s || s.status !== 'signup') return PL_NOT_OPEN;
    const tiered = this.tiered(s);
    if (tiered && draftOpened(this.sql, s.id)) return 'The draft has started. Sign-ups are closed.';
    const why = this.signupWhy(u, now);
    if (why) return why;
    /* one region's league a season */
    const elsewhere = this.sql.get<{ name: string }>("SELECT l.name FROM pl_signups su JOIN pl_seasons s ON s.id = su.season JOIN pl_leagues l ON l.id = s.league WHERE su.user = ? AND s.league != ? AND s.status IN ('signup', 'running') LIMIT 1", u.id, l.id);
    if (elsewhere) return `You’re signed up for ${elsewhere.name}.`;
    const had = this.sql.get<PlSignupRow>('SELECT * FROM pl_signups WHERE season = ? AND user = ?', s.id, u.id);
    if (!had && (this.sql.get<{ n: number }>('SELECT COUNT(*) n FROM pl_signups WHERE season = ?', s.id)?.n ?? 0) >= (tiered ? PLD.maxSignups : PL.maxSignups)) return 'Sign-ups are full.';
    const nights = nightsBits(b.nights), captain = b.captain === true ? 1 : 0;
    /* (tiers: the novice line counted now and again when the Major draft opens; only a novice may ask for Novice only) */
    const cmin = tiered ? competitiveMinutes(this.sql, u.id) : -1;
    const noviceOnly = tiered && b.noviceOnly === true && cmin < PLD.noviceMinutes ? 1 : 0;
    if (had) this.sql.run('UPDATE pl_signups SET nights = ?, captain = ?, novice_only = ?, cmin = ? WHERE season = ? AND user = ?', nights, captain, noviceOnly, cmin, s.id, u.id);
    else this.sql.run('INSERT INTO pl_signups (season, user, nights, captain, at, held, novice_only, cmin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', s.id, u.id, nights, captain, now, this.netTwin(s.id, u.id, now), noviceOnly, cmin);
    return null;
  }

  private netTwin(season: number, userId: number, now: number): number {
    try {
      const near = this.sql.all<{ user: number }>(
        "SELECT DISTINCT su.user FROM pl_signups su JOIN ip_seen y ON y.who = 'u:' || su.user JOIN ip_seen x ON x.net = y.net AND x.who = ? WHERE su.season = ? AND su.user != ? LIMIT 50",
        `u:${userId}`, season, userId,
      );
      return near.find((r) => undefined)?.user ?? 0;
    } catch {
      return 0;
    }
  }

  /* by: the League manager who removed the sign-up (else the player left); a captain who leaves hands the team to the
     player longest on its roster, in the staff log. One transaction: the sign-up, roster row, captain approval and any
     co-captain mark go, and a draft pick of theirs is released (draft.ts releasePick: never a name on the board for a
     player who isn't on the team). */
  leave(l: PlLeagueRow, u: UserRow, by?: UserRow): string | null {
    const s = this.seasonOf(l);
    if (!s || s.status !== 'signup') return 'The season has started. Ask a league manager.';
    if (!by && draftOpened(this.sql, s.id)) return 'The draft has started. Ask a league manager.';
    const now = Date.now();
    const label = { kind: 'site' as const, name: `${l.name} Season ${s.n}` };
    atomic(this.sql, () => {
      const team = this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE season = ? AND captain = ?', s.id, u.id);
      const released = releasePick(this.ctx, s, u.id, now);
      this.sql.run('DELETE FROM pl_signups WHERE season = ? AND user = ?', s.id, u.id);
      this.sql.run('DELETE FROM pl_roster WHERE season = ? AND user = ?', s.id, u.id);
      this.sql.run('DELETE FROM pl_captains WHERE season = ? AND user = ?', s.id, u.id);
      this.sql.run('UPDATE pl_teams SET co = 0 WHERE season = ? AND co = ?', s.id, u.id);
      if (team) {
        const next = this.sql.get<{ user: number }>('SELECT user FROM pl_roster WHERE team = ? ORDER BY since, rowid LIMIT 1', team.id);
        this.sql.run('UPDATE pl_teams SET captain = ?, co = CASE WHEN co = ? THEN 0 ELSE co END WHERE id = ?', next?.user ?? null, next?.user ?? 0, team.id);
        const name = next ? this.db.userById(next.user)?.name ?? 'Deleted player' : 'nobody';
        logStaff(this.sql, by ?? SITE, 'league captain', label, { detail: `${team.name}: ${u.name} left`, after: name }, 'leagues');
      }
      if (released && by) logStaff(this.sql, by, 'league draft release', label, `${u.name}: ${released}`, 'leagues');
    });
    return null;
  }

  /* ---------- page views ---------- */

  private you(l: PlLeagueRow, s: PlSeasonRow | null, user: UserRow | null, teams: Map<number, PlTeamRow>, matches: PlMatchRow[], games: PlGameRow[], now: number): PlYou | null {
    if (!user) return null;
    const su = s ? this.sql.get<PlSignupRow>('SELECT * FROM pl_signups WHERE season = ? AND user = ?', s.id, user.id) : undefined;
    const ro = s ? this.sql.get<PlRosterRow>('SELECT * FROM pl_roster WHERE season = ? AND user = ?', s.id, user.id) : undefined;
    const t = ro ? teams.get(ro.team) : undefined;
    const next = t ? matches.find((m) => m.status !== 'done' && (m.a === t.id || m.b === t.id)) : undefined;
    const you: PlYou = {
      signedUp: !!su, captain: !!su?.captain, nights: su ? nightsList(su.nights) : [], team: t ? { id: t.id, name: t.name, color: t.color } : null,
      match: next ? this.matchView(next, teams, games, s ? this.settingsOf(s).games : Infinity) : null, why: s?.status === 'signup' && !su ? this.signupWhy(user, now) : null,
      ...(su?.held ? { held: true as const } : {}),
      ...(this.tiered(s) && s?.status === 'signup' ? { novice: (su && su.cmin >= 0 ? su.cmin : competitiveMinutes(this.sql, user.id)) < PLD.noviceMinutes, noviceOnly: !!su?.novice_only } : {}),
    };
    if (can(this.sql, user, 'leagues')) you.staff = true;
    void l;
    return you;
  }

  /* the tier a page asked for: 0 for a season without tiers or past the season's tiers */
  private tierOf(s: PlSeasonRow, t: number) {
    return t > 0 && this.tiered(s) && t < tiersOf(this.ctx, s) ? t : 0;
  }
  /* the season view with its tiers (a season with tiers: the pages follow this) */
  private seasonFull(l: PlLeagueRow, s: PlSeasonRow, matches?: PlMatchRow[]): PlSeasonView {
    const v = this.seasonView(s, matches);
    return this.tiered(s) ? { ...v, tiers: tierViews(this.ctx, l, s) } : v;
  }

  home(l: PlLeagueRow, user: UserRow | null, n: number | null, now = Date.now(), tierAsked = 0): PlHome {
    const s = this.seasonOf(l, n);
    if (!s) return { league: this.leagueView(l), season: null, tier: 0, standings: [], matches: [], you: this.you(l, null, user, new Map(), [], [], now) };
    const tier = this.tierOf(s, tierAsked);
    const allTeams = this.teamsOf(s.id);
    const teams = allTeams.filter((t) => (t.tier ?? 0) === tier);
    const tmap = new Map(allTeams.map((t) => [t.id, t]));
    const all = this.matchesOf(s.id);
    const matches = all.filter((m) => (m.tier ?? 0) === tier);
    const games = this.gamesOf(all.map((m) => m.id));
    const sv = this.seasonFull(l, s, matches);
    const week = matches.filter((m) => m.week === sv.week);
    return { league: this.leagueView(l), season: sv, tier, standings: this.table(s, teams, matches, games), matches: week.map((m) => this.matchView(m, tmap, games, sv.settings.games)), you: this.you(l, s, user, tmap, all, games, now) };
  }

  schedule(l: PlLeagueRow, n: number | null, tierAsked = 0): PlSchedule {
    const s = this.seasonOf(l, n);
    if (!s) return { league: this.leagueView(l), season: null, tier: 0, weeks: [] };
    const tier = this.tierOf(s, tierAsked);
    const tmap = new Map(this.teamsOf(s.id).map((t) => [t.id, t]));
    const matches = this.matchesOf(s.id).filter((m) => (m.tier ?? 0) === tier);
    const games = this.gamesOf(matches.map((m) => m.id));
    const weeks: PlSchedule['weeks'] = [];
    const count = this.settingsOf(s).games;
    for (const m of matches) {
      let w = weeks.find((x) => x.week === m.week);
      if (!w) weeks.push((w = { week: m.week, at: m.at, matches: [] }));
      w.at = Math.min(w.at, m.at);
      w.matches.push(this.matchView(m, tmap, games, count));
    }
    return { league: this.leagueView(l), season: this.seasonFull(l, s, matches), tier, weeks };
  }

  teamPage(l: PlLeagueRow, id: number, user: UserRow | null): PlTeamPage | null {
    const t = this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', id);
    const s = t ? this.seasonRow(t.season) : null;
    if (!t || !s || s.league !== l.id) return null;
    const all = this.teamsOf(s.id);
    const tmap = new Map(all.map((x) => [x.id, x]));
    const teams = all.filter((x) => (x.tier ?? 0) === (t.tier ?? 0));
    const roster = this.rosterOf(s.id);
    const users = this.users(roster.filter((r) => r.team === t.id).map((r) => r.user));
    const matches = this.matchesOf(s.id).filter((m) => (m.tier ?? 0) === (t.tier ?? 0));
    const games = this.gamesOf(matches.map((m) => m.id));
    const row = this.table(s, teams, matches, games).find((r) => r.team === t.id) ?? null;
    const captainHere = !!user && t.captain === user.id && (s.status === 'signup' || s.status === 'running');
    return {
      league: this.leagueView(l), season: this.seasonFull(l, s, matches), team: this.teamFull(t, roster, users, true, this.tiered(s)), row,
      matches: matches.filter((m) => m.a === t.id || m.b === t.id).map((m) => this.matchView(m, tmap, games, this.settingsOf(s).games)),
      canRename: captainHere,
      ...(this.tiered(s) && captainHere ? { canCo: true } : {}),
    };
  }

  matchPage(l: PlLeagueRow, id: number): PlMatchPage | null {
    const m = this.sql.get<PlMatchRow>('SELECT * FROM pl_matches WHERE id = ?', id);
    const s = m ? this.seasonRow(m.season) : null;
    if (!m || !s || s.league !== l.id) return null;
    const teams = this.teamsOf(s.id);
    const tmap = new Map(teams.map((x) => [x.id, x]));
    const roster = this.rosterOf(s.id).filter((r) => r.team === m.a || r.team === m.b);
    const users = this.users(roster.map((r) => r.user));
    const games = this.gamesOf([m.id]);
    const full = (tid: number | null) => (tid !== null && tmap.has(tid) ? this.teamFull(tmap.get(tid)!, roster, users, true, this.tiered(s)) : null);
    return { league: this.leagueView(l), season: this.seasonView(s), match: this.matchView(m, tmap, games, this.settingsOf(s).games), rosters: [full(m.a), full(m.b)] };
  }

  
  
  private names(list: unknown): string[] {
    return (Array.isArray(list) ? list : []).filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, PL.rosterMax + 1);
  }

  
  
  /* seeds by the starters' average rating, best first (the schedule's order and the last tiebreak's draw) */
  private reseed(season: number) {
    const teams = this.sql.all<PlTeamRow>('SELECT * FROM pl_teams WHERE season = ?', season);
    const roster = this.rosterOf(season);
    const users = this.users(roster.map((r) => r.user));
    const avg = (t: PlTeamRow) => {
      const rs = roster.filter((r) => r.team === t.id && r.role !== 'sub').map((r) => users.get(r.user)?.rating ?? 1000);
      return rs.length ? rs.reduce((a, x) => a + x, 0) / rs.length : 0;
    };
    teams.sort((x, y) => avg(y) - avg(x) || x.id - y.id).forEach((t, i) => this.sql.run('UPDATE pl_teams SET seed = ? WHERE id = ?', i + 1, t.id));
  }

  /* Balance: k teams of the season's size from the earliest sign-ups, balanced by rating (formTeams); the later
     sign-ups are subs, spread to the teams (at most rosterMax a team); captains: the best rated who ticked "I can
     captain", else the best rated. Replaces every team of the season. */
  balance(s: PlSeasonRow, b: Record<string, unknown>, rand = Math.random, now = Date.now()): number | string {
    if (s.status !== 'signup') return 'Teams are set once the season starts.';
    if (draftOpened(this.sql, s.id)) return DRAFTED;
    const size = this.settingsOf(s).teamSize;
    /* (held sign-ups wait for a League manager) */
    const signups = this.sql.all<PlSignupRow>('SELECT * FROM pl_signups WHERE season = ? AND held = 0 ORDER BY at, user', s.id);
    const k = int(b.teams, 2, PL.maxTeams, Math.min(PL.maxTeams, Math.floor(signups.length / size)));
    if (k < 2 || signups.length < k * size) return `Balance needs ${Math.max(2, k) * size} sign-ups for ${Math.max(2, k)} teams of ${size}.`;
    const users = this.users(signups.map((x) => x.user));
    const rated = signups.map((x) => ({ id: x.user, rating: Math.round(users.get(x.user)?.rating ?? 1000), captain: !!x.captain }));
    const playing = rated.slice(0, k * size), rest = rated.slice(k * size);
    const groups = formTeams(playing, k, size, rand);
    const subsOf: (typeof rated)[] = groups.map(() => []);
    const total = (i: number) => groups[i].reduce((a, p) => a + p.rating, 0);
    for (const p of rest) {
      let best = -1;
      groups.forEach((g, i) => {
        if (g.length + subsOf[i].length >= PL.rosterMax) return;
        if (best < 0 || subsOf[i].length < subsOf[best].length || (subsOf[i].length === subsOf[best].length && total(i) < total(best))) best = i;
      });
      if (best < 0) break;
      subsOf[best].push(p);
    }
    this.sql.run('DELETE FROM pl_roster WHERE season = ?', s.id);
    this.sql.run('DELETE FROM pl_teams WHERE season = ?', s.id);
    const names = teamNames(k, rand);
    groups.forEach((g, i) => {
      const cap = [...g].sort((x, y) => Number(y.captain) - Number(x.captain) || y.rating - x.rating)[0];
      const id = this.sql.run('INSERT INTO pl_teams (season, name, color, captain, seed) VALUES (?, ?, ?, ?, ?)', s.id, names[i], PL_COLORS[i % PL_COLORS.length], cap?.id ?? null, 0).lastId;
      for (const p of g) this.sql.run('INSERT INTO pl_roster (team, season, user, role, since) VALUES (?, ?, ?, ?, ?)', id, s.id, p.id, 'starter', now);
      for (const p of subsOf[i]) this.sql.run('INSERT INTO pl_roster (team, season, user, role, since) VALUES (?, ?, ?, ?, ?)', id, s.id, p.id, 'sub', now);
    });
    this.reseed(s.id);
    return k;
  }

  /* the schedule: the round robin by seed, then the final week; week 1 at `first` (else the league's next night) */
  start(l: PlLeagueRow, s: PlSeasonRow, b: Record<string, unknown>, now = Date.now()): number | string {
    if (s.status !== 'signup') return 'This season isn’t taking sign-ups.';
    const teams = this.teamsOf(s.id);
    const roster = this.rosterOf(s.id);
    if (teams.length < 2) return 'A season needs 2 teams.';
    const empty = teams.find((t) => !roster.some((r) => r.team === t.id));
    if (empty) return `${empty.name} has no players.`;
    const noCap = teams.find((t) => !roster.some((r) => r.team === t.id && r.user === t.captain));
    if (noCap) return `${noCap.name} has no captain.`;
    /* tiers: every tier's draft over, and no draft row left unfinished whatever the tier count says (a season with no
       draft at all is made by hand or Balance, one tier, as L1) */
    if (draftOpened(this.sql, s.id)) {
      const open = this.sql.get<{ tier: number }>("SELECT tier FROM pl_draft WHERE season = ? AND status != 'done' ORDER BY tier LIMIT 1", s.id);
      if (open) return `The ${PL_TIER_WORDS[open.tier] ?? 'last'} draft isn’t over.`;
      const n = tiersOf(this.ctx, s);
      for (let t = 0; t < n; t++) {
        if (this.sql.get<{ status: string }>('SELECT status FROM pl_draft WHERE season = ? AND tier = ?', s.id, t)?.status !== 'done') return `The ${PL_TIER_WORDS[t]} draft isn’t over.`;
      }
    }
    const tiers = [...new Set(teams.map((t) => t.tier ?? 0))].sort((x, y) => x - y);
    const small = tiers.find((t) => teams.filter((x) => (x.tier ?? 0) === t).length < 2);
    if (small !== undefined) return `The ${PL_TIER_WORDS[small]} tier needs 2 teams.`;
    const first = typeof b.first === 'number' && Number.isFinite(b.first) ? b.first : null;
    if (first !== null && (first < now - 60_000 || first > now + 60 * DAY)) return 'Pick a first match time in the next 60 days.';
    /* (both ways the same wall clock time in the league's zone each week, across a clock change); tiers below the top
       play on their own nights (settings.nights: Minor, Novice) at the league's time */
    const nights = this.settingsOf(s).nights;
    const at = (week: number, tier: number) => {
      if (tier > 0) return nightAt(first !== null ? Math.max(now, first) : now, nights[tier - 1] ?? PLD.nights[tier], l.hour, l.minute, l.tz, week - 1);
      return first !== null ? weeksLater(Math.max(now, first), week - 1, l.tz) : nightAt(now, l.night, l.hour, l.minute, l.tz, week - 1);
    };
    const plan = tiers.flatMap((t) => seasonPlan(teams.filter((x) => (x.tier ?? 0) === t).map((x) => x.id)).map((m) => ({ ...m, tier: t })));
    /* (one transaction: the schedule, the season running and its drafts closed) */
    atomic(this.sql, () => {
      for (const m of plan) this.sql.run('INSERT INTO pl_matches (season, tier, week, kind, a, b, at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', s.id, m.tier, m.week, m.kind, m.a, m.b, at(m.week, m.tier), 'wait');
      this.sql.run("UPDATE pl_seasons SET status = 'running', started = ? WHERE id = ?", now, s.id);
      this.sql.run("UPDATE pl_draft SET status = 'done', deadline = 0, ended = ? WHERE season = ? AND status != 'done'", now, s.id);
    });
    for (const r of roster) notify(this.sql, r.user, 'notice', null, { text: `${l.name} Season ${s.n} is on. Your team: ${teams.find((t) => t.id === r.team)?.name ?? '?'}.`, join: `/leagues/${l.slug}` });
    this.hooks.wake?.(this.nextWake(now));
    return plan.length;
  }

  
  /* a league manager sets game n of a match (a result, or void); the room's own record for it is refused from then on */
  setGame(s: PlSeasonRow, id: number, b: Record<string, unknown>, now = Date.now()): { m: PlMatchRow; text: string } | string {
    if (s.status !== 'running' && s.status !== 'done') return 'This season isn’t running.';
    const m = this.sql.get<PlMatchRow>('SELECT * FROM pl_matches WHERE id = ? AND season = ?', id, s.id);
    if (!m) return 'No such match.';
    if (m.a === null || m.b === null) return 'Both teams aren’t known yet.';
    const games = this.settingsOf(s).games;
    /* (a final may have one deciding game past the count) */
    const n = int(b.n, 1, games + (m.kind === 'final' ? 1 : 0), 1);
    const isVoid = b.void === true;
    if (!isVoid && b.winner !== 'a' && b.winner !== 'b') return 'Pick the winner.';
    const sc = Array.isArray(b.score) && b.score.length === 2 ? [int(b.score[0], 0, 99, 0), int(b.score[1], 0, 99, 0)] : [0, 0];
    const ot = !isVoid && b.ot === true;
    const status = isVoid ? 'void' : 'done', winner = isVoid ? null : (b.winner as PlSide);
    /* the checks and the write together: a room's record or the tick can't come between */
    const r = atomic(this.sql, (): { before: string; room: string } | string => {
      const all = this.sql.all<PlGameRow>('SELECT * FROM pl_games WHERE match = ? ORDER BY n', m.id);
      const had = all.find((g) => g.n === n);
      /* an earlier game still on: settle it first, or game n would open another game past the count */
      const on = all.find((g) => g.n < n && g.status === 'live');
      if (on) return `Game ${on.n} is still on. Set or void it first.`;
      if (!had && all.filter((g) => g.n < n).length < n - 1) return `Set game ${n - 1} first.`;
      if (n > games && !had && nextGameN(m.kind, games, all) !== n) return 'A deciding game is only for a level final.';
      const before = had ? `${had.status}${had.winner ? ` ${had.winner.toUpperCase()} ${had.score_a}-${had.score_b}${had.ot ? ' OT' : ''}` : ''}${had.forfeit ? ` forfeit ${had.forfeit}` : ''}` : 'none';
      if (had) {
        this.sql.run('UPDATE pl_games SET status = ?, winner = ?, score_a = ?, score_b = ?, ot = ?, forfeit = NULL, manual = 1, ended = ? WHERE id = ?', status, winner, sc[0], sc[1], ot ? 1 : 0, now, had.id);
      } else {
        const set = this.settingsOf(s);
        this.sql.run('INSERT INTO pl_games (match, n, map, room, red, status, opened, ended, score_a, score_b, winner, ot, manual) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', m.id, n, set.maps[0] ?? '', '', n % 2 ? 'a' : 'b', status, now, now, sc[0], sc[1], winner, ot ? 1 : 0, 1);
      }
      if (m.status === 'wait') this.sql.run("UPDATE pl_matches SET status = 'live' WHERE id = ?", m.id);
      /* (a final already over: its champion follows the fix) */
      if (m.status === 'done') this.crown(s.id, m.id);
      return { before, room: had?.room ?? '' };
    });
    if (typeof r === 'string') return r;
    if (r.room) this.live.delete(r.room);
    this.hooks.wake?.(now + 1000);
    const after = isVoid ? 'void' : `done ${winner!.toUpperCase()} ${sc[0]}-${sc[1]}${ot ? ' OT' : ''}`;
    return { m, text: `match ${m.id} game ${n}: ${r.before} → ${after}` };
  }

  /* Every live game void, every waiting or live match and every draft done with the season, in one transaction:
     nothing is left Live, nothing due for the tick or the alarm. A room still open learns it at its next seat ask (`over`: it plays
     on as nothing and its record is refused); World has no call that closes a room. */
  cancel(s: PlSeasonRow, now = Date.now()): string | null {
    if (s.status !== 'signup' && s.status !== 'running') return 'This season is over.';
    const rooms = atomic(this.sql, () => {
      const live = this.sql.all<{ room: string }>("SELECT g.room FROM pl_games g JOIN pl_matches m ON m.id = g.match WHERE m.season = ? AND g.status = 'live'", s.id);
      this.sql.run("UPDATE pl_games SET status = 'void', ended = ? WHERE status = 'live' AND match IN (SELECT id FROM pl_matches WHERE season = ?)", now, s.id);
      this.sql.run("UPDATE pl_matches SET status = 'done' WHERE season = ? AND status != 'done'", s.id);
      this.sql.run("UPDATE pl_draft SET status = 'done', deadline = 0, ended = ? WHERE season = ? AND status != 'done'", now, s.id);
      this.sql.run("UPDATE pl_seasons SET status = 'cancelled', ended = ? WHERE id = ?", now, s.id);
      return live.map((g) => g.room);
    });
    for (const r of rooms) this.live.delete(r);
    return null;
  }

  
  /* ---------- routes ---------- */

  async route(req: Request, path: string, user: UserRow | null, region = 'wnam'): Promise<Response | null> {
    const admin = false;
    if (path !== '/api/leagues' && !path.startsWith('/api/leagues/')) return null;
    if (!this.on) return json(404, { error: 'Not found.' });
    const now = Date.now();
    await this.tick(now);
    const method = req.method;
    const url = new URL(req.url);
    let b: Record<string, unknown> = {};
    if (method === 'POST') {
      const text = await req.text();
      if (text.length > 4000) return json(413, { error: 'Too large.' });
      try {
        const o = JSON.parse(text || '{}');
        b = o && typeof o === 'object' ? o : {};
      } catch {
        b = {};
      }
    }

    

    if (path === '/api/leagues' && method === 'GET') {
      /* (an old address's row is never a league of its own: store.ts plSchema) */
      const rows = this.sql.all<PlLeagueRow>('SELECT * FROM pl_leagues ORDER BY id LIMIT 20').filter((l) => !PL_SLUG_ALIAS[l.slug]);
      const leagues: PlLeagueCard[] = rows.map((l) => {
        const s = this.seasonOf(l);
        return { slug: l.slug, name: l.name, long: plLong(l.slug), season: s ? { n: s.n, status: s.status as PlSeasonStatus } : null };
      });
      const pick = plPick(region);
      return json(200, { leagues, pick: leagues.some((x) => x.slug === pick) ? pick : leagues[0]?.slug ?? null });
    }
    const pm = /^\/api\/leagues\/([a-z0-9-]{1,16})(?:\/(schedule|signup|leave|draft(?:\/pick)?|team\/(\d+)(\/(?:name|co|add))?|match\/(\d+)))?$/.exec(path);
    if (!pm) return json(404, { error: 'Not found.' });
    const n = Number(url.searchParams.get('season')) || null;
    const tierAsked = plTier(url.searchParams.get('tier'));
    if (pm[2] === 'draft' && method === 'GET') {
      /* (the poll: 90 a minute a viewer, an account or a signed-out page's own token, 1,800 an address; the page polls
         every 2 s, every 10 s past PLD.watchCap viewers) */
      const ip = req.headers.get('cf-connecting-ip') ?? 'local';
      const tok = url.searchParams.get('t') ?? '';
      const key = user ? `u${user.id}` : TOKEN_RE.test(tok) ? `ip:${ip}:${tok}` : `ip:${ip}`;
      if (limited(`pldv:${key}`, POLL_MAX, limit('index.pldv.ms')) || (!user && limited(`pldva:${ip}`, POLL_ADDR_MAX, limit('index.pldva.ms')))) return json(429, { error: 'Slow down a little.' });
      const v = url.searchParams.get('v');
      const pool = url.searchParams.get('pool') === '1';
      /* (nothing changed: answered from one read, before the league, season or view is built) */
      if (v !== null && !pool && Number.isInteger(Number(v))) {
        const same = pollSame(this.sql, plSlug(pm[1]), n, tierAsked, Number(v), key, now);
        if (same) return json(200, same);
      }
      const l = this.leagueBySlug(pm[1]);
      if (!l) return json(404, { error: 'No such league.' });
      const s = this.seasonOf(l, n);
      if (!s) return json(404, { error: 'No season yet.' });
      if (!this.tiered(s)) return json(404, { error: 'Not found.' });
      const ids = (url.searchParams.get('ids') ?? '').split(',').map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 20);
      return json(200, draftView(this.ctx, this.leagueView(l), this.seasonFull(l, s), s, this.tierOf(s, tierAsked), user, !!user && can(this.sql, user, 'leagues'), { v: v === null ? undefined : Number(v), pool, key, ...(pool && ids.length ? { only: ids } : {}) }, now));
    }
    const l = this.leagueBySlug(pm[1]);
    if (!l) return json(404, { error: 'No such league.' });
    if (method === 'GET') {
      if (!pm[2]) return json(200, this.home(l, user, n, now, tierAsked));
      if (pm[2] === 'schedule') return json(200, this.schedule(l, n, tierAsked));
      if (pm[2] === 'draft/pick') return json(405, { error: 'Not allowed.' });
      if (pm[3] && !pm[4]) {
        const t = this.teamPage(l, Number(pm[3]), user);
        return t ? json(200, t) : json(404, { error: 'No such team.' });
      }
      if (pm[5]) {
        const m = this.matchPage(l, Number(pm[5]));
        return m ? json(200, m) : json(404, { error: 'No such match.' });
      }
      return json(405, { error: 'Not allowed.' });
    }
    if (method !== 'POST') return json(405, { error: 'Not allowed.' });
    if (!user) return json(401, { error: 'Sign in first.' });
    if (limited(`pl:${user.id}`, limit('index.pl.count'), limit('index.pl.ms'))) return json(429, { error: 'Slow down a little.' });
    if (pm[2] === 'draft/pick') {
      const s = this.seasonOf(l);
      if (!s) return json(404, { error: 'No season yet.' });
      if (!this.tiered(s)) return json(404, { error: 'Not found.' });
      const tier = this.tierOf(s, plTier(b.tier));
      const err = pick(this.ctx, s, tier, user, b, now);
      const view = draftView(this.ctx, this.leagueView(l), this.seasonFull(l, s), s, tier, user, can(this.sql, user, 'leagues'), { pool: true, key: `u${user.id}` }, now);
      return err ? json(400, { error: err, view }) : json(200, view);
    }
    if (pm[2] === 'signup' || pm[2] === 'leave') {
      const err = pm[2] === 'signup' ? this.signup(l, user, b, now) : this.leave(l, user);
      return err ? json(400, { error: err }) : json(200, this.home(l, user, null, now));
    }
    if (pm[3] && pm[4]) {
      const t = this.sql.get<PlTeamRow>('SELECT * FROM pl_teams WHERE id = ?', Number(pm[3]));
      const s = t ? this.seasonRow(t.season) : null;
      if (!t || !s || s.league !== l.id) return json(404, { error: 'No such team.' });
      if (pm[4] !== '/name' && !this.tiered(s)) return json(404, { error: 'Not found.' });
      if (pm[4] === '/add') {
        const err = addFree(this.ctx, s, t, user, b, now);
        return err ? json(400, { error: err }) : json(200, this.teamPage(l, t.id, user));
      }
      if (pm[4] === '/co') {
        if (t.captain !== user.id) return json(403, { error: 'Only the captain names a co-captain.' });
        if (s.status !== 'signup' && s.status !== 'running') return json(400, { error: 'This season is over.' });
        const name = typeof b.name === 'string' ? b.name.trim() : '';
        const u = name ? this.db.userByName(name) : null;
        if (name && (!u || u.id === t.captain || !this.sql.get('SELECT 1 x FROM pl_roster WHERE team = ? AND user = ?', t.id, u.id))) return json(400, { error: 'Pick a player on your team.' });
        this.sql.run('UPDATE pl_teams SET co = ? WHERE id = ?', u?.id ?? 0, t.id);
        return json(200, this.teamPage(l, t.id, user));
      }
      if (t.captain !== user.id) return json(403, { error: 'Only the captain renames the team.' });
      if (s.status !== 'signup' && s.status !== 'running') return json(400, { error: 'This season is over.' });
      const name = cleanTeamName(b.name);
      const bad = nameProblem(name);
      if (bad) return json(400, { error: bad });
      if (this.sql.get('SELECT 1 x FROM pl_teams WHERE season = ? AND lower(name) = lower(?) AND id != ?', s.id, name, t.id)) return json(400, { error: 'Another team has that name.' });
      this.sql.run('UPDATE pl_teams SET name = ? WHERE id = ?', name, t.id);
      return json(200, this.teamPage(l, t.id, user));
    }
    return json(405, { error: 'Not allowed.' });
  }
}
