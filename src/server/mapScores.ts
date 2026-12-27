import { limit } from './limits';
import { HEAT_TAU, type Db } from './db';
import { IN_JSON, chunkedAll, jsonList } from './sqlChunks';
import { bumpIndex, refreshMapIndex, syncBuiltins } from './mapIndex';
import { BAYES, wilson, type MapRating, type RankedMap } from './mapRank';
import { HOT_RULE, TOP_RULE } from '../shared/mapStats';
import { playersFor, syncMapPlayers } from './mapPlayers';

const SCORE_EPOCH = Date.UTC(2026, 0, 1);
/* (the weights and Top rated's minimums are shared: the Maps page explains them, shared/mapStats.ts) */
const HOT = { ...HOT_RULE, min: 0.5 };
const TREND = { minPlays: 3, min: 5, damp: 4 };
const TOP = TOP_RULE;
export const PROMISE = { days: 14, minPlays: 3, minRatings: 1, m: 3 };
/* 2: map_rank also keeps last week's games (prev) and the players count (players), for the Maps page's numbers */
const RANK_V = 2;
const DAY = 864e5;

/* hot (ln of the anchored sum) worth at least HOT.min plays now */
export const hotFloor = (now = Date.now()) => Math.log(HOT.min) + (now - SCORE_EPOCH) / HEAT_TAU;
/* what a hot key is worth now, in plays */
export const hotNow = (key: number | null, now = Date.now()) => (key === null ? 0 : Math.exp(key - (now - SCORE_EPOCH) / HEAT_TAU));

interface State { v: number; at: number; day: number; c: number }
const STATE_KEY = 'map_rank_state';
function state(db: Db): State | null {
  try {
    const s = JSON.parse(db.setting(STATE_KEY) ?? 'null') as State | null;
    return s && s.v === RANK_V ? s : null;
  } catch {
    return null;
  }
}
const ranksBuilt = (db: Db) => state(db) !== null;

const extraIndexes = new WeakSet<object>();
function ensureIndexes(db: Db) {
  if (extraIndexes.has(db.sql)) return;
  extraIndexes.add(db.sql);
  /* the job's lookups: one map's recent games, favorites since, plays since */
  for (const q of ['CREATE INDEX IF NOT EXISTS games_map_ended ON games(map_id, ended)', 'CREATE INDEX IF NOT EXISTS map_favs_at ON map_favs(at)', 'CREATE INDEX IF NOT EXISTS map_stats_last ON map_stats(last_played)']) {
    try {
      db.sql.exec(q);
    } catch {
      /* (a table not made yet) */
    }
  }
}

interface Acc { plays: number; last: number; heat: number; w: number; p: number; up: number; down: number; meh: number; favs: number; likeW: number; likeP: number; favW: number; favP: number; hot: [number, number][] }
const acc = (): Acc => ({ plays: 0, last: 0, heat: 0, w: 0, p: 0, up: 0, down: 0, meh: 0, favs: 0, likeW: 0, likeP: 0, favW: 0, favP: 0, hot: [] });

interface RankRun { full: boolean; maps: number; written: number; ms: number }
/* the job's index catch-up per run (about a millisecond a map): a re-index of a big catalog spreads over runs */
const INDEX_PER_RUN = limit('mapScores.INDEX_PER_RUN');

function refreshMapRanks(db: Db, now = Date.now(), o: { full?: boolean; newDay?: boolean } = {}): RankRun {
  const t0 = Date.now();
  const sql = db.sql;
  ensureIndexes(db);
  refreshMapIndex(sql, INDEX_PER_RUN);
  /* who played what since the last run (mapPlayers.ts): new players per map, for map_rank.players below (null: the
     first fill, after which every map is counted) */
  const addedPlayers = syncMapPlayers(db, now);
  syncBuiltins(db);
  const st = state(db);
  const day = Math.floor(now / DAY);
  /* every map: the first time, on request, and weekly (catching retracted votes and favorites, the prior moving);
     a new UTC day: the maps whose trending weeks moved; else the maps with activity since the last run */
  const full = !!o.full || !st || (st.day !== day && day % 7 === 0) || addedPlayers === null;
  const newDay = !full && (st!.day !== day || !!o.newDay);
  const dayStart = day * DAY, wStart = dayStart - 6 * DAY, pStart = dayStart - 13 * DAY, hotSince = now - 7 * HEAT_TAU;
  const tauX = (t: number) => (t - SCORE_EPOCH) / HEAT_TAU;

  /* C: the site's like share (meh half), the prior for Top rated and New and promising */
  let c = st?.c ?? 0.6;
  if (full) {
    const v = sql.get<{ up: number | null; meh: number | null; n: number }>('SELECT SUM(vote > 0) up, SUM(vote = 0) meh, COUNT(*) n FROM map_votes');
    /* (in hundredths, so a small drift doesn't rewrite every rated map's score) */
    c = v && v.n >= 20 ? Math.round(100 * Math.min(0.9, Math.max(0.3, ((v.up ?? 0) + (v.meh ?? 0) / 2) / v.n))) / 100 : 0.6;
  }

  const m = new Map<string, Acc>();
  const get = (id: string) => {
    let a = m.get(id);
    if (!a) m.set(id, (a = acc()));
    return a;
  };
  type StatRow = { map_id: string; plays: number; last_played: number; heat: number };
  type GameRow = { map_id: string; w: number; p: number };
  type VoteRow = { map_id: string; up: number; down: number; meh: number };
  type RecentVote = { map_id: string; vote: number; at: number };
  type FavRow = { map_id: string; n: number; w: number; p: number };
  type RecentFav = { map_id: string; at: number };
  let stats: StatRow[], games: GameRow[], votes: VoteRow[], recent: RecentVote[], favs: FavRow[], recentFavs: RecentFav[];
  const qStats = 'SELECT map_id, plays, last_played, heat FROM map_stats';
  const qGames = 'SELECT map_id, SUM(ended >= ?) w, SUM(ended < ?) p FROM games WHERE ended >= ?';
  const qVotes = 'SELECT map_id, SUM(vote > 0) up, SUM(vote < 0) down, SUM(vote = 0) meh FROM map_votes';
  const qRecent = 'SELECT map_id, vote, at FROM map_votes WHERE at >= ?';
  const qFavs = 'SELECT map_id, COUNT(*) n, SUM(at >= ?) w, SUM(at >= ? AND at < ?) p FROM map_favs';
  const qRecentFavs = 'SELECT map_id, at FROM map_favs WHERE at >= ?';
  let ids: string[];
  if (full) {
    stats = sql.all<StatRow>(qStats);
    games = sql.all<GameRow>(`${qGames} GROUP BY map_id`, wStart, wStart, pStart);
    votes = sql.all<VoteRow>(`${qVotes} GROUP BY map_id`);
    recent = sql.all<RecentVote>(qRecent, Math.min(hotSince, pStart));
    favs = sql.all<FavRow>(`${qFavs} GROUP BY map_id`, wStart, pStart, wStart);
    recentFavs = sql.all<RecentFav>(qRecentFavs, Math.min(hotSince, pStart));
    ids = [];
  } else {
    /* activity since the last run (a minute's overlap); on a new day, everything in the two weeks and every map
       trending or played this week, whose weeks just moved */
    const since = newDay ? pStart - DAY : st!.at - 60_000;
    const changed = new Set<string>();
    for (const id of addedPlayers!.keys()) changed.add(id);
    for (const q of ['SELECT DISTINCT map_id FROM games WHERE ended >= ?', 'SELECT DISTINCT map_id FROM map_votes WHERE at >= ?', 'SELECT DISTINCT map_id FROM map_favs WHERE at >= ?', 'SELECT map_id FROM map_stats WHERE last_played >= ?']) {
      for (const r of sql.all<{ map_id: string }>(q, since)) changed.add(r.map_id);
    }
    if (newDay) for (const r of sql.all<{ id: string }>('SELECT id FROM map_rank WHERE trend IS NOT NULL OR week > 0 OR prev > 0')) changed.add(r.id);
    ids = [...changed];
    /* (the list as one JSON parameter: any length, one statement) */
    const list = jsonList(ids);
    const by = <T>(q: string, before: unknown[] = [], tail = '') => (ids.length ? sql.all<T>(`${q} ${q.includes('WHERE') ? 'AND' : 'WHERE'} map_id IN ${IN_JSON}${tail}`, ...before, list) : []);
    stats = by<StatRow>(qStats);
    games = by<GameRow>(qGames, [wStart, wStart, pStart], ' GROUP BY map_id');
    votes = by<VoteRow>(qVotes, [], ' GROUP BY map_id');
    recent = by<RecentVote>(qRecent, [Math.min(hotSince, pStart)]);
    favs = by<FavRow>(qFavs, [wStart, pStart, wStart], ' GROUP BY map_id');
    recentFavs = by<RecentFav>(qRecentFavs, [Math.min(hotSince, pStart)]);
  }
  for (const s of stats) {
    const a = get(s.map_id);
    a.plays = s.plays;
    a.last = s.last_played;
    a.heat = s.heat;
    if (s.heat > 0) a.hot.push([s.heat, tauX(s.last_played)]);
  }
  for (const g of games) Object.assign(get(g.map_id), { w: g.w ?? 0, p: g.p ?? 0 });
  for (const v of votes) Object.assign(get(v.map_id), { up: v.up ?? 0, down: v.down ?? 0, meh: v.meh ?? 0 });
  for (const v of recent) {
    const a = get(v.map_id);
    if (v.at >= hotSince && v.vote) a.hot.push([Math.sign(v.vote) * HOT.like, tauX(v.at)]);
    if (v.vote > 0 && v.at >= wStart) a.likeW++;
    else if (v.vote > 0 && v.at >= pStart) a.likeP++;
  }
  for (const f of favs) Object.assign(get(f.map_id), { favs: f.n, favW: f.w ?? 0, favP: f.p ?? 0 });
  for (const f of recentFavs) if (f.at >= hotSince) get(f.map_id).hot.push([HOT.fav, tauX(f.at)]);
  if (!full) for (const id of ids) get(id);
  /* players: counted once, after the first fill; from then on what the row has plus the new ones (a weekly full run
     doesn't recount: mapPlayers.ts keeps the sum exact) */
  const players = addedPlayers === null ? playersFor(db) : null;

  /* the rows to update, with what they hold now (only changed rows are written) */
  type Cur = { rid: number; id: string; builtin: number; created: number; plays: number; week: number; prev: number; players: number; last_played: number; up: number; down: number; meh: number; favs: number; ratio: number; wilson: number; hot: number | null; trend: number | null; top: number | null; promise: number | null };
  const cols = 'rid, id, builtin, created, plays, week, prev, players, last_played, up, down, meh, favs, ratio, wilson, hot, trend, top, promise';
  const cur = full
    ? sql.all<Cur>(`SELECT ${cols} FROM map_rank`)
    : m.size ? sql.all<Cur>(`SELECT ${cols} FROM map_rank WHERE id IN ${IN_JSON}`, jsonList([...m.keys()])) : [];
  const promiseSince = now - PROMISE.days * DAY;
  let written = 0;
  const near = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(a)));
  for (const r of cur) {
    const a = m.get(r.id) ?? acc();
    /* hot: log-sum-exp of the anchored terms */
    let hot: number | null = null;
    if (a.hot.length) {
      const top = Math.max(...a.hot.map(([, x]) => x));
      const s = a.hot.reduce((sum, [w, x]) => sum + w * Math.exp(x - top), 0);
      hot = s > 1e-12 ? top + Math.log(s) : null;
    }
    const W = a.w + a.likeW + a.favW, P = a.p + a.likeP + a.favP;
    const trend = a.w >= TREND.minPlays && W >= TREND.min && W > P ? (W - P) / Math.sqrt(P + TREND.damp) : null;
    const rated = a.up + a.down + a.meh, liked = a.up + a.meh / 2;
    const topScore = rated >= TOP.minRatings && a.plays >= TOP.minPlays ? (liked + TOP.m * c) / (rated + TOP.m) : null;
    const early = (liked + PROMISE.m * c) / (rated + PROMISE.m);
    const promise = !r.builtin && r.created >= promiseSince && a.plays >= PROMISE.minPlays && rated >= PROMISE.minRatings && early >= c ? early * Math.log(2 + a.plays) : null;
    const votes = a.up + a.down;
    const ratio = votes >= 3 ? a.up / votes : -1 + votes * 0.01;
    const wil = wilson(a.up, a.down);
    const pl = players ? players.get(r.id) ?? 0 : r.players + (addedPlayers?.get(r.id) ?? 0);
    if (r.plays === a.plays && r.week === a.w && r.prev === a.p && r.players === pl && r.last_played === a.last && r.up === a.up && r.down === a.down && r.meh === a.meh && r.favs === a.favs && near(r.ratio, ratio) && near(r.wilson, wil) && near(r.hot, hot) && near(r.trend, trend) && near(r.top, topScore) && near(r.promise, promise)) continue;
    sql.run(
      'UPDATE map_rank SET plays = ?, week = ?, prev = ?, players = ?, last_played = ?, up = ?, down = ?, meh = ?, favs = ?, ratio = ?, wilson = ?, hot = ?, trend = ?, top = ?, promise = ? WHERE rid = ?',
      a.plays, a.w, a.p, pl, a.last, a.up, a.down, a.meh, a.favs, ratio, wil, hot, trend, topScore, promise, r.rid,
    );
    written++;
  }
  sql.run('UPDATE map_rank SET picked = NULL WHERE picked IS NOT NULL AND id NOT IN (SELECT map_id FROM map_picks)');
  sql.run('UPDATE map_rank SET picked = (SELECT at FROM map_picks p WHERE p.map_id = map_rank.id) WHERE id IN (SELECT map_id FROM map_picks)');
  db.setSetting(STATE_KEY, JSON.stringify({ v: RANK_V, at: now, day, c } satisfies State));
  bumpIndex();
  return { full, maps: cur.length, written, ms: Date.now() - t0 };
}

/* before a list: the index caught up (at most `perCall` maps; a bulk change finishes in the job), built-in maps
   synced, and the scores built once ever (after that the job keeps them) */
export function ensureCatalog(db: Db, now = Date.now(), perCall = 300) {
  refreshMapIndex(db.sql, perCall);
  syncBuiltins(db);
  if (!ranksBuilt(db)) refreshMapRanks(db, now);
}

/* the job, at most once per `every` (World's alarm, Node's timer); errors are logged, never thrown */
let lastRun = new WeakMap<object, number>();
export function rankJob(db: Db, every = 4 * 60_000, now = Date.now()): RankRun | null {
  if (now - (lastRun.get(db.sql) ?? 0) < every) return null;
  lastRun.set(db.sql, now);
  try {
    return refreshMapRanks(db, now);
  } catch (e) {
    console.error('map ranks', e);
    return null;
  }
}

/* ---------- a page's maps: their live numbers ---------- */

/* What each card shows (votes and mehs, plays, favorites, the viewer's own vote and favorite, plays this week), read for the
   page's maps only. The order and filters use map_rank; these are always current. */
export function ratingsFor(db: Db, ids: string[], userId: number | null): Map<string, MapRating> {
  const out = new Map<string, MapRating>();
  if (!ids.length) return out;
  /* every number in one statement (a JSON list: one bound value whatever its length), not seven per 90 maps */
  const list = JSON.stringify([...new Set(ids)]);
  const rows = db.sql.all<{ id: string; up: number | null; down: number | null; meh: number | null; plays: number | null; featured: number; favs: number | null; week: number | null; myvote: number | null; myfav: number }>(
    `SELECT j.value id, v.up, v.down, v.meh, s.plays, p.map_id IS NOT NULL featured, f.n favs, r.week, mv.vote myvote, mf.map_id IS NOT NULL myfav
     FROM json_each(?) j
     LEFT JOIN (SELECT map_id, SUM(vote > 0) up, SUM(vote < 0) down, SUM(vote = 0) meh FROM map_votes WHERE map_id IN (SELECT value FROM json_each(?)) GROUP BY map_id) v ON v.map_id = j.value
     LEFT JOIN map_stats s ON s.map_id = j.value
     LEFT JOIN map_picks p ON p.map_id = j.value
     LEFT JOIN (SELECT map_id, COUNT(*) n FROM map_favs WHERE map_id IN (SELECT value FROM json_each(?)) GROUP BY map_id) f ON f.map_id = j.value
     LEFT JOIN map_rank r ON r.id = j.value
     LEFT JOIN map_votes mv ON mv.map_id = j.value AND mv.user_id = ?
     LEFT JOIN map_favs mf ON mf.map_id = j.value AND mf.user_id = ?`,
    list, list, list, userId ?? -1, userId ?? -1,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const id of ids) {
    const r = byId.get(id);
    const up = r?.up ?? 0, down = r?.down ?? 0;
    const o: MapRating = { up, down, score: up - down, myVote: 0, plays: r?.plays ?? 0, featured: !!r?.featured, favs: r?.favs ?? 0, myFav: false };
    if (r && r.week !== null && r.week > 0) o.week = r.week;
    /* (how many said meh: Top rated counts them, as half a like, shared/mapStats.ts) */
    if (r?.meh) o.meh = r.meh;
    if (userId !== null && r) {
      if (r.myvote !== null) o.myVote = r.myvote > 0 ? 1 : r.myvote < 0 ? -1 : 2;
      o.myFav = !!r.myfav;
    }
    out.set(id, o);
  }
  return out;
}

/* The old full list's ranking fields (api.ts GET /api/maps without ?limit, rank()) for a few hundred maps, from map_rank
   and the live numbers instead of every vote and play on the site. */
export function rankedFor(db: Db, ids: string[], userId: number | null, now = Date.now()): Map<string, RankedMap> {
  ensureCatalog(db, now);
  const live = ratingsFor(db, ids, userId);
  const out = new Map<string, RankedMap>();
  const rows = new Map<string, { id: string; hot: number | null; trend: number | null; top: number | null; wilson: number; picked: number | null; last_played: number; week: number; meh: number }>();
  for (const r of chunkedAll<{ id: string; hot: number | null; trend: number | null; top: number | null; wilson: number; picked: number | null; last_played: number; week: number; meh: number }>(db.sql, ids, (q) => `SELECT id, hot, trend, top, wilson, picked, last_played, week, meh FROM map_rank WHERE id IN ${q}`)) rows.set(r.id, r);
  for (const id of ids) {
    const r = live.get(id)!;
    const row = rows.get(id);
    out.set(id, {
      ...r, week: row?.week ?? 0, hot: hotNow(row?.hot ?? null, now), trend: row?.trend ?? 0, wilson: row?.wilson ?? 0, pickedAt: row?.picked ?? 0, lastPlayed: row?.last_played ?? 0,
      favWeek: 0, voteHeat: 0, bayes: row?.top ?? BAYES.prior, rated: r.up + r.down + (row?.meh ?? 0),
    });
  }
  return out;
}
