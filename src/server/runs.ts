/* Run records on home base (shared/runs.ts): each player's best time per map, all time (with its ghost) and per week,
 the world record, and the bell when someone takes yours.

 Saved only from a room's own timing (saveRun, called from World's /__internal/run or the Node host's services.run):
 there is no route a browser can send a time to. saveRun checks the run again: the map must be one with records and
 the same version the room played (mapHash), the time must be possible for the map (not under the straight-line
 floor, nor under half the solver's TAS time) and the ghost must be a path a ball could roll in that time.

 Boards are per map version: a row keeps the hash of the map it was set on, and boards show only rows on the current
 version, so an edited map starts fresh (its old rows stay, and come back if the edit is undone).

 The Race mode (or any mode with a finish) records the same way: its room calls runTrack.finishRun(room, player), which
 sends a RunPayload here. Routes (GET, anyone):
   /api/runs/map/<id>[?ghosts=1]          the board (shared/runs.ts RunBoard)
   /api/runs/map/<id>/list?period=&size=&page=   every time on it, 25 a page → { rows, total, page, pages, per }
   /api/runs/ghost/<id>/<account name>    one player's best run on a map, with its ghost
   /api/runs/user/<account name>          the world records a player holds (team ones with partners)
   /api/runs/today                        the Today hub: course, Gauntlet, race track and arena with their boards
   /api/runs/daily                        today's course id and its board
 And DELETE /api/runs/map/<id>: the map's maker (or an admin) clears its boards. Boards are per team size (?size=). */
import { goalBoxes, goalOn } from '../shared/goal';
import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { notify } from './notify';
import { DAILY_LIST_RULES, TAS_LIST_RULES, TEAM_ORDER, boardOf, foldRules, rulesFor, sameRules, tasOf, type TasTime } from '../shared/courseRules';
import { RUN_MAX_SPEED, RUN_MAX_TICKS, RUN_MIN_TICKS, SIZE_NAME, decodeGhost, fmtRunTime, ghostProblem, isCourseMap, mapHash, runSizes, weekKey, dayKey, type RunBoard, type RunPayload, type RunResult, type RunRow } from '../shared/runs';
import { DAILY, dailyId, gauntletId, isDailyId, isGauntletId, isRandomCourseId, DAILY_PREFIX } from '../shared/course';
import { arenaId, arenaGame, ARENA_GAME_NAME, trackId } from '../shared/dailyMaps';
import { raceBoard } from './raceRecords';
import { TICK_RATE } from '../shared/constants';
import { daysShown } from './profileDays';
import TAS_DATA from '../shared/maps/tas.json';
import { MAP_PIN_ON } from '../shared/mapPinLive';
import { pinnedDef } from './mapPins';
import { boardPage, pagedJson } from './boardPages';
import { PER, parsePage } from '../shared/paging';
import { decodeParam, badParam } from './decodeParam';

/* scripts/tas.ts: the solver's time per built-in map, for the map version it solved (hash), and its path; the row is
   rule set 6's, a later rule set's beside it as r<n> (shared/courseRules.ts tasOf) */
const TAS = TAS_DATA as unknown as Record<string, TasTime & Record<string, unknown>>;

const json = (status: number, body: unknown, maxAge = 0) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(maxAge ? { 'cache-control': `public, max-age=${maxAge}` } : { 'cache-control': 'no-store' }) } });

export function runsSchema(sql: Sql) {
  /* One row per map, period, team size and team: its best there. period: 'all' (with the ghosts) or a week, weekKey().
     team: the members' account ids sorted and joined with commas (solo: the runner's id); members: the same in the
     order they were seated. */
  sql.exec("CREATE TABLE IF NOT EXISTS run_times (map_id TEXT NOT NULL, period TEXT NOT NULL, size INTEGER NOT NULL, team TEXT NOT NULL, members TEXT NOT NULL, ticks INTEGER NOT NULL, at INTEGER NOT NULL, hash TEXT NOT NULL DEFAULT '', ghost TEXT, PRIMARY KEY (map_id, period, size, team))");
  sql.exec('CREATE INDEX IF NOT EXISTS run_times_board ON run_times(map_id, period, size, hash, ticks, at)');
  /* (verified solo runs, soloRuns.ts) solo: a run the page played and the server replayed; held: kept off the
     board's lists and records (a flagged or paused run, until staff release it); the runner's own best keeps it */
  for (const c of ['solo', 'held'])
    try {
      sql.exec(`ALTER TABLE run_times ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
    } catch {
      /* already there */
    }
}

/* rows a player is on (solo or a team member) */
const ON = "(',' || team || ',') LIKE ('%,' || ? || ',%')";

export function deleteRunsOf(sql: Sql, userId: number) {
  sql.run(`DELETE FROM run_times WHERE ${ON}`, String(userId));
}

/* the TAS time for a map as it is now: scripts/tas.ts's for built-in maps; a generated day's from the server's check
   (dailyGen.ts saves it in daily_maps), else the precomputed list. A day's or week's bot time found under another rule
   set than its runs are played under now (the day a rule-set change lands: its choice was saved before) is no TAS:
   no time shown, no "tas" hold, no floor from it (re-solving there is the day's whole check, not cheap) */
function tasFor(def: MapDef, sql?: Sql): { ticks: number; ghost?: string } | null {
  const h = mapHash(def);
  /* a built-in map's time found under the rule set its runs are played under now (rule set 6's row read at 9: none) */
  const t = tasOf(TAS[def.id], rulesFor(def));
  if (t && t.hash === h) return { ticks: t.ticks, ...(t.ghost ? { ghost: t.ghost } : {}) };
  if (sql && (isDailyId(def.id) || isGauntletId(def.id))) {
    try {
      /* (rules: the rule set the row's bot time was found under; a row from before the column, DAILY_LIST_RULES) */
      const c = sql.get<{ bot: number | null; hash: string; rules?: number | null }>('SELECT * FROM daily_maps WHERE id = ?', def.id);
      if (c?.bot && c.hash === h) return sameRules(c.rules ?? DAILY_LIST_RULES, rulesFor(def)) ? { ticks: c.bot } : null;
    } catch {
      /* no table yet */
    }
  }
  if (isDailyId(def.id)) {
    const d = DAILY[def.id.slice(DAILY_PREFIX.length)];
    if (d?.bot && d.hash === h && sameRules(DAILY_LIST_RULES, rulesFor(def))) return { ticks: d.bot };
  }
  return null;
}

export function tasHold(def: MapDef, sql?: Sql): { ticks: number; flag: 'tas' | 'tas6' } | null {
  const t = tasFor(def, sql);
  if (t) return { ticks: t.ticks, flag: 'tas' };
  const six = tasOf(TAS[def.id], TAS_LIST_RULES);
  return six && six.hash === mapHash(def) ? { ticks: six.ticks, flag: 'tas6' } : null;
}

/* a generated day's bot time from the server's check (daily_maps), for this version of the map */
function sqlBot(sql: Sql, def: MapDef): number | null {
  try {
    const c = sql.get<{ bot: number | null; hash: string }>('SELECT bot, hash FROM daily_maps WHERE id = ?', def.id);
    return c?.bot && c.hash === mapHash(def) ? c.bot : null;
  } catch {
    return null;
  }
}

/* how many instant moves (portals, swap pads, stairs, cannons, one-way trips) a ghost may show on this map */
function jumpsAllowed(def: MapDef) {
  const tiles = def.tiles.join('') + (def.layers ?? []).map((l) => l.tiles.join('')).join('');
  return def.portals?.length || def.oneWay?.length || /[p\-}{!;V]/.test(tiles) || def.objects?.length ? 200 : 0;
}

/* The fastest anything could finish: from the nearest spawn to the flag you grab and back home, in straight lines at
   RUN_MAX_SPEED. Maps that can move you at once (portals and the like) only get RUN_MIN_TICKS. */
function floorTicks(def: MapDef) {
  if (jumpsAllowed(def) || (def.mode as string) === 'race') return RUN_MIN_TICKS;
  const at = (c: string) => {
    const out: [number, number][] = [];
    def.tiles.forEach((r, y) => [...r].forEach((ch, x) => ch === c && out.push([x + 0.5, y + 0.5])));
    return out;
  };
  const d = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let best = Infinity;
  /* (Reach the goal, shared/goal.ts: from a spawn straight to the nearest goal box) */
  if (goalOn(def)) {
    for (const s of [...at('r'), ...at('b')]) for (const b of goalBoxes(def)) best = Math.min(best, Math.hypot(Math.max(b.x0 - s[0], 0, s[0] - b.x1), Math.max(b.y0 - s[1], 0, s[1] - b.y1)) - 1);
    return Number.isFinite(best) ? Math.max(RUN_MIN_TICKS, Math.floor((Math.max(0, best) / RUN_MAX_SPEED) * TICK_RATE)) : RUN_MIN_TICKS;
  }
  const teams: [string, string, string][] = def.mode === 'nf' ? [['r', 'Y', ']'], ['b', 'Y', '[']] : [['r', 'B', 'R'], ['b', 'R', 'B']];
  for (const [sp, grab, home] of teams) {
    for (const s of at(sp)) for (const g of at(grab)) for (const h of at(home)) best = Math.min(best, d(s, g) + d(g, h) - 1.5);
  }
  if (!Number.isFinite(best)) return RUN_MIN_TICKS;
  return Math.max(RUN_MIN_TICKS, Math.floor((best / RUN_MAX_SPEED) * TICK_RATE));
}

const nameOf = (u: UserRow | undefined) => (u ? u.display_name || u.name : 'Someone');

type Row = { team: string; members: string; ticks: number; at: number; hash: string; ghost?: string | null };
const membersOf = (r: Pick<Row, 'members'>) => r.members.split(',').map(Number);

function bestRow(sql: Sql, mapId: string, period: string, size: number, hash: string) {
  return sql.get<Row>(`SELECT team, members, ticks, at, hash FROM run_times WHERE map_id = ? AND period = ? AND size = ? AND hash = ? AND held = 0 ORDER BY ticks, at, ${TEAM_ORDER} LIMIT 1`, mapId, period, size, hash);
}

/* Saves a run a room timed. `mapFor` finds a map as anyone may open it (api.ts mapFor with no viewer). `o` (a verified
   solo run, soloRuns.ts): `solo` marks the row; `held` keeps it off the lists and records (never a record's bell). */
export function saveRun(db: Db, p: RunPayload & { gf?: number }, mapFor: (id: string) => MapDef | null, now = Date.now(), o: { solo?: boolean; held?: boolean } = {}): RunResult {
  const solo = o.solo ? 1 : 0, held = o.held ? 1 : 0;
  const sql = db.sql;
  if (!p || typeof p.mapId !== 'string' || !Array.isArray(p.members) || !p.members.length || p.members.length > 4 || !p.members.every((m) => Number.isInteger(m)) || new Set(p.members).size !== p.members.length || !Number.isInteger(p.ticks) || typeof p.ghost !== 'string' || typeof p.hash !== 'string') return { ok: false, error: 'bad run' };
  if (isRandomCourseId(p.mapId)) return { ok: false, error: 'random courses are unranked' };
  /* a daily course counts on its own day (and the day after, for a run that crossed midnight); the Gauntlet its week */
  if (isDailyId(p.mapId) && p.mapId !== dailyId(now) && p.mapId !== dailyId(now - 864e5)) return { ok: false, error: 'that daily course is over' };
  if (isGauntletId(p.mapId) && p.mapId !== gauntletId(now) && p.mapId !== gauntletId(now - 864e5)) return { ok: false, error: 'that Gauntlet is over' };
  let def = mapFor(p.mapId);
  /* a map in the rotation: public games play its pinned version (mapPins.ts), which may not be its newest save */
  if (def && MAP_PIN_ON && mapHash(def) !== p.hash) {
    const pinned = pinnedDef(db, p.mapId);
    if (pinned && mapHash(pinned) === p.hash) def = pinned;
  }
  if (!def || !isCourseMap(def)) return { ok: false, error: 'no records on this map' };
  const size = p.members.length;
  if (!runSizes(def).includes(size)) return { ok: false, error: `no ${SIZE_NAME[size].toLowerCase()} board on this map` };
  if (mapHash(def) !== p.hash) return { ok: false, error: 'map changed' };
  /* (the board it goes on: the map's hash under the rule set the room played, shared/runs.ts foldRules) */
  const hash = foldRules(p.hash, p.gf);
  const users = p.members.map((m) => db.userById(m));
  if (users.some((u) => !u)) return { ok: false, error: 'no such player' };
  if (p.ticks > RUN_MAX_TICKS) return { ok: false, error: 'too long' };
  const floor = floorTicks(def), tas = tasFor(def, sql);
  if (p.ticks < floor || (tas && size === 1 && p.ticks < Math.floor(tas.ticks * 0.5))) return { ok: false, error: 'impossible time' };
  const ghosts = p.ghost.split('~');
  if (ghosts.length !== size) return { ok: false, error: 'bad ghost: one a runner' };
  for (const g of ghosts) {
    const why = ghostProblem(decodeGhost(g), p.ticks, jumpsAllowed(def));
    if (why) return { ok: false, error: `bad ghost: ${why}` };
  }

  const team = [...p.members].sort((a, b) => a - b).join(','), members = p.members.join(',');
  const wr = bestRow(sql, p.mapId, 'all', size, hash);
  const mine = sql.get<Row & { held: number }>("SELECT ticks, hash, held FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND team = ?", p.mapId, size, team);
  const read = boardOf(def);
  const keeps = (r: { hash: string } | undefined) => !r || hash === read || r.hash !== read;
  const kept = keeps(mine);
  const prevPb = mine && mine.hash === hash ? mine.ticks : undefined;
  const pb = kept && (prevPb === undefined || p.ticks < prevPb);
  /* (a held run never takes the place of an unheld row on this map version: it waits in solo_runs for staff, and the
     board keeps the earlier time; an unheld run takes a held row's place even when slower) */
  const writes = (r: { ticks: number; hash: string; held: number } | undefined) => keeps(r) && (!r || r.hash !== hash || (held ? r.held === 1 && p.ticks < r.ticks : r.held === 1 || p.ticks < r.ticks));
  if (writes(mine)) sql.run("INSERT OR REPLACE INTO run_times (map_id, period, size, team, members, ticks, at, hash, ghost, solo, held) VALUES (?, 'all', ?, ?, ?, ?, ?, ?, ?, ?, ?)", p.mapId, size, team, members, p.ticks, now, hash, p.ghost, solo, held);
  const week = weekKey(now);
  const wk = sql.get<Row & { held: number }>('SELECT ticks, hash, held FROM run_times WHERE map_id = ? AND period = ? AND size = ? AND team = ?', p.mapId, week, size, team);
  if (writes(wk)) sql.run('INSERT OR REPLACE INTO run_times (map_id, period, size, team, members, ticks, at, hash, ghost, solo, held) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)', p.mapId, week, size, team, members, p.ticks, now, hash, solo, held);
  /* (a board no page shows: a run on an older rule set's board, at a rule-set bump, is no "New record" and sends no
     notice; it still keeps its time there) */
  const shown = hash === read;
  const isWr = !held && shown && (!wr || p.ticks < wr.ticks);
  /* the bell for whoever held it (every member of the team that held it, but not those on the new one): who took
     it, by how much, and a link to watch the run */
  if (isWr && wr && wr.team !== team) {
    const who = users.map((u) => nameOf(u)).join(', ');
    const board = size > 1 ? ` (${SIZE_NAME[size].toLowerCase()})` : '';
    for (const holder of membersOf(wr)) {
      if (p.members.includes(holder)) continue;
      notify(sql, holder, 'notice', p.members[0], {
        text: `${who} beat your record on ${def.name}${board}: ${fmtRunTime(p.ticks)} (yours was ${fmtRunTime(wr.ticks)}).`,
        join: `/records/${encodeURIComponent(p.mapId)}?watch=${encodeURIComponent(users[0]!.name)}${size > 1 ? `&size=${size}` : ''}`,
      }, p.members);
    }
  }
  /* (not kept: the place of the team's row on the board read) */
  const best = !kept ? mine!.ticks : pb ? p.ticks : prevPb!, on = kept ? hash : read;
  const at = sql.get<{ at: number }>("SELECT at FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND team = ?", p.mapId, size, team)?.at ?? now;
  const rank = 1 + (sql.get<{ n: number }>("SELECT COUNT(*) n FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ? AND held = 0 AND (ticks < ? OR (ticks = ? AND at < ?))", p.mapId, size, on, best, best, at)?.n ?? 0);
  return { ok: true, pb, wr: isWr, prevPb, prevWr: wr?.ticks, rank };
}

/* a row for the API: the first member, and every member for a team run */
function rowOf(db: Db, r: Row, rank: number): RunRow {
  const us = membersOf(r).map((id) => db.userById(id));
  const first = us[0];
  return {
    rank, userId: membersOf(r)[0], name: first?.name ?? '', display: first?.display_name ?? null, ticks: r.ticks, at: r.at,
    ...(us.length > 1 ? { members: us.map((u, i) => ({ userId: membersOf(r)[i], name: u?.name ?? '', display: u?.display_name ?? null })) } : {}),
  };
}

function rows(db: Db, mapId: string, period: string, size: number, hash: string, limit: number): RunRow[] {
  return db.sql
    .all<Row>(`SELECT team, members, ticks, at, hash FROM run_times WHERE map_id = ? AND period = ? AND size = ? AND hash = ? AND held = 0 ORDER BY ticks, at, ${TEAM_ORDER} LIMIT ?`, mapId, period, size, hash, limit)
    .map((r, i) => rowOf(db, r, i + 1));
}

/* every time on a map's board (all time or this week, one team size), 25 a page (boardPages.ts) */
function runList(db: Db, def: MapDef, period: 'all' | 'week', sizeIn: number, page: number, now = Date.now()) {
  const sizes = runSizes(def), size = sizes.includes(sizeIn) ? sizeIn : sizes[0] ?? 1;
  const hash = boardOf(def), key = period === 'all' ? 'all' : weekKey(now);
  const p = boardPage((at) => db.sql.all<Row & { total_n: number }>(
    `SELECT team, members, ticks, at, hash, COUNT(*) OVER () total_n FROM run_times WHERE map_id = ? AND period = ? AND size = ? AND hash = ? AND held = 0 ORDER BY ticks, at, ${TEAM_ORDER} LIMIT ? OFFSET ?`,
    def.id, key, size, hash, at.limit, at.offset,
  ), page, PER.rows);
  return { ...pagedJson({ ...p, rows: p.rows.map((r, i) => rowOf(db, r, p.from + i + 1)) }), period, size };
}

/* a map's board for one team size; `you`: your best (on a team of that size) and its place; `ghosts`: the record's,
   yours and the TAS paths */
function runBoard(db: Db, def: MapDef, you: number | null, ghosts = false, now = Date.now(), sizeIn = 1): RunBoard {
  const sql = db.sql;
  const sizes = runSizes(def), size = sizes.includes(sizeIn) ? sizeIn : sizes[0] ?? 1;
  const hash = boardOf(def);
  const tas = size === 1 ? tasFor(def, sql) : null;
  const top = rows(db, def.id, 'all', size, hash, 10);
  const out: RunBoard = { mapId: def.id, mapName: def.name, course: isCourseMap(def), top, week: rows(db, def.id, weekKey(now), size, hash, 10), size, sizes, ...(tas ? { tas: tas.ticks } : {}) };
  if (top[0]) out.wr = top[0];
  let mineRow: Row | undefined;
  if (you) {
    mineRow = sql.get<Row>(`SELECT team, members, ticks, at, hash, ghost FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ? AND ${ON} ORDER BY ticks, at LIMIT 1`, def.id, size, hash, String(you));
    if (mineRow) {
      const ahead = sql.get<{ n: number }>("SELECT COUNT(*) n FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ? AND held = 0 AND (ticks < ? OR (ticks = ? AND (at < ? OR (at = ? AND (length(team) < ? OR (length(team) = ? AND team < ?))))))", def.id, size, hash, mineRow.ticks, mineRow.ticks, mineRow.at, mineRow.at, mineRow.team.length, mineRow.team.length, mineRow.team)?.n ?? 0;
      out.you = rowOf(db, mineRow, ahead + 1);
    }
  }
  if (ghosts) {
    const g: NonNullable<RunBoard['ghosts']> = {};
    const wrRow = bestRow(sql, def.id, 'all', size, hash);
    if (wrRow) g.wr = sql.get<{ ghost: string }>("SELECT ghost FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND team = ?", def.id, size, wrRow.team)?.ghost ?? undefined;
    if (mineRow && mineRow.team !== wrRow?.team) g.pb = mineRow.ghost ?? undefined;
    if (tas?.ghost) g.tas = tas.ghost;
    out.ghosts = g;
  }
  return out;
}

/* the world records a player holds now (current map versions only, every team size), newest first; partners for team
   records */
function recordsHeld(db: Db, userId: number, mapFor: (id: string) => MapDef | null) {
  const held = db.sql.all<Row & { map_id: string; size: number }>(
    `SELECT r.map_id, r.size, r.team, r.members, r.ticks, r.at, r.hash FROM run_times r WHERE ${ON.replace(/team/g, 'r.team')} AND r.period = 'all' AND r.held = 0 AND NOT EXISTS (
       SELECT 1 FROM run_times o WHERE o.map_id = r.map_id AND o.period = 'all' AND o.size = r.size AND o.hash = r.hash AND o.held = 0 AND (o.ticks < r.ticks OR (o.ticks = r.ticks AND (o.at < r.at OR (o.at = r.at AND (length(o.team) < length(r.team) OR (length(o.team) = length(r.team) AND o.team < r.team))))))
     ) ORDER BY r.at DESC LIMIT 100`,
    String(userId),
  );
  const out: { mapId: string; mapName: string; ticks: number; at: number; size: number; partners?: string[]; daily?: boolean }[] = [];
  for (const h of held) {
    const def = mapFor(h.map_id);
    if (!def || boardOf(def) !== h.hash) continue;
    const partners = membersOf(h).filter((m) => m !== userId).map((m) => nameOf(db.userById(m)));
    out.push({ mapId: h.map_id, mapName: def.name, ticks: h.ticks, at: h.at, size: h.size, ...(partners.length ? { partners } : {}), ...(isDailyId(h.map_id) || isGauntletId(h.map_id) ? { daily: true } : {}) });
  }
  return out;
}

/* Race records on a published map follow its Timed runs setting (MapDef.timedRuns, kind 'race'): none without it, and
   only solo time trials unless the maker chose 'any'. Built-in and generated race maps keep theirs (racers together).
   records.ts asks before saving a finished race (raceRecords.ts). */
export function raceRecordsAllowed(db: Db, mapId: string, racers: number) {
  if (!mapId.startsWith('u-')) return true;
  const row = db.mapById(mapId);
  if (!row) return false;
  try {
    const t = (JSON.parse(row.def) as MapDef).timedRuns;
    return t?.kind === 'race' && (t.field === 'any' || racers <= 1);
  } catch {
    return false;
  }
}

export async function runsRoute(ctx: { db: Db; user: UserRow | null; mapFor: (id: string) => MapDef | null; isAdmin?: (u: UserRow) => boolean }, req: Request, path: string, url: URL): Promise<Response | null> {
  const { db, user, mapFor } = ctx;
  const parts = path.slice('/api/runs/'.length).split('/').map(decodeParam);
  if (parts.includes(null)) return badParam('map id');
  const seg = parts as string[];
  /* the map's maker (or an admin) clears its boards: every size, period and version. No route takes a time. */
  if (req.method === 'DELETE' && seg[0] === 'map' && seg[1]) {
    const row = db.mapById(seg[1]);
    if (!user) return json(401, { error: 'Sign in first.' });
    if (!row || (row.author_id !== user.id && !ctx.isAdmin?.(user))) return json(403, { error: 'Only the map’s maker can reset its records.' });
    const n = db.sql.run('DELETE FROM run_times WHERE map_id = ?', seg[1]).changes;
    return json(200, { ok: true, removed: n });
  }
  if (req.method !== 'GET') return null;
  /* every time, a page at a time: /api/runs/map/<id>/list?period=all|week&size=&page= */
  if (seg[0] === 'map' && seg[1] && seg[2] === 'list') {
    const def = mapFor(seg[1]);
    if (!def) return json(404, { error: 'No such map.' });
    return json(200, runList(db, def, url.searchParams.get('period') === 'week' ? 'week' : 'all', Number(url.searchParams.get('size')) || 1, parsePage(url.searchParams.get('page'))));
  }
  if (seg[0] === 'map' && seg[1]) {
    const def = mapFor(seg[1]);
    if (!def) return json(404, { error: 'No such map.' });
    return json(200, runBoard(db, def, user?.id ?? null, url.searchParams.get('ghosts') === '1', Date.now(), Number(url.searchParams.get('size')) || 1));
  }
  if (seg[0] === 'ghost' && seg[1] && seg[2]) {
    const def = mapFor(seg[1]);
    if (!def) return json(404, { error: 'No such map.' });
    if (seg[2] === 'tas') {
      const t = tasFor(def, db.sql);
      return t?.ghost ? json(200, { name: 'TAS', ticks: t.ticks, at: 0, ghost: t.ghost }) : json(404, { error: 'No TAS run for this map.' });
    }
    /* the player's best on this map at a team size (?size=, default solo): every member's path */
    const u = db.userByName(seg[2]);
    const size = Number(url.searchParams.get('size')) || 1;
    const r = u ? db.sql.get<Row>(`SELECT team, members, ticks, at, ghost, hash FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ? AND ${ON} ORDER BY ticks, at LIMIT 1`, def.id, size, boardOf(def), String(u.id)) : undefined;
    if (!u || !r?.ghost) return json(404, { error: 'No run to watch.' });
    const names = membersOf(r).map((m) => nameOf(db.userById(m)));
    return json(200, { name: names.join(', '), names, account: u.name, ticks: r.ticks, at: r.at, ghost: r.ghost });
  }
  if (seg[0] === 'user' && seg[1]) {
    const u = db.userByName(seg[1]);
    if (!u) return json(404, { error: 'No such player.' });
    /* the records they hold; without the time each was set for a viewer they keep their activity from (profileDays.ts:
       the map's own board is public and keeps it) */
    const recs = recordsHeld(db, u.id, mapFor);
    return json(200, { records: daysShown(db.sql, u, user ?? null) ? recs : recs.map(({ at: _at, ...r }) => r) });
  }
  /* the Today hub: today's course, this week's Gauntlet, today's race track and arena, each with its board */
  if (seg[0] === 'today') {
    const now = Date.now(), you = user?.id ?? null;
    const course = mapFor(dailyId(now)), gauntlet = mapFor(gauntletId(now)), track = mapFor(trackId(now)), arena = mapFor(arenaId(now));
    const bot = (def: MapDef | null) => (def ? sqlBot(db.sql, def) : null);
    return json(200, {
      day: dayKey(now),
      course: course && { def: course, board: runBoard(db, course, you) },
      gauntlet: gauntlet && { def: gauntlet, board: runBoard(db, gauntlet, you) },
      track: track && { def: track, board: raceBoard(db.sql, track.id, you), bot: bot(track) },
      arena: arena && { def: arena, game: ARENA_GAME_NAME[arenaGame(arena.id)] },
    });
  }
  if (seg[0] === 'daily') {
    const id = dailyId(Date.now());
    const def = mapFor(id);
    if (!def) return json(500, { error: 'No course today.' });
    return json(200, { id, day: dayKey(Date.now()), board: runBoard(db, def, user?.id ?? null) });
  }
  return json(404, { error: 'Not found.' });
}

