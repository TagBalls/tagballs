import type { Db, Sql } from './db';
import { glickoEdge, glickoIdle, glickoMatch, type Glicko } from '../shared/glicko2';
import { rankedApplied, rankedStakes, type Stake } from '../shared/rankedStakes';
import { RANKED, RANKED_RULES, isRankedFamily, rankedShown, type RankedFamily, type RankedShown } from '../shared/ranked';
import { rankedSeasonNow } from './rankedSeasons';
import { SEASON_CHART_MAX, SEASONS_MAX, type SeasonChart, type SeasonPast } from '../shared/rankedSeasonLive';
import { casualLeftSchema } from './casualLeft';
import { BOARD_MIN } from '../shared/boardMin';
import { RANKED_RULE, RANKED_TIERS2_LIVE, chartTierCode, rankedCuts, rankedRuleOf, rankedTierRank, rankedTopNeed, type RankedCuts } from '../shared/rankedTiers';
import { tierFor } from '../shared/ranks';
import { IN_JSON, jsonList } from './sqlChunks';

export function rankedSchema(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS ranked_ratings (user_id INTEGER NOT NULL, family TEXT NOT NULL, r REAL NOT NULL, rd REAL NOT NULL, vol REAL NOT NULL,
    games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0, seeded INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, family))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS ranked_seasons (user_id INTEGER NOT NULL, family TEXT NOT NULL, season INTEGER NOT NULL, r REAL NOT NULL,
    games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, peak REAL NOT NULL, PRIMARY KEY (user_id, family, season))`);
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_seasons_board ON ranked_seasons(family, season, games, r)');
  sql.exec(`CREATE TABLE IF NOT EXISTS ranked_matches (id TEXT PRIMARY KEY, family TEXT NOT NULL, season INTEGER NOT NULL, ended INTEGER NOT NULL,
    side INTEGER NOT NULL, winner INTEGER NOT NULL, map_id TEXT NOT NULL DEFAULT '', room TEXT NOT NULL DEFAULT '')`);
  sql.exec(`CREATE TABLE IF NOT EXISTS ranked_match_players (match_id TEXT NOT NULL, user_id INTEGER NOT NULL, side INTEGER NOT NULL, result INTEGER NOT NULL,
    delta REAL NOT NULL, r_after REAL NOT NULL, ended INTEGER NOT NULL, left_game INTEGER NOT NULL DEFAULT 0, afk INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (match_id, user_id))`);
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_mp_user ON ranked_match_players(user_id, ended)');
  /* a player's ties only (the record's losses are games less wins less ties; the counters keep no ties): rankedTies */
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_mp_ties ON ranked_match_players(user_id) WHERE result = 0');
  /* wins over opponents by their network's hash (rankedLine.ts netHash), for the per-network day cap; a winner's rows
     older than two days go when they next win */
  /* a season's end (rankedSeasonEnd.ts): each placed player's final rating and tier, peak and place, kept for good (the
     frozen board, the profile's past seasons); and each season's run, paged by a cursor so a restart resumes it */
  sql.exec(`CREATE TABLE IF NOT EXISTS ranked_season_ends (season INTEGER NOT NULL, family TEXT NOT NULL, user_id INTEGER NOT NULL, place INTEGER NOT NULL,
    r REAL NOT NULL, peak REAL NOT NULL, tier TEXT NOT NULL, peak_tier TEXT NOT NULL, games INTEGER NOT NULL, wins INTEGER NOT NULL, PRIMARY KEY (season, family, user_id))`);
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_season_ends_board ON ranked_season_ends(family, season, place)');
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_season_ends_user ON ranked_season_ends(user_id, season)');
  sql.exec(`CREATE TABLE IF NOT EXISTS ranked_season_runs (season INTEGER NOT NULL, family TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, place INTEGER NOT NULL DEFAULT 0,
    last_r REAL, last_user INTEGER, granted INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (season, family))`);
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_seasons_order ON ranked_seasons(family, season, r, user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS ranked_net_wins (user_id INTEGER NOT NULL, net TEXT NOT NULL, match_id TEXT NOT NULL, ended INTEGER NOT NULL, PRIMARY KEY (user_id, net, match_id))');
  addColumns(sql, 'ranked_matches', [['game_id', 'INTEGER'], ['e1', 'REAL'], ['e2', 'REAL'], ['v', 'INTEGER NOT NULL DEFAULT 0'], ['bots', 'INTEGER NOT NULL DEFAULT 0'], ['bot_level', 'TEXT']]);
  addColumns(sql, 'ranked_match_players', [['shown', 'TEXT'], ['cap', 'INTEGER NOT NULL DEFAULT 0'], ['came', 'INTEGER NOT NULL DEFAULT 0']]);
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_matches_game ON ranked_matches(game_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_matches_map ON ranked_matches(map_id, ended)');
  /* (the first match this code recorded: older rows pair only with games before it, gameOfMatch) */
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_matches_v ON ranked_matches(v, ended)');
  /* casual games left during play whose record has not come (casualLeft.ts: a first ranked game's seed can still move) */
  casualLeftSchema(sql);
}
function addColumns(sql: Sql, table: string, cols: [string, string][]) {
  const have = new Set(sql.all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name));
  for (const [name, type] of cols) if (!have.has(name)) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
}

/* an account deleted: its ratings and its rows in matches (the matches stay, for the others in them); on a finished
   season's frozen board its row keeps its place, without who it was (user_id becomes minus its rowid: unique, never an
   account, so the board shows "Deleted player" and nobody else's place moves); a done run's cursor forgets it */
export function deleteRankedOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM ranked_ratings WHERE user_id = ?', userId);
  sql.run('DELETE FROM ranked_seasons WHERE user_id = ?', userId);
  sql.run('DELETE FROM ranked_match_players WHERE user_id = ?', userId);
  sql.run('DELETE FROM ranked_net_wins WHERE user_id = ?', userId);
  sql.run('DELETE FROM casual_left WHERE user_id = ?', userId);
  sql.run('UPDATE ranked_season_ends SET user_id = -rowid WHERE user_id = ?', userId);
  sql.run('UPDATE ranked_season_runs SET last_user = NULL WHERE last_user = ? AND done = 1', userId);
}

/* (noGain: a win gains nothing, a loss still counts: the same-pair cap, RANKED.pairWinsPerDay) */
/* (noLoss: a substitute who came into a game under way: a loss costs nothing, a win counts) */
/* (net: their network's hash: a win records the losing side's networks, ranked_net_wins) */
/* (cap: why a change is held, the cap column; came: a substitute or a person in a bot's seat) */
interface RankedSeat { userId: number; side: 1 | 2; left?: boolean; afk?: boolean; noGain?: boolean; noLoss?: boolean; net?: string; cap?: number; came?: boolean }
interface RankedMatch {
  /* World's id for this match (made when it formed); the record is keyed by it */
  id: string;
  family: RankedFamily;
  ended: number;
  /* the winning side, 1 or 2; 0 a tie */
  winner: 0 | 1 | 2;
  mapId?: string;
  room?: string;
  /* the saved game (games.id) the room's record made, when it made one */
  gameId?: number;
  seats: RankedSeat[];
  /* bot seats a side when it was made, and their level (fair matches) */
  bots?: number;
  botLevel?: string;
}
export interface RankedOutcome { userId: number; result: 1 | 0 | -1; delta: number; r: number; rd: number; shown: RankedShown }

type RatingRow = { r: number; rd: number; vol: number; games: number; wins: number; last: number; seeded: number };
type SeasonRow = { r: number; games: number; wins: number; peak: number };

/* why a match can't be recorded, or null */
function rankedMatchProblem(m: RankedMatch): string | null {
  if (typeof m.id !== 'string' || !/^[A-Za-z0-9_-]{6,64}$/.test(m.id)) return 'bad id';
  if (!Number.isFinite(m.ended)) return 'bad end';
  if (m.winner !== 0 && m.winner !== 1 && m.winner !== 2) return 'bad winner';
  const ids = new Set<number>();
  for (const s of m.seats) {
    if (!Number.isInteger(s.userId) || s.userId <= 0) return 'a seat with no account';
    if (s.side !== 1 && s.side !== 2) return 'bad side';
    if (ids.has(s.userId)) return 'a player twice';
    ids.add(s.userId);
  }
  if (!m.seats.some((s) => s.side === 1) || !m.seats.some((s) => s.side === 2)) return 'a side with nobody';
  return null;
}

/* a player's lasting rating (a new one if none: from the old Elo of the same game when it rests on enough games:
   Capture's from 'ctf', Duel's from 'duel', Eggball's from 'egg', shared/ranks.ts RatedQueue) */
const SEED_QUEUE: Record<RankedFamily, string> = { capture: 'ctf', egg: 'egg', duel: 'duel' };
/* A player with no rating yet in this game is rated from the old Elo when the record lands (ratingOf), and a casual game
   they left that has not sent its record yet can land first and move it (rated as a leaver, one more rated game).
   `outstanding`: such a record (casualLeft.ts casualOpen, or one they left to accept this match: rankedLine.ts excused).
   With none outstanding the old Elo can't move before the record, so the seed is what the stakes read. */
export function seedCanMove(sql: Sql, userId: number, family: RankedFamily, outstanding: boolean): boolean {
  return outstanding && !sql.get('SELECT 1 FROM ranked_ratings WHERE user_id = ? AND family = ?', userId, family);
}
export function ratingOf(sql: Sql, userId: number, family: RankedFamily = 'capture'): RatingRow {
  const row = sql.get<RatingRow>('SELECT r, rd, vol, games, wins, last, seeded FROM ranked_ratings WHERE user_id = ? AND family = ?', userId, family);
  if (row) return row;
  const old = family === 'capture'
    ? sql.get<{ rating: number; rated: number }>("SELECT rating, rated FROM queue_ratings WHERE user_id = ? AND queue = 'ctf'", userId)
    : sql.get<{ rating: number; rated: number }>('SELECT rating, rated FROM queue_ratings WHERE user_id = ? AND queue = ?', userId, SEED_QUEUE[family]);
  if (old && old.rated >= RANKED.seedMinGames) return { r: old.rating, rd: RANKED.seededRd, vol: RANKED.startVol, games: 0, wins: 0, last: 0, seeded: 1 };
  return { r: RANKED.start, rd: RANKED.startRd, vol: RANKED.startVol, games: 0, wins: 0, last: 0, seeded: 0 };
}

/* Everyone's rating going into a match ended (or to end) at `at`: the lasting row with time away added to its RD, and
   a first match of the season lifting the RD to seasonRd; the season row as it stands. The record and the stakes
   (rankedStakesFor) both read it here, so what the intro shows is rated from the same numbers. Two key reads a seat. */
function rankedBefore(sql: Sql, family: RankedFamily, season: number, seats: readonly { userId: number }[], at: number) {
  return seats.map((s) => {
    const row = ratingOf(sql, s.userId, family);
    const srow = sql.get<SeasonRow>('SELECT r, games, wins, peak FROM ranked_seasons WHERE user_id = ? AND family = ? AND season = ?', s.userId, family, season) ?? null;
    let rd = row.last ? glickoIdle(row, Math.floor((at - row.last) / RANKED.idleMs), RANKED.startRd) : row.rd;
    if (!srow && row.games > 0) rd = Math.max(rd, RANKED.seasonRd);
    return { row, srow, g: { r: row.r, rd, vol: row.vol } as Glicko };
  });
}
/* what a player sees of their rating before a match, from rankedBefore's rows (as rankedView shows it); `cuts`: the
   season board's top-tier cuts (rankedCutsOf), used when the player is on that board at `now` */
const shownBefore = (b: { row: RatingRow; srow: SeasonRow | null }, cuts?: RankedCuts | null, now = Date.now()): RankedShown =>
  rankedShown({ r: b.srow?.r ?? RANKED.start + (b.row.r - RANKED.start) * RANKED.seasonCarry, rd: b.row.rd, games: b.row.games, seasonGames: b.srow?.games ?? 0, seeded: !!b.row.seeded,
    cuts: cuts && onRankedBoard({ rd: b.row.rd, games: b.row.games, seasonGames: b.srow?.games ?? 0, last: b.row.last }, now) ? cuts : null });

/* The season board's rule (rankedLine.ts board, rankedPageOf's place, rankedSeasonEnd.ts onBoardAtEnd at a season's
   end): BOARD_MIN.ranked ranked games of that game in all (ranked_ratings.games, every season; shared/boardMin.ts)
   and BOARD_MIN.rankedSeason of them this season, settled, a ranked game in the last RANKED.boardIdleMs. Only
   players on it can hold a top tier. RANKED_BOARD_SQL is the same rule on a ranked_seasons row s joined to its
   ranked_ratings row g, with rankedBoardArgs(now) as its four arguments. */
const onRankedBoard = (o: { rd: number; games: number; seasonGames: number; last: number }, now: number) =>
  o.rd < RANKED.boardRd && o.games >= BOARD_MIN.ranked && o.seasonGames >= BOARD_MIN.rankedSeason && o.last >= now - RANKED.boardIdleMs;
export const RANKED_BOARD_SQL = 's.games >= ? AND g.games >= ? AND g.rd < ? AND g.last >= ?';
export const rankedBoardArgs = (now: number) => [BOARD_MIN.rankedSeason, BOARD_MIN.ranked, RANKED.boardRd, now - RANKED.boardIdleMs] as const;
const RANKED_CUTS_MS = 60_000;
const cutsKept = new WeakMap<Db, Map<string, { at: number; cuts: RankedCuts }>>();
const BOARD_WHERE = `FROM ranked_seasons s JOIN ranked_ratings g ON g.user_id = s.user_id AND g.family = s.family
  WHERE s.family = ? AND s.season = ? AND ${RANKED_BOARD_SQL}`;
export function rankedCutsOf(db: Db, family: RankedFamily, season: number, now = Date.now(), fresh = false): RankedCuts | null {
  if (!RANKED_TIERS2_LIVE) return null;
  let m = cutsKept.get(db);
  if (!m) cutsKept.set(db, (m = new Map()));
  const key = `${family}:${season}`, k = m.get(key);
  if (!fresh && k && now - k.at < RANKED_CUTS_MS && now >= k.at) return k.cuts;
  const args = [family, season, ...rankedBoardArgs(now)] as const;
  const of = db.sql.get<{ n: number }>(`SELECT COUNT(*) n ${BOARD_WHERE}`, ...args)?.n ?? 0;
  const need = rankedTopNeed(of);
  const top = need ? db.sql.all<{ r: number }>(`SELECT s.r ${BOARD_WHERE} ORDER BY s.r DESC LIMIT ?`, ...args, need).map((x) => x.r) : [];
  const cuts = rankedCuts(of, top);
  m.set(key, { at: now, cuts });
  return cuts;
}

const resultOf = (m: RankedMatch, s: RankedSeat): 1 | 0 | -1 => (s.left ? -1 : m.winner === 0 ? 0 : m.winner === s.side ? 1 : -1);

/* Record a finished ranked match: everyone's new lasting and season rating, once. A second call with the same id
   writes nothing and answers from the saved rows. Throws on a match that can't be recorded (rankedMatchProblem). */
function recordRankedMatch(db: Db, m: RankedMatch, now = Date.now()): RankedOutcome[] {
  const bad = rankedMatchProblem(m);
  if (bad) throw new Error(`ranked match ${String(m.id).slice(0, 64)}: ${bad}`);
  const sql = db.sql;
  const season = rankedSeasonNow(db, m.ended);
  const side = Math.max(m.seats.filter((s) => s.side === 1).length, m.seats.filter((s) => s.side === 2).length);
  /* (the ratings are read before the match row is written: the row only marks the id as taken) */
  const before = rankedBefore(sql, m.family, season, m.seats, m.ended).map((b, i) => ({ ...b, s: m.seats[i] }));
  const edge = glickoEdge(before.map((b) => ({ ...b.g, side: b.s.side === 1 ? 0 : 1 })));
  const gameId = Number.isInteger(m.gameId) && m.gameId! > 0 ? m.gameId! : null;
  const bots = Number.isInteger(m.bots) && m.bots! > 0 ? Math.min(m.bots!, 8) : 0;
  const fresh = sql.run('INSERT OR IGNORE INTO ranked_matches (id, family, season, ended, side, winner, map_id, room, game_id, e1, e2, v, bots, bot_level) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
    m.id, m.family, season, m.ended, side, m.winner, m.mapId ?? '', m.room ?? '', gameId, edge[0], edge[1], bots, bots && typeof m.botLevel === 'string' ? m.botLevel.slice(0, 16) : null).changes > 0;
  if (!fresh) return savedOutcomes(db, m.id, m.family);
  const after = glickoMatch(before.map((b) => ({ ...b.g, side: b.s.side === 1 ? 0 : 1, s: resultOf(m, b.s) === 1 ? 1 : resultOf(m, b.s) === 0 ? 0.5 : 0 })), RANKED.tau);
  const rated: { delta: number; r: number; sR: number; sGames: number }[] = [];
  before.forEach((b, i) => {
    const res = resultOf(m, b.s);
    /* AFK most of the game (the room's AFK rule): no gain on a win; the RD still moves */
    const r = rankedApplied(b.g.r, after[i].r, b.s);
    const delta = r - b.g.r;
    const won = res === 1 ? 1 : 0;
    sql.run(`INSERT INTO ranked_ratings (user_id, family, r, rd, vol, games, wins, last, seeded) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, family) DO UPDATE SET r = excluded.r, rd = excluded.rd, vol = excluded.vol, games = excluded.games, wins = excluded.wins, last = excluded.last`,
      b.s.userId, m.family, r, after[i].rd, after[i].vol, b.row.games + 1, b.row.wins + won, m.ended, b.row.seeded);
    const sBefore = b.srow?.r ?? RANKED.start + (b.g.r - RANKED.start) * RANKED.seasonCarry;
    const sGames = (b.srow?.games ?? 0) + 1;
    const sR = sBefore + delta;
    /* the peak counts once placed for the season */
    const peak = sGames >= RANKED.seasonPlacement ? Math.max(b.srow?.peak ?? -Infinity, sR) : b.srow?.peak ?? sR;
    sql.run(`INSERT INTO ranked_seasons (user_id, family, season, r, games, wins, peak) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, family, season) DO UPDATE SET r = excluded.r, games = excluded.games, wins = excluded.wins, peak = excluded.peak`,
      b.s.userId, m.family, season, sR, sGames, (b.srow?.wins ?? 0) + won, peak);
    rated.push({ delta, r, sR, sGames });
  });
  const cuts = rankedCutsOf(db, m.family, season, m.ended, true);
  const out: RankedOutcome[] = [];
  before.forEach((b, i) => {
    const res = resultOf(m, b.s);
    const { delta, r, sR, sGames } = rated[i];
    const shown = rankedShown({ r: sR, rd: after[i].rd, games: b.row.games + 1, seasonGames: sGames, seeded: !!b.row.seeded,
      cuts: cuts && onRankedBoard({ rd: after[i].rd, games: b.row.games + 1, seasonGames: sGames, last: m.ended }, m.ended) ? cuts : null });
    const placed = 'rating' in shown && 'placement' in shownBefore(b);
    const kept = { ...shown, ...(placed ? { placed: 1 } : {}), ...(RANKED_TIERS2_LIVE ? { l: RANKED_RULE } : {}) };
    sql.run('INSERT INTO ranked_match_players (match_id, user_id, side, result, delta, r_after, ended, left_game, afk, shown, cap, came) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      m.id, b.s.userId, b.s.side, res, delta, r, m.ended, b.s.left ? 1 : 0, b.s.afk ? 1 : 0, JSON.stringify(kept), b.s.cap ?? 0, b.s.came ? 1 : 0);
    out.push({ userId: b.s.userId, result: res, delta, r, rd: after[i].rd, shown });
    if (res === 1) {
      const nets = [...new Set(m.seats.filter((o) => o.side !== b.s.side && o.net).map((o) => o.net!))];
      if (nets.length) sql.run('DELETE FROM ranked_net_wins WHERE user_id = ? AND ended < ?', b.s.userId, m.ended - 2 * 864e5);
      for (const net of nets) sql.run('INSERT OR IGNORE INTO ranked_net_wins (user_id, net, match_id, ended) VALUES (?, ?, ?, ?)', b.s.userId, net, m.id, m.ended);
    }
  });
  return out;
}

/* the outcomes a recorded match gave, from its rows (an account deleted since is left out) */
function savedOutcomes(db: Db, id: string, family: RankedFamily): RankedOutcome[] {
  const rows = db.sql.all<{ user_id: number; result: number; delta: number; r_after: number; season: number }>(
    'SELECT p.user_id, p.result, p.delta, p.r_after, m.season FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.match_id = ? ORDER BY p.side, p.user_id', id);
  return rows.map((p) => {
    const v = rankedView(db, p.user_id, family, p.season);
    return { userId: p.user_id, result: (p.result as 1 | 0 | -1), delta: p.delta, r: p.r_after, rd: v.rd, shown: v.shown };
  });
}

/* a player's ranked state now: what they see, and the numbers behind it (the profile, the Play button); `ties`
   (rankedTies, the reads for the page): each record's ties, so the page can tell losses from ties */
/* (a top tier only on the season board, by its cuts: rankedCutsOf) */
export function rankedView(db: Db, userId: number, family: RankedFamily = 'capture', season = rankedSeasonNow(db), ties?: RankedTies, now = Date.now()) {
  const row = ratingOf(db.sql, userId, family);
  const s = db.sql.get<SeasonRow>('SELECT r, games, wins, peak FROM ranked_seasons WHERE user_id = ? AND family = ? AND season = ?', userId, family, season);
  const sR = s?.r ?? RANKED.start + (row.r - RANKED.start) * RANKED.seasonCarry;
  const on = RANKED_TIERS2_LIVE && !!s && onRankedBoard({ rd: row.rd, games: row.games, seasonGames: s.games, last: row.last }, now);
  return { season, games: row.games, wins: row.wins, rd: row.rd, seasonGames: s?.games ?? 0, seasonWins: s?.wins ?? 0,
    ...(ties ? { ties: tiesIn(ties, family), seasonTies: tiesIn(ties, family, season) } : {}),
    shown: rankedShown({ r: sR, rd: row.rd, games: row.games, seasonGames: s?.games ?? 0, seeded: !!row.seeded, cuts: on ? rankedCutsOf(db, family, season, now) : null }) };
}

/* A player's ranked ties by game and season ("capture:12" → 1), for the record (wins, losses, ties): ranked_ratings
   and ranked_seasons count games and wins only, and a match's result is 1 won, -1 lost (a leaver's result is -1 whatever
   the score, rankedStore resultOf; an idle player takes the side's result) or 0 a tie. One read of the partial index
   ranked_mp_ties (only tie rows), then each tie's match by its key: cost grows with the player's ties, not their games. */
type RankedTies = Record<string, number>;
export function rankedTies(sql: Sql, userId: number): RankedTies {
  const out: RankedTies = {};
  for (const x of sql.all<{ family: string; season: number; n: number }>(
    'SELECT m.family, m.season, COUNT(*) n FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ? AND p.result = 0 GROUP BY m.family, m.season', userId))
    out[`${x.family}:${x.season}`] = x.n;
  return out;
}
/* (no season: every season of that game) */
function tiesIn(t: RankedTies, family: string, season?: number): number {
  if (season !== undefined) return t[`${family}:${season}`] ?? 0;
  let n = 0;
  for (const k in t) if (k.startsWith(`${family}:`)) n += t[k];
  return n;
}

/* the rating after each of a player's last `n` ranked matches, oldest first (the profile's graph); one indexed read */
/* (family: that game's matches only, through each match's row: with more than one ranked game on; absent: every match,
   as when Capture was the only one) */
export function rankedGraph(sql: Sql, userId: number, n = 100, family?: RankedFamily): { ended: number; r: number; result: number }[] {
  if (family) return sql.all<{ ended: number; r: number; result: number }>('SELECT p.ended, p.r_after r, p.result FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ? AND m.family = ? ORDER BY p.ended DESC, p.match_id DESC LIMIT ?', userId, family, Math.max(1, Math.min(500, n | 0))).reverse();
  return sql.all<{ ended: number; r: number; result: number }>('SELECT ended, r_after r, result FROM ranked_match_players WHERE user_id = ? ORDER BY ended DESC, match_id DESC LIMIT ?', userId, Math.max(1, Math.min(500, n | 0))).reverse();
}

const RANKED_PAGE_GAMES = 10;
const RANKED_PAGE_GRAPH = 200;
const RANKED_PLACE_CAP = 10_000;
/* (game: the match page's id, /m/<game>, when the match's saved game is known) */
interface RankedPageGame { id: string; ended: number; result: number; delta: number; side: number; left: boolean; map: string; mapName?: string; score?: [number, number]; game?: number }
interface RankedPageMine { graph: { ended: number; r: number }[]; games: RankedPageGame[]; place: number | null; placeOver?: number }
/* (cap: RANKED_PLACE_CAP; scripts/ranked-page-test.ts passes a small one) */
export function rankedPageOf(db: Db, userId: number, family: RankedFamily, season: number, seasonFrom: number, now = Date.now(), cap = RANKED_PLACE_CAP): RankedPageMine {
  const sql = db.sql;
  const s = sql.get<SeasonRow>('SELECT r, games, wins, peak FROM ranked_seasons WHERE user_id = ? AND family = ? AND season = ?', userId, family, season);
  const graph: RankedPageMine['graph'] = [];
  if (s) {
    let r = s.r;
    for (const x of sql.all<{ ended: number; delta: number }>(
      'SELECT p.ended, p.delta FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ? AND p.ended >= ? AND m.family = ? AND m.season = ? ORDER BY p.ended DESC, p.match_id DESC LIMIT ?',
      userId, seasonFrom, family, season, RANKED_PAGE_GRAPH)) {
      graph.push({ ended: x.ended, r: Math.round(r) });
      r -= x.delta;
    }
    graph.reverse();
  }
  const games = sql.all<{ id: string; ended: number; result: number; delta: number; side: number; left_game: number; map_id: string; winner: number; game_id: number | null; v: number }>(
    'SELECT p.match_id id, p.ended, p.result, p.delta, p.side, p.left_game, m.map_id, m.winner, m.game_id, m.v FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ? AND m.family = ? ORDER BY p.ended DESC, p.match_id DESC LIMIT ?',
    userId, family, RANKED_PAGE_GAMES).map((x): RankedPageGame => {
    /* (the match's own game by its id; an older match only when exactly one game fits it: gameOfMatch) */
    const gid = gameOfMatch(sql, x);
    const g = gid ? sql.get<{ red: number; blue: number; map_name: string }>('SELECT red, blue, map_name FROM games WHERE id = ?', gid) : undefined;
    return {
      id: x.id, ended: x.ended, result: x.result, delta: Math.round(x.delta), side: x.side, left: !!x.left_game, map: x.map_id,
      ...(g ? { mapName: g.map_name, score: (x.side === 2 ? [g.blue, g.red] : [g.red, g.blue]) as [number, number], game: gid! } : {}),
    };
  });
  let place: number | null = null;
  const row = ratingOf(sql, userId, family);
  /* (the board's own rule, onRankedBoard) */
  if (s && onRankedBoard({ rd: row.rd, games: row.games, seasonGames: s.games, last: row.last }, now)) {
    const b = placeBoardOf(db, family, season, now, cap);
    const p = placeOf(b.rs, cap, s.r, b.by.get(userId));
    if (p.place === null) return { graph, games, place: null, placeOver: cap };
    place = p.place;
  }
  return { graph, games, place };
}

const shownRating = (r: number) => Math.round(r);
function placeOf(rs: readonly number[], cap: number, r: number, was?: number): { place: number | null; placeOver?: number } {
  const R = shownRating(r);
  if (rs.length >= cap && R < rs[rs.length - 1]) return { place: null, placeOver: cap };
  let lo = 0, hi = rs.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (rs[m] > R) lo = m + 1;
    else hi = m;
  }
  const n = lo - (was !== undefined && shownRating(was) > R ? 1 : 0);
  return n < cap ? { place: n + 1 } : { place: null, placeOver: cap };
}
/* The kept place board: a game's season board as shown ratings, highest first, its top `cap` only, read at most once
   per RANKED_PLACE_MS a game and season (as the board itself is kept 60 s at the edge, edgeCache.ts) and shared by every
   player's page: a page view reads no rows for its place, whatever the number of players. One read: ranked_seasons_order
   from the top (index order, no sort), each row's ranked_ratings by its key for the board's rule, until `cap` players
   on the board (rows off the board in between are read and passed). Rows read per refresh: 10,000 rated players on the
   board, 10,000 index rows and 10,000 key reads; 100,000, the same, capped at RANKED_PLACE_CAP (those past it say
   "#10,000+"); plus any off the board rated higher. Kept in memory: at most `cap` numbers and ids a game. */
const RANKED_PLACE_MS = 60_000;
/* (the board's rule with its season-games term kept off the index, `+s.games`: else the planner walks
   ranked_seasons_board by games, every row of the season's board, and sorts them; scripts/ranked-page-test.ts plan) */
const PLACE_WHERE = BOARD_WHERE.replace('s.games >= ?', '+s.games >= ?');
type PlaceBoard = { at: number; rs: number[]; by: Map<number, number> };
const placeKept = new WeakMap<Db, Map<string, PlaceBoard>>();
function placeBoardOf(db: Db, family: RankedFamily, season: number, now = Date.now(), cap = RANKED_PLACE_CAP): PlaceBoard {
  let m = placeKept.get(db);
  if (!m) placeKept.set(db, (m = new Map()));
  const key = `${family}:${season}:${cap}`, k = m.get(key);
  if (k && now - k.at < RANKED_PLACE_MS && now >= k.at) return k;
  const rows = db.sql.all<{ u: number; r: number }>(`SELECT s.user_id u, s.r ${PLACE_WHERE} ORDER BY s.r DESC, s.user_id DESC LIMIT ?`, family, season, ...rankedBoardArgs(now), cap);
  const b: PlaceBoard = { at: now, rs: rows.map((x) => shownRating(x.r)), by: new Map(rows.map((x) => [x.u, x.r])) };
  m.set(key, b);
  return b;
}

/* The season chart (shared/rankedSeasonLive.ts): the season rating after each of a player's ranked games this season,
   oldest first, the newest SEASON_CHART_MAX of them, with the season's peak. null until the player is placed for the
   season (no number shows in placement, so none is sent). Nothing is stored for it: the season rating moves by each
   game's change (recordRankedMatch), so it is walked back from the season row, as rankedPageOf's graph is. No times
   are sent. `before` (a viewer who is not shown the player's days, profileDays.ts daysShown): only games that ended
   before it, and the peak among those points, so nothing tells of a game played since.
   Cost: one key read and at most SEASON_CHART_MAX index rows (ranked_mp_user from the season's start), each match by
   its key. */
export function rankedSeasonChart(db: Db, userId: number, family: RankedFamily, season: number, seasonFrom: number, before?: number): SeasonChart | null {
  const sql = db.sql;
  const s = sql.get<SeasonRow>('SELECT r, games, wins, peak FROM ranked_seasons WHERE user_id = ? AND family = ? AND season = ?', userId, family, season);
  if (!s || s.games < RANKED.seasonPlacement) return null;
  /* (and a new rating's own placement games, longer than a season's: no number until the page shows one) */
  const row = ratingOf(sql, userId, family);
  if ('placement' in rankedShown({ r: s.r, rd: row.rd, games: row.games, seasonGames: s.games, seeded: !!row.seeded })) return null;
  const pts: number[] = [];
  const marks: { tier: string | null; rule: 1 | 2 }[] = [];
  let r = s.r, cut = 0;
  for (const x of sql.all<{ ended: number; delta: number; shown: string | null }>(
    'SELECT p.ended, p.delta, p.shown FROM ranked_match_players p JOIN ranked_matches m ON m.id = p.match_id WHERE p.user_id = ? AND p.ended >= ? AND m.family = ? AND m.season = ? ORDER BY p.ended DESC, p.match_id DESC LIMIT ?',
    userId, seasonFrom, family, season, SEASON_CHART_MAX)) {
    if (before === undefined || x.ended < before) {
      pts.push(Math.round(r));
      if (RANKED_TIERS2_LIVE) marks.push(chartTier(x.shown, Math.round(r)));
    } else cut++;
    r -= x.delta;
  }
  pts.reverse();
  marks.reverse();
  /* (the game number of the first point: the season's games less those drawn and those cut) */
  const first = Math.max(1, s.games - cut - pts.length + 1);
  /* (a point still in the season's placement shows no tier, whatever its row says) */
  marks.forEach((k, i) => {
    if (first + i < RANKED.seasonPlacement) k.tier = null;
  });
  const extra = RANKED_TIERS2_LIVE ? { tiers: marks.map(chartTierCode).join('') } : {};
  /* (games cut: the season as it stood at the cut; still in placement then, the season's or a new rating's, or nothing
     left to draw: nothing) */
  if (before !== undefined && cut > 0) {
    if (!pts.length || first + pts.length - 1 < RANKED.seasonPlacement || (!row.seeded && row.games - cut < RANKED.placement)) return null;
    /* the peak counts once placed (recordRankedMatch): the placed points shown */
    const placed = pts.slice(Math.max(0, RANKED.seasonPlacement - first));
    return { pts, first, peak: Math.max(...placed), ...extra };
  }
  return { pts, first, peak: Math.round(Math.max(s.peak, s.r)), ...extra };
}
function chartTier(shown: string | null, r: number): { tier: string | null; rule: 1 | 2 } {
  let sh: (RankedShown & { l?: number }) | null = null;
  try {
    sh = shown ? JSON.parse(shown) : null;
  } catch {
    sh = null;
  }
  if (!sh) return { tier: tierFor(r).id, rule: 1 };
  const rule = rankedRuleOf(sh);
  if (!('rating' in sh) || rankedTierRank(sh.tier) < 0) return { tier: null, rule };
  return { tier: rule === 2 && sh.settling ? null : sh.tier, rule };
}

/* a player's finished seasons for the list under the chart, newest first: final rating and tier, peak, place (one
   indexed read of ranked_season_ends, ranked_season_ends_user) */
export function rankedSeasonsOf(sql: Sql, userId: number, family: RankedFamily = 'capture', n = SEASONS_MAX): SeasonPast[] {
  return sql.all<{ season: number; place: number; r: number; tier: string; peak: number }>(
    'SELECT season, place, r, tier, peak FROM ranked_season_ends WHERE user_id = ? AND family = ? ORDER BY season DESC LIMIT ?', userId, family, Math.max(1, Math.min(SEASONS_MAX, n | 0)))
    .map((x) => ({ season: x.season, rating: Math.round(x.r), tier: x.tier, peak: Math.round(Math.max(x.peak, x.r)), place: x.place }));
}

/* ---------- World's side: a formed match waits for its room's record ---------- */

/* (sub: came in for `out`, a player taken off for idling, who takes the leave result) */
/* (bot: came into a bot's seat in a 2 v 2: rated as normal when seated by RANKED.botSeatFullS seconds into the game,
   else noLoss; net: the network's hash) */
/* (bots, botLevel: the bot seats a side it was made with and their level, fair matches: kept for its match row; the
   columns are additive, NULL on rows written before them) */
export interface RankedExpect { id: string; family: RankedFamily; seats: { userId: number; side: 1 | 2; sub?: boolean; out?: boolean; bot?: boolean; net?: string }[]; bots?: number; botLevel?: string }
export function rankedPendingSchema(sql: Sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS ranked_pending (room TEXT PRIMARY KEY, id TEXT NOT NULL, family TEXT NOT NULL, seats TEXT NOT NULL, made INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS ranked_pending_made ON ranked_pending(made)');
  addColumns(sql, 'ranked_pending', [['bots', 'INTEGER'], ['bot_level', 'TEXT']]);
}
export function rankedExpect(sql: Sql, room: string, e: RankedExpect, now = Date.now()) {
  sql.run('INSERT INTO ranked_pending (room, id, family, seats, made, bots, bot_level) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(room) DO UPDATE SET id = excluded.id, family = excluded.family, seats = excluded.seats, made = excluded.made, bots = excluded.bots, bot_level = excluded.bot_level',
    room, e.id, e.family, JSON.stringify(e.seats), now, e.bots ?? null, e.bots ? e.botLevel ?? null : null);
}
/* pending rows older than this are dropped (a room that never reported) */
export const RANKED_PENDING_MS = 3 * 3600_000;
/* World's alarm: the pending record of a match whose room is gone (no fresh report) RANKED_PENDING_KEEP_MS after it was
   written, at most `limit` a run; a later record of it is not rated. A room still reporting keeps its row. Back: how
   many went (worker.ts logs it). Index ranked_pending_made */
const RANKED_PENDING_KEEP_MS = 24 * 3600_000;
export function sweepPending(sql: Sql, now: number, live: (room: string) => boolean, limit = 100): number {
  let n = 0;
  for (const r of sql.all<{ room: string }>('SELECT room FROM ranked_pending WHERE made < ? ORDER BY made LIMIT ?', now - RANKED_PENDING_KEEP_MS, limit)) {
    if (live(r.room)) continue;
    n += sql.run('DELETE FROM ranked_pending WHERE room = ?', r.room).changes;
  }
  return n;
}

/* the record fields this reads (records.ts RecordPayload) */
export interface RankedRecordIn {
  mapId: string;
  winner: number;
  players: { userId: number | null; team: number; forfeit?: boolean; afk?: boolean }[];
  /* the room's own account of the match (server-rs rankedmatch.rs): who came in, for whom (null: a bot's seat), and
     how many seconds into the game */
  rankedMatch?: { subs?: { userId: number; for: number | null; team: number; at: number }[]; forfeit?: number };
  /* the end's score (red, blue) and the game's length (the room's record always has both) */
  result?: { score?: unknown };
  ticks?: number;
}

function rankedUnbacked(g: RankedRecordIn, minutes = RANKED.minutes): string | null {
  const s = g.result?.score;
  if (!Array.isArray(s) || s.length < 2) return null;
  const [r, b] = [Number(s[0]), Number(s[1])];
  if (!Number.isFinite(r) || !Number.isFinite(b)) return 'bad score';
  const f = g.rankedMatch?.forfeit;
  const voted = (f === 1 || f === 2) && g.winner === 3 - f;
  if (voted) return null;
  if (f === 1 || f === 2) return 'a forfeit with the wrong winner';
  const ahead = r > b ? 1 : b > r ? 2 : 0;
  if (g.winner === 1 || g.winner === 2) return g.winner === ahead ? null : 'a winner not ahead and no forfeit vote';
  if (ahead !== 0) return 'a tie record with one side ahead';
  return typeof g.ticks === 'number' && g.ticks >= minutes * 3600 - 60 ? null : 'a tie before the full time';
}

/* A room's record (World's /record, room from its query): the ranked match it was, recorded once, or null when the
   room had no match waiting. People come from the formed match, never from the record, so a bot or a late joiner is
   never rated; a formed player missing from the record, or one who forfeited their seat, left (a loss). */
/* (gameId: the saved game recordGame made for this record, kept on the match row for /m/<id>) */
export function rankedOnRecord(db: Db, room: string | null, g: RankedRecordIn, now = Date.now(), gameId?: number): RankedOutcome[] | null {
  if (!room) return null;
  const p = db.sql.get<{ id: string; family: string; seats: string; bots: number | null; bot_level: string | null }>('SELECT id, family, seats, bots, bot_level FROM ranked_pending WHERE room = ?', room);
  if (!p) return null;
  db.sql.run('DELETE FROM ranked_pending WHERE room = ? AND id = ?', room, p.id);
  /* (no rating for a result nobody played or voted for: the match is called off, the pending row consumed so a replay
     rates nothing either; rankedLine.ts onRecord locks who never came) */
  /* (each game's full time: its fixed minutes, shared/ranked.ts RANKED_RULES) */
  const why = rankedUnbacked(g, isRankedFamily(p.family) ? RANKED_RULES[p.family].minutes : RANKED.minutes);
  if (why) {
    console.error(`ranked record ${p.id}: called off unrated (${why})`);
    return null;
  }
  const seats = JSON.parse(p.seats) as RankedExpect['seats'];
  const match: RankedMatch = {
    id: p.id, family: p.family as RankedFamily, ended: now, winner: g.winner === 1 || g.winner === 2 ? g.winner : 0, mapId: g.mapId, room, ...(gameId ? { gameId } : {}), ...(p.bots ? { bots: p.bots, ...(p.bot_level ? { botLevel: p.bot_level } : {}) } : {}),
    seats: seats.map((s) => {
      const x = seatIn(g, s.userId);
      const noLoss = !!s.sub || (!!s.bot && !botSeatFull(g, s.userId));
      const c = seatCap(db.sql, s, seats, now, noLoss);
      return { userId: s.userId, side: s.side, left: !!s.out || seatLeft(g, s), afk: !!x?.afk, noLoss, noGain: c.noGain, cap: c.cap, came: !!s.sub || !!s.bot, ...(s.net ? { net: s.net } : {}) };
    }),
  };
  return recordRankedMatch(db, match, now);
}

/* A seat's caps as the record applies them at `now` (rankedOnRecord) and as the stakes foresee them (rankedStakesFor):
   no gain after RANKED.pairWinsPerDay wins over one of the other side, or RANKED.netWinsPerDay over one of their
   networks, in the last day; `cap` says which for the cap column (the count of wins, -1 the network's, -2 noLoss) */
function seatCap(sql: Sql, s: RankedExpect['seats'][number], seats: RankedExpect['seats'], now: number, noLoss: boolean): { noGain: boolean; cap: number } {
  const foes = seats.filter((o) => o.side !== s.side).map((o) => o.userId);
  const foeNets = seats.filter((o) => o.side !== s.side && o.net).map((o) => o.net!);
  const pair = pairWins(sql, s.userId, foes, now - 864e5);
  if (pair >= RANKED.pairWinsPerDay) return { noGain: true, cap: pair };
  if (netWins(sql, s.userId, foeNets, now - 864e5) >= RANKED.netWinsPerDay) return { noGain: true, cap: -1 };
  return { noGain: false, cap: noLoss ? -2 : 0 };
}

/* A formed match's stakes (the intro, rankedLine.ts matchup): everyone's rating as the record would read it at `at`,
   the caps as the record would apply them, then shared/rankedStakes.ts. The seats in the pending row's order (the
   record's order, so the sides' averages are summed alike). A person in a bot's seat is taken as covered on a loss
   (the room decides later whether they came in by RANKED.botSeatFullS); their own stakes are not shown. Reads:
   rankedBefore's two a seat, and the caps' two a seat. */
/* (shownAt: the time each seat's shown tier is read at: the board's cuts and who is on it, rankedCutsOf; matchupOf reads
   both ends' stakes and shows the first end's tiers) */
export function rankedStakesFor(db: Db, family: RankedFamily, seats: RankedExpect['seats'], at: number, shownAt = at) {
  const season = rankedSeasonNow(db, at);
  const before = rankedBefore(db.sql, family, season, seats, at);
  const caps = seats.map((s) => seatCap(db.sql, s, seats, at, !!s.sub || !!s.bot));
  const { edge, stakes } = rankedStakes(seats.map((s, i) => ({ ...before[i].g, userId: s.userId, side: s.side, noGain: caps[i].noGain, noLoss: !!s.sub || !!s.bot })), RANKED.tau);
  const cuts = rankedCutsOf(db, family, rankedSeasonNow(db, shownAt), shownAt);
  return { season, edge, rows: seats.map((s, i) => ({ seat: s, shown: shownBefore(before[i], cuts, shownAt), stake: stakes[i] as Stake, cap: caps[i].cap })) };
}

const GAME_BEFORE_MS = 15_000, GAME_AFTER_MS = 5000;
export function gameOfMatch(sql: Sql, m: { game_id: number | null; v: number; map_id: string; ended: number; winner: number }): number | null {
  if (m.game_id) return m.game_id;
  if (m.v || !m.map_id) return null;
  /* (only games from before this code's first match, and none a match already holds by its id) */
  const gs = sql.all<{ id: number; ended: number }>('SELECT g.id, g.ended FROM games g WHERE g.map_id = ? AND g.ended BETWEEN ? AND ? AND g.winner = ? AND g.private = 1 AND g.ended < ? AND NOT EXISTS (SELECT 1 FROM ranked_matches r WHERE r.game_id = g.id) LIMIT 2',
    m.map_id, m.ended - GAME_BEFORE_MS, m.ended + GAME_AFTER_MS, m.winner, Math.min(newSince(sql), Number.MAX_SAFE_INTEGER));
  if (gs.length !== 1) return null;
  return matchesNear(sql, m.map_id, gs[0].ended, m.winner).length === 1 ? gs[0].id : null;
}
/* when this code first recorded a match (the earliest v = 1 row), kept once known: a game after it belongs to a new
   match, never to an older row, even one written later by older code (a rollback, then forward again). None yet: every
   game is before it. One indexed read (ranked_matches_v) until there is one */
const firstNew = new WeakMap<Sql, number>();
function newSince(sql: Sql): number {
  const k = firstNew.get(sql);
  if (k !== undefined) return k;
  const r = sql.get<{ t: number | null }>('SELECT MIN(ended) t FROM ranked_matches WHERE v = 1');
  if (r?.t == null) return Infinity;
  firstNew.set(sql, r.t);
  return r.t;
}
/* the older id-less matches a game could be (match end within the window around the game's end; v = 0 only) */
const matchesNear = (sql: Sql, mapId: string, gameEnded: number, winner: number) =>
  sql.all<{ id: string }>('SELECT id FROM ranked_matches WHERE map_id = ? AND ended BETWEEN ? AND ? AND winner = ? AND game_id IS NULL AND v = 0 LIMIT 2',
    mapId, gameEnded - GAME_AFTER_MS, gameEnded + GAME_BEFORE_MS, winner);
/* the ranked match a saved game was, or null */
export function matchOfGame(sql: Sql, g: { id: number; map_id: string; ended: number; winner: number; private: number }): string | null {
  const byId = sql.get<{ id: string }>('SELECT id FROM ranked_matches WHERE game_id = ?', g.id);
  if (byId) return byId.id;
  if (!g.private || !g.map_id) return null;
  const ms = matchesNear(sql, g.map_id, g.ended, g.winner);
  if (ms.length !== 1) return null;
  const m = sql.get<{ game_id: number | null; v: number; map_id: string; ended: number; winner: number }>('SELECT game_id, v, map_id, ended, winner FROM ranked_matches WHERE id = ?', ms[0].id);
  return m && gameOfMatch(sql, m) === g.id ? ms[0].id : null;
}

/* a person in a bot's seat is rated as normal when the room says they came in by RANKED.botSeatFullS seconds (no
   word from the room: a loss costs nothing) */
function botSeatFull(g: RankedRecordIn, u: number): boolean {
  const at = g.rankedMatch?.subs?.find((x) => x.userId === u)?.at;
  return typeof at === 'number' && at <= RANKED.botSeatFullS;
}

/* a formed player's line in the record (the last one on a team side), and whether they left: missing, on the other
   side, or their seat forfeited */
const seatIn = (g: RankedRecordIn, u: number) => g.players.filter((x) => x.userId === u && (x.team === 1 || x.team === 2)).pop();
export function seatLeft(g: RankedRecordIn, s: { userId: number; side: 1 | 2 }): boolean {
  const x = seatIn(g, s.userId);
  return !x || x.team !== s.side || !!x.forfeit;
}

/* the most wins `userId` has over any one of `foes` in ranked matches since `since` (one indexed read: ranked_mp_user,
   then each match's rows by its key; the list is one JSON parameter, so any length binds 3 variables) */
function pairWins(sql: Sql, userId: number, foes: readonly number[], since: number): number {
  if (!foes.length) return 0;
  const row = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM ranked_match_players a JOIN ranked_match_players b ON b.match_id = a.match_id AND b.side != a.side
    WHERE a.user_id = ? AND a.ended >= ? AND a.result = 1 AND b.user_id IN ${IN_JSON} GROUP BY b.user_id ORDER BY n DESC LIMIT 1`, userId, since, jsonList([...new Set(foes)]));
  return row?.n ?? 0;
}

/* the most wins `userId` has over opponents from any one of `nets` (network hashes) since `since`: one read of the
   primary key (user_id, net) */
function netWins(sql: Sql, userId: number, nets: readonly string[], since: number): number {
  const ns = [...new Set(nets)];
  if (!ns.length) return 0;
  const row = sql.get<{ n: number }>(`SELECT COUNT(*) n FROM ranked_net_wins WHERE user_id = ? AND net IN ${IN_JSON} AND ended >= ? GROUP BY net ORDER BY n DESC LIMIT 1`, userId, jsonList(ns), since);
  return row?.n ?? 0;
}

/* ---------- finished seasons (rankedSeasonEnd.ts writes them) ---------- */
/* a player's finished seasons, newest first (the profile): one indexed read */
/* (`ties`: rankedTies, each season's ties beside its games and wins) */
export function rankedPast(sql: Sql, userId: number, family: RankedFamily = 'capture', n = 20, ties?: RankedTies) {
  return sql.all<{ season: number; place: number; r: number; tier: string; peak_tier: string; games: number; wins: number }>(
    'SELECT season, place, r, tier, peak_tier, games, wins FROM ranked_season_ends WHERE user_id = ? AND family = ? ORDER BY season DESC LIMIT ?', userId, family, n)
    .map((x) => ({ season: x.season, place: x.place, rating: Math.round(x.r), tier: x.tier, peak: x.peak_tier, games: x.games, wins: x.wins, ...(ties ? { ties: tiesIn(ties, family, x.season) } : {}) }));
}
/* the finished seasons whose board is frozen (newest first) */
export const rankedPastSeasons = (sql: Sql, family: RankedFamily = 'capture') =>
  sql.all<{ season: number }>('SELECT season FROM ranked_season_runs WHERE family = ? AND done = 1 ORDER BY season DESC LIMIT 100', family).map((x) => x.season);

