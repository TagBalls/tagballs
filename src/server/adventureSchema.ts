import type { Sql } from './db';

const GONE_KEEP_MS = 30 * 86_400_000;
export const CLOSED_WHY = 'course';
const ERASED_ADVENTURE = 'Deleted adventure';

const made = new WeakSet<object>();
const failed = new WeakSet<object>();
function adventuresSchema(sql: Sql) {
  if (made.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS adventures (id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL, name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'draft', live_ver INTEGER, draft_ver INTEGER, vers INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, wk TEXT NOT NULL DEFAULT '', wk_starts INTEGER NOT NULL DEFAULT 0, starts INTEGER NOT NULL DEFAULT 0, finishes INTEGER NOT NULL DEFAULT 0, clears INTEGER NOT NULL DEFAULT 0, why TEXT NOT NULL DEFAULT '')");
  sql.exec('CREATE INDEX IF NOT EXISTS adv_new ON adventures (state, created DESC, id DESC)');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_pop ON adventures (state, wk, wk_starts DESC, id DESC)');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_owner ON adventures (owner_id, updated DESC)');
  sql.exec('CREATE TABLE IF NOT EXISTS adventure_vers (adv_id INTEGER NOT NULL, ver INTEGER NOT NULL, def TEXT NOT NULL, hash TEXT NOT NULL, clear_ticks INTEGER, clear_hearts INTEGER, clear_at INTEGER, at INTEGER NOT NULL, board_n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (adv_id, ver)) WITHOUT ROWID');
  sql.exec('CREATE TABLE IF NOT EXISTS adventure_maps (map_id TEXT NOT NULL, adv_id INTEGER NOT NULL, ver INTEGER NOT NULL, mv INTEGER, PRIMARY KEY (map_id, adv_id, ver)) WITHOUT ROWID');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_maps_adv ON adventure_maps (adv_id, ver)');
  sql.exec("CREATE TABLE IF NOT EXISTS adventure_runs (id INTEGER PRIMARY KEY, adv_id INTEGER NOT NULL, ver INTEGER NOT NULL, hash TEXT NOT NULL DEFAULT '', user_id INTEGER NOT NULL, test INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'on', hearts INTEGER NOT NULL, at_node INTEGER, route TEXT NOT NULL DEFAULT '', ticks INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, flags TEXT NOT NULL DEFAULT '', open_node INTEGER, open_nonce TEXT, open_at INTEGER, started INTEGER NOT NULL, ended INTEGER)");
  for (const col of ["tried TEXT NOT NULL DEFAULT ''", 'open_seen INTEGER', 'open_key TEXT', 'open_check INTEGER', 'open_backs INTEGER NOT NULL DEFAULT 0']) {
    try {
      sql.exec(`ALTER TABLE adventure_runs ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('DROP INDEX IF EXISTS adv_run_open');
  sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS adv_run_one ON adventure_runs (adv_id, user_id, test) WHERE state = 'on'");
  sql.exec('CREATE INDEX IF NOT EXISTS adv_run_end ON adventure_runs (state, ended)');
  sql.exec("CREATE INDEX IF NOT EXISTS adv_run_plain ON adventure_runs (state, ended) WHERE flags = ''");
  sql.exec('CREATE TABLE IF NOT EXISTS adventure_budget (day INTEGER NOT NULL, user_id INTEGER NOT NULL, n INTEGER NOT NULL, ms INTEGER NOT NULL, PRIMARY KEY (day, user_id)) WITHOUT ROWID');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_budget_user ON adventure_budget (user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_run_age ON adventure_runs (state, started)');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_run_user ON adventure_runs (user_id)');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_run_adv ON adventure_runs (adv_id, ver)');
  sql.exec("CREATE TABLE IF NOT EXISTS adventure_best (adv_id INTEGER NOT NULL, ver INTEGER NOT NULL, user_id INTEGER NOT NULL, ticks INTEGER NOT NULL, hearts INTEGER NOT NULL, route TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, held INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (adv_id, ver, user_id)) WITHOUT ROWID");
  sql.exec('CREATE INDEX IF NOT EXISTS adv_board ON adventure_best (adv_id, ver, held, ticks, hearts DESC, at)');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_best_user ON adventure_best (user_id)');
  /* the board's count: one point write per row in or out (a held row is not on the board) */
  sql.exec('CREATE TRIGGER IF NOT EXISTS adv_best_ai AFTER INSERT ON adventure_best WHEN NEW.held = 0 BEGIN UPDATE adventure_vers SET board_n = board_n + 1 WHERE adv_id = NEW.adv_id AND ver = NEW.ver; END');
  sql.exec('CREATE TRIGGER IF NOT EXISTS adv_best_ad AFTER DELETE ON adventure_best WHEN OLD.held = 0 BEGIN UPDATE adventure_vers SET board_n = board_n - 1 WHERE adv_id = OLD.adv_id AND ver = OLD.ver; END');
  sql.exec('CREATE TRIGGER IF NOT EXISTS adv_best_au AFTER UPDATE OF held ON adventure_best WHEN OLD.held != NEW.held BEGIN UPDATE adventure_vers SET board_n = board_n + (CASE WHEN NEW.held = 0 THEN 1 ELSE -1 END) WHERE adv_id = NEW.adv_id AND ver = NEW.ver; END');
  sql.exec("CREATE TABLE IF NOT EXISTS adventure_held (adv_id INTEGER NOT NULL, ver INTEGER NOT NULL, user_id INTEGER NOT NULL, ticks INTEGER NOT NULL, hearts INTEGER NOT NULL, route TEXT NOT NULL DEFAULT '', flags TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, PRIMARY KEY (adv_id, ver, user_id)) WITHOUT ROWID");
  sql.exec('CREATE INDEX IF NOT EXISTS adv_held_user ON adventure_held (user_id)');
  /* accounts, not runs, for the clear rate (decision A): one row an account an adventure */
  for (const col of ['players INTEGER NOT NULL DEFAULT 0', 'winners INTEGER NOT NULL DEFAULT 0']) {
    try {
      sql.exec(`ALTER TABLE adventures ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE TABLE IF NOT EXISTS adventure_players (adv_id INTEGER NOT NULL, user_id INTEGER NOT NULL, cleared INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (adv_id, user_id)) WITHOUT ROWID');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_players_user ON adventure_players (user_id)');
  for (const [t, col] of [['adventure_players', "wk TEXT NOT NULL DEFAULT ''"], ['adventures', "was TEXT NOT NULL DEFAULT ''"]]) {
    try {
      sql.exec(`ALTER TABLE ${t} ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE TABLE IF NOT EXISTS adventure_logs (h TEXT NOT NULL PRIMARY KEY, user_id INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_logs_at ON adventure_logs (at)');
  sql.exec('CREATE INDEX IF NOT EXISTS adv_logs_user ON adventure_logs (user_id)');
  sql.exec('CREATE TABLE IF NOT EXISTS adventure_paid (user_id INTEGER NOT NULL, adv_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, adv_id)) WITHOUT ROWID');
  /* (dropAdventure deletes by adventure: an index search, not a scan of every pay mark) */
  sql.exec('CREATE INDEX IF NOT EXISTS adv_paid_adv ON adventure_paid (adv_id)');
  made.add(sql);
}

/* The schema, once per database, never throwing: false (logged once) leaves the feature off for this database. World
   start, every route and every hook ask this first, so a bad table can't stop World starting or a map being deleted. */
export function adventuresReady(sql: Sql): boolean {
  if (made.has(sql)) return true;
  if (failed.has(sql)) return false;
  try {
    adventuresSchema(sql);
    return true;
  } catch (e) {
    failed.add(sql);
    console.error('adventures: schema failed, the feature stays off:', String(e).slice(0, 200));
    return false;
  }
}

/* a hook's body: nothing when the tables can't be made, and never an error back into the map write that called it */
function hook(sql: Sql, f: () => number): number {
  if (!adventuresReady(sql)) return 0;
  try {
    return f();
  } catch (e) {
    console.error('adventures: close hook failed:', String(e).slice(0, 200));
    return 0;
  }
}
const CLOSE = "UPDATE adventures SET state = 'closed', why = ?, updated = ? WHERE state = 'live' AND id IN (SELECT value FROM json_each(?))";
const END_RUNS = "UPDATE adventure_runs INDEXED BY adv_run_one SET state = 'ended', ended = ?, open_node = NULL, open_nonce = NULL WHERE adv_id IN (SELECT value FROM json_each(?)) AND state = 'on' AND test = 0";
const closeIds = (sql: Sql, ids: number[], now: number) => {
  if (!ids.length) return 0;
  const list = JSON.stringify([...new Set(ids)]);
  const n = sql.run(CLOSE, CLOSED_WHY, now, list).changes;
  sql.run(END_RUNS, now, list);
  return n;
};
/* the live adventures whose live version uses a map (adventure_maps primary key, then the adventure's row) */
const LIVE_USING = "SELECT m.adv_id, m.mv, a.owner_id FROM adventure_maps m JOIN adventures a ON a.id = m.adv_id AND a.live_ver = m.ver WHERE m.map_id = ? AND a.state = 'live'";
type Using = { adv_id: number; mv: number | null; owner_id: number };

/* A map was deleted (mapDelete.ts), taken down (mapPins.ts), made unlisted or private (mapVisibility.ts), or a built-in
   archived or deleted (builtinRemoved.ts): every live adventure whose live version uses it closes (off every list; its
   page says why; its open runs end). Drafts are checked again at publish. Returns how many closed. */
export function closeAdventuresOf(sql: Sql, mapId: string, now = Date.now()): number {
  return hook(sql, () => closeIds(sql, sql.all<Using>(LIVE_USING, mapId).map((r) => r.adv_id), now));
}

/* A map version lost its clear stamp (clearFirst.ts stampNewest): the live adventures pinned to that version close. */
export function closeAdventuresOfVersion(sql: Sql, mapId: string, versionId: number, now = Date.now()): number {
  return hook(sql, () => closeIds(sql, sql.all<Using>(LIVE_USING, mapId).filter((r) => r.mv === versionId).map((r) => r.adv_id), now));
}

/* An account is being erased (db.ts deleteUser, before its maps lose their maker): other makers' live adventures using
   its courses close (a course with no maker can't be played in one). Its own adventures go in eraseAdventuresOf. */
export function closeAdventuresOfAuthor(sql: Sql, userId: number, now = Date.now()): number {
  return hook(sql, () => {
    const ids: number[] = [];
    for (const m of sql.all<{ id: string }>('SELECT id FROM maps WHERE author_id = ?', userId)) for (const r of sql.all<Using>(LIVE_USING, m.id)) if (r.owner_id !== userId) ids.push(r.adv_id);
    return closeIds(sql, ids, now);
  });
}

export function isEditorOf(sql: Sql, mapId: string, userId: number): boolean {
  try {
    return !!sql.get("SELECT 1 FROM map_shares s JOIN map_drafts d ON d.id = s.doc JOIN maps m ON m.id = d.published AND m.author_id = d.user_id WHERE d.published = ? AND d.user_id = s.owner_id AND s.user_id = ? AND s.status = 'active' AND s.role = 'editor' LIMIT 1", mapId, userId);
  } catch {
    return false;
  }
}

/* Shares of a draft owned by ownerId ended or became a viewer's (mapShares.ts: removed, left, role changed, the draft
   deleted): each of those accounts' live adventures using one of ownerId's maps closes when it is no longer that map's
   editor. By account (adv_owner, at most MINE_MAX adventures of 12 nodes each), so it works after the draft row went. */
const EDITOR_USING = "SELECT m.adv_id, m.map_id FROM adventures a JOIN adventure_maps m ON m.adv_id = a.id AND m.ver = a.live_ver JOIN maps mp ON mp.id = m.map_id WHERE a.owner_id = ? AND a.state = 'live' AND mp.author_id = ?";
export function closeAdventuresOfEditors(sql: Sql, ownerId: number, userIds: readonly number[], now = Date.now()): number {
  return hook(sql, () => {
    const ids: number[] = [];
    for (const u of new Set(userIds)) {
      if (u === ownerId) continue;
      for (const r of sql.all<{ adv_id: number; map_id: string }>(EDITOR_USING, u, ownerId)) if (!isEditorOf(sql, r.map_id, u)) ids.push(r.adv_id);
    }
    return closeIds(sql, ids, now);
  });
}

export function stampTestClear(sql: Sql, advId: number, ver: number, hash: string, c: { ticks: number; hearts: number; at: number }): boolean {
  return sql.run(
    'UPDATE adventure_vers SET clear_ticks = ?, clear_hearts = ?, clear_at = ? WHERE adv_id = ? AND ver = ? AND hash = ? AND clear_at IS NULL AND ver = (SELECT draft_ver FROM adventures WHERE id = ?)',
    c.ticks, c.hearts, c.at, advId, ver, hash, advId,
  ).changes === 1;
}

/* every row of one adventure (a swept one, an erased maker's); each statement an index search by adventure */
function dropAdventure(sql: Sql, id: number) {
  for (const t of ['adventure_vers', 'adventure_maps', 'adventure_runs', 'adventure_best', 'adventure_held', 'adventure_players', 'adventure_paid']) sql.run(`DELETE FROM ${t} WHERE adv_id = ?`, id);
  sql.run('DELETE FROM adventures WHERE id = ?', id);
}
const SCRUB_SQL = {
  reports: "UPDATE map_reports SET map_name = ? WHERE status IN ('open', 'resolved', 'dismissed') AND map_id = ?",
} as const;
function scrubRecords(sql: Sql, id: number) {
  try {
    sql.run(SCRUB_SQL.reports, ERASED_ADVENTURE, `adv:a${id}`);
  } catch {
    /* that table isn't in this database */
  }
}

/* privacy.ts eraseRest: the account's adventures and everything under them, their names in report rows (the staff log
   holds only ids), and its own runs, best and held rows, player rows, log keys, replay budget and pay marks on anyone's
   (indexed by account) */
export function eraseAdventuresOf(sql: Sql, userId: number) {
  if (!adventuresReady(sql)) return;
  for (const r of sql.all<{ id: number }>('SELECT id FROM adventures WHERE owner_id = ?', userId)) {
    dropAdventure(sql, r.id);
    scrubRecords(sql, r.id);
  }
  sql.run('DELETE FROM adventure_runs WHERE user_id = ?', userId);
  sql.run('DELETE FROM adventure_best WHERE user_id = ?', userId);
  sql.run('DELETE FROM adventure_held WHERE user_id = ?', userId);
  sql.run('DELETE FROM adventure_players WHERE user_id = ?', userId);
  sql.run('DELETE FROM adventure_logs WHERE user_id = ?', userId);
  sql.run('DELETE FROM adventure_paid WHERE user_id = ?', userId);
  sql.run('DELETE FROM adventure_budget WHERE user_id = ?', userId);
}

/* deleted adventures past GONE_KEEP_MS go for good (a few at a time; run now and then by the catalog) */
export function sweepGoneAdventures(sql: Sql, now = Date.now(), max = 20): number {
  if (!adventuresReady(sql)) return 0;
  const old = sql.all<{ id: number }>("SELECT id FROM adventures WHERE state = 'gone' AND created < ? AND updated < ? ORDER BY created LIMIT ?", now - GONE_KEEP_MS, now - GONE_KEEP_MS, max);
  for (const r of old) dropAdventure(sql, r.id);
  return old.length;
}
