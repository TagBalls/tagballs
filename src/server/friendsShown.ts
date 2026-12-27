import type { Sql, UserRow } from './db';
import { isKid, profileHidden } from './privacy';
import { MAX_FRIENDS } from '../shared/social';
import { KID_BAND } from '../shared/age';
import { KID_LIMITS_LIVE } from '../shared/privacyLive';
import { atomic } from './sqlAtomic';
import { IN_JSON, jsonList } from './sqlChunks';

/* Settings SQLite's JSON cannot read as JavaScript does count as hiding (fail closed, in both): anything but text,
   invalid JSON, nesting deeper than SQLite's JSON allows (JSON_DEPTH), or showOnline twice at the top (JavaScript takes
   the last, SQLite the first). Else hiding is a top-level showOnline of false, as showsOnline. */
const JSON_DEPTH = 1000;
function settingsHide(s: unknown): boolean {
  if (typeof s !== 'string') return true;
  let v: unknown;
  try {
    v = JSON.parse(s);
  } catch {
    return true;
  }
  const topObject = !!v && typeof v === 'object' && !Array.isArray(v);
  /* most settings: at most JSON_DEPTH brackets in all and 'nline' at most once, no escapes (native scans only) */
  let opens = 0;
  for (const b of ['{', '[']) for (let k = s.indexOf(b); k >= 0 && opens <= JSON_DEPTH; k = s.indexOf(b, k + 1)) opens++;
  const nl = s.indexOf('nline');
  if (opens <= JSON_DEPTH && s.indexOf('\\u') < 0 && (nl < 0 || s.indexOf('nline', nl + 5) < 0)) return topObject && (v as { showOnline?: unknown }).showOnline === false;
  /* else depth, and the top object's keys (valid JSON, so a string followed by ':' at depth 1 is a key) */
  let depth = 0, max = 0, shows = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) {
      const from = i;
      for (i++; s.charCodeAt(i) !== 34; i++) if (s.charCodeAt(i) === 92) i++;
      if (depth === 1 && topObject) {
        let j = i + 1;
        while (j < s.length && (s[j] === ' ' || s[j] === '\t' || s[j] === '\n' || s[j] === '\r')) j++;
        if (s[j] === ':' && JSON.parse(s.slice(from, i + 1)) === 'showOnline') shows++;
      }
    } else if (c === 123 || c === 91) max = Math.max(max, ++depth);
    else if (c === 125 || c === 93) depth--;
  }
  if (max > JSON_DEPTH || shows > 1) return true;
  return topObject && (v as { showOnline?: unknown }).showOnline === false;
}

export const mayShowFriend = (u: UserRow) => !isKid(u) && !settingsHide(u.settings) && !profileHidden(u);

/* the rule in SQL, on a users row r: 0 when it may be shown, else its reasons as bits (under 13 only counts while
   KID_LIMITS_LIVE, as isKid). Bit 1 is settingsHide: each CASE arm runs only when those before it did not match, so
   json_type and json_each never see invalid JSON. The json_each arm costs about 11 us on 32 KB of settings (Mac); a
   string gate in front of it (instr, replace) cost more. */
const whySql = (r: string) =>
  `((CASE WHEN typeof(${r}.settings) != 'text' THEN 1 WHEN NOT json_valid(${r}.settings) THEN 1 WHEN json_type(${r}.settings, '$.showOnline') = 'false' THEN 1 WHEN json_type(${r}.settings) = 'object' AND (SELECT COUNT(*) FROM json_each(${r}.settings) WHERE key = 'showOnline') > 1 THEN 1 ELSE 0 END) | (CASE WHEN ${r}.age_band = '${KID_BAND}' THEN 2 ELSE 0 END) | (CASE WHEN ${r}.delete_at > 0 THEN 4 ELSE 0 END))`;
/* the reasons that hide today */
export const HIDE_MASK = 1 | 4 | (KID_LIMITS_LIVE ? 2 : 0);

/* every account `id` lists as a friend, and `id` itself: their kept lists change. A list shows a friend only when the
   friends rows go both ways (FRIENDS_SQL), so the accounts that can show `id` are among those `id` lists, read by the
   friends key; a one-sided row never leaves a kept list stale. */
const bumpFriendsOf = (id: string) =>
  `INSERT INTO friend_gen (user_id, gen) SELECT ${id}, 1 UNION SELECT friend_id, 1 FROM friends WHERE user_id = ${id} ON CONFLICT (user_id) DO UPDATE SET gen = gen + 1;`;
const BUMP_ON = ' ON CONFLICT (user_id) DO UPDATE SET gen = gen + 1;';
const TRIGGERS: [string, string][] = [
  ['users_hide_ins', `AFTER INSERT ON users BEGIN DELETE FROM friend_hide WHERE id = NEW.id; INSERT INTO friend_hide (id, why) SELECT NEW.id, ${whySql('NEW')} WHERE ${whySql('NEW')} != 0; END`],
  /* only when the answer changes (compared with what is kept, so a row is put right by its next write) */
  ['users_hide_upd', `AFTER UPDATE OF settings, age_band, delete_at ON users WHEN ${whySql('NEW')} IS NOT COALESCE((SELECT why FROM friend_hide WHERE id = NEW.id), 0) BEGIN DELETE FROM friend_hide WHERE id = NEW.id; INSERT INTO friend_hide (id, why) SELECT NEW.id, ${whySql('NEW')} WHERE ${whySql('NEW')} != 0; ${bumpFriendsOf('NEW.id')} END`],
  ['users_hide_name', `AFTER UPDATE OF name ON users WHEN NEW.name IS NOT OLD.name BEGIN ${bumpFriendsOf('NEW.id')} END`],
  ['users_hide_del', `AFTER DELETE ON users BEGIN DELETE FROM friend_hide WHERE id = OLD.id; ${bumpFriendsOf('OLD.id')} DELETE FROM friend_gen WHERE user_id = OLD.id; END`],
  ['friends_gen_ins', `AFTER INSERT ON friends BEGIN INSERT INTO friend_gen (user_id, gen) VALUES (NEW.user_id, 1), (NEW.friend_id, 1)${BUMP_ON} END`],
  ['friends_gen_del', `AFTER DELETE ON friends BEGIN INSERT INTO friend_gen (user_id, gen) VALUES (OLD.user_id, 1), (OLD.friend_id, 1)${BUMP_ON} END`],
  ['friends_gen_upd', `AFTER UPDATE OF user_id, friend_id ON friends BEGIN INSERT INTO friend_gen (user_id, gen) VALUES (OLD.user_id, 1), (OLD.friend_id, 1), (NEW.user_id, 1), (NEW.friend_id, 1)${BUMP_ON} END`],
];

/* The fill of friend_hide for accounts from before its triggers: friend_fill's one row says how far it got (upto, a
   users id) and whether it is done. Tables, triggers and that row are made in one transaction, each step of the fill is
   one transaction of FILL_ROWS accounts by id, so the fill is complete exactly when done is 1; until then the friends
   read takes every friend's whole row and the rule in JavaScript (fail closed: a half-filled table is never read).
   friend_hide or one of its triggers missing at a start means it may be incomplete or stale: the fill starts over. */
const FILL_ROWS = 2000;
/* steps a start runs (the rest one per friends read): a Worker's clock does not move while it computes, so a count */
const FILL_START_STEPS = 8;
const fillDoneOf = new WeakMap<Sql, true>();

/* one step of the fill; true when it is done */
function friendHideFillStep(sql: Sql, rows = FILL_ROWS): boolean {
  if (fillDoneOf.has(sql)) return true;
  const done = atomic(sql, () => {
    const f = sql.get<{ upto: number; done: number }>('SELECT upto, done FROM friend_fill WHERE id = 1');
    if (!f) return false;
    if (f.done) return true;
    const end = sql.get<{ e: number | null }>('SELECT MAX(id) AS e FROM (SELECT id FROM users WHERE id > ? ORDER BY id LIMIT ?)', f.upto, rows)?.e ?? null;
    if (end === null) {
      sql.run('UPDATE friend_fill SET done = 1 WHERE id = 1');
      return true;
    }
    sql.run('DELETE FROM friend_hide WHERE id > ? AND id <= ?', f.upto, end);
    sql.run(`INSERT INTO friend_hide (id, why) SELECT id, w FROM (SELECT id, ${whySql('users')} AS w FROM users WHERE id > ? AND id <= ?) WHERE w != 0`, f.upto, end);
    sql.run('UPDATE friend_fill SET upto = ? WHERE id = 1', end);
    return false;
  });
  if (done) fillDoneOf.set(sql, true);
  return done;
}
/* is friend_hide complete (friend_fill done); false on any error (fail closed) */
function friendHideFilled(sql: Sql): boolean {
  if (fillDoneOf.has(sql)) return true;
  try {
    if (!sql.get('SELECT 1 FROM friend_fill WHERE id = 1 AND done = 1')) return false;
  } catch {
    return false;
  }
  fillDoneOf.set(sql, true);
  return true;
}

/* after privacySchema (age_band, delete_at) and social's friends table */
export function friendsShownSchema(sql: Sql) {
  fillDoneOf.delete(sql);
  const have = sql.get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sqlite_master WHERE (type = 'table' AND name = 'friend_hide') OR (type = 'trigger' AND name IN ${IN_JSON})`,
    jsonList(TRIGGERS.map(([n]) => n)),
  )!.n;
  atomic(sql, () => {
    sql.exec('CREATE TABLE IF NOT EXISTS friend_hide (id INTEGER PRIMARY KEY, why INTEGER NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS friend_gen (user_id INTEGER PRIMARY KEY, gen INTEGER NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS friend_fill (id INTEGER PRIMARY KEY CHECK (id = 1), upto INTEGER NOT NULL, done INTEGER NOT NULL)');
    for (const [name, body] of TRIGGERS) sql.exec(`CREATE TRIGGER IF NOT EXISTS ${name} ${body}`);
    sql.run('INSERT OR IGNORE INTO friend_fill (id, upto, done) VALUES (1, 0, 0)');
    if (have !== TRIGGERS.length + 1) sql.run('UPDATE friend_fill SET upto = 0, done = 0 WHERE id = 1');
  });
  for (let i = 0; i < FILL_START_STEPS && !friendHideFillStep(sql); i++);
}

/* names only, by the friends key then users by id; the rule from friend_hide (a row only for the few who fail it); only
   friends rows that go both ways (social.ts writes both; see bumpFriendsOf). An account has at most MAX_FRIENDS friends
   (social.ts refuses more), so the LIMIT only bounds the read. */
const BOTH_WAYS = 'EXISTS (SELECT 1 FROM friends g WHERE g.user_id = f.friend_id AND g.friend_id = f.user_id)';
const FRIENDS_SQL = `SELECT u.name AS name FROM friends f JOIN users u ON u.id = f.friend_id LEFT JOIN friend_hide h ON h.id = f.friend_id WHERE f.user_id = ? AND ${BOTH_WAYS} AND (h.why IS NULL OR h.why & ${HIDE_MASK} = 0) LIMIT ${MAX_FRIENDS}`;
/* until the fill is done: every friend's whole row, the rule in JavaScript */
const FRIENDS_ROWS_SQL = `SELECT u.* FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ? AND ${BOTH_WAYS} LIMIT ${MAX_FRIENDS}`;
const FRIEND_GEN_SQL = 'SELECT gen FROM friend_gen WHERE user_id = ?';
/* of these names, the accounts blocked by this one or blocking it */
const BLOCKED_AMONG_SQL =
  'SELECT u.name AS name FROM json_each(?) j JOIN users u ON u.name = j.value WHERE EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = ? AND b.blocked_id = u.id) OR EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = u.id AND b.blocked_id = ?)';
/* most names one block check takes, and one pick in all (world.ts: past it, a new copy) */
export const BLOCK_NAMES_MAX = 2000;

/* this account's friends who may be shown (mayShowFriend), by name; until friend_hide is filled, one fill step and
   the whole-row read */
export function shownFriendNames(sql: Sql, userId: number): Set<string> {
  try {
    if (friendHideFilled(sql) || friendHideFillStep(sql)) return new Set(sql.all<{ name: string }>(FRIENDS_SQL, userId).map((r) => r.name));
  } catch {
    /* (fill not possible: the whole-row read below) */
  }
  try {
    return new Set(sql.all<UserRow>(FRIENDS_ROWS_SQL, userId).filter(mayShowFriend).map((r) => r.name));
  } catch {
    /* (a fresh database without the tables yet) */
    return new Set();
  }
}

/* Lists kept between reads (one per World, api.ts). An entry is served only while friend_gen for the account is what it
   was when read (one key lookup a call), so a change to its friends, a friend's hiding, age answer, deletion or name is
   seen on the next call; and only for KEEP_MS. Bounded by entries, by age (each call sweeps the oldest out) and by
   bytes (an estimate above V8's own: 2 bytes a letter plus 96 a name, 128 an entry; V8 takes about 104 for a
   16-letter name). Worst case kept: KEEP_BYTES plus one list (MAX_FRIENDS names of 16 letters: 64 KB); measured in scripts/world-doors-cost-test.ts. Blocks are never
   kept: they are read for the names a pick tries. */
const FRIENDS_KEEP_MS = 60_000;
const FRIENDS_KEEP_MAX = 4000;
const FRIENDS_KEEP_BYTES = 4 << 20;
type Kept = { gen: number; at: number; names: ReadonlySet<string>; bytes: number };
export class FriendsKept {
  private m = new Map<number, Kept>();
  bytes = 0;
  constructor(private readonly keepMs = FRIENDS_KEEP_MS, private readonly max = FRIENDS_KEEP_MAX, private readonly maxBytes = FRIENDS_KEEP_BYTES) {}
  get size() {
    return this.m.size;
  }
  private drop(id: number) {
    const e = this.m.get(id);
    if (!e) return;
    this.bytes -= e.bytes;
    this.m.delete(id);
  }
  /* entries are in read order, so the oldest are first */
  sweep(now = Date.now()) {
    for (const [id, e] of this.m) {
      if (now - e.at <= this.keepMs && this.m.size <= this.max && this.bytes <= this.maxBytes) break;
      this.drop(id);
    }
  }
  names(sql: Sql, userId: number, now = Date.now()): ReadonlySet<string> {
    this.sweep(now);
    /* nothing kept until friend_hide is filled (the whole-row read is not followed by friend_gen exactly) */
    if (!friendHideFilled(sql)) return shownFriendNames(sql, userId);
    let gen: number;
    try {
      gen = sql.get<{ gen: number }>(FRIEND_GEN_SQL, userId)?.gen ?? 0;
    } catch {
      return shownFriendNames(sql, userId);
    }
    const e = this.m.get(userId);
    if (e && e.gen === gen) return e.names;
    this.drop(userId);
    const names = shownFriendNames(sql, userId);
    let bytes = 128;
    for (const n of names) bytes += 96 + 2 * n.length;
    this.m.set(userId, { gen, at: now, names, bytes });
    this.bytes += bytes;
    this.sweep(now);
    return names;
  }
}

/* of `names`, those blocked either way with this account (no statement when there are none to check; one per
   BLOCK_NAMES_MAX names, so a long list is never cut short) */
export function blockedAmong(sql: Sql, userId: number, names: Iterable<string>): Set<string> {
  const list = [...new Set(names)];
  const out = new Set<string>();
  try {
    for (let i = 0; i < list.length; i += BLOCK_NAMES_MAX)
      for (const r of sql.all<{ name: string }>(BLOCKED_AMONG_SQL, JSON.stringify(list.slice(i, i + BLOCK_NAMES_MAX)), userId, userId)) out.add(r.name);
  } catch {
    /* (a fresh database without the table yet) */
  }
  return out;
}
