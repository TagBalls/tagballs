
export type SimCfg = { ping: number; jitter: number; loss: number };
export const SIM_OFF: SimCfg = { ping: 0, jitter: 0, loss: 0 };
/* the choices in Settings (ms of added round trip, ms of jitter, % lost) */
export const PING_STEPS = [0, 50, 100, 150, 200, 300] as const;
export const JITTER_STEPS = [0, 10, 30] as const;
export const LOSS_STEPS = [0, 1, 2, 5] as const;
export const SIM_MAX = { ping: 1000, jitter: 200, loss: 50 };
/* a WebSocket loss: the stream waits about one round trip for the resend (fast retransmit), at least 60 ms */
const LOSS_STALL_MS = (ping: number) => Math.max(60, ping);

/* a socket as far as this needs: what GameClient's ClientSocket has */
type SimSocket = { readonly readyState: number; readonly lossy?: boolean; send(d: string | ArrayBuffer): void; close(): void };
type Clock = { now(): number; later(fn: () => void, ms: number): unknown };
type Item = { at: number; run: () => void; out?: object; from?: object; key?: object };
export type GameKind = 'tab' | 'run' | 'hosted' | 'private' | 'public' | 'ranked';
const KINDS: ReadonlySet<string> = new Set<GameKind>(['tab', 'run', 'hosted', 'private', 'public', 'ranked']);
/* the one answer: Add ping may apply to a game of this kind. Every kind but 'ranked'; no kind or an unknown word: no */
export const canAddPing = (kind: unknown): boolean => typeof kind === 'string' && KINDS.has(kind) && kind !== 'ranked';
/* each in-tab scenario (tabHost.ts SCENARIOS; inTab.ts holds it to that list by type): is a finish of it submitted or
   kept? course: pages/CoursePlay.tsx and pages/AdventurePlay.tsx; tutorial: POST /api/tutorial/complete. Names the
   kind only ('run' or 'tab'); both may add ping (a time with added ping can only be worse) */
export const TAB_CAN_SUBMIT = { plain: false, sandbox: false, tutorial: true, editor: false, fitting: false, course: true } as const;
/* the kind of an in-tab game, from its scenario, before its client is made. A scenario not in the table: 'run' */
export function tabGameKind(scenario: string): GameKind {
  return Object.prototype.hasOwnProperty.call(TAB_CAN_SUBMIT, scenario) && (TAB_CAN_SUBMIT as Record<string, boolean>)[scenario] === false ? 'tab' : 'run';
}
/* a state that says this is a Ranked line game (server-rs rankedmatch.rs, GameState.ranked); a rated Quick Play
   verdict does not: Add ping is allowed there */
export function saysRankedLine(lineRanked: boolean): boolean {
  return lineRanked === true;
}

class SimLink {
  /* messages go through the queue: set, or still holding some (turned off mid-game: the rest drain in order first) */
  on = false;
  /* set to something other than Off */
  active = false;
  cfg: SimCfg = { ...SIM_OFF };
  /* each live game client: may it add ping (game, gameEnd; ranked() takes one off) */
  private games = new Map<object, boolean>();
  /* messages held per game client (busy) */
  private heldOf = new WeakMap<object, number>();
  lastOnAt = -Infinity;
  /* while a held message is handed over: when it really came (clock); 0 otherwise */
  realAt = 0;
  /* counts, for tests and the readout */
  lost = 0;
  stalls = 0;
  private q: Item[] = [];
  private head = 0;
  /* per socket and direction: the last release time, so jitter never reorders */
  private lastOut = new WeakMap<object, number>();
  private lastIn = new WeakMap<object, number>();
  private stallUntil = new WeakMap<object, number>();
  private timerAt = Infinity;
  private flushed = new WeakSet<object>();
  private subs = new Set<() => void>();
  private pumping = false;
  constructor(
    private clock: Clock,
    private rand: () => number = Math.random,
  ) {}

  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }
  /* a live game may not add ping (a Ranked queue game, a kind nobody named): the setting is refused and adds nothing */
  get blocked() {
    for (const ok of this.games.values()) if (!ok) return true;
    return false;
  }
  /* adding delay now: set, and no live game is off the list */
  /* game clients made and not yet closed (lib/playLink.ts: a link's test settings last until its game closes) */
  get live() {
    return this.games.size;
  }
  get shaping() {
    return this.active && !this.blocked;
  }
  /* GameClient, per message: this game's messages go through the queue (set, or some of its own still held) */
  busy(key: object) {
    return this.active || (this.heldOf.get(key) ?? 0) > 0;
  }
  /* a link's `?ping=` (simFromUrl): waits for the next game client; that game alone gets it, and only if its kind
     may add ping. It ends with that game (gameEnd, ranked), so it never reaches a later game. The player's own set()
     replaces it */
  private urlCfg: SimCfg | null = null;
  private urlKey: object | null = null;
  fromUrl(c: Partial<SimCfg>) {
    this.urlCfg = { ...SIM_OFF, ...c };
  }
  /* false: refused (a live game may not add ping) */
  set(c: Partial<SimCfg>): boolean {
    const ok = this.apply(c);
    if (ok) {
      this.urlCfg = null;
      this.urlKey = null;
    }
    return ok;
  }
  private apply(c: Partial<SimCfg>): boolean {
    const n = { ...this.cfg, ...c };
    const next: SimCfg = { ping: clamp(n.ping, SIM_MAX.ping), jitter: clamp(n.jitter, SIM_MAX.jitter), loss: clamp(n.loss, SIM_MAX.loss) };
    const on = next.ping > 0 || next.jitter > 0 || next.loss > 0;
    if (on && this.blocked) return false;
    this.cfg = next;
    this.active = on;
    this.sync();
    if (on) this.lastOnAt = this.clock.now();
    this.emit();
    return true;
  }
  /* GameClient, as it is made: its game and whether its kind may add ping (canAddPing). Said once; never changed
     by a message except to take it off (ranked) */
  game(key: object, allowed: boolean) {
    if (this.games.has(key)) return;
    this.games.set(key, allowed);
    const url = this.urlCfg;
    this.urlCfg = null;
    if (url && allowed && this.apply(url)) this.urlKey = key;
    this.sync();
    this.emit();
  }
  /* an allowed game was told it is a Ranked line game: not allowed for good, the setting off, and everything held for
     it handed over now, in order (out first, then in), so nothing of a Ranked game waits. True: the setting was on
     (say so once). A game not allowed, or gone: nothing */
  ranked(key: object): boolean {
    if (this.games.get(key) !== true) return false;
    this.games.set(key, false);
    const was = this.active;
    this.set(SIM_OFF);
    this.flush(key);
    this.sync();
    this.emit();
    return was;
  }
  /* everything held for one game client, handed over now: its messages out in order, then its messages in in order */
  private flush(key: object) {
    const mine: Item[] = [], rest: Item[] = [];
    for (let i = this.head; i < this.q.length; i++) (this.q[i].key === key ? mine : rest).push(this.q[i]);
    this.q = rest;
    this.head = 0;
    this.heldOf.delete(key);
    for (const it of mine) if (it.out) it.run();
    for (const it of mine) if (!it.out) it.run();
    this.arm();
  }
  /* GameClient closed: it no longer counts, and what is still held for it is dropped */
  gameEnd(key: object) {
    if (!this.games.delete(key)) return;
    if (this.urlKey === key) {
      this.urlKey = null;
      this.apply(SIM_OFF);
    }
    this.drop(key);
    this.sync();
    this.emit();
  }
  /* incoming messages held for one game client, dropped (it closed) */
  drop(from: object) {
    const rest = this.q.slice(this.head).filter((it) => it.from !== from);
    for (const it of this.q.slice(this.head)) if (it.from === from && it.key) this.took(it.key);
    this.q = rest;
    this.head = 0;
    this.arm();
  }
  /* the added round trip the readout shows beside the ping (0 when off) */
  added() {
    return this.shaping ? this.cfg.ping : 0;
  }

  /* a message out: held half the round trip plus jitter, in order; sent on the socket it was sent on, if still open */
  send(ws: SimSocket, data: string | ArrayBuffer, key?: object) {
    const now = this.clock.now();
    const c = this.eff();
    if (this.shaping) this.lastOnAt = now;
    this.flushOnClose(ws);
    const at = Math.max(now + c.ping / 2 + this.jit(c), this.lastOut.get(ws) ?? 0);
    this.lastOut.set(ws, at);
    this.push(at, () => {
      if (ws.readyState === 1) ws.send(data);
    }, ws, undefined, key);
  }
  /* a message in: held the other half plus jitter, in order; a lost datagram is dropped, a lost WebSocket segment holds
     the stream behind it. `deliver` gets the same event object, with realAt set while it runs. `from`: the game client
     it is for (gameEnd drops it). What is due goes first (a hidden tab's timers lag; its message events do not). */
  recv<E extends object>(ws: SimSocket, e: E, deliver: (e: E) => void, from?: object) {
    this.pump();
    const now = this.clock.now();
    const c = this.eff();
    if (this.shaping) this.lastOnAt = now;
    const p = c.loss / 100;
    if (p > 0 && this.rand() < p) {
      if ((e as { dg?: boolean }).dg === true) {
        this.lost++;
        return;
      }
      if (ws.lossy !== true) {
        this.stalls++;
        this.stallUntil.set(ws, Math.max(this.stallUntil.get(ws) ?? 0, now + LOSS_STALL_MS(c.ping)));
      }
    }
    const at = Math.max(now + c.ping / 2 + this.jit(c), this.lastIn.get(ws) ?? 0, ws.lossy === true ? 0 : (this.stallUntil.get(ws) ?? 0));
    this.lastIn.set(ws, at);
    this.push(at, () => {
      this.realAt = now;
      try {
        deliver(e);
      } finally {
        this.realAt = 0;
      }
    }, undefined, from, from);
  }
  /* release everything due by now (the timer, and GameClient's frame start) */
  pump() {
    /* (a handler that sends or is handed a message inside a pump: the outer pump goes on, in order) */
    if (this.pumping) return;
    this.pumping = true;
    try {
      const now = this.clock.now();
      while (this.head < this.q.length && this.q[this.head].at <= now) {
        const it = this.q[this.head++];
        if (it.key) this.took(it.key);
        it.run();
      }
    } finally {
      this.pumping = false;
    }
    if (this.head > 64 && this.head * 2 > this.q.length) {
      this.q = this.q.slice(this.head);
      this.head = 0;
    }
    this.sync();
    this.arm();
  }
  /* held messages (tests) */
  get held() {
    return this.q.length - this.head;
  }

  private took(key: object) {
    const n = (this.heldOf.get(key) ?? 0) - 1;
    if (n > 0) this.heldOf.set(key, n);
    else this.heldOf.delete(key);
  }
  /* what applies now: the setting, or nothing while a live game is off the list */
  private eff(): SimCfg {
    return this.shaping ? this.cfg : SIM_OFF;
  }
  private jit(c: SimCfg) {
    return c.jitter > 0 ? this.rand() * c.jitter : 0;
  }
  /* through the queue while it adds delay or still holds some (so nothing passes what is held) */
  private sync() {
    this.on = this.shaping || this.held > 0;
  }
  private emit() {
    for (const f of this.subs) f();
  }
  /* queues are each in order; across sockets and directions, a sorted insert (almost always at the end) */
  private push(at: number, run: () => void, out?: object, from?: object, key?: object) {
    let i = this.q.length;
    while (i > this.head && this.q[i - 1].at > at) i--;
    this.q.splice(i, 0, { at, run, out, from, key });
    if (key) this.heldOf.set(key, (this.heldOf.get(key) ?? 0) + 1);
    this.arm();
  }
  private arm() {
    if (this.head >= this.q.length) {
      this.timerAt = Infinity;
      return;
    }
    const at = this.q[this.head].at;
    if (at >= this.timerAt) return;
    this.timerAt = at;
    this.clock.later(() => {
      if (this.timerAt === at) this.timerAt = Infinity;
      this.pump();
    }, Math.max(0, at - this.clock.now()));
  }
  /* a socket closed with messages still held: they go first, as TCP sends what was written before a close */
  private flushOnClose(ws: SimSocket) {
    if (this.flushed.has(ws)) return;
    this.flushed.add(ws);
    const close = ws.close.bind(ws);
    (ws as { close: () => void }).close = () => {
      const rest = this.q.splice(this.head).filter((it) => {
        if (it.out !== ws) return true;
        if (it.key) this.took(it.key);
        it.run();
        return false;
      });
      this.q.push(...rest);
      this.arm();
      close();
    };
  }
}

const clamp = (v: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);

/* the page's one link */
export const SIM = new SimLink({
  now: () => performance.now(),
  later: (fn, ms) => {
    const t = setTimeout(fn, ms);
    (t as { unref?: () => void }).unref?.();
    return t;
  },
});

/* `?ping=250&jitter=10&loss=2`: the link's own game only (the next game client made), and only where the setting is
   allowed; Off again when that game ends. Never stored */
/* a link's number, forgiving: `250`, `250ms`, `2%`, ` 10 `; anything else NaN (lib/playLink.ts says so; clamp reads 0) */
export function linkNum(v: string | null): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:ms|%)?\s*$/i.exec(v ?? '');
  return m ? Number(m[1]) : NaN;
}
function simFromUrl(search: string, link = SIM) {
  const u = new URLSearchParams(search);
  const n = (k: string) => (u.has(k) ? linkNum(u.get(k)) : 0);
  if (u.has('ping') || u.has('jitter') || u.has('loss')) link.fromUrl({ ping: n('ping'), jitter: n('jitter'), loss: n('loss') });
}
if (typeof location !== 'undefined') simFromUrl(location.search);

/* the adaptive transport measures and moves only on a connection that never ran with this on */
export const pathMayMeasure = (simSeen: boolean) => !simSeen;
/* the one line a game's chat gets if it turned out to be a Ranked line game and this was on */
export const SIM_RANKED_OFF = 'Add ping is off in Ranked.';
/* the setting's reason while a Ranked queue game is up */
export const SIM_BLOCKED = 'Not in Ranked';
