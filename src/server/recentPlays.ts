import type { Db, Sql, UserRow } from './db';
import { insertRows } from './sqlChunks';
import { forgetOnRollback } from './sqlAtomic';
import { RECENT_MAX, type RecentPlay } from '../shared/recentPlays';

const RECENT_KEEP = 60;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

let made = new WeakSet<Sql>();
export function recentSchema(sql: Sql) {
  if (made.has(sql)) return;
  sql.exec('CREATE TABLE IF NOT EXISTS recent_plays (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, at INTEGER NOT NULL, map_id TEXT NOT NULL, map_name TEXT NOT NULL, mode TEXT NOT NULL, result TEXT NOT NULL, game_id INTEGER, ticks INTEGER NOT NULL, xp INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS recent_by_user ON recent_plays(user_id, at DESC)');
  made.add(sql);
}

export function notePlay(sql: Sql, userId: number, r: Omit<RecentPlay, 'id'>) {
  notePlays(sql, [{ userId, r }]);
}
/* several players' plays (a game end's): the rows in one statement, then each player's trim */
export function notePlays(sql: Sql, list: readonly { userId: number; r: Omit<RecentPlay, 'id'> }[]) {
  if (!list.length) return;
  recentSchema(sql);
  insertRows(sql, 'INSERT INTO recent_plays', ['user_id', 'at', 'map_id', 'map_name', 'mode', 'result', 'game_id', 'ticks', 'xp'], list.map(({ userId, r }) =>
    [userId, r.at, String(r.mapId).slice(0, 80), String(r.mapName).slice(0, 80), String(r.mode).slice(0, 40), String(r.result).slice(0, 8), r.game ?? null, Math.max(0, Math.round(r.ticks)), Math.max(0, Math.round(r.xp))]));
  for (const { userId } of list) trimPlays(sql, userId);
}
function trimPlays(sql: Sql, userId: number) {
  /* keep the newest RECENT_KEEP (by at, then id): with the player's count known, just the one oldest row goes */
  const known = playCounts.get(sql) ?? new Map<number, number>();
  if (!playCounts.has(sql) || known.size > 50_000) playCounts.set(sql, known.size > 50_000 ? new Map() : known);
  const n = known.has(userId) ? known.get(userId)! + 1 : null;
  if (n !== null && n <= RECENT_KEEP) return void known.set(userId, n);
  if (n === RECENT_KEEP + 1) sql.run('DELETE FROM recent_plays WHERE id = (SELECT id FROM recent_plays WHERE user_id = ? ORDER BY at ASC, id ASC LIMIT 1)', userId);
  else {
    sql.run('DELETE FROM recent_plays WHERE user_id = ? AND id NOT IN (SELECT id FROM recent_plays WHERE user_id = ? ORDER BY at DESC, id DESC LIMIT ?)', userId, userId, RECENT_KEEP);
    playCounts.get(sql)!.set(userId, Math.min(RECENT_KEEP, sql.get<{ n: number }>('SELECT COUNT(*) n FROM recent_plays WHERE user_id = ?', userId)?.n ?? 0));
    return;
  }
  playCounts.get(sql)!.set(userId, RECENT_KEEP);
}
/* each player's recent_plays count, per database: the table's only writers are notePlay and deleteRecentOf; a
   transaction rolled back forgets them (sqlAtomic.ts, as notify.ts counts) */
const playCounts = new WeakMap<Sql, Map<number, number>>();
forgetOnRollback((sql) => void playCounts.delete(sql));

function recentPlays(sql: Sql, userId: number, limit = RECENT_MAX): RecentPlay[] {
  recentSchema(sql);
  return sql
    .all<{ id: number; at: number; map_id: string; map_name: string; mode: string; result: string; game_id: number | null; ticks: number; xp: number }>(
      'SELECT id, at, map_id, map_name, mode, result, game_id, ticks, xp FROM recent_plays WHERE user_id = ? ORDER BY at DESC, id DESC LIMIT ?', userId, limit,
    )
    .map((r) => ({ id: r.id, at: r.at, mapId: r.map_id, mapName: r.map_name, mode: r.mode, result: r.result, ...(r.game_id ? { game: r.game_id } : {}), ticks: r.ticks, xp: r.xp }));
}

/* (an account's plays go with it: db.ts deleteUser) */
export function deleteRecentOf(sql: Sql, userId: number) {
  try {
    sql.run('DELETE FROM recent_plays WHERE user_id = ?', userId);
    playCounts.get(sql)?.delete(userId);
  } catch {
    /* no table yet */
  }
}

/* `mayOpen`: whether the viewer may open a map (a private map they can't open shows without its name or link) */
export async function recentRoute(ctx: { db: Db; user: UserRow | null; mayOpen?: (mapId: string) => boolean }, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/recent' || req.method !== 'GET') return null;
  if (!ctx.user) return json(401, { error: 'Sign in to see your recent games.' });
  const may = ctx.mayOpen ?? (() => true);
  const plays = recentPlays(ctx.db.sql, ctx.user.id).map((p) => (may(p.mapId) ? p : { ...p, mapId: '', mapName: 'Private map' }));
  return json(200, { plays });
}
