import type { Sql } from '../db';
import { PL_LEAGUES, PL_SLUG_ALIAS } from '../../shared/playerLeague';

export interface PlLeagueRow { id: number; slug: string; name: string; region: string; night: number; hour: number; minute: number; tz: string; created: number }
/* champion: the final's winner once it is over (0: none yet) */
export interface PlSeasonRow { id: number; league: number; n: number; status: string; settings: string; seed: number; created: number; started: number; ended: number; champion: number }
/* held: another sign-up of the season on this one's network (its user id), waiting for a League manager; 0: not held */
/* novice_only: asked for the Novice draft only; cmin: competitive minutes when last counted (-1: not yet) */
export interface PlSignupRow { season: number; user: number; nights: number; captain: number; at: number; held: number; novice_only: number; cmin: number }
/* tier: 0 Major, 1 Minor, 2 Novice; co: the co-captain the captain named (0: none) */
export interface PlTeamRow { id: number; season: number; name: string; color: string; captain: number | null; seed: number; tier: number; co: number }
/* since: when the player joined the roster (the longest there takes over from a captain who leaves) */
export interface PlRosterRow { team: number; season: number; user: number; role: string; since: number }
/* noticed: the last "ready" notice to its rosters (one a day at most) */
export interface PlMatchRow { id: number; season: number; tier: number; week: number; kind: string; a: number | null; b: number | null; at: number; status: string; moved: number; noticed: number }
/* extra: extra turns for released picks (JSON, shared/playerLeagueDraft.ts PlExtra[]) */
export interface PlDraftRow { season: number; tier: number; status: string; ord: string; rounds: number; pick_ms: number; deadline: number; left_ms: number; misses: string; seed: number; ver: number; started: number; ended: number; extra: string }
/* n: the draft's pick number (null: a free agent a captain added); gone: released (the player was removed mid-draft) */
export interface PlPickRow { season: number; tier: number; n: number | null; team: number; user: number; auto: number; by: number; at: number; gone: number }
export interface PlGameRow {
  id: number; match: number; n: number; map: string; room: string; red: string; status: string; opened: number; ended: number;
  score_a: number; score_b: number; winner: string | null; ot: number; forfeit: string | null; manual: number; came_a: number; came_b: number; reopens: number;
}

const ADDED: [table: string, col: string, def: string][] = [
  ['pl_seasons', 'champion', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_signups', 'held', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_roster', 'since', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_matches', 'noticed', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_games', 'reopens', 'INTEGER NOT NULL DEFAULT 0'],
  /* tiers and the draft (LEAGUES-L2; 0 everywhere while the tiers switch is off: one tier, as L1) */
  ['pl_teams', 'tier', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_teams', 'co', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_matches', 'tier', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_signups', 'novice_only', 'INTEGER NOT NULL DEFAULT 0'],
  ['pl_signups', 'cmin', 'INTEGER NOT NULL DEFAULT -1'],
  ['pl_draft', 'extra', "TEXT NOT NULL DEFAULT '[]'"],
  ['pl_picks', 'gone', 'INTEGER NOT NULL DEFAULT 0'],
];

export function plSchema(sql: Sql, now = Date.now()) {
  sql.exec('CREATE TABLE IF NOT EXISTS pl_leagues (id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, region TEXT NOT NULL, night INTEGER NOT NULL, hour INTEGER NOT NULL, minute INTEGER NOT NULL, tz TEXT NOT NULL, created INTEGER NOT NULL)');
  sql.exec("CREATE TABLE IF NOT EXISTS pl_seasons (id INTEGER PRIMARY KEY, league INTEGER NOT NULL, n INTEGER NOT NULL, status TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}', seed INTEGER NOT NULL, created INTEGER NOT NULL, started INTEGER NOT NULL DEFAULT 0, ended INTEGER NOT NULL DEFAULT 0)");
  sql.exec('CREATE INDEX IF NOT EXISTS pl_seasons_league ON pl_seasons (league, n)');
  sql.exec('CREATE TABLE IF NOT EXISTS pl_signups (season INTEGER NOT NULL, user INTEGER NOT NULL, nights INTEGER NOT NULL DEFAULT 0, captain INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (season, user))');
  sql.exec('CREATE INDEX IF NOT EXISTS pl_signups_user ON pl_signups (user)');
  sql.exec('CREATE TABLE IF NOT EXISTS pl_teams (id INTEGER PRIMARY KEY, season INTEGER NOT NULL, name TEXT NOT NULL, color TEXT NOT NULL, captain INTEGER, seed INTEGER NOT NULL DEFAULT 0)');
  sql.exec('CREATE INDEX IF NOT EXISTS pl_teams_season ON pl_teams (season)');
  /* (one roster a season per player: the second key) */
  sql.exec("CREATE TABLE IF NOT EXISTS pl_roster (team INTEGER NOT NULL, season INTEGER NOT NULL, user INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'starter', PRIMARY KEY (team, user), UNIQUE (season, user))");
  sql.exec('CREATE INDEX IF NOT EXISTS pl_roster_user ON pl_roster (user)');
  sql.exec("CREATE TABLE IF NOT EXISTS pl_matches (id INTEGER PRIMARY KEY, season INTEGER NOT NULL, week INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'rr', a INTEGER, b INTEGER, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'wait', moved INTEGER NOT NULL DEFAULT 0)");
  sql.exec('CREATE INDEX IF NOT EXISTS pl_matches_season ON pl_matches (season, week)');
  sql.exec('CREATE INDEX IF NOT EXISTS pl_matches_due ON pl_matches (status, at)');
  sql.exec("CREATE TABLE IF NOT EXISTS pl_games (id INTEGER PRIMARY KEY, match INTEGER NOT NULL, n INTEGER NOT NULL, map TEXT NOT NULL, room TEXT NOT NULL DEFAULT '', red TEXT NOT NULL DEFAULT 'a', status TEXT NOT NULL DEFAULT 'live', opened INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, score_a INTEGER NOT NULL DEFAULT 0, score_b INTEGER NOT NULL DEFAULT 0, winner TEXT, ot INTEGER NOT NULL DEFAULT 0, forfeit TEXT, manual INTEGER NOT NULL DEFAULT 0, came_a INTEGER NOT NULL DEFAULT 0, came_b INTEGER NOT NULL DEFAULT 0, UNIQUE (match, n))");
  sql.exec("CREATE INDEX IF NOT EXISTS pl_games_room ON pl_games (room) WHERE room != ''");
  sql.exec('CREATE INDEX IF NOT EXISTS pl_games_status ON pl_games (status)');
  /* L2: captains a League manager approved per tier; one draft row per season tier (its state: the order, the clock,
     auto-picks running, a version every change bumps); every pick, the draft's and free agents' (n NULL), at most one
     a player a season (the second key), one a pick number a tier (the third) */
  sql.exec('CREATE TABLE IF NOT EXISTS pl_captains (season INTEGER NOT NULL, tier INTEGER NOT NULL, user INTEGER NOT NULL, at INTEGER NOT NULL, by INTEGER NOT NULL, PRIMARY KEY (season, user))');
  sql.exec('CREATE INDEX IF NOT EXISTS pl_captains_tier ON pl_captains (season, tier)');
  sql.exec("CREATE TABLE IF NOT EXISTS pl_draft (season INTEGER NOT NULL, tier INTEGER NOT NULL, status TEXT NOT NULL, ord TEXT NOT NULL, rounds INTEGER NOT NULL, pick_ms INTEGER NOT NULL, deadline INTEGER NOT NULL DEFAULT 0, left_ms INTEGER NOT NULL DEFAULT 0, misses TEXT NOT NULL DEFAULT '{}', seed INTEGER NOT NULL, ver INTEGER NOT NULL DEFAULT 0, started INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (season, tier))");
  sql.exec('CREATE INDEX IF NOT EXISTS pl_draft_due ON pl_draft (status, deadline)');
  sql.exec("CREATE TABLE IF NOT EXISTS pl_picks (season INTEGER NOT NULL, tier INTEGER NOT NULL, n INTEGER, team INTEGER NOT NULL, user INTEGER NOT NULL, auto INTEGER NOT NULL DEFAULT 0, by INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, UNIQUE (season, user), UNIQUE (season, tier, n))");
  sql.exec('CREATE INDEX IF NOT EXISTS pl_picks_tier ON pl_picks (season, tier, n)');
  for (const [t, c, def] of ADDED) {
    try {
      sql.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
    } catch {
      /* already there */
    }
  }
  /* the first two leagues' new addresses and names. Each runs once: the old slug is gone after. An
     old-slug row made again by older code running in between (a rollback: its INSERT OR IGNORE) is an empty duplicate:
     removed when it holds no season (the page list skips old slugs either way: index.ts). */
  for (const [was, slug] of Object.entries(PL_SLUG_ALIAS)) {
    const l = PL_LEAGUES.find((x) => x.slug === slug);
    if (!l) continue;
    sql.run('UPDATE pl_leagues SET slug = ?, name = ? WHERE slug = ? AND NOT EXISTS (SELECT 1 FROM pl_leagues WHERE slug = ?)', l.slug, l.name, was, l.slug);
    sql.run('DELETE FROM pl_leagues WHERE slug = ? AND EXISTS (SELECT 1 FROM pl_leagues n WHERE n.slug = ?) AND NOT EXISTS (SELECT 1 FROM pl_seasons s WHERE s.league = pl_leagues.id)', was, l.slug);
  }
  /* a draft of a season that started, ended or was called off is over (cancel and start close them; this closes any
     left from before that rule, so World's alarm never waits on one) */
  sql.run("UPDATE pl_draft SET status = 'done', deadline = 0 WHERE status != 'done' AND season IN (SELECT id FROM pl_seasons WHERE status != 'signup')");
  /* the site's official leagues, once (staff change their night, time, zone and room region later) */
  for (const l of PL_LEAGUES) {
    sql.run('INSERT OR IGNORE INTO pl_leagues (slug, name, region, night, hour, minute, tz, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', l.slug, l.name, l.region, l.night, l.hour, l.minute, l.tz, now);
  }
}

/* account erase (privacy.ts): sign-ups go; roster rows and box scores keep the id (shown as "Deleted player") */
export function deletePlayerLeagueOf(sql: Sql, userId: number) {
  try {
    sql.run('DELETE FROM pl_signups WHERE user = ?', userId);
    sql.run('DELETE FROM pl_captains WHERE user = ?', userId);
  } catch {
    /* no tables yet */
  }
}
