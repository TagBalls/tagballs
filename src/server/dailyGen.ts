/* The day's generated maps, made on the server (shared/course.ts, shared/dailyMaps.ts): at the day boundary (World's
 alarm, which wakes every few minutes; Node checks every minute), or the first time one is asked for, each of today's
 maps is checked within a time budget and its seed step saved:
   - the gravity course and the weekly Gauntlet: the solver bot (runSolver.ts) must finish it; its time is the TAS
   - the race track: an Elite bot must lap it (Race mode, one lap, on the Rust room: dailyRs.ts); its lap is shown as
     the bot lap
   - the arena: the map, the game's own needs (MiniDef.needs) and the arena checks (arenaProblems) must pass
 A step that fails moves to the next. Out of budget, the precomputed list (shared/maps/daily.json, scripts/tas.ts
 --daily) is the fallback, then step 0. Once saved a day's choice never changes, so its board stays on one map. */
import type { Db, Sql } from './db';
import type { MapDef } from '../shared/map';
import { validateMap } from '../shared/map';
import { DAILY, DAILY_PREFIX, buildCourse, dailyId, gauntletId, isCourseId, isDailyId, isGauntletId, isRandomCourseId } from '../shared/course';
import { arenaId, arenaProblems, buildArena, buildTrack, isArenaId, isTrackId, trackId } from '../shared/dailyMaps';
import { mapHash } from '../shared/runs';
import { DAILY_LIST_RULES, rulesFor, rulesOf } from '../shared/courseRules';
import { MINI_BY_ID } from '../shared/minis';
import { SLICE_STEPS, runSliced, runSync, solveCourseG } from './runSolver';
import { dailyRoomRs, rsLapG } from './dailyRs';
import { roomRsModule } from './rsRoomSource';

/* how many seed steps a day may try */
const STEPS = 6;
/* the default budget for one pass (ms of wall time) */
const DAILY_BUDGET_MS = 12_000;

function dailySchema(sql: Sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS daily_maps (id TEXT PRIMARY KEY, r INTEGER NOT NULL, bot INTEGER, hash TEXT NOT NULL, at INTEGER NOT NULL, how TEXT NOT NULL DEFAULT 'checked')");
  /* rules: the rule set the bot time was found under (shared/courseRules.ts; NULL: saved before it was kept, rule set
     DAILY_LIST_RULES); runs.ts tasFor uses a bot time only under the same rule set */
  try {
    sql.exec('ALTER TABLE daily_maps ADD COLUMN rules INTEGER');
  } catch {
    /* already there */
  }
}

/* a generated map's id of any kind (random courses aren't saved: each is its own) */
export const isGeneratedId = (id: string) => isCourseId(id) || isTrackId(id) || isArenaId(id);
export const isSavedKind = (id: string) => isDailyId(id) || isGauntletId(id) || isTrackId(id) || isArenaId(id);

export function todaysIds(now = Date.now()) {
  return { course: dailyId(now), gauntlet: gauntletId(now), track: trackId(now), arena: arenaId(now) };
}

function build(id: string, r?: number): MapDef | null {
  if (isTrackId(id)) return buildTrack(id, r ?? 0);
  if (isArenaId(id)) return buildArena(id, r ?? 0);
  return buildCourse(id, r);
}

export function chosen(sql: Sql, id: string) {
  dailySchema(sql);
  return sql.get<{ r: number; bot: number | null; hash: string; how: string }>('SELECT r, bot, hash, how FROM daily_maps WHERE id = ?', id);
}

/* the map for a generated id: the saved step, else the precomputed list, else step 0 */
export function generatedMap(sql: Sql, id: string): MapDef | null {
  if (isRandomCourseId(id)) return buildCourse(id);
  if (!isGeneratedId(id)) return null;
  const c = chosen(sql, id);
  return build(id, c?.r);
}

/* An Elite bot laps the track on the Rust room (dailyRs.ts): its first lap's time, or null. The module is the one
   setDailyRoomRs gave (the helpers Worker's MapCheck), else the file beside rsRoomSource.ts in Node (index.ts's daily
   pass, tests). No module, a track the module won't play, or a trap: no lap, so the step fails and the day moves to its
   next step, then the precomputed list (never a day without a map). Since tsoff9-9a (TS-OFF stage 9) there is no
   TypeScript lap: its answers are kept in scripts/expect/daily-lap-ts.json (scripts/daily-rs-test.ts). */
let saidNone = false;
function* lapCheckG(def: MapDef, deadline: number): Generator<void, number | null> {
  const mod = dailyRoomRs() ?? roomRsModule();
  if (!mod) {
    if (!saidNone) console.error('the daily lap: no Rust room module (room_rs.wasm): every track step fails');
    saidNone = true;
    return null;
  }
  try {
    const lap = yield* rsLapG(mod, def, deadline, SLICE_STEPS);
    if (lap !== 'refused') return lap;
    console.error(`the daily lap: the Rust room won't play ${def.id}: the step fails`);
  } catch (e) {
    console.error('the Rust room stopped on the daily lap: the step fails', e);
  }
  return null;
}

/* does this map pass its kind's check? ok, and the bot's time where there is one. `maxSteps` caps the course solver's
   work (game ticks): on Workers the clock stands still while code runs, so the deadline alone never stops it there. */
function checkGenerated(id: string, def: MapDef, deadline: number, maxSteps?: number): { ok: boolean; bot?: number; gf?: number } {
  return runSync(checkGeneratedG(id, def, deadline, maxSteps));
}
/* the same, in slices of SLICE_STEPS ticks (runSolver.ts) */
function* checkGeneratedG(id: string, def: MapDef, deadline: number, maxSteps?: number): Generator<void, { ok: boolean; bot?: number; gf?: number }> {
  if (validateMap(def).length) return { ok: false };
  if (isTrackId(id)) {
    const lap = yield* lapCheckG(def, deadline);
    return lap ? { ok: true, bot: lap } : { ok: false };
  }
  if (isArenaId(id)) {
    const needs = MINI_BY_ID[def.mini ?? '']?.needs?.(def) ?? [];
    return { ok: !needs.length && !arenaProblems(def).length };
  }
  const left = deadline - Date.now();
  if (left <= 0) return { ok: false };
  const r = yield* solveCourseG(def, { timeMs: left, nodes: 40_000, tries: 2, maxSteps });
  return r.ok ? { ok: true, bot: r.ticks, ...(r.gf !== undefined ? { gf: r.gf } : {}) } : { ok: false };
}

const CHECK_STEPS = 60_000;
/* gf: the rule set the solver's room played (its RoomInfo gf, 0 none), when its module says */
export type StepCheck = { ok: boolean; bot?: number; none?: boolean; gf?: number };
/* The same check in slices of SLICE_STEPS ticks with a macrotask between them, for the helper object (worker.ts
   /__internal/daily-check). Objects of this script can share an isolate on Cloudflare, so a step run in one go (4 to 5
   s of CPU) froze the rooms beside it for that long (snapstop: under wrangler dev, every room and World). The same
   result as checkStep. */
export function checkStepSliced(id: string, r: number, wait?: () => Promise<void>): Promise<StepCheck> {
  if (!isSavedKind(id)) return Promise.resolve({ ok: false, none: true });
  const def = build(id, r);
  if (!def) return Promise.resolve({ ok: false, none: true });
  return runSliced(checkGeneratedG(id, def, Infinity, CHECK_STEPS), wait);
}

/* a day's choice, saved once: a step that passed, else the precomputed list, else step 0 */
function saveChoice(sql: Sql, id: string, done: { r: number; bot?: number; gf?: number } | null) {
  const how = done ? 'checked' : 'fallback';
  const r = done?.r ?? (isDailyId(id) ? DAILY[id.slice(DAILY_PREFIX.length)]?.r ?? 0 : 0);
  const bot = done?.bot ?? (isDailyId(id) ? DAILY[id.slice(DAILY_PREFIX.length)]?.bot : undefined);
  const def = build(id, r)!;
  const rules = !done?.bot ? DAILY_LIST_RULES : done.gf !== undefined ? rulesOf(done.gf) : isTrackId(id) ? rulesFor(def) : DAILY_LIST_RULES;
  sql.run('INSERT OR IGNORE INTO daily_maps (id, r, bot, hash, at, how, rules) VALUES (?, ?, ?, ?, ?, ?, ?)', id, r, bot ?? null, mapHash(def), Date.now(), how, rules);
  return { id, r, how, ...(bot ? { bot } : {}) };
}

/* Today's maps decided with the checks done elsewhere (`check`, awaited one step at a time, so World keeps answering
   meanwhile). A failed or refused check counts as a step that didn't pass. */
export async function ensureDailyVia(db: Db, check: (id: string, r: number) => Promise<StepCheck>, now = Date.now()) {
  const sql = db.sql;
  dailySchema(sql);
  const out: { id: string; r: number; how: string; bot?: number }[] = [];
  for (const id of Object.values(todaysIds(now))) {
    if (!isSavedKind(id) || chosen(sql, id)) continue;
    let done: { r: number; bot?: number; gf?: number } | null = null;
    for (let r = 0; r < STEPS && !done; r++) {
      const c = await check(id, r).catch((): StepCheck => ({ ok: false }));
      if (c.none || chosen(sql, id)) break;
      if (c.ok) done = { r, bot: c.bot, gf: c.gf };
    }
    if (!chosen(sql, id)) out.push(saveChoice(sql, id, done));
  }
  return out;
}

/* Today's maps (or `ids`), each checked and saved once, within budgetMs. A map the budget didn't reach waits for the
   next pass, unless `force` (someone is asking for it now): then it takes the fallback. What was decided, for the log
   and tests. */
export function ensureDaily(db: Db, now = Date.now(), budgetMs = DAILY_BUDGET_MS, ids?: string[], force = false) {
  const sql = db.sql;
  dailySchema(sql);
  const deadline = Date.now() + budgetMs;
  const out: { id: string; r: number; how: string; bot?: number }[] = [];
  for (const id of ids ?? Object.values(todaysIds(now))) {
    if (!isSavedKind(id) || chosen(sql, id)) continue;
    let done: { r: number; bot?: number; gf?: number } | null = null, tried = 0;
    for (let r = 0; r < STEPS && !done && Date.now() < deadline; r++) {
      const def = build(id, r);
      if (!def) break;
      tried++;
      const c = checkGenerated(id, def, deadline);
      if (c.ok) done = { r, bot: c.bot, gf: c.gf };
    }
    if (!done && !force && (tried < STEPS || !tried) && Date.now() >= deadline) continue;
    /* out of budget or no step passed: the precomputed list, else step 0 */
    out.push(saveChoice(sql, id, done));
  }
  return out;
}
