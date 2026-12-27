import { PLACE_MAKES_PER_KEY, PLACE_MAKES_REGION_MIN, PLACE_MAKES_WINDOW_MS } from './pace';
import { limit } from './limits';
import type { RoomSummary } from './hostTypes';
import { PLACE_ARRIVE_MS, PLACE_BY_ID, PLACE_BY_MAP, PLACE_HOLD_MS, copyNumber, freeCopyNumber, placeStrangerCap } from '../shared/hangoutPlaces';
import { WORLD_COPY_CAP_OLD, copyCap } from '../shared/world';

/* (g0: for a guest let in, the guests the room reported then: its count rising past that is them arriving) */
interface SeatEntry { key: string; net: string; user?: string; gid?: string; at: number; kind: 'hold' | 'in'; seen?: boolean; left?: number; g0?: number; x?: boolean }
/* who a seat is for: an account by name, a guest by browser id, or a guest without one */
export interface SeatWho { user?: string; gid?: string }
export interface SeatCopy {
  /* the room code ('' while World is still making it: `ready` gives it) */
  code: string;
  place: string;
  region?: string;
  n: number;
  runs: 'dedicated' | 'cloud';
  /* the room list holds it (its room runs), and what it reports */
  listed: boolean;
  humans: number;
  /* the people its room seats (shared/world.ts copyCap of the teamSize it reports; not reported yet: the older rooms'
     16), and strangers to two under that (placeStrangerCap): World never fills a copy past what its room seats */
  cap: number;
  users: string[];
  /* the browser ids of the guests the room reports (one per person: a browser in it twice is listed twice) */
  gids: string[];
  entries: SeatEntry[];
  last: number;
  ready?: Promise<string>;
  /* a private world's copy (hangPrivate.ts): the world it belongs to. Never picked, counted or numbered as a public copy */
  priv?: string;
  /* the network that made a private copy (its PRIVATE_NET_MAX), in memory only */
  pnet?: string;
}
const MAKES_KEPT_MAX = limit('placeSeats.MAKES_KEPT_MAX');
const COPIES_MAX = limit('placeSeats.COPIES_MAX');

export class PlaceSeats {
  private m = new Map<string, SeatCopy>();
  private pend = 0;
  private xs = 0;
  private makes = new Map<string, number[]>();
  /* World's record of private copies (hangPrivate.ts PrivWorlds.worldOf), so a copy the room list brings back after a
     restart is marked again before anyone picks it */
  privOf?: (code: string) => string | undefined;

  /* the time of the last sync (counts are as of then) */
  private at = 0;
  /* gidsOf: the browser ids of a copy's guests as its room reports them (World's room reports, worker.ts seats) */
  sync(rooms: readonly RoomSummary[], proto: number, now: number, nameOf?: (code: string) => string | null | undefined, gidsOf?: (code: string) => readonly string[] | undefined) {
    this.at = now;
    const listed = new Set<string>();
    for (const r of rooms) {
      if (!r.hang || r.place || !r.code || r.v !== proto || r.locked) continue;
      const p = PLACE_BY_MAP[r.mapId ?? ''];
      if (!p) continue;
      let c = this.m.get(r.code);
      if (!c || c.place !== p.id) {
        if (this.m.size >= COPIES_MAX) this.m.delete(this.m.keys().next().value!);
        c = { code: r.code, place: p.id, region: r.region, n: 0, runs: 'dedicated', listed: true, humans: 0, cap: WORLD_COPY_CAP_OLD, users: [], gids: [], entries: [], last: now };
        this.m.set(r.code, c);
      }
      c.priv ??= this.privOf?.(r.code);
      c.listed = true;
      c.humans = Math.max(0, r.humans | 0);
      c.cap = copyCap(r.teamSize);
      c.users = (r.people ?? []).flatMap((x) => (x.user ? [x.user] : []));
      c.gids = [...(gidsOf?.(r.code) ?? [])].slice(0, 64);
      if (r.region) c.region = r.region;
      if (r.runsOn) c.runs = r.runsOn === 'cloud' ? 'cloud' : 'dedicated';
      if (c.humans > 0) c.last = now;
      listed.add(r.code);
    }
    for (const [id, c] of this.m) {
      /* (a copy the list held and no longer does: its room closed) */
      if (c.listed && !listed.has(id)) {
        this.m.delete(id);
        continue;
      }
      if (!c.ready && !listed.has(id)) {
        c.listed = false;
        c.humans = 0;
        c.users = [];
        c.gids = [];
      }
      if (!c.n) {
        const said = copyNumber(PLACE_BY_ID[c.place].name, nameOf?.(c.code) ?? undefined);
        const taken = this.numbers(c.place, c.region, c);
        c.n = said > 0 && !taken.has(said) ? said : freeCopyNumber(taken);
      }
      this.tidy(c, now);
      if (!c.listed && !c.ready && !c.entries.length && now - c.last > PLACE_HOLD_MS) this.m.delete(id);
    }
  }
  /* is this entry's person in the room's report (an account or a guest with an id; undefined for a guest without one) */
  private inRoom(c: SeatCopy, e: SeatEntry, users = new Set(c.users), gids = new Set(c.gids)): boolean | undefined {
    return e.user ? users.has(e.user) : e.gid ? gids.has(e.gid) : undefined;
  }
  private tidy(c: SeatCopy, now: number) {
    const users = new Set(c.users), gids = new Set(c.gids);
    /* (X1: a browser id the report shows that no entry holds is someone let in under another id; the oldest such entry
       takes it, an extra seat at once, any other guest's once its arrival time is up without its own id showing, so the
       caps and that network's count keep counting them) */
    const held = new Set(c.entries.flatMap((e) => (e.gid ? [e.gid] : [])));
    const free = [...gids].filter((g) => !held.has(g));
    if (free.length) {
      const cands = c.entries.filter((e) => e.kind === 'in' && !e.seen && !e.user && (e.x || (!!e.gid && !gids.has(e.gid) && now - e.at >= PLACE_ARRIVE_MS))).sort((a, b) => a.at - b.at);
      for (const e of cands) {
        const g = free.shift();
        if (!g) break;
        Object.assign(e, { gid: g, key: `b:${g}`, x: undefined });
      }
    }
    const guestsIn: SeatEntry[] = [];
    const keep: SeatEntry[] = [];
    for (const e of c.entries) {
      const there = this.inRoom(c, e, users, gids);
      if (there !== undefined) {
        if (there) {
          e.kind = 'in';
          e.seen = true;
          e.left = undefined;
        } else if (e.seen) {
          e.left ??= now;
          if (now - e.left >= PLACE_ARRIVE_MS) continue;
        } else if (now - e.at >= (e.kind === 'hold' ? PLACE_HOLD_MS : PLACE_ARRIVE_MS)) continue;
        keep.push(e);
      } else if (e.x) {
        if (now - e.at < PLACE_ARRIVE_MS) keep.push(e);
      } else if (e.kind === 'hold') {
        if (now - e.at < PLACE_HOLD_MS) keep.push(e);
      } else if (now - e.at < PLACE_ARRIVE_MS) keep.push(e);
      else guestsIn.push(e);
    }
    /* (guests without an id past their arrival time: as many as the room still reports guests without one, the newest kept) */
    const guests = this.guests(c);
    guestsIn.sort((a, b) => b.at - a.at);
    c.entries = [...keep, ...guestsIn.slice(0, guests)];
    for (const e of c.entries) if (e.at > c.last) c.last = e.at;
  }
  /* the copy numbers taken in a place and region, but `not` */
  numbers(place: string, region: string | undefined, not?: SeatCopy): Set<number> {
    const s = new Set<number>();
    for (const c of this.m.values()) if (c !== not && c.place === place && c.region === region && c.n && !c.priv) s.add(c.n);
    return s;
  }
  copies(place?: string): SeatCopy[] {
    return [...this.m.values()].filter((c) => place === undefined || c.place === place);
  }
  get(code: string): SeatCopy | undefined {
    const c = this.m.get(code);
    return c && !c.ready ? c : undefined;
  }
  get size() {
    return this.m.size;
  }
  /* the people this copy takes: with a friend there or on a held seat (its room's seats), and strangers */
  cap(c: SeatCopy): number {
    return c.cap;
  }
  strangers(c: SeatCopy): number {
    return placeStrangerCap(c.cap);
  }

  /* people the copy holds or expects: what the room reports, accounts on their way (by name), guests' holds, and guests
     let in within PLACE_ARRIVE_MS that the room's guest count has not yet risen for (an entry `except` left out) */
  load(c: SeatCopy, except?: SeatEntry): number {
    return this.count(c, true, except);
  }
  /* the same without holds: people the room reports or World let in */
  firm(c: SeatCopy, except?: SeatEntry): number {
    return this.count(c, false, except);
  }
  private count(c: SeatCopy, holds: boolean, except?: SeatEntry, now = this.at): number {
    const users = new Set(c.users), gids = new Set(c.gids);
    let acc = 0, gHold = 0, young = 0, g0 = Infinity;
    for (const e of c.entries) {
      if (e === except || e.left !== undefined || (!holds && e.kind === 'hold')) continue;
      const there = this.inRoom(c, e, users, gids);
      if (there !== undefined) acc += Number(!there);
      else if (e.kind === 'hold') gHold++;
      else if (now - e.at < PLACE_ARRIVE_MS) {
        young++;
        g0 = Math.min(g0, e.g0 ?? 0);
      }
    }
    const arrived = young ? Math.max(0, this.guests(c) - g0) : 0;
    return c.humans + acc + gHold + Math.max(0, young - arrived);
  }
  /* guests the room reports without a browser id */
  private guests(c: SeatCopy) {
    return Math.max(0, c.humans - c.users.length - c.gids.length);
  }
  /* how many times the room reports this browser id (a browser in the copy twice counts twice) */
  gidCount(c: SeatCopy, gid: string): number {
    let n = 0;
    for (const g of c.gids) n += Number(g === gid);
    return n;
  }
  /* people from network `net` in the copy or on their way (firm: let in, not held), not counting the entry keyed `key`;
     a guest's entry counts each time the room reports their browser id, at least once */
  netCount(c: SeatCopy, net: string, key?: string, firm = false): number {
    let n = 0;
    for (const e of c.entries) if (e.net === net && e.key !== key && e.left === undefined && !(firm && e.kind === 'hold')) n += e.gid ? Math.max(1, this.gidCount(c, e.gid)) : 1;
    return n;
  }
  entry(c: SeatCopy, key: string): SeatEntry | undefined {
    return c.entries.find((e) => e.key === key);
  }
  /* a hold from this network for a guest without an id, the oldest (such a guest's join consumes one) */
  guestHold(c: SeatCopy, net: string): SeatEntry | undefined {
    return c.entries.find((e) => !e.user && !e.gid && e.kind === 'hold' && e.net === net);
  }
  /* an account's holds anywhere go (it has one at a time) */
  dropHolds(key: string) {
    for (const c of this.m.values()) c.entries = c.entries.filter((e) => e.key !== key || e.kind !== 'hold');
  }
  hold(c: SeatCopy, key: string, net: string, who: SeatWho, now: number) {
    const e = this.entry(c, key);
    if (e) e.at = Math.max(e.at, now);
    else c.entries.push({ key, net, ...who, at: now, kind: 'hold' });
    c.last = now;
  }
  admit(c: SeatCopy, key: string, net: string, who: SeatWho, now: number, own?: SeatEntry) {
    const e = own ?? this.entry(c, key);
    const g0 = who.user || who.gid ? undefined : this.guests(c);
    if (e) {
      e.kind = 'in';
      e.at = now;
      e.g0 = g0;
      /* (on their way again: counted until the report holds them) */
      e.seen = false;
      e.left = undefined;
    } else c.entries.push({ key, net, ...who, at: now, kind: 'in', g0 });
    c.last = now;
  }

  /* an extra seat on the way from network `net` (see SeatEntry x) */
  extra(c: SeatCopy, net: string, now: number) {
    c.entries.push({ key: `x:${++this.xs}`, net, at: now, kind: 'in', g0: this.guests(c), x: true });
    c.last = now;
  }

  /* a place copy by code that the record does not hold (World restarted, or it lapsed before anyone reached it) */
  adopt(code: string, place: string, region: string | undefined, now: number, nameOf?: (code: string) => string | null | undefined): SeatCopy {
    const said = copyNumber(PLACE_BY_ID[place].name, nameOf?.(code) ?? undefined);
    const taken = this.numbers(place, region);
    const priv = this.privOf?.(code);
    const c: SeatCopy = { code, place, region, n: priv ? 1 : said > 0 && !taken.has(said) ? said : freeCopyNumber(taken), runs: 'dedicated', listed: false, humans: 0, cap: WORLD_COPY_CAP_OLD, users: [], gids: [], entries: [], last: now, ...(priv ? { priv } : {}) };
    if (this.m.size >= COPIES_MAX) this.m.delete(this.m.keys().next().value!);
    this.m.set(code, c);
    return c;
  }
  /* a copy World is making: in the record at once (so the next press sees it, its seat and its number), its code
     when `settle` is called; `drop` if making it failed */
  reserve(place: string, region: string | undefined, n: number, runs: 'dedicated' | 'cloud', now: number, priv?: string): SeatCopy {
    const id = `~${++this.pend}`;
    const c: SeatCopy = { code: '', place, region, n, runs, listed: false, humans: 0, cap: WORLD_COPY_CAP_OLD, users: [], gids: [], entries: [], last: now, ...(priv ? { priv } : {}) };
    this.m.set(id, c);
    return c;
  }
  settle(c: SeatCopy, code: string) {
    for (const [id, x] of this.m) if (x === c) this.m.delete(id);
    c.code = code;
    c.ready = undefined;
    this.m.set(code, c);
  }
  drop(c: SeatCopy) {
    for (const [id, x] of this.m) if (x === c) this.m.delete(id);
  }

  /* new copies within their limits: each of `who` (an account and its network, or a guest's network)
     PLACE_MAKES_PER_KEY in the window, the region PLACE_MAKES_REGION_MIN a minute */
  mayMake(who: string | readonly string[], region: string | undefined, now: number): boolean {
    return [who].flat().every((w) => this.recent(`k:${w}`, now, PLACE_MAKES_WINDOW_MS) < PLACE_MAKES_PER_KEY) && this.recent(`r:${region ?? '?'}`, now, 60_000) < PLACE_MAKES_REGION_MIN;
  }
  noteMake(who: string | readonly string[], region: string | undefined, now: number) {
    for (const k of [...[who].flat().map((w) => `k:${w}`), `r:${region ?? '?'}`]) {
      const t = this.makes.get(k) ?? [];
      t.push(now);
      if (!this.makes.has(k)) {
        if (this.makes.size >= MAKES_KEPT_MAX) for (const [x, ts] of this.makes) if (!ts.length || now - ts[ts.length - 1] > PLACE_MAKES_WINDOW_MS) this.makes.delete(x);
        if (this.makes.size >= MAKES_KEPT_MAX) this.makes.delete(this.makes.keys().next().value!);
        this.makes.set(k, t);
      }
    }
  }
  private recent(k: string, now: number, ms: number): number {
    const t = this.makes.get(k);
    if (!t) return 0;
    while (t.length && now - t[0] >= ms) t.shift();
    return t.length;
  }
}
