import type { HostHealth } from './hostPick';
import { isRustRoom, RUST_MSG } from '../shared/rustTest';

export interface RustTestConf {
  url: string;
  /* the first port of the pair (the old single port) */
  port: number;
  /* the deploy pair */
  ports: number[];
  region: string;
  id: string;
  code: string | null;
}

const HOST_URL = /^wss?:\/\/[a-z0-9.-]+(:\d+)?$/;
/* the Node rooms' ports (deploy/rooms: 8790/8791, direct TLS 9790-9805) are never the test room's */
const nodePort = (p: number) => p === 8790 || p === 8791 || (p >= 9790 && p <= 9805);

export function rustTestConf(raw: string | undefined): RustTestConf | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const url = typeof o.url === 'string' ? o.url.replace(/\/+$/, '') : '';
    const okPort = (p: number) => Number.isInteger(p) && p >= 1024 && p <= 65535 && !nodePort(p);
    const asked = Array.isArray(o.ports) ? o.ports.slice(0, 2).map(Number) : [Number(o.port)];
    const port = asked[0];
    const ports = asked.length === 2 ? asked : [port, port ^ 1];
    const region = typeof o.region === 'string' ? o.region : '';
    if (!HOST_URL.test(url) || !ports.every(okPort) || ports[0] === ports[1] || !/^[a-z]{2,8}$/.test(region)) return null;
    const first = (/^wss?:\/\/([^/:.]+)/.exec(url)?.[1] ?? '').replace(/[^a-z0-9-]/g, '').slice(0, 16);
    const id = typeof o.id === 'string' && /^[a-z0-9-]{1,16}$/.test(o.id) ? o.id : first;
    const code = typeof o.code === 'string' && /^[a-z0-9]{6,32}$/i.test(o.code) ? o.code : null;
    return id ? { url, port, ports, region, id, code } : null;
  } catch {
    return null;
  }
}

/* a port's address: joins go to <base>/ws, World asks <base>/healthz */
export const rustBase = (c: Pick<RustTestConf, 'url' | 'port'>, port = c.port) => `${c.url}/p/${port}`;
export const rustOpsId = (c: RustTestConf, port = c.port) => (c.ports.length > 1 ? `${c.id.slice(0, 10)}-r${port}` : `${c.id}-rust`.slice(0, 16));
/* the port a /healthz address is about */
export const rustPortOf = (url: string): number | null => Number(/\/p\/(\d+)$/.exec(url)?.[1] ?? NaN) || null;

/* The port for a marked join, from each port's last answer: one that passes rustHealthWhy (answers, as a Rust
   process for that port, on this protocol, not finishing its games), the newer build (the shorter uptime) when both
   do; else why, from the port closest to answering. */
export function rustTestPort(c: RustTestConf, hs: HostHealth[], proto: number): { port: number; h: HostHealth } | { why: { msg: string; log: string } } {
  const all = c.ports.map((port, i) => ({ port, h: hs[i] })).filter((x) => !!x.h);
  const good = all.filter((x) => !rustHealthWhy(x.h, c, proto, false, x.port));
  if (good.length) return good.sort((a, b) => (a.h.up ?? Infinity) - (b.h.up ?? Infinity) || a.port - b.port)[0];
  const order = (h: HostHealth) => (h.ok && h.runsOn === 'rust' ? 0 : h.ok ? 1 : 2);
  const best = all.sort((a, b) => order(a.h) - order(b.h))[0];
  return { why: best ? rustHealthWhy(best.h, c, proto, false, best.port)! : { msg: RUST_MSG.down, log: 'no answer' } };
}

/* who may go: staff with any marker, anyone with the invite code; null: yes, else the page's message */
export function rustMay(c: RustTestConf, mark: string | null, user: { admin?: boolean; staff?: boolean; mod?: boolean } | null): string | null {
  if (!mark) return RUST_MSG.invite;
  if (user && (user.admin || user.staff || user.mod)) return null;
  return c.code && mark === c.code ? null : RUST_MSG.invite;
}

export function rustHealthWhy(h: HostHealth, c: Pick<RustTestConf, 'port'>, proto: number, needNew: boolean, port = c.port): { msg: string; log: string } | null {
  if (!h.ok) return { msg: RUST_MSG.down, log: h.err ?? 'no answer' };
  if (h.runsOn !== 'rust') return { msg: RUST_MSG.down, log: `answered as ${h.runsOn ?? 'not a Rust process'}` };
  if (h.port !== port) return { msg: RUST_MSG.down, log: `answered for port ${h.port ?? '?'}` };
  if (h.proto !== proto) return { msg: RUST_MSG.proto, log: `protocol ${h.proto ?? '?'}, not ${proto}` };
  if (h.draining) return { msg: RUST_MSG.down, log: 'finishing its games' };
  if (needNew && (h.full || (h.max !== null && h.rooms >= h.max))) return { msg: RUST_MSG.full, log: 'full' };
  return null;
}

/* one of its rooms as World keeps it (from the rooms' reports; a new one listed at once so a burst lands together) */
export interface RustRoom {
  id: string;
  humans: number;
  teamSize: number;
  phase: string;
  v: number;
  at: number;
  /* the port of the pair it runs on (from its reports; a room World just named: the port it sent the join to) */
  port?: number;
}
/* how long a room stays listed without a report (they report at least every 20 s, reportPace.ts ROOM_STALE_MS) */
export const RUST_ROOM_STALE_MS = 60_000;

/* the room for a marked join: the one asked for by name (a redial, a reload) while it's listed; else the fullest open
   one; null: a new one */
/* (port: only rooms on that port of the pair are filled; a redial by name goes to its room on whichever port) */
export function rustPick(rooms: Iterable<RustRoom>, asked: string | null, proto: number, now: number, port?: number): string | null {
  const live = [...rooms].filter((r) => now - r.at < RUST_ROOM_STALE_MS && r.v === proto);
  if (asked && isRustRoom(asked) && live.some((r) => r.id === asked)) return asked;
  const open = live.filter((r) => r.phase !== 'ended' && r.humans < r.teamSize * 2 && (port === undefined || r.port === undefined || r.port === port)).sort((a, b) => b.humans - a.humans);
  return open[0]?.id ?? null;
}

/* Whether a room's report is the test room's: its local proxy marked the call (worker.ts hostCall), its name is a test
   room's, or it comes from the configured process (its id and port: Node's processes never use that port). Any of
   them keeps it out of the rooms list. */
export function rustReport(c: RustTestConf | null, b: { id?: unknown; host?: unknown; port?: unknown; summary?: { runsOn?: unknown } | null }, viaRust: boolean): boolean {
  if (viaRust || (typeof b.id === 'string' && isRustRoom(b.id)) || b.summary?.runsOn === 'rust') return true;
  return !!c && b.host === c.id && typeof b.port === 'number' && c.ports.includes(b.port);
}

/* World's paths the test room may call (hostTicket.ts HOST_PATHS has the rest, for Node's rooms): its rooms' reports
   (answered as a Node room's: the next site update for its hold, the removed built-in maps, the maintenance switch),
   their minute ops reports, one game per account, and the saved rotation (read only: saved lists, hidden, removed and
   overridden maps, maps under test, the weekly turn; the same answer a Node room gets), and the guest chat setting
   (guest-chat, read only: the same answer a Node room gets, server-rs m10), and the published maps the saved
   rotation names (mapdefs, read only: their MapDefs, the same answer a Node room gets; server-rs rotations.rs plays the
   ones it can). `state` (the maintenance
   switch, the build and protocol) is answered before these by the Worker itself (worker.ts hostState), the same for
   every room server. Never record, thumb, clap, golden, fun-use, run, clear, endless, test-skip, wait-seat or the
   staff calls (staff-action, mod-call): each is refused by rustRefusal below, before World. */
/* (reports: a process's rooms' reports in one call, as 'report' takes each) */
export const RUST_HOST_PATHS = new Set(['report', 'reports', 'ops-room', 'seat', 'rotation', 'guest-chat', 'mapdefs']);

export const RUST_REFUSED_WHY = {
  golden: 'the Rust test room is unrated: no golden ball grants',
  'ops-host': 'World reads the Rust test room’s /healthz itself',
  write: 'the Rust test room is unrated: nothing it sends is saved',
  move: 'the Rust test room is never merged',
  /* (a staged Rust room's write the Worker refuses before World: worker.ts hostCall) */
  noRoom: 'its write names no room, or a name that is not a public room’s or a custom game’s',
  unreadable: 'RUST_ROOMS is set but unreadable: Rust games do not count until it is fixed',
  key: 'not allowed: a wrong or missing host key',
  path: 'not allowed: a path no room may call',
} as const;
/* Whether retrying a refused write can help: `final: true` in the answer only when World or the Worker positively knows
   it never can (the unrated test room's write, a write that never counts from a Rust room, a write naming no room or
   a name that isn't a public room's, any write while RUST_ROOMS isn't set, a path no room may call, a room World holds as NOT a Rust room, a process out of
   RUST_ROOMS for longer than the grace, a process that says it doesn't record or rate games); absent whenever time
   may cure it (a room World holds no entry for right now: a stalled room or a World restart; a wrong host key: a key
   rotation; RUST_ROOMS unreadable; no health answer yet or for too long). With RUST_ROOMS not set the only Rust process
   is the unrated test room, so its writes are final. A room stops retrying on
   `final: true` (RUST_FINAL_FIELD) and keeps its retry schedule otherwise. */
export const RUST_FINAL_FIELD = 'final';
/* (why: another reason, for a staged Rust room's write that doesn't count yet: worker.ts rustCountWhy; final: false
   for a reason time can cure) */
export function rustRefusal(path: string, because?: string, final = true): { status: number; body: Record<string, unknown>; log: string } {
  const fin = final ? { [RUST_FINAL_FIELD]: true } : {};
  if (path === 'golden') return { status: 200, body: { result: null, refused: 'golden', why: because ?? RUST_REFUSED_WHY.golden, ...fin }, log: `golden refused: ${because ?? RUST_REFUSED_WHY.golden}` };
  const why = because ?? (path === 'ops-host' ? RUST_REFUSED_WHY['ops-host'] : RUST_REFUSED_WHY.write);
  const p = /^[a-z0-9/_-]{1,40}$/i.test(path) ? path : 'other';
  return { status: 403, body: { refused: p, why, ...fin }, log: `${p} refused: ${why}` };
}
/* each refusal logged once per path (per Worker isolate; World's own once per World run) */
export class OnceLog {
  private seen = new Set<string>();
  constructor(private out: (line: string) => void = (l) => console.log(l)) {}
  note(key: string, line: string): boolean {
    if (this.seen.has(key) || this.seen.size > 200) return false;
    this.seen.add(key);
    this.out(`rust test room: ${line}`);
    return true;
  }
}
/* World's call into a test room that only Node rooms take (move): refused, never sent */
export const rustCallRefused = (pathAndQuery: string): boolean => /^move\b/.test(pathAndQuery);
