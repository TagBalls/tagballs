import type { Sql, UserRow } from './db';
import { isKid } from './privacy';
import { followable, type ShownFriends } from './hangoutFriends';
import { KID_BAND } from '../shared/age';
import { KID_LIMITS_LIVE } from '../shared/privacyLive';
import { TICKET_MS } from './hostTicket';
import { blockedAmong } from './friendsShown';

/* a guest, anywhere a private world would take them (they stay where they are) */
export const PRIVATE_GUEST_MSG = 'Sign in to join a private world.';
export const NO_GAME_MSG = 'That game has ended or the link is wrong.';
export const PRIVATE_SHUT_MSG = NO_GAME_MSG;
const PRUNE_MS = 10 * 60_000;
const PRIVATE_LETIN_MS = TICKET_MS;
const LETIN_CODES_MAX = 4000;
/* the least time between two evict calls for the same copy and account (api.ts privEvict); a failed call is asked
   again at the next report whatever this says */
export const PRIVATE_EVICT_FLOOR_MS = 2000;

export class PrivWorlds {
  private copies: Map<string, { world: string; place: string }> | null = null;
  private cfg = new Map<string, boolean>();
  private pruned = 0;
  /* who the join check let into each private copy, by account name, and when: kept PRIVATE_LETIN_MS whatever the room
     reports or a sweep drops (the kid rule reads it: Q1, Q1c), in memory (a World restart forgets it; tickets signed
     before a restart are caught by the report check, api.ts privReport) */
  private letIns = new Map<string, Map<string, number>>();
  constructor(private sql: Sql) {}
  letIn(code: string, name: string, now = Date.now()) {
    let m = this.letIns.get(code);
    if (!m) {
      if (this.letIns.size >= LETIN_CODES_MAX) for (const [k, v] of this.letIns) if (![...v.values()].some((t) => now - t < PRIVATE_LETIN_MS)) this.letIns.delete(k);
      if (this.letIns.size >= LETIN_CODES_MAX) this.letIns.delete(this.letIns.keys().next().value!);
      m = new Map();
      this.letIns.set(code, m);
    }
    m.set(name, now);
  }
  /* the accounts let into this copy in the last PRIVATE_LETIN_MS */
  recent(code: string, now = Date.now()): string[] {
    const m = this.letIns.get(code);
    if (!m) return [];
    const out: string[] = [];
    for (const [n, t] of m) {
      if (now - t < PRIVATE_LETIN_MS) out.push(n);
      else m.delete(n);
    }
    if (!m.size) this.letIns.delete(code);
    return out;
  }
  private load(): Map<string, { world: string; place: string }> {
    if (this.copies) return this.copies;
    this.sql.exec('CREATE TABLE IF NOT EXISTS hang_private (code TEXT PRIMARY KEY, world TEXT NOT NULL, place TEXT NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS hang_worlds (world TEXT PRIMARY KEY, friends INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)');
    const m = new Map<string, { world: string; place: string }>();
    for (const r of this.sql.all<{ code: string; world: string; place: string }>('SELECT code, world, place FROM hang_private')) m.set(r.code, { world: r.world, place: r.place });
    this.copies = m;
    return m;
  }
  /* the world a private copy belongs to (undefined: not a private copy) */
  worldOf(code: string | null | undefined): string | undefined {
    return code ? this.load().get(code)?.world : undefined;
  }
  /* any copy of this world in the record (a live one or one whose setup is still kept) */
  has(world: string): boolean {
    for (const v of this.load().values()) if (v.world === world) return true;
    return false;
  }
  /* its place (the join check takes a copy back from this when the room setup is gone: P7b) */
  placeOf(code: string): string | undefined {
    return this.load().get(code)?.place;
  }
  add(code: string, world: string, place: string, now = Date.now()) {
    const m = this.load();
    this.sql.run('INSERT OR REPLACE INTO hang_private (code, world, place, at) VALUES (?, ?, ?, ?)', code, world, place, now);
    m.set(code, { world, place });
    if (now - this.pruned > PRUNE_MS) {
      this.pruned = now;
      /* (only rows whose room setup is gone: worker.ts keeps a setup while its room runs) */
      try {
        const gone = this.sql.all<{ code: string }>('SELECT code FROM hang_private WHERE at < ? AND code NOT IN (SELECT code FROM room_configs)', now - PRUNE_MS);
        for (const r of gone) {
          this.sql.run('DELETE FROM hang_private WHERE code = ?', r.code);
          m.delete(r.code);
        }
      } catch {
        /* (no room_configs table yet: nothing to prune) */
      }
    }
  }
  /* Group only (false, the default) or Friends can join (true) */
  friends(world: string): boolean {
    this.load();
    const kept = this.cfg.get(world);
    if (kept !== undefined) return kept;
    const on = !!this.sql.get<{ friends: number }>('SELECT friends FROM hang_worlds WHERE world = ?', world)?.friends;
    if (this.cfg.size > 5000) this.cfg.clear();
    this.cfg.set(world, on);
    return on;
  }
  setFriends(world: string, on: boolean, now = Date.now()) {
    this.load();
    this.sql.run('INSERT INTO hang_worlds (world, friends, at) VALUES (?, ?, ?) ON CONFLICT(world) DO UPDATE SET friends = excluded.friends, at = excluded.at', world, on ? 1 : 0, now);
    this.cfg.set(world, on);
  }
  get size() {
    return this.load().size;
  }
}

export interface PrivCtx {
  worlds: PrivWorlds;
  /* the group this member key (`u:<id>` or `g:<browser id>`) is in now (groups.ts memberGroup) */
  groupOf(key: string): string | null;
  /* the group's leader as an account id, null when a guest leads (groups.ts leaderAccount) */
  leaderOf(code: string): number | null;
  /* key leads that group (groups.ts leads) */
  leads(code: string, key: string): boolean;
  /* the group's accounts by name, and its guests' browser ids (groups.ts memberNames, memberGids) */
  memberNames(code: string): string[];
  memberGids(code: string): string[];
  /* the group's guests' names as the group shows them (the leader's "stayed in public" line) */
  guestNames(code: string): string[];
  userByName(name: string): UserRow | null | undefined;
  userById(id: number): UserRow | null | undefined;
}

const memberKey = (user: UserRow | null, gid?: string) => (user ? `u:${user.id}` : gid ? `g:${gid}` : '');

/* a guest who is a member of this world's group (told PRIVATE_GUEST_MSG rather than a code with no game) */
export function guestMember(ctx: PrivCtx, world: string, gid: string | undefined): boolean {
  return !!gid && world.startsWith('grp:') && ctx.memberGids(world.slice(4)).includes(gid);
}

function ownerOf(ctx: PrivCtx, world: string): UserRow | null {
  const id = world.startsWith('acc:') ? Number(world.slice(4)) : world.startsWith('grp:') ? ctx.leaderOf(world.slice(4)) : null;
  return id && Number.isInteger(id) ? ctx.userById(id) ?? null : null;
}

export function worldMembers(ctx: PrivCtx, world: string): { names: Set<string>; gids: Set<string> } {
  if (world.startsWith('grp:')) return { names: new Set(ctx.memberNames(world.slice(4))), gids: new Set(ctx.memberGids(world.slice(4))) };
  const o = ownerOf(ctx, world);
  return { names: new Set(o ? [o.name] : []), gids: new Set() };
}

/* the people a copy holds (the room's report and those on their way): accounts by name, guests by browser id, and
   guests the room reports without one; recent: accounts the join check let in within PRIVATE_LETIN_MS (the kid rule
   counts them whether the room has reported them or not) */
export interface Occupants { users: string[]; gids: string[]; unknown: number; recent?: string[] }

/* of a copy's people, those World would no longer let into `world` (accounts by name), and whether a guest there is not
   a member (guests come in only as group members) */
export function strangersIn(sql: Sql, ctx: PrivCtx, friends: ShownFriends | undefined, world: string, o: Occupants, now = Date.now()): { names: string[]; guests: boolean } {
  const m = worldMembers(ctx, world);
  const names: string[] = [];
  for (const n of o.users) {
    if (m.names.has(n)) continue;
    const u = ctx.userByName(n);
    if (!u || !privAccess(sql, ctx, friends, world, u, undefined, o.users, now)) names.push(n);
  }
  /* (guests: never in a private world, members or not) */
  return { names, guests: o.gids.length > 0 };
}

export function kidMayJoin(ctx: PrivCtx, world: string, o: Occupants, self?: string): boolean {
  const m = worldMembers(ctx, world);
  return o.unknown === 0 && [...o.users, ...(o.recent ?? [])].every((n) => n === self || m.names.has(n)) && o.gids.length === 0;
}

export function reportGone(sql: Sql, ctx: PrivCtx, friends: ShownFriends | undefined, world: string, names: readonly string[], recent: readonly string[], now = Date.now()): string[] {
  const m = worldMembers(ctx, world);
  const out: string[] = [];
  const others = [...new Set(names)].filter((n) => !m.names.has(n));
  if (!others.length) return out;
  const membersThere = names.filter((n) => m.names.has(n));
  const users = [...new Set([...names, ...recent])];
  for (const n of others) {
    const u = ctx.userByName(n);
    if (!u) continue;
    if (!privAccess(sql, ctx, friends, world, u, undefined, users, now)) out.push(n);
    else if (membersThere.length && blockedAmong(sql, u.id, membersThere).size) out.push(n);
    else if (others.length > 1 && blockedBy(sql, u.id, others.filter((x) => x !== n))) out.push(n);
  }
  return out;
}

/* someone among these names blocked this account */
function blockedBy(sql: Sql, id: number, names: readonly string[]): boolean {
  try {
    return !!sql.get('SELECT 1 AS x FROM json_each(?) j JOIN users u ON u.name = j.value JOIN blocks b ON b.user_id = u.id AND b.blocked_id = ? LIMIT 1', JSON.stringify(names.slice(0, 128)), id);
  } catch {
    return false;
  }
}

/* anyone under 13 among these account names (one statement; none when the kid rules are off) */
function kidAmong(sql: Sql, names: readonly string[]): boolean {
  if (!KID_LIMITS_LIVE || !names.length) return false;
  return !!sql.get('SELECT 1 AS x FROM json_each(?) j JOIN users u ON u.name = j.value WHERE u.age_band = ? LIMIT 1', JSON.stringify([...new Set(names)].slice(0, 128)), KID_BAND);
}

/* how the caller may be in `world`: 'member', 'friend' (see the top), or null. users: the accounts in the copy they would
   enter (for the friends path's under-13 rule) */
export function privAccess(sql: Sql, ctx: PrivCtx, friends: ShownFriends | undefined, world: string, user: UserRow | null, gid: string | undefined, users: readonly string[], now = Date.now()): 'member' | 'friend' | null {
  if (!user) return null;
  const key = memberKey(user, gid);
  if (world === `acc:${user.id}`) return 'member';
  if (world.startsWith('grp:') && ctx.groupOf(key) === world.slice(4)) return 'member';
  if (!user || isKid(user) || !friends || !ctx.worlds.friends(world)) return null;
  const owner = ownerOf(ctx, world);
  if (!owner || owner.id === user.id) return null;
  if (!followable(sql, friends.names(sql, user.id, now), user, [owner.name]).has(owner.name)) return null;
  if (kidAmong(sql, world.startsWith('grp:') ? [...users, ...ctx.memberNames(world.slice(4))] : users)) return null;
  return 'friend';
}
