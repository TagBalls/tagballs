/* Play time (shared/playTime.ts): one row per player per day they played, in their own calendar.

   play_days (user_id, day, secs, games): `day` is the player's local date as a day number (settings.tz when the game
   was saved, UTC without one), so today, this week (Monday on), this month and the season are sums of whole rows and
   "today" is the player's today. A game over their midnight splits its seconds over both days; its game counts on the
   day it ended. Changing time zone moves only later games. Bounded: one row a player a day played (365 a year at most).
   Written once per game by World's record step (records.ts recordGame, its first step, for both a saved game and an XP
   only round): every account on a team with play time, the leavers the room reports (leaveLoss), custom, private and
   bot games included; spectators (no team, no play) and players with stats off write nothing. A replayed save writes
   nothing again: the game's key (its map, length, score and each account's play) is kept 48 hours in play_seen.

   History: finished games already saved hold each player's play (game_players.play), so a player's past is filled in
   once, the first time their play time is read or written (play_meta marks it; filled and marked in one synchronous
   step, so it runs once, and a step that never finished runs again whole). That past has no custom games, no XP only
   rounds and no games played with stats off (those were never saved per player); everything from the fill on counts.

   Cost: a save is one read of the players' time zones and one upsert per player (two over midnight), plus the first
   fill per player ever (one indexed read of their saved games grouped by hour). A read is one indexed range over the
   player's rows (one per day played) summed in one pass; the profile keeps it with its other stats (hotCache.ts). */
import type { Db, Sql } from './db';
import type { RecordPayload } from './records';
import { TEAM_SPEC, TICK_RATE } from '../shared/constants';
import { PLAY_TIME_ON, localDay, periodStarts, splitByDay, type PlayPair, type PlayTimeView } from '../shared/playTime';
import { cleanTz } from '../shared/reminders';
import { seasonAt, seasonStart } from '../shared/seasons';

import { IN_JSON, jsonList } from './sqlChunks';

const SEEN_MS = 48 * 3_600_000;
const PRUNE = 50;

export function playTimeSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS play_days (user_id INTEGER NOT NULL, day INTEGER NOT NULL, secs INTEGER NOT NULL, games INTEGER NOT NULL, PRIMARY KEY (user_id, day)) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS play_meta (user_id INTEGER PRIMARY KEY, filled INTEGER NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS play_seen (key TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS play_seen_at ON play_seen(at)');
}

/* account erasure (db.ts deleteUser) */
export function playTimeDrop(sql: Sql, userId: number) {
  sql.run('DELETE FROM play_days WHERE user_id = ?', userId);
  sql.run('DELETE FROM play_meta WHERE user_id = ?', userId);
}

export const tzOf = (sql: Sql, userId: number) => cleanTz(sql.get<{ tz: unknown }>("SELECT json_extract(settings, '$.tz') tz FROM users WHERE id = ?", userId)?.tz) ?? 'UTC';

const add = (sql: Sql, userId: number, day: number, secs: number, games: number) =>
  sql.run('INSERT INTO play_days (user_id, day, secs, games) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, day) DO UPDATE SET secs = secs + excluded.secs, games = games + excluded.games', userId, day, secs, games);

/* The player's saved games before `now`, into their days once (by the hour each ended, in their calendar today) */
function fillPlayTime(sql: Sql, userId: number, now: number, tz = tzOf(sql, userId)) {
  if (sql.get('SELECT 1 x FROM play_meta WHERE user_id = ?', userId)) return;
  const days = new Map<number, PlayPair>();
  for (const r of sql.all<{ h: number; t: number; n: number }>('SELECT ended / 3600000 h, SUM(play) t, COUNT(*) n FROM game_players WHERE user_id = ? AND ended < ? GROUP BY h', userId, now)) {
    const d = localDay(r.h * 3_600_000 + 1_800_000, tz).day;
    const v = days.get(d) ?? [0, 0];
    v[0] += Math.round(r.t / TICK_RATE);
    v[1] += r.n;
    days.set(d, v);
  }
  for (const [d, [s, n]] of days) add(sql, userId, d, s, n);
  sql.run('INSERT INTO play_meta (user_id, filled) VALUES (?, ?)', userId, now);
}

/* each account's play this game in ticks: on a team, stats on, more than nothing; then the leavers the room reports */
function playOf(g: Pick<RecordPayload, 'players' | 'leaveLoss'>): Map<number, number> {
  const out = new Map<number, number>();
  for (const p of g.players ?? []) {
    if (typeof p.userId !== 'number' || p.team === TEAM_SPEC || p.statsOff) continue;
    const t = Math.floor(Number(p.stats?.playTicks) || 0);
    if (t > 0) out.set(p.userId, Math.max(t, out.get(p.userId) ?? 0));
  }
  for (const l of Array.isArray(g.leaveLoss) ? g.leaveLoss : []) {
    if (!l || !Number.isInteger(l.userId) || out.has(l.userId) || l.team === TEAM_SPEC) continue;
    const t = Math.floor(Number(l.stats?.playTicks) || 0);
    if (t > 0) out.set(l.userId, t);
  }
  return out;
}

/* FNV-1a over the game's map, length, score and each account's play: the same game sent twice has the same key */
function gameKey(g: Pick<RecordPayload, 'mapId' | 'ticks' | 'result'>, play: Map<number, number>): string {
  const s = `${g.mapId}|${g.ticks}|${(g.result?.score ?? []).join(',')}|${[...play].sort((a, b) => a[0] - b[0]).map(([u, t]) => `${u}:${t}`).join(',')}`;
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return `p${a.toString(36)}${b.toString(36)}${s.length.toString(36)}`;
}

/* A finished game (or a player who left it) into its players' days, once (records.ts recordGame) */
export function notePlayTime(db: Db, g: RecordPayload, now: number) {
  if (!PLAY_TIME_ON) return;
  const play = playOf(g);
  if (!play.size) return;
  const key = gameKey(g, play);
  const seen = db.sql.get<{ at: number }>('SELECT at FROM play_seen WHERE key = ?', key);
  if (seen && now - seen.at < SEEN_MS) return;
  db.sql.run('DELETE FROM play_seen WHERE key IN (SELECT key FROM play_seen WHERE at < ? ORDER BY at LIMIT ?)', now - SEEN_MS, PRUNE);
  db.sql.run('INSERT INTO play_seen (key, at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at', key, now);
  const tzs = new Map<number, string>();
  for (const r of db.sql.all<{ id: number; tz: unknown }>(`SELECT id, json_extract(settings, '$.tz') tz FROM users WHERE id IN ${IN_JSON}`, jsonList([...play.keys()]))) tzs.set(r.id, cleanTz(r.tz) ?? 'UTC');
  for (const [uid, ticks] of play) {
    const tz = tzs.get(uid);
    if (!tz) continue;
    fillPlayTime(db.sql, uid, now, tz);
    const parts = splitByDay(now, Math.round(ticks / TICK_RATE), tz);
    parts.forEach(([d, s], i) => add(db.sql, uid, d, s, i === 0 ? 1 : 0));
  }
}

/* The five periods for the profile, in the player's calendar at `now` */
export function playTimeOf(db: Db, userId: number, now = Date.now()): PlayTimeView {
  const tz = tzOf(db.sql, userId);
  fillPlayTime(db.sql, userId, now, tz);
  const ext = {};
  const n = seasonAt(now, ext);
  const p = periodStarts(now, tz, n > 0 ? seasonStart(n, ext) : null);
  /* (one pass over the player's rows: all time, then each period from its first day) */
  const from = [p.today, p.week, p.month, p.season ?? 0];
  const cols = ['t', 'w', 'm', 's'].map((k) => `COALESCE(SUM(CASE WHEN day >= ? THEN secs END), 0) ${k}, COALESCE(SUM(CASE WHEN day >= ? THEN games END), 0) ${k}g`).join(', ');
  const r = db.sql.get<Record<string, number>>(`SELECT COALESCE(SUM(secs), 0) a, COALESCE(SUM(games), 0) ag, ${cols} FROM play_days WHERE user_id = ?`, ...from.flatMap((d) => [d, d]), userId) ?? {};
  const pair = (s: string): PlayPair => [r[s] ?? 0, r[`${s}g`] ?? 0];
  return { today: pair('t'), week: pair('w'), month: pair('m'), season: p.season === null ? null : pair('s'), all: pair('a') };
}
