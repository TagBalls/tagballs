
import type { HostRegionView } from '../shared/hostsView';
import { hostHealthMore, type HostHealthMore } from '../shared/ops';
import { directHealthOf, type DirectTlsHealth } from '../shared/directTls';

const HEALTH_TIMEOUT_MS = 1500;
export const HEALTH_FRESH_MS = 3000;
/* how old an answer World's synchronous picks (merges, groups, the waiting line) still go by */
const NOW_FRESH_MS = 120_000;

export interface HostHealth extends HostHealthMore {
  url: string;
  /* the box's HOST_ID (its rooms report with it) and region */
  id: string;
  /* `id` is the one it said itself (its /healthz id), not a stand-in from its address: a join ticket may name it */
  idSaid?: true;
  region: string;
  ok: boolean;
  port: number | null;
  rooms: number;
  players: number;
  max: number | null;
  full: boolean;
  draining: boolean;
  proto: number | null;
  build: string | null;
  /* the process's CPU, % of one core over its last 10 s; the box's 1-minute load; resident memory MB; uptime s */
  cpu: number | null;
  load: number | null;
  cores: number | null;
  mem: number | null;
  memTotal: number | null;
  up: number | null;
  tickP99: number | null;
  tickMax: number | null;
  totals?: { cpuMs: number; upS: number };
  /* the machine's CPU, % of all its vCPUs busy (front, kernel and every process): a server build's /healthz
     `cpuMachine` (server update 13o on, health.rs machine_pct, over the last 10 s; shared/capacity.ts); absent from an
     older build, off Linux and in a process's first 10 s */
  cpuMachine?: number;
  /* what serves it: 'dedicated' (Node), 'rust' (the Rust test room, rustTest.ts: never picked here); null when unsaid */
  runsOn: string | null;
  /* the line a Rust process says it plays (its TB_QUEUE); absent when it says nothing */
  line?: string;
  /* what a Rust process says it does (rustRooms.ts RUST_COUNT_FEATS: records, ranked); absent when it says nothing */
  feats?: string[];
  tickRoomsFree?: number;
  /* a Rust process's own TLS port while TB_TLS=1 (gametls.rs, shared/directTls.ts); absent while off */
  tls?: DirectTlsHealth;
  /* a Rust process's own start id (server-rs net.rs boot_id: random per run of the process); absent from a build or a
     box that names none. World tells a restarted process from the same one by it (roomLife.ts) */
  boot?: string;
  /* when it was asked, when its answer arrived (absent on the failed read), and what went wrong if it didn't answer */
  at: number;
  got?: number;
  err?: string;
}

/* a row's id before the box ever answered: its address's first label (rooms-west), or h<port> for a bare address */
function urlId(url: string): string {
  const m = /^wss?:\/\/([^/:]+)(?::(\d+))?/.exec(url);
  const hostname = m?.[1] ?? 'host';
  const first = /^[\d.]+$/.test(hostname) ? `h${m?.[2] ?? ''}` : hostname.split('.')[0];
  return first.replace(/[^a-z0-9-]/g, '').slice(0, 16) || 'host';
}
export const httpOf = (url: string) => url.replace(/^ws/, 'http');

/* (a Rust process's /healthz totals: cpu_ms and uptime_s, both since its start) */
const totalsOf = (t: unknown): { cpuMs: number; upS: number } | null => {
  if (!t || typeof t !== 'object') return null;
  const { cpu_ms: c, uptime_s: u } = t as Record<string, unknown>;
  return typeof c === 'number' && typeof u === 'number' && Number.isFinite(c) && Number.isFinite(u) && c >= 0 && u >= 0 ? { cpuMs: c, upS: u } : null;
};
const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : null);

export class HostPicker {
  private health = new Map<string, HostHealth>();
  /* each box's last answer that came back (a failed ask keeps it): World's gate on a Rust process's counted writes
     goes by what the process last said, not by whether its latest /healthz was slow (worker.ts rustCountWhy) */
  private good = new Map<string, HostHealth>();
  private asking = new Map<string, Promise<HostHealth>>();
  /* rooms sent to each box since its last answer */
  private sent = new Map<string, number>();
  constructor(
    private fetcher: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i),
    private now: () => number = Date.now,
    private onHealth?: (h: HostHealth) => void,
  ) {}

  /* the box's answer, asked again once it's older than `fresh` ms */
  /* (timeout: how long this ask may take to answer; a first read of a far server's front, a cold TLS handshake from
     World's place, can take longer than HEALTH_TIMEOUT_MS: worker.ts rustHealthFor) */
  check(url: string, region: string, fresh = HEALTH_FRESH_MS, timeout = HEALTH_TIMEOUT_MS): Promise<HostHealth> {
    const have = this.health.get(url);
    if (have && this.now() - have.at < fresh) return Promise.resolve(have);
    let p = this.asking.get(url);
    if (p) return p;
    p = this.ask(url, region, timeout).finally(() => this.asking.delete(url));
    this.asking.set(url, p);
    return p;
  }

  private async ask(url: string, region: string, timeout = HEALTH_TIMEOUT_MS): Promise<HostHealth> {
    const at = this.now();
    const was = this.health.get(url);
    let h: HostHealth;
    try {
      const r = await this.fetcher(`${httpOf(url)}/healthz`, { signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json' } });
      const b = (await r.json().catch(() => null)) as Record<string, unknown> | null;
      if (!b || typeof b !== 'object') throw new Error(`answered ${r.status}`);
      const port = num(b.port, 65535);
      h = {
        url, at, got: this.now(), ok: true,
        id: typeof b.id === 'string' && /^[a-z0-9-]{1,16}$/.test(b.id) ? b.id : was?.id ?? urlId(url),
        ...(typeof b.id === 'string' && /^[a-z0-9-]{1,16}$/.test(b.id) ? { idSaid: true as const } : {}),
        region: typeof b.region === 'string' && /^[a-z]{2,8}$/.test(b.region) ? b.region : region,
        port: port ? Math.round(port) : null,
        rooms: num(b.rooms, 1e4) ?? 0, players: num(b.players, 1e5) ?? 0, max: num(b.max, 1e4),
        full: b.full === true, draining: b.draining === true || r.status === 503,
        proto: num(b.proto, 1e6), build: typeof b.build === 'string' ? b.build.slice(0, 40) : null,
        cpu: num(b.cpu, 1e5), load: num(b.load, 1e4), cores: num(b.cores, 1024), mem: num(b.mem, 1e6), memTotal: num(b.memTotal, 1e7), up: num(b.up, 1e9),
        tickP99: num(b.tickP99, 6e4), tickMax: num(b.tickMax, 6e4),
        ...(totalsOf(b.totals) ? { totals: totalsOf(b.totals)! } : {}),
        ...(num(b.cpuMachine, 100) !== null ? { cpuMachine: num(b.cpuMachine, 100)! } : {}),
        runsOn: typeof b.runsOn === 'string' && /^[a-z]{1,12}$/.test(b.runsOn) ? b.runsOn : null,
        /* (the line a Rust process plays: its TB_QUEUE, rustRooms.ts rustProcWhy) */
        ...(typeof b.line === 'string' && /^[a-z0-9]{1,12}$/.test(b.line) ? { line: b.line } : {}),
        ...(Array.isArray(b.feats) ? { feats: b.feats.filter((f): f is string => typeof f === 'string' && /^[a-z0-9-]{1,40}$/.test(f)).slice(0, 400) } : {}),
        ...(num(b.tickRoomsFree, 1000) !== null ? { tickRoomsFree: num(b.tickRoomsFree, 1000)! } : {}),
        ...(directHealthOf(b.tls) ? { tls: directHealthOf(b.tls)! } : {}),
        ...(typeof b.boot === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(b.boot) ? { boot: b.boot } : {}),
        /* (the event loop, steal, memory, sockets, refused joins, restarts: shared/ops.ts hostHealthMore) */
        ...hostHealthMore(b),
      };
    } catch (e) {
      const msg = e instanceof Error ? (e.name === 'TimeoutError' || e.name === 'AbortError' ? `no answer in ${timeout / 1000} s` : e.message) : String(e);
      h = { ...(was ?? { id: urlId(url), region, port: null, rooms: 0, players: 0, max: null, full: false, draining: false, proto: null, build: null, cpu: null, load: null, cores: null, mem: null, memTotal: null, up: null, tickP99: null, tickMax: null, runsOn: null }), url, at, got: undefined, ok: false, err: msg.slice(0, 120) };
    }
    this.health.set(url, h);
    if (h.ok) this.good.set(url, h);
    this.sent.delete(url);
    this.onHealth?.(h);
    return h;
  }

  /* the read of this box out now, if any (worker.ts rustHold: a placement held until it lands, placeFresh.ts
     PLACE_HOLD_MS) */
  pending(url: string): Promise<HostHealth> | undefined {
    return this.asking.get(url);
  }
  /* the box's last answer that came back, however old (undefined: it never answered since World started) */
  lastGood(url: string): HostHealth | undefined {
    return this.good.get(url);
  }

  checkAll(regions: Record<string, string[]>, fresh = HEALTH_FRESH_MS) {
    return Promise.all(Object.entries(regions).flatMap(([region, urls]) => urls.map((u) => this.check(u, region, fresh))));
  }

  /* the box for a new room in a region, or why none */
  /* (share: how much of a box's limit this room may fill it to, roomPlace.ts placeShare: 1, or less for mini-games) */
  /* (keep: rooms left free for public games, roomPlace.ts placeKeep: a custom game fits only below limit - keep) */
  async pick(urls: string[], region: string, proto: number, share = 1, keep = 0): Promise<{ host: HostHealth; at: string } | { why: string; rustOnly?: true }> {
    const all = await Promise.all(urls.map((u) => this.check(u, region)));
    return this.choose(all, proto, share, keep);
  }
  /* the same from the last answers only, without asking (World's synchronous paths: merges, the waiting line) */
  /* (answers up to NOW_FRESH_MS old: World asks every 10 s while busy, so a quiet minute doesn't send these to Cloud) */
  pickNow(urls: string[], proto: number, share = 1): { host: HostHealth; at: string } | { why: string; rustOnly?: true } {
    const all = urls.map((u) => this.health.get(u)).filter((h): h is HostHealth => !!h && this.now() - h.at < NOW_FRESH_MS);
    return all.length ? this.choose(all, proto, share) : { why: 'no recent answer' };
  }
  private choose(all: HostHealth[], proto: number, share = 1, keep = 0): { host: HostHealth; at: string } | { why: string; rustOnly?: true } {
    const answered = all.filter((h) => h.ok && h.runsOn !== 'rust');
    if (!answered.length && all.some((h) => h.ok && h.runsOn === 'rust')) return { why: all.map((h) => `${h.id}: ${h.ok && h.runsOn === 'rust' ? 'Rust rooms only (Node off)' : h.err ?? 'down'}`).join('; '), rustOnly: true };
    if (!answered.length) return { why: all.map((h) => `${h.id}: ${h.err ?? 'down'}`).join('; ') || 'no boxes' };
    const fits = answered.filter((h) => !h.full && !h.draining && h.port && h.proto === proto && (h.max === null || h.rooms + (this.sent.get(h.url) ?? 0) < Math.max(1, Math.floor(h.max * share)) - keep));
    if (!fits.length) {
      const why = answered.map((h) => `${h.id}: ${h.proto !== proto ? `protocol ${h.proto ?? '?'}, not ${proto}` : h.draining ? 'finishing its games' : (share < 1 || keep > 0) && !h.full ? 'no spare room' : 'full'}`);
      return { why: why.join('; ') };
    }
    const load = (h: HostHealth) => h.rooms + (this.sent.get(h.url) ?? 0);
    const best = fits.reduce((a, b) => (load(b) < load(a) ? b : a));
    this.sent.set(best.url, (this.sent.get(best.url) ?? 0) + 1);
    return { host: best, at: `${best.url}/p/${best.port}` };
  }

  /* a room's address on the box it reports from (its id) and the process it runs in (its port) */
  roomUrl(id: string | undefined, port: number | undefined, urls: string[] = []): string | null {
    if (!id || !port) return null;
    for (const h of this.health.values()) if (h.id === id) return `${h.url}/p/${port}`;
    /* (before its first answer, as after World restarts: the configured address whose name is the box's id) */
    for (const u of urls) if (urlId(u) === id) return `${u}/p/${port}`;
    return null;
  }
  /* whether that box answered when last asked (a room on a box that stopped answering isn't offered to Quick Play) */
  up(id: string): boolean | null {
    for (const h of this.health.values()) if (h.id === id) return h.ok;
    return null;
  }
  list(): HostHealth[] {
    return [...this.health.values()];
  }
  /* the answer for that address (as list().find by url, without copying the list: World reads one a room) */
  get(url: string): HostHealth | undefined {
    return this.health.get(url);
  }
  /* each region's boxes from their last answers, for players (shared/hostsView.ts, GET /api/hosts): rooms and limit
     summed over the boxes that answered within `fresh` ms; up when one did; full when every one of those is full */
  regionViews(regions: Record<string, string[]>, fresh = 60_000): HostRegionView[] {
    return Object.entries(regions).map(([region, urls]) => {
      const live = urls.map((u) => this.health.get(u)).filter((h): h is HostHealth => !!h && h.ok && this.now() - h.at < fresh);
      const limits = live.map((h) => h.max);
      return {
        region,
        rooms: live.reduce((t, h) => t + h.rooms, 0),
        limit: live.length && limits.every((m) => m !== null) ? (limits as number[]).reduce((t, m) => t + m, 0) : null,
        up: live.length > 0,
        full: live.length > 0 && live.every((h) => h.full || h.draining || (h.max !== null && h.rooms >= h.max)),
      };
    });
  }
}
