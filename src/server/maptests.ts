import type { Db, Sql, UserRow } from './db';
import { HOT_MAPS_TAG } from './hotCache';
import type { MapDef } from '../shared/map';
import { QUEUES, queueOf, type Queue } from '../shared/maps';
import { notify } from './notify';
import { editorIdsOf } from './coEditors';
import { hasMapBalls, isMiniGameMap } from '../shared/ballRules';
import { DRAFT_QUALITY, mapQuality } from '../shared/mapQuality';
import { qualityOf } from './mapQuality';
import { TEAM_SPEC } from '../shared/constants';
import { networkOf } from '../shared/network';

/* every number the hot maps run on, in one place */
const HOT = {
  /* trial maps per mode at once */
  trialSlots: 3,
  /* a trial with no verdict after this many games ends (the maker can rejoin the line) */
  trialMaxGames: 40,
  /* retired when this share of at least retireMinGames trial games were skipped */
  retireSkipShare: 0.5,
  retireMinGames: 4,
  /* a full play: this share of the game's ticks, and on a team at the end */
  fullShare: 0.9,
  /* accounts younger than this don't count */
  minAccountDays: 7,
  /* Bayesian average: (priorWeight × priorMean + sum of ratings) / (priorWeight + counted ratings) */
  priorMean: 0.5,
  priorWeight: 10,
  /* joins the rotation at joinRatings counted ratings and a score of joinScore; leaves below leaveScore */
  joinRatings: 15,
  joinScore: 0.68,
  leaveScore: 0.55,
  /* at most this many hot maps per mode in the rotation, best score first */
  hotMax: 8,
  /* what a rating is worth */
  value: { like: 1, meh: 0.5, dislike: 0 },
} as const;

type TestStatus = 'waiting' | 'testing' | 'hot' | 'retired' | 'off' | 'added';
type TrialQueue = Exclude<Queue, 'any' | 'duel'>;
/* the Quick Play modes a trial can be in (the duel rooms play their own small maps) */
const trialQueues = () => QUEUES.filter((q): q is TrialQueue => q !== 'any' && q !== 'duel');

interface HotScore { n: number; likes: number; meh: number; dislikes: number; score: number }
interface MapTest {
  mapId: string;
  queue: TrialQueue;
  status: TestStatus;
  veto: boolean;
  /* when the trial (or the waiting) started */
  since: number;
  plays: number;
  skips: number;
  /* counted ratings and the score */
  counted: HotScore;
  /* kept for older clients (the end-screen vote and the map page read these) */
  likes: number;
  dislikes: number;
}

export function mapTestsSchema(sql: Sql) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS map_tests (map_id TEXT PRIMARY KEY, queue TEXT NOT NULL, author_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'testing', since INTEGER NOT NULL, plays INTEGER NOT NULL DEFAULT 0, skips INTEGER NOT NULL DEFAULT 0, ended INTEGER NOT NULL DEFAULT 0)",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS map_tests_status ON map_tests(status, queue)');
  for (const col of ['veto INTEGER NOT NULL DEFAULT 0', 'queued INTEGER NOT NULL DEFAULT 0']) {
    try {
      sql.exec(`ALTER TABLE map_tests ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  /* "ready" (waiting for an admin) is gone: those maps keep their trial */
  sql.exec("UPDATE map_tests SET status = 'testing' WHERE status = 'ready'");
  /* full plays of trial and hot maps (the latest per player), and the counted ratings */
  sql.exec('CREATE TABLE IF NOT EXISTS hot_plays (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (map_id, user_id))');
  sql.exec('CREATE TABLE IF NOT EXISTS hot_votes (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, net TEXT NOT NULL, vote INTEGER NOT NULL, first INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (map_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS hot_votes_map ON hot_votes(map_id, first)');
}

type Row = { map_id: string; queue: string; author_id: number; status: string; since: number; plays: number; skips: number; veto: number; queued: number };

/* the score from counted ratings since the trial started: the first account per network only */
function hotScore(db: Db, mapId: string, since = 0): HotScore {
  const seen = new Set<string>();
  let likes = 0, meh = 0, dislikes = 0;
  for (const r of db.sql.all<{ net: string; vote: number }>('SELECT net, vote FROM hot_votes WHERE map_id = ? AND first >= ? ORDER BY first, user_id', mapId, since)) {
    if (r.net && seen.has(r.net)) continue;
    seen.add(r.net);
    if (r.vote > 0) likes++;
    else if (r.vote < 0) dislikes++;
    else meh++;
  }
  const n = likes + meh + dislikes;
  const sum = likes * HOT.value.like + meh * HOT.value.meh + dislikes * HOT.value.dislike;
  return { n, likes, meh, dislikes, score: (HOT.priorWeight * HOT.priorMean + sum) / (HOT.priorWeight + n) };
}

function toTest(db: Db, r: Row): MapTest {
  const counted = hotScore(db, r.map_id, r.since);
  return {
    mapId: r.map_id, queue: r.queue as TrialQueue, status: r.status as TestStatus, veto: !!r.veto, since: r.since, plays: r.plays, skips: r.skips,
    counted, likes: counted.likes, dislikes: counted.dislikes,
  };
}

export function mapTest(db: Db, mapId: string): MapTest | null {
  const r = db.sql.get<Row>('SELECT * FROM map_tests WHERE map_id = ?', mapId);
  return r ? toTest(db, r) : null;
}

export function allTests(db: Db): (MapTest & { name: string; author: string })[] {
  return db.sql
    .all<Row & { name: string; author: string }>(
      `SELECT t.*, m.name, m.author FROM map_tests t JOIN maps m ON m.id = t.map_id
       WHERE t.status IN ('waiting', 'testing', 'hot') OR t.veto = 1 OR (t.status = 'retired' AND t.ended > 0)
       ORDER BY t.veto, CASE t.status WHEN 'hot' THEN 0 WHEN 'testing' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, t.since DESC LIMIT 120`,
    )
    .map((r) => ({ ...toTest(db, r), name: r.name, author: r.author }));
}

/* Can this map be in trials at all? An error message, or null. */
function trialProblem(def: MapDef, score?: number): string | null {
  /* Quick Play plays normal games: no mini-game maps (shared/ballRules.ts) */
  if (isMiniGameMap(def)) return 'Quick Play always has collisions and tagging. Maps that turn them off stay in custom games.';
  if (hasMapBalls(def)) return 'Maps with map balls stay in custom games.';
  if (!(trialQueues() as string[]).includes(queueOf(def))) return 'Quick Play doesn’t play this mode yet.';
  if ((score ?? mapQuality(def).score) < DRAFT_QUALITY) return 'It needs a quality score of at least 40 first (the editor’s Check tab says what helps).';
  return null;
}

/* Promotes waiting maps into free trial slots: oldest waiting first, one trial per maker, public maps only. */
export function fillSlots(db: Db, now = Date.now()) {
  for (const q of trialQueues()) {
    let free = HOT.trialSlots - (db.sql.get<{ n: number }>("SELECT COUNT(*) n FROM map_tests WHERE queue = ? AND status = 'testing' AND veto = 0", q)?.n ?? 0);
    while (free > 0) {
      const next = db.sql.get<{ map_id: string }>(
        `SELECT t.map_id FROM map_tests t JOIN maps m ON m.id = t.map_id
         WHERE t.queue = ? AND t.status = 'waiting' AND t.veto = 0 AND m.visibility = 'public'
           AND NOT EXISTS (SELECT 1 FROM map_tests o WHERE o.author_id = t.author_id AND o.status = 'testing' AND o.veto = 0)
         ORDER BY t.queued, t.map_id LIMIT 1`,
        q,
      );
      if (!next) break;
      /* a fresh start: plays, skips and counted ratings from now */
      db.sql.run("UPDATE map_tests SET status = 'testing', since = ?, plays = 0, skips = 0, ended = 0 WHERE map_id = ?", now, next.map_id);
      db.hot?.bump(HOT_MAPS_TAG);
      free--;
    }
  }
}

/* A new public map joins the waiting line by itself (publish, going public, a save that made it good enough). Does
   nothing for a map already known here (left, retired, vetoed or in). Returns the status, or null. */
export function enrollHot(db: Db, mapId: string, now = Date.now()): TestStatus | null {
  if (db.sql.get('SELECT 1 FROM map_tests WHERE map_id = ?', mapId)) return null;
  const row = db.sql.get<{ def: string; author_id: number | null; visibility: string }>('SELECT def, author_id, visibility FROM maps WHERE id = ?', mapId);
  if (!row || row.author_id === null || row.visibility !== 'public') return null;
  const def = JSON.parse(row.def) as MapDef;
  if (trialProblem(def)) return null;
  db.sql.run("INSERT INTO map_tests (map_id, queue, author_id, status, since, queued) VALUES (?, ?, ?, 'waiting', ?, ?)", mapId, queueOf(def), row.author_id, now, now);
  fillSlots(db, now);
  return (db.sql.get<{ status: TestStatus }>('SELECT status FROM map_tests WHERE map_id = ?', mapId)?.status) ?? null;
}

/* the maps public rooms may try, by mode */
export function testPool(db: Db, now = Date.now()): Partial<Record<TrialQueue, string[]>> {
  fillSlots(db, now);
  const out: Partial<Record<TrialQueue, string[]>> = {};
  /* public maps only (mapVisibility.ts) */
  for (const r of db.sql.all<{ map_id: string; queue: string }>("SELECT t.map_id, t.queue FROM map_tests t JOIN maps m ON m.id = t.map_id WHERE t.status = 'testing' AND t.veto = 0 AND m.visibility = 'public' ORDER BY t.since")) {
    (out[r.queue as TrialQueue] ??= []).push(r.map_id);
  }
  return out;
}

/* hot maps by mode, best score first, at most HOT.hotMax each: they join that mode's rotation (api.liveRotation) */
export function hotRotation(db: Db): Partial<Record<TrialQueue, string[]>> {
  /* (World keeps the rotation built from this, api.ts rotationNow; its status writes below drop that, HOT_MAPS_TAG) */
  const out: Partial<Record<TrialQueue, { id: string; s: number }[]>> = {};
  for (const r of db.sql.all<Row>("SELECT t.* FROM map_tests t JOIN maps m ON m.id = t.map_id WHERE t.status = 'hot' AND t.veto = 0 AND m.visibility = 'public'")) {
    (out[r.queue as TrialQueue] ??= []).push({ id: r.map_id, s: hotScore(db, r.map_id, r.since).score });
  }
  const res: Partial<Record<TrialQueue, string[]>> = {};
  for (const [q, list] of Object.entries(out) as [TrialQueue, { id: string; s: number }[]][]) res[q] = list.sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1)).slice(0, HOT.hotMax).map((x) => x.id);
  return res;
}

/* QUALIFY was the old opt-in bar; a map now only needs to be a normal Quick Play map of decent quality */
/* `updated`: the published version's time, so its quality score comes from the map list's cache (mapQuality.ts
   qualityOf, scored once per saved version) instead of scoring the map on every stats view (up to ~1 s for a big map) */
export function testEligibility(db: Db, mapId: string, def?: MapDef, updated?: number) {
  const why = def ? trialProblem(def, updated !== undefined ? qualityOf(db, { ...def, id: mapId, updated }) : undefined) : null;
  return { ok: !why, why: why ?? undefined };
}

/* The maker leaves the trials (on: false; out of the line, the trial or the rotation) or rejoins the line (on: true).
   Returns an error message, or null. */
export function setTesting(db: Db, mapId: string, authorId: number, def: MapDef, on: boolean, now = Date.now()): string | null {
  const row = db.sql.get<Row>('SELECT * FROM map_tests WHERE map_id = ?', mapId);
  if (!on) {
    if (row && (row.status === 'waiting' || row.status === 'testing' || row.status === 'hot')) {
      db.sql.run("UPDATE map_tests SET status = 'off', ended = ? WHERE map_id = ?", now, mapId);
      db.hot?.bump(HOT_MAPS_TAG);
      fillSlots(db, now);
    }
    return null;
  }
  if (row?.veto) return 'An admin took this map out of Quick Play.';
  if (row?.status === 'waiting' || row?.status === 'testing' || row?.status === 'hot') return null;
  if (row?.status === 'added') return 'This map is already in the rotation.';
  const bad = trialProblem(def);
  if (bad) return bad;
  /* back of the line, a fresh start */
  db.sql.run(
    "INSERT INTO map_tests (map_id, queue, author_id, status, since, plays, skips, ended, queued) VALUES (?, ?, ?, 'waiting', ?, 0, 0, 0, ?) ON CONFLICT(map_id) DO UPDATE SET queue = excluded.queue, status = 'waiting', since = excluded.since, plays = 0, skips = 0, ended = 0, queued = excluded.queued",
    mapId, queueOf(def), authorId, now, now,
  );
  fillSlots(db, now);
  return null;
}

/* A public game on a trial map finished (played) or was skipped: count it and see where the map stands. */
export function testResult(db: Db, mapId: string, kind: 'played' | 'skipped', now = Date.now()) {
  const row = db.sql.get<Row & { name: string }>("SELECT t.*, m.name FROM map_tests t JOIN maps m ON m.id = t.map_id WHERE t.map_id = ? AND t.status = 'testing'", mapId);
  if (!row) return;
  if (kind === 'played') row.plays++;
  else row.skips++;
  db.sql.run('UPDATE map_tests SET plays = ?, skips = ? WHERE map_id = ?', row.plays, row.skips, mapId);
  judge(db, row, now);
}

/* The players of a finished public game who played it in full (recordGame, on home base). Only trial and hot maps. */
export function noteFullPlays(db: Db, g: { mapId: string; isPrivate: boolean; custom?: boolean; ticks: number; players: { userId: number | null; team: number; stats: { playTicks: number }; forfeit?: boolean; afk?: boolean }[] }, now = Date.now()) {
  if (g.isPrivate || g.custom || g.ticks <= 0 || !g.mapId.startsWith('u-')) return 0;
  const t = db.sql.get<{ status: string }>('SELECT status FROM map_tests WHERE map_id = ?', g.mapId);
  if (!t || (t.status !== 'testing' && t.status !== 'hot')) return 0;
  let n = 0;
  for (const p of g.players) {
    if (p.userId === null || p.team === TEAM_SPEC || p.forfeit || p.afk) continue;
    if (p.stats.playTicks < HOT.fullShare * g.ticks) continue;
    db.sql.run('INSERT INTO hot_plays (map_id, user_id, at) VALUES (?, ?, ?) ON CONFLICT(map_id, user_id) DO UPDATE SET at = excluded.at', g.mapId, p.userId, now);
    n++;
  }
  return n;
}

/* Whether this person's rating of a trial or hot map counts, and why not. Null for other maps. */
interface HotRate { status: 'testing' | 'hot'; counts: boolean; why?: 'guest' | 'play' | 'new' | 'own' }
export function hotRateInfo(db: Db, mapId: string, user: Pick<UserRow, 'id' | 'created'> | null, now = Date.now()): HotRate | null {
  const t = db.sql.get<Row>('SELECT * FROM map_tests WHERE map_id = ?', mapId);
  if (!t || t.veto || (t.status !== 'testing' && t.status !== 'hot')) return null;
  const status = t.status as HotRate['status'];
  if (!user) return { status, counts: false, why: 'guest' };
  if (t.author_id === user.id) return { status, counts: false, why: 'own' };
  const played = db.sql.get<{ at: number }>('SELECT at FROM hot_plays WHERE map_id = ? AND user_id = ?', mapId, user.id);
  if (!played || played.at < t.since) return { status, counts: false, why: 'play' };
  if (now - user.created < HOT.minAccountDays * 86_400_000) return { status, counts: false, why: 'new' };
  return { status, counts: true };
}

/* the network an address belongs to (shared/network.ts) */
export { networkOf };

/* a salted hash of the network (salt made once in site_settings; the address is never stored) */
export async function netKey(db: Db, ip: string) {
  if (!ip) return '';
  let salt = db.setting('hot-salt');
  if (!salt) {
    db.sql.run("INSERT OR IGNORE INTO site_settings (key, value) VALUES ('hot-salt', ?)", crypto.randomUUID());
    salt = db.setting('hot-salt') ?? '';
  }
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|net:${networkOf(ip)}`)));
  return Array.from(d.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* A rating on a trial or hot map (the general vote is saved by the caller): counted when hotRateInfo says so. vote:
   1 like, -1 dislike, 2 meh, 0 takes it back. `net` is netKey of the request's address. Returns whether it counted. */
export function hotVote(db: Db, mapId: string, user: Pick<UserRow, 'id' | 'created'>, net: string, vote: number, now = Date.now()): boolean {
  const info = hotRateInfo(db, mapId, user, now);
  if (!info?.counts) return false;
  if (vote === 0) db.sql.run('DELETE FROM hot_votes WHERE map_id = ? AND user_id = ?', mapId, user.id);
  else {
    const v = vote === 2 ? 0 : vote > 0 ? 1 : -1;
    db.sql.run(
      'INSERT INTO hot_votes (map_id, user_id, net, vote, first, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(map_id, user_id) DO UPDATE SET vote = excluded.vote, at = excluded.at',
      mapId, user.id, net, v, now, now,
    );
  }
  const row = db.sql.get<Row & { name: string }>('SELECT t.*, m.name FROM map_tests t JOIN maps m ON m.id = t.map_id WHERE t.map_id = ?', mapId);
  if (row) judge(db, row, now);
  return true;
}

/* rotation news goes to the maker and the map's credited co-editors (coEditors.ts) */
function tellMakers(db: Db, row: Row, text: string) {
  for (const u of new Set([row.author_id, ...editorIdsOf(db.sql, row.map_id)])) notify(db.sql, u, 'notice', null, { text });
}

function judge(db: Db, row: Row & { name: string }, now: number) {
  if (row.veto) return;
  const s = hotScore(db, row.map_id, row.since);
  const pct = Math.round(s.score * 100);
  const end = (text: string) => {
    db.sql.run("UPDATE map_tests SET status = 'retired', ended = ? WHERE map_id = ?", now, row.map_id);
    db.hot?.bump(HOT_MAPS_TAG);
    tellMakers(db, row, text);
    fillSlots(db, now);
  };
  if (row.status === 'hot') {
    if (s.n >= HOT.joinRatings && s.score < HOT.leaveScore) end(`${row.name} left the Quick Play rotation: its score dropped to ${pct} (${s.n} ratings from full games).`);
    return;
  }
  if (row.status !== 'testing') return;
  const games = row.plays + row.skips;
  if (games >= HOT.retireMinGames && row.skips / games >= HOT.retireSkipShare) return end(`${row.name} finished its trial: players skipped it in ${row.skips} of ${games} games. Tweak it and rejoin any time.`);
  if (s.n >= HOT.joinRatings && s.score >= HOT.joinScore) {
    db.sql.run("UPDATE map_tests SET status = 'hot', ended = ? WHERE map_id = ?", now, row.map_id);
    db.hot?.bump(HOT_MAPS_TAG);
    tellMakers(db, row, `${row.name} is a hot map: it joined the Quick Play rotation with a score of ${pct} from ${s.n} players.`);
    fillSlots(db, now);
    return;
  }
  if (s.n >= HOT.joinRatings && s.score < HOT.leaveScore) return end(`${row.name} finished its trial with a score of ${pct} from ${s.n} players. Tweak it and rejoin any time.`);
  if (row.plays >= HOT.trialMaxGames) return end(`${row.name} finished its trial after ${row.plays} games (score ${pct} from ${s.n} players). Rejoin any time.`);
}

export function setVeto(db: Db, mapId: string, on: boolean, now = Date.now()): boolean {
  const row = db.sql.get<Row>('SELECT * FROM map_tests WHERE map_id = ?', mapId);
  if (!row) {
    if (!on) return false;
    const m = db.sql.get<{ def: string; author_id: number | null }>('SELECT def, author_id FROM maps WHERE id = ?', mapId);
    if (!m || m.author_id === null) return false;
    db.sql.run("INSERT INTO map_tests (map_id, queue, author_id, status, since, queued, ended, veto) VALUES (?, ?, ?, 'retired', ?, ?, ?, 1)", mapId, queueOf(JSON.parse(m.def) as MapDef), m.author_id, now, now, now);
    return true;
  }
  db.sql.run('UPDATE map_tests SET veto = ? WHERE map_id = ?', on ? 1 : 0, mapId);
  db.hot?.bump(HOT_MAPS_TAG);
  fillSlots(db, now);
  return true;
}

/* An admin puts a map in its mode's saved rotation for good (the caller adds it there). */
export function finishTest(db: Db, mapId: string, added: boolean, now = Date.now()) {
  const row = db.sql.get<Row & { name: string }>('SELECT t.*, m.name FROM map_tests t JOIN maps m ON m.id = t.map_id WHERE t.map_id = ?', mapId);
  if (!row) return false;
  db.sql.run('UPDATE map_tests SET status = ?, ended = ? WHERE map_id = ?', added ? 'added' : 'retired', now, mapId);
  db.hot?.bump(HOT_MAPS_TAG);
  if (added) tellMakers(db, row, `${row.name} is in the Quick Play rotation now.`);
  fillSlots(db, now);
  return true;
}
