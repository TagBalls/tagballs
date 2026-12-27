/* The profile's stats by period and its 30-day bars (shared/profileDays.ts has the shapes and the why).

   Read, never written: the saved games (game_players, index gp_user on user_id, ended) and the play days
   (play_days, one row a player a day played, written by playTime.ts notePlayTime when a game is recorded). So a
   recorded game costs nothing more than it did.

   Cost of a read (World keeps it with the profile's other stats a minute, hotCache.ts, dropped when the player's
   next game is saved): playTimeOf's one range over the player's play days, one range of at most STRIP_DAYS rows of
   them, and one statement of up to four indexed ranges over their saved games since the period starts (today, the
   week from Monday, the month, the season: at most the 13-week season's games). A player with 30 games a day reads
   at most ~3,900 index rows; most read a few dozen.

   Who sees what (daysShown):
   - the player: their own calendar (profileDaysOf: play days in their time zone, every game they played);
   - others, when shown: UTC days from saved games only (profileDaysPub), so no day boundary of the player's zone shows;
   - others, when not shown (the player is under 13, turned "Show my activity" off, or blocked the viewer): nothing by
     day or by game time. The block is { hidden }, the "By period" table loses today, week and month (maskWindows), and
     every list and all-time number stops at the start of the current UTC day (asOfDay): History, Recent games, ranked
     results and the rating graph without times or game numbers (hiddenRows), totals and windows as of that day
     (totalsBefore; history.ts statTables `before`). So reading again and again cannot date a game. The profile route
     already refuses an under-13's or a leaving account's profile to others (privacy.ts privacyRefusal); this is
     checked again here so the rule holds wherever the numbers go. */
import type { Db, Sql, UserRow } from './db';
import { isKid } from './privacy';
import { allows } from './privacyChoices';
import { playTimeOf, tzOf } from './playTime';
import { periodStarts } from '../shared/playTime';
import { TICK_RATE } from '../shared/constants';
import { seasonAt, seasonStart } from '../shared/seasons';

import { STRIP_DAYS, PLAY_DAYS_FROM, dayStartMs, showsDays, type ProfileDays, type ProfileDaysOut, type RangeTotals } from '../shared/profileDays';
import type { PlayPair } from '../shared/playTime';

const SUMS = `COUNT(*) games, COALESCE(SUM(result = 1), 0) wins, COALESCE(SUM(result = -1), 0) losses, COALESCE(SUM(result = 0), 0) ties,
  COALESCE(SUM(captures), 0) captures, COALESCE(SUM(grabs), 0) grabs, COALESCE(SUM(tags), 0) tags, COALESCE(SUM(returns), 0) returns,
  COALESCE(SUM(hold), 0) hold, COALESCE(SUM(prevent), 0) prevent, COALESCE(SUM(pops), 0) pops, COALESCE(SUM(powerups), 0) powerups,
  COALESCE(SUM(bombs), 0) bombs, COALESCE(SUM(play), 0) play`;
const ZERO: RangeTotals = { games: 0, wins: 0, losses: 0, ties: 0, captures: 0, grabs: 0, tags: 0, returns: 0, hold: 0, prevent: 0, pops: 0, powerups: 0, bombs: 0, play: 0 };

/* the player's saved games since each start (ms), summed: one statement, one indexed range per period */
function savedSince(sql: Sql, userId: number, starts: Record<string, number>): Record<string, RangeTotals> {
  const keys = Object.keys(starts);
  const out: Record<string, RangeTotals> = {};
  for (const k of keys) out[k] = { ...ZERO };
  if (!keys.length) return out;
  const q = keys.map(() => `SELECT ? k, ${SUMS} FROM game_players WHERE user_id = ? AND ended >= ?`).join(' UNION ALL ');
  for (const r of sql.all<RangeTotals & { k: string }>(q, ...keys.flatMap((k) => [k, userId, starts[k]]))) {
    const { k, ...v } = r;
    out[k] = v;
  }
  return out;
}

/* The block for one player at `now`, the same whoever looks (the profile's cached stats half) */
export function profileDaysOf(db: Db, userId: number, now = Date.now()): ProfileDays {
  const tz = tzOf(db.sql, userId);
  /* (fills the player's past from saved games the first time, playTime.ts) */
  const play = playTimeOf(db, userId, now);
  const ext = {};
  const n = seasonAt(now, ext);
  const p = periodStarts(now, tz, n > 0 ? seasonStart(n, ext) : null);
  const starts: Record<string, number> = { today: dayStartMs(p.today, tz), week: dayStartMs(p.week, tz), month: dayStartMs(p.month, tz) };
  if (p.season !== null) starts.season = dayStartMs(p.season, tz);
  const s = savedSince(db.sql, userId, starts);
  const g = new Array<number>(STRIP_DAYS).fill(0), secs = new Array<number>(STRIP_DAYS).fill(0);
  const first = p.today - STRIP_DAYS + 1;
  for (const r of db.sql.all<{ day: number; secs: number; games: number }>('SELECT day, secs, games FROM play_days WHERE user_id = ? AND day >= ? AND day <= ?', userId, first, p.today)) {
    g[r.day - first] = r.games;
    secs[r.day - first] = r.secs;
  }
  return { saved: { today: s.today, week: s.week, month: s.month, season: s.season ?? null }, play, strip: { end: p.today, g, s: secs }, since: PLAY_DAYS_FROM };
}

/* the player has blocked the viewer (social.ts blocks) */
const blocks = (sql: Sql, ownerId: number, viewerId: number) => !!sql.get('SELECT 1 x FROM blocks WHERE user_id = ? AND blocked_id = ?', ownerId, viewerId);

export function daysShown(sql: Sql, owner: UserRow, viewer: UserRow | null): boolean {
  if (viewer && viewer.id === owner.id) return true;
  if (isKid(owner) || !showsDays(owner.settings)) return false;
  /* and Who can see when I'm online and what I'm playing (privacyChoices.ts): today's games and times are that too */
  if (!allows(sql, owner, viewer, 'onlineWho')) return false;
  return !(viewer && blocks(sql, owner.id, viewer.id));
}

export function profileDaysPub(db: Db, userId: number, all: Readonly<Record<string, number>>, now = Date.now()): ProfileDays {
  const ext = {};
  const n = seasonAt(now, ext);
  const p = periodStarts(now, 'UTC', n > 0 ? seasonStart(n, ext) : null);
  const starts: Record<string, number> = { today: p.today * 864e5, week: p.week * 864e5, month: p.month * 864e5 };
  if (p.season !== null) starts.season = p.season * 864e5;
  const s = savedSince(db.sql, userId, starts);
  const pair = (r: RangeTotals): PlayPair => [Math.round(r.play / TICK_RATE), r.games];
  const g = new Array<number>(STRIP_DAYS).fill(0), secs = new Array<number>(STRIP_DAYS).fill(0);
  const first = p.today - STRIP_DAYS + 1;
  for (const r of db.sql.all<{ d: number; n: number; play: number }>('SELECT ended / 86400000 d, COUNT(*) n, COALESCE(SUM(play), 0) play FROM game_players WHERE user_id = ? AND ended >= ? GROUP BY d', userId, first * 864e5)) {
    const i = r.d - first;
    if (i < 0 || i >= STRIP_DAYS) continue;
    g[i] = r.n;
    secs[i] = Math.round(r.play / TICK_RATE);
  }
  return {
    saved: { today: s.today, week: s.week, month: s.month, season: s.season ?? null },
    play: { today: pair(s.today), week: pair(s.week), month: pair(s.month), season: s.season ? pair(s.season) : null, all: [Math.round((all.play ?? 0) / TICK_RATE), all.games ?? 0] },
    strip: { end: p.today, g, s: secs },
    since: PLAY_DAYS_FROM,
    utc: true,
  };
}

/* what `viewer` gets of the block: `self` the player's own calendar, `pub` others' UTC view; hidden: nothing by day */
export function daysFor(own: () => ProfileDays, pub: ProfileDays, who: 'self' | 'shown' | 'hidden'): ProfileDaysOut {
  return who === 'self' ? own() : who === 'shown' ? pub : { hidden: true };
}

/* the career totals (db.ts careerTotals' columns) as of `before`: today's games (an indexed range from `before`) taken
   off the kept totals, so no second full read */
const TOT = ['games', 'wins', 'losses', 'captures', 'grabs', 'tags', 'pops', 'returns', 'hold', 'prevent', 'powerups', 'bombs', 'play', 'score', 'bot_tags'] as const;
export function totalsBefore<T extends Record<string, number>>(sql: Sql, userId: number, totals: T, before: number): T {
  const r = sql.get<Record<string, number>>(
    `SELECT COUNT(*) games, ${TOT.slice(1).map((k) => (k === 'wins' ? 'COALESCE(SUM(result = 1), 0) wins' : k === 'losses' ? 'COALESCE(SUM(result = -1), 0) losses' : `COALESCE(SUM(${k}), 0) ${k}`)).join(', ')} FROM game_players WHERE user_id = ? AND ended >= ?`,
    userId, before,
  ) ?? {};
  const out: Record<string, number> = { ...totals };
  for (const k of TOT) if (typeof out[k] === 'number') out[k] = Math.max(0, out[k] - (r[k] ?? 0));
  return out as T;
}

/* the profile's Recent games for a viewer who may not see days: games before `before`, in order, without the game
   number (numbers rise with time, so any public game near one dates it) or its time */
export const recentBefore = (sql: Sql, userId: number, before: number) =>
  sql.all(
    `SELECT g.map_id, g.map_name, g.mode, g.red, g.blue, gp.team, gp.result, gp.captures, gp.tags, gp.returns, gp.score
     FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ? AND gp.ended < ? ORDER BY gp.ended DESC LIMIT 15`,
    userId, before,
  );

/* rows without what dates them: `at`, `ended`, game numbers (`id`, `game`) and a game's length (`secs`) */
export function hiddenRows<T extends Record<string, unknown>>(rows: readonly T[]): Omit<T, 'at' | 'ended' | 'id' | 'game' | 'secs'>[] {
  return rows.map((r) => {
    const { at: _a, ended: _e, id: _i, game: _g, secs: _s, ...rest } = r;
    return rest;
  });
}

/* the "By period" table (history.ts statTables windows) without its day-level columns for a viewer who may not see them */
export function maskWindows<W extends Record<string, unknown>>(w: W, shown: boolean): W | Omit<W, 'today' | 'week' | 'month'> {
  if (shown) return w;
  const { today: _t, week: _w, month: _m, ...rest } = w;
  return rest;
}
