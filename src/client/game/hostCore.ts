import type { MapDef } from '../../shared/map';
import { BUILTIN_BY_ID } from '../../shared/maps';
import type { ConnHandlers, UserLite } from '../../server/hostTypes';
import type { GroupSeat } from '../../shared/groups';
import {
  CHECKPOINT_ID, HOSTED_LIMITS, HOST_ENDED_MSG, KIND_BIN, KIND_TEXT, bytesText, hostNowMsg, packFrames, textBytes, unpackFrames, type Frame, type HostedQuery, type HostedUser, type RelayToHost,
} from '../../shared/hosted';
import { CHECKPOINT_MAX, CHECKPOINT_V_RS, type RoomCheckpoint } from '../../shared/checkpoint';
import { roomRsFailKind } from '../../server/rsRoomSource';
import { RS_MAP_ENGINE, RS_PHASES, RsHost, rsRoomForGame, type RsGameSpec, type RsHandlers, type RsRoom, type RsWho } from '../../server/rsRoom';
import { BOT_POLICY_LIVE } from '../../shared/botPolicyLive';
import { cantLoadMsg, cantPlayMsg, rustLocalWaitMs } from '../../shared/rustLocalOnly';
import { levelForXp } from '../../shared/protocol';
import { cleanCosmetics } from '../../shared/unlocks';
import { devHostRoom } from './devHostRoom';

const OPEN = 1;

/* what the desktop app's LAN server tells the hosting page (desktop/src/preload.js) */
export type LanHostEvent = { t: 'open'; id: number; query: string; ip: string } | { t: 'msg'; id: number; data: string | Uint8Array } | { t: 'close'; id: number };

export interface HostStatus {
  relay: 'connecting' | 'up' | 'down';
  lan: { port: number; addrs: string[] } | null;
  lanError?: string;
  relayError?: string;
  /* people connected each way (not you) */
  viaRelay: number;
  viaLan: number;
  /* ticks in the last second (60 when all is well), and the longest gap between two ticks in it (ms) */
  hz?: number;
  gapMs?: number;
  /* players (room ids) who could take the game over (Make host) */
  hostable?: number[];
  /* you gave the game to this person (Make host): rejoin as a player */
  passed?: string;
  /* the Rust room runs the game, or the pick is under way */
  runsOn?: 'rust' | 'picking';
}

export interface HostCoreOpts {
  code: string;
  map: MapDef;
  name: string;
  me: UserLite;
  /* the relay's address (wss://<site>/relay/<code>?role=host) */
  relayUrl: string;
  /* taking over a game someone else hosted: the room as it was (server/roomCheckpoint.ts) */
  checkpoint?: RoomCheckpoint;
  /* the host's secret from POST /api/hosted (server/hosted.ts): sent with every check-in, so only this app can bring
     the game back after home base restarts; a passed-on game gets its own from its first check-in */
  secret?: string;
  /* (tests) the Rust room's Math.random seed (else a fresh one) */
  rsSeed?: number;
}

/* how long a game taken over from a Rust room's checkpoint waits for the module (players wait for the next host
   HOSTED_LIMITS.hostWaitMs) */
const RS_TAKEOVER_WAIT_MS = 15_000;
/* a game taken over whose room's module never came here */
const HOSTED_RS_REFUSED = 'This game can’t move to this computer.';

/* what the core needs from where it runs */
interface HostEnv {
  onStatus(s: HostStatus): void;
  /* a LAN player's socket lives in the desktop app, reached through the page */
  lanSend(id: number, data: string | Uint8Array): void;
  lanKick(id: number): void;
}

/* a connection as the core sees it (a remote player's end) */
interface Conn {
  send(data: string | Uint8Array): void;
  isOpen(): boolean;
  close(): void;
}

/* the host's own client, as the core sees it */
interface SelfLink {
  deliver(data: string | Uint8Array): void;
  drop(): void;
}

/* plain JSON calls to our API (the page's lib/api reads settings and storage, which a worker doesn't have) */
async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status}).`);
  return data as T;
}

export async function mapDefFor(id: string): Promise<MapDef | null> {
  if (BUILTIN_BY_ID[id]) return BUILTIN_BY_ID[id];
  return call<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}`).then((r) => r.map, () => null);
}

interface Remote {
  key: string;
  id: number;
  via: 'relay' | 'lan';
  conn: Conn;
  h: ConnHandlers | null;
  /* (the Rust room) its connection there */
  rs?: RsHandlers & { conn(): number };
  early: (string | ArrayBuffer)[];
  closed: boolean;
  /* signed in and able to take over hosting (Make host, or the next host when you leave) */
  canHost: boolean;
}

export class HostCore {
  readonly code: string;
  status: HostStatus = { relay: 'connecting', lan: null, viaRelay: 0, viaLan: 0 };
  stopped = false;
  private seats = new Map<string, GroupSeat>();
  private remotes = new Map<string, Remote>();
  private relay: WebSocket | null = null;
  private relayTries = 0;
  private outbox: Frame[] = [];
  private flushing = false;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private ticks = 0;
  private lastTick = 0;
  private gap = 0;
  /* the Rust room running this game, once picked; `picking`: the pick under way (joins wait) */
  rs: RsHost | null = null;
  /* (development builds) the tests' handle on the Rust room (game/devHostRoom.ts; hosted.ts room) */
  dev: unknown = undefined;
  private picking: Promise<void> | null = null;

  constructor(private o: HostCoreOpts, private env: HostEnv) {
    this.code = o.code;
    const note = hostNowMsg(o.me.display || o.me.name);
    /* (a TypeScript room's checkpoint, v 1, read by the Rust room as its own: one shape) */
    const cp = o.checkpoint && o.checkpoint.eng !== 'rs' ? ({ ...o.checkpoint, v: CHECKPOINT_V_RS, eng: 'rs' } as RoomCheckpoint) : o.checkpoint;
    this.picking = this.pick(cp).then((got) => {
      this.picking = null;
      let rs = got;
      if (this.stopped) return void rs?.close();
      /* (a checkpoint the room doesn't load: the game goes on fresh from its settings and name, people rejoin) */
      if (rs && cp && !rs.load(cp, note, Date.now())) console.info('Hosted game taken over fresh: the Rust room did not load the checkpoint');
      if (!rs) {
        this.halt();
        return;
      }
      this.rs = new RsHost(rs, { user: async () => o.me, hold: true, map: (id) => mapDefFor(id), onStep: () => this.counted() });
      /* (development builds: the tests' handle on it, game/devHostRoom.ts) */
      this.dev = devHostRoom(this.rs);
      this.emit();
    });
  }

  /* The Rust room for this game: as asked (a checkpoint's settings, rules and name; what the site's gate flags plays
     anyway), else the map alone (its plain form), else null with the reason in status.relayError. A fresh game whose
     module is late waits for it (RUST_LOCAL_WAIT_MS, tried once more); a game taken over waits RS_TAKEOVER_WAIT_MS. */
  private async pick(cp: RoomCheckpoint | undefined): Promise<RsRoom | null> {
    const o = this.o;
    let whyNot: { why: string; late: boolean } | null = null;
    const why = (w: string, late: boolean) => void (whyNot = { why: w, late });
    const wait = cp ? { waitMs: RS_TAKEOVER_WAIT_MS } : { waitMs: rustLocalWaitMs(), retry: true };
    const gap = (w: string) => console.info(`Hosted game on the Rust room without full support: ${w}`);
    const spec = (plain: boolean): RsGameSpec => {
      const { rules, ...rest } = (cp && !plain ? cp.settings : {}) as Record<string, unknown> & { rules?: Record<string, unknown> };
      return { map: o.map, isPrivate: true, name: cp ? cp.name : o.name, id: 'r1', code: o.code, region: 'local', ...(cp && !plain ? { settings: rest, rules: rules ?? {} } : {}), botPolicy: BOT_POLICY_LIVE };
    };
    const asked = await rsRoomForGame(spec(false), { seed: o.rsSeed, maps: true, why, gap, ...wait });
    if (asked || this.stopped) return asked;
    const w1 = whyNot as { why: string; late: boolean } | null;
    /* (the room refused the map, RS_MAP_ENGINE: the one line, not started; its plain form is the same map) */
    if (w1?.why === RS_MAP_ENGINE) {
      console.info(`Hosted game not started: ${w1.why}`);
      this.status.relayError = RS_MAP_ENGINE;
      return null;
    }
    if (w1 && !w1.late) {
      /* (the plain form: the map alone, the checkpoint's settings left out) */
      const plain = await rsRoomForGame(spec(true), { seed: o.rsSeed, maps: true, why, gap, ...wait });
      if (plain) {
        console.info(`Hosted game in its plain form: ${w1.why}`);
        return plain;
      }
    }
    const w = w1 ?? { why: 'the room refused to start', late: false };
    console.info(`Hosted game not started: ${w.why}`);
    this.status.relayError = w.late ? (cp ? HOSTED_RS_REFUSED : cantLoadMsg(roomRsFailKind())) : w.why === RS_MAP_ENGINE ? RS_MAP_ENGINE : cantPlayMsg(w.why);
    return null;
  }

  private counted() {
    const now = performance.now();
    if (this.lastTick) this.gap = Math.max(this.gap, now - this.lastTick);
    this.lastTick = now;
    this.ticks++;
  }

  /* 'rust' once the Rust room plays, or 'picking' while the module comes */
  get runsOn(): 'rust' | 'picking' {
    return this.rs ? 'rust' : 'picking';
  }

  /* the ball a remote drives, 0 none */
  private rsPid(r: Remote) {
    const c = r.rs?.conn() ?? 0;
    return c && this.rs ? this.rs.rs.pid(c) : 0;
  }

  private emit() {
    const rs = [...this.remotes.values()];
    this.status = { ...this.status, viaRelay: rs.filter((r) => r.via === 'relay').length, viaLan: rs.filter((r) => r.via === 'lan').length, hostable: this.hostable(), runsOn: this.runsOn };
    this.env.onStatus(this.status);
  }

  /* room ids of the people who could take over (signed in, a browser that can host, through the relay) */
  private hostable() {
    const out: number[] = [];
    for (const r of this.remotes.values()) {
      if (r.via !== 'relay' || !r.canHost || r.closed) continue;
      const pid = this.rsPid(r);
      if (pid) out.push(pid);
    }
    return out;
  }

  /* the room's checkpoint into the next batch to the relay, which keeps the latest for the next host */
  private checkpoint() {
    if (this.stopped || this.relay?.readyState !== OPEN || !this.rs) return;
    const text = this.rsCheckpoint();
    if (!text) return;
    this.outbox.push({ id: CHECKPOINT_ID, kind: KIND_TEXT, data: textBytes(text) });
    if (!this.flushing) {
      this.flushing = true;
      queueMicrotask(this.flush);
    }
  }

  /* the Rust room's checkpoint as the text the host sends (the map's definition left out if the whole thing wouldn't
     fit) */
  private rsCheckpoint(): string | null {
    let s = this.rs!.scenario((rs) => rs.save(Date.now(), (id) => !!BUILTIN_BY_ID[id]));
    if (s && s.length > CHECKPOINT_MAX) {
      const cp = JSON.parse(s) as RoomCheckpoint;
      delete cp.map.def;
      s = JSON.stringify(cp);
    }
    return s && s.length <= CHECKPOINT_MAX ? s : null;
  }

  /* Make host: the game goes to player `playerId` (a room id), from a checkpoint taken now. */
  passTo(playerId: number) {
    const r = this.rs ? [...this.remotes.values()].find((x) => x.via === 'relay' && x.canHost && !x.closed && this.rsPid(x) === playerId) : undefined;
    if (!r || this.relay?.readyState !== OPEN) return false;
    this.checkpoint();
    this.flush();
    this.relay.send(JSON.stringify({ t: 'pass', id: r.id }));
    return true;
  }

  /* Opens the relay and starts the check-ins and the tick-rate count. */
  start() {
    this.openRelay();
    const loop = () => {
      this.beat();
      if (!this.stopped) this.timers.push(setTimeout(loop, HOSTED_LIMITS.beatMs));
    };
    loop();
    /* one checkpoint every 2 s rides in a tick's batch (no extra message), only while someone could take over */
    const cps = setInterval(() => {
      if (this.stopped) return clearInterval(cps);
      if ([...this.remotes.values()].some((r) => r.canHost)) this.checkpoint();
    }, HOSTED_LIMITS.checkpointMs);
    this.timers.push(cps as unknown as ReturnType<typeof setTimeout>);
    const rate = setInterval(() => {
      if (this.stopped) return clearInterval(rate);
      this.status.hz = this.ticks;
      this.status.gapMs = Math.round(this.gap);
      this.ticks = 0;
      this.gap = 0;
      this.emit();
    }, 1000);
    this.timers.push(rate as unknown as ReturnType<typeof setTimeout>);
  }

  /* checks in: still here, the LAN addresses, and what's on (the group page and joiners read it) */
  beat() {
    if (this.stopped) return;
    /* (the room's map, phase and people from its peek; while it is picked, the map it starts on) */
    const pk = this.rs?.scenario((rs) => rs.peek()) ?? null;
    const what = pk
      ? { map: pk.map ?? this.o.map.name, phase: RS_PHASES[pk.phase] ?? 'warmup', humans: pk.players.filter((p) => !p.bot && !p.spare).length }
      : { map: this.o.map.name, phase: 'warmup', humans: 0 };
    void call<{ secret?: string }>(`/hosted/${this.code}/beat`, 'POST', {
      lan: this.status.lan?.addrs.map((a) => `${a}:${this.status.lan!.port}`) ?? [], ...what,
      secret: this.o.secret,
    }).then((r) => {
      if (typeof r.secret === 'string') this.o.secret = r.secret;
    }, () => {});
  }

  /* You, through an in-page (or worker message) link: no network in between. Returns your end's handlers. */
  connectSelf(link: SelfLink): ConnHandlers {
    if (this.picking) return this.later(() => this.connectSelf(link));
    /* (a game that stopped before it started, nothing here able to play it: you're told why) */
    if (this.stopped || !this.rs) {
      if (this.status.relayError) link.deliver(JSON.stringify({ t: 'error', msg: this.status.relayError }));
      link.drop();
      return { onMessage: () => {}, onClose: () => {} };
    }
    const me = this.o.me;
    return this.rs.connectSelf({ deliver: (d) => link.deliver(d), drop: () => link.drop() }, { user: me.id > 0 ? this.rsUser(me as HostedUser) : null, host: true });
  }

  /* ---------- the relay ---------- */

  private openRelay() {
    if (this.stopped) return;
    const ws = new WebSocket(this.o.relayUrl);
    ws.binaryType = 'arraybuffer';
    this.relay = ws;
    this.status.relay = 'connecting';
    this.emit();
    ws.onopen = () => {
      this.relayTries = 0;
      this.status.relay = 'up';
      this.emit();
    };
    ws.onmessage = (e) => this.fromRelay(e.data as string | ArrayBuffer);
    ws.onclose = () => {
      if (this.relay !== ws) return;
      this.relay = null;
      for (const r of [...this.remotes.values()]) if (r.via === 'relay') this.gone(r);
      this.status.relay = 'down';
      this.emit();
      /* a blip: try again a few times (people on the relay rejoin; you and LAN players keep playing) */
      if (!this.stopped && this.relayTries++ < 5) this.timers.push(setTimeout(() => this.openRelay(), 2000 * this.relayTries));
    };
  }

  private fromRelay(d: string | ArrayBuffer) {
    if (typeof d !== 'string') {
      const frames = unpackFrames(new Uint8Array(d));
      for (const f of frames ?? []) {
        const r = this.remotes.get(`r:${f.id}`);
        if (r) this.deliver(r, f.kind === KIND_TEXT ? bytesText(f.data) : f.data.slice().buffer);
      }
      return;
    }
    let m: RelayToHost | { t: 'error'; msg: string };
    try {
      m = JSON.parse(d);
    } catch {
      return;
    }
    if (m.t === 'passed') {
      /* Make host went through: this room is done, its players are reconnecting to theirs */
      this.status.passed = String(m.name).slice(0, 40);
      this.halt();
      return;
    }
    if (m.t === 'join') {
      this.admit(`r:${m.id}`, m.id, 'relay', m.user, m.seat, m.q, m.tag);
    } else if (m.t === 'leave') {
      const r = this.remotes.get(`r:${m.id}`);
      if (r) this.gone(r);
    } else if (m.t === 'error') {
      /* the relay refused or closed us (not the host, a time limit, a budget): no point trying again */
      this.status.relayError = m.msg;
      this.relayTries = 99;
      this.emit();
    }
  }

  private flush = () => {
    this.flushing = false;
    if (!this.outbox.length) return;
    const batch = packFrames(this.outbox);
    this.outbox = [];
    if (this.relay?.readyState === OPEN) this.relay.send(batch as Uint8Array<ArrayBuffer>);
  };

  /* ---------- the LAN (desktop app, through the page) ---------- */

  /* the app's LAN server opened (or couldn't) */
  setLan(r: { port: number; addrs: string[] } | { error: string }) {
    if (this.stopped) return;
    if ('error' in r) this.status.lanError = r.error;
    else {
      this.status.lan = r;
      /* at once, so people joining now find the LAN address */
      this.beat();
    }
    this.emit();
  }

  async lanEvent(e: LanHostEvent) {
    const key = `l:${e.id}`;
    if (e.t === 'msg') {
      const r = this.remotes.get(key);
      if (r) this.deliver(r, typeof e.data === 'string' ? e.data : e.data.slice().buffer);
      return;
    }
    if (e.t === 'close') {
      const r = this.remotes.get(key);
      if (r) this.gone(r);
      return;
    }
    /* open: the player's app brought a ticket; the server says who they are (an old or missing ticket: a guest) */
    const q = new URLSearchParams(e.query);
    const ticket = q.get('ticket') ?? '';
    const who = ticket
      ? await call<{ user: HostedUser | null; seat: GroupSeat | null }>(`/hosted/${this.code}/redeem`, 'POST', { ticket }).catch(() => ({ user: null, seat: null }))
      : { user: null, seat: null };
    const hq: HostedQuery = {};
    if (q.get('spectate') === '1') hq.spectate = '1';
    if (/^[A-Za-z0-9_-]{8,40}$/.test(q.get('gid') ?? '')) hq.gid = q.get('gid')!;
    if (q.get('pw')) hq.pw = q.get('pw')!.slice(0, 32);
    if (/^[a-z0-9]{6}$/.test(q.get('group') ?? '')) hq.group = q.get('group')!;
    this.admit(key, e.id, 'lan', who.user, who.seat, hq, `lan-${e.ip}`);
  }

  /* a connection made while the room is picked: its messages wait, then go to the room that plays */
  private later(make: () => ConnHandlers): ConnHandlers {
    let h: ConnHandlers | null = null, closed = false;
    const early: (string | ArrayBuffer | Uint8Array)[] = [];
    void this.picking!.then(() => {
      if (closed || this.stopped) return;
      h = make();
      for (const m of early.splice(0)) h.onMessage(m);
    });
    return {
      onMessage: (d) => {
        if (closed) return;
        if (h) h.onMessage(d);
        else if (early.length < 64) early.push(d);
      },
      onClose: () => {
        if (closed) return;
        closed = true;
        h?.onClose();
      },
    };
  }

  /* an account as the Rust room seats it: its look checked as host.ts checks it at a join (cleanCosmetics) */
  private rsUser(u: HostedUser): RsWho['user'] {
    const level = levelForXp(u.xp);
    return { ...u, cosmetics: cleanCosmetics(u.cosmetics as never, level, u.owned) } as unknown as RsWho['user'];
  }

  /* ---------- seating a remote player ---------- */

  private admit(key: string, id: number, via: 'relay' | 'lan', user: HostedUser | null, seat: GroupSeat | null, q: HostedQuery, tag: string) {
    if (this.stopped) return;
    const old = this.remotes.get(key);
    if (old) this.gone(old);
    const r: Remote = {
      key, id, via, h: null, early: [], closed: false, canHost: via === 'relay' && !!user && q.host === '1',
      conn: {
        send: (data) => {
          if (r.closed) return;
          if (via === 'lan') return this.env.lanSend(id, data);
          this.outbox.push({ id, kind: typeof data === 'string' ? KIND_TEXT : KIND_BIN, data: typeof data === 'string' ? textBytes(data) : data });
          if (!this.flushing) {
            this.flushing = true;
            queueMicrotask(this.flush);
          }
        },
        isOpen: () => !r.closed && (via === 'lan' || this.relay?.readyState === OPEN),
        close: () => {
          if (r.closed) return;
          r.closed = true;
          if (via === 'lan') this.env.lanKick(id);
          else {
            this.flush();
            if (this.relay?.readyState === OPEN) this.relay.send(JSON.stringify({ t: 'kick', id }));
          }
          queueMicrotask(() => this.gone(r));
        },
      },
    };
    this.remotes.set(key, r);
    const gkey = user ? `u:${user.id}` : q.gid ? `g:${q.gid}` : '';
    if (seat && gkey) this.seats.set(gkey, seat);
    this.emit();
    {
      /* (who they are as the relay or the LAN ticket said; the group's seat as host.ts asks for it) */
      const seat = () => {
        const s = q.group && gkey ? this.seats.get(gkey) : undefined;
        if (!s) return null;
        this.seats.delete(gkey);
        const { settings: _s, ...rest } = s;
        return rest as Record<string, unknown>;
      };
      const go = () => {
        /* (nothing plays it: the game stopped, they're let go) */
        if (r.closed || this.stopped || !this.rs) return;
        const h = this.rs.connectSelf(
          { deliver: (d) => r.conn.send(d), drop: () => r.conn.close() },
          { user: user ? this.rsUser(user) : null, gid: q.gid, spectate: q.spectate === '1', pw: q.pw, ip: tag, seat: seat(), group: q.group },
        );
        r.rs = h;
        r.h = h;
        for (const m of r.early.splice(0)) h.onMessage(m);
      };
      if (this.picking) void this.picking.then(go);
      else go();
    }
  }

  private deliver(r: Remote, d: string | ArrayBuffer) {
    if (r.closed) return;
    if (r.h) r.h.onMessage(d);
    else if (r.early.length < 64) r.early.push(d);
  }

  private gone(r: Remote) {
    if (this.remotes.get(r.key) !== r) return;
    this.remotes.delete(r.key);
    r.closed = true;
    r.h?.onClose();
    this.emit();
  }

  /* ---------- the end ---------- */

  /* the room stops here without a word to anyone (the game went on to another host) */
  private halt() {
    if (this.stopped) return;
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    const ws = this.relay;
    this.relay = null;
    ws?.close();
    this.rs?.close();
    this.emit();
  }

  /* Everyone out with `msg` ("The host ended the game.", or a limit), and the room is gone. `pass` (you're leaving):
     the relay hands the game to the next host from a checkpoint taken now, and everyone else stays in it (no
     goodbye to them); if nobody can take it, the relay ends it with "The host left.". The page ends the registry
     entry (not when passing) and the LAN server. */
  stop(msg = HOST_ENDED_MSG, pass = false) {
    if (this.stopped) return;
    if (pass && this.relay?.readyState === OPEN) {
      this.checkpoint();
      this.flush();
      this.relay.send(JSON.stringify({ t: 'end', pass: true }));
      this.halt();
      return;
    }
    for (const r of [...this.remotes.values()]) {
      r.conn.send(JSON.stringify({ t: 'error', msg }));
      r.conn.close();
    }
    this.flush();
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    const ws = this.relay;
    this.relay = null;
    if (ws?.readyState === OPEN) {
      ws.send(JSON.stringify({ t: 'end', msg }));
      ws.close(1000, 'ended');
    } else ws?.close();
    this.rs?.close();
    this.emit();
  }
}
