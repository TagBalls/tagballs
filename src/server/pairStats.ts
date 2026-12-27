import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { userTag } from './hotCache';
import { IN_JSON } from './sqlChunks';
import { daysShown } from './profileDays';
import { asOfDay } from '../shared/profileDays';
import { KID_BAND, KID_MSG } from '../shared/age';
import { KID_LIMITS_LIVE } from '../shared/privacyLive';
import { PAIR_STATS_LIVE } from '../shared/pairStatsLive';
import { PAIR_MIN, PAIR_SCAN, PAIR_SHOW, type CompareOut, type PairBucket, type PairLists, type PairPerson, type PairRow } from '../shared/pairStats';
import { decodeParam } from './decodeParam';

/* candidates kept per list before the per-view filters (hidden, stats off, the viewer's blocks) */
const PAIR_KEEP = 60;
/* /api/pairs and /api/compare together, a minute, per account or per network signed out */
export const PAIR_LIMIT = limit('pairStats.PAIR_LIMIT');
const KEEP_MS = 10 * 60_000;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/* A value kept in World's hot cache as its JSON text ({ body }), so the cache's byte budget counts its real size
   (hotCache.ts counts any other value as 256 bytes); parsed again on each read */
export function keptJson<T>(db: Db, key: string, ttl: number, make: () => T, tags: readonly string[]): T {
  if (!db.hot) return make();
  return JSON.parse(db.hot.get(key, ttl, () => ({ body: JSON.stringify(make()) }), tags).body) as T;
}

type Row = UserRow & { age_band?: string | null; delete_at?: number };
/* under 13 or waiting to be deleted: privacy.ts profileHidden, here without importing privacy.ts's route code */
const pairHidden = (u: UserRow | null | undefined) => !!u && (((u as Row).delete_at ?? 0) > 0 || (KID_LIMITS_LIVE && (u as Row).age_band === KID_BAND));
const statsOn = (u: UserRow) => {
  if (!u.settings) return true;
  try {
    const s = JSON.parse(u.settings);
    const v = s && typeof s === 'object' ? (s as { saveStats?: unknown }).saveStats : undefined;
    /* (off as the game reads it, false; 0 too, as the SQL below reads it) */
    return v !== false && v !== 0;
  } catch {
    return false;
  }
};
/* the same in SQL for an account row `u`: json_valid first, so one bad row never throws for the whole statement */
export const STATS_ON_SQL = "(CASE WHEN COALESCE(u.settings, '') = '' THEN 1 WHEN json_valid(u.settings) THEN COALESCE(json_extract(u.settings, '$.saveStats'), 1) != 0 ELSE 0 END)";

/* a game counts: capture the flag or neutral flag (team modes), public (casual) or a ranked match's game */
const COUNTED = "g.mode IN ('ctf', 'nf') AND (g.private = 0 OR EXISTS (SELECT 1 FROM ranked_matches rm WHERE rm.game_id = g.id))";
/* a player's newest PAIR_SCAN saved games, before `upTo` when cut */
const newest = (cols: string, upTo: number | undefined) =>
  `(SELECT ${cols} FROM game_players WHERE user_id = ?${upTo !== undefined ? ' AND ended < ?' : ''} ORDER BY game_id DESC LIMIT ${PAIR_SCAN})`;
const cutArgs = (upTo: number | undefined) => (upTo !== undefined ? [upTo] : []);

interface Candidate { id: number; same: number; games: number; wins: number; losses: number }

/* every account with PAIR_MIN+ games with (same 1) or against (same 0) the player in their newest PAIR_SCAN games
   (ended before `upTo` when given) */
function pairCandidates(sql: Sql, userId: number, upTo?: number): { teammates: Candidate[]; rivals: Candidate[] } {
  const rows = sql.all<Candidate>(
    `SELECT o.user_id id, (o.team = me.team) same, COUNT(*) games, COALESCE(SUM(me.result = 1), 0) wins, COALESCE(SUM(me.result = -1), 0) losses
     FROM ${newest('game_id, team, result', upTo)} me
     JOIN games g ON g.id = me.game_id
     JOIN game_players o ON o.game_id = me.game_id
     WHERE o.user_id != ? AND ${COUNTED}
     GROUP BY o.user_id, same HAVING games >= ${PAIR_MIN}`,
    userId, ...cutArgs(upTo), userId,
  );
  const share = (c: Candidate) => (2 * c.wins + (c.games - c.wins - c.losses)) / c.games;
  const teammates = rows.filter((r) => r.same).sort((x, y) => share(y) - share(x) || y.games - x.games || x.id - y.id).slice(0, PAIR_KEEP);
  const rivals = rows.filter((r) => !r.same).sort((x, y) => y.games - x.games || y.losses - x.losses || x.id - y.id).slice(0, PAIR_KEEP);
  return { teammates, rivals };
}

/* Of `ids`, the accounts this viewer (null: signed out) may see listed, with their names: not hidden, stats on, and
   not blocked by the viewer. Blocks anyone else made are not read. One statement: the accounts by key and one block
   lookup each by primary key. Fails closed: on an error nobody is listed. */
export function shownPartners(sql: Sql, viewerId: number | null, ids: readonly number[]): Map<number, PairPerson> {
  const out = new Map<number, PairPerson>();
  if (!ids.length) return out;
  let rows: (PairPerson & { id: number })[] = [];
  try {
    rows = sql.all<PairPerson & { id: number }>(
      `SELECT u.id, u.name, u.display_name displayName, u.flair FROM users u
       WHERE u.id IN ${IN_JSON} AND u.delete_at = 0 AND (u.age_band IS NULL OR u.age_band != ? OR ? = 0) AND ${STATS_ON_SQL}
         ${viewerId !== null ? 'AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = ? AND b.blocked_id = u.id)' : ''}`,
      JSON.stringify([...new Set(ids)]), KID_BAND, KID_LIMITS_LIVE ? 1 : 0, ...(viewerId !== null ? [viewerId] : []),
    );
  } catch {
    /* (a database without blocks yet: nothing is listed rather than everything) */
    return out;
  }
  for (const r of rows) out.set(r.id, { name: r.name, displayName: r.displayName, flair: r.flair });
  return out;
}

/* where this viewer's view of `u` stops: the start of the UTC day when u keeps their activity from them, else none */
const cutFor = (sql: Sql, u: UserRow, viewer: UserRow | null) => (daysShown(sql, u, viewer) ? undefined : asOfDay());

function pairLists(db: Db, viewer: UserRow | null, owner: UserRow): PairLists {
  const empty: PairLists = { teammates: [], rivals: [], min: PAIR_MIN };
  if (pairHidden(owner) && viewer?.id !== owner.id) return empty;
  if (!statsOn(owner)) return empty;
  const upTo = cutFor(db.sql, owner, viewer);
  const raw = keptJson(db, `pairs:${owner.id}${upTo !== undefined ? `:h${upTo}` : ''}`, KEEP_MS, () => pairCandidates(db.sql, owner.id, upTo), [userTag(owner.id)]);
  const shown = shownPartners(db.sql, viewer?.id ?? null, [...raw.teammates, ...raw.rivals].map((c) => c.id));
  const rows = (list: Candidate[]): PairRow[] => {
    const out: PairRow[] = [];
    for (const c of list) {
      const p = shown.get(c.id);
      if (!p) continue;
      out.push({ ...p, games: c.games, wins: c.wins, losses: c.losses });
      if (out.length >= PAIR_SHOW) break;
    }
    return out;
  };
  return { teammates: rows(raw.teammates), rivals: rows(raw.rivals), min: PAIR_MIN };
}

/* the games two players shared in both their newest PAIR_SCAN games (ended before `upTo` when given), grouped; wins
   and losses from `a`'s side */
function pairBuckets(sql: Sql, a: number, b: number, upTo?: number): PairBucket[] {
  return sql.all<PairBucket>(
    `SELECT CASE WHEN g.private = 0 THEN 'c' ELSE 'r' END k, g.mode m, (x.team = y.team) same, COUNT(*) n,
       COALESCE(SUM(x.result = 1), 0) w, COALESCE(SUM(x.result = -1), 0) l
     FROM ${newest('game_id, team, result', upTo)} x
     JOIN ${newest('game_id, team', upTo)} y ON y.game_id = x.game_id
     JOIN games g ON g.id = x.game_id
     WHERE ${COUNTED}
     GROUP BY k, m, same ORDER BY k, m, same`,
    a, ...cutArgs(upTo), b, ...cutArgs(upTo),
  );
}

const person = (u: UserRow): PairPerson => ({ name: u.name, displayName: u.display_name ?? null, flair: u.flair ?? null });

/* a vs b for a viewer; null: answer as a name nobody has. Built on each request (never kept: see the head comment) */
function compareFor(db: Db, viewer: UserRow | null, a: UserRow, b: UserRow): CompareOut | null {
  if (a.id === b.id) return null;
  if ((pairHidden(a) && viewer?.id !== a.id) || (pairHidden(b) && viewer?.id !== b.id)) return null;
  const out: CompareOut = { a: person(a), b: person(b), buckets: [], scan: PAIR_SCAN };
  if (!statsOn(a) || !statsOn(b)) return out;
  /* as of the start of the UTC day when either keeps their activity from this viewer */
  const upTo = cutFor(db.sql, a, viewer) ?? cutFor(db.sql, b, viewer);
  out.buckets = pairBuckets(db.sql, a.id, b.id, upTo);
  return out;
}

const PAIRS_RE = /^\/api\/pairs\/([^/]+)$/;
const COMPARE_RE = /^\/api\/compare\/([^/]+)\/([^/]+)$/;
const nobody = () => json(404, { error: KID_MSG.private });

/* over(): true when this account (or network, signed out) is past PAIR_LIMIT this minute (api.ts: auth.ts limited) */
export function pairRoute(ctx: { db: Db; user: UserRow | null; live?: boolean; over?: () => boolean }, req: Request, path: string): Response | null {
  if (!(ctx.live ?? PAIR_STATS_LIVE) || req.method !== 'GET') return null;
  const p = PAIRS_RE.exec(path), c = p ? null : COMPARE_RE.exec(path);
  if (!p && !c) return null;
  if (ctx.over?.()) return json(429, { error: 'Slow down a little.' });
  const dec = (s: string) => decodeParam(s) ?? '';
  if (p) {
    const u = ctx.db.userByName(dec(p[1]));
    if (!u || (pairHidden(u) && ctx.user?.id !== u.id)) return nobody();
    return json(200, pairLists(ctx.db, ctx.user, u));
  }
  const a = ctx.db.userByName(dec(c![1])), b = ctx.db.userByName(dec(c![2]));
  if (!a || !b) return nobody();
  const out = compareFor(ctx.db, ctx.user, a, b);
  return out ? json(200, out) : nobody();
}
