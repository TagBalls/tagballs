import { limit } from './limits';
import type { Db, Sql, UserRow } from './db';
import { detailParts, gamesWhere, scrubDetailParts, writeDetails } from './gameDetailScrub';
import { NEVER_REUSED } from './ids';
import { randomToken } from './auth';
import { DELETED_MAKER } from '../shared/mapPin';
import { forumForget } from './forumForget';
import { can } from './staff';
import { kidLeavesCommunities } from './communities';
import { kidLeavesClans } from './clans';
import { kidLeavesFchats } from './friendChats';
import { eraseAdventuresOf } from './adventureSchema';
import { eraseReplaysOf } from './replaysAll';
import { AGE_MARK_MS, AGE_SKIPPED, KID_BAND, KID_MSG, REASK_KID_MS, bandOfBirth, isAgeBand, type AgeBand } from '../shared/age';
import { OVER13_MSG } from '../shared/over13';
import { AGE_13_PLUS_LIVE, AGE_ASKED, DELETE_UNDO_DAYS, DELETE_UNDO_LIVE, ERASE_ALL_LIVE, EXPORT_LIVE, KID_LIMITS_LIVE, NAME_HOLD_DAYS } from '../shared/privacyLive';
import { decodeParam } from './decodeParam';

const DAY = 86_400_000;

interface PrivacyRow {
  /* the first version's birth month and year: moved to age_band and cleared (migrateBirths) */
  birth_ym?: string | null;
  age_band?: string | null;
  age_at?: number;
  /* when the account ticked "I am 13 or older" at sign-up (AGE_13_PLUS_LIVE), ms; 0 for accounts made before */
  over13_at?: number;
  delete_at?: number;
  friend_code?: string | null;
}

export function privacySchema(sql: Sql) {
  for (const col of ['birth_ym TEXT', 'delete_at INTEGER NOT NULL DEFAULT 0', 'friend_code TEXT', 'age_band TEXT', 'age_at INTEGER NOT NULL DEFAULT 0', 'delete_subs TEXT', 'over13_at INTEGER NOT NULL DEFAULT 0']) {
    try {
      sql.exec(`ALTER TABLE users ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_friend_code ON users(friend_code) WHERE friend_code IS NOT NULL');
  sql.exec('CREATE INDEX IF NOT EXISTS users_delete_at ON users(delete_at) WHERE delete_at > 0');
  sql.exec('CREATE TABLE IF NOT EXISTS held_names (name TEXT PRIMARY KEY COLLATE NOCASE, until INTEGER NOT NULL)');
  /* when the account was deleted (staff's "Recently deleted", shared/leaving.ts): the one more thing a held name keeps;
     0 on rows from before it (their date is worked out from the hold, heldOf) */
  try {
    sql.exec('ALTER TABLE held_names ADD COLUMN deleted_at INTEGER NOT NULL DEFAULT 0');
  } catch {
    /* already there */
  }
  migrateBirths(sql);
  collapseBands(sql);
}

const COLLAPSED_KEY = 'bands-collapsed';
function collapseBands(sql: Sql, now = Date.now()) {
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  if (sql.get('SELECT 1 FROM site_settings WHERE key = ?', COLLAPSED_KEY)) return 0;
  const n = sql.run("UPDATE users SET age_band = '13+' WHERE age_band IN ('13-15', '16-17', '18+')").changes;
  sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', COLLAPSED_KEY, String(n), now);
  return n;
}

const MOVED_KEY = 'births-moved';
function migrateBirths(sql: Sql, now = Date.now()) {
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  if (sql.get('SELECT 1 FROM site_settings WHERE key = ?', MOVED_KEY)) return 0;
  const rows = sql.all<{ id: number; birth_ym: string }>('SELECT id, birth_ym FROM users WHERE birth_ym IS NOT NULL');
  for (const r of rows) {
    const band = bandOfBirth(r.birth_ym, now);
    if (band) sql.run('UPDATE users SET age_band = COALESCE(age_band, ?), age_at = CASE WHEN age_band IS NULL THEN ? ELSE age_at END, birth_ym = NULL WHERE id = ?', band, now, r.id);
    else sql.run('UPDATE users SET birth_ym = NULL WHERE id = ?', r.id);
  }
  sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', MOVED_KEY, String(rows.length), now);
  return rows.length;
}

const row = (u: UserRow) => u as UserRow & PrivacyRow;

/* ---------- who is limited or hidden ---------- */

export const isKid = (u: UserRow | null | undefined) => !!u && KID_LIMITS_LIVE && row(u).age_band === KID_BAND;
export const pendingDelete = (u: UserRow | null | undefined) => !!u && (row(u).delete_at ?? 0) > 0;
/* a kid's profile is private; an account waiting to be deleted is already gone for others */
export const profileHidden = (u: UserRow | null | undefined) => isKid(u) || pendingDelete(u);
/* the GET routes that read one account by its name (privacyRefusal hides a hidden account's from everyone else):
   one capture group per form, the name in whichever matched */
const HIDDEN_GET = new RegExp(
  '^/api/(?:' +
    [
      'profile/([^/]+)(?:/activity)?', 'wall/u/([^/]+)(?:/decor)?', 'users/([^/]+)/seen', 'rank/([^/]+)',
      'history/([^/]+)(?:/stats|/mates)?', 'pairs/([^/]+)', 'stats/player/([^/]+)', 'bio/([^/]+)', 'claps/(?!left$)([^/]+)',
      'pets/u/([^/]+)', 'place/u/([^/]+)(?:/here)?', 'wishes/u/([^/]+)', 'fun/shelf/([^/]+)', 'maps-by/([^/]+)', 'runs/user/([^/]+)',
      'store/heirlooms/u/([^/]+)',
    ].join('|') +
    ')$',
);
const HIDDEN_QUERY: Readonly<Record<string, string>> = { '/api/achievements': 'user', '/api/lists': 'user', '/api/cups/record': 'user' };

/* SQL for "shows in search and lists": not a kid, not waiting to be deleted (`now` kept for the callers) */
export function visibleSql(_now = Date.now()): { where: string; args: unknown[] } {
  if (!KID_LIMITS_LIVE) return { where: 'delete_at = 0', args: [] };
  return { where: '(age_band IS NULL OR age_band != ?) AND delete_at = 0', args: [KID_BAND] };
}

/* the modal is due: never shown, or Under 13 answered a year ago or more (a skip is never asked again) */
function ageDue(u: UserRow, now = Date.now()): boolean {
  if (!AGE_ASKED) return false;
  const r = row(u);
  if (!r.age_band) return true;
  return r.age_band === KID_BAND && now - (r.age_at ?? 0) >= REASK_KID_MS;
}
/* a range may be given now: the modal is due, or it was skipped (Account offers it) */
const ageOpen = (u: UserRow, now = Date.now()) => AGE_ASKED && (ageDue(u, now) || row(u).age_band === AGE_SKIPPED);
/* an explicit range (not unanswered, not skipped) */
const explicitBand = (u: UserRow) => isAgeBand(row(u).age_band);
/* the question is open for good (never answered, or skipped): communities wait for an answer (communities.ts joinBlock).
   13 and over only: never (an account with no answer counts as 13 or older) */
export const ageUnanswered = (u: UserRow) => AGE_ASKED && KID_LIMITS_LIVE && !explicitBand(u);

/* ---------- the browser's note after an answer (tb_age) ---------- */

const AGE_COOKIE = 'tb_age';
const AGE_KEY = 'age-mark-key';

async function markKey(sql: Sql): Promise<CryptoKey> {
  sql.exec('CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL)');
  sql.run('INSERT OR IGNORE INTO site_settings (key, value, updated) VALUES (?, ?, ?)', AGE_KEY, randomToken(32), Date.now());
  const secret = sql.get<{ value: string }>('SELECT value FROM site_settings WHERE key = ?', AGE_KEY)!.value;
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
async function markSig(sql: Sql, body: string) {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await markKey(sql), new TextEncoder().encode(body)));
  return [...sig.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/* the cookie for an answer: the range and when it ends, signed (HttpOnly: the page never reads it) */
async function ageMarkCookie(sql: Sql, band: AgeBand, secure: boolean, now = Date.now()) {
  const body = `${band}.${now + AGE_MARK_MS}`;
  return `${AGE_COOKIE}=${body}.${await markSig(sql, body)}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${Math.round(AGE_MARK_MS / 1000)}${secure ? '; Secure' : ''}`;
}
export async function ageMarkOf(sql: Sql, headers: Headers, now = Date.now()): Promise<AgeBand | null> {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k !== AGE_COOKIE || !v) continue;
    const m = /^([a-z0-9+-]+)\.(\d+)\.([0-9a-f]{32})$/.exec(v);
    if (!m || !isAgeBand(m[1]) || Number(m[2]) <= now) return null;
    return (await markSig(sql, `${m[1]}.${m[2]}`)) === m[3] ? m[1] : null;
  }
  return null;
}

/* GET /api/me for an account never asked, in a browser that answered in the last day: that answer, without asking */
async function applyAgeMark(db: Db, user: UserRow, headers: Headers, now = Date.now()) {
  if (!AGE_ASKED || row(user).age_band) return;
  const band = await ageMarkOf(db.sql, headers, now);
  if (!band) return;
  db.sql.run('UPDATE users SET age_band = ?, age_at = ? WHERE id = ? AND age_band IS NULL', band, now, user.id);
  Object.assign(user, { age_band: band, age_at: now });
  if (band === KID_BAND) kidLeavesCommunities(db.sql, user.id);
  if (band === KID_BAND) kidLeavesClans(db.sql, user.id);
  if (band === KID_BAND) kidLeavesFchats(db.sql, user.id);
}

/* ---------- 13 and over only (AGE_13_PLUS_LIVE) ---------- */

/* Why this sign-up makes no account, or null: the body's `over13` must be exactly true (the page's tick). Called by
   every route that makes an account (api.ts /api/register and Google's first sign-in) before anything is written.
   A page from before the switch sends no `over13` at all: told to reload. With the switch on the server reads no
   tb_age note anywhere (it sets none either), so Privacy needn't list it. Off: null, as before. */
export async function over13Refusal(_sql: Sql, body: unknown, _headers: Headers): Promise<string | null> {
  if (!AGE_13_PLUS_LIVE) return null;
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  if (!Object.prototype.hasOwnProperty.call(b, 'over13')) return OVER13_MSG.reload;
  if (b.over13 !== true) return OVER13_MSG.tick;
  return null;
}

/* the tick's time on the account just made (same request, no await between the insert and this) */
export function markOver13(sql: Sql, id: number, now = Date.now()) {
  if (AGE_13_PLUS_LIVE) sql.run('UPDATE users SET over13_at = ? WHERE id = ?', now, id);
}

/* ---------- names held after a deletion ---------- */

export function nameHeld(sql: Sql, name: string, now = Date.now()): boolean {
  if (!ERASE_ALL_LIVE) return false;
  try {
    return !!sql.get('SELECT 1 FROM held_names WHERE name = ? AND until > ?', name.trim(), now);
  } catch {
    return false;
  }
}
export const HELD_MSG = 'That name is taken.';


/* ---------- deletion ---------- */

export function holdNameForGood(sql: Sql, name: string) {
  sql.run('INSERT INTO held_names (name, until, deleted_at) VALUES (?, ?, 0) ON CONFLICT(name) DO UPDATE SET until = excluded.until', name, Number.MAX_SAFE_INTEGER);
}
/* (Besides these: held_names keeps the name, when its hold ends and when the account was deleted, deleted_at; no id or
   anything else of the account. Staff see those three, shared/leaving.ts.) */
/* What deletion keeps on purpose, by "table.column" (the rest of ids.ts NEVER_REUSED's user columns end up empty:
   scripts/privacy-test.ts). The account row is gone, so these hold a number that no longer names anyone here. */
const ERASE_KEEP: Record<string, string> = {
  'credit_ledger.user_id': 'payment and refund records (accounting, disputes)',
  'tp_legacy_claims.user_id': 'one claim per ClassicGame profile, so the reward is not claimed twice',
  'admin_log.admin_id': 'staff log (moderation and abuse records)',
  'admin_log.target_id': 'staff log (moderation and abuse records)',
  'mod_calls.caller_id': 'moderation and abuse records',
  'mod_calls.target_id': 'moderation and abuse records',
  'message_reports.reporter_id': 'moderation and abuse records',
  'message_reports.sender_id': 'moderation and abuse records',
  'builtin_removed.by_id': 'staff action',
  'ip_bans.by_id': 'staff action',
  'map_images.removed_by': 'staff action',
  'map_reports.closed_by': 'staff action',
  'map_pins.by_id': 'staff action',
  'staff_roles.granted_by': 'staff action',
  'map_takedowns.by_id': 'staff action',
  'erase_outbox.user_id': 'the forum Worker still to be told to erase the account (forumHome.ts): sent within minutes, then the row goes',
};

const tryRun = (sql: Sql, q: string, ...p: unknown[]) => {
  try {
    sql.run(q, ...p);
  } catch {
    /* a table made on first use that isn't there yet */
  }
};

/* kept replays' chat files still to have the account's lines removed (replaysAll.ts flushReplayScrub, World's alarm):
   done within minutes, then the row goes; every view leaves the lines out from the deletion on (its own line) */
ERASE_KEEP['replay_scrub.user_id'] = 'kept replays whose chat files still have to drop the account\u2019s lines: done within minutes, then the row goes';

/* Called by db.ts deleteUser just before the account row goes. */
export function eraseRest(sql: Sql, id: number, now = Date.now()) {
  if (!ERASE_ALL_LIVE) return;
  const u = sql.get<{ name: string }>('SELECT name FROM users WHERE id = ?', id);
  /* the name, held so nobody can take it and pass as them */
  if (u) {
    sql.run('INSERT INTO held_names (name, until, deleted_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET until = excluded.until, deleted_at = excluded.deleted_at', u.name, now + NAME_HOLD_DAYS * DAY, now);
    sql.run('DELETE FROM held_names WHERE until <= ?', now);
  }
  /* theirs alone: gone */
  for (const ref of ['activity.user_id', 'group_configs.user_id', 'leader_awards.user_id', 'map_comments.user_id', 'prestige_log.user_id',
    'team_chat_read.user_id', 'xp_grants.user_id', 'xp_recount.user_id', 
    'stamps.user_id', 'map_templates.user_id', 'replay_shares.user_id', 'map_clears.user_id', 'maker_clears.user_id', 'race_clears.user_id', 'clear_rooms.user_id', 'race_records.user_id', 
    'name_sfx.user_id', 'hosted_games.host_id',
    ]) {
    const [t, c] = ref.split('.');
    tryRun(sql, `DELETE FROM ${t} WHERE ${c} = ?`, id);
  }
  /* adventures (adventureSchema.ts): theirs go with everything under them, and their runs and best rows on anyone's */
  try {
    eraseAdventuresOf(sql, id);
  } catch {
    /* no tables yet */
  }
  /* the forum Worker keeps its own storage: told to erase them from World's next alarm (forumHome.ts flushErase) */
  tryRun(sql, "INSERT OR IGNORE INTO erase_outbox (user_id, target, at) VALUES (?, 'forum', ?)", id, now);
  /* and drops its kept answer for the account at once (forumForget.ts) */
  forumForget(id);
  /* kept replays (replaysAll.ts): the account's rows go, its chat lines are queued to be removed from the files */
  eraseReplaysOf(sql, id, now);
  /* the thing stays (a map, a team, a scrim), without who made it */
  tryRun(sql, 'UPDATE map_search SET author = ? WHERE author_id = ?', DELETED_MAKER, id);
  for (const ref of ['map_credit.claimed_by', 'map_rank.author_id', 'map_search.author_id', 'map_moves.from_id', 'map_moves.to_id', 'team_scrims.by_id', 'teams.created_by']) {
    const [t, c] = ref.split('.');
    tryRun(sql, `UPDATE ${t} SET ${c} = NULL WHERE ${c} = ?`, id);
  }
  tryRun(sql, 'UPDATE map_tests SET author_id = 0 WHERE author_id = ?', id);
  tryRun(sql, 'UPDATE map_deletions SET author_id = NULL WHERE author_id = ?', id);
  tryRun(sql, 'UPDATE map_deletions SET by_id = 0, by_name = ? WHERE by_id = ?', DELETED_MAKER, id);
  tryRun(sql, 'UPDATE map_noms SET author_id = 0 WHERE author_id = ?', id);
  tryRun(sql, 'UPDATE map_noms SET by_id = 0, by_name = ? WHERE by_id = ?', DELETED_MAKER, id);
  /* thumbs and claps they gave stay counted for the people who got them, from nobody */
  tryRun(sql, 'UPDATE OR IGNORE thumbs SET giver = 0 WHERE giver = ?', id);
  tryRun(sql, 'DELETE FROM thumbs WHERE giver = ?', id);
  /* site traffic numbers (traffic.ts): their days and games stay counted, as one anonymous someone (the same one in
     each table, so "different people" counts stay the same). The day rows have an index by person and change here;
     the games, the older one-row-a-player table and the days' marks have none, so the deletion sweep rewrites them a
     slice at a time (eraseScanStep) instead of one long scan here. */
  const anon = `x:${randomToken(9)}`;
  tryRun(sql, 'UPDATE OR IGNORE traffic_seen SET who = ? WHERE who = ?', anon, `u:${id}`);
  tryRun(sql, 'DELETE FROM traffic_seen WHERE who = ?', `u:${id}`);
  /* map photo reports they made (mapImages.ts): the report stays for staff, from nobody */
  tryRun(sql, 'UPDATE map_image_reports SET who = ? WHERE who = ?', anon, `u:${id}`);
  /* and the slices left for the sweep: those tables, and their name in other games' details */
  queueEraseScan(sql, id, anon, now);
}

/* ---------- what deletion finishes from the sweep (eraseScanStep) ----------
   One row per deleted account until every slice is done: 'u:<id>', the anonymous someone it became, its names (as
   games show them) and, per table, the next and last row to look at. Rows added after the deletion can't name it. */
const SCAN_TABLE = 'CREATE TABLE IF NOT EXISTS erase_scan (who TEXT PRIMARY KEY, anon TEXT NOT NULL, names TEXT NOT NULL, at INTEGER NOT NULL, gd_next INTEGER NOT NULL, gd_end INTEGER NOT NULL, tg_next INTEGER NOT NULL, tg_end INTEGER NOT NULL, tp_next INTEGER NOT NULL, tp_end INTEGER NOT NULL, tm_next INTEGER NOT NULL, tm_end INTEGER NOT NULL)';
const ERASE_SCAN_SLICE = { gd: 1000, tg: 50_000, tp: 200_000, tm: 200_000 };
export const ERASE_SCAN_STEPS = 8;
type ScanRow = { who: string; anon: string; names: string; gd_next: number; gd_end: number; tg_next: number; tg_end: number; tp_next: number; tp_end: number; tm_next: number; tm_end: number };
const maxOf = (sql: Sql, q: string) => {
  try {
    return sql.get<{ m: number | null }>(q)?.m ?? 0;
  } catch {
    return 0; /* no table yet */
  }
};
function queueEraseScan(sql: Sql, id: number, anon: string, now: number) {
  sql.exec(SCAN_TABLE);
  const u = sql.get<{ name: string; display_name: string | null; created: number }>('SELECT name, display_name, created FROM users WHERE id = ?', id);
  if (!u) return;
  /* games from the account's first day on (games.ended, indexed), so an older namesake's line stays as it was */
  let gdFrom = 0;
  try {
    gdFrom = sql.get<{ id: number }>('SELECT id FROM games WHERE ended >= ? ORDER BY ended LIMIT 1', u.created - DAY)?.id ?? Number.MAX_SAFE_INTEGER;
  } catch {
    /* no games table: nothing to look at */
  }
  const names = [...new Set([u.name, u.display_name].filter((n): n is string => !!n))];
  sql.run(
    'INSERT OR REPLACE INTO erase_scan (who, anon, names, at, gd_next, gd_end, tg_next, tg_end, tp_next, tp_end, tm_next, tm_end) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?, 0, ?)',
    `u:${id}`, anon, JSON.stringify(names), now, gdFrom, maxOf(sql, 'SELECT MAX(game_id) m FROM game_detail'),
    maxOf(sql, 'SELECT MAX(id) m FROM traffic_games'), maxOf(sql, 'SELECT MAX(rowid) m FROM traffic_plays'), maxOf(sql, 'SELECT MAX(rowid) m FROM traffic_marks'),
  );
}
/* One step for the oldest account waiting (the deletion sweep, every 5 minutes): a slice of each table. Rows looked at;
   0 when nothing waits. */
export function eraseScanStep(sql: Sql, slice = ERASE_SCAN_SLICE): number {
  let r: ScanRow | undefined;
  try {
    r = sql.get<ScanRow>('SELECT * FROM erase_scan ORDER BY at, who LIMIT 1');
  } catch {
    return 0; /* no table yet */
  }
  if (!r) return 0;
  const id = Number(r.who.slice(2));
  const shown: string[] = JSON.parse(r.names);
  const names = new Set(shown.map((n) => n.toLowerCase()));
  let looked = 0;
  /* game details: each row's players and leaver lines (never its timeline: db.ts detailParts), then db.ts's rule */
  if (r.gd_next <= r.gd_end) {
    let hi = r.gd_end;
    try {
      hi = Math.min(r.gd_end, sql.get<{ game_id: number }>('SELECT game_id FROM game_detail WHERE game_id >= ? ORDER BY game_id LIMIT 1 OFFSET ?', r.gd_next, slice.gd - 1)?.game_id ?? r.gd_end);
      writeDetails(sql, detailParts(sql, 'game_id BETWEEN ? AND ?', [r.gd_next, hi]).filter((g) => scrubDetailParts(g.d, id, names)));
    } catch {
      /* no table yet: nothing to look at */
    }
    /* the same games' people rows (history.ts game_people): a name-only row (stats off), by the same rule */
    for (const low of names)
      tryRun(
        sql,
        `UPDATE game_people SET name = ? WHERE game_id BETWEEN ? AND ? AND user_id IS NULL AND bot = 0 AND lower(name) = ?
         AND (SELECT COUNT(*) FROM game_people o WHERE o.game_id = game_people.game_id AND lower(o.name) = lower(game_people.name)) = 1`,
        DELETED_MAKER, r.gd_next, hi, low,
      );
    looked += slice.gd;
    sql.run('UPDATE erase_scan SET gd_next = ? WHERE who = ?', hi + 1, r.who);
  }
  /* traffic (traffic.ts): the games' people lists, the older one-row-a-player table, the days' marks */
  /* (n rows from next, by the table's key: ids need not be dense) */
  const ranged = (col: 'tg' | 'tp' | 'tm', table: string, key: string, n: number, run: (lo: number, hi: number) => void) => {
    const next = r![`${col}_next`], end = r![`${col}_end`];
    if (next > end) return;
    let hi = end;
    try {
      hi = Math.min(end, sql.get<{ k: number }>(`SELECT ${key} k FROM ${table} WHERE ${key} >= ? ORDER BY ${key} LIMIT 1 OFFSET ?`, next, n - 1)?.k ?? end);
      run(next, hi);
    } catch {
      /* no table yet: nothing to look at */
    }
    looked += n;
    sql.run(`UPDATE erase_scan SET ${col}_next = ? WHERE who = ?`, hi + 1, r!.who);
  };
  const quoted = JSON.stringify(r.who);
  /* the account's traffic days again, by their indexes (traffic_seen by person, its games and marks by day), each
     step: a sighting that was hashing when the account went and landed after eraseRest becomes the same anonymous
     someone. The second line behind traffic.ts's own check before it writes.
     Not once the id belongs to a new account: those rows are its own. */
  if (!sql.get('SELECT 1 FROM users WHERE id = ?', id)) {
    tryRun(sql, 'UPDATE traffic_games SET people = replace(people, ?, ?) WHERE day IN (SELECT day FROM traffic_seen WHERE who = ?) AND instr(people, ?) > 0', quoted, JSON.stringify(r.anon), r.who, quoted);
    tryRun(sql, 'DELETE FROM traffic_marks WHERE day IN (SELECT day FROM traffic_seen WHERE who = ?) AND who = ?', r.who, r.who);
    tryRun(sql, 'UPDATE OR IGNORE traffic_seen SET who = ? WHERE who = ?', r.anon, r.who);
    tryRun(sql, 'DELETE FROM traffic_seen WHERE who = ?', r.who);
  }
  ranged('tg', 'traffic_games', 'id', slice.tg, (lo, hi) => tryRun(sql, 'UPDATE traffic_games SET people = replace(people, ?, ?) WHERE id BETWEEN ? AND ? AND instr(people, ?) > 0', quoted, JSON.stringify(r!.anon), lo, hi, quoted));
  ranged('tp', 'traffic_plays', 'rowid', slice.tp, (lo, hi) => {
    tryRun(sql, 'UPDATE OR IGNORE traffic_plays SET who = ? WHERE rowid BETWEEN ? AND ? AND who = ?', r!.anon, lo, hi, r!.who);
    tryRun(sql, 'DELETE FROM traffic_plays WHERE rowid BETWEEN ? AND ? AND who = ?', lo, hi, r!.who);
  });
  ranged('tm', 'traffic_marks', 'rowid', slice.tm, (lo, hi) => tryRun(sql, 'DELETE FROM traffic_marks WHERE rowid BETWEEN ? AND ? AND who = ?', lo, hi, r!.who));
  const left = sql.get<ScanRow>('SELECT * FROM erase_scan WHERE who = ?', r.who)!;
  if (left.gd_next > left.gd_end && left.tg_next > left.tg_end && left.tp_next > left.tp_end && left.tm_next > left.tm_end) sql.run('DELETE FROM erase_scan WHERE who = ?', r.who);
  return Math.max(1, looked);
}

/* "Delete account": now (DELETE_UNDO_LIVE off), or in DELETE_UNDO_DAYS. Every session ends either way. */
export function requestDeletion(db: Db, id: number, now = Date.now()): number {
  if (!DELETE_UNDO_LIVE) {
    db.deleteUser(id);
    return 0;
  }
  const at = now + DELETE_UNDO_DAYS * DAY;
  db.sql.run('UPDATE users SET delete_at = ? WHERE id = ?', at, id);
  db.sql.run('DELETE FROM sessions WHERE user_id = ?', id);
  forumForget(id);
  return at;
}

/* World's alarm (every 5 minutes): the accounts whose time is up, a few at a time */
export function dueDeletions(db: Db, now = Date.now(), max = 20): number[] {
  try {
    return db.sql.all<{ id: number }>('SELECT id FROM users WHERE delete_at > 0 AND delete_at <= ? ORDER BY delete_at LIMIT ?', now, max).map((r) => r.id);
  } catch {
    return [];
  }
}

/* ---------- friend codes ---------- */

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
const cleanCode = (c: unknown) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function friendCodeOf(sql: Sql, id: number): string {
  const have = sql.get<{ c: string | null }>('SELECT friend_code c FROM users WHERE id = ?', id)?.c;
  if (have) return have;
  for (let i = 0; i < 20; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    const code = [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
    if (sql.get('SELECT 1 FROM users WHERE friend_code = ?', code)) continue;
    sql.run('UPDATE users SET friend_code = ? WHERE id = ?', code, id);
    return code;
  }
  throw new Error('no free friend code');
}

export function userByFriendCode(db: Db, code: unknown): UserRow | undefined {
  const c = cleanCode(code);
  if (!CODE_RE.test(c)) return undefined;
  const u = db.sql.get<UserRow>('SELECT * FROM users WHERE friend_code = ?', c);
  return u && !pendingDelete(u) ? u : undefined;
}

/* friend requests by name don't reach or come from a kid (social.ts request) */
export const FRIEND_CODE_MSG = 'Add with a friend code.';
export const needsFriendCode = (a: UserRow, b: UserRow) => isKid(a) || isKid(b);

/* ---------- kid accounts: what's off ---------- */

const decode = (s: string) => decodeParam(s) ?? '';

/* A refusal for this request, or null. Runs first in api.ts route. `staff`: may see hidden profiles. */
export async function privacyRefusal(db: Db, user: UserRow | null, req: Request, path: string, staff: () => boolean): Promise<{ status: number; error: string } | null> {
  const method = req.method;
  const kid = isKid(user);
  const byName = (n: string) => db.userByName(decode(n));
  /* hidden profiles: the profile, its wall and when they were on (themselves and staff still see them) */
  if (method === 'GET') {
    const m = HIDDEN_GET.exec(path);
    if (m) {
      const u = byName(m.slice(1).find((x) => x !== undefined) ?? '');
      if (u && profileHidden(u) && user?.id !== u.id && !staff()) return { status: 404, error: KID_MSG.private };
    }
    const q = HIDDEN_QUERY[path] ? new URL(req.url).searchParams.get(HIDDEN_QUERY[path]) : null;
    if (q) {
      const u = db.userByName(q);
      if (u && profileHidden(u) && user?.id !== u.id && !staff()) return { status: 404, error: KID_MSG.private };
    }
    /* opening a conversation with a hidden account: their card only where the two of you already wrote (a past
       conversation stays readable); else as their profile (privacy-routes-test) */
    const dmOpen = /^\/api\/messages\/([^/~][^/]*)$/.exec(path);
    if (dmOpen && user) {
      const u = byName(dmOpen[1]);
      if (u && u.id !== user.id && profileHidden(u) && !db.sql.get('SELECT 1 FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) LIMIT 1', user.id, u.id, u.id, user.id) && !staff())
        return { status: 404, error: KID_MSG.private };
    }
    /* the profile's ranked tile reads by account id (rankedLine.ts read, /api/ranked/user?id=: rating, record, graph,
       past seasons): hidden as the profile is */
    if (path === '/api/ranked/user') {
      const id = Number(new URL(req.url).searchParams.get('id'));
      const u = Number.isInteger(id) && id > 0 ? db.userById(id) : null;
      if (u && profileHidden(u) && user?.id !== u.id && !staff()) return { status: 404, error: KID_MSG.private };
    }
    if (kid && path === '/api/voice/ice') return { status: 403, error: KID_MSG.voice };
    return null;
  }
  if (method !== 'POST' && method !== 'PUT') return null;
  /* asking into or joining a hidden account's place: as for its profile, it isn't there for anyone else */
  const place = /^\/api\/place\/u\/([^/]+)\/(?:ask|join)$/.exec(path);
  if (place) {
    const u = byName(place[1]);
    if (u && profileHidden(u) && user?.id !== u.id && !staff()) return { status: 404, error: KID_MSG.private };
  }
  if (!KID_LIMITS_LIVE) return null;
  const dm = /^\/api\/messages\/([^/]+)$/.exec(path);
  const wall = /^\/api\/wall\/u\/([^/]+)$/.exec(path);
  if (dm && dm[1] !== 'report') {
    if (kid) return { status: 403, error: KID_MSG.chat };
    const to = byName(dm[1]);
    if (to && isKid(to)) return { status: 403, error: KID_MSG.theirs };
  }
  if (wall) {
    if (kid) return { status: 403, error: KID_MSG.chat };
    const to = byName(wall[1]);
    if (to && profileHidden(to)) return { status: 404, error: KID_MSG.private };
  }
  if (!kid) return null;
  if (/^\/api\/groups\/[^/]+\/voice$/.test(path)) return { status: 403, error: KID_MSG.voice };
  if (path === '/api/chat' || path === '/api/wait/chat' || path === '/api/bio' || /^\/api\/groups\/[^/]+\/chat$/.test(path) || /^\/api\/teams\/[^/]+\/(chat|message)$/.test(path) || /^\/api\/maps\/[^/]+\/comments$/.test(path)) {
    return { status: 403, error: KID_MSG.chat };
  }
  return null;
}

/* ---------- the account's data, as a file ---------- */

/* staff records stay out (moderation, abuse reports, staff actions); asked for separately, by hand */
/* (dm_cleared.other_id: someone else deleting their chat with you is theirs, not yours; your own deletes come with
   dm_cleared.user_id. Messages come both ways, being both of yours.) */
const EXPORT_SKIP = new Set(['admin_log', 'mod_calls', 'message_reports', 'builtin_removed', 'ip_bans', 'dm_cleared.other_id', 'map_images.removed_by', 'map_reports.closed_by', 'map_pins', 'staff_roles.granted_by', 'map_takedowns', 'map_moves', 'map_deletions.by_id', 'map_noms.by_id']);
/* secrets and keys, never in the file */
const REDACT = /^(token|pass|auth|p256dh|endpoint|key|secret|ip_key|hash)$/;
const EXPORT_MAX = 20_000;
/* a community post staff deleted, its author and words kept beside the staff log (communityPostKept.ts): a moderation
   record like message_reports, out of the file; deletion clears its id at once and its words after 30 days */
EXPORT_SKIP.add('community_post_kept');
const staffNote = (data: unknown) => {
  try {
    return (JSON.parse(String(data)) as { staff?: unknown }).staff === 1;
  } catch {
    return false;
  }
};

function exportOf(db: Db, user: UserRow, now = Date.now()) {
  const sql = db.sql;
  const u = { ...(sql.get<Record<string, unknown>>('SELECT * FROM users WHERE id = ?', user.id) ?? {}) };
  delete u.pass;
  /* (13 and over only: the tick's time when there is one; an account that never ticked has no such line, so with the
     switch off the file is as before) */
  if (!u.over13_at) delete u.over13_at;
  if (u.google_sub) u.google_sub = 'connected';
  for (const k of ['settings', 'cosmetics', 'loadouts', 'look_roll']) {
    try {
      if (typeof u[k] === 'string') u[k] = JSON.parse(u[k] as string);
    } catch {}
  }
  const tables: Record<string, unknown[]> = {};
  /* a table stops at EXPORT_MAX rows, and the file says which did */
  const truncated: string[] = [];
  const LIM = EXPORT_MAX + 1;
  const cap = <T>(name: string, rows: T[]): T[] => {
    if (rows.length <= EXPORT_MAX) return rows;
    truncated.push(name);
    return rows.slice(0, EXPORT_MAX);
  };
  for (const ref of NEVER_REUSED.users.refs ?? []) {
    const [t, c] = ref.split('.');
    if (EXPORT_SKIP.has(t) || EXPORT_SKIP.has(ref)) continue;
    let rows: Record<string, unknown>[];
    try {
      rows = cap(ref, sql.all<Record<string, unknown>>(`SELECT * FROM ${t} WHERE ${c} = ? LIMIT ${LIM}`, user.id));
    } catch {
      continue;
    }
    /* forum notices from hidden threads (data.staff: notify.ts STAFF_NOTE) only while the account can still moderate */
    if (ref === 'notifications.user_id' && !can(sql, user, 'moderate')) rows = rows.filter((r) => !(r.kind === 'forum' && staffNote(r.data)));
    /* a community chat mute on you: when it ends and why, not which officer set it (their own mutes come with by_id) */
    if (ref === 'community_chat_mutes.user_id') rows = rows.map((r) => ({ community_id: r.community_id, until: r.until, reason: 'Muted in the community chat by its owner or an officer' }));
    /* a community's officer log (communityLog.ts): your own actions without the other person's words; actions on your words
       with your text, not who did them */
    if (ref === 'community_log.by_id') rows = rows.map((r) => ({ community_id: r.community_id, action: r.action, ref: r.ref, at: r.at }));
    if (ref === 'community_log.target_id') rows = rows.map((r) => ({ community_id: r.community_id, action: r.action, ref: r.ref, text: r.detail, at: r.at }));
    if (!rows.length) continue;
    tables[ref] = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, REDACT.test(k) ? '(kept private)' : v instanceof Uint8Array ? `(${v.length} bytes)` : v])));
  }
  /* their own private hangout world's setting (hangPrivate.ts hang_worlds: keyed acc:<id>, no account column) */
  try {
    const hw = sql.all('SELECT world, friends, at FROM hang_worlds WHERE world = ?', `acc:${user.id}`);
    if (hw.length) tables['hang_worlds'] = hw;
  } catch {}
  /* IP addresses seen with the account (ipLinks.ts, kept 180 days) */
  try {
    const ips = sql.all('SELECT ip, first, last, n FROM ip_seen WHERE who = ?', `u:${user.id}`);
    if (ips.length) tables['ip_seen'] = ips;
  } catch {}
  /* the graphs of the account's own adventures (adventure_vers has no account column: the adventure names its maker) */
  try {
    const vers = cap('adventure_vers', sql.all(`SELECT v.adv_id, v.ver, v.def, v.clear_ticks, v.clear_hearts, v.clear_at, v.at FROM adventure_vers v JOIN adventures a ON a.id = v.adv_id WHERE a.owner_id = ? ORDER BY v.adv_id, v.ver LIMIT ${LIM}`, user.id));
    if (vers.length) tables['adventure_vers'] = vers;
  } catch {}
  /* refunds, disputes and inquiries of the account's own payments (store.ts pay_reversals: it has no account column,
     the purchase names the account), as the purchases and ledgers above carry the rest of each payment */
  try {
    const revs = cap('pay_reversals', sql.all(`SELECT r.* FROM pay_reversals r JOIN credit_purchases p ON p.id = r.purchase_id WHERE p.user_id = ? ORDER BY r.at, r.ref LIMIT ${LIM}`, user.id));
    if (revs.length) tables['pay_reversals'] = revs;
  } catch {}
  /* tables that name the account by a key rather than its id column: each its own query, the
     account's own rows only, secrets kept private */
  const who = `u:${user.id}`;
  const keyed: [name: string, q: string, arg: unknown][] = [
    ['endless_saved', 'SELECT seed, plan, run, at, expires, taken_at FROM endless_saved WHERE owner = ?', who],
    ["place_rooms", "SELECT code, '(kept private)' AS pw, at FROM place_rooms WHERE owner = ?", user.id],
    /* site traffic counts (traffic.ts): the days and games they were counted in, by index: a game and a day's marks
       are written with that day's row (traffic_seen, indexed by person), and the older one-row-a-player table was
       filled from game_players */
    ['traffic_seen', 'SELECT day, kind, room FROM traffic_seen WHERE who = ?', who],
    ['traffic_marks', 'SELECT day, kind FROM traffic_marks WHERE day IN (SELECT day FROM traffic_seen WHERE who = ?) AND who = ?', [who, who]],
    ['traffic_games', 'SELECT id, at, day, room FROM traffic_games WHERE day IN (SELECT day FROM traffic_seen WHERE who = ?) AND instr(people, ?) > 0', [who, JSON.stringify(who)]],
    ['traffic_plays', 'SELECT p.game FROM game_players gp JOIN traffic_plays p ON p.game = gp.game_id AND p.who = ? WHERE gp.user_id = ?', [who, user.id]],
    ['kit_people', "SELECT date(first_day * 86400, 'unixepoch') AS first_day, date(last_day * 86400, 'unixepoch') AS last_day FROM kit_people WHERE aud = 'a' AND id = ?", String(user.id)],
    /* other players' stamps they used (stamps.ts: who is 'u' and the id) */
    ['stamp_uses', 'SELECT stamp_id, day FROM stamp_uses WHERE who = ?', `u${user.id}`],
    /* map photos they reported (mapImages.ts) */
    ['map_image_reports', 'SELECT image_id, map_id, at, status FROM map_image_reports WHERE who = ?', who],
  ];
  for (const [name, q, arg] of keyed) {
    try {
      const rows = cap(name, sql.all(`${q} LIMIT ${LIM}`, ...(Array.isArray(arg) ? arg : [arg])));
      if (rows.length) tables[name] = rows;
    } catch {}
  }
  /* their line in each saved game's details (matchStats.ts game_detail): their own entry, not the other players'. The
     games come from the index (db.ts gamesWhere: custom and short games too), and only each game's players are read, never
     its timeline. Stats-off games and early leaves are saved with a name only, never tied to the account, so they
     aren't in it. */
  try {
    const mine: unknown[] = [];
    const [where, params] = gamesWhere(user.id);
    for (const g of cap('game_detail', detailParts(sql, `${where} ORDER BY game_id LIMIT ${LIM}`, params, true))) {
      const p = g.d.p.find((x) => x.uid === user.id);
      if (p) mine.push({ game_id: g.game_id, ...p });
    }
    if (mine.length) tables['game_detail'] = mine;
  } catch {}
  return {
    what: 'Your TagBalls account data',
    made: new Date(now).toISOString(),
    notes: [
      'Times are milliseconds since 1970 (UTC). Ids are TagBalls ids.',
      'Not included: staff and moderation records about the account, global chat lines (the last 100 lines site-wide), and what this browser keeps (settings, replays and drafts stay on your device).',
      `When the account is deleted, its name is held for ${NAME_HOLD_DAYS} days so nobody else can take it, with the date it was deleted and the date the hold ends; nothing else of the account is kept there.`,
      ...(truncated.length ? [`Each table stops at ${EXPORT_MAX.toLocaleString('en-US')} rows. These had more and are cut: ${truncated.join(', ')}.`] : []),
    ],
    account: u,
    tables,
    ...(truncated.length ? { truncated } : {}),
  };
}

/* ---------- routes ---------- */

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

interface PrivacyCtx {
  db: Db;
  user: UserRow | null;
  secure: boolean;
  limited(key: string, max: number, ms: number): boolean;
  /* the account's forum threads, posts and thanks, from the forum Worker (forum.ts exportOf); unset without forums */
  forumExport?(userId: number): Promise<unknown>;
  /* the account's own lines in kept replays' chat files (replaysAll.ts replayChatExport); unset while that is off */
  replayChatExport?(userId: number): Promise<unknown[]>;
  /* undo: the subscriptions the deletion set to end run on again (store.ts resumeSubsAfterUndo) */
  resumeBilling?(user: UserRow): Promise<'none' | 'resumed' | 'failed'>;
}

export async function privacyRoute(ctx: PrivacyCtx, req: Request, path: string): Promise<Response | null> {
  const { db, user } = ctx;
  const method = req.method;
  if (path === '/api/me/export' && method === 'GET') {
    if (!EXPORT_LIVE) return json(404, { error: 'Not found.' });
    if (!user) return json(401, { error: 'Sign in first.' });
    if (ctx.limited(`export:${user.id}`, limit('privacy.export.count'), limit('privacy.export.ms'))) return json(429, { error: 'Try again in an hour.' });
    const day = new Date().toISOString().slice(0, 10);
    const out: ReturnType<typeof exportOf> & { forum?: unknown; replay_chat?: unknown } = exportOf(db, user);
    /* kept replays' chat files are in the replay bucket (replaysAll.ts): the account's own lines */
    if (ctx.replayChatExport) out.replay_chat = await ctx.replayChatExport(user.id).catch(() => 'Replay chat couldn’t be read. Download again later for your lines in kept replays.');
    /* the forums keep their own storage (forum.ts): asked here; if they can't answer, the file says so */
    if (ctx.forumExport) out.forum = await ctx.forumExport(user.id).catch(() => 'The forums couldn’t be reached. Download again later for your forum posts.');
    return new Response(JSON.stringify(out, null, 1), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="tagballs-${user.name.replace(/[^A-Za-z0-9_.-]/g, '_')}-${day}.json"` },
    });
  }
  if (path === '/api/me/keep' && method === 'POST') {
    if (!user) return json(401, { error: 'Sign in first.' });
    db.sql.run('UPDATE users SET delete_at = 0 WHERE id = ?', user.id);
    const plus = ctx.resumeBilling ? await ctx.resumeBilling(user) : 'none';
    return json(200, { ok: true, plus });
  }
  if (path === '/api/me' && method === 'GET' && user) {
    await applyAgeMark(db, user, req.headers);
    return null;
  }
  if (path === '/api/me/age' && method === 'POST') {
    if (!AGE_ASKED) return json(404, { error: 'Not found.' });
    if (!user) return json(401, { error: 'Sign in first.' });
    /* a range once (Under 13 again a year later); a skip leaves it open. Otherwise staff change it, by hand */
    if (!ageOpen(user)) return json(409, { error: 'Already saved.' });
    let b: Record<string, unknown> = {};
    try {
      b = (await req.json()) as Record<string, unknown>;
    } catch {}
    if (b.band === AGE_SKIPPED) {
      /* closing the modal: not asked again; a yearly Under 13 question skipped keeps Under 13 for another year */
      if (explicitBand(user)) db.sql.run('UPDATE users SET age_at = ? WHERE id = ?', Date.now(), user.id);
      else db.sql.run('UPDATE users SET age_band = ?, age_at = ? WHERE id = ?', AGE_SKIPPED, Date.now(), user.id);
      return json(200, { ok: true, band: explicitBand(user) ? row(user).age_band : AGE_SKIPPED });
    }
    if (!isAgeBand(b.band)) return json(400, { error: 'Pick one.' });
    /* a first range in a browser that gave one for another account in the last day: that range stands */
    const band = (!explicitBand(user) && (await ageMarkOf(db.sql, req.headers))) || b.band;
    db.sql.run('UPDATE users SET age_band = ?, age_at = ? WHERE id = ?', band, Date.now(), user.id);
    if (band === KID_BAND) kidLeavesCommunities(db.sql, user.id);
    if (band === KID_BAND) kidLeavesClans(db.sql, user.id);
    return json(200, { ok: true, band }, { 'set-cookie': await ageMarkCookie(db.sql, band, ctx.secure) });
  }
  if (path === '/api/friends/code' && method === 'GET') {
    if (!user) return json(401, { error: 'Sign in first.' });
    return json(200, { code: friendCodeOf(db.sql, user.id) });
  }
  return null;
}

/* what /api/me adds */
export function meExtras(u: UserRow) {
  const r = row(u);
  return {
    ageAsked: !ageDue(u),
    /* null (not asked), 'skipped', or the range: Account shows it, or the question when open */
    ageBand: AGE_ASKED ? (r.age_band ?? null) : null,
    kid: isKid(u),
    deleteAt: r.delete_at ?? 0,
  };
}
