import { forumForget } from './forumForget';
import type { Db, Sql, UserRow } from './db';
import { notify } from './notify';
import { MOD_FOREVER } from '../shared/social';
import type { PresenceRoom } from './social';
import { can, logStaff, rolesOf, roleUsed, staffSchema, watchPath, type LogInfo, type LogTarget, type RoomRef } from './staff';
import { BAN_DAYS, MUTE_MINUTES, REASON_MAX, ROOM_LOG_ACTION, ROOM_POWER, daysLabel, minutesLabel, type Power, type RoomPower } from '../shared/staff';

export const isMuted = (u: Pick<UserRow, 'muted_until'>) => (u.muted_until ?? 0) > Date.now();
export const isBanned = (u: Pick<UserRow, 'banned_until'>) => (u.banned_until ?? 0) > Date.now();

export { BANNED_MSG, MUTED_MSG } from '../shared/social';

export function moderationSchema(sql: Sql) {
  for (const col of ['muted_until', 'banned_until']) {
    try {
      sql.exec(`ALTER TABLE users ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
    } catch {
      /* already there */
    }
  }
  /* names are copies, so the log survives an account being renamed or deleted */
  sql.exec('CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, admin_id INTEGER NOT NULL, admin TEXT NOT NULL, action TEXT NOT NULL, target_id INTEGER, target TEXT NOT NULL, detail TEXT NOT NULL DEFAULT \'\')');
  sql.exec('CREATE INDEX IF NOT EXISTS admin_log_at ON admin_log(at)');
  staffSchema(sql);
}

export function logAction(sql: Sql, admin: UserRow, action: string, target: { id: number | null; name: string }, detail = '') {
  logStaff(sql, admin, action, { kind: 'user', ref: target.name, name: target.name, userId: target.id }, detail);
}

interface ModCtx {
  db: Db;
  user: UserRow | null;
  isAdmin(u: UserRow): boolean;
  can(u: UserRow, power: Power): boolean;
  presence(): PresenceRoom[];
  /* drops an account from every game room it's in; true if it was in one ('block': those games keep them out too) */
  kick(userId: number, why: 'kick' | 'ban' | 'block'): Promise<boolean> | boolean;
  /* tells the rooms an account is in about a new mute (0 = unmuted) */
  mute(userId: number, until: number): Promise<void> | void;
  ip?: string;
}

export async function moderationRoute(ctx: ModCtx, req: Request, path: string, url: URL): Promise<Response | null> {
  return null;
}

/* the game a room action happened in, for the audit log: its map, and where to watch it */
const gameOf = (r: RoomRef) => ({ name: r.map || (r.private ? 'a private game' : 'a public game'), ref: watchPath(r) });
const utc = (t: number) => `${new Date(t).toISOString().replace('T', ' ').slice(0, 16)} UTC`;

interface ModOpts {
  minutes?: unknown;
  /* the older form: 1 or 24, 0 = for good */
  hours?: unknown;
  days?: unknown;
  reason?: unknown;
  /* kick: the games they're in keep them out until those games close */
  block?: boolean;
  /* a room action (in that game): already done there, so a kick is only logged */
  room?: RoomRef;
}

/* One moderation action by a moderator or admin on an account, logged. Returns an error, or null when done. The
   API and game rooms both come through here. */
async function applyMod(ctx: Pick<ModCtx, 'db' | 'can' | 'kick' | 'mute'>, actor: UserRow, target: UserRow, action: string, o: ModOpts): Promise<{ status: number; error: string } | null> {
  const sql = ctx.db.sql;
  const now = Date.now();
  if (!['mute', 'unmute', 'ban', 'unban', 'kick'].includes(action)) return { status: 400, error: 'Unknown action.' };
  if (!ctx.can(actor, 'moderate')) return { status: 403, error: 'Moderators only.' };
  if (target.id === actor.id) return { status: 400, error: 'That’s you.' };
  const admin = ctx.can(actor, 'admin');
  const targetAdmin = can(sql, target, 'admin');
  if (!admin && (targetAdmin || rolesOf(sql, target.id).length)) return { status: 403, error: 'Moderators can’t act on staff.' };
  if ((action === 'mute' || action === 'ban') && targetAdmin) return { status: 403, error: 'Admins can’t be muted or banned.' };
  const reason = String(o.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
  const game = o.room ? gameOf(o.room) : null;
  const log = (detail: string, more: LogInfo = {}) => logStaff(sql, actor, action, { kind: 'user', ref: target.name, name: target.name, userId: target.id }, { detail, reason, game, ...more }, admin ? 'admin' : roleUsed(sql, actor, action));
  switch (action) {
    case 'mute': {
      let minutes = o.minutes === undefined ? (o.hours === undefined ? 0 : Number(o.hours) * 60) : Number(o.minutes);
      if (!Number.isFinite(minutes)) minutes = -1;
      if (minutes === 0 && !admin) return { status: 403, error: 'Moderators mute for a set time.' };
      if (minutes !== 0 && !(MUTE_MINUTES as readonly number[]).includes(minutes)) return { status: 400, error: 'Mute for 10 min, 1 h or 24 h.' };
      const until = minutes ? now + minutes * 60_000 : MOD_FOREVER;
      sql.run('UPDATE users SET muted_until = ? WHERE id = ?', until, target.id);
      log(minutes ? `for ${minutesLabel(minutes)}` : 'for good', { until });
      notify(sql, target.id, 'notice', null, { text: minutes ? `You were muted for ${minutesLabel(minutes)}.` : 'You were muted.' });
      await ctx.mute(target.id, until);
      break;
    }
    case 'unmute':
      sql.run('UPDATE users SET muted_until = 0 WHERE id = ?', target.id);
      log('', isMuted(target) ? { before: (target.muted_until ?? 0) >= MOD_FOREVER ? 'muted for good' : `muted until ${utc(target.muted_until)}`, after: 'not muted' } : {});
      notify(sql, target.id, 'notice', null, { text: 'You can chat again.' });
      await ctx.mute(target.id, 0);
      break;
    case 'ban': {
      const days = o.days === undefined || o.days === null ? 0 : Number(o.days);
      if (days === 0 && !admin) return { status: 403, error: 'Moderators ban for a set time.' };
      if (days !== 0 && !(BAN_DAYS as readonly number[]).includes(days)) return { status: 400, error: 'Ban for 1, 7 or 30 days.' };
      if (!reason && !admin) return { status: 400, error: 'Add a reason.' };
      const until = days ? now + days * 864e5 : MOD_FOREVER;
      sql.run('UPDATE users SET banned_until = ? WHERE id = ?', until, target.id);
      /* the forum Worker drops its kept answer for them (forumForget.ts) */
      forumForget(target.id);
      log(days ? `for ${daysLabel(days)}` : 'for good', { until });
      await ctx.kick(target.id, 'ban');
      break;
    }
    case 'unban':
      sql.run('UPDATE users SET banned_until = 0 WHERE id = ?', target.id);
      log('', isBanned(target) ? { before: (target.banned_until ?? 0) >= MOD_FOREVER ? 'banned for good' : `banned until ${utc(target.banned_until)}`, after: 'not banned' } : {});
      break;
    case 'kick': {
      /* a game room already removed them; elsewhere, every room they're in drops them */
      const was = o.room ? true : await ctx.kick(target.id, o.block ? 'block' : 'kick');
      if (!was) return { status: 409, error: 'They’re not in a game.' };
      log(o.block ? 'blocked from rejoining' : '');
      break;
    }
  }
  return null;
}

/* what a game room reports after a moderator acted there (room.ts onStaff) */
export interface RoomStaffAction {
  by: number;
  /* kick, mute, ban, or a room control's log name (ROOM_LOG_ACTION: 'switch map', 'end game', 'to spectators', ...) */
  action: 'kick' | 'mute' | 'ban' | 'switch map' | 'room settings' | 'skip game' | 'restart game' | 'end game' | 'to spectators' | 'switch team' | 'take host'
    | 'pause game' | 'resume game' | 'room bots' | 'start game' | 'close room';
  /* kick: kept out of that game */
  block?: boolean;
  /* the player acted on: an account, or a guest (userId null) */
  target?: { userId: number | null; name: string };
  minutes?: number;
  days?: number;
  reason?: string;
  /* room controls: what changed ("to Harbor", "time 10 min") */
  detail?: string;
  /* and the value it changed from and to, when there's one (the map: "Harbor" → "Bloom") */
  before?: string;
  after?: string;
  room: RoomRef;
}

/* A game room's staff action: the room already did it there; this checks the role again, makes mutes and bans
   last (accounts), and logs it. Guests only exist in that game, so for them it's only logged. */
export async function roomStaffAction(ctx: Pick<ModCtx, 'db' | 'can' | 'kick' | 'mute'>, a: RoomStaffAction) {
  const sql = ctx.db.sql;
  const actor = ctx.db.userById(a.by);
  if (!actor) return;
  const reason = String(a.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
  const game = gameOf(a.room);
  /* a guest only exists in that game: the row points at the game */
  const guest = (name: string): LogTarget => ({ kind: 'room', ref: a.room.id, name });
  if (a.action !== 'kick' && a.action !== 'mute' && a.action !== 'ban') {
    const what = (Object.keys(ROOM_LOG_ACTION) as RoomPower[]).find((k) => ROOM_LOG_ACTION[k] === a.action);
    if (!what || !ctx.can(actor, ROOM_POWER[what])) return;
    const role = ctx.can(actor, 'admin') ? 'admin' : undefined;
    const t = a.target;
    const info: LogInfo = { detail: a.detail ?? '', before: a.before, after: a.after, reason };
    if (t && t.userId !== null) {
      const u = ctx.db.userById(t.userId);
      logStaff(sql, actor, a.action, { kind: 'user', ref: u?.name ?? t.name, name: u?.name ?? t.name, userId: t.userId }, { ...info, game }, role);
    } else if (t) {
      logStaff(sql, actor, a.action, guest(t.name), { ...info, detail: ['guest', a.detail].filter(Boolean).join(', '), game }, role);
    } else {
      /* the game itself, by its map: "ended the game in Harbor: at 2-1"; the link watches it */
      logStaff(sql, actor, a.action, guest(game.name), { ...info, detail: [a.room.private && a.room.map ? 'private' : '', a.detail].filter(Boolean).join(', '), game: { name: '', ref: game.ref } }, role);
    }
    return;
  }
  if (!ctx.can(actor, 'moderate') || !a.target) return;
  const target = a.target.userId !== null ? ctx.db.userById(a.target.userId) : undefined;
  if (target) {
    const bad = await applyMod(ctx, actor, target, a.action, { minutes: a.minutes, days: a.days, reason: a.reason, room: a.room, block: a.block });
    /* it happened in that game all the same, so it's logged (as only there) */
    if (bad) logStaff(sql, actor, a.action, { kind: 'user', ref: target.name, name: target.name, userId: target.id }, { detail: `only in that game (${bad.error})`, reason, game });
    return;
  }
  const time = a.action === 'mute' && a.minutes ? `for ${minutesLabel(a.minutes)}` : a.action === 'ban' && a.days ? 'for this game' : a.action === 'kick' && a.block ? 'blocked from rejoining' : '';
  logStaff(sql, actor, a.action, guest(a.target.name), { detail: ['guest', time].filter(Boolean).join(', '), reason, game, until: a.action === 'mute' && a.minutes ? Date.now() + a.minutes * 60_000 : null });
}
