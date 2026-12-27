import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer, request, type Server } from 'node:http';
import { connect } from 'node:net';
import { createSocket } from 'node:dgram';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { devConfigs, readConfig, workersOf } from './workers.mjs';
import { freePort } from './runTmp.mjs';
import { RUST_START_TRIES, firstErrorLine, startTimes, waitServing } from '../../tools/chain/startDiag';

interface RustDev {
  site: string;
  tbPort: number;
  /** every line's process in wnam: line -> port */
  tbPorts: Record<string, number>;
  /** every process: region, line, port */
  procs: { region: string; line: string; port: number }[];
  front: number;
  /** the address World hands pages for the rooms (roomsUrl, else ws://127.0.0.1:<front>) */
  roomsUrl: string;
  logs: { site: string; rooms: string };
  pids: number[];
  /** the dev seed path's key (POST <site>/api/__dev/sql with header x-dev-seed), '' when not asked for */
  seedKey: string;
  /** WebTransport's UDP port of every wnam line's process (line -> port), {} when off */
  wtPorts: Record<string, number>;
  /** a server's roll of the process on `port`: the same build on the pair's other port with
      the same settings and carry folder, up before the old one gets SIGTERM (`cut`: then SIGINT, its games closed now, as
      at the drain's limit). Also POST <front>/__dev/roll?port=<port>[&cut=1] from this machine */
  roll(port: number, o?: { cut?: boolean }): Promise<{ from: number; to: number }>;
  stop(): void;
}

interface RustDevOpts {
  root: string;
  out: string;
  bin: string;
  base: string;
  line?: string;
  /** one process per line, each on its own base (line -> base file); overrides line and base */
  lines?: Record<string, string>;
  /** regions besides wnam with Dedicated processes (the same lines), for e2es that play another region */
  regions?: string[];
  /** the site's port (kept for dev-rust.ts's PORT) */
  port?: number;
  /** fixed ports instead of free ones found now (the deploy chain hands out its own): site, front, tb-rooms (even), inspector */
  ports?: { site?: number; front?: number; tb?: number; inspector?: number };
  kinds?: string[];
  group?: 'own' | 'inherit';
  vars?: Record<string, string>;
  flags?: Record<string, unknown>;
  /** turn on the dev seed path with this key ('' or absent: off) */
  seedKey?: string;
  /** WebTransport on every tb-rooms process (default: flags.__TB_WT_ROOMS) */
  wt?: boolean;
  /** the site's static files from this folder (a built client, scripts/update-notice-e2e.mjs) instead of dist/client */
  assets?: string;
  /** how long to wait for the site, in seconds (default 180) */
  readyS?: number;
  /** the address pages reach this base's rooms on (tools/preview, a preview opened from another device on the private
      network: wss://<private host>:<its port>, TLS ended in front of this machine); absent: ws://127.0.0.1:<front>, as
      before. Set: World hands pages this address (RUST_ROOMS, ROOM_HOSTS); the front is the one port the site needs
      (every other request and socket goes to the site; /p/<port>/ only to this base's own processes); World's own calls
      to the address go to the front on this machine (dev-flags.mjs), so they never leave it */
  roomsUrl?: string;
}

type WorkerName = 'site' | 'game' | 'helpers' | 'forum';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/* a UDP port the system just handed out on 127.0.0.1 (bound and let go at once), none of `not` */
async function freeUdp(not: number[]): Promise<number> {
  for (let i = 0; ; i++) {
    const p = await new Promise<number>((res, rej) => {
      const s = createSocket('udp4');
      s.once('error', rej);
      s.bind(0, '127.0.0.1', () => { const n = s.address().port; s.close(() => res(n)); });
    });
    if (!not.includes(p) || i >= 20) return p;
  }
}
/* the base's WebTransport certificate and key (out/wt): ECDSA P-256 for 10 days, for 127.0.0.1 and localhost */
function wtCert(out: string): { cert: string; key: string } {
  const dir = join(out, 'wt');
  mkdirSync(dir, { recursive: true });
  const cert = join(dir, 'cert.pem'), key = join(dir, 'key.pem');
  execFileSync('openssl', ['req', '-new', '-x509', '-nodes', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-keyout', key, '-out', cert, '-days', '10', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  return { cert, key };
}

function devFront(port: number, sitePort: () => number, roll?: { fn?: (port: number, cut: boolean) => Promise<unknown> }, pass?: { own: (port: number) => boolean; tls?: number }): Promise<Server> {
  const target = (path: string) => {
    const m = /^\/p\/(\d+)(\/.*)?$/.exec(path);
    return m && pass && !pass.own(Number(m[1])) ? null : m;
  };
  /* (pass.tls: a direct join's socket, /ws?t=<ticket>: the owned process its ticket names (port), as [path, port, rest]) */
  const direct = (u: URL): RegExpExecArray | null => {
    if (!pass?.tls || u.pathname !== '/ws') return null;
    try {
      const j = JSON.parse(Buffer.from((u.searchParams.get('t') ?? '').split('.')[0], 'base64url').toString('utf8'));
      const p = j?.port ?? j?.proc?.port;
      return Number.isInteger(p) && pass.own(p) ? (Object.assign([`/p/${p}/ws`, String(p), '/ws'], { index: 0, input: '' }) as RegExpExecArray) : null;
    } catch {
      return null;
    }
  };
  /* (pass.tls: an owned process's /healthz as World reads it, with the direct TLS port this proxy stands for) */
  const tlsHealth = (body: Buffer): Buffer => {
    try {
      const b = JSON.parse(body.toString('utf8'));
      if (!b || typeof b !== 'object') return body;
      b.feats = [...(Array.isArray(b.feats) ? b.feats.filter((f: unknown) => f !== 'direct-tls') : []), 'direct-tls'];
      b.tls = { up: true, listening: true, refusing: false, port: pass!.tls, certDays: 60, handed: 0, retried: { timeout: 0, closed: 0 }, refused: {} };
      return Buffer.from(JSON.stringify(b));
    } catch {
      return body;
    }
  };
  const toSite = (path: string) => !!pass && !/^\/p\/\d+(\/|$)/.test(path) && path !== '/healthz' && path !== '/__dev/roll';
  /* (a staff account's room ticket in the hop URL is about 62 KB: room hosts take 1 MB of headers, roomHost.ts and tb-rooms' guard.rs) */
  const srv = createServer({ maxHeaderSize: 1 << 20 }, (req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    /* (an e2e's roll of a process, RustDev.roll: from this machine only) */
    if (!pass && u.pathname === '/__dev/roll' && req.method === 'POST' && roll?.fn && /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(req.socket.remoteAddress ?? '')) {
      req.resume();
      roll.fn(Number(u.searchParams.get('port')), u.searchParams.get('cut') === '1').then(
        (r) => res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify(r)),
        (e) => res.writeHead(409, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: String(e?.message ?? e) })),
      );
      return;
    }
    if (u.pathname.startsWith('/api/__host/')) {
      const up = request({ host: '127.0.0.1', port: sitePort(), path: u.pathname + u.search, method: req.method, headers: { ...req.headers, connection: 'close' } }, (r) => {
        const chunks: Buffer[] = [];
        r.on('data', (d: Buffer) => chunks.push(d));
        r.on('end', () => {
          const body = Buffer.concat(chunks);
          const h = { ...r.headers };
          delete h['transfer-encoding'];
          res.writeHead(r.statusCode ?? 502, { ...h, 'content-length': String(body.length), connection: 'close' });
          res.end(body);
        });
      });
      up.on('error', () => res.writeHead(502, { connection: 'close' }).end());
      req.pipe(up);
      return;
    }
    const m = target(u.pathname);
    if (!m && !toSite(u.pathname)) return void res.writeHead(404).end();
    const health = !!(m && pass?.tls && m[2] === '/healthz');
    const up = request({ host: '127.0.0.1', port: m ? Number(m[1]) : sitePort(), path: m ? (m[2] ?? '/') + u.search : req.url, method: req.method, headers: req.headers }, (r) => {
      if (!health || r.statusCode !== 200) {
        res.writeHead(r.statusCode ?? 502, r.headers);
        return void r.pipe(res);
      }
      const chunks: Buffer[] = [];
      r.on('data', (d: Buffer) => chunks.push(d));
      r.on('end', () => {
        const body = tlsHealth(Buffer.concat(chunks));
        const h = { ...r.headers };
        delete h['transfer-encoding'];
        res.writeHead(200, { ...h, 'content-length': String(body.length) });
        res.end(body);
      });
    });
    up.on('error', () => res.writeHead(502).end());
    req.pipe(up);
  });
  srv.on('upgrade', (req, sock, head) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const m = target(u.pathname) ?? direct(u);
    if (!m && !toSite(u.pathname)) return void sock.destroy();
    const up = connect(m ? Number(m[1]) : sitePort(), '127.0.0.1', () => {
      let h = '';
      for (let i = 0; i < req.rawHeaders.length; i += 2) if (!m || !/^x-forwarded-for$/i.test(req.rawHeaders[i])) h += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      if (m) h += `X-Forwarded-For: ${String(req.headers['cf-connecting-ip'] ?? '') || req.socket.remoteAddress || '127.0.0.1'}\r\n`;
      up.write(m ? `${req.method} ${m[2] ?? '/'}${u.search} HTTP/1.1\r\n${h}\r\n` : `${req.method} ${req.url} HTTP/1.1\r\n${h}\r\n`);
      if (head.length) up.write(head);
      up.pipe(sock);
      sock.pipe(up);
    });
    up.on('error', () => sock.destroy());
    sock.on('error', () => up.destroy());
    up.on('close', () => sock.destroy());
    sock.on('close', () => up.destroy());
  });
  return new Promise((r, j) => { srv.once('error', j); srv.listen(port, '127.0.0.1', () => r(srv)); });
}

/* the modules the Workers import that git doesn't hold: wrangler can't build without them, so say so now */
function missingModules(root: string): string[] {
  const need: string[] = [];
  for (const [f, how] of [['src/server/room_rs.wasm', 'node scripts/room-wasm.mjs ensure'], ['src/server/brain_rs.wasm', 'node scripts/brain-rs-wasm.mjs ensure']]) {
    if (!existsSync(join(root, f))) need.push(`${f} (${how})`);
  }
  return need;
}

/* the first error wrangler printed (its build's "✘ [ERROR] ..." line), '' when none */
function wranglerError(log: string): string {
  // eslint-disable-next-line no-control-regex
  const lines = log.replace(/\x1b\[[0-9;]*m/g, '').split('\n');
  const i = lines.findIndex((l) => /✘ \[ERROR\]|^\s*\[ERROR\]|Build failed/.test(l));
  return i < 0 ? '' : lines.slice(i, i + 3).map((l) => l.trim()).filter(Boolean).join(' ').slice(0, 300);
}

/* out/cfg/dev-entry-<worker>.mjs: dev-flags.mjs first (globalThis switches before any Worker module evaluates), then
   the real entry's exports; the site's World wrapped with the seed path when asked. Returns the entry paths by Worker.
   `fetchMap` (RustDevOpts.roomsUrl): a Worker's fetch of an address starting with a key goes to its value instead (the
   address pages reach the rooms on, to the front on this machine); none: dev-flags.mjs exactly as before. */
function devEntries(root: string, cfgDir: string, o: { flags: Record<string, unknown>; seed: boolean; fetchMap?: Record<string, string> }): Record<string, string> {
  const flags = join(cfgDir, 'dev-flags.mjs');
  /* (__TB_CLOCK_AHEAD_MS: the Workers' clock that far ahead, Date.now() and new Date(), as scripts/lib/clockAhead.mjs does
     for the Node server; the site's answers carry it in their Date header. __TB_DEV_CLOCK: a clock that can move, POST
     /api/__dev/clock (scripts/lib/devWorld.ts), so the Date reads the offset each time) */
  const ahead = Number(o.flags.__TB_CLOCK_AHEAD_MS ?? 0) || 0;
  const movable = !!o.flags.__TB_DEV_CLOCK;
  const clock = ahead || movable ? `const Real = Date; globalThis.__TB_CLOCK_AHEAD_MS = ${ahead}; const now = () => Real.now() + (Number(globalThis.__TB_CLOCK_AHEAD_MS) || 0);\nglobalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };\n` : '';
  writeFileSync(flags, `/* generated by scripts/lib/rustDev.ts: dev-only switches, set before any Worker module runs */\n${clock}${Object.entries(o.flags).map(([k, v]) => `globalThis[${JSON.stringify(k)}] = ${JSON.stringify(v)};`).join('\n')}\n${fetchMapJs(o.fetchMap)}`);
  const out: Record<string, string> = {};
  for (const w of workersOf(root) as WorkerName[]) {
    const main = resolve(root, (readConfig(root, w) as { main: string }).main);
    const lines = [`import ${JSON.stringify(flags)};`, `export * from ${JSON.stringify(main)};`];
    if (o.seed) {
      /* (every Durable Object class this Worker defines, wrapped with the seed path: World, the League, Chat, ...;
         containers keep their own fetch) */
      const own = ((readConfig(root, w) as { durable_objects?: { bindings?: { class_name: string; script_name?: string }[] } }).durable_objects?.bindings ?? [])
        .filter((b) => !b.script_name && !/Container$/.test(b.class_name)).map((b) => b.class_name);
      const classes = [...new Set(own)];
      const dw = join(root, 'scripts/lib/devWorld.ts');
      lines.push(`import * as real from ${JSON.stringify(main)};`, `import { devObject, devFetch } from ${JSON.stringify(dw)};`);
      for (const k of classes) lines.push(`export const ${k} = devObject(real.${k});`);
      lines.push(w === 'site' ? `export default devFetch(real.default, ${ahead || movable ? 1 : 0});` : 'export default real.default;');
    } else if (w === 'site' && (ahead || movable)) {
      lines.push(`import * as real from ${JSON.stringify(main)};`, `import { datedFetch } from ${JSON.stringify(join(root, 'scripts/lib/devWorld.ts'))};`, 'export default datedFetch(real.default);');
    } else lines.push(`export { default } from ${JSON.stringify(main)};`);
    out[w] = join(cfgDir, `dev-entry-${w}.mjs`);
    writeFileSync(out[w], `/* generated by scripts/lib/rustDev.ts (dev only) */\n${lines.join('\n')}\n`);
  }
  return out;
}

/* dev-flags.mjs's fetch map (devEntries `fetchMap`): '' when none */
function fetchMapJs(map: Record<string, string> | undefined): string {
  if (!map || !Object.keys(map).length) return '';
  return `/* (World's own calls to the address pages reach the rooms on: to the front on this machine, never out) */
const __tbMap = Object.entries(${JSON.stringify(map)});
const __tbFetch = globalThis.fetch;
globalThis.fetch = function fetch(input, init) {
  const u = typeof input === 'string' ? input : input instanceof URL ? input.href : String(input?.url ?? '');
  for (const [a, b] of __tbMap) {
    if (u === a || u.startsWith(a + '/') || u.startsWith(a + '?')) {
      const to = b + u.slice(a.length);
      return __tbFetch.call(globalThis, typeof input === 'string' || input instanceof URL ? to : new Request(to, input), init);
    }
  }
  return __tbFetch.call(globalThis, input, init);
};
`;
}

/** the dev configs wrangler dev runs (out/cfg): each Worker's own with `vars` (and the seed key) added and its main the
    generated entry (dev-flags first; with a seed key, every Durable Object class wrapped). Returns the paths by Worker */
function writeDevConfigs(root: string, cfgDirIn: string, o: { vars?: Record<string, string>; flags?: Record<string, unknown>; seedKey?: string; assets?: string; fetchMap?: Record<string, string> }): Record<string, string> {
  /* (absolute: wrangler reads a config's main relative to the config's own folder) */
  const cfgDir = resolve(cfgDirIn);
  const extra = { ...(o.vars ?? {}), ...(o.seedKey ? { TB_DEV_SEED_KEY: o.seedKey } : {}) };
  const all = Object.fromEntries((workersOf(root) as WorkerName[]).map((w) => [w, { ...extra, ...(w === 'site' ? { RUST_BACKUP: '' } : {}) }]));
  const cfgs = devConfigs(root, cfgDir, { vars: all }) as Record<string, string>;
  const entries = devEntries(root, cfgDir, { flags: o.flags ?? {}, seed: !!o.seedKey, fetchMap: o.fetchMap });
  for (const [w, f] of Object.entries(cfgs)) {
    const cfg = JSON.parse(readFileSync(f, 'utf8'));
    cfg.main = entries[w];
    if (o.assets && cfg.assets) cfg.assets.directory = resolve(o.assets);
    writeFileSync(f, JSON.stringify(cfg, null, 2));
  }
  return cfgs;
}

export async function startRustDev(o0: RustDevOpts): Promise<RustDev> {
  const o = { ...o0, out: resolve(o0.out) };
  const missing = missingModules(o.root);
  if (missing.length) throw new Error(`the Workers can't build without ${missing.join(', ')}`);
  mkdirSync(o.out, { recursive: true });
  const detached = o.group !== 'inherit';
  const key = randomBytes(32).toString('hex');
  const seedKey = o.seedKey ?? '';
  const sitePort = o.ports?.site ?? o.port ?? (await freePort());
  const site = `http://127.0.0.1:${sitePort}`;
  const frontPort = o.ports?.front ?? (await freePort());
  /* (the rooms' address World hands pages: roomsUrl, else this machine's front as before) */
  if (o.roomsUrl !== undefined && !/^wss?:\/\/[a-z0-9.-]+(:\d+)?$/.test(o.roomsUrl)) throw new Error(`roomsUrl: ws(s)://<lowercase host>[:port], got ${o.roomsUrl}`);
  const roomsUrl = o.roomsUrl ?? `ws://127.0.0.1:${frontPort}`;
  const rollHook: { fn?: (port: number, cut: boolean) => Promise<unknown> } = {};
  /* (with roomsUrl: /p/<port>/ only to this base's processes, each pair's both ports for a roll) */
  /* (a wss roomsUrl: the proxy that ends TLS in front of this machine stands for the processes' own TLS port, devFront pass.tls) */
  const tlsPort = o.roomsUrl?.startsWith('wss://') ? Number(/:(\d+)$/.exec(o.roomsUrl)?.[1] ?? 443) : undefined;
  const fr = await devFront(frontPort, () => sitePort, rollHook, o.roomsUrl ? { own: (p) => procs.some((x) => (x.port & ~1) === (p & ~1)), tls: tlsPort } : undefined);
  /* (ports World's RUST_ROOMS reader takes for a Node box's and drops: src/server/rustRooms.ts nodePort; rustRoomsLost
     below checks the list with that reader itself) */
  const nodePort = (p: number) => p === 8790 || p === 8791 || (p >= 9790 && p <= 9805);
  const lineBases: [string, string][] = o.lines ? Object.entries(o.lines) : [[o.line ?? 'ctf', o.base]];
  /* (other regions, `regions`: the same lines there, each its own process with that REGION, on free ports: tb-rooms
     takes only its own region's tickets, as a server) */
  const regions = ['wnam', ...(o.regions ?? []).filter((r) => r !== 'wnam')];
  const procs: { region: string; line: string; base: string; port: number; wt: number; env?: Record<string, string | undefined>; kid?: ChildProcess }[] = [];
  const wtOn = o.wt ?? !!o.flags?.__TB_WT_ROOMS;
  const wtFiles = wtOn ? wtCert(o.out) : null;
  for (const region of regions) {
    for (const [i, [line, base]] of lineBases.entries()) {
      let p = region === 'wnam' && o.ports?.tb ? o.ports.tb + 2 * i : 0;
      for (let j = 0; j < 20 && (!p || nodePort(p) || [sitePort, frontPort, ...procs.map((x) => x.port)].includes(p)); j++) {
        p = await freePort();
        if (p % 2) p = p < 65000 ? p + 1 : p - 1;
      }
      procs.push({ region, line, base, port: p, wt: wtOn ? await freeUdp(procs.map((x) => x.wt)) : 0 });
    }
  }
  const kinds = o.kinds ?? ['public', 'merge', 'ranked', 'group', 'custom', 'cup', 'scrim', 'hang', 'sandbox', 'group-lobby', 'playtest', 'endless', 'challenge'];
  /* each region's HOST_ID, and its procs' id in RUST_ROOMS: they share one url (the front), so World can't take the id
     from the url's host as on a server; without it a room another region's process reports is no process World knows
     (rustRooms.ts rustProcOf), so Quick Play never joins it (rustOpen) */
  const hostOf = (region: string) => (region === 'wnam' ? '127' : `127-${region}`);
  const rustRoomsOf = () => ({
    regions: Object.fromEntries(regions.map((region) => [region, {
      procs: procs.filter((x) => x.region === region).map((x) => ({ url: roomsUrl, id: hostOf(region), ports: [x.port], line: x.line })),
      share: Object.fromEntries(lineBases.map(([line]) => [line, 100])),
    }])),
    kinds,
  });
  const logs = { site: join(o.out, 'site.log'), rooms: join(o.out, 'tb-rooms.log') };
  const kids: ChildProcess[] = [];
  const stop = () => {
    for (const k of kids) {
      if (k.pid && k.exitCode === null && k.signalCode === null) {
        if (detached) { try { process.kill(-k.pid, 'SIGKILL'); } catch { k.kill('SIGKILL'); } } else k.kill('SIGKILL');
      }
    }
    fr.close();
  };
  try {
    mkdirSync(join(o.root, 'dist/client'), { recursive: true });
    if (!existsSync(join(o.root, 'dist/client/index.html'))) writeFileSync(join(o.root, 'dist/client/index.html'), '<!doctype html><title>t</title>');
    /* (every line's process up and its port bound before the Worker's ports are picked, so none can be the same) */
    /* (a port found free a moment ago can be taken before tb-rooms binds it: then that process starts again on another
       free port, at most 3 tries; RUST_ROOMS is written after, from the ports that served) */
    const t0 = Date.now();
    const served = new Map<string, { tag: string; ms: number | null; exited?: number | string | null }>(procs.map((x) => [`${x.region} ${x.line}`, { tag: `${x.region} ${x.line}`, ms: null }]));
    const states = () => startTimes([...served.values()], Date.now() - t0);
    await Promise.all(procs.map(async (pr) => {
      const { region, line, base } = pr;
      for (let attempt = 0; ; attempt++) {
      const port = pr.port;
      const host = hostOf(region);
      /* (WebTransport: this process's own UDP port, the base's certificate, its hash offered; off: no certificate, so
         nothing listens whatever the caller's environment holds) */
      const wtEnv = wtFiles ? { WT_CERT: wtFiles.cert, WT_KEY: wtFiles.key, WT_PORT: String(pr.wt), WT_BIND: '127.0.0.1', TB_WT_HASH: '1' } : { WT_CERT: '', WT_KEY: '' };
      /* (the pair's carry folder, as a server's StateDirectory: a roll's games carried to the other port, RustDev.roll) */
      pr.env = { ...process.env, ROOM_HOST_KEY: key, REGION: region, HOST_ID: host, WORLD_URL: `http://127.0.0.1:${frontPort}`, MAX_ROOMS: '40', MIN_FREE_MB: '0', TB_QUEUE: line, TB_BRAIN_RS: '1', TB_BRAIN_URL: `${site.replace(/^http/, 'ws')}/api/__host/brain?host=${host}`, ...wtEnv, CARRY_DIR: join(o.out, 'carry', String(port & ~1)) };
      /* (away, server-rs idle.rs: its test timers only when this base was asked for them, never from the caller's
         environment; otherwise off, as the e2es written before it have pages that sit still for minutes) */
      pr.env.TB_AWAY_FAST = o.flags?.__TB_AWAY_FAST ? '1' : '';
      pr.env.TB_AWAY_OFF = o.flags?.__TB_AWAY_FAST ? '' : '1';
      const tb = spawn(o.bin, ['serve', String(port), '-', base], { detached, stdio: ['ignore', 'pipe', 'pipe'], env: pr.env });
      pr.kid = tb;
      const tag = procs.length > 1 ? `[${region === 'wnam' ? '' : `${region} `}${line}] ` : '';
      const out: string[] = [];
      const take = (d: Buffer) => { out.push(String(d)); writeFileSync(logs.rooms, tag ? String(d).split('\n').filter(Boolean).map((l) => tag + l).join('\n') + '\n' : d, { flag: 'a' }); };
      tb.stdout!.on('data', take);
      tb.stderr!.on('data', take);
      kids.push(tb);
      await waitServing({ text: () => out.join(''), exitCode: () => tb.exitCode }, sleep);
      const me = served.get(`${region} ${line}`)!;
      if (out.join('').includes('serving')) {
        me.ms = Date.now() - t0;
        /* (WebTransport listening before the base is ready, so the first join is offered it) */
        if (!wtFiles) break;
        for (let j = 0; j < 100 && !/WebTransport on udp/.test(out.join('')) && tb.exitCode === null; j++) await sleep(100);
        if (/WebTransport on udp/.test(out.join(''))) break;
        throw new Error(`tb-rooms (${region} ${line}) didn't take WebTransport on udp ${pr.wt}: ${logs.rooms}`);
      }
      const taken = /AddrInUse|address already in use|Address in use/i.test(out.join(''));
      if (tb.exitCode !== null) me.exited = tb.exitCode;
      if (!taken || attempt >= RUST_START_TRIES - 1 || tb.exitCode === null) throw new Error(`tb-rooms (${region} ${line}) didn't start serving on ${port}: ${logs.rooms}${tb.exitCode === null ? '' : `; it exited ${tb.exitCode}: ${firstErrorLine(out.join(''))}`}; each process: ${states()}`);
      let p = 0;
      for (let j = 0; j < 20 && (!p || nodePort(p) || [sitePort, frontPort, ...procs.map((x) => x.port)].includes(p)); j++) { p = await freePort(); if (p % 2) p = p < 65000 ? p + 1 : p - 1; }
      writeFileSync(logs.rooms, `${tag}port ${port} was taken: again on ${p}\n`, { flag: 'a' });
      pr.port = p;
      }
    }));
    const lost = await rustRoomsLost(rustRoomsOf());
    if (lost.length) throw new Error(`RUST_ROOMS would drop ${lost.join(', ')}: World reads those ports as a Node box's (src/server/rustRooms.ts nodePort)`);
    const cfgDir = join(o.out, 'cfg');
    /* (PAGE_ORIGINS: the pages that may make cookie calls and open sockets here, src/server/originCheck.ts: this site's own
       port, which wrangler dev never shows the Worker as the request's URL, plus any the caller names, as the deploy
       chain does for its vite page; dev configs only, never wrangler.jsonc) */
    const pages = [o.vars?.PAGE_ORIGINS, `http://localhost:${sitePort}`, `http://127.0.0.1:${sitePort}`].filter(Boolean).join(',');
    const cfgs = writeDevConfigs(o.root, cfgDir, { vars: { ...(o.vars ?? {}), PAGE_ORIGINS: pages }, flags: o.flags, seedKey, assets: o.assets, fetchMap: o.roomsUrl ? { [roomsUrl.replace(/^ws/, 'http')]: `http://127.0.0.1:${frontPort}` } : undefined });
    const cArgs = ['-c', cfgs.site, ...['game', 'helpers', 'forum'].flatMap((w) => (cfgs[w] ? ['-c', cfgs[w]] : []))];
    const inspector = o.ports?.inspector ?? (await freePort());
    const w = spawn(join(o.root, 'node_modules/.bin/wrangler'), ['dev', ...cArgs, '--port', String(sitePort), '--ip', '127.0.0.1', '--inspector-port', String(inspector), '--persist-to', join(o.out, 'state'),
      '--var', `ROOM_HOST_KEY:${key}`, '--var', `RUST_ROOMS:${JSON.stringify(rustRoomsOf())}`, /* (a custom game looks for a Dedicated server only in a region ROOM_HOSTS lists: the front, whose own /healthz is no Node room's) */ '--var', `ROOM_HOSTS:${JSON.stringify({ wnam: [roomsUrl] })}`, '--var', 'GOOGLE_CLIENT_ID:', '--var', 'GIT:rust-dev'],
      { cwd: o.root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, detached });
    let wlog = '';
    w.stdout!.on('data', (d) => { wlog += String(d); writeFileSync(logs.site, d, { flag: 'a' }); });
    w.stderr!.on('data', (d) => { wlog += String(d); writeFileSync(logs.site, d, { flag: 'a' }); });
    kids.push(w);
    /* up when /healthz answers; given up at once when wrangler exits or prints a build error (no 180 s wait for that) */
    const end = Date.now() + (o.readyS ?? 180) * 1000;
    let up = false;
    while (!up && Date.now() < end) {
      if (w.exitCode !== null || w.signalCode !== null) throw new Error(`wrangler exited (${w.exitCode ?? w.signalCode}) before the site came up${wranglerError(wlog) ? `: ${wranglerError(wlog)}` : ''} (log: ${logs.site})`);
      /* (a build error comes before wrangler's "Ready on"; a Worker's own error lines after it are its logging) */
      const err = /Ready on /.test(wlog) ? '' : wranglerError(wlog);
      if (err) throw new Error(`the site's Workers did not build: ${err} (log: ${logs.site})`);
      up = await fetch(`${site}/healthz`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false);
      if (!up) await sleep(250);
    }
    if (!up) throw new Error(`the site didn't come up in ${o.readyS ?? 180} s (log: ${logs.site})`);
  } catch (e) {
    stop();
    throw e;
  }
  const wnam = procs.filter((x) => x.region === 'wnam');
  const rolling = new Set<number>();
  const roll = async (port: number, ro: { cut?: boolean } = {}) => {
    const pr = procs.find((x) => x.port === port);
    if (!pr || !pr.env || !pr.kid || rolling.has(port & ~1)) throw new Error(`no process to roll on ${port}`);
    rolling.add(port & ~1);
    try {
      const to = port ^ 1;
      /* (WebTransport on: the new process takes its own free UDP port, both run until the old one's games end) */
      if (pr.wt) pr.env = { ...pr.env, WT_PORT: String(pr.wt = await freeUdp(procs.map((x) => x.wt))) };
      const tb = spawn(o.bin, ['serve', String(to), '-', pr.base], { detached, stdio: ['ignore', 'pipe', 'pipe'], env: pr.env });
      kids.push(tb);
      const out: string[] = [];
      const take = (d: Buffer) => { out.push(String(d)); writeFileSync(logs.rooms, String(d).split('\n').filter(Boolean).map((l) => `[${to}] ${l}`).join('\n') + '\n', { flag: 'a' }); };
      tb.stdout!.on('data', take);
      tb.stderr!.on('data', take);
      for (let j = 0; j < 150 && !(await fetch(`http://127.0.0.1:${to}/healthz`, { signal: AbortSignal.timeout(500) }).then((r) => r.ok, () => false)) && tb.exitCode === null; j++) await sleep(100);
      if (tb.exitCode !== null) throw new Error(`the new process on ${to} exited: ${out.join('').slice(-300)}`);
      const old = pr.kid;
      old.kill('SIGTERM');
      if (ro.cut) {
        await sleep(300);
        old.kill('SIGINT');
      }
      pr.port = to;
      pr.kid = tb;
      return { from: port, to };
    } finally {
      rolling.delete(port & ~1);
    }
  };
  rollHook.fn = (port, cut) => roll(port, { cut });
  return { site, tbPort: wnam[0].port, tbPorts: Object.fromEntries(wnam.map((x) => [x.line, x.port])), procs: procs.map(({ region, line, port }) => ({ region, line, port })), front: frontPort, roomsUrl, logs, pids: kids.map((k) => k.pid!).filter(Boolean), seedKey, wtPorts: wtFiles ? Object.fromEntries(wnam.map((x) => [x.line, x.wt])) : {}, roll, stop };
}

/** the processes of a RUST_ROOMS value World's own reader (src/server/rustRooms.ts rustRoomsConf) leaves out, as
    "<region> <line> on <port>" (none: every one is a process World places on) */
async function rustRoomsLost(v: { regions: Record<string, { procs: { ports: number[]; line: string }[] }> }): Promise<string[]> {
  const { rustRoomsConf } = await import('../../src/server/rustRooms');
  const c = rustRoomsConf(JSON.stringify(v));
  const lost: string[] = [];
  for (const [region, r] of Object.entries(v.regions)) {
    for (const p of r.procs) for (const port of p.ports) if (!c?.regions[region as 'wnam']?.procs.some((x) => x.port === port && x.line === p.line)) lost.push(`${region} ${p.line} on ${port}`);
  }
  return lost;
}
