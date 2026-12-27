import type { Db, Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import { isCourseMap, runSizes } from '../shared/runs';
import { TEAM_ORDER, boardOf, readRulesNow } from '../shared/courseRules';
import { isDailyId, isGauntletId, isRandomCourseId } from '../shared/course';
import { RETIRED_COURSES } from '../shared/maps/courses';
import { FIRST_POINTS, RANK_PLACES, placePoints, type BoardVersion, type FirstClearRow, type RankRow, type Ranking, type Standing } from '../shared/courseRecords';
import { runsSchema } from './runs';
import { FILL_ROWS, boardUncertain, clearsReady, courseSchema, firstClear, makersOf, marksTidy, migrateClears, shownName, tidyMarks } from './courseClears';
import { pinsSchema } from './mapPins';
import { sharesSchema } from './mapShares';
import { daysShown } from './profileDays';
import { boardPage, pagedJson } from './boardPages';
import { PER, parsePage } from '../shared/paging';
import { decodeParam, badParam } from './decodeParam';

const READ_BUDGET = 250;
const STEP_BUDGET = 250;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const made = new WeakSet<object>();
const builtinChecked = new WeakSet<object>();
export function recordsSchema(sql: Sql) {
  if (made.has(sql)) return;
  made.add(sql);
  runsSchema(sql);
  courseSchema(sql);
  pinsSchema(sql);
  try {
    sharesSchema(sql);
  } catch {
    /* no drafts table (a bare test database) */
  }
  const had = !!sql.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rec_player'");
  sql.exec('CREATE TABLE IF NOT EXISTS rec_dirty (id INTEGER PRIMARY KEY, map_id TEXT NOT NULL UNIQUE)');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_bad (map_id TEXT PRIMARY KEY, at INTEGER NOT NULL, why TEXT NOT NULL) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_map (map_id TEXT PRIMARY KEY, hash TEXT NOT NULL) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_pts (map_id TEXT NOT NULL, user_id INTEGER NOT NULL, pts INTEGER NOT NULL, place INTEGER NOT NULL DEFAULT 0, fc INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (map_id, user_id)) WITHOUT ROWID');
  sql.exec('CREATE INDEX IF NOT EXISTS rec_pts_user ON rec_pts (user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_player (user_id INTEGER PRIMARY KEY, pts INTEGER NOT NULL, wr INTEGER NOT NULL, top INTEGER NOT NULL, fc INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS rec_player_rank ON rec_player (pts DESC, wr DESC, fc DESC, user_id, top)');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_count (k INTEGER PRIMARY KEY CHECK (k = 0), n INTEGER NOT NULL)');
  sql.exec('INSERT OR IGNORE INTO rec_count (k, n) SELECT 0, COUNT(*) FROM rec_player');
  sql.exec('CREATE TRIGGER IF NOT EXISTS rec_count_i AFTER INSERT ON rec_player BEGIN UPDATE rec_count SET n = n + 1 WHERE k = 0; END');
  sql.exec('CREATE TRIGGER IF NOT EXISTS rec_count_d AFTER DELETE ON rec_player BEGIN UPDATE rec_count SET n = n - 1 WHERE k = 0; END');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_first (map_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, ticks INTEGER NOT NULL, at INTEGER NOT NULL, name TEXT NOT NULL, approx INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID');
  try {
    /* (an earlier build's table: every course is scored again at the next start, which fills it) */
    sql.exec('ALTER TABLE rec_first ADD COLUMN approx INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  sql.exec('CREATE INDEX IF NOT EXISTS rec_first_at ON rec_first (at)');
  sql.exec('CREATE INDEX IF NOT EXISTS rec_first_user ON rec_first (user_id, at)');
  sql.exec('CREATE TABLE IF NOT EXISTS rec_featured (map_id TEXT PRIMARY KEY, hash TEXT NOT NULL, at INTEGER NOT NULL, by_id INTEGER) WITHOUT ROWID');
  /* when staff first featured each version (kept when a feature is cleared: featured again, a version keeps its time).
     A featured course's first-clear points need its true first clear made at or after it. (Two statements, never an
     upsert: inside an INSERT OR REPLACE on rec_featured that would turn into a replace) */
  const hadFeatAt = !!sql.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rec_feat_at'");
  sql.exec('CREATE TABLE IF NOT EXISTS rec_feat_at (map_id TEXT NOT NULL, hash TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (map_id, hash)) WITHOUT ROWID');
  const featAt = 'UPDATE rec_feat_at SET at = NEW.at WHERE map_id = NEW.map_id AND hash = NEW.hash AND at > NEW.at; INSERT INTO rec_feat_at (map_id, hash, at) SELECT NEW.map_id, NEW.hash, NEW.at WHERE NOT EXISTS (SELECT 1 FROM rec_feat_at WHERE map_id = NEW.map_id AND hash = NEW.hash);';
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_feat_at_i AFTER INSERT ON rec_featured BEGIN ${featAt} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_feat_at_u AFTER UPDATE ON rec_featured BEGIN ${featAt} END`);
  if (!hadFeatAt) sql.exec('INSERT OR IGNORE INTO rec_feat_at (map_id, hash, at) SELECT map_id, hash, at FROM rec_featured');
  /* each course's current board (version and rule set) and whether anyone but its makers has a standing clear on it:
     Uncleared reads it (courseList.ts, one key probe a map), the scorer keeps it with each course it scores */
  sql.exec('CREATE TABLE IF NOT EXISTS rec_board (map_id TEXT PRIMARY KEY, hash TEXT NOT NULL, cleared INTEGER NOT NULL) WITHOUT ROWID');
  /* (never INSERT OR IGNORE: inside an INSERT OR REPLACE on run_times it would turn into a replace and move the mark) */
  const mark = (id: string) => `INSERT INTO rec_dirty (map_id) SELECT ${id} WHERE ${id} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rec_dirty WHERE map_id = ${id});`;
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_ti AFTER INSERT ON run_times WHEN NEW.period = 'all' AND NEW.size = 1 BEGIN ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_tu AFTER UPDATE ON run_times WHEN (NEW.period = 'all' AND NEW.size = 1) OR (OLD.period = 'all' AND OLD.size = 1) BEGIN ${mark('OLD.map_id')} ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_td AFTER DELETE ON run_times WHEN OLD.period = 'all' AND OLD.size = 1 BEGIN ${mark('OLD.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_bi AFTER INSERT ON run_clears_b WHEN NEW.size = 1 BEGIN ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_bu AFTER UPDATE ON run_clears_b WHEN NEW.size = 1 OR OLD.size = 1 BEGIN ${mark('OLD.map_id')} ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_bd AFTER DELETE ON run_clears_b WHEN OLD.size = 1 BEGIN ${mark('OLD.map_id')} END`);
  /* a pin made, moved (a promoted version) or dropped: the board a course is read from may have changed */
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_pi AFTER INSERT ON map_pins BEGIN ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_pu AFTER UPDATE ON map_pins BEGIN ${mark('OLD.map_id')} ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_pd AFTER DELETE ON map_pins BEGIN ${mark('OLD.map_id')} END`);
  /* featured for records or not any more */
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_fi AFTER INSERT ON rec_featured BEGIN ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_fu AFTER UPDATE ON rec_featured BEGIN ${mark('NEW.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_fd AFTER DELETE ON rec_featured BEGIN ${mark('OLD.map_id')} END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_oi AFTER INSERT ON rec_owner BEGIN ${mark('NEW.map_id')} END`);
  /* anyone who saves a version of a published map, or of the maker's draft of it, is one of its makers from then on */
  try {
    sql.exec("CREATE TRIGGER IF NOT EXISTS rec_owner_vi AFTER INSERT ON map_versions WHEN NEW.by_id IS NOT NULL BEGIN INSERT INTO rec_owner (map_id, user_id) SELECT m.id, NEW.by_id FROM maps m WHERE (m.id = NEW.map_id OR m.id = (SELECT d.published FROM map_drafts d WHERE d.id = NEW.map_id)) AND m.id LIKE 'u-%' AND NOT EXISTS (SELECT 1 FROM rec_owner WHERE map_id = m.id AND user_id = NEW.by_id); END");
  } catch {
    /* no versions table yet (a bare test database) */
  }
  /* a published map edited, renamed, hidden, moved, deleted or restored: scored again (only one with a solo time:
     run_times' primary key, one probe), and an unreadable one tried again */
  const timed = (row: 'NEW' | 'OLD') => `EXISTS (SELECT 1 FROM run_times WHERE map_id = ${row}.id AND period = 'all' AND size = 1)`;
  try {
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_mi AFTER INSERT ON maps WHEN ${timed('NEW')} BEGIN ${mark('NEW.id')} END`);
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_mu AFTER UPDATE ON maps WHEN ${timed('NEW')} BEGIN ${mark('NEW.id')} DELETE FROM rec_bad WHERE map_id = NEW.id; END`);
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_md AFTER DELETE ON maps WHEN ${timed('OLD')} BEGIN ${mark('OLD.id')} END`);
  } catch {
    /* no maps table (a bare test database) */
  }
  /* a co-editor credited or not any more (coEditors.ts: a share's role, status or edited): the map it publishes to */
  const shareMark = (row: 'NEW' | 'OLD') => `INSERT INTO rec_dirty (map_id) SELECT d.published FROM map_drafts d WHERE d.id = ${row}.doc AND d.published IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rec_dirty WHERE map_id = d.published);`;
  try {
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_si AFTER INSERT ON map_shares BEGIN ${shareMark('NEW')} END`);
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_su AFTER UPDATE ON map_shares BEGIN ${shareMark('NEW')} END`);
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_dirty_sd AFTER DELETE ON map_shares BEGIN ${shareMark('OLD')} END`);
    /* every account ever credited as a co-editor of a published map stays one of its makers (rec_owner), after the
       maker ends the credit too (coEditors.ts CREDITED: an active editor share on the maker's draft that saved a change) */
    const credited = (row: 'NEW') => `INSERT INTO rec_owner (map_id, user_id) SELECT d.published, ${row}.user_id FROM map_drafts d JOIN maps m ON m.id = d.published WHERE d.id = ${row}.doc AND d.user_id = m.author_id AND ${row}.owner_id = m.author_id AND ${row}.role = 'editor' AND ${row}.status = 'active' AND ${row}.edited IS NOT NULL AND NOT EXISTS (SELECT 1 FROM rec_owner WHERE map_id = d.published AND user_id = ${row}.user_id);`;
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_owner_si AFTER INSERT ON map_shares BEGIN ${credited('NEW')} END`);
    sql.exec(`CREATE TRIGGER IF NOT EXISTS rec_owner_su AFTER UPDATE ON map_shares BEGIN ${credited('NEW')} END`);
  } catch {
    /* no drafts table (a bare test database) */
  }
  /* an erased account's scores go with it (its runs and clears went first, so its courses are marked) */
  sql.exec('CREATE TRIGGER IF NOT EXISTS rec_erase AFTER DELETE ON users BEGIN DELETE FROM rec_pts WHERE user_id = OLD.id; DELETE FROM rec_player WHERE user_id = OLD.id; DELETE FROM rec_first WHERE user_id = OLD.id; UPDATE rec_featured SET by_id = NULL WHERE by_id = OLD.id; END');
  if (!had) {
    sql.exec("INSERT INTO rec_dirty (map_id) SELECT DISTINCT map_id FROM run_times WHERE period = 'all' AND size = 1 AND map_id NOT IN (SELECT map_id FROM rec_dirty)");
    try {
      sql.exec('INSERT OR IGNORE INTO rec_owner (map_id, user_id) SELECT map_id, from_id FROM map_moves WHERE from_id IS NOT NULL');
    } catch {
      /* no moves yet */
    }
    /* and the co-editors credited now, and anyone else who saved a version of a published map (credits ended before) */
    try {
      sql.exec("INSERT OR IGNORE INTO rec_owner (map_id, user_id) SELECT d.published, s.user_id FROM map_shares s JOIN map_drafts d ON d.id = s.doc JOIN maps m ON m.id = d.published WHERE d.user_id = m.author_id AND s.owner_id = m.author_id AND s.role = 'editor' AND s.status = 'active' AND s.edited IS NOT NULL");
      sql.exec("INSERT OR IGNORE INTO rec_owner (map_id, user_id) SELECT v.map_id, v.by_id FROM map_versions v JOIN maps m ON m.id = v.map_id WHERE v.by_id IS NOT NULL AND v.by_id IS NOT m.author_id");
    } catch {
      /* no shares or versions yet */
    }
  }
}

/* which ids are built-in maps on offer (api.ts sets it at load: shared/maps BUILTIN_BY_ID, not removed by staff); none
   until then, so nothing counts by mistake */
let isBuiltin: (id: string) => boolean = () => false;
export function builtinCourses(fn: (id: string) => boolean) {
  isBuiltin = fn;
}

function hiddenBuiltins(db: Db): Set<string> {
  try {
    const v = JSON.parse(db.setting('hidden-maps') ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
const featuredHash = (sql: Sql, id: string) => sql.get<{ hash: string }>('SELECT hash FROM rec_featured WHERE map_id = ?', id)?.hash ?? null;

/* a course in the ranking (see the top), with who made it; null: it earns no points */
function countedCourse(db: Db, id: string, def: MapDef | null, hidden?: Set<string>): { makers: Set<number> } | null {
  if (!def || !isCourseMap(def) || def.mode === 'race' || !runSizes(def).includes(1)) return null;
  if (isDailyId(id) || isGauntletId(id) || isRandomCourseId(id) || RETIRED_COURSES.has(id)) return null;
  if (!id.startsWith('u-')) return isBuiltin(id) && !(hidden ?? hiddenBuiltins(db)).has(id) ? { makers: new Set() } : null;
  const row = db.mapById(id);
  if (!row || (row.visibility ?? 'public') !== 'public') return null;
  if (featuredHash(db.sql, id) !== boardOf(def)) return null;
  return { makers: makersOf(db, id) };
}

type Plan = { next: Map<number, { pts: number; place: number; fc: number }>; first: { user: number; ticks: number; at: number; approx: number } | null; hash: string | null; name: string; board: { hash: string; cleared: number } | null };
/* what a course should score now (reads only; throws only on a map it cannot read) */
function planOf(db: Db, mapId: string, mapFor: (id: string) => MapDef | null, hidden: Set<string>): Plan {
  const sql = db.sql;
  const out: Plan = { next: new Map(), first: null, hash: null, name: mapId, board: null };
  const def = mapFor(mapId);
  /* its current board, cleared or not by anyone but its makers (rec_board, for Uncleared) */
  if (def && isCourseMap(def) && def.mode !== 'race' && runSizes(def).includes(1)) {
    const hash = boardOf(def);
    out.board = { hash, cleared: firstClear(sql, mapId, 1, hash, makersOf(db, mapId)) ? 1 : 0 };
  }
  /* (a community course nobody featured earns nothing) */
  if (mapId.startsWith('u-') && !featuredHash(sql, mapId)) return out;
  const c = countedCourse(db, mapId, def, hidden);
  if (!c || !def) return out;
  out.hash = boardOf(def);
  out.name = def.name ?? mapId;
  const top = sql.all<{ team: string }>(`SELECT team FROM run_times WHERE map_id = ? AND period = 'all' AND size = 1 AND hash = ? AND held = 0 ORDER BY ticks, at, ${TEAM_ORDER} LIMIT ?`, mapId, out.hash, RANK_PLACES);
  top.forEach((r, i) => {
    const uid = Number(r.team);
    if (Number.isInteger(uid) && !c.makers.has(uid)) out.next.set(uid, { pts: placePoints(i + 1), place: i + 1, fc: 0 });
  });
  /* (the first clear on the board that counts: the featured version under today's rule set; a clear on another board
     stays that board's. It is the course's first clear everywhere: the card, the newest list, the profile) */
  const f = firstClear(sql, mapId, 1, out.hash, c.makers);
  const fu = f ? Number(f.team) : NaN;
  if (f && Number.isInteger(fu) && !c.makers.has(fu)) {
    out.first = { user: fu, ticks: f.ticks, at: f.at, approx: f.approx ? 1 : 0 };
    /* its points: none on a board with a standing rebuilt clear by anyone but its makers, on any course, whoever is
       first (a rebuilt date is the latest that clear can have been made: it may be older than every true one there;
       the first clear itself rebuilt is one such board); on a featured course only when the run was played at or after
       staff first featured the version (a held run released later was played when it was saved); else nobody has
       first-clear points there */
    const since = mapId.startsWith('u-') ? Number(sql.get<{ at: number }>('SELECT at FROM rec_feat_at WHERE map_id = ? AND hash = ?', mapId, out.hash)?.at ?? sql.get<{ at: number }>('SELECT at FROM rec_featured WHERE map_id = ?', mapId)?.at ?? 0) : 0;
    if (!f.approx && (!since || f.saved >= since) && !boardUncertain(sql, mapId, 1, out.hash, c.makers)) {
      const was = out.next.get(fu) ?? { pts: 0, place: 0, fc: 0 };
      out.next.set(fu, { ...was, pts: was.pts + FIRST_POINTS, fc: 1 });
    }
  }
  return out;
}

/* the writes for one course, in an order that is right if it stops anywhere (see the top); statements run */
function writePlan(db: Db, mapId: string, p: Plan): number {
  const sql = db.sql;
  let n = 0;
  const old = sql.all<{ user_id: number }>('SELECT user_id FROM rec_pts WHERE map_id = ?', mapId).map((r) => r.user_id);
  n++;
  for (const [uid, v] of p.next) {
    sql.run('INSERT INTO rec_pts (map_id, user_id, pts, place, fc) VALUES (?, ?, ?, ?, ?) ON CONFLICT (map_id, user_id) DO UPDATE SET pts = excluded.pts, place = excluded.place, fc = excluded.fc', mapId, uid, v.pts, v.place, v.fc);
    n++;
  }
  for (const uid of old) {
    if (p.next.has(uid)) continue;
    sql.run('UPDATE rec_pts SET pts = 0, place = 0, fc = 0 WHERE map_id = ? AND user_id = ?', mapId, uid);
    n++;
  }
  if (p.board) sql.run('INSERT INTO rec_board (map_id, hash, cleared) VALUES (?, ?, ?) ON CONFLICT (map_id) DO UPDATE SET hash = excluded.hash, cleared = excluded.cleared', mapId, p.board.hash, p.board.cleared);
  else sql.run('DELETE FROM rec_board WHERE map_id = ?', mapId);
  n++;
  if (p.hash) sql.run('INSERT INTO rec_map (map_id, hash) VALUES (?, ?) ON CONFLICT (map_id) DO UPDATE SET hash = excluded.hash', mapId, p.hash);
  else sql.run('DELETE FROM rec_map WHERE map_id = ?', mapId);
  if (p.first) sql.run('INSERT INTO rec_first (map_id, user_id, ticks, at, name, approx) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (map_id) DO UPDATE SET user_id = excluded.user_id, ticks = excluded.ticks, at = excluded.at, name = excluded.name, approx = excluded.approx', mapId, p.first.user, p.first.ticks, p.first.at, p.name, p.first.approx);
  else sql.run('DELETE FROM rec_first WHERE map_id = ?', mapId);
  n += 2;
  for (const uid of new Set([...old, ...p.next.keys()])) {
    const s = sql.get<{ pts: number | null; wr: number | null; top: number | null; fc: number | null }>('SELECT SUM(pts) pts, SUM(place = 1) wr, SUM(place BETWEEN 1 AND ?) top, SUM(fc) fc FROM rec_pts WHERE user_id = ?', RANK_PLACES, uid);
    const pts = Number(s?.pts ?? 0);
    if (pts > 0 && db.userById(uid)) sql.run('INSERT INTO rec_player (user_id, pts, wr, top, fc) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET pts = excluded.pts, wr = excluded.wr, top = excluded.top, fc = excluded.fc', uid, pts, Number(s?.wr ?? 0), Number(s?.top ?? 0), Number(s?.fc ?? 0));
    else sql.run('DELETE FROM rec_player WHERE user_id = ?', uid);
    n += 3;
  }
  sql.run('DELETE FROM rec_pts WHERE map_id = ? AND pts = 0', mapId);
  sql.run('DELETE FROM rec_dirty WHERE map_id = ?', mapId);
  return n + 2;
}

/* one course scored again (see the top); idempotent. Statements run, or -1 for a map it could not read (rec_bad) */
function scoreMap(db: Db, mapId: string, mapFor: (id: string) => MapDef | null, hidden = hiddenBuiltins(db)): number {
  const sql = db.sql;
  let p: Plan;
  try {
    p = planOf(db, mapId, mapFor, hidden);
  } catch (e) {
    /* one stored map that does not read (a def that is not JSON, or not a map: a SyntaxError or TypeError while
       reading it): left out and listed to staff; the map's next write marks it again. Anything else stops the pass
       with the course still marked, for the next one */
    if (!(e instanceof SyntaxError || e instanceof TypeError)) throw e;
    const why = String((e as Error)?.message ?? e).slice(0, 200);
    console.error('records: unreadable map', mapId, why);
    sql.run('INSERT INTO rec_bad (map_id, at, why) VALUES (?, ?, ?) ON CONFLICT (map_id) DO UPDATE SET at = excluded.at, why = excluded.why', mapId, Date.now(), why);
    sql.run('DELETE FROM rec_dirty WHERE map_id = ?', mapId);
    return -1;
  }
  return sql.tx ? sql.tx(() => writePlan(db, mapId, p)) : writePlan(db, mapId, p);
}

/* marked courses, oldest first, until `budget` statements are spent (at least one course); how many wait after. Once
   a World start every scored course and every featured one is marked, so each is checked against this build (retired,
   hidden, a hash the code now makes differently) as it is scored: a few dozen built-in courses and the featured ones */
export function scoreMaps(db: Db, mapFor: (id: string) => MapDef | null, budget = READ_BUDGET): { done: number; left: number; spent: number } {
  const sql = db.sql;
  recordsSchema(sql);
  const hidden = hiddenBuiltins(db);
  let spent = 0;
  /* main's clears are carried into run_clears_b first, a bounded step a call (courseClears.ts migrateClears); scoring
     waits for the done mark */
  if (!clearsReady(sql)) {
    migrateClears(sql);
    if (!clearsReady(sql)) return { done: 0, left: 1 + Number(sql.get<{ n: number }>('SELECT COUNT(*) n FROM rec_dirty')?.n ?? 0), spent: FILL_ROWS / 10 };
  }
  /* the carry-over's marks, no longer read by anything, deleted in chunks (courseClears.ts tidyMarks) */
  if (!marksTidy(sql)) {
    tidyMarks(sql);
    spent += 2;
  }
  if (!builtinChecked.has(sql)) {
    /* (one statement, nothing read: each is checked when it is scored, within the budget) */
    builtinChecked.add(sql);
    sql.run('INSERT INTO rec_dirty (map_id) SELECT map_id FROM (SELECT map_id FROM rec_map UNION SELECT map_id FROM rec_featured) WHERE map_id NOT IN (SELECT map_id FROM rec_dirty)');
    spent += 1;
  }
  /* boards read at another rule set than last time: every course's board moved (rec_board, for Uncleared); one key read
     a call */
  const rules = String(readRulesNow());
  if (sql.get<{ v: string }>("SELECT v FROM clears_migration WHERE k = 'rules'")?.v !== rules) {
    sql.run('INSERT INTO rec_dirty (map_id) SELECT map_id FROM rec_board WHERE map_id NOT IN (SELECT map_id FROM rec_dirty)');
    sql.run("INSERT INTO clears_migration (k, v) VALUES ('rules', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", rules);
  }
  spent += 1;
  let done = 0;
  while (spent < budget || done === 0) {
    const ids = sql.all<{ map_id: string }>('SELECT map_id FROM rec_dirty ORDER BY id LIMIT 8').map((r) => r.map_id);
    if (!ids.length) break;
    for (const id of ids) {
      const n = scoreMap(db, id, mapFor, hidden);
      /* (the writes it counted, plus its reads: about 14 for a counted course, 4 for one that is not: its map read and
         its board's first clear) */
      spent += n < 0 ? 4 : n + (n > 8 ? 14 : 4);
      done++;
      if (spent >= budget) break;
    }
  }
  return { done, left: Number(sql.get<{ n: number }>('SELECT COUNT(*) n FROM rec_dirty')?.n ?? 0), spent };
}

/* World's alarm (worker.ts): one step of the background scoring; true while courses wait */
export function recordsStep(db: Db, mapFor: (id: string) => MapDef | null): boolean {
  if (!db.sql.get<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'rec_dirty'")) {
    recordsSchema(db.sql);
  }
  return scoreMaps(db, mapFor, STEP_BUDGET).left > 0 || !marksTidy(db.sql);
}

const rankOf = (sql: Sql, pts: number) => 1 + Number(sql.get<{ n: number }>('SELECT COUNT(*) n FROM rec_player WHERE pts > ?', pts)?.n ?? 0);

/* a ranking page: places shared on equal points (1, 2, 2, 4). One walk of rec_player_rank (covering: no table read,
   no sort) to the page, the total from rec_count */
function ranking(db: Db, page: number, you: number | null, left: number): Ranking {
  const sql = db.sql;
  const p = boardPage((at) => sql.all<{ user_id: number; pts: number; wr: number; top: number; fc: number; total_n: number }>('SELECT user_id, pts, wr, top, fc, (SELECT n FROM rec_count WHERE k = 0) total_n FROM rec_player ORDER BY pts DESC, wr DESC, fc DESC, user_id LIMIT ? OFFSET ?', at.limit, at.offset), page, PER.rows);
  let rank = 0, prev = -1;
  const rows: RankRow[] = p.rows.map((r, i) => {
    if (r.pts !== prev) rank = i === 0 ? rankOf(sql, r.pts) : p.from + i + 1;
    prev = r.pts;
    return { rank, ...shownName(db.userById(r.user_id)), pts: r.pts, wr: r.wr, top: r.top, fc: r.fc };
  });
  const out: Ranking = { ...pagedJson({ ...p, rows }), pending: left };
  if (you) {
    const m = sql.get<{ pts: number; wr: number; top: number; fc: number }>('SELECT pts, wr, top, fc FROM rec_player WHERE user_id = ?', you);
    if (m) out.you = { rank: rankOf(sql, m.pts), pts: m.pts, wr: m.wr, top: m.top, fc: m.fc };
  }
  return out;
}

/* a player's standing and first clears (newest first, 100 at most); `at` left out for a viewer the profile rules keep
   their activity times from */
function standing(db: Db, u: UserRow, viewer: UserRow | null): Standing {
  const sql = db.sql;
  const m = sql.get<{ pts: number; wr: number; top: number; fc: number }>('SELECT pts, wr, top, fc FROM rec_player WHERE user_id = ?', u.id);
  const times = daysShown(sql, u, viewer);
  const firsts: FirstClearRow[] = sql.all<{ map_id: string; ticks: number; at: number; name: string; approx: number }>('SELECT map_id, ticks, at, name, approx FROM rec_first WHERE user_id = ? ORDER BY at DESC LIMIT 100', u.id)
    .map((r) => ({ mapId: r.map_id, mapName: r.name, ticks: r.ticks, name: u.name, display: u.display_name ?? null, ...(times ? { at: r.at, ...(r.approx ? { approx: true as const } : {}) } : {}) }));
  return { pts: m?.pts ?? 0, rank: m ? rankOf(sql, m.pts) : null, wr: m?.wr ?? 0, top: m?.top ?? 0, fc: m?.fc ?? 0, firsts };
}

/* the newest first clears on counted courses (a player the profile rules hide shows as a player; the date only where
   the profile rules show that player's activity times to this viewer, as on a profile and a course's card) */
function newestFirsts(db: Db, viewer: UserRow | null, n = 10): FirstClearRow[] {
  return db.sql.all<{ map_id: string; user_id: number; ticks: number; at: number; name: string; approx: number }>('SELECT map_id, user_id, ticks, at, name, approx FROM rec_first ORDER BY at DESC LIMIT ?', n)
    .map((r) => {
      const u = db.userById(r.user_id);
      return { mapId: r.map_id, mapName: r.name, ticks: r.ticks, ...(u && daysShown(db.sql, u, viewer) ? { at: r.at, ...(r.approx ? { approx: true as const } : {}) } : {}), ...shownName(u) };
    });
}

/* a course's boards by map version: the current one first, then the others by their record's date, newest first (20
   at most). Counts from courseClears.ts run_rank_c (at most 9 rows a version), each record one indexed LIMIT 1 */
function boardVersions(db: Db, def: MapDef, size: number): BoardVersion[] {
  const sql = db.sql;
  const cur = boardOf(def);
  const vs = sql.all<{ hash: string; n: number }>('SELECT hash, SUM(n) n FROM run_rank_c WHERE map_id = ? AND size = ? GROUP BY hash HAVING SUM(n) > 0 LIMIT 50', def.id, size);
  if (!vs.some((v) => v.hash === cur)) vs.push({ hash: cur, n: 0 });
  const out = vs.map((v): BoardVersion => {
    const r = sql.get<{ members: string; ticks: number; at: number }>(`SELECT members, ticks, at FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ? AND held = 0 ORDER BY ticks, at, ${TEAM_ORDER} LIMIT 1`, def.id, size, v.hash);
    return { hash: v.hash, current: v.hash === cur, finishers: Math.max(0, Number(v.n)), ...(r ? { record: { ...shownName(db.userById(Number(r.members.split(',')[0]))), ticks: r.ticks, at: r.at } } : {}) };
  });
  return out.sort((a, b) => Number(b.current) - Number(a.current) || (b.record?.at ?? 0) - (a.record?.at ?? 0)).slice(0, 20);
}

/* one version's times, 25 a page (team boards: every member's name) */
function versionBoard(db: Db, def: MapDef, hash: string, size: number, page: number) {
  const p = boardPage((at) => db.sql.all<{ members: string; ticks: number; at: number; total_n: number }>(
    `SELECT members, ticks, at, COUNT(*) OVER () total_n FROM run_times WHERE map_id = ? AND period = 'all' AND size = ? AND hash = ? AND held = 0 ORDER BY ticks, at, ${TEAM_ORDER} LIMIT ? OFFSET ?`,
    def.id, size, hash, at.limit, at.offset,
  ), page, PER.rows);
  const rows = p.rows.map((r, i) => {
    const ws = r.members.split(',').map((id) => shownName(db.userById(Number(id))));
    return { rank: p.from + i + 1, ...ws[0], ...(ws.length > 1 ? { members: ws } : {}), ticks: r.ticks, at: r.at };
  });
  return { ...pagedJson({ ...p, rows }), size, hash, current: hash === boardOf(def) };
}

export async function recordsRoute(ctx: { db: Db; user: UserRow | null; mapFor: (id: string) => MapDef | null }, req: Request, path: string, url: URL): Promise<Response | null> {
  if (!path.startsWith('/api/records/')) return null;
  if (req.method !== 'GET') return json(405, { error: 'Use GET.' });
  const { db, user, mapFor } = ctx;
  recordsSchema(db.sql);
  const parts = path.slice('/api/records/'.length).split('/').map(decodeParam);
  if (parts.includes(null)) return badParam('map id');
  const seg = parts as string[];
  if (seg[0] === 'players' && seg.length === 1) {
    const { left } = scoreMaps(db, mapFor);
    return json(200, ranking(db, parsePage(url.searchParams.get('page')), user?.id ?? null, left));
  }
  if (seg[0] === 'firsts' && seg.length === 1) {
    scoreMaps(db, mapFor);
    return json(200, { rows: newestFirsts(db, user) });
  }
  if (seg[0] === 'user' && seg[1]) {
    const u = db.userByName(seg[1]);
    if (!u || !shownName(u).name) return json(404, { error: 'No such player.' });
    scoreMaps(db, mapFor);
    return json(200, standing(db, u, user));
  }
  if ((seg[0] === 'versions' || seg[0] === 'board') && seg[1]) {
    const def = mapFor(seg[1]);
    if (!def || !isCourseMap(def) || def.mode === 'race') return json(404, { error: 'No such course.' });
    const sizes = runSizes(def), sizeIn = Number(url.searchParams.get('size')) || 1, size = sizes.includes(sizeIn) ? sizeIn : sizes[0] ?? 1;
    if (seg[0] === 'versions') return json(200, { versions: boardVersions(db, def, size), size });
    const v = url.searchParams.get('v') ?? '';
    if (!/^[0-9a-z]{2,32}(\.r\d{1,3})?$/.test(v)) return json(400, { error: 'Which version?' });
    return json(200, versionBoard(db, def, v, size, parsePage(url.searchParams.get('page'))));
  }
  return json(404, { error: 'Not found.' });
}

