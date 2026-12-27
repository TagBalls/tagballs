
export interface CapacityConf {
  /* weights, in players: each open room, each room with bots (the brain), spectators by rate, bots, people in a
     Hangout, home or place */
  room: number;
  botRoom: number;
  spec30: number;
  spec60: number;
  bot: number;
  hang: number;
  /* each Hangout, home or place room with people in it (its own world), in players */
  hangRoom: number;
  /* weighted players one vCPU carries at 100% CPU (the 80% line's load / 0.8), on the room's own TLS */
  perVcpu: number;
  placeAt: number;
  addAt: number;
  /* the measured brake (CAPACITY_MEASURED): on, and its thresholds. CPU as a share (0 to 1) of what the rooms account
     for (CapacityBrake), tick lateness p99 in ms; both time-weighted means over brakeWindowMs of health reads, closing
     only on at least brakeSamples reads spanning brakeSpanMs. cpuNet: machine CPU per room-process CPU at load (the
     kernel's network work for the rooms' sockets) */
  measured: boolean;
  cpuNet: number;
  cpuStopAt: number;
  cpuOpenAt: number;
  lateStopMs: number;
  lateOpenMs: number;
  brakeWindowMs: number;
  brakeSamples: number;
  brakeSpanMs: number;
  /* a report older than this: today's rule */
  staleMs: number;
}
export const CAPACITY_DEFAULTS: CapacityConf = {
  room: 1.8,
  botRoom: 2.4,
  spec30: 0.5,
  spec60: 1.0,
  bot: 1.2,
  hang: 1.0,
  hangRoom: 9.8,
  perVcpu: 1240,
  placeAt: 0.8,
  addAt: 0.78,
  measured: true,
  cpuNet: 1.11,
  cpuStopAt: 0.8,
  cpuOpenAt: 0.7,
  lateStopMs: 8,
  lateOpenMs: 6,
  brakeWindowMs: 45_000,
  brakeSamples: 3,
  brakeSpanMs: 20_000,
  staleMs: 30_000,
};

/* CAPACITY_WEIGHTED (a Worker variable, no secret): unset, empty, "0" or "off": off, and placement is exactly today's
   (no brake either). "1" or "on": on with CAPACITY_DEFAULTS. A JSON object: on, with any of the numbers above replaced
   ({"spec30": 0.4, "perVcpu": 1000, "cpuStopAt": 0.85}); a value out of its range, or not a number, keeps the default;
   "measured": false or 0 turns the brake off. Unreadable: off.
   CAPACITY_MEASURED (a Worker variable): "0" or "off": the count alone (no brake); anything else, or unset: the brake on. */
export function capacityConf(raw: string | undefined, measuredRaw?: string): CapacityConf | null {
  const s = (raw ?? '').trim();
  if (!s || s === '0' || s === 'off') return null;
  const m = (measuredRaw ?? '').trim();
  const brakeOff = m === '0' || m === 'off';
  if (s === '1' || s === 'on') return brakeOff ? { ...CAPACITY_DEFAULTS, measured: false } : CAPACITY_DEFAULTS;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(s);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const d = CAPACITY_DEFAULTS;
  const n = (v: unknown, min: number, max: number, def: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : def);
  const cpuStopAt = n(o.cpuStopAt, 0.1, 1, d.cpuStopAt);
  const lateStopMs = n(o.lateStopMs, 0.5, 100, d.lateStopMs);
  return {
    room: n(o.room, 0, 50, d.room),
    botRoom: n(o.botRoom, 0, 50, d.botRoom),
    spec30: n(o.spec30, 0, 4, d.spec30),
    spec60: n(o.spec60, 0, 4, d.spec60),
    bot: n(o.bot, 0, 4, d.bot),
    hang: n(o.hang, 0, 4, d.hang),
    hangRoom: n(o.hangRoom, 0, 50, d.hangRoom),
    perVcpu: n(o.perVcpu, 10, 10_000, d.perVcpu),
    placeAt: n(o.placeAt, 0.1, 1, d.placeAt),
    addAt: n(o.addAt, 0.1, 1, d.addAt),
    measured: !brakeOff && o.measured !== false && o.measured !== 0,
    cpuNet: n(o.cpuNet, 1, 2, d.cpuNet),
    cpuStopAt,
    /* (the re-open lines stay under the closing ones: no hysteresis would flap) */
    cpuOpenAt: Math.min(n(o.cpuOpenAt, 0.05, 1, d.cpuOpenAt), cpuStopAt),
    lateStopMs,
    lateOpenMs: Math.min(n(o.lateOpenMs, 0.1, 100, d.lateOpenMs), lateStopMs),
    brakeWindowMs: n(o.brakeWindowMs, 5_000, 600_000, d.brakeWindowMs),
    brakeSamples: Math.round(n(o.brakeSamples, 1, 100, d.brakeSamples)),
    brakeSpanMs: n(o.brakeSpanMs, 0, 600_000, d.brakeSpanMs),
    staleMs: n(o.staleMs, 1000, 600_000, d.staleMs),
  };
}

/* what World knows of one process of the server: its last good /healthz (hostPick.ts HostHealth's fields used here) */
export interface CapacityProc {
  at: number;
  ok: boolean;
  players: number;
  cores: number | null;
  /* the process's CPU, % of one core over its last 10 s (null until its first 10 s) */
  cpu: number | null;
  /* its rooms' ticks late p99 over the last full minute (null with no open room) */
  tickP99: number | null;
  eldP99?: number | null;
  /* the machine's CPU, % of all its vCPUs busy (kernel and every process): /healthz `cpuMachine` from server
     update 13o on (health.rs machine_pct, the last 10 s); absent from an older build, where the live CPU signal is the
     room processes' own (other processes unseen) */
  cpuMachine?: number;
}
/* one room World's directory has on the server (its last report, hostTypes.ts RoomSummary) */
interface CapacityRoom {
  humans: number;
  bots: number;
  teamSize: number;
  custom: boolean;
  hang?: boolean;
  place?: number;
  people?: { team: number; plus?: boolean }[];
}
export interface ServerReport {
  id: string;
  /* the oldest of its processes' answers (ms) */
  at: number;
  vcpus: number | null;
  /* open rooms World holds there, those with bots (or a public room's empty seats, which bots fill), and Hangout,
     home and place rooms with people */
  rooms: number;
  botRooms: number;
  hangRooms: number;
  players: number;
  spec30: number;
  spec60: number;
  bots: number;
  /* people in Hangout, home and place rooms */
  hang: number;
  /* public rooms' empty seats (counted at bot weight: bots fill them) */
  seats: number;
  /* share of all its vCPUs busy, 0 to 1: the machine's when reported, else its room processes' sum (shown only: the
     brake goes by each process's own reads) */
  cpu: number | null;
  cpuOf: 'machine' | 'rooms' | null;
  tickP99: number | null;
  eldP99: number | null;
  /* what its report lacks that the rule needs; non-empty: today's rule */
  missing: string[];
}

/* a server's report from its processes' last answers and the rooms World holds on it. Spectators: each room's people
   on team 0, at 60 a second with Plus, else 30. Hangout, home and place rooms: every person in them at the hang weight,
   and the room itself at hangRoom while anyone is in it. A public room's empty seats count as the bots that fill them,
   its brain too while none has joined yet. People a process counts that no room report lists (a report not in yet, a
   list cut at 24) count as players. */
export function serverReportOf(id: string, procs: readonly CapacityProc[], rooms: readonly CapacityRoom[]): ServerReport {
  const live = procs.filter((p) => p.ok);
  let players = 0, spec30 = 0, spec60 = 0, bots = 0, seats = 0, hang = 0, botRooms = 0, hangRooms = 0;
  for (const r of rooms) {
    const humans = Math.max(0, r.humans | 0);
    const b = Math.max(0, r.bots | 0);
    const watchers = (r.people ?? []).filter((p) => p.team === 0);
    bots += b;
    if (r.hang || r.place !== undefined) {
      if (b > 0) botRooms++;
      hang += humans + watchers.length;
      if (humans + watchers.length > 0) hangRooms++;
      continue;
    }
    players += humans;
    for (const p of watchers) (p.plus ? spec60++ : spec30++);
    const empty = r.custom ? 0 : Math.max(0, Math.max(1, r.teamSize | 0) * 2 - humans - b);
    seats += empty;
    if (b > 0 || empty > 0) botRooms++;
  }
  const counted = live.reduce((t, p) => t + Math.max(0, p.players), 0);
  players += Math.max(0, counted - players - spec30 - spec60 - hang);
  const cores = live.map((p) => p.cores).filter((c): c is number => typeof c === 'number' && c >= 1);
  const vcpus = cores.length ? Math.max(...cores) : null;
  const machine = live.map((p) => p.cpuMachine).filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
  const roomCpu = live.map((p) => p.cpu).filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
  const cpu = machine.length ? Math.max(...machine) / 100 : vcpus && roomCpu.length ? roomCpu.reduce((a, b) => a + b, 0) / 100 / vcpus : null;
  const maxOf = (xs: (number | null | undefined)[]) => {
    const v = xs.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
    return v.length ? Math.max(...v) : null;
  };
  const missing = [...(live.length ? [] : ['no process answered']), ...(vcpus ? [] : ['no vCPU count (cores)'])];
  return {
    id, at: live.length ? Math.min(...live.map((p) => p.at)) : 0, vcpus,
    rooms: rooms.length, botRooms, hangRooms,
    players, spec30, spec60, bots, hang, seats,
    cpu, cpuOf: machine.length ? 'machine' : cpu !== null ? 'rooms' : null,
    tickP99: maxOf(live.map((p) => p.tickP99)), eldP99: maxOf(live.map((p) => p.eldP99)),
    missing,
  };
}

interface ServerLoad {
  /* weighted load and capacity, in players; share = units / capacity (null without a vCPU count) */
  units: number;
  capacity: number | null;
  share: number | null;
  /* players' worth left before placeAt, and rooms of 8 people that fit in it */
  headroom: number | null;
  rooms8: number | null;
}
const r2 = (v: number) => Math.round(v * 100) / 100;
function serverLoad(r: ServerReport, c: CapacityConf): ServerLoad {
  const units = r.rooms * c.room + r.botRooms * c.botRoom + r.players + r.seats * c.bot + r.spec30 * c.spec30 + r.spec60 * c.spec60 + r.bots * c.bot + r.hangRooms * c.hangRoom + r.hang * c.hang;
  const capacity = r.vcpus ? r.vcpus * c.perVcpu : null;
  const headroom = capacity !== null ? capacity * c.placeAt - units : null;
  return { units: r2(units), capacity, share: capacity ? units / capacity : null, headroom: headroom !== null ? r2(headroom) : null, rooms8: headroom !== null ? Math.max(0, Math.floor(headroom / (8 + c.room))) : null };
}

export type PlaceGate = { ok: true; share: number } | { ok: false; why: string } | { fallback: string };
const pct = (v: number) => `${Math.round(v * 100)}%`;
/* what a new room of `seats` seats adds once its `bots` join (a public room: its joiner, then bots in the other seats;
   the matchmaker fills a new public room with bots at once, so a burst is charged at what it will weigh) */
function newRoomUnits(c: CapacityConf, seats = 8, bots = Math.max(0, seats - 1)): number {
  const b = Math.min(Math.max(0, bots), seats);
  return c.room + (b > 0 ? c.botRoom : 0) + (seats - b) + b * c.bot;
}
/* may a new room of `seats` seats (`bots` of them bots once it fills) go to this server now, by the count. fallback:
   decide by today's room rule (and why) */
export function mayPlace(r: ServerReport, c: CapacityConf, now: number, seats = 8, bots = Math.max(0, seats - 1)): PlaceGate {
  if (r.missing.length) return { fallback: r.missing.join(', ') };
  if (now - r.at > c.staleMs) return { fallback: `its report is ${Math.round((now - r.at) / 1000)} s old` };
  const l = serverLoad(r, c);
  if (!l.capacity) return { fallback: 'no capacity' };
  const after = (l.units + newRoomUnits(c, seats, bots)) / l.capacity;
  if (after > c.placeAt) return { ok: false, why: `load ${pct(l.share!)} of capacity, a new room passes ${pct(c.placeAt)}` };
  return { ok: true, share: after };
}

/* ---------- the measured brake ---------- */
/* one health read of a process, as the brake keeps it: the CPU share its server's rooms account for (0 to 1; null
   where the answer has no process figure) and its rooms' tick lateness p99 (ms); rooms: its server's open rooms */
interface BrakeRead { at: number; cpu: number | null; cpuOf: BrakeState['cpuOf']; late: number | null; rooms: number }
interface BrakeState {
  /* closed to new rooms */
  held: boolean;
  /* the window's time-weighted means (null: no figure in it), how many reads, from how long. cpuOf: what the CPU
     figure is: this process's own ('process'), its server's room processes' over its vCPUs ('rooms'), or the machine's
     where that is lower ('machine') */
  cpu: number | null;
  cpuOf: 'process' | 'rooms' | 'machine' | null;
  late: number | null;
  n: number;
  spanMs: number;
  /* held since (ms), and why it closed */
  since: number | null;
  why: string | null;
}
const BRAKE_NONE: BrakeState = { held: false, cpu: null, cpuOf: null, late: null, n: 0, spanMs: 0, since: null, why: null };
/* the server's own CPU window (health.rs, the process's cpu and the machine's): a read speaks for at most this long */
const BRAKE_READ_MS = 10_000;
/* a health answer as the brake reads it. rooms, cpuRooms, vcpus: its server's (World sums its live processes' last
   answers: open rooms, CPU % of one core); absent: this process's own */
export interface BrakeHealth { at: number; ok: boolean; cpu: number | null; cpuMachine?: number; tickP99: number | null; rooms?: number; cpuRooms?: number; cores?: number | null; vcpus?: number | null }
/* the CPU a server's rooms account for, 0 to 1: the larger of this process's own share of its core and its server's
   room processes' summed share of all its vCPUs, times cpuNet (the kernel's network work for their sockets), never over
   the machine's figure (or this process's own, if larger). CPU from anything else (another process, the OS, steal)
   never counts. null: no process figure */
function brakeCpu(h: BrakeHealth, c: CapacityConf): { cpu: number | null; cpuOf: BrakeState['cpuOf'] } {
  const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!fin(h.cpu)) return { cpu: null, cpuOf: null };
  const own = Math.max(0, h.cpu) / 100;
  const vcpus = fin(h.vcpus) && h.vcpus >= 1 ? h.vcpus : fin(h.cores) && h.cores >= 1 ? h.cores : 1;
  const rooms = fin(h.cpuRooms) ? Math.max(0, h.cpuRooms) / 100 / vcpus : 0;
  const base = Math.max(own, rooms);
  const att = base * c.cpuNet;
  const mach = fin(h.cpuMachine) ? Math.max(0, h.cpuMachine) / 100 : null;
  const ceil = mach === null ? Infinity : Math.max(own, mach);
  return att > ceil ? { cpu: ceil, cpuOf: ceil === own ? 'process' : 'machine' } : { cpu: att, cpuOf: rooms > own ? 'rooms' : 'process' };
}
const r1 = (v: number) => Math.round(v * 10) / 10;
/* each process's brake (World keeps one, keyed by the process's address): note() every health answer as it comes back,
   state() at a pick. It closes on a time-weighted window mean over the line (a read speaks for the time since the one
   before, at most BRAKE_READ_MS: one 10 s server figure read four times counts 10 s, not four reads) and re-opens under
   the lower lines; between reads it holds what it was. No read in the window, no figure in the reads, or no room on its
   server: not held (the count alone decides).
   The first read of a process (World just started: every site deploy restarts it) closes it at once if that read is
   over a line: the figures are already the server's own means (CPU over its last 10 s, tickP99 over its last full
   minute), so it is not one noisy sample, and it only stops new rooms on that process (the count still places them
   elsewhere, nothing is closed or moved); it re-opens by the usual rule as reads come in. Starting open would let a
   saturated server take 20 s or more of new rooms after each deploy. */
export class CapacityBrake {
  private procs = new Map<string, { reads: BrakeRead[]; held: boolean; since: number | null; why: string | null }>();
  note(key: string, h: BrakeHealth, c: CapacityConf) {
    if (!h.ok) return;
    let p = this.procs.get(key);
    const first = !p;
    if (!p) {
      if (this.procs.size >= 512) this.procs.clear();
      this.procs.set(key, (p = { reads: [], held: false, since: null, why: null }));
    }
    const { cpu, cpuOf } = brakeCpu(h, c);
    const late = typeof h.tickP99 === 'number' && Number.isFinite(h.tickP99) ? h.tickP99 : null;
    const rooms = typeof h.rooms === 'number' && Number.isFinite(h.rooms) ? Math.max(0, h.rooms) : 1;
    if (p.reads.length && h.at < p.reads[p.reads.length - 1].at) return;
    /* (no read for a whole window: start again, so one read after a gap never holds it alone) */
    if (p.reads.length && h.at - p.reads[p.reads.length - 1].at >= c.brakeWindowMs) Object.assign(p, { reads: [], held: false, since: null, why: null });
    p.reads.push({ at: h.at, cpu, cpuOf, late, rooms });
    p.reads = p.reads.filter((r) => r.at > h.at - c.brakeWindowMs).slice(-64);
    /* (no room on its server: nothing it could brake for) */
    if (!rooms) return void Object.assign(p, { held: false, since: null, why: null });
    const win = Math.round(c.brakeWindowMs / 1000);
    if (first) {
      const hot = cpu !== null && cpu >= c.cpuStopAt;
      if (hot || (late !== null && late >= c.lateStopMs)) Object.assign(p, { held: true, since: h.at, why: hot ? `CPU ${pct(cpu!)}${cpuOf === 'machine' ? ' (machine)' : ''} at its first read, over ${pct(c.cpuStopAt)}` : `ticks late ${r1(late!)} ms p99 at its first read, over ${c.lateStopMs}` });
      return;
    }
    const m = this.means(p.reads, h.at, c);
    if (!p.held) {
      const enough = m.n >= c.brakeSamples && m.spanMs >= c.brakeSpanMs;
      const hot = m.cpu !== null && m.cpu >= c.cpuStopAt;
      const late8 = m.late !== null && m.late >= c.lateStopMs;
      if (enough && (hot || late8)) {
        p.held = true;
        p.since = h.at;
        p.why = hot ? `CPU ${pct(m.cpu!)}${m.cpuOf === 'machine' ? ' (machine)' : ''} over ${win} s, over ${pct(c.cpuStopAt)}` : `ticks late ${r1(m.late!)} ms p99 over ${win} s, over ${c.lateStopMs}`;
      }
    } else if ((m.cpu === null || m.cpu < c.cpuOpenAt) && (m.late === null || m.late < c.lateOpenMs)) {
      p.held = false;
      p.since = null;
      p.why = null;
    }
  }
  /* time-weighted means: each read weighs the time since the read before it (at most BRAKE_READ_MS; the first in the
     window BRAKE_READ_MS) */
  private means(reads: BrakeRead[], now: number, c: CapacityConf) {
    const w = reads.filter((r) => r.at > now - c.brakeWindowMs && r.at <= now);
    const wt = w.map((r, i) => (i ? Math.min(BRAKE_READ_MS, r.at - w[i - 1].at) : BRAKE_READ_MS));
    /* (a read at the same time as the one before weighs nothing: a duplicate; at least 1 ms so a lone figure counts) */
    const mean = (pick: (r: BrakeRead) => number | null) => {
      let t = 0, v = 0;
      w.forEach((r, i) => {
        const x = pick(r);
        if (x !== null) (t += Math.max(1, wt[i]), (v += x * Math.max(1, wt[i])));
      });
      return t > 0 ? v / t : null;
    };
    const cpu = mean((r) => r.cpu);
    const kinds = new Map<string, number>();
    w.forEach((r, i) => r.cpuOf && kinds.set(r.cpuOf, (kinds.get(r.cpuOf) ?? 0) + wt[i]));
    const cpuOf = cpu === null ? null : ([...kinds.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] as BrakeState['cpuOf']) ?? null;
    return { n: w.length, spanMs: w.length ? w[w.length - 1].at - w[0].at : 0, cpu, cpuOf, late: mean((r) => r.late) };
  }
  state(key: string, now: number, c: CapacityConf): BrakeState {
    const p = this.procs.get(key);
    if (!p) return BRAKE_NONE;
    const m = this.means(p.reads, now, c);
    if (!m.n || (m.cpu === null && m.late === null)) return { ...BRAKE_NONE, n: m.n, spanMs: m.spanMs };
    return { held: p.held, cpu: m.cpu !== null ? r2(m.cpu) : null, cpuOf: m.cpuOf, late: m.late !== null ? r2(m.late) : null, n: m.n, spanMs: m.spanMs, since: p.held ? p.since : null, why: p.held ? p.why : null };
  }
}
/* the count's answer with the brake on top: a process whose brake holds is refused, with why, whether the count takes
   it or falls back to the room rule (a stale or missing report is never more permissive than a fresh one) */
export function withBrake(g: PlaceGate, b: BrakeState, c: CapacityConf): PlaceGate {
  if (!c.measured || !b.held) return g;
  if ('ok' in g && !g.ok) return g;
  return { ok: false, why: `braked: ${b.why ?? 'measured load'}` };
}

