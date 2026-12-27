import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { isCourseMap, runSizes } from '../shared/runs';
import { TEAM_ORDER, boardOf } from '../shared/courseRules';
import { daysShown } from './profileDays';
import { editorIdsOf } from './coEditors';
import { profileHidden } from './privacy';
import { logStaff } from './staff';
import type { CourseClears, CourseWho } from '../shared/courseClears';
import { decodeParam, badParam } from './decodeParam';

const json = (status: number, body: unknown, priv = true) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': priv ? 'no-store' : 'public, max-age=30' } });
const LEVELS = [['run_rank_t', 'ticks', 0], ['run_rank_b', 'b', 6], ['run_rank_c', 'c', 12]] as const;

const made = new WeakSet<object>();
/* (main's tables and triggers, as main makes them: run_clears keeps one row per team, so a rollback to main finds its
   data as it left it, written all along) */
export function courseSchema(sql: Sql) {
  if (made.has(sql)) return;
  made.add(sql);
  const had = !!sql.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'run_rank_t'");
  sql.exec('CREATE TABLE IF NOT EXISTS run_clears (map_id TEXT NOT NULL, size INTEGER NOT NULL, team TEXT NOT NULL, members TEXT NOT NULL, at INTEGER NOT NULL, ticks INTEGER NOT NULL, hash TEXT NOT NULL, removed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (map_id, size, team)) WITHOUT ROWID');
  sql.exec('CREATE INDEX IF NOT EXISTS run_clears_first ON run_clears (map_id, size, removed, at)');
  for (const [t, k] of LEVELS) sql.exec(`CREATE TABLE IF NOT EXISTS ${t} (map_id TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL, ${k} INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (map_id, size, hash, ${k})) WITHOUT ROWID`);
  /* (a held run, a verified solo run waiting for staff, runs.ts `held`: never counted, never a clear, until it is
     released, when the update counts it and writes its clear at its own date) */
  try {
    sql.exec('ALTER TABLE run_times ADD COLUMN held INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  const sub = (row: 'NEW' | 'OLD') => LEVELS.map(([t, k, s]) => `UPDATE ${t} SET n = n - 1 WHERE map_id = ${row}.map_id AND size = ${row}.size AND hash = ${row}.hash AND ${k} = (${row}.ticks >> ${s});`).join('\n');
  const add = LEVELS.map(([t, k, s]) => `INSERT INTO ${t} (map_id, size, hash, ${k}, n) VALUES (NEW.map_id, NEW.size, NEW.hash, NEW.ticks >> ${s}, 1) ON CONFLICT (map_id, size, hash, ${k}) DO UPDATE SET n = n + 1;`).join('\n');
  const clear = 'INSERT INTO run_clears (map_id, size, team, members, at, ticks, hash) SELECT NEW.map_id, NEW.size, NEW.team, NEW.members, NEW.at, NEW.ticks, NEW.hash WHERE NOT EXISTS (SELECT 1 FROM run_clears WHERE map_id = NEW.map_id AND size = NEW.size AND team = NEW.team);';
  /* (INSERT OR REPLACE deletes the old row without firing delete triggers: the row it replaces is taken off before.
     And its OR REPLACE carries into the trigger's own inserts, so the clear is written only WHERE NOT EXISTS, never
     with OR IGNORE, which would turn into a replace and move the first clear) */
  const before = LEVELS.map(([t, k, s]) => `UPDATE ${t} SET n = n - 1 WHERE (map_id, size, hash, ${k}) IN (SELECT map_id, size, hash, ticks >> ${s} FROM run_times WHERE map_id = NEW.map_id AND period = 'all' AND size = NEW.size AND team = NEW.team AND held = 0);`).join('\n');
  /* (the triggers before held runs counted every row: made again under the same names, once; no data changes, as no
     row was held before them, and an older build that starts later keeps these, which count its rows the same) */
  const old = sql.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'run_rank_ai'");
  if (old && !old.sql.includes('held')) for (const n of ['run_rank_bi', 'run_rank_ai', 'run_rank_ad', 'run_rank_au']) sql.exec(`DROP TRIGGER IF EXISTS ${n}`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_rank_bi BEFORE INSERT ON run_times WHEN NEW.period = 'all' BEGIN\n${before}\nEND`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_rank_ai AFTER INSERT ON run_times WHEN NEW.period = 'all' AND NEW.held = 0 BEGIN\n${add}\n${clear}\nEND`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_rank_ad AFTER DELETE ON run_times WHEN OLD.period = 'all' AND OLD.held = 0 BEGIN\n${sub('OLD')}\nEND`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_rank_au AFTER UPDATE ON run_times WHEN (OLD.period = 'all' AND OLD.held = 0) OR (NEW.period = 'all' AND NEW.held = 0) BEGIN\n${LEVELS.map(([t, k, s]) => `UPDATE ${t} SET n = n - 1 WHERE OLD.period = 'all' AND OLD.held = 0 AND map_id = OLD.map_id AND size = OLD.size AND hash = OLD.hash AND ${k} = (OLD.ticks >> ${s});`).join('\n')}\n${LEVELS.map(([t, k, s]) => `INSERT INTO ${t} (map_id, size, hash, ${k}, n) SELECT NEW.map_id, NEW.size, NEW.hash, NEW.ticks >> ${s}, 1 WHERE NEW.period = 'all' AND NEW.held = 0 ON CONFLICT (map_id, size, hash, ${k}) DO UPDATE SET n = n + 1;`).join('\n')}\n${clear.replace('WHERE NOT EXISTS', "WHERE NEW.period = 'all' AND NEW.held = 0 AND OLD.held = 1 AND NOT EXISTS")}\nEND`);
  /* an erased account (db.ts deleteUser: its runs go first, runs.ts deleteRunsOf) takes its clears with it, so the
     first clear passes on as after a takedown */
  sql.exec("CREATE TRIGGER IF NOT EXISTS run_clears_erase AFTER DELETE ON users BEGIN DELETE FROM run_clears WHERE (',' || team || ',') LIKE ('%,' || OLD.id || ',%'); END");
  if (!had) {
    /* first start with this code: the counts and clears from what is saved now (one pass) */
    for (const [t, k, s] of LEVELS) sql.exec(`INSERT INTO ${t} (map_id, size, hash, ${k}, n) SELECT map_id, size, hash, ticks >> ${s}, COUNT(*) FROM run_times WHERE period = 'all' AND held = 0 GROUP BY map_id, size, hash, ticks >> ${s}`);
    sql.exec('INSERT OR IGNORE INTO run_clears (map_id, size, team, members, at, ticks, hash) SELECT map_id, size, team, members, MIN(at), ticks, hash FROM run_times WHERE held = 0 GROUP BY map_id, size, team');
  }
  /* (records-07: each board's own clears, beside these, kept as main keeps them) */
  boardSchema(sql);
}

/* ---------- each board's clears (records-07) ----------
   run_clears_b: one row per map, team size, board (hash: the map version under the rule set) and team: a team's clear
   on each board it has a time on. Written by its own triggers beside main's run_clears (never instead of it), held off
   (removed = 2) and released as runs are, taken down with run_clears. saved: when the run was played (its save time).
   approx 1: rebuilt from the team's oldest kept time on a board main kept no clear for (main never stored that date:
   the clear is that old or older). An approximate date is never made true and earns no first-clear points; a board's
   first clear is its earliest date, approximate or not.
   Filled from main's data in bounded steps (migrateClears: a few thousand rows a step, each in one transaction with
   its progress in clears_migration), and read only once its done mark is written with the last step; until then the
   first clear is read from run_clears on that board. Nothing of run_clears is changed or deleted.
   One rule keeps the steps equal to a carry-over made in one go at the first start, whatever is written between them
   (by this build or by main after a rollback: the triggers stay in the database). Until the done mark each row of
   run_times is carried once, as it was at the first start: by the step that reads it, or by the first write that
   touches it (the BEFORE triggers run_clears_b_ci/cu/cd, below), which carries the row it is about to replace, change
   or delete and marks its key so no later step reads what was written there since. A clear written as new meanwhile
   is marked too, and becomes a rebuilt one when a row from before turns up for that team on that board. */
const BOARD = 'map_id TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL, team TEXT NOT NULL, members TEXT NOT NULL, at INTEGER NOT NULL, saved INTEGER NOT NULL, ticks INTEGER NOT NULL, removed INTEGER NOT NULL DEFAULT 0, approx INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (map_id, size, hash, team)';
const NOT_DONE = "NOT EXISTS (SELECT 1 FROM clears_migration WHERE k = 'done')";
/* main's clear carried over: off (2) while the run on that board is held again, else as main marks it */
const HELD_OFF = "CASE WHEN c.removed = 0 AND EXISTS (SELECT 1 FROM run_times t WHERE t.map_id = c.map_id AND t.period = 'all' AND t.size = c.size AND t.team = c.team AND t.hash = c.hash AND t.held = 1) THEN 2 ELSE c.removed END";
/* marks in clears_migration while the carry-over runs. skip: a run_times key written since it began (its row from
   before, if any, was carried by that write). new: a clear written as new since it began */
const skipKey = (r: string) => `'skip|' || ${r}.map_id || '|' || ${r}.period || '|' || ${r}.size || '|' || ${r}.team`;
const skipped = (r: string) => `EXISTS (SELECT 1 FROM clears_migration s WHERE s.k = ${skipKey(r)})`;
const newKey = (r: string) => `'new|' || ${r}.map_id || '|' || ${r}.size || '|' || ${r}.hash || '|' || ${r}.team`;
const isNew = (r: string) => `EXISTS (SELECT 1 FROM clears_migration s WHERE s.k = ${newKey(r)})`;
/* a clear a time from before the carry-over (`at`) moves: a rebuilt one dated later, or one written as new since */
const older = (at: string) => `((run_clears_b.approx = 1 AND run_clears_b.at > ${at}) OR (run_clears_b.approx = 0 AND ${isNew('run_clears_b')}))`;
const boardMade = new WeakSet<object>();
function boardSchema(sql: Sql) {
  if (boardMade.has(sql)) return;
  boardMade.add(sql);
  const fresh = !sql.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'run_clears_b'");
  sql.exec(`CREATE TABLE IF NOT EXISTS run_clears_b (${BOARD}) WITHOUT ROWID`);
  /* a board's first clear is one read in order: the date it was shown (a rebuilt date before a true one at the same
     instant: it may be older), when the run was played, the account id as a number. (An earlier build of this index
     put every true date first: made again) */
  const firstIdx = sql.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'run_clears_b_first'");
  if (firstIdx && !firstIdx.sql.includes('approx DESC')) sql.exec('DROP INDEX run_clears_b_first');
  sql.exec('CREATE INDEX IF NOT EXISTS run_clears_b_first ON run_clears_b (map_id, size, hash, removed, at, approx DESC, saved, length(team), team)');
  /* a team's clears on every board of a map (a takedown, the carry-over's triggers): one probe, not the map's clears */
  sql.exec('CREATE INDEX IF NOT EXISTS run_clears_b_team ON run_clears_b (map_id, size, team)');
  /* the standing rebuilt clears (not taken down; a held one stays), a few rows a board at most: boardUncertain is one
     probe. Only the carry-over writes approx = 1, so these boards are a fixed set that a takedown or erase can only
     shrink */
  sql.exec('CREATE INDEX IF NOT EXISTS run_clears_b_approx ON run_clears_b (map_id, size, hash, team) WHERE approx = 1 AND removed <> 1');
  sql.exec('CREATE TABLE IF NOT EXISTS clears_migration (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_owner (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (map_id, user_id)) WITHOUT ROWID');
  sql.exec('CREATE INDEX IF NOT EXISTS rec_owner_user ON rec_owner (user_id)');
  try {
    sql.exec('CREATE TRIGGER IF NOT EXISTS rec_owner_mu AFTER UPDATE OF author_id ON maps WHEN OLD.id IS NOT NULL AND OLD.author_id IS NOT NULL AND NEW.author_id IS NOT NULL AND OLD.author_id <> NEW.author_id BEGIN INSERT INTO rec_owner (map_id, user_id) SELECT OLD.id, OLD.author_id WHERE NOT EXISTS (SELECT 1 FROM rec_owner WHERE map_id = OLD.id AND user_id = OLD.author_id); END');
  } catch {
    /* no maps table (a bare test database) */
  }
  const on = 'map_id = NEW.map_id AND size = NEW.size AND hash = NEW.hash AND team = NEW.team';
  /* Until the done mark, a write to run_times first carries over the row at its key, as a step would have from the
     data before the write, then marks the key ('skip|...' in clears_migration) so no later step or write carries what
     is there from then on (a new run, a released one). Each statement is by key (no scan) and adds a row only WHERE
     NOT EXISTS: run twice, or before or after a step, the same.
     - main's clear of that team on the map (run_clears: its true date, off while that run is held again), if not
       there yet: before the row's hold state or board can change, and before any rebuilt clear of the team;
     - the row about to be replaced, held or deleted, if unheld and not carried yet: its board's rebuilt clear, an
       older date for a rebuilt one, or the rebuilt date for a clear written as new since the carry-over began
       ('new|...', set below by the triggers that write one): the team had cleared that board before. */
  const copyOf = (r: 'NEW' | 'OLD') => `INSERT INTO run_clears_b (map_id, size, hash, team, members, at, saved, ticks, removed, approx)
      SELECT c.map_id, c.size, c.hash, c.team, c.members, c.at, c.at, c.ticks, ${HELD_OFF}, 0 FROM run_clears c
      WHERE c.map_id = ${r}.map_id AND c.size = ${r}.size AND c.team = ${r}.team AND NOT EXISTS (SELECT 1 FROM run_clears_b b WHERE b.map_id = c.map_id AND b.size = c.size AND b.hash = c.hash AND b.team = c.team);`;
  /* (the row an INSERT OR REPLACE is about to replace is still there in a BEFORE INSERT trigger: read by its key) */
  const was = (col: string) => `(SELECT t.${col} FROM run_times t WHERE t.map_id = NEW.map_id AND t.period = NEW.period AND t.size = NEW.size AND t.team = NEW.team AND t.held = 0)`;
  const foldNew = `INSERT INTO run_clears_b (map_id, size, hash, team, members, at, saved, ticks, approx)
      SELECT t.map_id, t.size, t.hash, t.team, t.members, t.at, t.at, t.ticks, 1 FROM run_times t
      WHERE t.map_id = NEW.map_id AND t.period = NEW.period AND t.size = NEW.size AND t.team = NEW.team AND t.held = 0 AND NOT ${skipped('NEW')}
        AND NOT EXISTS (SELECT 1 FROM run_clears_b b WHERE b.map_id = t.map_id AND b.size = t.size AND b.hash = t.hash AND b.team = t.team);
    UPDATE run_clears_b SET at = ${was('at')}, saved = ${was('at')}, ticks = ${was('ticks')}, members = ${was('members')}, approx = 1
      WHERE map_id = NEW.map_id AND size = NEW.size AND team = NEW.team AND hash = ${was('hash')} AND NOT ${skipped('NEW')} AND ${older(was('at'))};`;
  const foldOld = `INSERT INTO run_clears_b (map_id, size, hash, team, members, at, saved, ticks, approx)
      SELECT OLD.map_id, OLD.size, OLD.hash, OLD.team, OLD.members, OLD.at, OLD.at, OLD.ticks, 1 WHERE OLD.held = 0 AND NOT ${skipped('OLD')}
        AND NOT EXISTS (SELECT 1 FROM run_clears_b b WHERE b.map_id = OLD.map_id AND b.size = OLD.size AND b.hash = OLD.hash AND b.team = OLD.team);
    UPDATE run_clears_b SET at = OLD.at, saved = OLD.at, ticks = OLD.ticks, members = OLD.members, approx = 1
      WHERE map_id = OLD.map_id AND size = OLD.size AND team = OLD.team AND hash = OLD.hash AND OLD.held = 0 AND NOT ${skipped('OLD')} AND ${older('OLD.at')};`;
  const skip = (r: 'NEW' | 'OLD') => `INSERT INTO clears_migration (k, v) SELECT ${skipKey(r)}, '' WHERE NOT ${skipped(r)};`;
  /* (an earlier cut's names) */
  for (const n of ['ca', 'cw', 'cr']) sql.exec(`DROP TRIGGER IF EXISTS run_clears_b_${n}`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_clears_b_ci BEFORE INSERT ON run_times WHEN ${NOT_DONE} BEGIN\n${copyOf('NEW')}\n${foldNew}\n${skip('NEW')}\nEND`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_clears_b_cu BEFORE UPDATE ON run_times WHEN ${NOT_DONE} BEGIN\n${copyOf('OLD')}\n${foldOld}\n${skip('OLD')}\nEND`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_clears_b_cd BEFORE DELETE ON run_times WHEN ${NOT_DONE} BEGIN\n${copyOf('OLD')}\n${foldOld}\nEND`);
  /* a clear about to be written as new while the carry-over runs: marked, so a row from before found later for that
     team on that board makes it a rebuilt one (never INSERT OR IGNORE: see below) */
  const fresh1 = `INSERT INTO clears_migration (k, v) SELECT ${newKey('NEW')}, '' WHERE ${NOT_DONE} AND NOT EXISTS (SELECT 1 FROM run_clears_b WHERE ${on}) AND NOT ${isNew('NEW')};`;
  /* a team's first all-time row on a board is its clear there (WHERE NOT EXISTS, never OR IGNORE: inside an INSERT OR
     REPLACE on run_times that would turn into a replace and move the clear). An unheld run saved over one staff held
     again (its clear off, removed = 2) puts the clear back, dated from this run as a release would (a rebuilt date
     stays). (An earlier build's trigger had neither: made again) */
  if (sql.get("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'run_clears_b_ai' AND sql NOT LIKE '%new|%'")) sql.exec('DROP TRIGGER run_clears_b_ai');
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_clears_b_ai AFTER INSERT ON run_times WHEN NEW.period = 'all' AND NEW.held = 0 BEGIN
    UPDATE run_clears_b SET removed = 0, at = CASE WHEN approx = 1 THEN at ELSE NEW.at END, saved = CASE WHEN approx = 1 THEN saved ELSE NEW.at END WHERE ${on} AND removed = 2;
    ${fresh1}
    INSERT INTO run_clears_b (map_id, size, hash, team, members, at, saved, ticks) SELECT NEW.map_id, NEW.size, NEW.hash, NEW.team, NEW.members, NEW.at, NEW.at, NEW.ticks WHERE NOT EXISTS (SELECT 1 FROM run_clears_b WHERE ${on});
  END`);
  /* staff hold a run again (soloRuns.ts /api/solo/hold): its clear on that board is off (removed = 2) until a release.
     A release (held 1 to 0) puts it back, or writes it, dated from the release (never before the run's own save): the
     first clear shown never moves earlier. A rebuilt clear put back keeps its rebuilt date and stays approximate (the
     team cleared the board that long ago at least). Taken down (removed = 1) stays down. */
  const nowMs = "MAX(CAST((julianday('now') - 2440587.5) * 86400000.0 AS INTEGER), NEW.at)";
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_clears_b_hold AFTER UPDATE OF held ON run_times WHEN NEW.period = 'all' AND OLD.held = 0 AND NEW.held = 1 BEGIN UPDATE run_clears_b SET removed = 2 WHERE ${on} AND removed = 0; END`);
  /* (an earlier build's release made a rebuilt date true and marked nothing: made again) */
  if (sql.get("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'run_clears_b_release' AND sql NOT LIKE '%new|%'")) sql.exec('DROP TRIGGER run_clears_b_release');
  sql.exec(`CREATE TRIGGER IF NOT EXISTS run_clears_b_release AFTER UPDATE OF held ON run_times WHEN NEW.period = 'all' AND OLD.held = 1 AND NEW.held = 0 BEGIN
    UPDATE run_clears_b SET removed = 0, at = CASE WHEN approx = 1 THEN at ELSE ${nowMs} END, saved = CASE WHEN approx = 1 THEN saved ELSE NEW.at END WHERE ${on} AND removed = 2;
    ${fresh1}
    INSERT INTO run_clears_b (map_id, size, hash, team, members, at, saved, ticks) SELECT NEW.map_id, NEW.size, NEW.hash, NEW.team, NEW.members, ${nowMs}, NEW.at, NEW.ticks WHERE NOT EXISTS (SELECT 1 FROM run_clears_b WHERE ${on});
  END`);
  sql.exec("CREATE TRIGGER IF NOT EXISTS run_clears_b_erase AFTER DELETE ON users BEGIN DELETE FROM run_clears_b WHERE (',' || team || ',') LIKE ('%,' || OLD.id || ',%'); DELETE FROM rec_owner WHERE user_id = OLD.id; END");
  /* a takedown written to main's run_clears by any build (main's own takeDown during a rollback knows nothing of
     run_clears_b) takes that team's clears on every board of the map and size down here too. On main's table, but it
     only writes run_clears_b, which main never reads: a rollback runs it harmlessly. Made after run_clears_b existed
     without it (an earlier build of this table): takedowns made meanwhile are carried over in steps ('down', below) */
  const hadDown = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'run_clears_b_down'");
  /* (the team's boards found by run_clears_b_team, then each row by its key: SQLite reads the whole map by the primary
     key for the plain form; an earlier build's plain form is made again) */
  if (hadDown && !sql.get("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'run_clears_b_down' AND sql LIKE '%hash IN%'")) sql.exec('DROP TRIGGER run_clears_b_down');
  sql.exec('CREATE TRIGGER IF NOT EXISTS run_clears_b_down AFTER UPDATE OF removed ON run_clears WHEN NEW.removed = 1 BEGIN UPDATE run_clears_b SET removed = 1 WHERE map_id = NEW.map_id AND size = NEW.size AND team = NEW.team AND removed <> 1 AND hash IN (SELECT x.hash FROM run_clears_b x WHERE x.map_id = NEW.map_id AND x.size = NEW.size AND x.team = NEW.team); END');
  if (!fresh && !hadDown) sql.run("INSERT INTO clears_migration (k, v) VALUES ('down', '') ON CONFLICT (k) DO NOTHING");
  /* nothing to carry over (a new database): ready now */
  if (fresh && !sql.get('SELECT 1 FROM run_clears LIMIT 1') && !sql.get('SELECT 1 FROM run_times LIMIT 1')) sql.run("INSERT OR IGNORE INTO clears_migration (k, v) VALUES ('done', '1')");
}

const ready = new WeakSet<object>();
/* run_clears_b is filled and read (carried over, and no takedown left to carry) */
export function clearsReady(sql: Sql): boolean {
  if (ready.has(sql)) return true;
  courseSchema(sql);
  if (!sql.get("SELECT 1 FROM clears_migration WHERE k = 'done'") || sql.get("SELECT 1 FROM clears_migration WHERE k = 'down'")) return false;
  ready.add(sql);
  return true;
}

/* rows a step reads at most (about 20 to 30 ms on the Mac) */
export const FILL_ROWS = 3000;
/* marks deleted a call once the carry-over is done */
const MARK_ROWS = 2000;
const tidied = new WeakSet<object>();
/* The skip and new marks are read only while the carry-over runs: by the carry-first triggers and the fill step (both
   only until the done mark) and by the new-clear statement of run_clears_b_ai and _release (WHERE NOT_DONE). The done
   mark is written with the last step and no build deletes it, so once it is there no reader of a mark can run again,
   under this build or main's after a rollback (main never reads clears_migration; the triggers stay quiet). They go
   MARK_ROWS a call, each call one statement (a stop leaves the rest for the next); true once none is left. */
export function tidyMarks(sql: Sql, rows = MARK_ROWS): boolean {
  if (tidied.has(sql)) return true;
  if (!clearsReady(sql)) return false;
  let n = 0;
  for (const p of ['new|', 'skip|']) {
    if (n >= rows) break;
    n += sql.run("DELETE FROM clears_migration WHERE k IN (SELECT k FROM clears_migration WHERE k >= ? AND k < ? LIMIT ?)", p, p.slice(0, -1) + '}', rows - n).changes;
  }
  if (n < rows) tidied.add(sql);
  return n < rows;
}
export const marksTidy = (sql: Sql) => tidied.has(sql);
type Key = [string, number, string];
type TimeKey = [string, string, number, string];
/* one step of filling run_clears_b from main's data; true once done. Phase 1 copies run_clears (true dates; rows not
   there yet), phase 2 adds each team's clear on every other board it has a
   time on (approx: from its oldest kept time there), `rows` of run_times a step in key order, so one large map is
   several steps. Each step is one transaction with its progress (clears_migration 'copy' or 'fill'), and safe to run
   twice; the done mark is written with the last step. Before them, 'down' (only when run_clears_b was made by an
   earlier build without run_clears_b_down): main's takedowns carried over, `rows` of run_clears a step. */
export function migrateClears(sql: Sql, rows = FILL_ROWS): boolean {
  if (clearsReady(sql)) return true;
  const step = () => {
    const down = sql.get<{ v: string }>("SELECT v FROM clears_migration WHERE k = 'down'");
    if (down) {
      const cur: Key = down.v ? (JSON.parse(down.v) as Key) : ['', -1, ''];
      const end = sql.get<{ map_id: string; size: number; team: string }>('SELECT map_id, size, team FROM run_clears WHERE (map_id, size, team) > (?, ?, ?) ORDER BY map_id, size, team LIMIT 1 OFFSET ?', ...cur, Math.max(0, rows - 1));
      const gone = sql.all<{ map_id: string; size: number; team: string }>(`SELECT map_id, size, team FROM run_clears WHERE (map_id, size, team) > (?, ?, ?)${end ? ' AND (map_id, size, team) <= (?, ?, ?)' : ''} AND removed = 1`, ...cur, ...(end ? [end.map_id, end.size, end.team] : []));
      /* (a team already down here was taken down by this build, which saw it: a clear it made after that, on a later
         board, stands) */
      for (const g of gone) sql.run('UPDATE run_clears_b SET removed = 1 WHERE map_id = ? AND size = ? AND team = ? AND removed <> 1 AND NOT EXISTS (SELECT 1 FROM run_clears_b x WHERE x.map_id = ? AND x.size = ? AND x.team = ? AND x.removed = 1)', g.map_id, g.size, g.team, g.map_id, g.size, g.team);
      if (end) sql.run("UPDATE clears_migration SET v = ? WHERE k = 'down'", JSON.stringify([end.map_id, end.size, end.team]));
      else sql.run("DELETE FROM clears_migration WHERE k = 'down'");
      return !end && !!sql.get("SELECT 1 FROM clears_migration WHERE k = 'done'");
    }
    const at = sql.get<{ k: string; v: string }>("SELECT k, v FROM clears_migration WHERE k IN ('copy', 'fill') ORDER BY k DESC LIMIT 1");
    if (!at || at.k === 'copy') {
      const cur: Key = at ? (JSON.parse(at.v) as Key) : ['', -1, ''];
      const end = sql.get<{ map_id: string; size: number; team: string }>('SELECT map_id, size, team FROM run_clears WHERE (map_id, size, team) > (?, ?, ?) ORDER BY map_id, size, team LIMIT 1 OFFSET ?', ...cur, Math.max(0, rows - 1));
      const upTo = end ? ' AND (c.map_id, c.size, c.team) <= (?, ?, ?)' : '';
      /* (only rows not there yet: a team a write touched meanwhile was carried over by the triggers, from the same data) */
      sql.run(`INSERT INTO run_clears_b (map_id, size, hash, team, members, at, saved, ticks, removed, approx)
        SELECT c.map_id, c.size, c.hash, c.team, c.members, c.at, c.at, c.ticks, ${HELD_OFF}, 0
        FROM run_clears c WHERE (c.map_id, c.size, c.team) > (?, ?, ?)${upTo}
        ON CONFLICT (map_id, size, hash, team) DO NOTHING`, ...cur, ...(end ? [end.map_id, end.size, end.team] : []));
      if (end) sql.run("INSERT INTO clears_migration (k, v) VALUES ('copy', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify([end.map_id, end.size, end.team]));
      else sql.run("INSERT INTO clears_migration (k, v) VALUES ('fill', '') ON CONFLICT (k) DO UPDATE SET v = excluded.v");
      return false;
    }
    /* phase 2, `rows` of run_times a step in its key order (map, period, size, team), keys written since the
       carry-over began left out: a team's times in other periods may fall in a later step, so a rebuilt clear keeps
       the oldest seen, and a clear written as new since then becomes a rebuilt one at the time read here. (An earlier
       build kept the last map done as the cursor: every map up to it is done) */
    const cur: TimeKey = !at.v ? ['', '', -1, ''] : at.v.startsWith('[') ? (JSON.parse(at.v) as TimeKey) : [at.v, '\u{10ffff}', Number.MAX_SAFE_INTEGER, ''];
    const end = sql.get<{ map_id: string; period: string; size: number; team: string }>('SELECT map_id, period, size, team FROM run_times WHERE (map_id, period, size, team) > (?, ?, ?, ?) ORDER BY map_id, period, size, team LIMIT 1 OFFSET ?', ...cur, Math.max(0, rows - 1));
    sql.run(`INSERT INTO run_clears_b (map_id, size, hash, team, members, at, saved, ticks, approx)
      SELECT map_id, size, hash, team, members, MIN(at), MIN(at), ticks, 1 FROM run_times WHERE (map_id, period, size, team) > (?, ?, ?, ?)${end ? ' AND (map_id, period, size, team) <= (?, ?, ?, ?)' : ''} AND held = 0 AND NOT ${skipped('run_times')} GROUP BY map_id, size, hash, team
      ON CONFLICT (map_id, size, hash, team) DO UPDATE SET members = excluded.members, at = excluded.at, saved = excluded.saved, ticks = excluded.ticks, approx = 1 WHERE ${older('excluded.at')}`, ...cur, ...(end ? [end.map_id, end.period, end.size, end.team] : []));
    if (!end) {
      sql.run("INSERT INTO clears_migration (k, v) VALUES ('done', '1') ON CONFLICT (k) DO NOTHING");
      return true;
    }
    sql.run("UPDATE clears_migration SET v = ? WHERE k = 'fill'", JSON.stringify([end.map_id, end.period, end.size, end.team]));
    return false;
  };
  const done = sql.tx ? sql.tx(step) : step();
  if (done) ready.add(sql);
  return done;
}

/* everyone who made a map (none for a built-in one): its maker now, every account ever credited as its co-editor and
   everyone who owned it before (rec_owner), and its credited co-editors now (coEditors.ts) */
export function makersOf(db: Db, id: string): Set<number> {
  const out = new Set<number>();
  if (!id.startsWith('u-')) return out;
  const a = db.mapById(id)?.author_id;
  if (a != null) out.add(a);
  for (const r of db.sql.all<{ user_id: number }>('SELECT user_id FROM rec_owner WHERE map_id = ?', id)) out.add(r.user_id);
  try {
    for (const e of editorIdsOf(db.sql, id)) out.add(e);
  } catch {
    /* no shares yet */
  }
  return out;
}

/* ---------- names ---------- */

/* a name as the profile rules allow: null for an account under 13, waiting to be deleted, banned, or gone */
export function shownName(u: UserRow | undefined, now = Date.now()): { name: string | null; display?: string | null } {
  if (!u || profileHidden(u) || (u.banned_until ?? 0) > now) return { name: null };
  return { name: u.name, display: u.display_name ?? null };
}
function who(db: Db, members: string, now: number): CourseWho {
  const ids = members.split(',').map(Number);
  const ws = ids.map((id) => shownName(db.userById(id), now));
  return { ...ws[0], ...(ws.length > 1 ? { members: ws } : {}) };
}

/* ---------- reads ---------- */

type TimeRow = { team: string; members: string; ticks: number; at: number };

/* how many all-time rows on this map version are ahead of a time set at `at` (one statement; see the header) */
function aheadOf(sql: Sql, mapId: string, size: number, hash: string, ticks: number, at: number): number {
  const c = ticks >> 12, b = ticks >> 6;
  const r = sql.get<{ n: number }>(
    `SELECT
       (SELECT COALESCE(SUM(n), 0) FROM run_rank_c WHERE map_id = ? AND size = ? AND hash = ? AND c < ?)
     + (SELECT COALESCE(SUM(n), 0) FROM run_rank_b WHERE map_id = ? AND size = ? AND hash = ? AND b >= ? AND b < ?)
     + (SELECT COALESCE(SUM(n), 0) FROM run_rank_t WHERE map_id = ? AND size = ? AND hash = ? AND ticks >= ? AND ticks < ?)
     + (SELECT COUNT(*) FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ? AND ticks = ? AND at < ? AND held = 0) n`,
    mapId, size, hash, c, mapId, size, hash, c << 6, b, mapId, size, hash, b << 6, ticks, mapId, size, hash, ticks, at,
  );
  return Number(r?.n ?? 0);
}
/* everyone with a time on this map version at this size (at most 9 rows read) */
function finishersOf(sql: Sql, mapId: string, size: number, hash: string): number {
  return Number(sql.get<{ n: number }>('SELECT COALESCE(SUM(n), 0) n FROM run_rank_c WHERE map_id = ? AND size = ? AND hash = ?', mapId, size, hash)?.n ?? 0);
}

/* a board's first clear: the earliest shown on that board (hash: the map version and rule set) and not taken down or
   held again, by anyone who did not make the map (makersOf). One read of run_clears_b_first in order (the date, a
   rebuilt date before a true one at the same instant, when the run was played, the account id as a number), a maker's
   clear skipped there with the read going on. approx 1: its date was rebuilt (the clear itself may be older; it earns
   no first-clear points). saved: when the run was played (a released run is shown later). Until run_clears_b is
   filled: main's run_clears on that board (one row per team: a team's clear on a later version is not there yet) */
export function firstClear(sql: Sql, mapId: string, size: number, hash: string, makers: ReadonlySet<number> = new Set()) {
  const not = [...makers].map(() => " AND (',' || team || ',') NOT LIKE ?").join('');
  const args = [mapId, size, hash, ...[...makers].map((m) => `%,${m},%`)];
  if (!clearsReady(sql)) return sql.get<TimeRow & { approx: number; saved: number }>(`SELECT team, members, at, ticks, 0 approx, at saved FROM run_clears WHERE map_id = ? AND size = ? AND removed = 0 AND hash = ?${not} ORDER BY at, ${TEAM_ORDER} LIMIT 1`, ...args) ?? null;
  return sql.get<TimeRow & { approx: number; saved: number }>(`SELECT team, members, at, ticks, approx, saved FROM run_clears_b WHERE map_id = ? AND size = ? AND hash = ? AND removed = 0${not} ORDER BY at, approx DESC, saved, ${TEAM_ORDER} LIMIT 1`, ...args) ?? null;
}

/* a board nobody can know the first clear of: someone besides its makers has a standing rebuilt clear there (its date
   is only the latest it can have been made, so a true date after another team's clear may not be first). No
   first-clear points there, whoever is named first. One probe of run_clears_b_approx (a board's rebuilt clears: the
   makers' ones skipped). Before the done mark: none (nothing is scored then) */
export function boardUncertain(sql: Sql, mapId: string, size: number, hash: string, makers: ReadonlySet<number> = new Set()): boolean {
  if (!clearsReady(sql)) return false;
  const not = [...makers].map(() => " AND (',' || team || ',') NOT LIKE ?").join('');
  return !!sql.get(`SELECT 1 FROM run_clears_b INDEXED BY run_clears_b_approx WHERE map_id = ? AND size = ? AND hash = ? AND approx = 1 AND removed <> 1${not} LIMIT 1`, mapId, size, hash, ...[...makers].map((m) => `%,${m},%`));
}

function courseClears(db: Db, def: MapDef, you: number | null, sizeIn = 1, now = Date.now()): CourseClears {
  const sql = db.sql;
  courseSchema(sql);
  const sizes = runSizes(def), size = sizes.includes(sizeIn) ? sizeIn : sizes[0] ?? 1;
  const hash = boardOf(def);
  const out: CourseClears = { mapId: def.id, size, finishers: finishersOf(sql, def.id, size, hash) };
  /* (this board's own: an edit or a new rule set starts with none; earlier boards keep theirs) */
  const f = firstClear(sql, def.id, size, hash, makersOf(db, def.id));
  const viewer = you ? db.userById(you) ?? null : null;
  const dated = (members: string) => members.split(',').every((m) => { const u = db.userById(Number(m)); return !u || daysShown(sql, u, viewer); });
  if (f) {
    /* (its date only where the profile rules show that player's activity times to this viewer, as everywhere else) */
    /* (approx: the date is rebuilt, the latest it can be: pages say "about") */
    out.first = { ...who(db, f.members, now), ...(dated(f.members) ? { at: f.at, ...(f.approx ? { approx: true as const } : {}) } : {}), ticks: f.ticks };
    if (you && f.team.split(',').includes(String(you))) out.youFirst = true;
  }
  const board = "FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ?";
  /* (the record: never a held run, runs.ts) */
  const rec = sql.get<TimeRow>(`SELECT team, members, ticks, at ${board} AND held = 0 ORDER BY ticks, at, ${TEAM_ORDER} LIMIT 1`, def.id, size, hash);
  /* (the record's date by the same rule: a private player's record is often their first clear, the same moment) */
  if (rec) out.record = { ...who(db, rec.members, now), ...(dated(rec.members) ? { at: rec.at } : {}), ticks: rec.ticks };
  if (you) {
    /* solo: the row by its key; a team board: your team's best there */
    const mine = size === 1
      ? sql.get<TimeRow & { hash: string; held: number }>("SELECT team, members, ticks, at, hash, held FROM run_times WHERE map_id = ? AND period = 'all' AND size = 1 AND team = ?", def.id, String(you))
      : sql.get<TimeRow & { hash: string; held: number }>(`SELECT team, members, ticks, at, hash, held ${board} AND (',' || team || ',') LIKE ? ORDER BY ticks, at LIMIT 1`, def.id, size, hash, `%,${you},%`);
    /* (your best waiting for staff, a held verified run: no place until it is released) */
    if (mine && mine.hash === hash && mine.held) out.you = { ticks: mine.ticks, at: mine.at, place: 0, held: true };
    else if (mine && mine.hash === hash) {
      const ahead = aheadOf(sql, def.id, size, hash, mine.ticks, mine.at);
      out.you = { ticks: mine.ticks, at: mine.at, place: ahead + 1 };
      if (ahead > 0) {
        /* one place up: a tie set earlier at your tick, else the slowest faster time */
        const up = sql.get<TimeRow>(`SELECT team, members, ticks, at ${board} AND ticks = ? AND at < ? AND held = 0 ORDER BY at DESC LIMIT 1`, def.id, size, hash, mine.ticks, mine.at)
          ?? sql.get<TimeRow>(`SELECT team, members, ticks, at ${board} AND ticks < ? AND held = 0 ORDER BY ticks DESC, at DESC LIMIT 1`, def.id, size, hash, mine.ticks);
        if (up) out.you.above = { ...who(db, up.members, now), ticks: up.ticks, place: ahead };
      }
    }
  }
  return out;
}

/* ---------- staff ---------- */

/* a cheated or broken run taken down: the account's times on the map at that size go (every period, so the board,
   the week and the place counts follow) and its clear is marked removed, so the next earliest is the first */
function takeDown(db: Db, mapId: string, size: number, userId: number): { times: number; clears: number } {
  courseSchema(db.sql);
  const on = `%,${userId},%`;
  const times = db.sql.run("DELETE FROM run_times WHERE map_id = ? AND size = ? AND (',' || team || ',') LIKE ?", mapId, size, on).changes;
  const clears = db.sql.run("UPDATE run_clears SET removed = 1 WHERE map_id = ? AND size = ? AND (',' || team || ',') LIKE ?", mapId, size, on).changes;
  /* (main's update above already took each of those teams' boards down through run_clears_b_down; this also reaches a
     team with no row left in run_clears. The team's boards by run_clears_b_team, a solo one by one probe) */
  const mine = size === 1 ? 'x.team = ?' : "(',' || x.team || ',') LIKE ?";
  db.sql.run(`UPDATE run_clears_b SET removed = 1 WHERE map_id = ? AND size = ? AND removed <> 1 AND (hash, team) IN (SELECT x.hash, x.team FROM run_clears_b x WHERE x.map_id = ? AND x.size = ? AND ${mine})`, mapId, size, mapId, size, size === 1 ? String(userId) : on);
  return { times, clears };
}

export async function courseRoute(ctx: { db: Db; user: UserRow | null; mapFor: (id: string) => MapDef | null; staff: (u: UserRow) => boolean }, req: Request, path: string, url: URL): Promise<Response | null> {
  if (!path.startsWith('/api/course/')) return null;
  const { db, user } = ctx;
  if (path === '/api/course/takedown') {
    if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
    if (!user || !ctx.staff(user)) return json(403, { error: 'Staff only.' });
    const b = (await req.json().catch(() => null)) as { mapId?: unknown; name?: unknown; size?: unknown; reason?: unknown } | null;
    const def = typeof b?.mapId === 'string' ? ctx.mapFor(b.mapId) : null;
    if (!def) return json(404, { error: 'No such map.' });
    const target = typeof b?.name === 'string' ? db.userByName(b.name) : undefined;
    if (!target) return json(404, { error: 'No such player.' });
    const size = runSizes(def).includes(Number(b?.size)) ? Number(b?.size) : 1;
    const reason = typeof b?.reason === 'string' ? b.reason.trim().slice(0, 200) : '';
    const r = takeDown(db, def.id, size, target.id);
    logStaff(db.sql, user, 'run takedown', { kind: 'user', ref: target.name, name: target.name, userId: target.id }, { detail: `${def.name} (${def.id})${size > 1 ? `, size ${size}` : ''}: ${r.times} times`, reason });
    return json(200, { ok: true, ...r });
  }
  if (req.method !== 'GET') return json(405, { error: 'Use GET.' });
  const id = decodeParam(path.slice('/api/course/'.length));
  if (id === null) return badParam('map id');
  const def = ctx.mapFor(id);
  if (!def || !isCourseMap(def) || def.mode === 'race') return json(404, { error: 'No such course.' });
  return json(200, courseClears(db, def, user?.id ?? null, Number(url.searchParams.get('size')) || 1));
}
