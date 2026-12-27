/* Backup rooms on the Rust room in Cloudflare Containers: one container per place
   (roomContainerPlaces.ts), running the tb-rooms image (deploy/containers/Dockerfile: a tb-rooms process per line the
   image carries, ports as rustBackup.ts BACKUP_LINE_PORT, and tb-rooms' own local proxy to World and the bot brain),
   behind its Durable Object (RoomHostContainer). World places a room there (worker.ts placeRoom) and answers its address
   as /rc/<place>/p/<port>; the Worker sends the page there with a ticket (hostTicket.ts) on the site's own domain, and
   this object passes the socket to the container's port. A sleeping place starts on the first join (the page waits:
   "Starting a Backup Server", game/joinWait.tsx); one that can't start sends the page back to the TypeScript Backup room
   (client.ts gotoHost's cf=1, cfrc=1).
   Variables (all optional; RUST_BACKUP unset is off, the default):
     RUST_BACKUP        the places on: "us-west" or "us-west,europe,oceania"
     RUST_BACKUP_SIZE   basic by default; one size for all ("standard-1") and/or per place ("basic,europe=standard-1");
                        lite, basic, standard-1..4, or vcpu/MiB/MB
     RUST_BACKUP_WARM   places kept running when idle: none by default
     RUST_BACKUP_SITE   where the container's processes call World and the bot brain (its tls-proxy's upstream); unset:
                        the site the first join came to, else https://tagballs.example; a local run: http://host.docker.internal:<port>
   Needs the ROOM_CONTAINER binding, the containers block and its migration in wrangler.jsonc, and ROOM_HOST_KEY. */
import { DurableObject } from 'cloudflare:workers';
import { readTicket } from './hostTicket';
import { PLACE, isId, isWarm, roomContainers, sizeFor, type ContainerId } from './roomContainerPlaces';
import { BACKUP_LINE_PORT, backupHostId, backupLineOfPort, backupLines } from './rustBackup';

export interface ContainerEnv {
  ROOM_CONTAINER?: DurableObjectNamespace;
  RUST_BACKUP?: string;
  ROOM_HOST_KEY?: string;
  RUST_BACKUP_SIZE?: string;
  RUST_BACKUP_WARM?: string;
  RUST_BACKUP_SITE?: string;
  WORLD?: DurableObjectNamespace;
}

const isOn = (env: ContainerEnv, id: ContainerId) => roomContainers(env.RUST_BACKUP)[PLACE[id].region] === id;
const stubOf = (env: ContainerEnv, id: ContainerId) => env.ROOM_CONTAINER!.get(env.ROOM_CONTAINER!.idFromName(id), { locationHint: PLACE[id].hint });
const DEFAULT_SITE = 'https://tagballs.example';

export function containerFetch(env: ContainerEnv, url: string, init: RequestInit = {}): Promise<Response> {
  const m = /^\/rc\/([a-z-]{2,12})(\/.*)$/.exec(url);
  if (!m) return fetch(url, init);
  if (!env.ROOM_CONTAINER || !isId(m[1])) return Promise.reject(new Error('no such Backup place'));
  const h = new Headers(init.headers);
  h.set('x-rc-id', m[1]);
  return stubOf(env, m[1]).fetch(`https://rc${url}`, { ...init, headers: h });
}

export async function containerRoute(req: Request, env: ContainerEnv, url: URL, refuse: (msg: string) => Response): Promise<Response | null> {
  const m = /^\/rc\/([a-z-]{2,12})(?:\/p\/(\d{4,5}))?\/(ws|healthz)$/.exec(url.pathname);
  if (!m) return null;
  const id = m[1];
  const port = m[2] ? Number(m[2]) : null;
  if (!env.ROOM_CONTAINER || !env.ROOM_HOST_KEY || !isId(id) || !isOn(env, id) || (port !== null && !backupLineOfPort(port))) return new Response('Not found.', { status: 404 });
  if (m[3] === 'ws') {
    if (port === null) return new Response('Not found.', { status: 404 });
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket.', { status: 426 });
    const t = await readTicket(env.ROOM_HOST_KEY, url.searchParams.get('t'), Date.now());
    if (!t || roomContainers(env.RUST_BACKUP)[t.region] !== id) return refuse('That join has run out. Try again.');
  }
  const h = new Headers(req.headers);
  h.delete('cookie');
  /* (tb-rooms reads the player's address from here, TRUST_PROXY: only this object can reach it) */
  h.set('x-forwarded-for', req.headers.get('cf-connecting-ip') ?? '');
  h.set('x-rc-id', id);
  h.set('x-rc-site', url.origin);
  return stubOf(env, id).fetch(new Request(req, { headers: h }));
}

/* the container stops itself when its processes have had no room this long (its own alarm, not the object's
   inactivity: World's health reads and the processes' own calls may keep the object busy) */
const IDLE_MS = 10 * 60_000;
/* the object's alarm while its container runs (or the place is warm) */
const TICK_MS = 60_000;
/* after a failed start, World's wakes wait this long before the next try (its joins go to the TypeScript Backup) */
const FAIL_MS = 60_000;
/* a container on an older image moves to the new one at a join when it has nobody playing, or after this long */
const STALE_MS = 30 * 60_000;
/* how long a join waits for its line's process to answer after a start (a start answers in 1 to 3 s by Cloudflare's
   docs; the page shows "Starting a Backup Server" meanwhile and goes to the TypeScript Backup room past it) */
const READY_MS = 20_000;
/* the line whose process says the place is up */
const MAIN_PORT = BACKUP_LINE_PORT.ctf;
/* a start has settled after this long; a port with no process then is taken as a line the image doesn't carry for
   ABSENT_MS */
const SETTLED_MS = 20_000;
const ABSENT_MS = 5 * 60_000;

type Health = { ok?: boolean; rooms?: number; players?: number; draining?: boolean };
/* the lines' ports a place offers (RUST_LINES with a port: rustBackup.ts backupLines) */
const linePorts = () => Object.fromEntries(backupLines().map((l) => [l, BACKUP_LINE_PORT[l]]));

export class RoomHostContainer extends DurableObject<ContainerEnv> {
  private starting: Promise<void> | undefined;
  private staleSince = 0;
  private failAt = 0;
  private failMsg = '';
  private id: ContainerId | null = null;
  private site = '';
  private busyAt = 0;
  private watching = false;
  private startedAt = 0;
  /* ports with no process after the start settled (a line this image doesn't carry), asked again after ABSENT_MS: not
     dialled meanwhile, so World's reads and the alarm cost no connection and log nothing */
  private absent = new Map<number, number>();

  override async fetch(req: Request): Promise<Response> {
    const c = this.ctx.container;
    if (!c) return new Response('No container.', { status: 500 });
    const url = new URL(req.url);
    const id = req.headers.get('x-rc-id');
    if (!isId(id)) return new Response('Not found.', { status: 404 });
    await this.remember(id, req.headers.get('x-rc-site') ?? '');
    const path = url.pathname.slice(`/rc/${id}`.length);
    this.watch();
    /* World: wake it (unless it failed in the last minute) and say how it is */
    if (path === '/status') return Response.json(await this.status());
    if (path === '/healthz') return Response.json(await this.summary());
    const m = /^\/p\/(\d{4,5})(\/.*)$/.exec(path);
    const port = m ? Number(m[1]) : 0;
    if (!m || !backupLineOfPort(port)) return new Response('Not found.', { status: 404 });
    const rest = m[2];
    if (rest === '/healthz' && c.running && this.isAbsent(port)) return new Response(`${backupHostId(id)} has no process on ${port}`, { status: 503, headers: { 'content-type': 'text/plain' } });
    /* (asleep: plain words, never a health answer, so World keeps the process's last real one: hostPick.ts) */
    if (rest === '/healthz' && !c.running) {
      if (isWarm(this.env.RUST_BACKUP_WARM, id)) void this.boot().catch(() => {});
      return new Response(`${backupHostId(id)} ${this.failing() ? 'failing' : this.starting ? 'starting' : 'sleeping'}`, { status: 503, headers: { 'content-type': 'text/plain' } });
    }
    if (rest === '/ws') {
      await this.freshen();
      try {
        await this.boot();
        await this.ready(port, READY_MS);
      } catch {
        return new Response('The Backup Server could not start. Try again.', { status: 503 });
      }
      this.busyAt = Date.now();
    } else if (!c.running) return new Response('Asleep.', { status: 503 });
    const fwd = new Request(new URL(rest + url.search, 'http://container'), req);
    fwd.headers.delete('host');
    if (rest !== '/healthz') return c.getTcpPort(port).fetch(fwd);
    return c.getTcpPort(port).fetch(fwd).catch(() => {
      this.noProcess(port);
      return new Response(`${backupHostId(id)} has no answer on ${port}`, { status: 503, headers: { 'content-type': 'text/plain' } });
    });
  }

  private isAbsent(port: number) {
    const at = this.absent.get(port);
    if (at === undefined) return false;
    if (Date.now() - at < ABSENT_MS) return true;
    this.absent.delete(port);
    return false;
  }
  private noProcess(port: number) {
    if (port !== MAIN_PORT && this.startedAt && Date.now() - this.startedAt > SETTLED_MS) this.absent.set(port, Date.now());
  }

  /* the place and the site its processes call, kept for the alarm */
  private async remember(id: ContainerId, site: string) {
    if (id === this.id && (!site || site === this.site)) return;
    this.id = id;
    if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(site)) this.site = site;
    await this.ctx.storage.put({ id, site: this.site });
  }

  /* the alarm runs while the container does (or the place is warm); after a restart of this object, the container's
     end is watched again */
  private watch() {
    const c = this.ctx.container!;
    /* (a container already running when this object started: long settled) */
    if (c.running && !this.startedAt && !this.starting) this.startedAt = Date.now() - SETTLED_MS - 1;
    if (c.running && !this.watching) {
      this.watching = true;
      void c.monitor().then(
        () => ((this.watching = false), this.report('sleeping')),
        (e: { exitCode?: number }) => ((this.watching = false), this.fail(`stopped, exit ${e?.exitCode ?? String(e)}`)),
      );
    }
    void this.ctx.storage.getAlarm().then((a) => (a === null && (c.running || (this.id && isWarm(this.env.RUST_BACKUP_WARM, this.id))) ? this.ctx.storage.setAlarm(Date.now() + TICK_MS) : undefined)).catch(() => {});
  }

  override async alarm() {
    this.id ??= ((await this.ctx.storage.get<string>('id')) ?? null) as ContainerId | null;
    this.site ||= (await this.ctx.storage.get<string>('site')) ?? '';
    const c = this.ctx.container!;
    const id = this.id;
    if (!isId(id)) return;
    const warm = isOn(this.env, id) && isWarm(this.env.RUST_BACKUP_WARM, id);
    if (c.running) {
      this.watch();
      /* (the setting turned off: its processes finish their games, then it stops) */
      if (!isOn(this.env, id)) c.signal(15);
      else if (!warm) {
        const rooms = await this.rooms();
        const now = Date.now();
        if (rooms === null || rooms > 0 || !this.busyAt) this.busyAt = now;
        else if (now - this.busyAt >= IDLE_MS) {
          /* (no room for IDLE_MS: each process exits at once with none, so the container stops and costs nothing) */
          c.signal(15);
          this.busyAt = 0;
        }
      }
    } else if (warm) await this.boot().catch(() => {});
    if (c.running || warm) await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }

  private failing = () => Date.now() - this.failAt < FAIL_MS;

  private health(port: number, ms = 1000): Promise<Health | null> {
    if (this.isAbsent(port)) return Promise.resolve(null);
    return this.ctx.container!.getTcpPort(port).fetch('http://container/healthz', { signal: AbortSignal.timeout(ms) })
      .then((r) => (r.status < 500 || r.status === 503 ? (r.json() as Promise<Health>) : null))
      .catch(() => (this.noProcess(port), null));
  }
  /* rooms across the lines' processes (null: none answered) */
  private async rooms(): Promise<number | null> {
    const hs = await Promise.all(Object.values(linePorts()).map((p) => this.health(p)));
    const got = hs.filter((h): h is Health => !!h);
    return got.length ? got.reduce((t, h) => t + (h.rooms ?? 0) + (h.players ?? 0), 0) : null;
  }
  /* this line's process answers (after a start, the image may not carry this line: then it never does) */
  private async ready(port: number, ms: number) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const h = await this.health(port);
      if (h?.ok) return;
      if (!this.ctx.container!.running) break;
      await scheduler.wait(150);
    }
    throw new Error(`port ${port} did not answer`);
  }

  private async summary() {
    const c = this.ctx.container!;
    const id = this.id!;
    const state = c.running ? (this.starting ? 'starting' : 'up') : this.failing() ? 'failing' : 'sleeping';
    const lines: Record<string, Health | null> = {};
    if (c.running) await Promise.all(Object.entries(linePorts()).map(async ([l, p]) => (lines[l] = await this.health(p))));
    return { ok: c.running, id, host: backupHostId(id), region: PLACE[id].region, state, ...(c.running ? { lines } : {}), ...(this.failing() ? { msg: this.failMsg } : {}) };
  }

  /* World's wake before placing a room on a cold place: up, or starting (woken now) / failing */
  private async status() {
    const c = this.ctx.container!;
    if (c.running && !this.starting) {
      const h = await this.health(MAIN_PORT);
      if (h?.ok) return { state: 'up' };
    }
    if (this.failing()) return { state: 'failing', msg: this.failMsg };
    const was = c.running || this.starting ? 'starting' : 'sleeping';
    void this.boot().catch(() => {});
    return { state: was };
  }

  private boot(): Promise<void> {
    this.starting ??= this.start().finally(() => (this.starting = undefined));
    return this.starting;
  }

  private async start() {
    const c = this.ctx.container!;
    const id = this.id!;
    const fresh = !c.running;
    if (fresh) {
      if (this.failing()) throw new Error(this.failMsg);
      try {
        c.start({
          image: c.images.rooms,
          instance: sizeFor(this.env.RUST_BACKUP_SIZE, id) as ContainerStartupOptions['instance'],
          enableInternet: true,
          env: { ROOM_HOST_KEY: this.env.ROOM_HOST_KEY ?? '', REGION: PLACE[id].region, HOST_ID: backupHostId(id), SITE: this.env.RUST_BACKUP_SITE || this.site || DEFAULT_SITE },
          labels: { id },
        });
      } catch (e) {
        this.fail(`start: ${String(e)}`);
        throw e;
      }
      this.busyAt = Date.now();
      this.startedAt = Date.now();
      this.absent.clear();
      this.report('starting');
      this.watching = false;
      this.watch();
    }
    await c.setInactivityTimeout(IDLE_MS);
    for (let i = 0; i < 150; i++) {
      const h = await this.health(MAIN_PORT);
      if (h?.ok) {
        if (fresh) this.report('up');
        this.failAt = 0;
        return;
      }
      if (!c.running && i > 5) break;
      await scheduler.wait(200);
    }
    this.fail('no answer on /healthz');
    /* (a container that never answered isn't left running) */
    if (c.running) await c.destroy().catch(() => {});
    throw new Error('Backup place did not answer');
  }

  private fail(msg: string) {
    this.failAt = Date.now();
    this.failMsg = msg.slice(0, 200);
    console.error('backup place', this.id, msg);
    this.report('failing', this.failMsg);
  }

  private report(state: 'starting' | 'up' | 'sleeping' | 'failing', msg?: string) {
    const w = this.env.WORLD;
    if (!w || !this.id) return;
    const body = JSON.stringify({ id: this.id, region: PLACE[this.id].region, state, ...(msg ? { msg } : {}) });
    void w.get(w.idFromName('world'), { locationHint: 'wnam' }).fetch('https://world/__internal/ops-container', { method: 'POST', body, headers: { 'content-type': 'application/json' } }).catch(() => {});
  }

  /* after a deploy with a new image: restart onto it when nobody plays here, or once it has waited STALE_MS (its
     processes finish their games on SIGTERM; past 5 s the rest go back through Quick Play) */
  private async freshen() {
    const c = this.ctx.container!;
    if (!c.running || this.starting) return;
    const info = await c.inspect().catch(() => null);
    if (!info?.image || info.image === c.images.rooms) return void (this.staleSince = 0);
    const now = Date.now();
    this.staleSince ||= now;
    const n = await this.rooms();
    if ((n ?? 1) > 0 && now - this.staleSince < STALE_MS) return;
    c.signal(15);
    for (let i = 0; i < 50 && c.running; i++) await scheduler.wait(100);
    if (c.running) await c.destroy().catch(() => {});
    this.staleSince = 0;
  }
}
