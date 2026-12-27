import { limit } from './limits';
import type { Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import type { SoloSubmit } from '../shared/soloLog';
import { SOLO_MAX_BODY, soloFlags } from '../shared/soloLog';
import { mapHash } from '../shared/runs';
import { ADV_RUN, logCovers, openNodes, readDef, stepRun, TICK_HZ, wallTicks, type AdventureDef, type RunNow, type RunState, type TryEnd } from '../shared/adventure';
import { adventureOn } from '../shared/adventureLive';
import { networkOf } from '../shared/network';
import { errLine, type LineParams, type ServerCode } from '../i18n/server';
import type { SoloVerdict, SoloVerifyOpts } from './soloVerify';
import { adventuresReady, stampTestClear } from './adventureSchema';
import { advRef, keepLiveTrue, stageDef, brokenNode, weekKey, type AdvCtx } from './adventures';
import { copyOf, makeToken, MARGIN, readSoloSubmit, readToken, replayOf, soloSchema, TOKEN_LATE_MS, TOKEN_MAX_MS } from './soloRuns';
import { tasHold } from './runs';
import { atomic } from './sqlAtomic';
import { limited } from './auth';
import { nextId } from './ids';
import { readCapped } from './readCapped';

/* backs: give-backs a try (the server's own faults); replayMinMs and replayLive: every network's adventure replays
   together, a minute and at once */
const RUN_LIMITS = { startHour: limit('adventureRuns.RUN_LIMITS.startHour'), startNetHour: limit('adventureRuns.RUN_LIMITS.startNetHour'), tryHour: limit('adventureRuns.RUN_LIMITS.tryHour'), sendHour: limit('adventureRuns.RUN_LIMITS.sendHour'), day: limit('adventureRuns.RUN_LIMITS.day'), dayMs: limit('adventureRuns.RUN_LIMITS.dayMs'), netHour: limit('adventureRuns.RUN_LIMITS.netHour'), backs: limit('adventureRuns.RUN_LIMITS.backs'), replayMinMs: limit('adventureRuns.RUN_LIMITS.replayMinMs'), replayLive: limit('adventureRuns.RUN_LIMITS.replayLive'), liveEach: limit('adventureRuns.RUN_LIMITS.liveEach') } as const;
/* the server's own checker faults (soloRuns.ts RETRY_CODES less 'build', which the page chooses) */
const SERVER_FAULTS: ReadonlySet<string> = new Set(['engine', 'trap']);
/* a finished try's log key is refused again for this long (any account), then removed (adv_logs_at) */
const ADV_LOG_KEEP_MS = limit('adventureRuns.ADV_LOG_KEEP_MS');
/* old log keys a send removes as it adds one (more than it adds, so the table never outgrows its keep) */
const LOG_TRIM = limit('adventureRuns.LOG_TRIM');
const FINISHED_KEEP_MS = limit('adventureRuns.FINISHED_KEEP_MS');
const HELD_KEEP_MS = limit('adventureRuns.HELD_KEEP_MS');
/* rows a sweep touches at most (each statement an index search) */
const SWEEP_MAX = limit('adventureRuns.SWEEP_MAX');
const CHECKING = 'checking:';
/* a replay still 'checking' after this died with its request (World waits 20 s for the helpers Worker): the try is
   given back so the page can send it again */
const CHECK_STALE_MS = limit('adventureRuns.CHECK_STALE_MS');

interface RunCtx extends AdvCtx {
  verify: (def: MapDef, s: SoloSubmit, opts?: SoloVerifyOpts) => Promise<SoloVerdict>;
}
type RunRow = {
  id: number; adv_id: number; ver: number; hash: string; user_id: number; test: number; state: RunState; hearts: number; at_node: number | null;
  route: string; ticks: number; tries: number; flags: string; open_node: number | null; open_nonce: string | null; open_at: number | null;
  open_seen: number | null; open_key: string | null; open_check: number | null; open_backs: number; tried: string; started: number; ended: number | null;
};
type AdvRow = { id: number; owner_id: number; state: string; live_ver: number | null; draft_ver: number | null };

/* every statement, exported so the test prints each one's plan */
export const RUN_SQL = {
  run: 'SELECT id, adv_id, ver, hash, user_id, test, state, hearts, at_node, route, ticks, tries, flags, open_node, open_nonce, open_at, open_seen, open_key, open_check, open_backs, tried, started, ended FROM adventure_runs WHERE id = ?',
  open: "SELECT id FROM adventure_runs WHERE adv_id = ? AND user_id = ? AND test = ? AND state = 'on'",
  adv: 'SELECT id, owner_id, state, live_ver, draft_ver FROM adventures WHERE id = ?',
  ver: 'SELECT def, hash FROM adventure_vers WHERE adv_id = ? AND ver = ?',
  end: "UPDATE adventure_runs SET state = ?, ended = ?, open_node = NULL, open_nonce = NULL WHERE id = ? AND state = 'on'",
  budget: 'SELECT n, ms FROM adventure_budget WHERE day = ? AND user_id = ?',
  budgetAdd: 'INSERT INTO adventure_budget (day, user_id, n, ms) VALUES (?, ?, 1, 0) ON CONFLICT (day, user_id) DO UPDATE SET n = n + 1',
  budgetMs: 'UPDATE adventure_budget SET ms = ms + ? WHERE day = ? AND user_id = ?',
  budgetBack: 'UPDATE adventure_budget SET n = max(0, n - 1) WHERE day = ? AND user_id = ?',
  budgetOld: 'DELETE FROM adventure_budget WHERE day < ?',
  logSeen: 'SELECT 1 FROM solo_logs WHERE h IN (?, ?) LIMIT 1',
  advLogSeen: 'SELECT 1 FROM adventure_logs WHERE h = ? AND at > ?',
  logPut: 'INSERT OR REPLACE INTO adventure_logs (h, user_id, at) VALUES (?, ?, ?)',
  logBack: 'DELETE FROM adventure_logs WHERE user_id = ? AND at = ?',
  /* (a few at a time by age: an index search, safe to run any number of times) */
  logOld: 'DELETE FROM adventure_logs WHERE h IN (SELECT h FROM adventure_logs WHERE at < ? LIMIT ?)',
  boardBest: 'SELECT ticks FROM adventure_best WHERE adv_id = ? AND ver = ? AND held = 0 ORDER BY ticks, hearts DESC, at LIMIT 1',
  best: 'SELECT ticks, hearts, route, at, held FROM adventure_best WHERE adv_id = ? AND ver = ? AND user_id = ?',
  /* a better time, or the same with more hearts; a held run never takes the place of a row on the board */
  bestPut: `INSERT INTO adventure_best (adv_id, ver, user_id, ticks, hearts, route, at, held) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (adv_id, ver, user_id) DO UPDATE SET ticks = excluded.ticks, hearts = excluded.hearts, route = excluded.route, at = excluded.at, held = excluded.held
    WHERE (excluded.held = 0 OR adventure_best.held = 1) AND (excluded.ticks < adventure_best.ticks OR (excluded.ticks = adventure_best.ticks AND excluded.hearts > adventure_best.hearts) OR (adventure_best.held = 1 AND excluded.held = 0))`,
  heldPut: `INSERT INTO adventure_held (adv_id, ver, user_id, ticks, hearts, route, flags, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (adv_id, ver, user_id) DO UPDATE SET ticks = excluded.ticks, hearts = excluded.hearts, route = excluded.route, flags = excluded.flags, at = excluded.at
    WHERE excluded.ticks < adventure_held.ticks OR (excluded.ticks = adventure_held.ticks AND excluded.hearts > adventure_held.hearts)`,
  player: 'INSERT OR IGNORE INTO adventure_players (adv_id, user_id, cleared) VALUES (?, ?, 0)',
  playerWon: 'UPDATE adventure_players SET cleared = 1 WHERE adv_id = ? AND user_id = ? AND cleared = 0',
  cleared: 'SELECT cleared FROM adventure_players WHERE adv_id = ? AND user_id = ?',
  sweepOpen: "UPDATE adventure_runs SET state = 'ended', ended = ?, open_node = NULL, open_nonce = NULL WHERE id IN (SELECT id FROM adventure_runs WHERE state = 'on' AND started < ? LIMIT ?)",
  sweepDone: "DELETE FROM adventure_runs WHERE id IN (SELECT id FROM adventure_runs INDEXED BY adv_run_plain WHERE state = ? AND flags = '' AND ended < ? LIMIT ?)",
  sweepHeld: 'DELETE FROM adventure_runs WHERE id IN (SELECT id FROM adventure_runs INDEXED BY adv_run_end WHERE state = ? AND ended < ? LIMIT ?)',
  playerWeek: 'UPDATE adventure_players SET wk = ? WHERE adv_id = ? AND user_id = ? AND wk != ?',
} as const;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const no = (status: number, c: ServerCode, p?: LineParams, extra: Record<string, unknown> = {}) => {
  const e = errLine(c, p);
  return json(status, { error: e.msg, c: e.c, ...(e.p ? { p: e.p } : {}), ...extra });
};
const parseRoute = (s: string) => (s ? s.split(',').map(Number) : []);
const parseDef = (s: string): AdventureDef | null => {
  try {
    return readDef(JSON.parse(s));
  } catch {
    return null;
  }
};
const addFlags = (have: string, add: readonly string[]) => [...new Set([...(have ? have.split(',') : []), ...add])].sort().join(',');
const dayOf = (now: number) => Math.floor(now / 86_400_000);

/* the network's replays this hour (counted after a replay finishes; one World, so exact while it runs) */
const netRuns = new Map<string, { n: number; reset: number }>();
const netFull = (k: string, now: number) => {
  const h = netRuns.get(k);
  return !!h && h.reset > now && h.n >= RUN_LIMITS.netHour;
};
function netCount(k: string, now: number) {
  if (netRuns.size > 5000) for (const [x, h] of netRuns) if (h.reset <= now) netRuns.delete(x);
  const h = netRuns.get(k);
  if (!h || h.reset <= now) netRuns.set(k, { n: 1, reset: now + 3600_000 });
  else h.n++;
}

/* every network's adventure replays: ms this minute and how many run now (one World, so exact while it runs) */
const replays = { start: 0, ms: 0 };
const live = new Map<number, { user: number; at: number }>();
let liveSeq = 0;
function liveNow(user: number): { all: number; mine: number } {
  const old = Date.now() - CHECK_STALE_MS;
  let mine = 0;
  for (const [k, x] of live) {
    if (x.at < old) live.delete(k);
    else if (x.user === user) mine++;
  }
  return { all: live.size, mine };
}
/* seconds to wait before this account's next replay, or 0 */
function replaysFull(now: number, user: number): number {
  if (now - replays.start >= 60_000 || now < replays.start) {
    replays.start = now;
    replays.ms = 0;
  }
  const l = liveNow(user);
  if (l.mine >= RUN_LIMITS.liveEach) return 1;
  if (replays.ms < RUN_LIMITS.replayMinMs && l.all < RUN_LIMITS.replayLive) return 0;
  return Math.max(1, Math.ceil((replays.start + 60_000 - now) / 1000));
}

/* ---------- the row and the page's view of it ---------- */

const nowOf = (r: RunRow): RunNow => ({ state: r.state, hearts: r.hearts, route: parseRoute(r.route), ticks: r.ticks, tried: parseRoute(r.tried) });
function runView(r: RunRow, def: AdventureDef | null) {
  const route = parseRoute(r.route);
  const on = r.state === 'on';
  return {
    id: r.id, adventure: advRef(r.adv_id), ver: r.ver, test: r.test === 1, state: r.state, hearts: r.hearts, max: def?.hearts ?? null,
    route, ticks: r.ticks, tries: r.tries, started: r.started, ends: r.started + ADV_RUN.keepMs,
    open: on && def ? openNodes(def, route) : [],
    ...(on && r.open_node !== null ? { trying: r.open_node, checking: (r.open_nonce ?? '').startsWith(CHECKING) } : {}),
    ...(r.state === 'won' ? { held: r.flags !== '' } : {}),
  };
}
/* the open run an account has on an adventure (a test run with `test`), for the adventure's page (adventures.ts view) */
export function openRunOf(sql: Sql, advId: number, userId: number, now: number, test = false) {
  const id = sql.get<{ id: number }>(RUN_SQL.open, advId, userId, test ? 1 : 0)?.id;
  const r = id === undefined ? undefined : sql.get<RunRow>(RUN_SQL.run, id);
  if (!r || r.started + ADV_RUN.keepMs <= now) return null;
  const v = sql.get<{ def: string }>(RUN_SQL.ver, r.adv_id, r.ver);
  return runView(r, v ? parseDef(v.def) : null);
}

/* ---------- the transitions (each synchronous: called inside atomic) ---------- */

/* the run ended (won or lost: the adventure's counts, the board, a test run's clear) */
function finish(ctx: RunCtx, r: RunRow, next: RunNow, flags: string, now: number) {
  const sql = ctx.db.sql;
  if (next.state !== 'won' && next.state !== 'lost') return;
  if (r.test) {
    /* the maker's test run: only the clear stamp, only on the exact graph it played (adventureSchema.ts) */
    if (next.state === 'won') stampTestClear(sql, r.adv_id, r.ver, r.hash, { ticks: next.ticks, hearts: next.hearts, at: now });
    return;
  }
  sql.run('UPDATE adventures SET finishes = finishes + 1, clears = clears + ? WHERE id = ?', next.state === 'won' ? 1 : 0, r.adv_id);
  if (next.state !== 'won') return;
  /* (accounts that cleared, for the clear rate: once an account) */
  if (sql.run(RUN_SQL.playerWon, r.adv_id, r.user_id).changes === 1) sql.run('UPDATE adventures SET winners = winners + 1 WHERE id = ?', r.adv_id);
  const best = sql.get<{ ticks: number }>(RUN_SQL.boardBest, r.adv_id, r.ver);
  const all = best && next.ticks < best.ticks * MARGIN ? addFlags(flags, ['margin']) : flags;
  if (all !== flags) sql.run('UPDATE adventure_runs SET flags = ? WHERE id = ?', all, r.id);
  sql.run(RUN_SQL.bestPut, r.adv_id, r.ver, r.user_id, next.ticks, next.hearts, next.route.join(','), now, all ? 1 : 0);
  if (all) sql.run(RUN_SQL.heldPut, r.adv_id, r.ver, r.user_id, next.ticks, next.hearts, next.route.join(','), all, now);
}

/* A try ends: the run row moves on by stepRun, written only while it still holds `nonce` as its open try (the exact
   value: 'checking:<n>' for a replayed one). Returns the new row, or null when the row moved on meanwhile. */
function applyTry(ctx: RunCtx, r: RunRow, def: AdventureDef, end: TryEnd, nonce: string, add: readonly string[], now: number): { row: RunRow; step: ReturnType<typeof stepRun> } | null {
  const sql = ctx.db.sql;
  const node = r.open_node!;
  const step = stepRun(def, nowOf(r), node, end);
  const n = step.run;
  const flags = addFlags(r.flags, add);
  const ended = n.state === 'on' ? null : now;
  const c = sql.run(
    "UPDATE adventure_runs SET state = ?, hearts = ?, route = ?, at_node = ?, ticks = ?, tried = ?, flags = ?, open_node = NULL, open_nonce = NULL, open_at = NULL, open_seen = NULL, open_key = NULL, open_check = NULL, open_backs = 0, ended = ? WHERE id = ? AND state = 'on' AND open_nonce = ?",
    n.state, n.hearts, n.route.join(','), n.route.length ? n.route[n.route.length - 1] : null, n.ticks, n.tried.join(','), flags, ended, r.id, nonce,
  ).changes;
  if (c !== 1) return null;
  finish(ctx, r, n, flags, now);
  return { row: sql.get<RunRow>(RUN_SQL.run, r.id)!, step };
}

function closeOpenFlat(ctx: RunCtx, r: RunRow, def: AdventureDef, now: number) {
  if (r.open_node === null || r.open_nonce === null) return { row: r, step: null };
  const wall = now - (r.open_at ?? now);
  const got = applyTry(ctx, r, def, { kind: 'flat', ticks: wallTicks(wall) }, r.open_nonce, [], now);
  return got ?? { row: ctx.db.sql.get<RunRow>(RUN_SQL.run, r.id)!, step: null };
}

/* the open runs past their 7 days end and finished rows and log keys past their keep go: a few hundred a call, each an
   index search (adv_run_age, adv_run_end, adv_logs_at); safe to run any number of times */
function sweepRuns(sql: Sql, now = Date.now()): { ended: number; dropped: number } {
  if (!adventuresReady(sql)) return { ended: 0, dropped: 0 };
  const ended = sql.run(RUN_SQL.sweepOpen, now, now - ADV_RUN.keepMs, SWEEP_MAX).changes;
  let dropped = 0;
  for (const st of ['won', 'lost', 'ended']) {
    dropped += sql.run(RUN_SQL.sweepDone, st, now - FINISHED_KEEP_MS, SWEEP_MAX).changes;
    dropped += sql.run(RUN_SQL.sweepHeld, st, now - HELD_KEEP_MS, SWEEP_MAX).changes;
  }
  sql.run(RUN_SQL.budgetOld, dayOf(now) - 2);
  dropped += sql.run(RUN_SQL.logOld, now - ADV_LOG_KEEP_MS, SWEEP_MAX).changes;
  return { ended, dropped };
}

/* ---------- the route ---------- */

export const isRunPath = (p: string) => p.startsWith('/api/adventures/run/') || /^\/api\/adventures\/a\d+\/run$/.test(p);

export async function adventureRunsRoute(ctx: RunCtx, req: Request, path: string): Promise<Response | null> {
  if (!isRunPath(path)) return null;
  if (!adventureOn()) return json(404, { error: 'Not found.' });
  const sql = ctx.db.sql;
  if (!adventuresReady(sql)) return json(404, { error: 'Not found.' });
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
  /* (the token key, solo_logs and solo_runs: soloRuns.ts) */
  soloSchema(sql);
  const user = ctx.user;
  /* (guests: their runs stay in the tab, never recorded) */
  if (!user) return no(401, 'adventure.signIn');
  const now = ctx.now ?? Date.now();
  const net = ctx.ip ? networkOf(ctx.ip) : '';
  /* every body capped before it is read: a try's log at most SOLO_MAX_BODY, the others small */
  const sendPath = /\/(done|left)$/.test(path);
  const max = sendPath ? SOLO_MAX_BODY : 2_000;
  if (Number(req.headers.get('content-length') ?? 0) > max) return no(413, 'adventure.big');
  let body: Record<string, unknown> = {};
  try {
    const text = await readCapped(req, max, () => new Error('big'));
    const b = text ? (JSON.parse(text) as unknown) : {};
    if (!b || typeof b !== 'object' || Array.isArray(b)) return json(400, { error: 'Bad request.' });
    body = b as Record<string, unknown>;
  } catch (e) {
    return (e as Error)?.message === 'big' ? no(413, 'adventure.big') : json(400, { error: 'Bad request.' });
  }

  const start = /^\/api\/adventures\/a([1-9]\d{0,14})\/run$/.exec(path);
  if (start) return startRun(ctx, user, Number(start[1]), body.test === true, net, now);
  const m = /^\/api\/adventures\/run\/([1-9]\d{0,15})\/(try|done|left|end)$/.exec(path);
  if (!m) return no(404, 'adventure.runNone');
  const rid = Number(m[1]);
  /* (the row read again after every await below: a request between them may have moved it) */
  const first = loadMine(ctx, rid, user, now);
  if (first instanceof Response) return first;
  if (m[2] === 'end') return atomic(sql, () => {
    const r = loadMine(ctx, rid, user, now);
    if (r instanceof Response) return r;
    if (r.state === 'on') sql.run(RUN_SQL.end, 'ended', now, r.id);
    return json(200, { run: runView(sql.get<RunRow>(RUN_SQL.run, r.id)!, verDef(sql, r)) });
  });
  if (m[2] === 'try') return tryToken(ctx, user, rid, body.node, now);
  return send(ctx, user, rid, body, m[2] === 'left', net, now);
}

const verDef = (sql: Sql, r: RunRow) => {
  const v = sql.get<{ def: string }>(RUN_SQL.ver, r.adv_id, r.ver);
  return v ? parseDef(v.def) : null;
};

/* the caller's run, ended first when its adventure can't be played on any more (closed, down, deleted, a test run's
   draft replaced or no longer its maker's) or its 7 days are over */
function loadMine(ctx: RunCtx, rid: number, user: UserRow, now: number): RunRow | Response {
  const sql = ctx.db.sql;
  const r = sql.get<RunRow>(RUN_SQL.run, rid);
  if (!r || r.user_id !== user.id) return no(404, 'adventure.runNone');
  if (r.state !== 'on') return r;
  if (r.open_nonce?.startsWith(CHECKING) && (r.open_check ?? 0) < now - CHECK_STALE_MS) {
    const back = r.open_nonce.slice(CHECKING.length);
    if (sql.run('UPDATE adventure_runs SET open_nonce = ?, open_check = NULL, open_backs = open_backs + 1 WHERE id = ? AND open_nonce = ?', back, r.id, r.open_nonce).changes === 1) {
      if (r.open_check !== null) sql.run(RUN_SQL.logBack, r.user_id, r.open_check);
      r.open_nonce = back;
      r.open_check = null;
      r.open_backs++;
    }
  }
  const a = sql.get<AdvRow>(RUN_SQL.adv, r.adv_id);
  const why = !a ? 'gone' : r.started + ADV_RUN.keepMs <= now ? 'old' : r.test ? (a.owner_id !== user.id || a.draft_ver !== r.ver || a.state === 'down' || a.state === 'gone' ? 'draft' : null) : a.state !== 'live' || (a.live_ver === r.ver && !keepLiveTrue(ctx, a)) ? 'closed' : null;
  if (why) {
    sql.run(RUN_SQL.end, 'ended', now, r.id);
    return sql.get<RunRow>(RUN_SQL.run, rid)!;
  }
  return r;
}

async function startRun(ctx: RunCtx, user: UserRow, advId: number, test: boolean, net: string, now: number): Promise<Response> {
  const sql = ctx.db.sql;
  if (limited(`advrun:${user.id}`, RUN_LIMITS.startHour, limit('adventureRuns.advrun.ms')) || (net && limited(`advrun-net:${net}`, RUN_LIMITS.startNetHour, limit('adventureRuns.advrun-net.ms')))) return no(429, 'adventure.slow');
  const a = sql.get<AdvRow>(RUN_SQL.adv, advId);
  if (!a || a.state === 'gone' || ((a.state === 'draft' || a.state === 'down') && a.owner_id !== user.id)) return no(404, 'adventure.none');
  let ver: number;
  if (test) {
    if (a.owner_id !== user.id) return no(403, 'adventure.notYours');
    if (a.state === 'down') return no(403, 'adventure.down');
    if (a.draft_ver === null) return no(400, 'adventure.noDraft');
    ver = a.draft_ver;
  } else {
    if (a.state !== 'live' || a.live_ver === null || !keepLiveTrue(ctx, a, true)) return no(410, 'adventure.closed');
    ver = a.live_ver;
  }
  const v = sql.get<{ def: string; hash: string }>(RUN_SQL.ver, advId, ver);
  const def = v ? parseDef(v.def) : null;
  if (!v || !def) return no(404, 'adventure.none');
  if (test && brokenNode(ctx, def, a.owner_id)) return no(400, 'adventure.courseOff');
  if (Math.random() < 0.02) sweepRuns(sql, now);
  return atomic(sql, () => {
    /* one open run an adventure an account (adv_run_one): the open one back, ended first if it can't go on */
    const openId = sql.get<{ id: number }>(RUN_SQL.open, advId, user.id, test ? 1 : 0)?.id;
    if (openId !== undefined) {
      const r = loadMine(ctx, openId, user, now);
      if (r instanceof Response) return r;
      if (r.state === 'on') return json(200, { run: runView(r, verDef(sql, r)), resumed: true });
    }
    const id = sql.run(
      "INSERT INTO adventure_runs (id, adv_id, ver, hash, user_id, test, state, hearts, route, ticks, tries, flags, tried, started) VALUES (?, ?, ?, ?, ?, ?, 'on', ?, '', 0, 0, '', '', ?)",
      nextId(sql, 'adventure_runs'), advId, ver, v.hash, user.id, test ? 1 : 0, def.hearts, now,
    ).lastId;
    if (!test) {
      const fresh = sql.run(RUN_SQL.player, advId, user.id).changes;
      /* (wk_starts, which Popular sorts by: accounts that started it this week, each once, however many runs) */
      const wk = weekKey(now);
      const week = sql.run(RUN_SQL.playerWeek, wk, advId, user.id, wk).changes;
      sql.run('UPDATE adventures SET starts = starts + 1, players = players + ?, wk_starts = CASE WHEN wk = ? THEN wk_starts + ? ELSE ? END, wk = ? WHERE id = ?', fresh, wk, week, week, wk, advId);
    }
    return json(200, { run: runView(sql.get<RunRow>(RUN_SQL.run, id)!, def) });
  });
}

/* the stage a run's node plays, or null (the node isn't in the version, or its course can't be played now) */
function stageOf(ctx: RunCtx, r: RunRow, def: AdventureDef, n: number): MapDef | null {
  const node = def.nodes.find((x) => x.n === n);
  const a = node ? ctx.db.sql.get<AdvRow>(RUN_SQL.adv, r.adv_id) : undefined;
  return node && a ? stageDef(ctx, node.map, node.v, a.owner_id) : null;
}

async function tryToken(ctx: RunCtx, user: UserRow, rid: number, rawNode: unknown, now: number): Promise<Response> {
  const sql = ctx.db.sql;
  if (limited(`advtry:${user.id}`, RUN_LIMITS.tryHour, limit('adventureRuns.advtry.ms'))) return no(429, 'adventure.slow');
  const node = typeof rawNode === 'number' && Number.isInteger(rawNode) && rawNode >= 0 && rawNode <= 99 ? rawNode : -1;
  const r0 = loadMine(ctx, rid, user, now);
  if (r0 instanceof Response) return r0;
  const def = verDef(sql, r0);
  if (r0.state !== 'on' || !def) return no(409, 'adventure.runOver', undefined, { run: runView(r0, def) });
  if (!openNodes(def, parseRoute(r0.route)).includes(node)) return no(409, 'adventure.notOpen', undefined, { run: runView(r0, def) });
  const stage = stageOf(ctx, r0, def, node);
  if (!stage) {
    sql.run(RUN_SQL.end, 'ended', now, r0.id);
    return no(410, 'adventure.courseOff', undefined, { run: runView(sql.get<RunRow>(RUN_SQL.run, rid)!, def) });
  }
  /* (signed before the row is read again: nothing awaits between that read and the writes) */
  const token = await makeToken(sql, { user: user.id, map: `a:${rid}:${node}`, hash: mapHash(stage), at: now });
  const p = token.split('.');
  const seed = Number(p[4]), nonce = p[5];
  return atomic(sql, () => {
    let r = loadMine(ctx, rid, user, now);
    if (r instanceof Response) return r;
    if (r.state !== 'on') return no(409, 'adventure.runOver', undefined, { run: runView(r, def) });
    if ((r.open_nonce ?? '').startsWith(CHECKING)) return no(409, 'adventure.busy', undefined, { run: runView(r, def) });
    /* a try still open (another tab, a closed page): left with no log */
    let closed: unknown = null;
    if (r.open_node !== null) {
      const was = r.open_node;
      const c = closeOpenFlat(ctx, r, def, now);
      r = c.row;
      if (c.step) closed = { node: was, lost: c.step.lost };
      if (r.state !== 'on') return no(409, 'adventure.runOver', undefined, { run: runView(r, def), closed });
    }
    if (!openNodes(def, parseRoute(r.route)).includes(node)) return no(409, 'adventure.notOpen', undefined, { run: runView(r, def) });
    sql.run("UPDATE adventure_runs SET open_node = ?, open_nonce = ?, open_at = ?, open_seen = NULL, open_key = NULL, open_check = NULL, open_backs = 0, tries = tries + 1 WHERE id = ? AND state = 'on' AND open_node IS NULL", node, nonce, now, rid);
    const row = sql.get<RunRow>(RUN_SQL.run, rid)!;
    return json(200, { token, seed, t0: now, hash: mapHash(stage), map: `a:${rid}:${node}`, stage: `/api/adventures/${advRef(r.adv_id)}/v/${r.ver}/stage/${node}`, run: runView(row, def), ...(closed ? { closed } : {}) });
  });
}

/* done and left */
async function send(ctx: RunCtx, user: UserRow, rid: number, body: Record<string, unknown>, left: boolean, net: string, now: number): Promise<Response> {
  const sql = ctx.db.sql;
  if (limited(`advsend:${user.id}`, RUN_LIMITS.sendHour, limit('adventureRuns.advsend.ms'))) return no(429, 'adventure.slow');
  const r0 = loadMine(ctx, rid, user, now);
  if (r0 instanceof Response) return r0;
  const def = verDef(sql, r0);
  if (r0.state !== 'on' || !def) return no(409, 'adventure.runOver', undefined, { run: runView(r0, def) });
  const want = (tok: { map: string; nonce: string }) => r0.open_node !== null && tok.map === `a:${rid}:${r0.open_node}`;
  /* a left with no log: the token alone, then flat */
  if (left && body.log === undefined) {
    const tok = await readToken(sql, body.token);
    if (!tok || tok.user !== user.id || !want(tok)) return no(403, 'adventure.tryAgain', undefined, { run: runView(r0, def) });
    return atomic(sql, () => {
      const r = loadMine(ctx, rid, user, now);
      if (r instanceof Response) return r;
      if (r.state !== 'on' || r.open_nonce !== tok.nonce) return tryGone(r, def, tok.nonce);
      const stage = r.open_node === null ? null : stageOf(ctx, r, def, r.open_node);
      if (stage && mapHash(stage) !== tok.hash) {
        sql.run('UPDATE adventure_runs SET open_node = NULL, open_nonce = NULL, open_at = NULL, open_seen = NULL, open_key = NULL, open_check = NULL, open_backs = 0 WHERE id = ? AND open_nonce = ?', r.id, tok.nonce);
        return json(200, { run: runView(sql.get<RunRow>(RUN_SQL.run, rid)!, def), try: null, changed: true });
      }
      const got = closeOpenFlat(ctx, r, def, now);
      return json(200, { run: runView(got.row, def), try: got.step ? { lost: got.step.lost, back: 0, flat: true } : null });
    });
  }
  const read = await readSoloSubmit(sql, user.id, body, (tok, s) => tok.map === s.map && want(tok), left);
  if ('error' in read) return no(read.status, read.code === 'hash' ? 'adventure.tryAgain' : read.status === 400 ? 'adventure.badTry' : 'adventure.tryAgain', undefined, { code: read.code });
  const { s, tok, ev, logKey, normKey } = read;
  const day = dayOf(now);
  /* --- from here to the replay nothing waits: two sends of one try never both pass --- */
  const pre = atomic(sql, (): Response | { stage: MapDef; stageHash: string; el: number; covered: boolean } => {
    const r = loadMine(ctx, rid, user, now);
    if (r instanceof Response) return r;
    if (r.state !== 'on' || r.open_nonce !== tok.nonce || r.open_node === null || r.open_at === null) return tryGone(r, def, tok.nonce);
    const stage = stageOf(ctx, r, def, r.open_node);
    const stageHash = stage ? mapHash(stage) : '';
    if (!stage) {
      sql.run(RUN_SQL.end, 'ended', now, r.id);
      return no(410, 'adventure.courseOff', undefined, { run: runView(sql.get<RunRow>(RUN_SQL.run, rid)!, def) });
    }
    /* (the course changed under the try, a built-in after a server update: the try closes and costs nothing) */
    if (stageHash !== tok.hash) {
      sql.run('UPDATE adventure_runs SET open_node = NULL, open_nonce = NULL, open_at = NULL, open_seen = NULL, open_key = NULL, open_check = NULL, open_backs = 0 WHERE id = ? AND open_nonce = ?', r.id, tok.nonce);
      return no(409, 'adventure.tryAgain', undefined, { code: 'hash', run: runView(sql.get<RunRow>(RUN_SQL.run, rid)!, def) });
    }
    const sentKey = `${logKey}:${s.ticks}:${s.done ?? 0}`;
    const arrived = r.open_key === sentKey && r.open_seen !== null ? r.open_seen : now;
    const el = arrived - r.open_at, sessMs = (s.ticks * 1000) / 60;
    if (el > TOKEN_MAX_MS) return no(403, 'adventure.tryAgain', undefined, { code: 'expired' });
    if (el < sessMs - TOKEN_LATE_MS || s.pauseMs > el + TOKEN_LATE_MS) return no(403, 'adventure.tryAgain', undefined, { code: 'young' });
    const covered = logCovers(s.ticks, el);
    /* a finished try's log is once only, on any account and map (a recording or another's run is not a new try) */
    if (!left && (sql.get(RUN_SQL.logSeen, logKey, normKey) || sql.get(RUN_SQL.advLogSeen, normKey, now - ADV_LOG_KEEP_MS))) return no(409, 'adventure.sent');
    const b = sql.get<{ n: number; ms: number }>(RUN_SQL.budget, day, user.id) ?? { n: 0, ms: 0 };
    if (b.n >= RUN_LIMITS.day || b.ms >= RUN_LIMITS.dayMs) return no(429, 'adventure.checks');
    if (net && netFull(net, now)) return no(429, 'adventure.slow');
    const wait = replaysFull(now, user.id);
    if (wait) {
      sql.run("UPDATE adventure_runs SET open_key = ?, open_seen = ? WHERE id = ? AND state = 'on' AND open_nonce = ?", sentKey, arrived, r.id, tok.nonce);
      return no(503, 'adventure.checker', undefined, { code: 'full', retry: wait });
    }
    const c = sql.run("UPDATE adventure_runs SET open_nonce = ?, open_key = ?, open_seen = ?, open_check = ? WHERE id = ? AND state = 'on' AND open_nonce = ?", CHECKING + tok.nonce, sentKey, arrived, now, r.id, tok.nonce).changes;
    if (c !== 1) return tryGone(r, def, tok.nonce);
    sql.run(RUN_SQL.budgetAdd, day, user.id);
    if (!left) {
      sql.run(RUN_SQL.logPut, normKey, user.id, now);
      sql.run(RUN_SQL.logOld, now - ADV_LOG_KEEP_MS, LOG_TRIM);
    }
    return { stage, stageHash, el, covered };
  });
  if (pre instanceof Response) return pre;
  const { stage, stageHash, el, covered } = pre;
  const checking = CHECKING + tok.nonce;
  const t1 = Date.now();
  const slot = ++liveSeq;
  live.set(slot, { user: user.id, at: t1 });
  let v: SoloVerdict;
  try {
    v = checked(await ctx.verify(stage, replayOf(s, tok), left ? { partial: true } : undefined).catch((e): SoloVerdict => ({ ok: false, code: 'engine', why: String((e as Error)?.message ?? e).slice(0, 120), ms: 0 })), left);
  } finally {
    live.delete(slot);
  }
  const spent = Math.max(1, Date.now() - t1);
  replays.ms += Math.max(1, v.ms || spent);
  /* a left's time: its log or its whole wall clock less the slack, whichever is more (leaving never lowers a run's time;
     not capped like a flat close: el is at most TOKEN_MAX_MS) */
  const leftTicks = (logTicks: number) => Math.max(logTicks, Math.ceil((Math.max(0, el - ADV_RUN.coverSlackMs) * TICK_HZ) / 1000));
  return atomic(sql, () => {
    const got0 = loadMine(ctx, rid, user, now);
    if (got0 instanceof Response) return got0;
    const r = got0;
    const mine = r.state === 'on' && r.open_nonce === checking;
    if (!v.ok && SERVER_FAULTS.has(v.code)) {
      /* the server's own fault: the count back; the try back (its log key too, its arrival kept for a resend of these
         bytes), at most RUN_LIMITS.backs times, then it ends as a left with nothing proven (1 heart, its wall clock) */
      sql.run(RUN_SQL.budgetBack, day, user.id);
      if (!mine) return no(409, 'adventure.runOver', undefined, { run: runView(r, def) });
      if (!left) sql.run(RUN_SQL.logBack, user.id, now);
      if (r.open_backs >= RUN_LIMITS.backs) {
        const got = applyTry(ctx, r, def, { kind: 'left', pops: 0, restarts: 0, ticks: leftTicks(0) }, checking, ['checker'], now)!;
        return no(409, 'adventure.tryAgain', undefined, { code: 'checker', run: runView(got.row, def), try: { node: r.open_node, ticks: leftTicks(0), pops: 0, restarts: 0, lost: got.step.lost, back: 0, clean: false, cleared: false } });
      }
      sql.run("UPDATE adventure_runs SET open_nonce = ?, open_check = NULL, open_backs = open_backs + 1 WHERE id = ? AND state = 'on' AND open_nonce = ?", tok.nonce, rid, checking);
      return no(503, 'adventure.checker', undefined, { code: v.code });
    }
    sql.run(RUN_SQL.budgetMs, spent, day, user.id);
    if (net) netCount(net, now);
    /* (ended or moved on while the replay ran: nothing lands) */
    if (!mine) return no(409, 'adventure.runOver', undefined, { run: runView(r, def) });
    if (!v.ok && v.code === 'build') {
      const got = applyTry(ctx, r, def, { kind: 'left', pops: 0, restarts: 0, ticks: leftTicks(0) }, checking, ['build'], now)!;
      return no(422, 'adventure.badTry', undefined, { code: 'build', run: runView(got.row, def), try: { node: r.open_node, ticks: leftTicks(0), pops: 0, restarts: 0, lost: got.step.lost, back: 0, clean: false, cleared: false } });
    }
    if (!v.ok) {
      /* refused by the replay: the try is spent as flat, and the run is held */
      const got = applyTry(ctx, r, def, { kind: 'flat', ticks: wallTicks(el) }, checking, ['bad'], now)!;
      return no(422, 'adventure.badTry', undefined, { code: v.code, run: runView(got.row, def), try: { lost: got.step.lost, back: 0, flat: true } });
    }
    let end: TryEnd;
    const add: string[] = [];
    if (left) end = { kind: 'left', pops: v.pops, restarts: v.restarts, ticks: leftTicks(v.ticks) };
    else {
      const time = v.done + Math.max(0, v.start - Math.max(0, v.first));
      end = { kind: 'done', pops: v.pops, restarts: v.restarts, ticks: time, covered };
      /* (input flags only: time the log doesn't cover is not proof of anything, so no 'slow' or 'cover': decision B) */
      add.push(...soloFlags(ev, v.start, v.done, s.runPauses ?? s.pauses, s.pauses === 0 ? s.pauseMs : 0));
      const tas = tasHold(stage, sql);
      if (tas && time <= tas.ticks) add.push(tas.flag);
      const node = def.nodes.find((x) => x.n === r.open_node);
      if (node && copyOf(sql, node.map, stageHash, user.id, v.ghost, v.done)) add.push('copy');
    }
    const got = applyTry(ctx, r, def, end, checking, add, now);
    if (!got) return no(409, 'adventure.runOver', undefined, { run: runView(sql.get<RunRow>(RUN_SQL.run, rid)!, def) });
    const st = got.step;
    return json(200, { run: runView(got.row, def), try: { node: r.open_node, ticks: end.ticks, pops: v.pops, restarts: v.restarts, lost: st.lost, back: st.back, clean: st.clean, cleared: st.cleared, covered: left ? undefined : covered } });
  });
}

const OLD_LEFT: ReadonlySet<string> = new Set(['finish', 'tick', 'time']);
const nat = (x: unknown) => typeof x === 'number' && Number.isInteger(x) && x >= 0;
function checked(v: SoloVerdict, left: boolean): SoloVerdict {
  const old = (why: string): SoloVerdict => ({ ok: false, code: 'engine', why, ms: v.ms || 0 });
  if (!v.ok) return left && OLD_LEFT.has(v.code) ? old('The checker is older than this server (no partial replay).') : v;
  if (!nat(v.pops) || !nat(v.restarts) || !(typeof v.first === 'number' && Number.isInteger(v.first) && v.first >= -1) || !nat(v.ticks) || !nat(v.done) || !Number.isInteger(v.start)) return old('The checker is older than this server (no counts).');
  return v;
}

/* the try this token names is not the open one any more */
function tryGone(r: RunRow, def: AdventureDef, nonce: string): Response {
  if (r.state !== 'on') return no(409, 'adventure.runOver', undefined, { run: runView(r, def) });
  if (r.open_nonce === CHECKING + nonce) return no(409, 'adventure.busy', undefined, { run: runView(r, def) });
  return no(403, 'adventure.tryAgain', undefined, { code: 'used', run: runView(r, def) });
}

