import type { Db, Sql, UserRow } from './db';
import { notify } from './notify';
import { CALL_NOTE_MAX, CALLS_PER_DAY, LOG_TYPE_ACTIONS, ROOM_LOG_ACTION, ROOM_POWER, isRole, type RoomPower, type LogRole, type LogTargetKind, type Power, type Role, type StaffMe } from '../shared/staff';
import type { PresenceRoom } from './social';

export function staffSchema(sql: Sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS staff_roles (user_id INTEGER NOT NULL, role TEXT NOT NULL, granted_by INTEGER, granted_by_name TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', PRIMARY KEY (user_id, role))");
  sql.exec('CREATE INDEX IF NOT EXISTS users_admin ON users(id) WHERE admin = 1');
  /* the admin log becomes the staff log: the role an action used, and what it was done to (a user, map, room or call) */
  /* the audit log's values: before and after (credits 1200 → 1700, role none → moderator), the reason, when a mute or
     ban ends, and the game it happened in (name, and where to watch it). Rows from before these stay null. */
  for (const col of ["role TEXT NOT NULL DEFAULT 'admin'", "kind TEXT NOT NULL DEFAULT 'user'", 'ref TEXT', 'before TEXT', 'after TEXT', 'reason TEXT', 'until INTEGER', 'game TEXT', 'game_ref TEXT']) {
    try {
      sql.exec(`ALTER TABLE admin_log ADD COLUMN ${col}`);
    } catch {
      /* already there */
    }
  }
  sql.exec('CREATE INDEX IF NOT EXISTS admin_log_actor ON admin_log(admin, id)');
  sql.exec('CREATE INDEX IF NOT EXISTS admin_log_action ON admin_log(action, id)');
  /* kept for good, so every filter has an index ending in id (pages go by id, never OFFSET): who did it (any case),
     and what it was done to (an account, or a map, room or group by its ref) */
  sql.exec('CREATE INDEX IF NOT EXISTS admin_log_actor_nc ON admin_log(admin COLLATE NOCASE, id)');
  sql.exec('CREATE INDEX IF NOT EXISTS admin_log_target ON admin_log(target_id, id)');
  sql.exec('CREATE INDEX IF NOT EXISTS admin_log_ref ON admin_log(kind, ref, id)');
  /* cheating calls: copies of every name, so a call survives renames and deleted accounts */
  sql.exec(
    "CREATE TABLE IF NOT EXISTS mod_calls (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, caller_id INTEGER NOT NULL, caller TEXT NOT NULL, target_id INTEGER, target TEXT NOT NULL, target_user TEXT, room_id TEXT NOT NULL, room_code TEXT, private INTEGER NOT NULL DEFAULT 0, map TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', closed_at INTEGER, closed_by TEXT, close_note TEXT)",
  );
  sql.exec('CREATE INDEX IF NOT EXISTS mod_calls_open ON mod_calls(status, id)');
  sql.exec('CREATE INDEX IF NOT EXISTS mod_calls_caller ON mod_calls(caller_id, at)');
}

/* account deleted: its roles go (the log and calls keep their copies of the name) */
export function deleteStaffOf(sql: Sql, userId: number) {
  sql.run('DELETE FROM staff_roles WHERE user_id = ?', userId);
}

/* who is an admin: the account's flag, nothing else */
export const isAdminUser = (u: Pick<UserRow, 'admin'>) => !!u.admin;
/* the account ids (the setting, comma separated) that get the flag at each start */
export function flagAdmins(sql: Sql, ids: string | undefined) {
  for (const id of (ids ?? '').split(',').map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x > 0)) sql.run('UPDATE users SET admin = 1 WHERE id = ? AND admin = 0', id);
}

export const rolesOf = (sql: Sql, userId: number): Role[] =>
  sql.all<{ role: string }>('SELECT role FROM staff_roles WHERE user_id = ? ORDER BY role', userId).map((r) => r.role).filter(isRole);

const POWER_OF: Partial<Record<Role, Power>> = { mod: 'moderate', maps: 'maps', leagues: 'leagues' };

/* The one permission check. 'staff': any role (seeing the staff log). */
export function can(sql: Sql, u: UserRow | null | undefined, power: Power | 'staff'): boolean {
  if (!u) return false;
  if (isAdminUser(u)) return true;
  if (power === 'admin') return false;
  const roles = rolesOf(sql, u.id);
  return power === 'staff' ? roles.length > 0 : roles.some((r) => POWER_OF[r] === power);
}

export function staffMe(sql: Sql, u: UserRow): StaffMe {
  const all: Power[] = ['maps', 'moderate', 'leagues', 'admin'];
  /* (the roles read once: can and mayEditWiki below, asked per power, read them again each time; 5 reads on every /api/me) */
  const roles = rolesOf(sql, u.id), admin = isAdminUser(u);
  const may = (p: Power) => admin || (p !== 'admin' && roles.some((r) => POWER_OF[r] === p));
  return { roles, can: all.filter(may), ...(admin || roles.some((r) => r === 'mod' || r === 'wiki') ? { wiki: true } : {}) };
}

/* the power an action uses, so the log can say which role it was done with */
function powerOfAction(action: string): Power {
  if (LOG_TYPE_ACTIONS.moderation.includes(action) || LOG_TYPE_ACTIONS.calls.includes(action)) return 'moderate';
  /* in-game controls: the power the room table gives them (moving someone to spectators, ending a game) */
  const room = (Object.keys(ROOM_LOG_ACTION) as RoomPower[]).find((k) => ROOM_LOG_ACTION[k] === action);
  if (room) return ROOM_POWER[room];
  if (LOG_TYPE_ACTIONS.maps.includes(action) && action !== 'map author' && action !== 'switch map') return 'maps';
  if (LOG_TYPE_ACTIONS.leagues.includes(action)) return 'leagues';
  return 'admin';
}
export function roleUsed(sql: Sql, actor: Pick<UserRow, 'id' | 'admin' | 'name'>, action: string): LogRole {
  const power = powerOfAction(action);
  if (power === 'admin' || isAdminUser(actor)) return 'admin';
  const roles = rolesOf(sql, actor.id);
  const role = (Object.keys(POWER_OF) as Role[]).find((r) => POWER_OF[r] === power && roles.includes(r));
  return role ?? 'admin';
}

export interface LogTarget {
  kind: LogTargetKind;
  /* a user's account name, a map id, a room id or a call id */
  ref?: string | number | null;
  name: string;
  /* users: their account id */
  userId?: number | null;
}

/* what a log line says beyond who, what and to whom */
export interface LogInfo {
  detail?: string;
  /* the value before and after (credits "1200" → "1700", role "none" → "Moderator", map "public" → "deleted") */
  before?: string | number | null;
  after?: string | number | null;
  reason?: string;
  /* mutes and bans: when it ends (MOD_FOREVER = for good) */
  until?: number | null;
  /* the game it happened in */
  game?: { name: string; ref?: string | null } | null;
}

const clip = (v: unknown, n: number) => (v === undefined || v === null || v === '' ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, n) || null);

/* THE audit log helper: every staff action writes exactly one row through here (append-only; nothing edits or
   deletes rows). The role is worked out from the action unless given. `info` may be just the detail text. */
export function logStaff(sql: Sql, actor: Pick<UserRow, 'id' | 'admin' | 'name'>, action: string, target: LogTarget, info: string | LogInfo = '', role?: LogRole) {
  const i: LogInfo = typeof info === 'string' ? { detail: info } : info;
  sql.run(
    'INSERT INTO admin_log (at, admin_id, admin, action, target_id, target, detail, role, kind, ref, before, after, reason, until, game, game_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    Date.now(), actor.id, actor.name, action, target.userId ?? null, target.name.slice(0, 80), (i.detail ?? '').slice(0, 300), role ?? roleUsed(sql, actor, action), target.kind,
    target.ref === undefined || target.ref === null ? null : String(target.ref).slice(0, 80),
    clip(i.before, 120), clip(i.after, 120), clip(i.reason, 200), i.until && Number.isFinite(i.until) ? Math.round(i.until) : null,
    clip(i.game?.name, 80), clip(i.game?.ref, 120),
  );
}

/* "CTF: +Harbor, -Bloom · Gravity: back to default" */
export function rotationDiff(before: Record<string, string[]>, after: Record<string, string[]>, labels: Record<string, string>, nameOf: (id: string) => string) {
  const parts: string[] = [];
  for (const q of Object.keys(after)) {
    const a = before[q] ?? [], b = after[q] ?? [];
    if (a.join() === b.join()) continue;
    if (!b.length) {
      parts.push(`${labels[q] ?? q}: back to default`);
      continue;
    }
    const add = b.filter((id) => !a.includes(id)).map((id) => `+${nameOf(id)}`);
    const drop = a.filter((id) => !b.includes(id)).map((id) => `-${nameOf(id)}`);
    const changes = [...add, ...drop];
    parts.push(`${labels[q] ?? q}: ${changes.length ? changes.join(', ') : 'new order'}`);
  }
  return parts.join(' · ') || 'no change';
}

/* ---------- cheating calls ---------- */

/* the game a room action or call came from */
export interface RoomRef {
  id: string;
  code: string | null;
  private: boolean;
  map: string;
}

/* where a moderator watches a game: public rooms by id, private ones by their join code */
export const watchPath = (r: { id: string; code: string | null; private: boolean }) =>
  r.private ? (r.code ? `/g/${r.code}?watch=1` : null) : `/watch?room=${encodeURIComponent(r.id)}`;

export interface RoomCall {
  caller: number;
  target: { userId: number | null; name: string; account?: string };
  note?: string;
  room: RoomRef;
}

interface CallCtx {
  db: Db;
  presence(): PresenceRoom[];
  /* seen on the site lately (social.ts) */
  onSite(userId: number): boolean;
}

function moderatorIds(sql: Sql): number[] {
  const ids = new Set(sql.all<{ user_id: number }>("SELECT user_id FROM staff_roles WHERE role = 'mod'").map((r) => r.user_id));
  for (const r of sql.all<{ id: number }>('SELECT id FROM users WHERE admin = 1')) ids.add(r.id);
  return [...ids];
}

const inRooms = (ctx: CallCtx) => {
  try {
    return ctx.presence();
  } catch {
    return [];
  }
};

/* A call from a game (the room checked the caller and target are in it, once per game). Returns an error for the
   caller, or null when it went through: queued, and online moderators get a bell note (and a toast on the site). */
export function fileCall(ctx: CallCtx, c: RoomCall, now = Date.now()): string | null {
  const sql = ctx.db.sql;
  const caller = ctx.db.userById(c.caller);
  if (!caller) return 'Sign in to call a mod.';
  const today = sql.get<{ n: number }>('SELECT COUNT(*) n FROM mod_calls WHERE caller_id = ? AND at > ?', caller.id, now - 864e5)?.n ?? 0;
  if (today >= CALLS_PER_DAY) return `You can call a mod ${CALLS_PER_DAY} times a day.`;
  if (sql.get('SELECT 1 FROM mod_calls WHERE caller_id = ? AND room_id = ? AND target = ? AND at > ?', caller.id, c.room.id, c.target.name, now - 30 * 60_000)) return 'You already called a mod about them.';
  const note = String(c.note ?? '').replace(/\s+/g, ' ').trim().slice(0, CALL_NOTE_MAX);
  const id = sql.run(
    'INSERT INTO mod_calls (at, caller_id, caller, target_id, target, target_user, room_id, room_code, private, map, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    now, caller.id, caller.name, c.target.userId, c.target.name.slice(0, 40), c.target.account ?? null, c.room.id.slice(0, 80), c.room.code, c.room.private ? 1 : 0, c.room.map.slice(0, 60), note,
  ).lastId;
  /* moderators online now: on the site lately, or in a game */
  const playing = new Set(inRooms(ctx).flatMap((r) => r.users));
  const watch = watchPath(c.room);
  for (const uid of moderatorIds(sql)) {
    if (uid === caller.id || uid === c.target.userId) continue;
    if (!playing.has(uid) && !ctx.onSite(uid)) continue;
    notify(sql, uid, 'call', null, { text: `Cheating call: ${c.target.name} on ${c.room.map || 'a map'}`, join: watch, call: id });
  }
  return null;
}

/* ---------- the audit log: reading it ---------- */

/* ---------- routes ---------- */

interface StaffCtx extends CallCtx {
  user: UserRow | null;
}

export async function staffRoute(ctx: StaffCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  const ours = false;
  return null;
}
