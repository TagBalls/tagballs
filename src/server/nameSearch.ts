/* Player search (GET /api/users/search) from an index instead of two LIKE '%q%' scans of every account.

   name_sfx holds every suffix of each account's name and display name, lowercased the way LIKE folds case (ASCII
   only: SQLite's lower() without ICU), one row per (suffix, account). "q appears in the name" is "q starts one of its
   suffixes", which is a range on the primary key: the same accounts as name LIKE '%q%' OR display_name LIKE '%q%',
   found by index. Triggers on users keep it current for every write path (sign-up, rename, display name, deletion).
   Names are at most 16 characters (shared/names.ts); suffixes are kept from the first SFX_MAX characters.

   Storage layout, so behind a switch: the Worker variable TAGBALLS_NAME_SEARCH ("1", wrangler.jsonc vars; World
   passes it in with setNameSearch before its database opens), or for Node TAGBALLS_NAME_SEARCH=true on globalThis
   (tests) or =1 in the environment. Off: the two LIKE scans, and a table built earlier is left as it is (its
   triggers keep it current, so turning it on again needs no rebuild).

   Building it: the triggers go in at once, then the existing accounts are filled in. World does that in the
   background (nameIndexStep from its alarm, NAME_STEP accounts a step by id, the high-water mark in site_settings),
   serving the LIKE scans until the last step marks it ready, so turning it on never stalls a request. Node (tests,
   the local server) builds it in one statement when the database opens. */
import type { Sql } from './db';

const flagHost = globalThis as { TAGBALLS_NAME_SEARCH?: boolean; process?: { env?: Record<string, string | undefined> } };
/* World's variable (setNameSearch) and whether it builds in the background */
let workerFlag: boolean | undefined;
let background = false;
export function setNameSearch(v: string | undefined, inBackground = true) {
  workerFlag = v === '1' || v === 'true';
  background = inBackground;
}
const nameSearchOn = () => flagHost.TAGBALLS_NAME_SEARCH ?? workerFlag ?? flagHost.process?.env?.TAGBALLS_NAME_SEARCH === '1';
const SFX_MAX = 64;
const NAME_STEP = 2000;
const AT_KEY = 'name-sfx-at', READY_KEY = 'name-sfx';
/* (sfx, account) pairs for one row's name and display name, from the nums helper table */
const pairs = (row: 'NEW' | 'OLD') =>
  `SELECT substr(lower(${row}.name), n), ${row}.id FROM name_nums WHERE n <= length(${row}.name)
   UNION SELECT substr(lower(${row}.display_name), n), ${row}.id FROM name_nums WHERE ${row}.display_name IS NOT NULL AND n <= length(${row}.display_name)`;
/* every account's pairs, or those with ids in (lo, hi] */
const fill = (sql: Sql, lo = -1, hi = Number.MAX_SAFE_INTEGER) =>
  sql.run(`INSERT OR IGNORE INTO name_sfx (sfx, user_id)
    SELECT substr(lower(u.name), n.n), u.id FROM users u JOIN name_nums n ON n.n <= length(u.name) WHERE u.id > ? AND u.id <= ?
    UNION SELECT substr(lower(u.display_name), n.n), u.id FROM users u JOIN name_nums n ON u.display_name IS NOT NULL AND n.n <= length(u.display_name) WHERE u.id > ? AND u.id <= ?`, lo, hi, lo, hi);
const settingOf = (sql: Sql, key: string) => sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', key)?.value ?? null;
const putSetting = (sql: Sql, key: string, value: string) =>
  sql.run('INSERT INTO site_settings (key, value, updated) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated', key, value, Date.now());

/* databases whose index is complete (checked once per database; the last build step sets it) */
const built = new WeakMap<Sql, boolean>();
export const nameIndexed = (sql: Sql) => {
  if (!nameSearchOn()) return false;
  let b = built.get(sql);
  if (b === undefined) built.set(sql, (b = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'name_sfx'") && settingOf(sql, AT_KEY) === null));
  return b;
};

export function nameSearchSchema(sql: Sql) {
  if (!nameSearchOn()) return;
  built.delete(sql);
  const had = !!sql.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'name_sfx'");
  /* (the high-water mark before the table: a table without one is complete, as the one-statement build leaves it) */
  if (!had && background) putSetting(sql, AT_KEY, '0');
  sql.exec('CREATE TABLE IF NOT EXISTS name_nums (n INTEGER PRIMARY KEY)');
  sql.exec(`INSERT OR IGNORE INTO name_nums (n) VALUES ${Array.from({ length: SFX_MAX }, (_, i) => `(${i + 1})`).join(',')}`);
  sql.exec('CREATE TABLE IF NOT EXISTS name_sfx (sfx TEXT NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (sfx, user_id)) WITHOUT ROWID');
  sql.exec(`CREATE TRIGGER IF NOT EXISTS name_sfx_ins AFTER INSERT ON users BEGIN INSERT OR IGNORE INTO name_sfx (sfx, user_id) ${pairs('NEW')}; END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS name_sfx_upd AFTER UPDATE OF name, display_name ON users
    WHEN OLD.name IS NOT NEW.name OR OLD.display_name IS NOT NEW.display_name
    BEGIN
      DELETE FROM name_sfx WHERE user_id = OLD.id AND sfx IN (SELECT substr(lower(OLD.name), n) FROM name_nums WHERE n <= length(OLD.name)
        UNION SELECT substr(lower(OLD.display_name), n) FROM name_nums WHERE OLD.display_name IS NOT NULL AND n <= length(OLD.display_name));
      INSERT OR IGNORE INTO name_sfx (sfx, user_id) ${pairs('NEW')};
    END`);
  sql.exec(`CREATE TRIGGER IF NOT EXISTS name_sfx_del AFTER DELETE ON users BEGIN
      DELETE FROM name_sfx WHERE user_id = OLD.id AND sfx IN (SELECT substr(lower(OLD.name), n) FROM name_nums WHERE n <= length(OLD.name)
        UNION SELECT substr(lower(OLD.display_name), n) FROM name_nums WHERE OLD.display_name IS NOT NULL AND n <= length(OLD.display_name));
    END`);
  if (!had && !background) fill(sql);
}

/* filling in the background, not finished yet */
export const nameIndexPending = (sql: Sql) => nameSearchOn() && settingOf(sql, AT_KEY) !== null;

/* One background step (World's alarm): fill in the next NAME_STEP accounts by id; the last one marks the index
   complete (the high-water mark goes, nameIndexed turns on). Accounts made or renamed meanwhile are kept by the
   triggers, so filling them again changes nothing. true: more to do. */
export function nameIndexStep(sql: Sql): boolean {
  if (!nameSearchOn()) return false;
  const at = settingOf(sql, AT_KEY);
  if (at === null) return false;
  const lo = Number(at) || 0;
  const hi = sql.get<{ id: number }>('SELECT id FROM users WHERE id > ? ORDER BY id LIMIT 1 OFFSET ?', lo, NAME_STEP - 1)?.id ?? null;
  if (hi === null) {
    fill(sql, lo);
    sql.run('DELETE FROM site_settings WHERE key = ?', AT_KEY);
    putSetting(sql, READY_KEY, String(Date.now()));
    built.set(sql, true);
    return false;
  }
  fill(sql, lo, hi);
  putSetting(sql, AT_KEY, String(hi));
  return true;
}

/* LIKE's case folding: ASCII letters only */
const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
/* the key range for "a suffix starts with q": [q, q + the highest code point) */
export const sfxRange = (q: string): [string, string] => [fold(q), fold(q) + '\u{10FFFF}'];
