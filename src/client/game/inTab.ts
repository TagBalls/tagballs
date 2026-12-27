/* A game in this tab (practice, the tutorial, the sandbox, the editor's Play here), page side. The room, its bots and
 the page's scenario on it run in a Web Worker (game/inTab.worker.ts, game/tabHost.ts), so this thread only reads
 input, predicts and draws: weak machines tipped over on gravity maps with ball pits when the room ran here too. Your
 client talks to it through worker messages with the same strings and binary snapshots (handed over, not copied) as
 online play, so the client code path is the same. The page drives the scenario with typed calls (CallOf).
 Without workers (or if the worker can't start) the same TabHost runs in the page. Its code (the Rust room's host)
 loads only then (loadTabHost; Node tests await it first), so a game page whose room runs in the worker never downloads
 it.
 Test scripts that poke the room directly can ask for that: `window.__tbRoomInPage = true` before the page loads,
 or localStorage `tb:roomInPage` = '1'. */
import type { UserLite } from '../../server/hostTypes';
import { GameClient, type ClientSocket } from './client';
import { TAB_CAN_SUBMIT, tabGameKind } from './simLink';
import { deliverBatch, localUserOwned } from './localBits';
import type { LocalCore, LocalCoreOpts } from './localCore';
import type { RsHost } from '../../server/rsRoom';
import type { TabHost, CallOf, InitOf, OutOf, ScenarioKind, ScenarioOf, TabIn, TabOut } from './tabHost';
import { roomClosed, roomOpened, roomWorkers, spawnRoomWorker, takeRoomWorker } from './roomWorker';
import { rustBotsWanted } from '../../shared/rustBotsLive';
import { devRsHandle } from './devRsTest';

/* the room's code in the page, once loaded (loadTabHost) */
let Host: typeof TabHost | null = null;
const loadTabHost = () => import('./tabHost').then((m) => (Host = m.TabHost));
/* (a browser: the module's source set, client/lib/wasmSources.ts) */
let sourcesIn = false;

const OPEN = 1, CLOSED = 3;

/* (bench) window.__TB_TAB_LAG = a round trip in ms before the page loads: half of it each way on your socket, as a
   player's ping would (client-ab --ab '<name>={"__TB_TAB_LAG":60}' on a sandbox scene); off for everyone else */
const HALF_LAG = typeof window !== 'undefined' ? Math.max(0, Number((window as { __TB_TAB_LAG?: number }).__TB_TAB_LAG) || 0) / 2 : 0;
/* (bench, pred-spiral) __TB_TAB_LAG_W: the lag is held in the room's worker, not on this thread's timers: a real socket's
   send leaves at once however busy the page is, and only what comes in waits for the page */
const LAG_W = typeof window !== 'undefined' && (window as { __TB_TAB_LAG_W?: boolean }).__TB_TAB_LAG_W === true;

/* Your client's end: messages to the room go as TabIn, the room's come in batches (one tick, or a catch-up burst). */
class TabSocket implements ClientSocket {
  readyState = 0;
  binaryType: BinaryType = 'arraybuffer';
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;

  constructor(private sid: number, private post: (m: TabIn) => void) {}

  send(data: string | ArrayBuffer) {
    if (this.readyState !== OPEN) return;
    if (HALF_LAG && !LAG_W) {
      const d = typeof data === 'string' ? data : data.slice(0);
      setTimeout(() => this.readyState === OPEN && this.post({ t: 'self-msg', sid: this.sid, data: d }), HALF_LAG);
    } else this.post({ t: 'self-msg', sid: this.sid, data });
  }

  close() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.post({ t: 'self-close', sid: this.sid });
  }

  deliver(list: (string | ArrayBuffer)[]) {
    if (HALF_LAG && !LAG_W) setTimeout(() => this.readyState === OPEN && deliverBatch(list, this), HALF_LAG);
    else if (this.readyState === OPEN) deliverBatch(list, this);
  }

  /* the room hung up */
  drop() {
    if (this.readyState === CLOSED) return;
    this.readyState = CLOSED;
    this.onclose?.({} as CloseEvent);
  }
}

/* every scenario names its kind (a new one does not compile until it is in the table) */
const _everyScenario: Record<ScenarioKind, boolean> = TAB_CAN_SUBMIT;
void _everyScenario;

interface InTabOpts<K extends ScenarioKind> {
  kind: K;
  core: LocalCoreOpts;
  init: InitOf<K>;
  /* who you are in this game (your account's name and look, or a guest) */
  user: () => UserLite;
  /* the scenario's own messages (the tutorial's checklist) */
  onOut?: (m: OutOf<K>) => void;
  /* run the room in the page whatever the browser has */
  inPage?: boolean;
}

export class InTab<K extends ScenarioKind> {
  /* where the room runs */
  mode: 'worker' | 'page';
  /* the room side, when it runs in the page */
  private local: TabHost | null = null;
  private worker: Worker | null = null;
  /* everything sent before the worker said it's up, to replay in the page if it never does */
  private early: TabIn[] | null = [];
  /* sent while the room's code loads for the page (toPage) */
  private waiting: TabIn[] | null = null;
  private socks = new Map<number, TabSocket>();
  private sid = 0;
  private peeks = new Map<number, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  private peekId = 0;
  private closed = false;
  /* the newest client (the editor reads your ball's path from it) */
  client: GameClient | null = null;

  constructor(private o: InTabOpts<K>) {
    let w: Worker | null = null;
    /* (one started as the page opened, already loading: game/roomWorker.ts) */
    const spare = takeRoomWorker();
    if (!o.inPage && roomWorkers()) {
      if (spare && !spare.failed) w = spare.w;
      else
        try {
          w = spawnRoomWorker();
        } catch {
          w = null;
        }
    }
    if (spare && w !== spare.w) spare.w.terminate();
    roomOpened();
    this.mode = w ? 'worker' : 'page';
    if (w) {
      this.worker = w;
      if (HALF_LAG && LAG_W) w.postMessage({ t: 'bench-lag', half: HALF_LAG });
      w.onmessage = (e: MessageEvent<TabOut>) => this.fromRoom(e.data);
      w.onerror = (e) => {
        /* it never started (no module workers here): the same room in the page */
        e.preventDefault();
        if (this.early) this.toPage();
        else {
          /* an error in the room: a page error, as when the room ran in the page */
          const msg = e.message;
          queueMicrotask(() => {
            throw new Error(`In the game's room: ${msg}`);
          });
        }
      };
    } else this.toPage();
    /* (it said it's up before we took it) */
    if (w && spare?.w === w && spare.ready) this.early = null;
    this.post({ t: 'init', kind: o.kind, core: o.core, init: o.init, rustBots: rustBotsWanted() });
  }

  /* a message to the room (the worker, or the TabHost in the page) */
  private post(m: TabIn, transfer?: Transferable[]): unknown {
    if (this.local) {
      /* a player's message arrives a moment later, like a socket's; calls happen now (their result is the caller's) */
      if (m.t === 'self-msg' || m.t === 'self-close') {
        const host = this.local;
        /* (a frame in its own buffer, as a socket would: the client may reuse its own) */
        const msg = m.t === 'self-msg' && typeof m.data !== 'string' ? { ...m, data: m.data.slice(0) } : m;
        queueMicrotask(() => void host.onMessage(msg));
        return;
      }
      return this.local.onMessage(m);
    }
    if (this.waiting) {
      /* (a frame in its own buffer, as a socket would: the client may reuse its own) */
      this.waiting.push(m.t === 'self-msg' && typeof m.data !== 'string' ? { ...m, data: m.data.slice(0) } : m);
      return;
    }
    if (this.early) this.early.push(m);
    this.worker?.postMessage(m, transfer ?? []);
  }

  private toPage() {
    const early = this.early ?? [];
    this.early = null;
    this.worker?.terminate();
    this.worker = null;
    this.mode = 'page';
    const start = (H: typeof TabHost, list: TabIn[]) => {
      this.local = new H((m) => this.fromRoom(m));
      for (const m of list) this.local.onMessage(m);
    };
    if (Host && (typeof window === 'undefined' || sourcesIn)) return start(Host, early);
    /* the room's code (and in a browser, where the Rust room's module comes from: client/lib/wasmSources.ts) isn't here
       yet: what's sent meanwhile waits for it (Node reads the module itself, server/rsRoomSource.ts) */
    this.waiting = early;
    const sources = typeof window === 'undefined' ? null : import('../lib/wasmSources');
    void Promise.all([loadTabHost(), sources]).then(([H]) => {
      sourcesIn = true;
      const list = this.waiting ?? [];
      this.waiting = null;
      if (!this.closed) start(H, list);
    });
  }

  private fromRoom(m: TabOut) {
    if (m.t === 'ready') this.early = null;
    else if (m.t === 'msgs') {
      this.socks.get(m.sid)?.deliver(m.list);
      /* taken: the next batch may come (tabHost.ts: one out at a time, so a busy page gets the ticks it missed at once) */
      this.post({ t: 'ack', sid: m.sid });
    } else if (m.t === 'self-drop') {
      this.socks.get(m.sid)?.drop();
      this.socks.delete(m.sid);
    } else if (m.t === 'ask') {
      const answer = (v: unknown) => !this.closed && this.post({ t: 'answer', rid: m.rid, v });
      void localUserOwned(this.o.user).then(answer, () => answer({ id: 0, name: 'You', xp: 0, flair: null }));
    } else if (m.t === 'out') this.o.onOut?.(m.m as OutOf<K>);
    else if (m.t === 'peek-res') {
      const p = this.peeks.get(m.rid);
      this.peeks.delete(m.rid);
      if (m.err) p?.no(new Error(m.err));
      else p?.ok(m.v);
    } else if (m.t === 'closed') {
      const w = this.worker;
      this.worker = null;
      w?.terminate();
    }
  }

  /* A GameClient seated in this game, as if it had connected over the network. */
  connect(): GameClient {
    const sid = ++this.sid;
    const sock = new TabSocket(sid, (m) => void this.post(m));
    this.socks.set(sid, sock);
    /* (its kind for Add ping, simLink.ts: 'tab' or 'run' by the scenario; both may add ping) */
    const client = new GameClient(sock, tabGameKind(this.o.kind));
    sock.readyState = OPEN;
    this.post({ t: 'self-open', sid });
    queueMicrotask(() => sock.onopen?.({} as Event));
    this.client = client;
    return client;
  }

  /* A scenario call (the sandbox's tools, the tutorial's buttons, the editor's bots). Its result only comes back
     when the room runs in the page (tests). */
  call(c: CallOf<K>): unknown {
    const { m, a } = c as { m: string; a: unknown[] };
    return this.post({ t: 'call', m, a });
  }

  /* the room side, when it runs in the page (Node tests, browsers without workers) */
  get core(): LocalCore | null {
    return this.local?.core ?? null;
  }
  get scenario(): ScenarioOf<K> | null {
    return (this.local?.scenario as ScenarioOf<K> | null) ?? null;
  }
  /* the Rust room playing this game, when the room runs in the page (null while picked, or in the worker) */
  get rs(): RsHost | null {
    return this.core?.rs ?? null;
  }

  /* Development builds: `fn(room, scenario, arg, core)` run where the room is, its result as JSON: `room` the Rust room's
     test handle when a test asked for it (window.__TB_RS_TEST, game/devRsTest.ts), else null; `core` game/localCore.ts
     (its Rust room: core.rs). For browser test scripts (scripts/sandbox-e2e.mjs); pass a function with no outside
     references. */
  peek<T = unknown>(fn: string | ((room: unknown, scenario: ScenarioOf<K>, arg: unknown) => T), arg?: unknown): Promise<T> {
    if (!(import.meta as { env?: { DEV?: boolean } }).env?.DEV) return Promise.reject(new Error('Development builds only.'));
    const src = typeof fn === 'string' ? fn : fn.toString();
    if (this.local) {
      try {
        const f = new Function('room', 'scenario', 'arg', 'core', `return (${src})(room, scenario, arg, core);`) as (...a: unknown[]) => T;
        const core = this.local.core;
        /* (the Rust room's test handle when it plays and a test asked for it, game/devRsTest.ts) */
        const v = f(core ? (devRsHandle(core.rs) ?? null) : null, this.local.scenario, arg, core);
        return Promise.resolve(v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
      } catch (e) {
        return Promise.reject(e);
      }
    }
    const rid = ++this.peekId;
    return new Promise<T>((ok, no) => {
      this.peeks.set(rid, { ok: ok as (v: unknown) => void, no });
      this.post({ t: 'peek', rid, fn: src, arg });
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    roomClosed();
    this.post({ t: 'close' });
    for (const s of this.socks.values()) s.drop();
    this.socks.clear();
    for (const p of this.peeks.values()) p.no(new Error('The game closed.'));
    this.peeks.clear();
    /* if the worker doesn't say goodbye, it goes anyway */
    const w = this.worker;
    if (w) setTimeout(() => w.terminate(), 1000);
  }
}
