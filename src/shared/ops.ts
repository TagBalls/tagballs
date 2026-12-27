
type OpsAlertKind = 'late' | 'jumps' | 'gaps' | 'world' | 'boxDown' | 'boxTick' | 'steal' | 'mem' | 'rejects' | 'engine' | 'forumErase' | 'deleteBilling' | 'payRefused' | 'predict' | 'dbSize' | 'mapRoom';
export interface OpsAlert {
  id: number;
  kind: OpsAlertKind;
  /* the room's id, or the request kind ('*': all of World's requests) */
  subject: string;
  /* the room's kind and region ('public, wnam'), or 'World requests' */
  label: string;
  /* the number that went over (the worst while it repeated), and its threshold */
  v: number;
  limit: number;
  /* first and latest minute it was over, and how many minutes */
  first: number;
  at: number;
  n: number;
}

/* a room host (server/roomHost.ts): a container's place (server/roomContainers.ts) or our own box. state: what its
   object last said (starting, up, sleeping, failing), or sleeping once its own reports stop; a box World's /healthz
   didn't reach is down (msg says why). Rooms and players and its ticks' lateness on its own clock (p99 and the worst,
   ms, its rooms' last minute) from its last report. A box also gives its process's CPU (% of one core), the machine's
   1-minute load and cores, memory (MB: the process, the machine), uptime (s), its build (deploy/rooms/deploy.sh) and
   protocol, its room limit, and when World last asked its /healthz; stale: another build than the Worker's (or another
   protocol: World sends it no new rooms then) */
interface OpsHostRow { id: string; region: string; state: 'starting' | 'up' | 'sleeping' | 'failing' | 'down'; rooms: number; players: number; tickP99: number | null; tickMax: number | null; where?: string; msg?: string; at: number;
  cpu?: number | null; load?: number | null; cores?: number | null; mem?: number | null; memTotal?: number | null; up?: number | null; build?: string | null; proto?: number | null; max?: number | null; healthAt?: number; stale?: boolean;
  /* a box's health numbers (HostHealthMore): the event loop's delay p99 and max (ms) and the machine's CPU steal (%)
     over the last minute; free memory (MB, MemAvailable) and its low mark; open sockets; joins refused in the last minute
     and by reason; restarts in the last day */
  eldP99?: number | null; eldMax?: number | null; steal?: number | null; memFree?: number | null; memLow?: boolean; sockets?: number | null; rejectsMin?: number | null; rejects?: Record<string, number>; restarts?: number | null;
  /* of those, the refused requests that were never a join (rejectProbes): no Origin, no User-Agent, not a join's
     address; shown on the row as their own number, left out of the joins refused alert */
  rejectsProbe?: number | null;
  /* rooms with bots, and of those the rooms whose bots think on the bot brain now (server/brainPick.ts) */
  botRooms?: number | null; botBrain?: number | null;
  proxy?: 'caddy' | 'direct' | null; certDays?: number | null;
  /* what the row is: a rented Dedicated server or a Backup place (a container that runs only while in use); absent: not known */
  kind?: 'dedicated' | 'backup' }
/* those numbers as a box's /healthz gives them (server/roomHost.ts status), read the same by World's health asks
   (hostPick.ts) and the box's own reports (ops.ts host): out-of-range or missing values are null */
export type HostHealthMore = Pick<OpsHostRow, 'eldP99' | 'eldMax' | 'steal' | 'memFree' | 'memLow' | 'sockets' | 'rejectsMin' | 'rejects' | 'rejectsProbe' | 'restarts' | 'botRooms' | 'botBrain' | 'proxy' | 'certDays'>;
/* A box's path refusals that were never a join (its /healthz rejectPaths, server/rejectPaths.ts keys "<shape> via
   <listener> origin <o> ua <u> from <src>"): no Origin and no User-Agent (no browser page sends that) and an address
   that isn't a join's (no /ws at its end): a scanner or an uptime probe asking for "/" or "/wp-login.php" every few
   seconds. A refused join's address (/p/8890/ws?: a page sent to the wrong port) still counts, with or without
   headers, and so does every other reason (ticket, full, region, rate). At most the box's own path count. */
const PROBE_KEY = /^(\S+) via [a-z]+ origin none ua none from [a-z]+$/;
function rejectProbes(rejectPaths: unknown, pathCount: number): number {
  if (!rejectPaths || typeof rejectPaths !== 'object') return 0;
  let n = 0;
  for (const [k, v] of Object.entries(rejectPaths as Record<string, unknown>).slice(0, 25)) {
    const m = PROBE_KEY.exec(k);
    if (!m || /(^|\/)ws\??$/.test(m[1]) || typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue;
    n += v;
  }
  return Math.min(n, Math.max(0, pathCount));
}
export function hostHealthMore(b: Record<string, unknown>): HostHealthMore {
  const n = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : null);
  const rejects: Record<string, number> = {};
  if (b.rejects && typeof b.rejects === 'object') {
    for (const [k, v] of Object.entries(b.rejects as Record<string, unknown>).slice(0, 20)) {
      const x = n(v, 1e7);
      if (/^[a-z]{1,12}$/.test(k) && x) rejects[k] = x;
    }
  }
  return {
    eldP99: n(b.eldP99, 6e4), eldMax: n(b.eldMax, 6e4), steal: n(b.steal, 100), memFree: n(b.memFree, 1e7), memLow: b.memLow === true,
    sockets: n(b.sockets, 1e6), rejectsMin: n(b.rejectsMin, 1e7), rejects, rejectsProbe: rejectProbes(b.rejectPaths, rejects.path ?? 0), restarts: n(b.restarts, 1e4),
    botRooms: n(b.botRooms, 1e5), botBrain: n(b.botBrain, 1e5),
    proxy: b.proxy === 'direct' ? 'direct' : b.proxy === 'caddy' ? 'caddy' : null,
    certDays: typeof b.certDays === 'number' && Number.isFinite(b.certDays) ? Math.max(-1e4, Math.min(1e4, Math.round(b.certDays))) : null,
  };
}

/* joins and rooms World sent to the TypeScript Backup room, by reason */
interface TsTallyRow { reason: string; label: string; hour: number; total: number; regions: Record<string, number> }
export interface TsTallyView {
  since: number;
  rows: TsTallyRow[];
  /* TypeScript Backup rooms heard from (a report with no server) in the last hour, and those reporting now */
  heardHour: number;
  /* (botRooms: the Rust rooms with bots, from each Rust process's last /healthz; absent from an older World) */
  live?: { rooms: number; humans: number; botRooms?: number };
  /* the last texts no reason matched */
  other: { t: number; text: string }[];
  total: number;
  hour: number;
}

