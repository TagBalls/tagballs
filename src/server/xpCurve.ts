/* Moving every account to a new degree curve (shared/protocol.ts xpForLevel) once per change: each keeps its degree
   and how far it was toward the next one, at the new curve's XP. Runs on World start, guarded by site settings. */
import type { Sql } from './db';
import { MAX_DEGREE, xpForLevel, xpForLevelV1, xpForLevelV2 } from '../shared/protocol';

type Curve = (n: number) => number;
const levelOn = (curve: Curve, xp: number) => {
  let n = 0;
  while (n < MAX_DEGREE && curve(n + 1) <= xp) n++;
  return n;
};

/* the same degree and progress, moved from one curve to another */
function moveXp(oldXp: number, from: Curve, to: Curve) {
  const L = levelOn(from, oldXp);
  if (L >= MAX_DEGREE) return Math.max(oldXp, to(MAX_DEGREE));
  const a = from(L), b = from(L + 1);
  const frac = b > a ? Math.min(1, Math.max(0, (oldXp - a) / (b - a))) : 0;
  return Math.round(to(L) + frac * (to(L + 1) - to(L)));
}

export function migrateXpCurve(sql: Sql) {
  /* this runs early in makeDb: make sure the tables it reads and writes exist */
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  if (!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'")) return;
  const step = (key: string, from: Curve, to: Curve) => {
    if (sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', key)) return;
    const users = sql.all<{ id: number; xp: number }>('SELECT id, xp FROM users WHERE xp > 0');
    for (const u of users) sql.run('UPDATE users SET xp = ? WHERE id = ?', moveXp(u.xp, from, to), u.id);
    sql.run('INSERT OR REPLACE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', key, String(users.length), Date.now());
  };
  step('xp-curve-v2', xpForLevelV1, xpForLevelV2);
  step('xp-curve-v3', xpForLevelV2, xpForLevel);
  recountXp(sql);
}

const hasTable = (sql: Sql, t: string) => !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", t);

export function xpGrantsSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS xp_grants (user_id INTEGER NOT NULL, xp INTEGER NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS xp_grants_user ON xp_grants(user_id)');
}

/* An account's XP as its records add up: every saved game's XP, leaderboard awards, the legacy reward and unsaved
   games' grants */
function earnedXp(sql: Sql, userId: number) {
  const sum = (t: string, col = 'xp') => (hasTable(sql, t) ? Number(sql.get<{ n: number | null }>(`SELECT SUM(${col}) AS n FROM ${t} WHERE user_id = ?`, userId)?.n ?? 0) : 0);
  return sum('game_players') + sum('leader_awards') + sum('tp_legacy_claims') + sum('xp_grants');
}

function recountXp(sql: Sql) {
  if (sql.get<{ value: string }>("SELECT value FROM site_settings WHERE key = 'xp-recount-v3'")) return;
  sql.exec('CREATE TABLE IF NOT EXISTS xp_recount (user_id INTEGER PRIMARY KEY, old_xp INTEGER NOT NULL, new_xp INTEGER NOT NULL, at INTEGER NOT NULL)');
  xpGrantsSchema(sql);
  const now = Date.now();
  let moved = 0;
  const cols = sql.all<{ name: string }>("SELECT name FROM pragma_table_info('users')").map((c) => c.name);
  const users = sql.all<{ id: number; xp: number; prestige?: number | null }>(`SELECT id, xp${cols.includes('prestige') ? ', prestige' : ''} FROM users WHERE xp > 0`);
  for (const u of users) {
    if (Number(u.prestige ?? 0) > 0) continue;
    const earned = Math.max(0, Math.round(earnedXp(sql, u.id)));
    if (earned >= u.xp) continue;
    sql.run('INSERT OR REPLACE INTO xp_recount (user_id, old_xp, new_xp, at) VALUES (?, ?, ?, ?)', u.id, u.xp, earned, now);
    sql.run('UPDATE users SET xp = ? WHERE id = ?', earned, u.id);
    moved++;
  }
  sql.run("INSERT OR REPLACE INTO site_settings (key, value, updated) VALUES ('xp-recount-v3', ?, ?)", String(moved), now);
}
