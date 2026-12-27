
const LOCK = 'tb-queue-poll';
const CHAN = 'tb-queue-poll';

type PollReq = { url: string; headers: Record<string, string> };
/* the worker's answer: ok and status as fetch's, the body as JSON (null when none), the Date header */
export type PollRes = { ok: boolean; status: number; data: unknown; date: string | null };

/* (the lock and channel shapes are the one-music-tab election's, lib/musicTab.ts) */
import type { ChanLike, LockLike } from './musicTab';
interface WorkerLike { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null; onerror: ((e: unknown) => void) | null; terminate(): void }
type PollEnv = {
  id: string;
  locks: LockLike | null;
  channel: () => ChanLike | null;
  worker: () => WorkerLike | null;
  now: () => number;
};
/* changed: lead moved, or the worker went (always from a later task, never inside set, claim or next: the caller
   schedules again); landed: the worker's answer to this tab's poll; shared: another tab's answer and when its poll was
   asked (Date.now; an answer asked before this tab's own press is older than what that press brought); pressed: a
   press in another tab (the check or offer id) */
export type PollHooks = { changed(): void; landed(r: PollRes): void; shared(data: unknown, at: number): void; pressed(id: string): void };

type Msg = { t: 'poll'; from: string; data: unknown; at: number } | { t: 'press'; from: string; id: string };
type FromWorker = { t: 'due' | 'got'; id: number; ok?: boolean; status?: number; data?: unknown; date?: string | null };

export class SharedPoll {
  /* this tab polls (it holds the lock, or there are no locks) */
  leader = false;
  private on = false;
  private gen = 0;
  private release: (() => void) | null = null;
  private abort: AbortController | null = null;
  private chan: ChanLike | null = null;
  private opened = false;
  private w: WorkerLike | null = null;
  private noWorker = false;
  private seq = 0;
  private build: (() => PollReq | null) | null = null;
  private heard = 0;
  /* when the worker's fetch was asked */
  private askedAt = 0;

  constructor(private env: PollEnv, private hooks: PollHooks) {}

  /* in the election (this tab is in line) */
  get active() {
    return this.on;
  }
  /* the poll runs in a worker here now */
  get inWorker() {
    return this.leader && !!this.w;
  }

  /* hear the other tabs (the line on in this tab, in line or not) */
  listen() {
    if (this.opened) return;
    this.opened = true;
    try {
      this.chan = this.env.channel();
      if (this.chan) this.chan.onmessage = (e) => this.hear(e.data as Msg);
    } catch {
      this.chan = null;
    }
  }

  /* in line (on): ask for the lead, poll when given it; out: let it go, stop the worker */
  set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (!on) return this.stop();
    this.heard = this.env.now();
    this.listen();
    this.ask(false);
  }

  /* this tab should poll (it is in a game): it takes the lead from the tab that has it */
  claim() {
    if (this.on && !this.leader && this.env.locks) this.ask(true);
  }

  /* the leader's next poll in `delay` ms through the worker, `build` asked for the request when it is due; false: no
     worker here (the caller times and fetches it itself) or not the leader */
  next(delay: number, build: () => PollReq | null): boolean {
    if (!this.on || !this.leader) return false;
    const w = this.worker();
    if (!w) return false;
    this.build = build;
    const id = ++this.seq;
    try {
      w.postMessage({ t: 'wait', id, delay });
    } catch {
      this.dead(false);
      return false;
    }
    return true;
  }

  /* an answer this tab fetched itself (an at-once poll, the fallback), asked at `at`: the other tabs get it too */
  share(data: unknown, at: number) {
    this.post({ t: 'poll', from: this.env.id, data, at });
  }

  /* a press here (Join, Ready, a vote, a seat taken): the other tabs know this tab answered */
  press(id: string) {
    this.post({ t: 'press', from: this.env.id, id });
  }

  /* a follower that has heard no answer for `ms` (a leader that holds the lock but cannot run): poll once yourself */
  quiet(ms: number) {
    return this.on && !this.leader && this.env.now() - this.heard > ms;
  }

  /* ---- inside ---- */

  private post(m: Msg) {
    try {
      this.chan?.postMessage(m);
    } catch {
      /* a closed or broken channel: each tab still has its own poll */
    }
  }

  private hear(m: Msg) {
    if (!m || typeof m !== 'object' || typeof m.from !== 'string' || m.from === this.env.id) return;
    if (m.t === 'press') {
      if (typeof m.id === 'string') this.hooks.pressed(m.id);
    } else if (m.t === 'poll' && m.data && typeof m.data === 'object') {
      this.heard = this.env.now();
      if (!this.leader) this.hooks.shared(m.data, typeof m.at === 'number' ? m.at : 0);
    }
  }

  private ask(steal: boolean) {
    const g = ++this.gen;
    this.abort?.abort();
    this.abort = null;
    const locks = this.env.locks;
    /* (no Web Locks: every tab polls for itself, as before) */
    if (!locks) return void (this.leader = true);
    const ac = steal || typeof AbortController === 'undefined' ? null : new AbortController();
    this.abort = ac;
    let granted = false;
    let p: Promise<unknown>;
    try {
      p = locks.request(LOCK, steal ? { steal: true } : ac ? { signal: ac.signal } : {}, () => {
        if (g !== this.gen) return undefined;
        granted = true;
        this.abort = null;
        return new Promise<void>((res) => {
          this.release = res;
          this.leader = true;
          this.hooks.changed();
        });
      });
    } catch {
      return void (this.leader = true);
    }
    p.catch(() => {
      if (g !== this.gen || !this.on) return;
      /* refused before it was given (a page the browser keeps locks from): poll as before */
      if (!granted) {
        this.leader = true;
        return this.hooks.changed();
      }
      /* taken by a tab in a game: follow, and wait for the lead again */
      this.leader = false;
      this.release = null;
      this.seq++;
      this.heard = this.env.now();
      this.ask(false);
      this.hooks.changed();
    });
  }

  private stop() {
    this.gen++;
    this.abort?.abort();
    this.abort = null;
    const r = this.release;
    this.release = null;
    r?.();
    this.leader = false;
    this.build = null;
    this.seq++;
    try {
      this.w?.terminate();
    } catch {
      /* gone already */
    }
    this.w = null;
  }

  private worker(): WorkerLike | null {
    if (this.w || this.noWorker) return this.w;
    let w: WorkerLike | null = null;
    try {
      w = this.env.worker();
    } catch {
      w = null;
    }
    if (!w) {
      this.noWorker = true;
      return null;
    }
    w.onmessage = (e) => this.fromWorker(e.data as FromWorker);
    w.onerror = () => this.dead(true);
    this.w = w;
    return w;
  }

  /* the worker failed (it could not start, or broke): the page's own timer from now on */
  private dead(tell: boolean) {
    try {
      this.w?.terminate();
    } catch {
      /* gone already */
    }
    this.w = null;
    this.noWorker = true;
    this.seq++;
    if (tell && this.on && this.leader) this.hooks.changed();
  }

  private fromWorker(m: FromWorker) {
    if (!m || typeof m !== 'object' || m.id !== this.seq || !this.on || !this.leader) return;
    if (m.t === 'due') {
      const req = this.build?.() ?? null;
      /* (no longer polling: the caller lets the lead go) */
      if (!req) return this.hooks.changed();
      try {
        this.askedAt = this.env.now();
        this.w?.postMessage({ t: 'get', id: m.id, url: req.url, headers: req.headers });
      } catch {
        this.dead(true);
      }
    } else if (m.t === 'got') {
      const r: PollRes = { ok: !!m.ok, status: typeof m.status === 'number' ? m.status : 0, data: m.data ?? null, date: typeof m.date === 'string' ? m.date : null };
      if (r.ok && r.data && typeof r.data === 'object') this.share(r.data, this.askedAt);
      this.hooks.landed(r);
    }
  }
}

/* the browser's: Web Locks, a BroadcastChannel and the worker where there are; null outside a page */
export function browserPollEnv(): PollEnv | null {
  if (typeof window === 'undefined') return null;
  let locks: LockLike | null = null;
  try {
    const l = (navigator as { locks?: LockLike }).locks;
    locks = l && typeof l.request === 'function' ? l : null;
  } catch {
    locks = null;
  }
  return {
    id: Math.random().toString(36).slice(2, 10),
    locks,
    channel: () => (typeof BroadcastChannel !== 'undefined' ? (new BroadcastChannel(CHAN) as unknown as ChanLike) : null),
    /* (dev builds: a browser test turns the worker off with globalThis.__TB_POLL_NO_WORKER, the fallback) */
    worker: () =>
      typeof Worker === 'undefined' || (import.meta.env?.DEV && (globalThis as { __TB_POLL_NO_WORKER?: boolean }).__TB_POLL_NO_WORKER)
        ? null
        : (new Worker(new URL('./queuePoll.worker.ts', import.meta.url), { type: 'module', name: 'tagballs-queue' }) as unknown as WorkerLike),
    now: () => Date.now(),
  };
}
