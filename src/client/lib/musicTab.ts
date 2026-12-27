
const LOCK = 'tb-music';
const CHAN = 'tb-music';
const REC = 'tb:music-tab';
/* the fallback's heartbeat and look, and when a record no one renews is free */
const BEAT_MS = 1000;
const STALE_MS = 2500;
/* the fallback: a claim is the tab's once its record is still there this much later (two tabs writing at once) */
const CONFIRM_MS = 300;

/* what plays: the file, its channel (game/music.ts 'site' | 'game'), where it was (s) at `at` (Date.now) */
type Track = { src: string; ch: string; pos: number; at: number };
type How = 'first' | 'inherit' | 'take';
type Msg = { t: 'own'; id: string; rank: number; how: How } | { t: 'track'; id: string; track: Track } | { t: 'hello'; id: string };
type Rec = { id: string; t: number; rank: number; track?: Track | null };

type LockOpts = { ifAvailable?: boolean; steal?: boolean; signal?: AbortSignal };
export interface LockLike { request(name: string, opts: LockOpts, cb: (lock: unknown) => unknown): Promise<unknown> }
export interface ChanLike { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null; close(): void }
interface StoreLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
type TabEnv = {
  id: string;
  locks: LockLike | null;
  channel: () => ChanLike | null;
  storage: StoreLike | null;
  /* changes another tab made to storage: the key (null: cleared) */
  watchStorage: (f: (key: string | null) => void) => () => void;
  now: () => number;
  later: (f: () => void, ms: number) => unknown;
  cancel: (h: unknown) => void;
  every: (f: () => void, ms: number) => unknown;
  stopEvery: (h: unknown) => void;
};
/* changed: ownership moved (always called later, never inside set or take); rank: this tab's standing (in a game 2,
   shown 1, added); playing: what this tab plays now, if it does */
type TabHooks = { changed: () => void; rank: () => number; playing: () => Track | null };

const isTrack = (t: unknown): t is Track => {
  const o = t as Track | null;
  return !!o && typeof o.src === 'string' && typeof o.ch === 'string' && typeof o.pos === 'number' && typeof o.at === 'number';
};

export class MusicTabs {
  /* this tab plays */
  owner = false;
  /* how it got the music */
  how: How | null = null;
  /* this tab would play, and another tab plays */
  away = false;
  private on = false;
  private heir = false;
  private left = false;
  private gen = 0;
  private waiting = false;
  private release: (() => void) | null = null;
  private abort: AbortController | null = null;
  private chan: ChanLike | null = null;
  private last: Track | null = null;
  private pinged = false;
  /* the fallback */
  private beat: unknown = null;
  private confirm: unknown = null;
  private unwatch: (() => void) | null = null;
  private seen = false;

  constructor(private env: TabEnv, private hooks: TabHooks) {}

  /* what this tab wants: on, music would play here now; heir, no click on this page yet (it only takes over from a tab
     that played) */
  set(on: boolean, heir: boolean) {
    if (this.left || (on === this.on && heir === this.heir)) return;
    const was = this.on;
    this.on = on;
    this.heir = heir;
    if (!on) return this.stop();
    if (!was) this.open();
    if (this.owner) return;
    if (this.env.locks) this.lockWant();
    else this.recWant();
  }

  /* a deliberate act here: this tab plays now, the one that played goes quiet */
  take() {
    if (!this.on || this.owner || this.left) return;
    if (!this.env.locks) return this.recClaim('take', true);
    const g = ++this.gen;
    this.abort?.abort();
    this.abort = null;
    this.waiting = false;
    this.ask({ steal: true }, g, () => 'take');
  }

  /* this tab's track started (playing): the others learn it */
  told() {
    const t = this.owner ? this.hooks.playing() : null;
    if (t) this.post({ t: 'track', id: this.env.id, track: t });
  }

  /* the track the last tab played, once, if it is this channel's: where it would be now */
  from(ch: string): { src: string; pos: number } | null {
    const t = this.last;
    this.last = null;
    if (!t || t.ch !== ch) return null;
    return { src: t.src, pos: Math.max(0, t.pos + (this.env.now() - t.at) / 1000) };
  }

  /* the page goes (pagehide): what plays is told, the music is let go at once */
  leave() {
    if (this.left) return;
    const on = this.on, heir = this.heir;
    this.stop();
    this.on = on;
    this.heir = heir;
    this.left = true;
  }

  /* the page is back (pageshow from the back-forward cache) */
  back() {
    if (!this.left) return;
    this.left = false;
    const on = this.on, heir = this.heir;
    this.on = false;
    this.set(on, heir);
  }

  /* ---- shared ---- */

  private ping() {
    if (this.pinged) return;
    this.pinged = true;
    this.env.later(() => {
      this.pinged = false;
      this.hooks.changed();
    }, 0);
  }

  private setAway(a: boolean) {
    if (a === this.away) return;
    this.away = a;
    this.ping();
  }

  private post(m: Msg) {
    try {
      this.chan?.postMessage(m);
    } catch {
      /* a closed or broken channel: the lock still decides */
    }
  }

  private open() {
    if (!this.chan) {
      try {
        this.chan = this.env.channel();
        if (this.chan) this.chan.onmessage = (e) => this.hear(e.data as Msg);
      } catch {
        this.chan = null;
      }
    }
    this.post({ t: 'hello', id: this.env.id });
  }

  private close() {
    try {
      this.chan?.close();
    } catch {
      /* already closed */
    }
    this.chan = null;
  }

  private hear(m: Msg) {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || m.id === this.env.id || !this.on || this.left) return;
    if (m.t === 'hello') {
      const t = this.owner ? this.hooks.playing() : null;
      if (t) this.post({ t: 'track', id: this.env.id, track: t });
    } else if (m.t === 'track') {
      if (isTrack(m.track)) this.last = m.track;
    } else if (m.t === 'own' && !this.owner) {
      this.seen = true;
      this.setAway(true);
      /* (an heir that found the lock free: now there is a tab to take over from) */
      if (this.env.locks && !this.waiting) this.lockWant();
      /* a tab that only took over yields to one ranked higher that waits (never one that got it by an act, or first) */
      if (m.how === 'inherit' && !this.heir && typeof m.rank === 'number' && this.hooks.rank() > m.rank) this.take();
    }
  }

  private won(how: How) {
    this.owner = true;
    this.how = how;
    this.seen = true;
    this.away = false;
    this.post({ t: 'own', id: this.env.id, rank: this.hooks.rank(), how });
    this.ping();
  }

  private stop() {
    if (this.owner) {
      const t = this.hooks.playing();
      if (t) this.post({ t: 'track', id: this.env.id, track: t });
    }
    this.gen++;
    this.abort?.abort();
    this.abort = null;
    this.waiting = false;
    const r = this.release;
    this.release = null;
    r?.();
    if (this.beat !== null) this.env.stopEvery(this.beat);
    if (this.confirm !== null) this.env.cancel(this.confirm);
    this.beat = this.confirm = null;
    this.unwatch?.();
    this.unwatch = null;
    if (!this.env.locks && this.owner && this.read()?.id === this.env.id) this.write(null);
    this.owner = false;
    this.how = null;
    this.away = false;
    this.close();
  }

  /* ---- Web Locks ---- */

  private ask(opts: LockOpts, g: number, grant: (lock: unknown) => How | null) {
    let p: Promise<unknown>;
    try {
      p = this.env.locks!.request(LOCK, opts, (lock) => {
        if (g !== this.gen) return undefined;
        const how = grant(lock);
        if (!how) return undefined;
        return new Promise<void>((res) => {
          this.release = res;
          this.won(how);
        });
      });
    } catch {
      this.waiting = false;
      return;
    }
    p.catch(() => g === this.gen && this.lost());
  }

  private lockWant() {
    if (this.waiting || this.owner) return;
    const g = ++this.gen;
    this.waiting = true;
    this.ask({ ifAvailable: true }, g, (lock) => {
      if (lock) {
        this.waiting = false;
        /* free: this tab plays, or (an heir) there is nothing to take over */
        if (this.heir) return null;
        return 'first';
      }
      this.seen = true;
      this.setAway(true);
      const ac = new AbortController();
      this.abort = ac;
      this.ask({ signal: ac.signal }, g, () => {
        this.waiting = false;
        this.abort = null;
        return 'inherit';
      });
      return null;
    });
  }

  /* the lock went: another tab took it, or the request failed */
  private lost() {
    const was = this.owner;
    this.owner = false;
    this.how = null;
    this.release = null;
    this.abort = null;
    this.waiting = false;
    if (!was) return;
    this.ping();
    /* (stolen: wait for it again; a request that failed is not retried until something changes) */
    if (this.on && !this.left) this.lockWant();
  }

  /* ---- the fallback: a record in localStorage ---- */

  private read(): Rec | null {
    try {
      const r = JSON.parse(this.env.storage?.getItem(REC) ?? 'null') as Rec | null;
      return r && typeof r.id === 'string' && typeof r.t === 'number' ? r : null;
    } catch {
      return null;
    }
  }

  private write(r: Rec | null) {
    try {
      if (r) this.env.storage?.setItem(REC, JSON.stringify(r));
      else this.env.storage?.removeItem(REC);
    } catch {
      /* storage can be unavailable */
    }
  }

  private recWant() {
    /* (no storage either: this tab plays, as before) */
    if (!this.env.storage) return void ((this.owner = true), (this.how = 'first'));
    this.unwatch ??= this.env.watchStorage((k) => (k === REC || k === null) && this.recLook());
    this.beat ??= this.env.every(() => this.recLook(), BEAT_MS);
    this.recLook();
  }

  private recLook() {
    if (!this.on || this.left) return;
    const r = this.read(), me = this.env.id, now = this.env.now();
    if (r && r.id !== me && isTrack(r.track)) this.last = r.track;
    const theirs = !!r && r.id !== me && now - r.t < STALE_MS;
    if (this.owner) {
      if (theirs) {
        this.owner = false;
        this.how = null;
        this.seen = true;
        this.away = true;
        this.ping();
      } else this.write({ id: me, t: now, rank: this.hooks.rank(), track: this.hooks.playing() });
      return;
    }
    if (this.confirm !== null) return;
    if (theirs) {
      this.seen = true;
      return this.setAway(true);
    }
    if (this.heir && !this.seen) return this.setAway(false);
    this.recClaim(this.seen ? 'inherit' : 'first', false);
  }

  private recClaim(how: How, now: boolean) {
    this.write({ id: this.env.id, t: this.env.now(), rank: this.hooks.rank() });
    if (now) {
      this.owner = true;
      this.how = how;
      this.away = false;
      this.post({ t: 'own', id: this.env.id, rank: this.hooks.rank(), how });
      this.beat ??= this.env.every(() => this.recLook(), BEAT_MS);
      return;
    }
    this.confirm = this.env.later(() => {
      this.confirm = null;
      if (!this.on || this.left) return;
      if (this.read()?.id === this.env.id) this.won(how);
      else this.recLook();
    }, CONFIRM_MS);
  }
}

/* the browser's: Web Locks when there are, a BroadcastChannel, localStorage, real timers */
export function browserTabEnv(): TabEnv | null {
  if (typeof window === 'undefined') return null;
  let locks: LockLike | null = null;
  try {
    const l = (navigator as { locks?: LockLike }).locks;
    locks = l && typeof l.request === 'function' ? l : null;
  } catch {
    locks = null;
  }
  let storage: StoreLike | null = null;
  try {
    storage = window.localStorage;
    storage.getItem(REC);
  } catch {
    storage = null;
  }
  return {
    id: Math.random().toString(36).slice(2, 10),
    locks,
    channel: () => (typeof BroadcastChannel !== 'undefined' ? (new BroadcastChannel(CHAN) as unknown as ChanLike) : null),
    storage,
    watchStorage: (f) => {
      const h = (e: StorageEvent) => f(e.key);
      window.addEventListener('storage', h);
      return () => window.removeEventListener('storage', h);
    },
    now: () => Date.now(),
    later: (f, ms) => window.setTimeout(f, ms),
    cancel: (h) => window.clearTimeout(h as number),
    every: (f, ms) => window.setInterval(f, ms),
    stopEvery: (h) => window.clearInterval(h as number),
  };
}
