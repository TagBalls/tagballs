/* Storage behind a tiny SQL interface, so the same queries run on Node's built-in SQLite and on a
 Cloudflare Durable Object's SQLite. Both are synchronous. */
import { deleteRecentOf } from './recentPlays';
import { eraseRest, privacySchema } from './privacy';
import { closeAdventuresOfAuthor } from './adventureSchema';
import { flagSchema } from './profileFlag';
import { friendsShownSchema } from './friendsShown';
import { nextId } from './ids';
import { storeSchema } from './store';

import { BOARD_MIN } from '../shared/boardMin';

import { activitySchema } from './activity';
import { playTimeDrop, playTimeSchema } from './playTime';
import { mapTestsSchema } from './maptests';
import { migrateXpCurve } from './xpCurve';
import { commentsSchema } from './comments';
import { eraseOutboxSchema } from './forumHome';
import { deleteSocial, socialSchema } from './social';
import { moderationSchema } from './moderation';
import { chatSchema, deleteChatOf } from './chat';
import { deleteListsOf, dropMapFromLists, listsSchema } from './lists';
import { deleteStreaksOf, streaksSchema } from './streaks';
import { deleteLeavesOf, leaveLossSchema } from './leaveLoss';
import { deleteClassicgameOf, classicgameSchema } from './classicgame';
import { applyStoredOverrides, overridesSchema } from './mapOverrides';
import { applyStoredRemoved, removedSchema } from './builtinRemoved';

import { mapCreditSchema } from './mapCredit';
import { deleteHistoryOf, historySchema } from './history';
import { deleteMatchStatsOf, matchSchema } from './matchStats';
import { leaderAwardsSchema } from './leaderAwards';
import { siteStatsSchema } from './sitestats';
import { trafficSchema } from './traffic';
import { deleteMapReportsOf, mapReportsSchema } from './mapReports';
import { deleteStampsOf, stampsSchema } from './stamps';
import { deleteTemplatesOf, templatesSchema } from './mapTemplates';
import { deleteMapRoomOf, mapRoomSchema } from './mapRoom';
import { deleteTeamsOf, teamsSchema } from './teams';
import { communitiesSchema, deleteCommunitiesOf } from './communities';
import { clansSchema, deleteClansOf } from './clans';
import { versionsSchema } from './mapVersions';
import { deleteStaffOf } from './staff';
import { deletePlayerLeagueOf } from './playerLeague/store';
import { deleteSharesOf, replaySharesSchema } from './replayShares';
import { replaysAllSchema } from './replaysAll';

import { feedbackSchema, forgetFeedbackOf } from './feedback';
import { deleteImagesOf, mapImagesSchema } from './mapImages';
import { LISTED_OR_MINE, visibilitySchema } from './mapVisibility';
import { bioSchema } from './bio';

import { deleteMapSharesOf, sharesSchema } from './mapShares';
import { deleteFilesOf, filesSchema } from './mapFiles';
import { mapIndexSchema } from './mapIndex';
import { dropMapPlayer, mapPlayersSchema } from './mapPlayers';
import { deleteRatingsOf, ratingBoard, ratingsSchema } from './ranks';
import { nameSearchSchema } from './nameSearch';
import { BOARD_COLS, boardPeriodDrop, boardPeriodOf, boardPeriodSchema, boardTotalsDrop, boardTotalsReady, boardTotalsSchema, type BoardCol } from './boardTotals';
import { periodStart } from '../shared/leaderAwards';
import { TOP50, limitSql, type At } from './boardPages';
import { deleteShowboatsOf, showboatSchema } from './showboatStats';
import type { RatedQueue } from '../shared/ranks';
import { prestigeSchema } from './prestige';
import { deleteThumbsOf, thumbsSchema } from './thumbs';

import { deleteRunsOf, runsSchema } from './runs';

import { deleteIpsOf, ipLinksSchema } from './ipLinks';
import { levelForXp } from '../shared/protocol';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { DELETED_MAKER } from '../shared/mapPin';
import { detailParts, gamesWhere, namesOf, scrubDetailParts, writeDetails } from './gameDetailScrub';
import { MAP_ROWS_TAG, type HotCache } from './hotCache';
import { qmarks } from './sqlChunks';
import { dropForeignPublished } from './draftOwn';
import { sha256Hex } from './sha256';

/* a session token as it is stored: its SHA-256, marked (raw tokens never start with 'h:': base64url) */
const sessionKey = (token: string) => `h:${sha256Hex(token)}`;
/* a cookie value in the stored form: never looked up as a raw token (db.ts session) */
const isStoredKey = (token: string) => token.startsWith('h:');
/* Rows from before hashing: rewritten a batch at a time (World's alarm, Node's timer), until none are left. */
export function hashOldSessions(sql: Sql, max = 2000): number {
  const rows = sql.all<{ token: string }>("SELECT token FROM sessions WHERE token NOT LIKE 'h:%' LIMIT ?", max);
  for (const r of rows) sql.run('UPDATE OR IGNORE sessions SET token = ? WHERE token = ?', sessionKey(r.token), r.token);
  return rows.length;
}
/* A session lives as long as its cookie (auth.ts MAX_AGE, 180 days from sign-in; nothing sets it again), plus a day for
   clocks: past that the server refuses it too, so a copied cookie stops working when the browser's would have. Expired rows are deleted a batch at a time (pruneSessions, World's alarm, Node's
   timer; at most hourly). */
const SESSION_MAX_MS = 181 * 24 * 3_600_000;
let prunedAt = 0;
export function pruneSessions(sql: Sql, now = Date.now(), max = 5000): number {
  if (now - prunedAt < 3_600_000) return 0;
  const n = sql.run('DELETE FROM sessions WHERE rowid IN (SELECT rowid FROM sessions WHERE created <= ? LIMIT ?)', now - SESSION_MAX_MS, max).changes;
  /* (a full batch: more are waiting, so the next sweep goes on) */
  if (n < max) prunedAt = now;
  return n;
}

/* games scrubbed in the deletion itself, newest first; an account with more has the rest done by the sweep's slices,
   which read every game from its first day on (privacy.ts eraseScanStep), so no deletion holds World for long */
const DETAIL_NOW = 1000;
function scrubGameDetail(sql: Sql, id: number) {
  const names = namesOf(sql, id);
  const [where, params] = gamesWhere(id);
  writeDetails(sql, detailParts(sql, `${where} ORDER BY game_id DESC LIMIT ${DETAIL_NOW}`, params).filter((r) => scrubDetailParts(r.d, id, names)));
}

export interface Sql {
  exec(sql: string): void;
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined;
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[];
  /* lastId: the new row's id after a plain INSERT INTO (no ON CONFLICT), read straight away; World's Sql (worker.ts
     sqlFor) leaves it 0 for every other statement */
  run(sql: string, ...params: unknown[]): { changes: number; lastId: number };
  /* runs fn as one transaction: a throw inside writes nothing (a Durable Object's storage.transactionSync, doSql.ts) */
  tx?<T>(fn: () => T): T;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT NOT NULL,
  created INTEGER NOT NULL,
  flair TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  xp INTEGER NOT NULL DEFAULT 0,
  admin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created INTEGER NOT NULL,
  last INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS flairs (
  user_id INTEGER NOT NULL,
  flair TEXT NOT NULL,
  earned INTEGER NOT NULL,
  PRIMARY KEY (user_id, flair)
);
CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY,
  ended INTEGER NOT NULL,
  map_id TEXT NOT NULL,
  map_name TEXT NOT NULL,
  mode TEXT NOT NULL,
  red INTEGER NOT NULL,
  blue INTEGER NOT NULL,
  winner INTEGER NOT NULL,
  ticks INTEGER NOT NULL,
  private INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS game_players (
  game_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  ended INTEGER NOT NULL,
  team INTEGER NOT NULL,
  result INTEGER NOT NULL,
  score INTEGER NOT NULL, tags INTEGER NOT NULL, pops INTEGER NOT NULL, grabs INTEGER NOT NULL,
  drops INTEGER NOT NULL, hold INTEGER NOT NULL, captures INTEGER NOT NULL, returns INTEGER NOT NULL,
  prevent INTEGER NOT NULL, powerups INTEGER NOT NULL, bombs INTEGER NOT NULL, play INTEGER NOT NULL,
  bot_tags INTEGER NOT NULL DEFAULT 0,
  ranked INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS gp_user ON game_players(user_id, ended);
CREATE INDEX IF NOT EXISTS games_map ON games(map_id);
CREATE INDEX IF NOT EXISTS gp_ended ON game_players(ended);
CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  author_id INTEGER,
  author TEXT NOT NULL,
  def TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  plays INTEGER NOT NULL DEFAULT 0
);
`;

export interface UserRow {
  id: number;
  name: string;
  pass: string;
  created: number;
  flair: string | null;
  settings: string;
  xp: number;
  admin: number;
  cosmetics: string;
  google_sub: string | null;
  /* optional name shown in games, scoreboards and chat; not unique. `name` stays the unique, reserved one. */
  display_name: string | null;
  /* Elo from rated games (public, 2+ people a side), and how many rated games it rests on */
  rating: number;
  rated: number;
  /* the store (src/server/store.ts): credit balance, Stripe customer, TagBalls Plus until (ms; 0 = not a member) */
  credits: number;
  gems: number;
  stripe_customer: string | null;
  plus_until: number;
  /* when the current run of Plus began (store.ts notePlusStart; 0 unknown) */
  plus_since?: number;
  plus_status: string | null;
  /* moderation (moderation.ts): ms; 0 = not muted or banned */
  muted_until: number;
  banned_until: number;
  /* when the reserved name last changed (ms; 0 = never) */
  name_changed: number;
  /* the rested bonus (records.ts RESTED): last XP game's end, play in that session, last bonus paid (all ms) */
  rest_end: number;
  rest_play: number;
  rested_at: number;
  /* prestige.ts: times the degree restarted at 1 from 360, and the XP banked by earlier circles */
  prestige?: number;
  prestige_xp?: number;
}

/* how fast "hot" forgets: votes and plays count e^(-age / HEAT_TAU) */
export const HEAT_TAU = 3 * 864e5;

const LEADER_STATS = ['score', 'captures', 'wins', 'tags', 'returns', 'hold', 'prevent', 'games', 'rating', 'winrate', 'degree'] as const;
/* rolling win rate: over this many rated games */
const ROLLING = 300;
type LeaderStat = (typeof LEADER_STATS)[number];
export const isLeaderStat = (s: string): s is LeaderStat => (LEADER_STATS as readonly string[]).includes(s);

export function makeDb(sql: Sql) {
  sql.exec(SCHEMA);
  /* store tables and columns: credits, owned items, the credit ledger, purchases, Plus, rating history */
  storeSchema(sql);
  
  
  
  
  
  
  
  activitySchema(sql);
  /* play time by day (playTime.ts) */
  playTimeSchema(sql);
  /* maps up for testing in Quick Play (maptests.ts) */
  mapTestsSchema(sql);
  /* the slower degree curve: accounts moved over once, keeping their degree (xpCurve.ts) */
  migrateXpCurve(sql);
  /* comments on maps (comments.ts) */
  commentsSchema(sql);
  
  /* erasures World still has to send to the forum Worker (forumHome.ts) */
  eraseOutboxSchema(sql);
  /* friends, friend requests, blocks, direct messages and message reports (social.ts) */
  socialSchema(sql);
  /* mutes, bans and the admin log (moderation.ts); global chat (chat.ts) */
  moderationSchema(sql);
  chatSchema(sql);
  /* favorite maps and map lists (lists.ts) */
  listsSchema(sql);
  classicgameSchema(sql);
  /* admin edits to built-in maps (mapOverrides.ts), applied over the bundled maps right away */
  overridesSchema(sql);
  applyStoredOverrides(sql);
  /* built-in maps an admin removed (builtinRemoved.ts), out of every list right away */
  removedSchema(sql);
  applyStoredRemoved(sql);
  
  
  /* map credits' held royalty plays (mapCredit.ts) */
  mapCreditSchema(sql);
  /* each game's people and bots, for game history (history.ts) */
  historySchema(sql);
  /* the match page, deeper stats and fastest caps (matchStats.ts) */
  matchSchema(sql);
  /* leaderboard rewards paid when a day, week or month ends (leaderAwards.ts) */
  leaderAwardsSchema(sql);
  /* every finished game, guests included, for the Home page numbers (sitestats.ts) */
  siteStatsSchema(sql);
  trafficSchema(sql);
  /* player reports on maps (mapReports.ts) */
  mapReportsSchema(sql);
  /* saved versions of each map (mapVersions.ts) */
  versionsSchema(sql);
  /* shared replays and their files (replayShares.ts) */
  replaySharesSchema(sql);
  /* every game's replay index, empty while REPLAYS_ALL_LIVE is off (replaysAll.ts) */
  replaysAllSchema(sql);
  
  feedbackSchema(sql);
  /* photos in map art (mapImages.ts) */
  mapImagesSchema(sql);
  /* public, unlisted or private published maps (mapVisibility.ts) */
  visibilitySchema(sql);
  /* teams and scrims (teams.ts) */
  teamsSchema(sql);
  communitiesSchema(sql);
  /* clans (clans.ts; made whether CLANS_ON is on or off) */
  clansSchema(sql);
  /* profile bios (bio.ts) */
  bioSchema(sql);
  
  /* the editor's player stamps (stamps.ts) */
  stampsSchema(sql);
  /* the editor's own map templates (mapTemplates.ts) */
  templatesSchema(sql);
  /* room for maps' own tables (mapRoom.ts: restores a day, a live session's pending map) */
  mapRoomSchema(sql);
  /* collaborators on maps (mapShares.ts), and My maps folders and trash (mapFiles.ts) */
  sharesSchema(sql);
  filesSchema(sql);
  /* the map search index (mapIndex.ts): after visibility, which it copies */
  mapIndexSchema(sql);
  /* who played which map (mapPlayers.ts): made here, not first by the score job, so an account's deletion always finds
     the table and clears its rows (ids.ts lists map_players.user_id) */
  mapPlayersSchema(sql);
  /* prestige past 360 (prestige.ts) and end-screen thumbs-up (thumbs.ts) */
  prestigeSchema(sql);
  thumbsSchema(sql);
  
  /* run records on course maps (runs.ts) */
  runsSchema(sql);
  
  
  ipLinksSchema(sql);
  
  
  /* win streaks, just for you (streaks.ts) */
  streaksSchema(sql);
  /* leaves, free or counted as losses (leaveLoss.ts) */
  leaveLossSchema(sql);
  /* privacy.ts: the age answer, deletion's undo window, friend codes, names held after a deletion */
  privacySchema(sql);
  /* profile flags (profileFlag.ts): after privacy's age_band, which its trigger reads */
  flagSchema(sql);
  /* the friends rule's answer and change counts (friendsShown.ts): after privacy's columns and social's friends, which
     its triggers read */
  friendsShownSchema(sql);
  
  /* added after launch: chosen skin, horn and celebration */
  try {
    sql.exec("ALTER TABLE users ADD COLUMN cosmetics TEXT NOT NULL DEFAULT '{}'");
  } catch {
    /* already there */
  }
  /* added after launch: the Google account a user signs in with */
  try {
    sql.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
  } catch {
    /* already there */
  }
  /* added after launch: an optional display name (not unique) shown in games instead of the reserved name */
  try {
    sql.exec('ALTER TABLE users ADD COLUMN display_name TEXT');
  } catch {
    /* already there */
  }
  /* added after launch: Elo rating and rated-game count */
  try {
    sql.exec('ALTER TABLE users ADD COLUMN rating REAL NOT NULL DEFAULT 1000');
  } catch {
    /* already there */
  }
  try {
    sql.exec('ALTER TABLE users ADD COLUMN rated INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  /* added after launch: when the reserved name last changed (ms; 0 = never), for the once-a-week limit */
  try {
    sql.exec('ALTER TABLE users ADD COLUMN name_changed INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  /* added after launch: the rested bonus (records.ts RESTED): the last XP game's end, play in that session (ms) and
     when the bonus was last paid (ms; 0 = never) */
  for (const col of ['rest_end', 'rest_play', 'rested_at']) {
    try {
      sql.exec(`ALTER TABLE users ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub)');
  /* (gp_user_rated (user_id, ranked, ended) is gone: gp_rated_cover and gp_user_queue serve every query it did,
     checked with EXPLAIN QUERY PLAN in scripts/db-bench.ts; dropping it saves a billed row per saved game record) */
  sql.exec('DROP INDEX IF EXISTS gp_user_rated');
  /* a rating per ranked queue; the one rating from before moves to CTF once (ranks.ts) */
  ratingsSchema(sql);
  /* added after launch: each player's showboats (showboatStats.ts) */
  showboatSchema(sql);
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  /* added after launch: map ratings. Map ids are unique across built-in and published maps, so one table serves both.
     vote is 1 or -1; clearing a vote deletes the row. */
  sql.exec('CREATE TABLE IF NOT EXISTS map_votes (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, vote INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (map_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS map_votes_user ON map_votes(user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_votes_at ON map_votes(at)');
  sql.exec('CREATE TABLE IF NOT EXISTS map_rate_marks (user_id INTEGER NOT NULL, map_id TEXT NOT NULL, open INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, map_id))');
  /* plays per map (games that ended with a human playing). heat is a play count that decays with HEAT_TAU, as of
     last_played, so "hot" needs no play history. Filled from the games table the first time. */
  const hadStats = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'map_stats'");
  sql.exec('CREATE TABLE IF NOT EXISTS map_stats (map_id TEXT PRIMARY KEY, plays INTEGER NOT NULL DEFAULT 0, last_played INTEGER NOT NULL DEFAULT 0, heat REAL NOT NULL DEFAULT 0)');
  if (!hadStats) {
    const heat = new Map<string, { plays: number; last: number; ended: number[] }>();
    for (const g of sql.all<{ map_id: string; ended: number }>('SELECT map_id, ended FROM games')) {
      const h = heat.get(g.map_id) ?? { plays: 0, last: 0, ended: [] };
      h.plays++;
      h.last = Math.max(h.last, g.ended);
      if (Date.now() - g.ended < 7 * HEAT_TAU) h.ended.push(g.ended);
      heat.set(g.map_id, h);
    }
    for (const [id, h] of heat) {
      const v = h.ended.reduce((a, t) => a + Math.exp(-(h.last - t) / HEAT_TAU), 0);
      sql.run('INSERT OR IGNORE INTO map_stats (map_id, plays, last_played, heat) VALUES (?, ?, ?, ?)', id, h.plays, h.last, v);
    }
  }
  /* admin picks ("Rotation picks" on the Maps page) */
  sql.exec('CREATE TABLE IF NOT EXISTS map_picks (map_id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
  /* editor drafts (src/server/drafts.ts): unpublished maps saved to an account. published = the map id it updates. */
  sql.exec('CREATE TABLE IF NOT EXISTS map_drafts (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, def TEXT NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, mode TEXT NOT NULL, published TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS map_drafts_user ON map_drafts(user_id, updated)');
  dropForeignPublished(sql);
  /* lookups that read far more rows than they return (found by scripts/db-bench.ts on 50k accounts and 500k game
     records). Each index adds one billed row to the writes that touch it, so only where the read is common:
     - maps by maker: the Maps page for every signed-in visit (`own`), My maps, deleting an account
     - a player's rating graph per queue: the profile reads it for every queue, mostly queues they never played
     - one kind of ledger line per player: the store's purchases, the daily game-credit limit at each game end
     - board place by rating: the end screen, /api/me and the Rating board ("players above you")
     - newest accounts first: the players list */
  sql.exec('CREATE INDEX IF NOT EXISTS maps_author ON maps(author_id, updated)');
  sql.exec('CREATE INDEX IF NOT EXISTS rating_history_queue ON rating_history(user_id, queue, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS credit_ledger_reason ON credit_ledger(user_id, reason, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS queue_ratings_rank ON queue_ratings(queue, rating, rated)');
  sql.exec('CREATE INDEX IF NOT EXISTS users_created ON users(created, id)');
  /* rated games by player, newest first, with the result: the Win rate board (every player's last ROLLING rated
     games) and the rolling win rate read only this index (400 -> 135 ms for the board at 500k records) */
  sql.exec('CREATE INDEX IF NOT EXISTS gp_rated_cover ON game_players(ranked, user_id, ended, result)');
  /* Career totals per account (the game end's achievement checks read them for every player, every game: a sum over
     all of their games). Kept in memory once read, and moved on by each saved game row (insertGP, the only writer;
     deleteUser forgets it), so it always equals the sum in SQL. Bounded; a restart reads them again. */
  type Totals = Record<string, number>;
  const careerCache = new Map<number, Totals>();
  const TOTALS_SQL = `SELECT COUNT(*) games, COALESCE(SUM(result = 1), 0) wins, COALESCE(SUM(result = -1), 0) losses,
        COALESCE(SUM(captures), 0) captures, COALESCE(SUM(grabs), 0) grabs, COALESCE(SUM(tags), 0) tags, COALESCE(SUM(pops), 0) pops,
        COALESCE(SUM(returns), 0) returns, COALESCE(SUM(hold), 0) hold, COALESCE(SUM(prevent), 0) prevent,
        COALESCE(SUM(powerups), 0) powerups, COALESCE(SUM(bombs), 0) bombs, COALESCE(SUM(play), 0) play,
        COALESCE(SUM(score), 0) score, COALESCE(SUM(bot_tags), 0) bot_tags
        FROM game_players WHERE user_id = ?`;
  /* insertGP's columns, in order, and the deeper stats saved with them (matchStats.ts deepCols) */
  const GP_COLS = 'game_id, user_id, ended, team, result, score, tags, pops, grabs, drops, hold, captures, returns, prevent, powerups, bombs, play, bot_tags, ranked, xp, queue';
  const DEEP_COLS = 'assists, handoffs, good_handoffs, flaccids, kept, support, blocks, off, def, sup, takeaways, turnovers, team_hold';
  const insertGpRow = (p: unknown[], deep: readonly unknown[] | null) => {
    const row = [...p, null].slice(0, 21);
    const r = deep
      ? sql.run(`INSERT INTO game_players (${GP_COLS}, ${DEEP_COLS}) VALUES ${qmarks(34)}`, ...row, ...deep)
      : sql.run(`INSERT INTO game_players (${GP_COLS}) VALUES ${qmarks(21)}`, ...row);
    const t = careerCache.get(Number(row[1]));
    if (t) {
      const n = (i: number) => Number(row[i]) || 0;
      t.games++;
      if (n(4) === 1) t.wins++;
      if (n(4) === -1) t.losses++;
      t.score += n(5), (t.tags += n(6)), (t.pops += n(7)), (t.grabs += n(8)), (t.hold += n(10)), (t.captures += n(11)), (t.returns += n(12));
      t.prevent += n(13), (t.powerups += n(14)), (t.bombs += n(15)), (t.play += n(16)), (t.bot_tags += n(17));
    }
    return r;
  };
  /* the Degree board's size (every account with XP that shows its degree): reading each account's settings takes
     ~45 ms at 50k accounts, and only "page N of M" uses it, so it's counted at most once a minute */
  let degreeN = { n: 0, at: -Infinity };
  const degreeCount = () => {
    const now = Date.now();
    /* (a small board is counted each time: it's cheap, and a new account shows in the count at once) */
    if (now - degreeN.at > 60_000 || degreeN.n < 5000)
      degreeN = { at: now, n: sql.get<{ n: number }>("SELECT COUNT(*) n FROM users u WHERE u.xp > 0 AND COALESCE(json_extract(u.settings, '$.showDegree'), 1) != 0")?.n ?? 0 };
    return degreeN.n;
  };
  /* The newest 300 published maps a viewer may list: public ones and their own (LISTED_OR_MINE). With World's memory
     cache on (db.hot) the public rows are kept 5 minutes, dropped by map writes other than votes and favorites (api.ts
     MAP_WRITES, ROW_KEEPS: those don't touch these columns; at 4,000 votes an hour they rebuilt it every second) and by
     the two writes to maps rows outside the map routes (a rename, an account deleted); the viewer's own
     unlisted and private maps are added from the maps_author index: the same rows and order as the one query, which
     reads every map's JSON (~11 ms for the lite list at 5k maps). */
  const mapsListed = <T extends { updated: number; visibility: string }>(cols: string, viewer: number): T[] => {
    const hot = out.hot;
    if (!hot) return sql.all<T>(`SELECT ${cols} FROM maps WHERE ${LISTED_OR_MINE} ORDER BY updated DESC LIMIT 300`, viewer);
    const pub = hot.get(`mapsListed:${cols}`, 300_000, () => sql.all<T>(`SELECT ${cols} FROM maps WHERE visibility = 'public' ORDER BY updated DESC LIMIT 300`), [MAP_ROWS_TAG]);
    if (viewer < 0) return pub;
    const mine = sql.all<T>(`SELECT ${cols} FROM maps WHERE author_id = ? AND visibility != 'public' ORDER BY updated DESC LIMIT 300`, viewer);
    return mine.length ? [...pub, ...mine].sort((a, b) => b.updated - a.updated).slice(0, 300) : pub;
  };
  const KEPT_SETTINGS = new Set(['rotation', 'hidden-maps', 'weekly-rotation', 'weekly-pins', 'wait-room', 'season-price', 'season-paused']);
  const keptSettings = new Map<string, string | null>();
  /* player search's suffix index (nameSearch.ts; switch, off by default), after every users column exists */
  nameSearchSchema(sql);
  /* the all-time boards' running totals (boardTotals.ts) */
  boardTotalsSchema(sql);
  /* (and the current day's, week's and month's) */
  boardPeriodSchema(sql);
  const out = {
    /* raw queries for modules that keep their own tables (store.ts) */
    sql,
    /* World's memory cache for hot reads (hotCache.ts): null (off) unless World or the local server turns it on */
    hot: null as HotCache | null,
    setting: (key: string) => {
      if (!out.hot || !KEPT_SETTINGS.has(key)) return sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', key)?.value ?? null;
      if (!keptSettings.has(key)) keptSettings.set(key, sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', key)?.value ?? null);
      return keptSettings.get(key)!;
    },
    setSetting: (key: string, value: string) => {
      keptSettings.delete(key);
      return sql.run('INSERT INTO site_settings (key, value, updated) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated', key, value, Date.now());
    },
    userByName: (name: string) => sql.get<UserRow>('SELECT * FROM users WHERE name = ?', name),
    userById: (id: number) => sql.get<UserRow>('SELECT * FROM users WHERE id = ?', id),
    setRating: (id: number, rating: number) => sql.run('UPDATE users SET rating = ?, rated = rated + 1 WHERE id = ?', rating, id),
    /* win rate over the last ROLLING rated games: all of them, or one queue's (ranks.ts) */
    rolling: (userId: number, queue?: RatedQueue) =>
      sql.get<{ games: number; wins: number }>(
        `SELECT COUNT(*) games, COALESCE(SUM(result = 1), 0) wins FROM
         (SELECT result FROM game_players WHERE user_id = ? AND ranked = 1${queue ? ' AND queue = ?' : ''} ORDER BY ended DESC LIMIT ${ROLLING})`,
        ...(queue ? [userId, queue] : [userId]),
      ) ?? { games: 0, wins: 0 },
    /* (ids.ts: never one an earlier account had) */
    insertUser: (name: string, pass: string, created: number) => sql.run('INSERT INTO users (id, name, pass, created) VALUES (?, ?, ?, ?)', nextId(sql, 'users'), name, pass, created).lastId,
    setFlair: (flair: string | null, id: number) => sql.run('UPDATE users SET flair = ? WHERE id = ?', flair, id),
    setDisplayName: (display: string | null, id: number) => sql.run('UPDATE users SET display_name = ? WHERE id = ?', display, id),
    setCosmetics: (json: string, id: number) => sql.run('UPDATE users SET cosmetics = ? WHERE id = ?', json, id),
    userByGoogle: (sub: string) => sql.get<UserRow>('SELECT * FROM users WHERE google_sub = ?', sub),
    setGoogle: (sub: string | null, id: number) => sql.run('UPDATE users SET google_sub = ? WHERE id = ?', sub, id),
    setSettings: (settings: string, id: number) => sql.run('UPDATE users SET settings = ? WHERE id = ?', settings, id),
    addXp: (xp: number, id: number) => sql.run('UPDATE users SET xp = xp + ? WHERE id = ?', xp, id),
    /* sessions are kept as a hash of their token (sessionKey): a copy of the database hands out no live session. A row
       still holding the raw token (made before) is found too, once, and rewritten to the hash. */
    session: (token: string, now = Date.now()) => {
      const key = sessionKey(token);
      /* (none past SESSION_MAX_MS from sign-in) */
      const since = now - SESSION_MAX_MS;
      const u = sql.get<UserRow>('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.created > ?', key, since);
      /* (a cookie holding the stored form, 'h:' and a hash, is never a raw token: a copy of the database must not sign in
         with it or rewrite the row; raw tokens are base64url and never start with 'h:') */
      if (u || !token || isStoredKey(token)) return u;
      const old = sql.get<UserRow>('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.created > ?', token, since);
      if (old) sql.run('UPDATE sessions SET token = ? WHERE token = ?', key, token);
      return old;
    },
    touchSession: (now: number, token: string) => sql.run('UPDATE sessions SET last = ? WHERE token = ?', now, sessionKey(token)),
    insertSession: (token: string, userId: number, now: number) => sql.run('INSERT INTO sessions (token, user_id, created, last) VALUES (?, ?, ?, ?)', sessionKey(token), userId, now, now),
    deleteSession: (token: string) => sql.run('DELETE FROM sessions WHERE token IN (?, ?)', sessionKey(token), isStoredKey(token) ? sessionKey(token) : token),
    /* "Sign out other devices": every session of the account but this one; how many ended */
    deleteOtherSessions: (userId: number, token: string) => sql.run('DELETE FROM sessions WHERE user_id = ? AND token NOT IN (?, ?)', userId, sessionKey(token), token).changes,
    /* Removes a player and everything tied to them; finished games keep their scores, published maps stay up. */
    deleteUser: (id: number) => {
      sql.run('DELETE FROM sessions WHERE user_id = ?', id);
      sql.run('DELETE FROM flairs WHERE user_id = ?', id);
      try {
        sql.run('DELETE FROM hang_worlds WHERE world = ?', `acc:${id}`);
      } catch {
        /* (no table yet) */
      }
      /* their name and id in saved games' details */
      scrubGameDetail(sql, id);
      sql.run('DELETE FROM game_players WHERE user_id = ?', id);
      playTimeDrop(sql, id);
      /* the maps they played, and those maps' players counts (mapPlayers.ts) */
      dropMapPlayer(sql, id);
      boardTotalsDrop(sql, id);
      boardPeriodDrop(sql, id);
      sql.run('DELETE FROM map_votes WHERE user_id = ?', id);
      sql.run('DELETE FROM map_rate_marks WHERE user_id = ?', id);
      /* hot maps' full plays and counted ratings (maptests.ts) */
      sql.run('DELETE FROM hot_plays WHERE user_id = ?', id);
      sql.run('DELETE FROM hot_votes WHERE user_id = ?', id);
      /* published maps and their versions stay up and playable (mapPins.ts); with MAP_PIN_ON they're credited to
         "Deleted player" (DELETED_MAKER). No maker id: no royalties. Drafts go below. */
      if (MAP_PIN_ON) {
        sql.run("UPDATE maps SET author = ?, def = json_set(def, '$.author', ?) WHERE author_id = ?", DELETED_MAKER, DELETED_MAKER, id);
        /* and every saved version of their maps, and those they saved, that names them as the author */
        const me = sql.get<{ name: string; display_name: string | null }>('SELECT name, display_name FROM users WHERE id = ?', id);
        if (me)
          sql.run(
            "UPDATE map_versions SET def = json_set(def, '$.author', ?) WHERE (map_id IN (SELECT id FROM maps WHERE author_id = ?) OR by_id = ?) AND json_valid(def) AND json_extract(def, '$.author') COLLATE NOCASE IN (?, ?)",
            DELETED_MAKER, id, id, me.name, me.display_name ?? me.name,
          );
        sql.run('UPDATE map_versions SET by_id = NULL, by_name = ? WHERE by_id = ?', DELETED_MAKER, id);
      }
      /* a clear stamped on a version (mapClears.ts, clearFirst.ts): still a clear (clear_by set), by nobody (F-9) */
      try {
        sql.run('UPDATE map_versions SET clear_by = ?, clear_uid = NULL WHERE clear_uid = ?', DELETED_MAKER, id);
      } catch {
        /* no clear columns yet: nothing stamped */
      }
      /* (other makers' live adventures using these maps close first: a course with no maker can't be played in one) */
      closeAdventuresOfAuthor(sql, id);
      sql.run('UPDATE maps SET author_id = NULL WHERE author_id = ?', id);
      out.hot?.bump(MAP_ROWS_TAG);
      sql.run('DELETE FROM map_drafts WHERE user_id = ?', id);
      sql.run('DELETE FROM owned_items WHERE user_id = ?', id);
      
      
      
      
      
      
      
      
      sql.run('DELETE FROM rating_history WHERE user_id = ?', id);
      deleteSocial(sql, id);
      deleteChatOf(sql, id);
      deleteListsOf(sql, id);
      deleteStreaksOf(sql, id);
      deleteLeavesOf(sql, id);
      deleteClassicgameOf(sql, id);
      deleteThumbsOf(sql, id);
      
      deleteIpsOf(sql, id);
      deleteRunsOf(sql, id);
      /* verified solo runs: kept logs, sent-log hashes, the day's budget (soloRuns.ts; made on first use) */
      for (const t of ['solo_runs', 'solo_logs', 'solo_budget'])
        try {
          sql.run(`DELETE FROM ${t} WHERE user_id = ?`, id);
        } catch {
          /* no table yet */
        }
      try {
        sql.run('DELETE FROM endless_best WHERE user_id = ?', id);
        sql.run("DELETE FROM endless_saved WHERE owner = ?", `u:${id}`);
      } catch {
        /* no table yet */
      }
      deleteRecentOf(sql, id);
      deleteHistoryOf(sql, id);
      deleteMatchStatsOf(sql, id);
      deleteMapReportsOf(sql, id);
      deleteStampsOf(sql, id);
      deleteTemplatesOf(sql, id);
      /* (restores a day and a live session's pending map: mapRoom.ts) */
      deleteMapRoomOf(sql, id);
      deleteStaffOf(sql, id);
      deletePlayerLeagueOf(sql, id);
      deleteSharesOf(sql, id);
      
      forgetFeedbackOf(sql, id);
      deleteImagesOf(sql, id);
      deleteMapSharesOf(sql, id);
      deleteFilesOf(sql, id);
      deleteTeamsOf(sql, id);
      deleteCommunitiesOf(sql, id);
      deleteClansOf(sql, id);
      deleteRatingsOf(sql, id);
      deleteShowboatsOf(sql, id);
      /* what's left (privacy.ts ERASE_ALL_LIVE): cleared or anonymised, and the name held */
      eraseRest(sql, id);
      sql.run('DELETE FROM users WHERE id = ?', id);
      careerCache.delete(id);
    },
    flairsOf: (userId: number) => sql.all<{ flair: string; earned: number }>('SELECT flair, earned FROM flairs WHERE user_id = ? ORDER BY earned', userId),
    grantFlair: (userId: number, flair: string, now: number) => sql.run('INSERT OR IGNORE INTO flairs (user_id, flair, earned) VALUES (?, ?, ?)', userId, flair, now).changes > 0,
    /* (the last two, people and bots in it (history.ts), may be left off: written later by saveParticipants) */
    insertGame: (...p: unknown[]) => sql.run('INSERT INTO games (ended, map_id, map_name, mode, red, blue, winner, ticks, private, humans, bots) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ...[...p, null, null].slice(0, 11)).lastId,
    /* the last one, the ranked queue it counted for (ranks.ts), may be left off: null */
    insertGP: (...p: unknown[]) => insertGpRow(p, null),
    /* the same row with its deeper stats in the one write (matchStats.ts deepCols), instead of an insert and an update */
    insertGPDeep: (deep: readonly unknown[], ...p: unknown[]) => insertGpRow(p, deep),
    /* totals() kept in memory between games (see careerCache): for the game end's checks */
    careerTotals: (userId: number): Totals => {
      let t = careerCache.get(userId);
      if (!t) {
        t = sql.get<Totals>(TOTALS_SQL, userId)!;
        if (careerCache.size >= 20_000) careerCache.clear();
        careerCache.set(userId, t);
      }
      return { ...t };
    },
    statWindow: (userId: number, opt: { since?: number; last?: number }) =>
      sql.get<Record<string, number>>(
        `SELECT COUNT(*) games, COALESCE(SUM(result = 1), 0) wins, COALESCE(SUM(result = -1), 0) losses, COALESCE(SUM(result = 0), 0) ties,
        COALESCE(SUM(captures), 0) captures, COALESCE(SUM(grabs), 0) grabs, COALESCE(SUM(drops), 0) drops, COALESCE(SUM(tags), 0) tags,
        COALESCE(SUM(pops), 0) pops, COALESCE(SUM(returns), 0) returns, COALESCE(SUM(hold), 0) hold, COALESCE(SUM(prevent), 0) prevent,
        COALESCE(SUM(powerups), 0) powerups, COALESCE(SUM(play), 0) play, COALESCE(AVG(score), 0) score
        FROM (SELECT * FROM game_players WHERE user_id = ? AND ended >= ? ORDER BY ended DESC LIMIT ?)`,
        userId,
        opt.since ?? 0,
        opt.last ?? -1,
      )!,
    totals: (userId: number) => sql.get<Record<string, number>>(TOTALS_SQL, userId)!,
    /* (ordered by the row's own end time, the game's: the same value, so the index gp_user reads just these 15) */
    recent: (userId: number) =>
      sql.all(
        `SELECT g.id, g.ended, g.map_id, g.map_name, g.mode, g.red, g.blue, gp.team, gp.result, gp.captures, gp.tags, gp.returns, gp.score
        FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ? ORDER BY gp.ended DESC LIMIT 15`,
        userId,
      ),
    /* public maps, plus the viewer's own unlisted and private ones (mapVisibility.ts) */
    mapsList: (viewer = -1) => mapsListed<{ id: string; def: string; created: number; updated: number; visibility: string }>('id, name, author, def, created, updated, visibility', viewer),
    /* the same list without the map itself, for rankings */
    mapsLite: (viewer = -1) => mapsListed<{ id: string; name: string; author: string; author_id: number | null; created: number; updated: number; mode: string; gravity: number | null; visibility: string }>(
      "id, name, author, author_id, created, updated, json_extract(def, '$.mode') mode, json_extract(def, '$.gravity') gravity, visibility",
      viewer,
    ),
    mapById: (id: string) => sql.get<{ id: string; def: string; author_id: number; visibility: string }>('SELECT * FROM maps WHERE id = ?', id),
    /* mode and gravity of a published map without loading the map */
    /* (collisions, tagging: a mini-game map's defaults, shared/ballRules.ts; tagging false reads as 0) */
    mapMode: (id: string) => sql.get<{ mode: string; gravity: number | null; author_id: number | null; visibility: string; collisions?: string | null; tagging?: number | null }>("SELECT json_extract(def, '$.mode') mode, json_extract(def, '$.gravity') gravity, author_id, visibility, json_extract(def, '$.collisions') collisions, json_extract(def, '$.tagging') tagging FROM maps WHERE id = ?", id),
    insertMap: (...p: unknown[]) => sql.run('INSERT INTO maps (id, name, author_id, author, def, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)', ...p),
    updateMap: (...p: unknown[]) => sql.run('UPDATE maps SET name = ?, def = ?, updated = ? WHERE id = ?', ...p),
    deleteMap: (id: string) => {
      sql.run('DELETE FROM map_votes WHERE map_id = ?', id);
      sql.run('DELETE FROM map_stats WHERE map_id = ?', id);
      sql.run('DELETE FROM map_picks WHERE map_id = ?', id);
      dropMapFromLists(sql, id);
      return sql.run('DELETE FROM maps WHERE id = ?', id);
    },
    /* one play: the count, and heat decayed to now plus one */
    mapPlayed: (id: string, now: number) => {
      const s = sql.get<{ last_played: number; heat: number }>('SELECT last_played, heat FROM map_stats WHERE map_id = ?', id);
      const heat = (s ? s.heat * Math.exp(-Math.max(0, now - s.last_played) / HEAT_TAU) : 0) + 1;
      sql.run(
        'INSERT INTO map_stats (map_id, plays, last_played, heat) VALUES (?, 1, ?, ?) ON CONFLICT(map_id) DO UPDATE SET plays = plays + 1, last_played = excluded.last_played, heat = excluded.heat',
        id, now, heat,
      );
    },
    mapStats: () => sql.all<{ map_id: string; plays: number; last_played: number; heat: number }>('SELECT map_id, plays, last_played, heat FROM map_stats'),
    mapStat: (id: string) => sql.get<{ plays: number; last_played: number; heat: number }>('SELECT plays, last_played, heat FROM map_stats WHERE map_id = ?', id),
    /* saved games on a map (games with at least one account in them) */
    mapGames: (id: string) =>
      sql.get<{ games: number; ticks: number | null; red: number | null; blue: number | null; ties: number | null; caps: number | null }>(
        'SELECT COUNT(*) games, AVG(ticks) ticks, SUM(winner = 1) red, SUM(winner = 2) blue, SUM(winner = 0) ties, AVG(red + blue) caps FROM games WHERE map_id = ?',
        id,
      )!,
    /* the players with the most caps on a map */
    mapLeaders: (id: string) =>
      sql.all<{ name: string; displayName: string | null; flair: string | null; games: number; wins: number; caps: number; returns: number }>(
        /* the map's games first (games_map), then their players (gp_game): SQLite otherwise walked every saved player
           record for the GROUP BY (~100 ms at 500k records; db-bench --mix: half of World's time) */
        `SELECT u.name, u.display_name displayName, u.flair, x.games, x.wins, x.caps, x.returns
         FROM (SELECT gp.user_id, COUNT(*) games, SUM(gp.result = 1) wins, SUM(gp.captures) caps, SUM(gp.returns) returns
               FROM games g CROSS JOIN game_players gp ON gp.game_id = g.id WHERE g.map_id = ? GROUP BY gp.user_id) x
         JOIN users u ON u.id = x.user_id ORDER BY x.caps DESC, x.wins DESC, x.games DESC LIMIT 8`,
        id,
      ),
    /* one player's record on a map */
    mapMine: (id: string, userId: number) =>
      sql.get<{ games: number; wins: number | null; caps: number | null; returns: number | null }>(
        'SELECT COUNT(*) games, SUM(gp.result = 1) wins, SUM(gp.captures) caps, SUM(gp.returns) returns FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE g.map_id = ? AND gp.user_id = ?',
        id,
        userId,
      )!,
    /* vote 1 like, -1 dislike, 2 meh (stored as 0, so likes and dislikes counts never see it), 0 = take it back */
    setVote: (mapId: string, userId: number, vote: number, now: number) =>
      vote === 0
        ? sql.run('DELETE FROM map_votes WHERE map_id = ? AND user_id = ?', mapId, userId)
        : sql.run('INSERT INTO map_votes (map_id, user_id, vote, at) VALUES (?, ?, ?, ?) ON CONFLICT(map_id, user_id) DO UPDATE SET vote = excluded.vote, at = excluded.at', mapId, userId, vote === 2 ? 0 : vote, now),
    voteTotals: () => sql.all<{ map_id: string; up: number; down: number }>('SELECT map_id, SUM(vote > 0) up, SUM(vote < 0) down FROM map_votes GROUP BY map_id'),
    voteTotal: (mapId: string) => sql.get<{ up: number; down: number; meh: number }>('SELECT COALESCE(SUM(vote > 0), 0) up, COALESCE(SUM(vote < 0), 0) down, COALESCE(SUM(vote = 0), 0) meh FROM map_votes WHERE map_id = ?', mapId)!,
    votesOf: (userId: number) => sql.all<{ map_id: string; vote: number }>('SELECT map_id, vote FROM map_votes WHERE user_id = ?', userId),
    /* 1, -1, 2 for meh, 0 for no vote */
    voteOf: (mapId: string, userId: number) => {
      const v = sql.get<{ vote: number }>('SELECT vote FROM map_votes WHERE map_id = ? AND user_id = ?', mapId, userId)?.vote;
      return v === undefined ? 0 : v === 0 ? 2 : v;
    },
    /* recent votes in hour buckets, for "hot": one row per map, direction and hour */
    recentVotes: (since: number) =>
      sql.all<{ map_id: string; vote: number; hour: number; n: number }>(
        'SELECT map_id, vote, at / 3600000 AS hour, COUNT(*) n FROM map_votes WHERE at >= ? GROUP BY map_id, vote, hour',
        since,
      ),
    picks: () => sql.all<{ map_id: string; at: number }>('SELECT map_id, at FROM map_picks'),
    setPick: (mapId: string, on: boolean, now: number) =>
      on ? sql.run('INSERT OR IGNORE INTO map_picks (map_id, at) VALUES (?, ?)', mapId, now) : sql.run('DELETE FROM map_picks WHERE map_id = ?', mapId),
    leaders: (stat: LeaderStat, since: number, queue: RatedQueue = 'ctf', at: At = TOP50) => {
      /* `at`: one page of the board (boardPages.ts); rows carry the board's size in total_n */
      /* each ranked queue has its own Rating board (ranks.ts) */
      if (stat === 'rating') return ratingBoard(sql, queue, at);
      /* degree: prestige first, then XP in the circle (prestige.ts); accounts that hide their degree stay off it */
      if (stat === 'degree') {
        return sql.all<{ name: string; displayName: string | null; flair: string | null; flag: string | null; xp: number; plus: number; prestige: number }>(
          /* the page from the index users_degree, then games and wins for its rows only; the board's size apart
             (degreeCount). Worked out for every account in one statement, the board took ~700 ms at 50k accounts. */
          `SELECT u.name, u.display_name AS displayName, u.flair, u.flag, u.xp, u.plus, u.prestige,
             (SELECT COUNT(*) FROM game_players gp WHERE gp.user_id = u.id) games, (SELECT COUNT(*) FROM game_players gp WHERE gp.user_id = u.id AND gp.result = 1) wins
           FROM (SELECT u.id, u.name, u.display_name, u.flair, CASE WHEN u.age_band = 'u13' THEN NULL ELSE u.flag END flag, u.xp, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus, u.prestige
                 FROM users u WHERE u.xp > 0 AND COALESCE(json_extract(u.settings, '$.showDegree'), 1) != 0
                 ORDER BY u.prestige DESC, u.xp DESC, u.id ASC ${limitSql(at)}) u
           ORDER BY u.prestige DESC, u.xp DESC, u.id ASC`,
        ).map((r) => ({ ...r, value: levelForXp(r.xp), total_n: degreeCount() }));
      }
      if (stat === 'winrate') {
        /* rolling: each player's last ROLLING rated games, at least BOARD_MIN.winrate of them */
        return sql.all(
          `SELECT u.name, u.display_name AS displayName, u.flair, CASE WHEN u.age_band = 'u13' THEN NULL ELSE u.flag END flag, u.xp, u.prestige, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus, ROUND(100.0 * r.wins / r.games, 1) value, r.games games, r.wins wins, COUNT(*) OVER () total_n
           FROM (SELECT user_id, COUNT(*) games, SUM(result = 1) wins FROM
                  (SELECT user_id, result, ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY ended DESC) rn FROM game_players WHERE ranked = 1)
                 WHERE rn <= ${ROLLING} GROUP BY user_id HAVING games >= ${BOARD_MIN.winrate}) r
           JOIN users u ON u.id = r.user_id ORDER BY value DESC, r.user_id ASC ${limitSql(at)}`,
        );
      }
      /* all time, once its running totals are built (boardTotals.ts): one row per account, the same rows and order as
         the sum over every rated game below (10 s or more at 5,000,000 records). Only accounts with BOARD_MIN.allTime
         rated games (shared/boardMin.ts), read from the index board_totals_games (its range games >= the floor), then
         sorted by the board's value: a page costs about one index entry, one row and a sort place per account at the
         floor or over, whichever page it is (0.4 to 0.7 us each: 1 to 2 ms at 2,900 such accounts, 3 to 6 ms at 7,300,
         of 460,000 with rated games; walking the value's own index instead read 140 ms for a last page). The board's
         size comes with it (COUNT(*) OVER). (The floor is written into the statement, as `games > 0`, so SQLite may
         use that partial index.) */
      if (since <= 0 && (BOARD_COLS as readonly string[]).includes(stat) && boardTotalsReady(sql)) {
        const col = stat as BoardCol;
        return sql.all(
          `SELECT u.name, u.display_name AS displayName, u.flair, CASE WHEN u.age_band = 'u13' THEN NULL ELSE u.flag END flag, u.xp, u.prestige, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus, t.${col} value, t.games, t.wins, COUNT(*) OVER () total_n
           FROM board_totals t INDEXED BY board_totals_games JOIN users u ON u.id = t.user_id
           WHERE t.games > 0 AND t.games >= ${BOARD_MIN.allTime | 0} AND t.${col} > 0 ORDER BY t.${col} DESC, t.last_ended ASC, t.user_id ASC ${limitSql(at)}`,
        );
      }
      /* today's, the week's or the month's board, from its running totals (boardTotals.ts board_period) once that period
         started after they did: that period's players only, the same rows and order as the sum below */
      const per = since > 0 && (BOARD_COLS as readonly string[]).includes(stat) ? boardPeriodOf(sql, since, Date.now(), periodStart) : null;
      if (per) {
        const col = stat as BoardCol;
        return sql.all(
          `SELECT u.name, u.display_name AS displayName, u.flair, CASE WHEN u.age_band = 'u13' THEN NULL ELSE u.flag END flag, u.xp, u.prestige, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus, t.${col} value, t.games, t.wins, COUNT(*) OVER () total_n
           FROM board_period t JOIN users u ON u.id = t.user_id
           WHERE t.period = ? AND t.start = ? AND t.${col} > 0 ORDER BY value DESC, t.last_ended ASC, t.user_id ASC ${limitSql(at)}`,
          per, since,
        );
      }
      const expr = stat === 'wins' ? 'SUM(gp.result = 1)' : stat === 'games' ? 'COUNT(*)' : `SUM(gp.${stat})`;
      /* (read by end time, gp_ended, made with the table: SQLite's own pick, gp_rated_cover, reads every rated game even
         for today's board; this way a day's board takes 2 ms instead of 11 at 500k records, all time 265 instead of 310.
         Games and wins need only the result, which gp_rated_cover holds, so those keep SQLite's pick.) */
      const by = stat === 'games' || stat === 'wins' ? '' : ' INDEXED BY gp_ended';
      /* (all time: the same floor as the running totals' board; a period's board has none) */
      const floor = since <= 0 ? BOARD_MIN.allTime : 0;
      return sql.all(
        `SELECT u.name, u.display_name AS displayName, u.flair, CASE WHEN u.age_band = 'u13' THEN NULL ELSE u.flag END flag, u.xp, u.prestige, (u.plus_until > CAST(strftime('%s', 'now') AS INTEGER) * 1000) plus, ${expr} value, COUNT(*) games, SUM(gp.result = 1) wins, COUNT(*) OVER () total_n
         FROM game_players gp${by} JOIN users u ON u.id = gp.user_id
         WHERE gp.ended >= ? AND gp.ranked = 1 GROUP BY gp.user_id HAVING value > 0 AND COUNT(*) >= ? ORDER BY value DESC, MAX(gp.ended) ASC, gp.user_id ASC ${limitSql(at)}`,
        since, floor,
      );
    },
    /* ---------- editor drafts (src/server/drafts.ts) ---------- */
    draftsOf: (userId: number) =>
      sql.all<{ id: string; name: string; w: number; h: number; mode: string; published: string | null; created: number; updated: number }>(
        'SELECT id, name, w, h, mode, published, created, updated FROM map_drafts WHERE user_id = ? ORDER BY updated DESC LIMIT 200', userId,
      ),
    draftById: (id: string, userId: number) => sql.get<{ id: string; name: string; def: string; updated: number }>('SELECT id, name, def, updated FROM map_drafts WHERE id = ? AND user_id = ?', id, userId),
    draftCount: (userId: number) => sql.get<{ n: number }>('SELECT COUNT(*) n FROM map_drafts WHERE user_id = ?', userId)?.n ?? 0,
    insertDraft: (id: string, userId: number, name: string, def: string, w: number, h: number, mode: string, published: string | null, now: number) =>
      sql.run('INSERT INTO map_drafts (id, user_id, name, def, w, h, mode, published, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, userId, name, def, w, h, mode, published, now, now),
    updateDraft: (id: string, userId: number, name: string, def: string, w: number, h: number, mode: string, published: string | null, now: number) =>
      sql.run('UPDATE map_drafts SET name = ?, def = ?, w = ?, h = ?, mode = ?, published = ?, updated = ? WHERE id = ? AND user_id = ?', name, def, w, h, mode, published, now, id, userId).changes > 0,
    deleteDraft: (id: string, userId: number) => sql.run('DELETE FROM map_drafts WHERE id = ? AND user_id = ?', id, userId).changes > 0,
    mapsByAuthor: (userId: number) => sql.all<{ id: string; name: string; def: string; updated: number; visibility: string }>('SELECT id, name, def, updated, visibility FROM maps WHERE author_id = ? ORDER BY updated DESC LIMIT 200', userId),
  };
  
  return out;
}

export type Db = ReturnType<typeof makeDb>;
