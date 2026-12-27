/* Public site numbers for the Home page. Real counts only, never padded.

 GET /api/stats → SiteStats (shared/sitestats.ts), cached for STATS_TTL so Home loads don't each hit the database

 Saved games (the games table) only exist when an account played, so guest games would go uncounted. game_log keeps
 one row per finished game that counts as a play (the same rule as map plays in records.ts: a person playing at the
 end, 30 s or longer, on a built-in or published map), guests included. It's filled from saved games the first time,
 so older days count only games with an account in them, and people without one are missing from their head count. */
import type { Db, Sql } from './db';
import { BUILTIN_BY_ID, LISTED_MAPS } from '../shared/maps';
import type { SiteStats } from '../shared/sitestats';
import type { LiveCounts } from './analytics';

const DAY = 86_400_000;
const STATS_TTL = 45_000;

export function siteStatsSchema(sql: Sql) {
  const had = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'game_log'");
  sql.exec('CREATE TABLE IF NOT EXISTS game_log (ended INTEGER NOT NULL, humans INTEGER NOT NULL, caps INTEGER NOT NULL, private INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS game_log_ended ON game_log(ended)');
  /* each game's line on Home's cards (popularLine): rows from before it have none and count for no line */
  if (!sql.all<{ name: string }>('PRAGMA table_info(game_log)').some((c) => c.name === 'line')) sql.exec('ALTER TABLE game_log ADD COLUMN line TEXT');
  if (had) return;
  /* the first time: the last week of saved games, with the accounts that played each */
  sql.run(
    `INSERT INTO game_log (ended, humans, caps, private)
     SELECT g.ended, (SELECT COUNT(*) FROM game_players p WHERE p.game_id = g.id), g.red + g.blue, g.private FROM games g WHERE g.ended >= ?`,
    Date.now() - 8 * DAY,
  );
}

/* one finished game (records.ts calls this for every play); `line`: its card on Home (homeLineOf), null for none */
export function logGame(sql: Sql, humans: number, caps: number, isPrivate: boolean, now = Date.now(), line: HomeLine | null = null) {
  sql.run('INSERT INTO game_log (ended, humans, caps, private, line) VALUES (?, ?, ?, ?, ?)', now, humans, caps, isPrivate ? 1 : 0, line);
  /* a month is plenty for these numbers */
  if (Math.random() < 0.01) sql.run('DELETE FROM game_log WHERE ended < ?', now - 30 * DAY);
}

/* Home's cards: the three key games and Mini-games (ui/keyModes.tsx) */
type HomeLine = 'ctf' | 'gravity' | 'egg' | 'mini';
/* a game's card: a gravity map is Gravity games, a flag map Capture the flag (either kind), Eggball's, and every
   mini-game, Duel, OFM, Knockout or Boostball the Mini-games card; a Hangout is no game */
export function homeLineOf(o: { mode: string; gravity?: boolean }): HomeLine | null {
  if (o.mode === 'hang') return null;
  if (o.gravity) return 'gravity';
  if (o.mode === 'ctf' || o.mode === 'nf') return 'ctf';
  if (o.mode === 'egg') return 'egg';
  return 'mini';
}

const POPULAR_TTL = 3_600_000;
let popular: { at: number; db: Db; line: HomeLine | null } | null = null;
export function popularLine(db: Db, now = Date.now()): HomeLine | null {
  if (popular && popular.db === db && now - popular.at < POPULAR_TTL) return popular.line;
  backfillLines(db, now);
  const rows = db.sql.all<{ line: HomeLine; n: number }>('SELECT line, COUNT(*) n FROM game_log WHERE ended >= ? AND humans > 0 AND line IS NOT NULL GROUP BY line ORDER BY n DESC LIMIT 2', now - 7 * DAY);
  const line = rows.length && rows[0].n > 0 && (rows.length < 2 || rows[1].n < rows[0].n) ? rows[0].line : null;
  popular = { at: now, db, line };
  return line;
}

/* Plays logged before game_log had its line: once, the last 8 days of them get their card where the game is known. A
   row has no map or mode of its own, but a game with an account in it was also saved to games at the same moment
   (records.ts: the same `now`), and that row has both. Guest-only games (no games row) and games on a map that's gone
   stay without a card. One bounded pass, the first time popularLine works the answer out, marked done in
   site_settings so it never runs again. Returns how many rows got a card. */
const BACKFILL_KEY = 'game_log_line_backfill';
const BACKFILL_MAX = 20_000;
function backfillLines(db: Db, now = Date.now()): number {
  const sql = db.sql;
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  if (sql.get('SELECT 1 FROM site_settings WHERE key = ?', BACKFILL_KEY)) return 0;
  sql.exec('CREATE INDEX IF NOT EXISTS games_ended_map ON games(ended, map_id)');
  const rows = sql.all<{ id: number; mode: string; map: string }>(
    'SELECT l.rowid id, g.mode mode, g.map_id map FROM game_log l JOIN games g ON g.ended = l.ended WHERE l.line IS NULL AND l.ended >= ? LIMIT ?',
    now - 8 * DAY,
    BACKFILL_MAX,
  );
  let n = 0;
  for (const r of rows) {
    const builtin = BUILTIN_BY_ID[r.map];
    if (!builtin && !sql.get('SELECT 1 FROM maps WHERE id = ?', r.map)) continue;
    const line = homeLineOf({ mode: r.mode, gravity: !!builtin?.gravity });
    if (line) n += sql.run('UPDATE game_log SET line = ? WHERE rowid = ? AND line IS NULL', line, r.id).changes;
  }
  sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', BACKFILL_KEY, String(n), now);
  return n;
}

let cached: { at: number; db: Db; data: Omit<SiteStats, 'online' | 'inGames'> } | null = null;

/* live counts are in memory already, so they're fresh every time; the database part is cached */
export function siteStats(db: Db, live: LiveCounts, hidden: Set<string>, now = Date.now()): SiteStats {
  if (!cached || cached.db !== db || now - cached.at > STATS_TTL) {
    const sql = db.sql;
    const n = (q: string, ...args: unknown[]) => sql.get<{ n: number | null }>(q, ...args)?.n ?? 0;
    const day = sql.get<{ games: number; caps: number | null }>('SELECT COUNT(*) games, SUM(caps) caps FROM game_log WHERE ended >= ?', now - DAY)!;
    const week = sql.get<{ games: number; humans: number | null }>('SELECT COUNT(*) games, AVG(NULLIF(humans, 0)) humans FROM game_log WHERE ended >= ?', now - 7 * DAY)!;
    const builtin = LISTED_MAPS.filter((m) => !hidden.has(m.id)).length;
    /* community maps anyone can find: unlisted and private ones aren't counted (mapVisibility.ts) */
    const published = n("SELECT COUNT(*) n FROM maps WHERE visibility = 'public'");
    cached = {
      at: now,
      db,
      data: {
        registered: n('SELECT COUNT(*) n FROM users'),
        gamesDay: day.games,
        gamesWeek: week.games,
        capsDay: day.caps ?? 0,
        /* people per game over 7 days, one decimal; null with no games to average */
        playersPerGame: week.games && week.humans !== null ? Math.round(week.humans * 10) / 10 : null,
        maps: { builtin, published, total: builtin + published },
        at: now,
      },
    };
  }
  return { ...cached.data, online: live.online, inGames: live.inGames };
}
