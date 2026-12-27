import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { isCourseMap, mapHash } from '../shared/runs';
import { boardOf, foldRules } from '../shared/courseRules';
import { COPY_FLOOR, KIND_KEYS, decodeSoloLog, encodeSoloLog, fromB64u, ghostSame, SAME_MIN, SAME_TICKS, soloFlags, SOLO_MAX_BODY, SOLO_MAX_TICKS, toB64u, type SoloEvent, type SoloSubmit } from '../shared/soloLog';
import type { SoloVerdict } from './soloVerify';
import { saveRun, tasHold } from './runs';
import { logStaff } from './staff';
import { saveClear } from './mapClears';
import { limited, randomToken } from './auth';
import { networkOf } from '../shared/network';
import { MAP_BYTES_LIMIT } from '../shared/mapLimits';
import { clearPublished, clearRunnable, playHash, saveMakerClear, tallyFinish } from './clearFirst';
import { readCapped } from './readCapped';
import { decodeParam } from './decodeParam';

export const TOKEN_MAX_MS = limit('soloRuns.TOKEN_MAX_MS');
/* the session's ticks may be this much more than the wall clock since its token (the page asks before it makes the
   room, so the room's ticks never outrun it) */
export const TOKEN_LATE_MS = limit('soloRuns.TOKEN_LATE_MS');
/* the window: the session's time x SLOW_X + SLOW_PAD_MS + its pauses (up to PAUSE_MAX_MS) */
const SLOW_X = limit('soloRuns.SLOW_X');
const SLOW_PAD_MS = limit('soloRuns.SLOW_PAD_MS');
const PAUSE_MAX_MS = limit('soloRuns.PAUSE_MAX_MS');
/* a run this much faster than the board's best is held for a look */
export const MARGIN = limit('soloRuns.MARGIN');
const LIMITS = { hour: limit('soloRuns.LIMITS.hour'), day: limit('soloRuns.LIMITS.day'), dayMs: limit('soloRuns.LIMITS.dayMs'), netHour: limit('soloRuns.LIMITS.netHour'), tokensHour: limit('soloRuns.LIMITS.tokensHour') };
/* a replay that failed for the checker's own reasons: nothing spent, the page may send it again */
const RETRY_CODES = new Set(['engine', 'trap', 'build']);
/* how long a run's first arrival is kept (a resend after a server failure is timed from it) */
const SEEN_MS = limit('soloRuns.SEEN_MS');
/* the network's finished replays this hour (counted after a replay finishes; one World, so exact while it runs) */
const netRuns = new Map<string, { n: number; reset: number }>();
const netFull = (k: string, now: number) => {
  const h = netRuns.get(k);
  return !!h && h.reset > now && h.n >= LIMITS.netHour;
};
function netCount(k: string, now: number) {
  if (netRuns.size > 5000) for (const [x, h] of netRuns) if (h.reset <= now) netRuns.delete(x);
  const h = netRuns.get(k);
  if (!h || h.reset <= now) netRuns.set(k, { n: 1, reset: now + 3600_000 });
  else h.n++;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const ready = new WeakSet<Sql>();
export function soloSchema(sql: Sql) {
  if (ready.has(sql)) return;
  /* each runner's best verified run a map (its log, to watch or check again later; its ghost, for a held run's release):
     bounded by players x maps. Index solo_runs_near: the runs near a time on a map version, for the copy check */
  sql.exec('CREATE TABLE IF NOT EXISTS solo_runs (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, nonce TEXT NOT NULL, at INTEGER NOT NULL, ticks INTEGER NOT NULL, hash TEXT NOT NULL, build TEXT NOT NULL, flags TEXT NOT NULL, held INTEGER NOT NULL, log TEXT NOT NULL, start INTEGER NOT NULL, seed INTEGER NOT NULL, t0 INTEGER NOT NULL, len INTEGER NOT NULL, ghost TEXT NOT NULL, PRIMARY KEY (map_id, user_id))');
  sql.exec('CREATE INDEX IF NOT EXISTS solo_runs_near ON solo_runs (map_id, hash, ticks)');
  /* gf: the rule set the run was played under (its claim, checked by the replay), so a release or a hold finds the
     board it went on (shared/courseRules.ts foldRules); NULL: kept before, rule set 1, the plain board */
  try {
    sql.exec('ALTER TABLE solo_runs ADD COLUMN gf INTEGER');
  } catch {
    /* already there */
  }
  sql.exec('CREATE INDEX IF NOT EXISTS solo_runs_held ON solo_runs (held, at) WHERE held = 1');
  /* each log an account sent to the replay (its SHA-256, 128 bits), 90 days: the same log is never checked twice */
  sql.exec('CREATE TABLE IF NOT EXISTS solo_logs (user_id INTEGER NOT NULL, map_id TEXT NOT NULL, h TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, map_id, h)) WITHOUT ROWID');
  /* (a log by its key alone: a clear run another account already sent is refused, clearFirst.ts) */
  sql.exec('CREATE INDEX IF NOT EXISTS solo_logs_h ON solo_logs (h)');
  /* tokens spent (refused runs too), a day and a bit kept */
  sql.exec('CREATE TABLE IF NOT EXISTS solo_used (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID');
  /* each run's first arrival (the token's nonce and the log's key): a resend is timed from it */
  sql.exec('CREATE TABLE IF NOT EXISTS solo_seen (nonce TEXT NOT NULL, h TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (nonce, h)) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS solo_budget (user_id INTEGER NOT NULL, day INTEGER NOT NULL, n INTEGER NOT NULL, ms INTEGER NOT NULL, PRIMARY KEY (user_id, day)) WITHOUT ROWID');
  ready.add(sql);
}

const keys = new WeakMap<Sql, Promise<CryptoKey>>();
function tokenKey(sql: Sql): Promise<CryptoKey> {
  let k = keys.get(sql);
  if (!k) {
    sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
    sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', 'solo_token_key', randomToken(32), Date.now());
    const secret = sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', 'solo_token_key')!.value;
    k = crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keys.set(sql, k);
  }
  return k;
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function sign(sql: Sql, body: string) {
  return hex(await crypto.subtle.sign('HMAC', await tokenKey(sql), new TextEncoder().encode(`solo1.${body}`))).slice(0, 32);
}
type SoloToken = { user: number; map: string; hash: string; at: number; seed: number; nonce: string };
/* a room's seed: the server's pick, never 0 */
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] >>> 0 || 1;
export async function makeToken(sql: Sql, t: Omit<SoloToken, 'nonce' | 'seed'> & { seed?: number }) {
  const body = `${t.user}.${encodeURIComponent(t.map)}.${t.hash}.${Math.floor(t.at)}.${t.seed ?? newSeed()}.${randomToken(12)}`;
  return `${body}.${await sign(sql, body)}`;
}
export async function readToken(sql: Sql, t: unknown): Promise<SoloToken | null> {
  if (typeof t !== 'string' || t.length > 400) return null;
  const p = t.split('.');
  if (p.length !== 7) return null;
  const body = p.slice(0, 6).join('.');
  const want = await sign(sql, body);
  /* (compared in full, every character) */
  let diff = want.length ^ p[6].length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (p[6].charCodeAt(i) || 0);
  if (diff) return null;
  const map = decodeParam(p[1]);
  if (map === null) return null;
  return { user: Number(p[0]), map, hash: p[2], at: Number(p[3]), seed: Number(p[4]), nonce: p[5] };
}
/* what the replay plays: the page's run on the token's seed and clock start */
export const replayOf = (s: SoloSubmit, tok: SoloToken): SoloSubmit => ({ ...s, seed: tok.seed, t0: tok.at });
const sha = async (text: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).slice(0, 32);

interface SoloCtx {
  db: Db;
  user: UserRow | null;
  ip: string;
  on: boolean;
  mapFor: (id: string) => MapDef | null;
  verify: (def: MapDef, s: SoloSubmit) => Promise<SoloVerdict>;
  isAdmin: (u: UserRow) => boolean;
  now?: number;
  /* clear runs (clearFirst.ts, CLEAR_FIRST_LIVE): on, and the map the page sent, cleaned as publishing cleans it and
     checked (api.ts), or null */
  clearOn?: boolean;
  clearDef?: (raw: unknown, user: UserRow) => MapDef | null;
}
/* a clear run's body: the run and the map (as big as a map may be) */
const CLEAR_MAX_BODY = SOLO_MAX_BODY + MAP_BYTES_LIMIT;
/* clear runs: every request counted before any of its body is read, per account and network, a minute (a clear is a
   token and a run, a few seconds apart at the least) */
const CLEAR_IN = { user: limit('soloRuns.CLEAR_IN.user'), net: limit('soloRuns.CLEAR_IN.net'), ms: limit('soloRuns.CLEAR_IN.ms') };
/* the clear's token rides in this header too, so a request without a good one is refused before its body is read */
const CLEAR_TOKEN_HEADER = 'x-clear-token';
class TooBig extends Error {}

const fail = (status: number, code: string, error: string) => json(status, { ok: false, code, error });
export async function soloRoute(ctx: SoloCtx, req: Request, path: string): Promise<Response | null> {
  if (!path.startsWith('/api/solo/')) return null;
  /* a maker's clear run (clearFirst.ts): the same checks and replay as a verified run, on the map the page holds */
  const clear = path === '/api/solo/clear-token' || path === '/api/solo/clear';
  if (!(clear ? ctx.clearOn && ctx.clearDef : ctx.on)) return fail(404, 'off', 'Not found.');
  if (req.method !== 'POST') return fail(405, 'method', 'Use POST.');
  const { db, user } = ctx, sql = db.sql, now = ctx.now ?? Date.now();
  if (!user) return fail(401, 'guest', 'Sign in to verify runs.');
  soloSchema(sql);
  const max = clear ? CLEAR_MAX_BODY : SOLO_MAX_BODY;
  const net = ctx.ip ? networkOf(ctx.ip) : '';
  /* (a clear run: the limits, the declared size and the header's token, all before reading the body) */
  let headTok: SoloToken | null = null;
  if (clear) {
    if (limited(`solo-in:${user.id}`, CLEAR_IN.user, CLEAR_IN.ms) || (net && limited(`solo-in-net:${net}`, CLEAR_IN.net, CLEAR_IN.ms))) return fail(429, 'limit', 'Slow down a little.');
    if (Number(req.headers.get('content-length') ?? 0) > max) return fail(413, 'size', 'That run is too long to check.');
    if (path === '/api/solo/clear') {
      headTok = await readToken(sql, req.headers.get(CLEAR_TOKEN_HEADER) ?? undefined);
      if (!headTok || headTok.user !== user.id || !headTok.map.startsWith('c:')) return fail(403, 'token', 'Start the run again to check it.');
    }
  }
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > max) return fail(413, 'size', 'That run is too long to check.');
  let text: string;
  try {
    text = await readCapped(req, max, () => new TooBig());
  } catch {
    return fail(413, 'size', 'That run is too long to check.');
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return fail(400, 'json', 'Bad run.');
  }
  if (!body || typeof body !== 'object') return fail(400, 'json', 'Bad run.');
  if (path === '/api/solo/token') {
    if (typeof body.map !== 'string' || body.map.length > 120) return fail(400, 'map', 'Unknown map.');
    if (limited(`solo-tok:${user.id}`, LIMITS.tokensHour, limit('soloRuns.solo-tok.ms'))) return fail(429, 'limit', 'Slow down a little.');
    const def = ctx.mapFor(body.map);
    if (!def || !isCourseMap(def) || !(Number(def.gravity) > 0)) return fail(404, 'map', 'Unknown map.');
    const seed = newSeed();
    return json(200, { token: await makeToken(sql, { user: user.id, map: body.map, hash: mapHash(def), at: now, seed }), seed, t0: now });
  }
  if (path === '/api/solo/clear-token') {
    if (limited(`solo-tok:${user.id}`, LIMITS.tokensHour, limit('soloRuns.solo-tok.ms.2'))) return fail(429, 'limit', 'Slow down a little.');
    const def = ctx.clearDef!(body.map, user);
    if (!def || !clearRunnable(def)) return fail(404, 'map', 'Unknown map.');
    /* (the token's map: c: and the map's full hash, so a log is once only per version and account, solo_logs) */
    const hash = mapHash(def), map = `c:${hash}`, seed = newSeed();
    /* (and the map as cleaned: the page plays exactly what the replay checks) */
    return json(200, { token: await makeToken(sql, { user: user.id, map, hash, at: now, seed }), seed, t0: now, map, hash, def });
  }
  if (path === '/api/solo/held') {
    if (!ctx.isAdmin(user)) return fail(403, 'staff', 'Staff only.');
    const map = typeof body.map === 'string' ? body.map : null;
    const rows = sql.all<{ map_id: string; user_id: number; ticks: number; at: number; flags: string }>(`SELECT map_id, user_id, ticks, at, flags FROM solo_runs WHERE held = 1${map ? ' AND map_id = ?' : ''} ORDER BY at DESC LIMIT 100`, ...(map ? [map] : []));
    return json(200, { ok: true, runs: rows.map((r) => ({ map: r.map_id, user: r.user_id, ticks: r.ticks, at: r.at, why: r.flags ? r.flags.split(',') : [] })) });
  }
  if (path === '/api/solo/release') {
    if (!ctx.isAdmin(user)) return fail(403, 'staff', 'Staff only.');
    const map = String(body.map ?? ''), uid = Number(body.user);
    /* the held row on the board (the triggers count it and write its clear, courseClears.ts); a held run kept apart
       because the runner had a faster or earlier unheld row (runs.ts saveRun) is saved now, at its own date */
    const n = sql.run("UPDATE run_times SET held = 0 WHERE map_id = ? AND size = 1 AND team = ? AND held = 1", map, String(uid)).changes;
    const kept = sql.get<{ ticks: number; hash: string; ghost: string; at: number; gf: number | null }>('SELECT ticks, hash, ghost, at, gf FROM solo_runs WHERE map_id = ? AND user_id = ? AND held = 1', map, uid);
    const def = ctx.mapFor(map);
    if (kept && def && mapHash(def) === kept.hash && foldRules(kept.hash, kept.gf) === boardOf(def)) {
      /* (a clear that save writes, or puts back, is dated from now, the release, as courseClears.ts
         run_clears_b_release does: a first clear shown never moves earlier. It is the one dated at the run's own
         time; one that was there, or carried over from an older time, keeps its date) */
      saveRun(db, { mapId: map, hash: kept.hash, members: [uid], ticks: kept.ticks, ghost: kept.ghost, gf: kept.gf ?? undefined }, (id) => (id === map ? def : ctx.mapFor(id)), kept.at, { solo: true });
      sql.run('UPDATE run_clears_b SET at = MAX(at, ?) WHERE map_id = ? AND size = 1 AND hash = ? AND team = ? AND approx = 0 AND removed = 0 AND at = ? AND saved = ?', Date.now(), map, foldRules(kept.hash, kept.gf), String(uid), kept.at, kept.at);
      saveClear(db, { hash: kept.hash, userId: uid, kind: 'finish', ticks: kept.ticks }, kept.at);
    }
    sql.run('UPDATE solo_runs SET held = 0 WHERE map_id = ? AND user_id = ?', map, uid);
    const released = n > 0 || kept ? 1 : 0;
    if (released) logStaff(sql, user, 'solo.release', { kind: 'map', ref: map, name: def?.name ?? map, userId: uid }, `account ${uid}${kept ? `, ${kept.ticks} ticks` : ''}`);
    return json(200, { ok: true, released });
  }
  if (path === '/api/solo/hold') {
    if (!ctx.isAdmin(user)) return fail(403, 'staff', 'Staff only.');
    const map = String(body.map ?? ''), uid = Number(body.user);
    /* a released run (its kept log's time) off the board again: the triggers take it out of the counts
       (courseClears.ts), and its clear is off until a release (run_clears_b_hold), so a first clear passes to the next */
    const kept = sql.get<{ ticks: number; hash: string; gf: number | null }>('SELECT ticks, hash, gf FROM solo_runs WHERE map_id = ? AND user_id = ? AND held = 0', map, uid);
    const n = kept ? sql.run('UPDATE run_times SET held = 1 WHERE map_id = ? AND size = 1 AND team = ? AND hash = ? AND ticks = ? AND held = 0', map, String(uid), foldRules(kept.hash, kept.gf), kept.ticks).changes : 0;
    if (kept) sql.run('UPDATE solo_runs SET held = 1 WHERE map_id = ? AND user_id = ?', map, uid);
    if (kept) logStaff(sql, user, 'solo.hold', { kind: 'map', ref: map, name: ctx.mapFor(map)?.name ?? map, userId: uid }, `account ${uid}, ${kept.ticks} ticks`);
    return json(200, { ok: true, held: kept ? 1 : 0, rows: n });
  }
  if (path !== '/api/solo/run' && path !== '/api/solo/clear') return fail(404, 'path', 'Not found.');
  /* (an adventure's try token, map 'a:<run>:<node>', is never good here: adventureRuns.ts; a clear's only on /clear) */
  const got = await readSoloSubmit(sql, user.id, body, (tok, s) => tok.map === s.map && !tok.map.startsWith('a:') && clear === s.map.startsWith('c:') && (!clear || headTok?.nonce === tok.nonce));
  if ('error' in got) return fail(got.status, got.code, got.error);
  const { s, tok, ev, logKey, normKey } = got;
  /* (the session: the room's ticks from its first, as the token was fetched right before the room was made; the wall
     clock to this run's first arrival) */
  const seen = sql.get<{ at: number }>('SELECT at FROM solo_seen WHERE nonce = ? AND h = ? AND at > ?', tok.nonce, logKey, now - SEEN_MS);
  const el = (seen?.at ?? now) - tok.at, sessMs = (s.ticks * 1000) / 60;
  if (el > TOKEN_MAX_MS) return fail(403, 'expired', 'This run is too old to check.');
  if (el < sessMs - TOKEN_LATE_MS) return fail(403, 'young', 'Start the run again to check it.');
  /* (pauses: no longer than the wall clock since the token) */
  if (s.pauseMs > el + TOKEN_LATE_MS) return fail(400, 'fields', 'Bad run.');
  /* from here to the replay, nothing waits: two requests never both pass the checks below (World runs one at a time
     between awaits) */
  if (sql.get('SELECT 1 FROM solo_used WHERE nonce = ?', tok.nonce)) return fail(409, 'used', 'This run was sent already.');
  if (sql.get('SELECT 1 FROM solo_logs WHERE user_id = ? AND map_id = ? AND h = ?', user.id, s.map, logKey)) return fail(409, 'again', 'This run was sent already.');
  /* (a clear is the maker's own play: a log any other account sent, on any map, is not theirs) */
  if (clear && sql.get('SELECT 1 FROM solo_logs WHERE h IN (?, ?) AND user_id != ? LIMIT 1', logKey, normKey, user.id)) return fail(409, 'again', 'This run was sent already.');
  /* the limits: per account and network (World is one place, so these are exact while it runs), a day's budget kept */
  const day = Math.floor(now / 864e5);
  const b = sql.get<{ n: number; ms: number }>('SELECT n, ms FROM solo_budget WHERE user_id = ? AND day = ?', user.id, day) ?? { n: 0, ms: 0 };
  if (b.n >= LIMITS.day || b.ms >= LIMITS.dayMs) return fail(429, 'day', 'That is enough checks for today.');
  if (limited(`solo:u:${user.id}`, LIMITS.hour, limit('soloRuns.solo-u.ms')) || (net && netFull(net, now))) return fail(429, 'limit', 'Slow down a little.');
  const def = clear ? ctx.clearDef!((body as { def?: unknown }).def, user) : ctx.mapFor(s.map);
  if (!def || !isCourseMap(def) || !(clear || Number(def.gravity) > 0)) return fail(404, 'map', 'Unknown map.');
  if (mapHash(def) !== s.hash) return fail(409, 'hash', 'The map changed. Play it again.');
  sql.run('INSERT OR IGNORE INTO solo_used (nonce, at) VALUES (?, ?)', tok.nonce, now);
  sql.run('INSERT OR IGNORE INTO solo_logs (user_id, map_id, h, at) VALUES (?, ?, ?, ?)', user.id, s.map, logKey, now);
  sql.run('INSERT OR IGNORE INTO solo_logs (user_id, map_id, h, at) VALUES (?, ?, ?, ?)', user.id, `n:${s.map}`, normKey, now);
  sql.run('INSERT OR IGNORE INTO solo_seen (nonce, h, at) VALUES (?, ?, ?)', tok.nonce, logKey, now);
  /* (the day's count taken now, before the replay; its time added after) */
  sql.run('INSERT INTO solo_budget (user_id, day, n, ms) VALUES (?, ?, 1, 0) ON CONFLICT (user_id, day) DO UPDATE SET n = n + 1', user.id, day);
  if (Math.random() < 0.01) {
    sql.run('DELETE FROM solo_used WHERE at < ?', now - TOKEN_MAX_MS - 3600_000);
    sql.run('DELETE FROM solo_logs WHERE at < ?', now - 90 * 864e5);
    sql.run('DELETE FROM solo_seen WHERE at < ?', now - SEEN_MS);
  }
  /* (the replay's cost as World sees it: the helper's own clock may not move during pure CPU work) */
  const t1 = Date.now();
  const v = await ctx.verify(def, replayOf(s, tok)).catch((e): SoloVerdict => ({ ok: false, code: 'engine', why: String((e as Error)?.message ?? e).slice(0, 120), ms: 0 }));
  /* (the checker's own failure costs the account nothing: no time, below no count) */
  if (v.ok || !RETRY_CODES.has(v.code)) sql.run('UPDATE solo_budget SET ms = ms + ? WHERE user_id = ? AND day = ?', Math.max(1, Date.now() - t1), user.id, day);
  if (!v.ok) {
    /* (the checker's own failure: the token, the log and the day's count back, so the same run can come again) */
    if (RETRY_CODES.has(v.code)) {
      sql.run('DELETE FROM solo_used WHERE nonce = ?', tok.nonce);
      sql.run('DELETE FROM solo_logs WHERE user_id = ? AND map_id = ? AND h = ?', user.id, s.map, logKey);
      sql.run('DELETE FROM solo_logs WHERE user_id = ? AND map_id = ? AND h = ?', user.id, `n:${s.map}`, normKey);
      sql.run('UPDATE solo_budget SET n = max(0, n - 1) WHERE user_id = ? AND day = ?', user.id, day);
    }
    return fail(422, v.code, v.why);
  }
  if (net) netCount(net, now);
  if (clear) return clearDone(ctx, user, def, s, tok, ev, v, logKey, now);
  /* paused: a pause that began during the attempt sent (an older page sends no runPauses: every session pause);
     pause time with no pause counted is the page's word against itself, so it is held too */
  const flags = soloFlags(ev, v.start, v.done, s.runPauses ?? s.pauses, s.pauses === 0 ? s.pauseMs : 0);
  if (el > SLOW_X * sessMs + SLOW_PAD_MS + Math.min(s.pauseMs, PAUSE_MAX_MS)) flags.push('slow');
  const wr = sql.get<{ ticks: number }>("SELECT ticks FROM run_times WHERE map_id = ? AND period = 'all' AND size = 1 AND hash = ? AND held = 0 ORDER BY ticks LIMIT 1", s.map, foldRules(s.hash, s.gf));
  if (wr && v.done < wr.ticks * MARGIN) flags.push('margin');
  const tas = tasHold(def, sql);
  if (tas && v.done <= tas.ticks) flags.push(tas.flag);
  if (copyOf(sql, s.map, s.hash, user.id, v.ghost, v.done)) flags.push('copy');
  const held = flags.length > 0;
  const r = saveRun(db, { mapId: s.map, hash: s.hash, members: [user.id], ticks: v.done, ghost: v.ghost, gf: s.gf }, (id) => (id === s.map ? def : ctx.mapFor(id)), now, { solo: true, held });
  if (!r.ok) return fail(422, 'save', r.error ?? 'That time could not be saved.');
  /* (a held run's clear waits for its release) */
  if (!held) saveClear(db, { hash: s.hash, userId: user.id, kind: 'finish', ticks: v.done }, now);
  tallyFinish(sql, s.map, [user.id]);
  sql.run(`INSERT INTO solo_runs (map_id, user_id, nonce, at, ticks, hash, build, flags, held, log, start, seed, t0, len, ghost, gf) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (map_id, user_id) DO UPDATE SET nonce = excluded.nonce, at = excluded.at, ticks = excluded.ticks, hash = excluded.hash, build = excluded.build, flags = excluded.flags, held = excluded.held, log = excluded.log, start = excluded.start, seed = excluded.seed, t0 = excluded.t0, len = excluded.len, ghost = excluded.ghost, gf = excluded.gf
    WHERE excluded.ticks < solo_runs.ticks OR excluded.hash != solo_runs.hash OR excluded.gf IS NOT solo_runs.gf`, s.map, user.id, tok.nonce, now, v.done, s.hash, s.build, flags.join(','), held ? 1 : 0, s.log, v.start, tok.seed, tok.at, s.ticks, v.ghost, s.gf ?? null);
  /* (held: only that; which signal is for staff, /api/solo/held) */
  return json(200, { ok: true, ticks: v.done, pb: r.pb, prevPb: r.prevPb ?? null, rank: held ? null : r.rank, held });
}

/* Another account's kept run on this map version whose path is nearly this one's (shared/soloLog.ts ghostSame: the
   ball, sampled every GHOST_STEP ticks, so a key that does nothing can't hide a copy): the closest 20 by time within
   SAME_TICKS or 2%, one indexed read. Runs under COPY_FLOOR ticks are not compared (on a course that short honest
   runs on its one line look the same) */
export function copyOf(sql: Sql, map: string, hash: string, user: number, ghost: string, done: number): boolean {
  if (done < COPY_FLOOR) return false;
  const d = Math.max(SAME_TICKS, Math.ceil(done * 0.02));
  const near = sql.all<{ ghost: string }>('SELECT ghost FROM solo_runs WHERE map_id = ? AND hash = ? AND ticks BETWEEN ? AND ? AND user_id != ? ORDER BY abs(ticks - ?) LIMIT 20', map, hash, done - d, done + d, user, done);
  return near.some((o) => ghostSame(ghost, o.ghost) >= SAME_MIN);
}

/* A maker's clear run that replayed to the finish (clearFirst.ts): kept unless it was paused during the attempt or
   its path is another account's kept run on that map (both refused: a clear is the maker's own unbroken run). The
   other hold signals (rate, regular, margin, tas, slow) are kept on the row for staff, never refused: a course whose
   only clear needs a frame-perfect trick is allowed. Nothing goes on a board: the version may never be published. */
function clearDone(ctx: SoloCtx, user: UserRow, def: MapDef, s: SoloSubmit, tok: SoloToken, ev: SoloEvent[], v: Extract<SoloVerdict, { ok: true }>, logKey: string, now: number): Response {
  const sql = ctx.db.sql;
  const flags = soloFlags(ev, v.start, v.done, s.runPauses ?? s.pauses, s.pauses === 0 ? s.pauseMs : 0);
  if (flags.includes('paused')) return fail(422, 'paused', 'Clear it without pausing.');
  const mapId = typeof def.id === 'string' && def.id.startsWith('u-') ? def.id : null;
  if (mapId && copyOf(sql, mapId, s.hash, user.id, v.ghost, v.done)) return fail(422, 'copy', 'This run was sent already.');
  const play = playHash(def);
  saveMakerClear(sql, { play, userId: user.id, mapId, hash: s.hash, ticks: v.done, at: tok.at, logH: logKey, flags }, now);
  const stamped = mapId ? clearPublished(ctx.db, mapId, user.id, play) : false;
  return json(200, { ok: true, ticks: v.done, clear: true, stamped });
}

/* The cheap checks a verified run and an adventure's try share (adventureRuns.ts), in cost order and nothing heavy:
   the fields (`partial`: a try left before its goal, no finish: done absent or 0), the token (its signature, this
   account, and `bind`: the token's map is this route's and the body's), the map hash the token names, the log in its
   one spelling (decoded and encoded again to the same text), and the log's two once-only keys: its text and its keys
   as played (normLog). The body is already capped by the caller (SOLO_MAX_BODY) and the log by fromB64u/decodeSoloLog. */
type SoloRead = { s: SoloSubmit; tok: SoloToken; ev: SoloEvent[]; logKey: string; normKey: string };
type SoloNo = { status: number; code: string; error: string };
export async function readSoloSubmit(sql: Sql, userId: number, body: Record<string, unknown>, bind: (tok: SoloToken, s: SoloSubmit) => boolean, partial = false): Promise<SoloRead | SoloNo> {
  const s = body as unknown as SoloSubmit;
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  const doneOk = partial ? s.done === undefined || s.done === 0 : int(s.done, 1, s.ticks);
  if (typeof s.map !== 'string' || typeof s.log !== 'string' || typeof s.build !== 'string' || typeof s.hash !== 'string' || !int(s.ticks, 1, SOLO_MAX_TICKS) || !doneOk || !int(s.pauses, 0, 10_000) || !int(s.pauseMs, 0, 2 ** 40) || (s.runPauses !== undefined && !int(s.runPauses, 0, s.pauses))) return { status: 400, code: 'fields', error: 'Bad run.' };
  if (partial) s.done = 0;
  const tok = await readToken(sql, s.token);
  if (!tok || tok.user !== userId || !bind(tok, s)) return { status: 403, code: 'token', error: 'Start the run again to check it.' };
  if (tok.hash !== s.hash) return { status: 409, code: 'hash', error: 'The map changed. Play it again.' };
  /* the log in its one spelling (the once-only key below then names the play, not its bytes) */
  let ev: SoloEvent[];
  try {
    ev = decodeSoloLog(fromB64u(s.log), s.ticks);
  } catch {
    return { status: 400, code: 'log', error: 'Bad run.' };
  }
  if (toB64u(encodeSoloLog(ev)) !== s.log) return { status: 400, code: 'log', error: 'Bad run.' };
  /* (and its keys as played: no-op key events out, timed from the first key change, so another account's run with idle
     ticks added is still the same run) */
  return { s, tok, ev, logKey: await sha(s.log), normKey: await sha(normLog(ev)) };
}

/* a log's keys as played (the copy check): key events that change nothing dropped, times from the first change */
function normLog(ev: SoloEvent[]): string {
  let keys = 0, t0 = -1;
  const out: string[] = [];
  for (const e of ev) {
    if (e.k === KIND_KEYS) {
      if (e.keys === keys) continue;
      keys = e.keys;
    }
    if (t0 < 0) t0 = e.t;
    out.push(`${e.t - t0}:${e.k}${e.k === KIND_KEYS ? `:${e.keys}` : ''}`);
  }
  return out.join(',');
}
