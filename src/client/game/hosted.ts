import type { MapDef } from '../../shared/map';
import type { UserLite } from '../../server/hostTypes';
import { HOST_ENDED_MSG, HOST_LEFT_MSG, type HostedInfo, type PlayerToRelay, type RelayToPlayer } from '../../shared/hosted';
import { api } from '../lib/api';
import { GameClient, type ClientSocket } from './client';
import { LocalSocket } from './localBits';
import { HostCore, mapDefFor, type HostCoreOpts, type HostStatus, type LanHostEvent } from './hostCore';
import { parseCheckpoint } from '../../shared/checkpoint';
import { BUILTIN_BY_ID } from '../../shared/maps';
import { canHost, desktop, type DesktopBridge, type LanClientEvent } from './hostedCaps';
import { rustBotsWanted, rustBotsWorkerName } from '../../shared/rustBotsLive';

export { mapDefFor, type HostStatus, type LanHostEvent };

const OPEN = 1, CLOSED = 3;

/* ---------- what the desktop app gives the page (game/hostedCaps.ts) ---------- */

export { canHost, canHostLan, desktop, type DesktopBridge, type LanClientEvent } from './hostedCaps';

/* ---------- starting one ---------- */

/* the game the page is about to host, kept in memory across the in-app navigation to /h/<code> (a reload ends it);
   `checkpoint`: taking over someone else's game (the relay picked you when its host left) */
let pending: { code: string; map: MapDef; name: string; group?: string; checkpoint?: string; secret?: string } | null = null;
export const takeHostStart = (code: string) => (pending?.code === code ? pending : null);

/* Registers a hosted game (POST /api/hosted) for this map and remembers it for /h/<code>. */
export async function startHosting(o: { map: MapDef; name: string; group?: string }) {
  const r = await api<{ code: string; secret?: string }>('/hosted', { method: 'POST', body: { map: o.map.name, group: o.group } });
  pending = { code: r.code, map: o.map, name: o.name, group: o.group, secret: r.secret };
  return r.code;
}

/* The relay made you the next host of `code` (its host left or gave it to you): remembered for /h/<code>, which then
   hosts it from the checkpoint. False when the checkpoint or its map can't be read. */
export async function adoptHosting(code: string, cpText: string) {
  /* (a Rust room's checkpoint too: the relay picked this page because it said it can run the Rust room) */
  const cp = parseCheckpoint(cpText, true);
  if (!cp) return false;
  const map = cp.map.def ?? BUILTIN_BY_ID[cp.map.id] ?? (await mapDefFor(cp.map.id));
  if (!map) return false;
  pending = { code, map, name: cp.name, checkpoint: cpText };
  return true;
}

/* ---------- the host ---------- */

/* page to worker (game/hosted.worker.ts) */
export type HostIn =
  /* (rustBots: the page's shared/rustBotsLive.ts choice; a worker has no storage of its own) */
  | { t: 'init'; o: HostCoreOpts; rustBots?: boolean }
  | { t: 'start' }
  | { t: 'self-open'; sid: number }
  | { t: 'self-msg'; sid: number; data: string | ArrayBuffer }
  | { t: 'self-close'; sid: number }
  | { t: 'lan'; e: LanHostEvent }
  | { t: 'lan-up'; r: { port: number; addrs: string[] } | { error: string } }
  | { t: 'pass'; id: number }
  | { t: 'stop'; msg: string; pass?: boolean };
/* worker to page */
export type HostOut =
  | { t: 'status'; s: HostStatus }
  | { t: 'self-msg'; sid: number; data: string | ArrayBuffer }
  | { t: 'self-drop'; sid: number }
  | { t: 'lan-send'; id: number; data: string | ArrayBuffer }
  | { t: 'lan-kick'; id: number }
  | { t: 'stopped' };

/* The host's own client when the room runs in the worker: messages through postMessage, well under a millisecond. */
class WorkerSocket implements ClientSocket {
  readyState = 0;
  binaryType: BinaryType = 'arraybuffer';
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;

  constructor(private sid: number, private post: (m: HostIn) => void) {}

  send(data: string | ArrayBuffer) {
    if (this.readyState === OPEN) this.post({ t: 'self-msg', sid: this.sid, data });
  }

  close() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.post({ t: 'self-close', sid: this.sid });
  }

  deliver(data: string | ArrayBuffer) {
    if (this.readyState === OPEN) this.onmessage?.({ data } as MessageEvent);
  }

  /* the room hung up */
  drop() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.onclose?.({} as CloseEvent);
  }
}

const wsBase = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;

/* A game hosted in this tab. The room runs in a Web Worker when the browser has them (game/hosted.worker.ts), so a
   hidden tab doesn't slow it; otherwise (tests in Node) in the page. Either way the page holds your client and the
   desktop app's LAN server. `inPage` forces the page. */
export class HostedHost {
  readonly code: string;
  status: HostStatus = { relay: 'connecting', lan: null, viaRelay: 0, viaLan: 0 };
  stopped = false;
  /* where the room runs */
  readonly mode: 'worker' | 'page';
  private core: HostCore | null = null;
  private worker: Worker | null = null;
  private listeners = new Set<() => void>();
  private offLan: (() => void) | null = null;
  private socks = new Map<number, WorkerSocket>();
  private sid = 0;
  private awake: AudioContext | null = null;
  private offAwake: (() => void) | null = null;
  private onHide = () => this.stop(HOST_LEFT_MSG);

  constructor(o: { code: string; map: MapDef; name: string; me: UserLite; relayUrl?: string; inPage?: boolean; checkpoint?: string; secret?: string }) {
    this.code = o.code;
    const cp = o.checkpoint ? parseCheckpoint(o.checkpoint, true) ?? undefined : undefined;
    const opts: HostCoreOpts = { code: o.code, map: o.map, name: o.name, me: o.me, relayUrl: o.relayUrl ?? `${wsBase()}/relay/${o.code}?role=host`, checkpoint: cp, secret: o.secret };
    const env = {
      onStatus: (s: HostStatus) => this.setStatus(s),
      lanSend: (id: number, data: string | Uint8Array) => desktop()?.host?.send(id, data),
      lanKick: (id: number) => desktop()?.host?.kick(id),
    };
    let w: Worker | null = null;
    if (!o.inPage && typeof Worker !== 'undefined') {
      try {
        w = new Worker(new URL('./hosted.worker.ts', import.meta.url), { type: 'module', name: rustBotsWorkerName('tagballs-host') });
      } catch {
        w = null;
      }
    }
    this.mode = w ? 'worker' : 'page';
    if (w) {
      this.worker = w;
      w.onmessage = (e: MessageEvent<HostOut>) => this.fromWorker(e.data);
      w.onerror = (e) => console.error('the hosted game stopped', e.message);
      this.post({ t: 'init', o: opts, rustBots: rustBotsWanted() });
    } else this.core = new HostCore(opts, env);
  }

  /* the room, when it runs in the page (tests, development builds): the Rust room's dev handle (game/devHostRoom.ts);
     null while it is picked or when nothing plays */
  get room(): unknown {
    if (!this.core) throw new Error('The room runs in the worker.');
    return this.core.dev ?? null;
  }

  private post(m: HostIn, transfer?: Transferable[]) {
    this.worker?.postMessage(m, transfer ?? []);
  }

  private fromWorker(m: HostOut) {
    if (m.t === 'status') this.setStatus(m.s);
    else if (m.t === 'self-msg') this.socks.get(m.sid)?.deliver(m.data);
    else if (m.t === 'self-drop') {
      this.socks.get(m.sid)?.drop();
      this.socks.delete(m.sid);
    } else if (m.t === 'lan-send') desktop()?.host?.send(m.id, typeof m.data === 'string' ? m.data : new Uint8Array(m.data));
    else if (m.t === 'lan-kick') desktop()?.host?.kick(m.id);
    else if (m.t === 'stopped') {
      /* a moment for the relay's goodbye to leave, then the worker goes */
      const w = this.worker;
      setTimeout(() => w?.terminate(), 1000);
    }
  }

  private setStatus(s: HostStatus) {
    /* the LAN part is the page's (the desktop bridge is here) */
    this.status = { ...s, lan: this.status.lan ?? s.lan, lanError: this.status.lanError ?? s.lanError };
    /* you gave it away (Make host): the room already stopped; let go of the rest (nothing ends at home base) */
    if (s.passed && !this.stopped) this.stop(HOST_LEFT_MSG);
    for (const fn of this.listeners) fn();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /* Opens the doors: the relay, the LAN server (desktop app), and the check-ins. */
  start() {
    if (this.core) this.core.start();
    else this.post({ t: 'start' });
    void this.openLan();
    /* leaving the page (closing the tab, reloading, going elsewhere) ends it for everyone at once; never a prompt */
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onHide);
    this.keepAwake();
  }

  /* A silent sound while hosting. Measured in Chrome (scripts/hosted-browser-e2e.mjs): a hidden tab with no sound
     also gets a lower process priority, and on a busy computer the worker then fell to 1 to 44 ticks a second (gaps
     up to 6 s); with an AudioContext running (silent, so no speaker icon) it held 60. It needs a click or key press
     to start, which hosting always has (Open lobby); if not, the next one starts it. */
  private keepAwake() {
    const AC = typeof window !== 'undefined' ? window.AudioContext : undefined;
    if (!AC) return;
    try {
      const c = new AC();
      const src = c.createConstantSource();
      src.offset.value = 0;
      src.connect(c.destination);
      src.start();
      this.awake = c;
      const wake = () => void c.resume().catch(() => {});
      const off = () => {
        window.removeEventListener('pointerdown', wake, true);
        window.removeEventListener('keydown', wake, true);
      };
      this.offAwake = off;
      if (c.state !== 'running') {
        window.addEventListener('pointerdown', wake, true);
        window.addEventListener('keydown', wake, true);
        c.onstatechange = () => c.state === 'running' && off();
      }
    } catch {
      /* no sound here: hosting still works, a hidden tab is just slower */
    }
  }

  /* You, through an in-page socket (or the worker's messages): no network in between. */
  connectSelf(): GameClient {
    if (this.core) {
      const sock = new LocalSocket();
      const client = new GameClient(sock, 'hosted');
      sock.readyState = OPEN;
      sock.seated(this.core.connectSelf({ deliver: (d) => sock.deliver(d), drop: () => sock.drop() }));
      queueMicrotask(() => sock.onopen?.({} as Event));
      return client;
    }
    const sid = ++this.sid;
    const sock = new WorkerSocket(sid, (m) => this.post(m));
    this.socks.set(sid, sock);
    const client = new GameClient(sock, 'hosted');
    sock.readyState = OPEN;
    this.post({ t: 'self-open', sid });
    queueMicrotask(() => sock.onopen?.({} as Event));
    return client;
  }

  /* Make host: the game goes to this player (a room id) */
  passTo(playerId: number) {
    if (this.core) this.core.passTo(playerId);
    else this.post({ t: 'pass', id: playerId });
  }

  /* ---------- the LAN (desktop app) ---------- */

  private async openLan() {
    const bridge = desktop()?.host;
    if (!bridge) return;
    this.offLan = bridge.on((e) => {
      if (this.core) void this.core.lanEvent(e);
      else this.post({ t: 'lan', e });
    });
    const r = await bridge.start(this.code).catch((err: Error) => ({ error: err.message }));
    if (this.stopped) return bridge.stop();
    if ('error' in r) this.status = { ...this.status, lanError: r.error };
    else this.status = { ...this.status, lan: r };
    if (this.core) this.core.setLan(r);
    else this.post({ t: 'lan-up', r });
  }

  /* ---------- the end ---------- */

  /* "The host ended the game." (Close game): everyone out, the game is gone. "The host left." (leaving the page,
     closing the tab): the game passes to the next host if anyone can take it (the relay decides), else it ends. */
  stop(msg = HOST_ENDED_MSG) {
    if (this.stopped) return;
    this.stopped = true;
    const pass = msg === HOST_LEFT_MSG;
    if (this.core) this.core.stop(msg, pass);
    else this.post({ t: 'stop', msg, pass });
    for (const s of this.socks.values()) s.drop();
    this.socks.clear();
    this.offLan?.();
    desktop()?.host?.stop();
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onHide);
    this.offAwake?.();
    void this.awake?.close().catch(() => {});
    this.awake = null;
    /* passing on: the relay tells home base who hosts now, or ends it */
    if (!pass) void fetch(`/api/hosted/${this.code}`, { method: 'DELETE', credentials: 'same-origin', keepalive: true }).catch(() => {});
    for (const fn of this.listeners) fn();
  }
}

/* ---------- joining one ---------- */

/* A desktop app player's socket to a host on the same network, through the app (desktop/src/lan.js). */
class LanSocket implements ClientSocket {
  readyState = 0;
  binaryType: BinaryType = 'arraybuffer';
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  private off: () => void;

  constructor(private id: number, private bridge: NonNullable<DesktopBridge['lan']>) {
    this.off = bridge.on((e) => {
      if (e.id !== id) return;
      if (e.t === 'open') {
        this.readyState = OPEN;
        this.onopen?.({} as Event);
      } else if (e.t === 'msg') {
        if (this.readyState === OPEN) this.onmessage?.({ data: typeof e.data === 'string' ? e.data : e.data.slice().buffer } as MessageEvent);
      } else this.drop();
    });
  }

  private drop() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.off();
    this.onclose?.({} as CloseEvent);
  }

  send(data: string | ArrayBuffer) {
    if (this.readyState === OPEN) this.bridge.send(this.id, typeof data === 'string' ? data : new Uint8Array(data));
  }

  close() {
    if (this.readyState === CLOSED) return;
    this.bridge.close(this.id);
    this.drop();
  }
}

/* Opens a LAN socket and waits for it (up to `ms`); null when the host can't be reached that way. */
async function tryLan(url: string, ms: number): Promise<LanSocket | null> {
  const bridge = desktop()?.lan;
  if (!bridge) return null;
  const id = await bridge.connect(url).catch(() => ({ error: 'failed' }));
  if (typeof id !== 'number') return null;
  const sock = new LanSocket(id, bridge);
  const ok = await new Promise<boolean>((done) => {
    const t = setTimeout(() => done(false), ms);
    const off = bridge.on((e) => {
      if (e.id !== id || e.t === 'msg') return;
      clearTimeout(t);
      off();
      done(e.t === 'open');
    });
  });
  if (!ok) {
    sock.close();
    return null;
  }
  return sock;
}

export interface JoinOpts {
  info: HostedInfo;
  gid: string;
  spectate?: boolean;
  pw?: string;
  group?: string;
  /* an address to try first (a join link with ?lan=) */
  lan?: string;
  /* which way it went */
  onVia?: (via: 'lan' | 'relay') => void;
  /* the relay's own word: you're the next host, or the game is moving to someone's computer */
  onRelay?: (m: RelayToPlayer) => void;
}

/* A socket that's decided a moment later (LAN first, else the relay), so the page gets its client at once. */
class DeferredSocket implements ClientSocket {
  readyState = 0;
  binaryType: BinaryType = 'arraybuffer';
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  private inner: ClientSocket | null = null;
  private done = false;
  /* tells the relay when this tab is hidden or shown (the next host is picked from people looking at the game) */
  private vis = () => this.send(JSON.stringify({ t: 'relay', hidden: document.visibilityState === 'hidden' } satisfies PlayerToRelay));

  constructor(make: () => Promise<ClientSocket>, onRelay?: (m: RelayToPlayer) => void) {
    void make().then((s) => {
      if (this.done) return s.close();
      this.inner = s;
      s.binaryType = 'arraybuffer';
      s.onmessage = (e) => {
        /* the relay's own messages (not the game's): read here, never shown to the game */
        if (typeof e.data === 'string' && e.data.startsWith('{"t":"relay"')) {
          try {
            onRelay?.(JSON.parse(e.data) as RelayToPlayer);
          } catch {
            /* not for us */
          }
          return;
        }
        this.onmessage?.(e);
      };
      s.onclose = (e) => {
        this.readyState = CLOSED;
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.vis);
        this.onclose?.(e);
      };
      const opened = () => {
        this.readyState = OPEN;
        if (typeof document !== 'undefined' && s instanceof WebSocket) {
          document.addEventListener('visibilitychange', this.vis);
          if (document.visibilityState === 'hidden') this.vis();
        }
        this.onopen?.({} as Event);
      };
      if (s.readyState === OPEN) opened();
      else s.onopen = opened;
    });
  }

  send(data: string | ArrayBuffer) {
    if (this.readyState === OPEN) this.inner?.send(data);
  }

  close() {
    this.done = true;
    this.readyState = CLOSED;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.vis);
    this.inner?.close();
  }
}

/* A player's way in: on the same network in the desktop app, straight to the host's app; otherwise the relay. */
export function connectHosted(o: JoinOpts): GameClient {
  const q = new URLSearchParams({ gid: o.gid });
  if (o.spectate) q.set('spectate', '1');
  if (o.pw) q.set('pw', o.pw);
  if (o.group) q.set('group', o.group);
  /* this browser could take the game over if its host leaves (the relay also needs you signed in) */
  const rq = new URLSearchParams(q);
  if (canHost()) rq.set('host', '1');
  /* (and could run the Rust room: the relay gives a Rust room's game only to such a page) */
  if (canHost()) rq.set('eng', 'rs');
  return new GameClient(
    new DeferredSocket(async () => {
      /* in the app, the host's LAN addresses as of now (the page may have loaded before the host published them) */
      const lan = desktop()?.lan ? await api<{ game: HostedInfo }>(`/hosted/${o.info.code}`).then((r) => r.game.lan ?? [], () => o.info.lan ?? []) : [];
      const addrs = [...new Set([o.lan, ...lan].filter((a): a is string => !!a))];
      if (desktop()?.lan && addrs.length) {
        const t = await api<{ ticket: string }>(`/hosted/${o.info.code}/ticket`, { method: 'POST', body: { gid: o.gid, group: o.group } }).catch(() => null);
        const lq = new URLSearchParams(q);
        if (t) lq.set('ticket', t.ticket);
        for (const a of addrs.slice(0, 3)) {
          const sock = await tryLan(`ws://${a}/tb-host/${o.info.code}?${lq}`, 1500);
          if (sock) {
            o.onVia?.('lan');
            return sock;
          }
        }
      }
      o.onVia?.('relay');
      return new WebSocket(`${wsBase()}/relay/${o.info.code}?${rq}`);
    }, o.onRelay),
    'hosted',
  );
}
