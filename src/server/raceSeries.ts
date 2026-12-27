import { SERIES_BYTES } from '../shared/raceSeries';
import type { WhoIn } from './gamesWho';

const SERIES_KEEP_MS = 6 * 60 * 60_000;
const SERIES_ALL_BYTES = 4 * 1024 * 1024;
/* records in all: every record counted at the most it can be, so the total stays under SERIES_ALL_BYTES */
const SERIES_RECORDS = SERIES_ALL_BYTES / SERIES_BYTES;
/* how long the room's last member list stands in for a late report; after it, read-only */
const SERIES_SEAT_MS = 10 * 60_000;
/* how long a writer may be missing from the room's fresh reports before its record goes (a reload, a dropped line) */
const SERIES_GONE_MS = 2 * 60_000;
/* a staff member's reads of one room's table: logged once in this long */
const STAFF_NOTE_MS = 60 * 60_000;

const enc = new TextEncoder();
const utf8Bytes = (s: string) => enc.encode(s).length;

/* a record: its writer's account, in-game name and account name, the body, its UTF-8 size, when written, and since
   when the room's fresh reports have not listed the writer (0: listed) */
interface Rec { owner: number; name: string; user: string; body: string; bytes: number; at: number; gone: number; sid: string; prog: number }
/* a room as World last heard it: custom or not, its game code, the accounts and guest ids in it, its players' names
   and accounts, each account's name as the room knows it ([account id, account name], only names the room's report
   gives once: seatAccounts), and cut: the room's who list was at its cap, so the names may leave someone out */
export interface SeriesSeat { custom: boolean; code?: string | null; users: readonly number[]; gids: readonly string[]; who?: readonly WhoIn[]; accts?: readonly (readonly [number, string])[]; cut?: boolean; at: number }
/* World's caps on a report's lists (worker.ts users slice, gamesWho.ts WHO_MAX): a full list may leave someone out */
const USERS_MAX = 64;
const WHO_FULL = 40;
const listsCut = (s: SeriesSeat) => s.users.length >= USERS_MAX || (s.who?.length ?? 0) >= WHO_FULL;

/* World's seat for a room (worker.ts seats) and its summary's people as the store's view of the room. Each account's
   name comes from the room's own lists, never from a display name (anyone can copy one): the room's report builds who
   (every player in join order, bots marked, account id on each account) and people (the same humans, stable-sorted
   by team with spectators last, at most 24, each with its display name, team and the account name it joined with)
   from one list (server-rs worldcalls.rs report_json, who_json), so who's non-bot entries sorted the same way line up
   with people one to one. Spare balls (no account, not people) may sit among them: only an entry without an account
   may be passed over, and an account is named only when every way of lining the two lists up gives it the same
   person (two friends with one display name, a guest copying the host's: each still gets their own). A who list at
   its cap (40) may leave people out: no names from it (cut: World's own name stands in, roomAccount). */
const PEOPLE_MAX = 24;
const sortKey = (t: number) => (t === 0 ? 9 : t);
interface Person { name: string; team: number; user?: string }
function cleanPerson(p: unknown): Person | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as { name?: unknown; team?: unknown; user?: unknown };
  if (typeof o.name !== 'string' || !Number.isInteger(o.team)) return null;
  const user = typeof o.user === 'string' && o.user.length > 0 && o.user.length <= 40 ? o.user : undefined;
  if (o.user !== undefined && !user) return null;
  return { name: o.name, team: o.team as number, ...(user ? { user } : {}) };
}
/* who's humans lined up with people: [account id, account name] for each account only one line-up allows */
function seatAccounts(who: readonly WhoIn[], people: readonly unknown[]): [number, string][] {
  const P: Person[] = [];
  for (const x of people) {
    const c = cleanPerson(x);
    if (!c) return [];
    P.push(c);
  }
  const W = who.map((w, i) => ({ w, i })).filter((x) => !x.w.b).sort((a, b) => sortKey(a.w.t) - sortKey(b.w.t) || a.i - b.i).map((x) => x.w);
  const n = W.length, m = P.length, cut = m >= PEOPLE_MAX;
  const skip = (i: number) => W[i].u === undefined;
  const fits = (i: number, j: number) => W[i].n === P[j].name && W[i].t === P[j].team && (P[j].user === undefined || W[i].u !== undefined);
  /* F[i][j]: who's first i line up with people's first j; B[i][j]: the rest of who with the rest of people (after
     people's last, a cut list leaves anyone; a whole list leaves only spares) */
  const F = Array.from({ length: n + 1 }, () => new Array<boolean>(m + 1).fill(false));
  const B = Array.from({ length: n + 1 }, () => new Array<boolean>(m + 1).fill(false));
  F[0][0] = true;
  for (let i = 0; i < n; i++) for (let j = 0; j <= m; j++) {
    if (!F[i][j]) continue;
    if (skip(i) || (j === m && cut)) F[i + 1][j] = true;
    if (j < m && fits(i, j)) F[i + 1][j + 1] = true;
  }
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    if (j === m) B[i][j] = cut || i === n || (skip(i) && B[i + 1][j]);
    else B[i][j] = i < n && ((skip(i) && B[i + 1][j]) || (fits(i, j) && B[i + 1][j + 1]));
  }
  if (!B[0][0]) return [];
  const names = new Map<number, string | null>();
  for (let i = 0; i < n; i++) {
    const u = W[i].u;
    if (u === undefined) continue;
    const js: number[] = [];
    for (let j = 0; j < m; j++) if (F[i][j] && fits(i, j) && B[i + 1][j + 1]) js.push(j);
    /* (past a cut list's last in some line-up, or more than one person: no name) */
    const past = cut && F[i][m];
    const one = js.length === 1 && !past ? P[js[0]].user ?? null : null;
    names.set(u, names.has(u) && names.get(u) !== one ? null : one);
  }
  return [...names].filter((x): x is [number, string] => x[1] !== null);
}
export function seriesSeat(s: { custom?: boolean; code?: string | null; users: readonly number[]; gids?: readonly string[]; who?: readonly WhoIn[]; at: number }, people?: readonly unknown[] | null): SeriesSeat {
  const list = Array.isArray(people) ? people : [];
  const whoCut = (s.who?.length ?? 0) >= WHO_FULL;
  const accts = whoCut ? [] : seatAccounts(s.who ?? [], list);
  return { custom: !!s.custom, code: s.code ?? null, users: s.users, gids: s.gids ?? [], who: s.who, accts, cut: whoCut, at: s.at };
}

/* how long a reader's word on who hosts counts (pages read on events: a course, a countdown, a race's end) */
const SERIES_VOTE_MS = 15 * 60_000;
const VOTES_MAX = 256;
/* how far a series has got: its course, a half more once over */
const progOf = (body: string): { sid: string; prog: number } => {
  try {
    const o = JSON.parse(body) as { id?: unknown; at?: unknown; end?: unknown };
    return { sid: typeof o.id === 'string' ? o.id : '', prog: (Number.isInteger(o.at) ? (o.at as number) : 0) + (o.end === 1 ? 0.5 : 0) };
  } catch {
    return { sid: '', prog: 0 };
  }
};

export class RaceSeriesStore {
  private rooms = new Map<string, Map<number, Rec>>();
  /* each account's one record: the room it is in */
  private owners = new Map<number, string>();
  private bytes = 0;
  private records = 0;
  /* each room with records: its last report as World heard it */
  private seats = new Map<string, SeriesSeat>();
  private staffSeen = new Map<string, number>();
  /* each room with records: the host each reader (an account or a guest of the room) last asked for, and when */
  private votes = new Map<string, Map<string, { host: string; at: number }>>();
  /* a fresh report of a room: kept only while the room has records; writers it no longer lists lose theirs after
     SERIES_GONE_MS (never on an empty report or a cut list: nothing there says they left); a report under another game
     code is another game under a reused id and drops them all. Members coming and going never drop a live game's. */
  heard(room: string, seat: SeriesSeat) {
    const m = this.rooms.get(room);
    const kept = this.seats.get(room);
    if (!m || seat.at < (kept?.at ?? 0)) return;
    if (kept?.code && seat.code && kept.code !== seat.code) return this.drop(room);
    this.seats.set(room, seat);
    /* (an empty report: nobody to let in, and nothing about the writers either) */
    if (!seat.users.length && !seat.gids.length) return;
    const cut = listsCut(seat);
    for (const [k, r] of [...m]) {
      if (seat.users.includes(k) || cut) r.gone = 0;
      else if (!r.gone) r.gone = seat.at;
      else if (seat.at - r.gone > SERIES_GONE_MS) this.remove(room, k);
    }
  }
  seat(room: string) {
    return this.seats.get(room) ?? null;
  }
  /* records past 6 hours, in every room (a room that vanished without a close report) */
  sweep(now = Date.now()) {
    for (const [id, m] of [...this.rooms]) for (const [k, r] of [...m]) if (now - r.at > SERIES_KEEP_MS) this.remove(id, k);
    for (const [k, at] of [...this.staffSeen]) if (now - at > STAFF_NOTE_MS) this.staffSeen.delete(k);
  }
  list(room: string, now = Date.now()): Rec[] {
    const m = this.rooms.get(room);
    if (!m) return [];
    for (const [k, r] of [...m]) if (now - r.at > SERIES_KEEP_MS) this.remove(room, k);
    return [...(this.rooms.get(room)?.values() ?? [])];
  }
  /* the record pages show for this host (hostRecord's rule): exactly one record under that account name, its writer
     not gone from the game; else none */
  pick(room: string, user: string, now = Date.now()): Rec | null {
    const m = this.list(room, now).filter((r) => r.user === user);
    return m.length === 1 && !m[0].gone ? m[0] : null;
  }
  /* a member's read names the host its page sees, and a write names its writer (only while the room has records) */
  vote(room: string, reader: string, host: string, now = Date.now()) {
    if (!this.rooms.has(room)) return;
    let v = this.votes.get(room);
    if (!v) this.votes.set(room, (v = new Map()));
    v.delete(reader);
    v.set(reader, { host, at: now });
    if (v.size > VOTES_MAX) v.delete(v.keys().next().value!);
  }
  /* the host most of the room's readers see now: at least two, and more than half of those still in the game who read
     in the last 15 minutes; else none (one page alone, or a tie, decides nothing) */
  consensus(room: string, seat: SeriesSeat, now = Date.now()): string | null {
    const v = this.votes.get(room);
    if (!v) return null;
    const n = new Map<string, number>();
    let all = 0;
    for (const [k, x] of v) {
      const inGame = k.startsWith('u:') ? seat.users.includes(Number(k.slice(2))) : seat.gids.includes(k.slice(2));
      if (!inGame || now - x.at > SERIES_VOTE_MS) continue;
      all++;
      n.set(x.host, (n.get(x.host) ?? 0) + 1);
    }
    for (const [h, c] of n) if (c >= 2 && c * 2 > all) return h;
    return null;
  }
  /* once the room agrees who hosts and that host's record is there, an earlier host's record goes for good: the same
     series at an earlier race (or the same race, written after it: a stray copy from a rolling deploy's redial), or
     another series written before it. Nothing old can come back if the role returns to its writer. Only the room's
     readers together move this, never one page, so nobody but the host changes what the room sees. */
  settle(room: string, seat: SeriesSeat, now = Date.now()) {
    const c = this.consensus(room, seat, now);
    const top = c ? this.pick(room, c, now) : null;
    if (!top) return;
    for (const r of this.list(room, now)) {
      if (r === top) continue;
      if (r.sid === top.sid ? r.prog < top.prog || (r.prog === top.prog && r.at > top.at) : r.at < top.at) this.remove(room, r.owner);
    }
  }
  count(room: string) {
    return this.rooms.get(room)?.size ?? 0;
  }
  has(room: string, owner: number) {
    return !!this.rooms.get(room)?.has(owner);
  }
  /* false: the store is full and nothing may go (only records of rooms not heard from for SERIES_SEAT_MS may) */
  put(room: string, r: Omit<Rec, 'bytes' | 'gone' | 'sid' | 'prog'> & { bytes?: number }, seat?: SeriesSeat, now = r.at): boolean {
    /* (one record an account: the same room's is replaced, another room's goes) */
    const was = this.owners.get(r.owner);
    if (was !== undefined && this.rooms.get(was)?.has(r.owner)) this.remove(was, r.owner);
    if (this.records >= SERIES_RECORDS) {
      let old: [string, number, number] | null = null;
      for (const [id, mm] of this.rooms) {
        const s = this.seats.get(id);
        if (s && now - s.at <= SERIES_SEAT_MS) continue;
        for (const x of mm.values()) if (!old || x.at < old[2]) old = [id, x.owner, x.at];
      }
      if (!old) return false;
      this.remove(old[0], old[1]);
    }
    let m = this.rooms.get(room);
    if (!m) this.rooms.set(room, (m = new Map()));
    const rec: Rec = { ...r, bytes: r.bytes ?? utf8Bytes(r.body), gone: 0, ...progOf(r.body) };
    m.set(r.owner, rec);
    this.owners.set(r.owner, room);
    this.records++;
    this.bytes += rec.bytes;
    if (seat) this.heard(room, seat);
    return true;
  }
  remove(room: string, owner: number) {
    const m = this.rooms.get(room);
    const r = m?.get(owner);
    if (!m || !r) return;
    this.bytes -= r.bytes;
    this.records--;
    m.delete(owner);
    if (this.owners.get(owner) === room) this.owners.delete(owner);
    if (!m.size) (this.rooms.delete(room), this.seats.delete(room), this.votes.delete(room));
  }
  drop(room: string) {
    for (const k of [...(this.rooms.get(room)?.keys() ?? [])]) this.remove(room, k);
  }
  /* a staff member read a room's table without being in it: true once an hour per room (api.ts logs it) */
  staffNote(staff: number, room: string, now = Date.now()): boolean {
    const k = `${staff}:${room}`;
    const at = this.staffSeen.get(k);
    if (at !== undefined && now - at < STAFF_NOTE_MS) return false;
    if (this.staffSeen.size >= 1000) this.staffSeen.delete(this.staffSeen.keys().next().value!);
    this.staffSeen.set(k, now);
    return true;
  }
  size() {
    return { rooms: this.rooms.size, records: this.records, bytes: this.bytes, seats: this.seats.size };
  }
}

