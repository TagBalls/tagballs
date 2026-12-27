import { PLACE_COPIES_MAX, PLACE_UNREACHED_MAX } from './pace';
import type { Sql, UserRow } from './db';
import type { MapDef } from '../shared/map';
import type { RoomSummary } from './hostTypes';
import { DOOR_ID, WORLD_COPY_CAP, WORLD_COPY_CAP_OLD, copyCap, doorById, isHomeMap, pickOrder, type WorldCopy } from '../shared/world';
import { WORLD_HUB, WORLD_MAPS } from '../shared/worldMaps';
import { HANGOUT_PLACES, PLACE_BY_ID, PLACE_BY_MAP, PLACE_DEDICATED_MAX, PLACE_FACES, PLACE_NET_CAP, PLACE_STRANGER_CAP, copyName, placeStrangerCap, freeCopyNumber, type HangoutsAnswer, type PlaceCount, type PlaceFace } from '../shared/hangoutPlaces';
import { BLOCK_NAMES_MAX, blockedAmong, shownFriendNames, type FriendsKept } from './friendsShown';
import { facesOf, followable, type ShownFriends } from './hangoutFriends';
import { PlaceSeats, type SeatCopy, type SeatWho } from './placeSeats';
import { HANG_DOORS_LIVE } from '../shared/hangDoorsLive';
import { PRIVATE_GUEST_MSG, PRIVATE_SHUT_MSG, guestMember, kidMayJoin, privAccess, type Occupants, type PrivCtx } from './hangPrivate';
import { isKid } from './privacy';
import { REGIONS, REGION_LETTER } from './regions';
import { randomToken } from './auth';

export interface WorldHooks {
  rooms(): Promise<RoomSummary[]>;
  /* rooms World opened for world maps that the list may not hold yet (WorldFresh) */
  fresh?: WorldFresh;
  /* a new Hangout room on this map (api.ts createRoom with { hangout: true }) */
  create(def: MapDef): Promise<string>;
  /* friends lists kept between presses (friendsShown.ts; one per World): without it each press reads them */
  friends?: FriendsKept;
  proto: number;
  region: string | null;
  /* the places' own picking, for a door that leads to a Hangouts place (api.ts, under Go's limits) */
  place?(): PlaceHooks;
}
type Answer = { status: number; body: Record<string, unknown> };

/* the copies of a world map now running, as the picker sees them */
function copiesOf(rooms: readonly RoomSummary[], mapId: string, proto: number): WorldCopy[] {
  return rooms
    .filter((r) => r.hang && !r.place && r.code && r.mapId === mapId && r.v === proto && !r.locked)
    .map((r) => ({ code: r.code as string, humans: r.humans, region: r.region, users: (r.people ?? []).flatMap((p: { user?: string }) => (p.user ? [p.user] : [])), cap: copyCap(r.teamSize) }));
}

/* The rooms World opened for a world map in the last WORLD_FRESH_MS. A new room is in the room list only once its server
   reports it (a few seconds; until then its entry has no map), so a group member following the leader through a door,
   or the next person through, would get a copy of their own. Each counts the people sent to it (their names, for the
   block rule; the opener first) until the list holds it. One per World (api.ts); at most WORLD_FRESH_MAX kept. */
const WORLD_FRESH_MS = 30_000;
const WORLD_FRESH_MAX = 500;
export class WorldFresh {
  private m = new Map<string, { map: string; region?: string; users: string[]; at: number }>();
  add(code: string, map: string, region: string | undefined, user: string | undefined, now = Date.now()) {
    if (this.m.size >= WORLD_FRESH_MAX) this.m.delete(this.m.keys().next().value!);
    this.m.set(code, { map, region, users: user ? [user] : [], at: now });
  }
  /* someone else sent to a copy still unlisted */
  sent(code: string, user: string | undefined) {
    const e = this.m.get(code);
    if (e && user && !e.users.includes(user)) e.users.push(user);
    else if (e && !user) e.users.push('');
  }
  /* this map's fresh copies the list doesn't hold (listed ones are dropped: the list knows them now) */
  copies(map: string, listed: ReadonlySet<string>, now = Date.now()): WorldCopy[] {
    const out: WorldCopy[] = [];
    for (const [code, e] of this.m) {
      if (now - e.at > WORLD_FRESH_MS || listed.has(code)) {
        this.m.delete(code);
        continue;
      }
      if (e.map === map) out.push({ code, humans: e.users.length, region: e.region, users: e.users.filter(Boolean) });
    }
    return out;
  }
}

const BLOCK_CHUNK = 64;
function pickFor(sql: Sql, user: UserRow | null, copies: readonly WorldCopy[], o: { with?: string; friends?: ReadonlySet<string>; region?: string }): string | null {
  const order = pickOrder(copies, { ...o, cap: WORLD_COPY_CAP });
  let tried = 0;
  for (let i = 0; i < order.length && tried < BLOCK_NAMES_MAX; ) {
    const chunk: WorldCopy[] = [];
    let n = 0;
    while (i < order.length && (!chunk.length || n + order[i].users.length <= BLOCK_CHUNK)) n += (chunk.push(order[i]), order[i++].users.length);
    tried += n;
    const blocked = user && n ? blockedAmong(sql, user.id, chunk.flatMap((c) => c.users)) : null;
    const ok = chunk.find((c) => !blocked || !c.users.some((u) => blocked.has(u)));
    if (ok) return ok.code;
  }
  return null;
}

async function roomFor(sql: Sql, user: UserRow | null, def: MapDef, h: WorldHooks, withCode?: string): Promise<string> {
  const rooms = await h.rooms();
  const listed = copiesOf(rooms, def.id, h.proto);
  const fresh = h.fresh?.copies(def.id, new Set(rooms.flatMap((r) => (r.code ? [r.code] : []))));
  const copies = fresh?.length ? [...listed, ...fresh] : listed;
  const picked = pickFor(sql, user, copies, {
    with: withCode,
    /* only friends who may be shown (friendsShown.ts): a hidden friend's copy is a stranger's, read the same way */
    friends: user ? (h.friends ? h.friends.names(sql, user.id) : shownFriendNames(sql, user.id)) : undefined,
    region: h.region ?? undefined,
  });
  if (picked) {
    if (fresh?.some((c) => c.code === picked)) h.fresh!.sent(picked, user?.name);
    return picked;
  }
  const code = await h.create(def);
  h.fresh?.add(code, def.id, h.region ?? undefined, user?.name);
  return code;
}

export async function worldDoor(sql: Sql, user: UserRow | null, b: Record<string, unknown>, h: WorldHooks): Promise<Answer> {
  const id = typeof b.door === 'string' && DOOR_ID.test(b.door) ? b.door : '';
  if (isHomeMap(typeof b.map === 'string' ? b.map : '') && PLACE_BY_ID[id]) {
    const ph = HANG_DOORS_LIVE ? h.place?.() : undefined;
    if (!ph) return { status: 404, body: { error: 'Not open yet.' } };
    const p = PLACE_BY_ID[id];
    const r = await hangoutJoin(sql, user, p.id, { with: typeof b.with === 'string' && b.with.length <= 40 ? b.with : undefined, gid: b.gid, private: b.private === true }, ph);
    if (r.status === 200) return { status: 200, body: { ...r.body, door: 'home' } };
    return r.body.full ? { status: 503, body: { error: placeFullMsg(p.name), full: true } } : r;
  }
  const from = typeof b.map === 'string' ? WORLD_MAPS[b.map] : undefined;
  const door = from && id ? doorById(from, id) : null;
  if (!door) return { status: 404, body: { error: 'That door leads nowhere.' } };
  const to = door.to;
  if ('home' in to) {
    if (to.home === 'mine' && !user) return { status: 403, body: { error: 'Sign in to have a home.' } };
    return { status: 200, body: { home: to.home === 'mine' ? user!.name : to.home } };
  }
  if (!('map' in to)) return { status: 404, body: { error: 'Not open yet.' } };
  const def = WORLD_MAPS[to.map];
  if (!def) return { status: 404, body: { error: 'That door leads nowhere.' } };
  const withCode = typeof b.with === 'string' && b.with.length <= 40 ? b.with : undefined;
  /* a Hangouts place: its own picking and caps, never the world's (which knows neither the seat book nor the 22) */
  const p = PLACE_BY_MAP[to.map];
  if (p) {
    const ph = HANG_DOORS_LIVE ? h.place?.() : undefined;
    if (!ph) return { status: 404, body: { error: 'Not open yet.' } };
    const r = await hangoutJoin(sql, user, p.id, { with: withCode, gid: b.gid, room: b.room }, ph);
    if (r.status === 200) return { status: 200, body: { ...r.body, door: to.door } };
    return r.body.full ? { status: 503, body: { error: placeFullMsg(p.name), full: true } } : r;
  }
  return { status: 200, body: { code: await roomFor(sql, user, def, h, withCode), door: to.door, name: def.name } };
}

export async function worldStart(sql: Sql, user: UserRow | null, h: WorldHooks): Promise<Answer> {
  const def = WORLD_MAPS[WORLD_HUB];
  return { status: 200, body: { code: await roomFor(sql, user, def, h), name: def.name } };
}

/* ---------- Hangouts ---------- */

/* (priv: World's record of private copies, hangPrivate.ts: never in a count, a face or the index) */
export function placeCopies(rooms: readonly RoomSummary[], proto: number, _fresh?: WorldFresh, _now = Date.now(), priv?: (code: string) => unknown): Record<string, WorldCopy[]> {
  const out: Record<string, WorldCopy[]> = {};
  for (const p of HANGOUT_PLACES) out[p.id] = copiesOf(rooms, p.map, proto).filter((c) => !priv?.(c.code));
  return out;
}

/* the part of GET /api/hangouts that is the same for everyone: people by region as the rooms report them (only copies
   with someone in them; an empty place has no entry: the page says Empty) and the regions where a stranger can't get in
   (PLACE_COPIES_MAX running copies there and none of this place with room for a stranger) */
export function placeCounts(copies: Readonly<Record<string, readonly WorldCopy[]>>): PlaceCount[] {
  const perRegion = new Map<string, number>();
  for (const cs of Object.values(copies)) for (const c of cs) if (c.region) perRegion.set(c.region, (perRegion.get(c.region) ?? 0) + 1);
  return HANGOUT_PLACES.map((p) => {
    const by: Record<string, number> = {};
    for (const c of copies[p.id] ?? []) if (c.humans > 0 && c.region) by[c.region] = (by[c.region] ?? 0) + c.humans;
    const full = [...perRegion].filter(([r, n]) => n >= PLACE_COPIES_MAX && !(copies[p.id] ?? []).some((c) => c.region === r && c.humans < placeStrangerCap(c.cap ?? WORLD_COPY_CAP_OLD))).map(([r]) => r);
    return { id: p.id, by, full };
  });
}

/* which place each account in a place copy is in (built once per kept answer, so a poll's work is its own friends) */
export function placeIndex(copies: Readonly<Record<string, readonly WorldCopy[]>>): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of HANGOUT_PLACES) for (const c of copies[p.id] ?? []) for (const n of c.users) if (!out.has(n)) out.set(n, p.id);
  return out;
}

/* up to PLACE_FACES friends in each place, as the page shows them: only friends mayShowFriend allows, never one blocked
   either way, each once (hangoutFriends.ts followable: the same rule Go follows) */
export function placeFriends(sql: Sql, friends: ShownFriends, user: UserRow, where: ReadonlyMap<string, string>, now = Date.now()): Record<string, PlaceFace[]> {
  const shown = friends.names(sql, user.id, now);
  const out: Record<string, PlaceFace[]> = {};
  const there = [...shown].filter((n) => where.has(n));
  if (!there.length) return out;
  const ok = followable(sql, shown, user, there);
  const pick: Record<string, string[]> = {};
  for (const n of there) {
    if (!ok.has(n)) continue;
    const names = (pick[where.get(n)!] ??= []);
    if (names.length < PLACE_FACES) names.push(n);
  }
  /* (faces only for the names shown: one read, at most PLACE_FACES a place) */
  const faces = facesOf(sql, Object.values(pick).flat());
  for (const [id, names] of Object.entries(pick)) out[id] = names.flatMap((n) => (faces.has(n) ? [faces.get(n)!] : []));
  return out;
}

export function hangoutsView(counts: readonly PlaceCount[], faces?: Record<string, PlaceFace[]>): HangoutsAnswer {
  return { places: counts.map((c) => (faces?.[c.id] ? { ...c, friends: faces[c.id] } : c)) };
}

export interface PlaceHooks {
  rooms(): Promise<RoomSummary[]>;
  /* a new Hangout room on this map (api.ts createRoom with { hangout: true }), its setup named `name`, on Backup when
     runs is 'cloud' (worker.ts placeCustom) */
  create(def: MapDef, o?: { name?: string; runs?: 'cloud' }): Promise<string>;
  proto: number;
  region: string | null;
  seats: PlaceSeats;
  /* the friends this account may see (hangoutFriends.ts); none given: no friend is followed */
  friends?: ShownFriends;
  /* the caller's network (auth.ts networkOf) */
  net: string;
  /* a copy's setup name (room_configs.name), for its number when World did not make it since it started */
  nameOf?(code: string): string | null | undefined;
  /* a copy's map from its setup (room_configs.def's id), for World's join check on a copy the list doesn't hold */
  mapOf?(code: string): string | null | undefined;
  /* false for a copy made with an older map of its place (before the doors went
     on: its room has Home alone and no door marks); Go and doors send strangers to such a copy only when no other has
     room, so it empties and closes; friends, a group walk and a join by code still reach it */
  current?(code: string): boolean;
  /* the browser ids of a copy's guests as its room reports them (placeSeats.ts sync) */
  gidsOf?(code: string): readonly string[] | undefined;
  /* (H1, HANG_SHARED_LIVE) the estimated round trip (ms) from this caller to a copy in `region`, where their settings
     let them join one there: Automatic (no Server picked, no My region only), a ticked set only its regions (api.ts
     goHooks, regions.ts estPing); null: not there. None: their own region only */
  pingTo?(region: string): number | null;
  /* a door's `with`: who of the caller's group walked into this copy just now (groups.ts walkedTo), so a member
     follows without being their friend; the group's own record, never the page's word. null: nobody */
  walked?(code: string): (SeatWho & { kid?: boolean }) | null;
  /* private worlds (hangPrivate.ts): the record and the group record; none: no private copy is made or routed to, and
     the join check refuses every join to a copy the seat book marks private (fails closed) */
  priv?: PrivCtx;
  now?(): number;
}

const HANG_SHARED_MS = 150;
const HANG_SHARED_GAP = 3;
const HANG_SHARED_LIVE: boolean = (globalThis as { __TB_HANG_SHARED?: boolean }).__TB_HANG_SHARED ?? true;

export const PLACE_BUSY_MSG = 'Busy right now. Try again in a minute.';
const BUSY = { status: 503, body: { error: PLACE_BUSY_MSG } };
const PLACE_FULL_MSG = 'This place is full. Press Go on Hangouts for another copy.';
/* a group member whose leader's copy has no room for them by the caps a door of their own would meet: they stay */
const PLACE_STAY_MSG = "Can't follow into that copy right now.";
/* a door whose place has no copy with room and may make none */
const placeFullMsg = (name: string) => `${name} is full right now.`;
const GID = /^[A-Za-z0-9_-]{8,40}$/;
export const gidOf = (g: unknown) => (typeof g === 'string' && GID.test(g) ? g : undefined);
const guestKey = (gid?: string) => (gid ? `b:${gid}` : `g:${randomToken(9)}`);
const whoOf = (user: UserRow | null, gid?: string): SeatWho => (user ? { user: user.name } : gid ? { gid } : {});
/* the fullest (or, `least`, the emptiest) of these by n */
const pickBy = (cs: readonly SeatCopy[], n: (c: SeatCopy) => number, least = false) => [...cs].sort((a, b) => (least ? n(a) - n(b) : n(b) - n(a)))[0];

export async function hangoutJoin(sql: Sql, user: UserRow | null, id: string, b: Record<string, unknown>, h: PlaceHooks): Promise<Answer> {
  const p = PLACE_BY_ID[id];
  const def = p ? WORLD_MAPS[p.map] : undefined;
  if (!p || !def) return { status: 404, body: { error: 'No such place.' } };
  const withCode = typeof b.with === 'string' && b.with.length <= 40 ? b.with : undefined;
  const back = b.back === true && !!withCode;
  const rooms = await h.rooms();
  const now = h.now?.() ?? Date.now();
  const S = h.seats;
  S.sync(rooms, h.proto, now, h.nameOf, h.gidsOf);
  const region = h.region ?? undefined;
  const gid = user ? undefined : gidOf(b.gid);
  const key = user ? `u:${user.id}` : guestKey(gid);
  const who = whoOf(user, gid);
  const mine = (c: SeatCopy) => region === undefined || c.region === region;
  
  if (user || gid) S.dropHolds(key);
  /* (never a private copy: not for a stranger, a friend, `with` or a group walk) */
  const copies = S.copies(p.id).filter((c) => !c.priv);
  /* friends I may follow, in this place (H1: hangoutFriends.ts, the rule the cards use); a friend who may not be shown
     is a stranger here, in the same statements */
  const follow = user && h.friends ? followable(sql, h.friends.names(sql, user.id, now), user, copies.flatMap((c) => c.users)) : new Set<string>();
  const withFriend = (c: SeatCopy) => c.users.some((u) => follow.has(u));
  /* my group's leader walked into this copy (a door's `with`): only when the group's record says so and the seat book
     holds the leader there (in the room's report, or let in or held on the way), so a made-up walk steers no one */
  const by = withCode ? h.walked?.(withCode) : null;
  const ledC = by ? copies.find((c) => !!c.code && c.code === withCode) : undefined;
  const led = ledC && by && (by.user ? ledC.users.includes(by.user) || ledC.entries.some((e) => e.user === by.user && e.left === undefined) : !!by.gid && (ledC.gids.includes(by.gid) || ledC.entries.some((e) => e.gid === by.gid && e.left === undefined))) ? ledC : undefined;
  if (back && !led) return { status: 409, body: { error: PLACE_STAY_MSG } };
  const namesIn = (c: SeatCopy) => [...c.users, ...c.entries.flatMap((e) => (e.user ? [e.user] : []))];
  const small = HANG_SHARED_LIVE && !!h.pingTo && copies.reduce((n, c) => n + S.load(c), 0) < PLACE_STRANGER_CAP;
  /* (each copy's estimated round trip from the caller: their own region's first, at 0; null: not for them) */
  const pingOf = (c: SeatCopy): number | null => {
    if (mine(c)) return 0;
    const ms = small && c.region ? h.pingTo!(c.region) : null;
    return ms !== null && ms <= HANG_SHARED_MS ? ms : null;
  };
  const near = (c: SeatCopy) => pingOf(c) !== null;
  const blocked = user ? blockedAmong(sql, user.id, copies.filter((c) => near(c) || withFriend(c) || c === led).flatMap(namesIn).filter((n) => n !== user.name)) : new Set<string>();
  const clear = (c: SeatCopy) => !namesIn(c).some((u) => blocked.has(u)) && S.netCount(c, h.net, key) < PLACE_NET_CAP;
  const fits = (c: SeatCopy, cap: number) => clear(c) && S.load(c, user || gid ? S.entry(c, key) : undefined) < cap;
  const w = withCode ? copies.find((c) => !!c.code && c.code === withCode && withFriend(c)) : undefined;
  let pick = led && fits(led, by?.kid ? S.strangers(led) : S.cap(led)) ? led : undefined;
  if (led && !pick) return { status: 409, body: { error: PLACE_STAY_MSG } };
  pick ??= w && fits(w, S.cap(w)) ? w : undefined;
  pick ??= copies.find((c) => withFriend(c) && fits(c, S.cap(c)));
  const upToDate = (c: SeatCopy) => !c.code || h.current?.(c.code) !== false;
  /* (a small place: the nearest copy within HANG_SHARED_GAP people of the fullest, then the fuller; else the fullest
     in the caller's region, as before) */
  const open = copies.filter((c) => near(c) && upToDate(c) && fits(c, S.strangers(c)));
  const top = open.reduce((n, c) => Math.max(n, S.load(c)), 0);
  pick ??= small ? open.filter((c) => S.load(c) >= top - HANG_SHARED_GAP).sort((a, b) => pingOf(a)! - pingOf(b)! || S.load(b) - S.load(a))[0] : pickBy(open, (c) => S.load(c));
  const running = S.copies().filter((c) => c.listed && mine(c) && !c.priv).length;
  if (!pick) {
    /* (an account's makes count for its network too, so many accounts on one network share one bound, X1) */
    const maker = user ? [`u:${user.id}`, `n:${h.net}`] : `n:${h.net}`;
    const unreached = copies.filter((c) => !c.listed && mine(c)).length;
    if (running < PLACE_COPIES_MAX && unreached < PLACE_UNREACHED_MAX && S.mayMake(maker, region, now)) {
      const ded = S.copies().filter((c) => mine(c) && c.runs !== 'cloud' && !c.priv).length;
      const runs = ded >= PLACE_DEDICATED_MAX ? ('cloud' as const) : ('dedicated' as const);
      const n = freeCopyNumber(S.numbers(p.id, region));
      const name = copyName(p.name, n);
      const c = S.reserve(p.id, region, n, runs, now);
      S.noteMake(maker, region, now);
      S.hold(c, key, h.net, who, now);
      c.ready = h.create(def, { name, ...(runs === 'cloud' ? { runs } : {}) });
      try {
        const code = await c.ready;
        S.settle(c, code);
        return { status: 200, body: { code, name } };
      } catch {
        S.drop(c);
        return BUSY;
      }
    }
    /* no new copy: the one with the most room by people there or let in (held seats aside), so presses that never
       connect cannot shut a place for anyone */
    pick = pickBy(copies.filter((c) => mine(c) && clear(c) && S.firm(c) < S.strangers(c) && S.load(c) < S.cap(c)), (c) => S.firm(c), true);
    const blockedOnly = !pick && copies.some((c) => mine(c) && namesIn(c).some((u) => blocked.has(u)) && S.firm(c) < S.strangers(c) && S.load(c) < S.cap(c));
    if (!pick) return !blockedOnly && (running >= PLACE_COPIES_MAX || copies.some(mine)) ? { status: 503, body: { error: 'Full right now.', full: true } } : BUSY;
  }
  S.hold(pick, key, h.net, who, now);
  const code = pick.ready ? await pick.ready.catch(() => '') : pick.code;
  return code ? { status: 200, body: { code, name: copyName(p.name, pick.n) } } : BUSY;
}

/* the people a copy holds for the private rules: the room's report and those on their way (not left), accounts by name,
   guests by browser id, and guests the room reports without one */
const occupantsOf = (c: SeatCopy, pc?: PrivCtx, now = Date.now()): Occupants => ({
  users: [...new Set([...c.users, ...c.entries.flatMap((e) => (e.user && e.left === undefined ? [e.user] : []))])],
  gids: [...new Set([...c.gids, ...c.entries.flatMap((e) => (e.gid && e.left === undefined ? [e.gid] : []))])],
  unknown: Math.max(0, c.humans - c.users.length - c.gids.length),
  recent: pc && c.code ? pc.worlds.recent(c.code, now) : [],
});

export async function hangoutAdmit(sql: Sql, user: UserRow | null, code: string, h: Omit<PlaceHooks, 'create' | 'region'>, gidIn?: string): Promise<string | null> {
  const rooms = await h.rooms();
  const now = h.now?.() ?? Date.now();
  const S = h.seats;
  S.sync(rooms, h.proto, now, h.nameOf, h.gidsOf);
  let c = S.get(code);
  if (!c) {
    /* (a place copy the record lost, World restarted or it lapsed unreached: taken back in, empty) */
    const p = PLACE_BY_MAP[h.mapOf?.(code) ?? ''] ?? PLACE_BY_ID[h.priv?.worlds.placeOf(code) ?? ''];
    if (!p) return null;
    c = S.adopt(code, p.id, REGIONS.find((r) => REGION_LETTER[r] === code[0]), now, h.nameOf);
  }
  const gid = user ? undefined : gidOf(gidIn);
  const who = whoOf(user, gid);
  const key = user ? `u:${user.id}` : gid ? guestKey(gid) : '';
  const pw = c.priv ?? h.priv?.worlds.worldOf(code);
  if (pw) {
    c.priv ??= pw;
    if (!h.priv) return PRIVATE_SHUT_MSG;
    if (!user) return guestMember(h.priv, pw, gid) ? PRIVATE_GUEST_MSG : PRIVATE_SHUT_MSG;
    const occ = occupantsOf(c, h.priv, now);
    /* (the friends path's under-13 rule reads who is there, on their way, and let in within PRIVATE_LETIN_MS) */
    if (!privAccess(sql, h.priv, h.friends, pw, user, gid, [...occ.users, ...(occ.recent ?? [])], now)) return PRIVATE_SHUT_MSG;
    if (isKid(user) && !kidMayJoin(h.priv, pw, occ, user.name)) return PRIVATE_SHUT_MSG;
    const there = c.users.includes(user.name);
    if (!there && blockedAmong(sql, user.id, occ.users.filter((n) => n !== user.name)).size) return PRIVATE_SHUT_MSG;
    const own = S.entry(c, key);
    if (!there && S.firm(c, own) >= S.cap(c)) return PLACE_FULL_MSG;
    S.admit(c, key, h.net, who, now, own);
    /* (kept PRIVATE_LETIN_MS, whatever a sweep or the report does with the seat) */
    h.priv.worlds.letIn(code, user.name, now);
    return null;
  }
  if (user ? c.users.includes(user.name) : !!gid && S.gidCount(c, gid) === 1) {
    if (!user) {
      if (S.firm(c) - 1 >= S.cap(c) || S.netCount(c, h.net, key, true) >= PLACE_NET_CAP) return PLACE_FULL_MSG;
      S.extra(c, h.net, now);
    }
    S.admit(c, key, h.net, who, now);
    return null;
  }
  const own = user || gid ? S.entry(c, key) : S.guestHold(c, h.net);
  /* (a second socket of a browser the room already lists: a stranger's checks, its entry counting each time it is listed) */
  const listed = !!gid && S.gidCount(c, gid) > 0;
  if (own && !listed) {
    if (S.firm(c, own) >= S.cap(c) || (own.left !== undefined && S.netCount(c, h.net, own.key, true) >= PLACE_NET_CAP)) return PLACE_FULL_MSG;
    S.admit(c, own.key, h.net, who, now, own);
    return null;
  }
  const friend = !!user && !!h.friends && followable(sql, h.friends.names(sql, user.id, now), user, c.users).size > 0;
  if (S.netCount(c, h.net, listed ? undefined : key || undefined, true) + Number(listed) >= PLACE_NET_CAP || S.firm(c) >= (friend ? S.cap(c) : S.strangers(c))) return PLACE_FULL_MSG;
  S.admit(c, key || guestKey(), h.net, who, now);
  /* (a second socket of a listed browser: one more on the way, X1) */
  if (listed) S.extra(c, h.net, now);
  return null;
}
