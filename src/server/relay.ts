/* The relay for games hosted on a player's computer (shared/hosted.ts). One RelayCore per hosted game: the host app
   holds one outbound WebSocket to it (so no port forwarding), every player holds their own, and the relay pipes
   frames between them. It never reads game messages; it only counts them. Runs in the Relay Durable Object
   (worker.ts) and in the Node server (index.ts) for development.
   Cost guards (HOSTED_LIMITS): players per game, a per-player message budget, a per-game byte budget (both ways),
   the host's batch budget, the largest message, a time limit, and players waiting for the host only so long. How
   many hosted games run at once is capped where they start (server/hosted.ts).
   Passing the game on (like bonk.io): the host sends the room's checkpoint every 2 s inside its batch (frame id
   CHECKPOINT_ID; counted in the byte budget, kept, never sent on). When the host leaves (its socket closes, or 'end'
   with pass) or gives it away ('pass', Make host), the relay picks the next host: that player, else the one here
   longest who can host (signed in, said so on joining), people looking at the game before people whose tab is
   hidden. Home base is told first (onPass: the registry's host changes), then the next host gets the checkpoint and
   everyone else is told to reconnect; they wait here until the new host's room is up. Nobody able: it ends as before. */
import {
  CHECKPOINT_ID, HOSTED_BANDWIDTH_MSG, HOSTED_FLOOD_MSG, HOSTED_FULL_MSG, HOSTED_LIMITS, HOSTED_TIME_MSG, HOSTED_WAIT_MSG, HOST_LEFT_MSG, KIND_BIN, KIND_TEXT,
  bytesText, checkpointEngine, packFrames, textBytes, unpackFrames, type HostToRelay, type HostedLimits, type HostedQuery, type HostedUser, type RelayToHost, type RelayToPlayer,
} from '../shared/hosted';
import type { GroupSeat } from '../shared/groups';

interface RelaySocket {
  send(d: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

interface RelayHandlers {
  onMessage(d: string | ArrayBuffer | Uint8Array): void;
  onClose(): void;
}

interface RelayJoin {
  user: HostedUser | null;
  seat: GroupSeat | null;
  q: HostedQuery;
  /* stands for the player's network in the host's per-network bans, without telling the host their IP */
  tag: string;
}

interface Peer {
  id: number;
  sock: RelaySocket;
  join: RelayJoin;
  tokens: number;
  refilled: number;
  /* told to the host (a join sent) */
  announced: boolean;
  /* messages that came before the host did */
  early: { kind: 0 | 1; data: Uint8Array }[];
  /* their tab is hidden (they said so) */
  hidden: boolean;
}

const errorText = (msg: string) => JSON.stringify({ t: 'error', msg });

export class RelayCore {
  readonly limits: HostedLimits;
  host: RelaySocket | null = null;
  players = new Map<number, Peer>();
  /* bytes piped either way, and messages; for the report and tests */
  stats = { up: 0, down: 0, hostMsgs: 0, playerMsgs: 0, checkpoints: 0, handoffs: 0 };
  ended: string | null = null;
  /* the latest checkpoint of the room (text), and who hosts now */
  checkpoint: string | null = null;
  hostUser: HostedUser | null = null;
  /* the player picked to host next, until their room connects */
  successor: { userId: number; name: string } | null = null;
  private handoffTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private bytes: number;
  private bytesAt: number;
  private hostTokens: number;
  private hostAt: number;
  private started: number;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(
    readonly code: string,
    /* onPass: home base makes `user` this game's host (the registry); false or a throw ends the game */
    private o: { limits?: Partial<HostedLimits>; now?: () => number; onEnd?: (why: string) => void; onPass?: (user: HostedUser) => boolean | Promise<boolean> } = {},
  ) {
    this.limits = { ...HOSTED_LIMITS, ...o.limits };
    const now = this.now();
    this.started = now;
    this.bytes = this.limits.burstBytes;
    this.bytesAt = now;
    this.hostTokens = this.limits.hostMsgBurst;
    this.hostAt = now;
    this.later(() => this.end(HOSTED_TIME_MSG), this.limits.maxMs);
  }

  private now() {
    return this.o.now ? this.o.now() : Date.now();
  }

  private later(fn: () => void, ms: number) {
    const t = setTimeout(fn, ms);
    (t as { unref?: () => void }).unref?.();
    this.timers.push(t);
  }

  /* spends n bytes of the game's budget; false once it's gone (the game closes) */
  private spend(n: number) {
    const now = this.now();
    this.bytes = Math.min(this.limits.burstBytes, this.bytes + ((now - this.bytesAt) / 1000) * this.limits.bytesPerSec);
    this.bytesAt = now;
    this.bytes -= n;
    if (this.bytes >= 0) return true;
    this.end(HOSTED_BANDWIDTH_MSG);
    return false;
  }

  private toHost(m: RelayToHost) {
    try {
      this.host?.send(JSON.stringify(m));
    } catch {
      /* closing; its close event cleans up */
    }
  }

  private announce(p: Peer) {
    if (!this.host || p.announced) return;
    p.announced = true;
    this.toHost({ t: 'join', id: p.id, user: p.join.user, seat: p.join.seat, q: p.join.q, tag: p.join.tag });
    if (p.early.length) {
      try {
        this.host.send(packFrames(p.early.map((e) => ({ id: p.id, kind: e.kind, data: e.data }))));
      } catch {
        /* closing */
      }
      p.early = [];
    }
  }

  /* The host app connected. Only one at a time: a second tab is refused. While the game is passing on, only the
     player picked may (`user`: who the router says it is). */
  openHost(sock: RelaySocket, user: HostedUser | null = null): RelayHandlers | null {
    if (this.ended) {
      sock.send(errorText(this.ended));
      sock.close(1000, 'ended');
      return null;
    }
    if (this.host) {
      sock.send(errorText('This game is already hosted from another window.'));
      sock.close(1008, 'taken');
      return null;
    }
    if (this.successor && user?.id !== this.successor.userId) {
      sock.send(errorText(`The game is moving to ${this.successor.name}.`));
      sock.close(1008, 'taken');
      return null;
    }
    this.host = sock;
    this.hostUser = user;
    this.successor = null;
    if (this.handoffTimer) clearTimeout(this.handoffTimer);
    this.handoffTimer = null;
    this.toHost({ t: 'hello', limits: { maxPlayers: this.limits.maxPlayers, maxMs: this.limits.maxMs } });
    for (const p of this.players.values()) this.announce(p);
    return {
      onMessage: (d) => this.fromHost(sock, d),
      onClose: () => {
        if (this.host === sock) this.handoff(null);
      },
    };
  }

  private fromHost(sock: RelaySocket, d: string | ArrayBuffer | Uint8Array) {
    if (this.host !== sock || this.ended) return;
    const now = this.now();
    if (now - this.started > this.limits.maxMs) return this.end(HOSTED_TIME_MSG);
    this.hostTokens = Math.min(this.limits.hostMsgBurst, this.hostTokens + ((now - this.hostAt) / 1000) * this.limits.hostMsgsPerSec);
    this.hostAt = now;
    if (--this.hostTokens < 0) return this.end(HOSTED_FLOOD_MSG);
    this.stats.hostMsgs++;
    if (typeof d === 'string') {
      if (d.length > 8192) return;
      let m: HostToRelay;
      try {
        m = JSON.parse(d);
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'end') return m.pass ? this.handoff(null) : this.end(typeof m.msg === 'string' ? m.msg.slice(0, 120) : HOST_LEFT_MSG);
      const p = this.players.get(Number((m as { id?: unknown }).id));
      if (!p) return;
      if (m.t === 'pass') return this.handoff(p.id);
      if (m.t === 'kick') {
        if (typeof m.msg === 'string') this.sendTo(p, errorText(m.msg.slice(0, 120)));
        this.drop(p);
      } else if (m.t === 'signal') {
        const s = JSON.stringify({ t: 'signal', data: m.data });
        if (s.length <= 8192 && this.spend(s.length)) this.sendTo(p, s);
      }
      return;
    }
    const buf = d instanceof Uint8Array ? d : new Uint8Array(d);
    if (buf.byteLength > this.limits.hostMsgMax) return this.end('The host sent a message that was too large.');
    const frames = unpackFrames(buf);
    if (!frames) return;
    if (!this.spend(buf.byteLength)) return;
    this.stats.down += buf.byteLength;
    for (const f of frames) {
      /* the room's checkpoint: kept for the next host, not sent on */
      if (f.id === CHECKPOINT_ID) {
        if (f.kind === KIND_TEXT && f.data.byteLength <= this.limits.checkpointMax) {
          this.checkpoint = bytesText(f.data);
          this.stats.checkpoints++;
        }
        continue;
      }
      const p = this.players.get(f.id);
      if (!p) continue;
      /* a copy: the batch's buffer is shared by every frame in it */
      this.sendTo(p, f.kind === KIND_TEXT ? bytesText(f.data) : f.data.slice());
    }
  }

  private sendTo(p: Peer, d: string | Uint8Array) {
    try {
      p.sock.send(d);
    } catch {
      /* closing */
    }
  }

  /* A player connected (the router already checked who they are). */
  openPlayer(sock: RelaySocket, join: RelayJoin): RelayHandlers | null {
    if (this.ended) {
      sock.send(errorText(this.ended));
      sock.close(1000, 'ended');
      return null;
    }
    if (this.players.size >= this.limits.maxPlayers) {
      sock.send(errorText(HOSTED_FULL_MSG));
      sock.close(1013, 'full');
      return null;
    }
    let id = this.nextId;
    while (this.players.has(id)) id = (id % 65535) + 1;
    this.nextId = (id % 65535) + 1;
    const p: Peer = { id, sock, join, tokens: this.limits.msgBurst, refilled: this.now(), announced: false, early: [], hidden: false };
    this.players.set(id, p);
    if (this.host) this.announce(p);
    else
      this.later(() => {
        if (this.players.get(id) === p && !p.announced) {
          this.sendTo(p, errorText(HOSTED_WAIT_MSG));
          this.drop(p);
        }
      }, this.limits.hostWaitMs);
    return {
      onMessage: (d) => this.fromPlayer(p, d),
      onClose: () => {
        if (this.players.get(id) !== p) return;
        this.players.delete(id);
        if (p.announced) this.toHost({ t: 'leave', id });
      },
    };
  }

  private fromPlayer(p: Peer, d: string | ArrayBuffer | Uint8Array) {
    if (this.players.get(p.id) !== p || this.ended) return;
    const now = this.now();
    p.tokens = Math.min(this.limits.msgBurst, p.tokens + ((now - p.refilled) / 1000) * this.limits.msgsPerSec);
    p.refilled = now;
    if (--p.tokens < 0) {
      this.sendTo(p, errorText(HOSTED_FLOOD_MSG));
      return this.drop(p);
    }
    const data = typeof d === 'string' ? textBytes(d) : d instanceof Uint8Array ? d : new Uint8Array(d);
    if (data.byteLength > this.limits.playerMsgMax) {
      this.sendTo(p, errorText('Message too large. Disconnected.'));
      return this.drop(p);
    }
    this.stats.playerMsgs++;
    /* for the relay itself: their tab was hidden or shown */
    if (typeof d === 'string' && d.startsWith('{"t":"relay"')) {
      try {
        p.hidden = !!(JSON.parse(d) as { hidden?: unknown }).hidden;
      } catch {
        /* not for us */
      }
      return;
    }
    /* direct connections (WebRTC): an offer, answer or candidate for the host */
    if (typeof d === 'string' && d.startsWith('{"t":"signal"')) {
      let m: { data?: unknown } | null = null;
      try {
        m = JSON.parse(d);
      } catch {
        return;
      }
      if (this.host && p.announced && this.spend(data.byteLength)) this.toHost({ t: 'signal', id: p.id, data: m?.data ?? null });
      return;
    }
    if (!this.spend(data.byteLength)) return;
    this.stats.up += data.byteLength;
    const kind = typeof d === 'string' ? KIND_TEXT : KIND_BIN;
    if (!this.host || !p.announced) {
      if (p.early.length < 32) p.early.push({ kind, data: data.slice() });
      return;
    }
    try {
      this.host.send(packFrames([{ id: p.id, kind, data }]));
    } catch {
      /* closing */
    }
  }

  private drop(p: Peer) {
    if (this.players.get(p.id) !== p) return;
    this.players.delete(p.id);
    if (p.announced) this.toHost({ t: 'leave', id: p.id });
    try {
      p.sock.close(1000, 'bye');
    } catch {
      /* already closed */
    }
  }

  /* who may take over: signed in and able to host, `prefer` first, then people looking at the game, longest here first */
  private nextHost(prefer: number | null): Peer | null {
    /* (a Rust room's game goes only to a page that can run it: never to the TypeScript room, roomCheckpoint.ts) */
    const rs = checkpointEngine(this.checkpoint) === 'rs';
    const can = [...this.players.values()].filter((p) => p.join.user && p.join.q.host === '1' && (!rs || p.join.q.eng === 'rs'));
    const first = prefer !== null ? can.find((p) => p.id === prefer) : undefined;
    return first ?? can.find((p) => !p.hidden) ?? can[0] ?? null;
  }

  /* The host is gone or gave the game away (`to`: Make host): the next host takes it from the latest checkpoint, or
     the game ends if nobody can. */
  private handoff(to: number | null) {
    if (this.ended) return;
    const old = this.host;
    this.host = null;
    const next = this.checkpoint ? this.nextHost(to) : null;
    if (!next || !next.join.user) return this.end(HOST_LEFT_MSG);
    const user = next.join.user;
    const name = user.display || user.name;
    this.successor = { userId: user.id, name };
    this.stats.handoffs++;
    /* the old host (still connected when it gave the game away) hears to whom, and goes */
    if (old) {
      try {
        old.send(JSON.stringify({ t: 'passed', name } satisfies RelayToHost));
        old.close(1000, 'passed');
      } catch {
        /* already closed */
      }
    }
    const cp = this.checkpoint!;
    const go = (ok: boolean) => {
      if (this.ended || this.successor?.userId !== user.id) return;
      if (!ok) return this.end(HOST_LEFT_MSG);
      /* everyone's connection to the old room ends: the next host gets the checkpoint, the rest reconnect and wait */
      for (const p of [...this.players.values()]) {
        const m: RelayToPlayer = p === next ? { t: 'relay', host: 'you', name, cp } : { t: 'relay', host: 'moving', name };
        this.players.delete(p.id);
        this.sendTo(p, JSON.stringify(m));
        try {
          p.sock.close(1000, 'moving');
        } catch {
          /* already closed */
        }
      }
      this.handoffTimer = setTimeout(() => {
        if (!this.host && this.successor?.userId === user.id) this.end(HOST_LEFT_MSG);
      }, this.limits.hostWaitMs);
      (this.handoffTimer as { unref?: () => void }).unref?.();
    };
    try {
      const r = this.o.onPass ? this.o.onPass(user) : true;
      if (typeof r === 'boolean') go(r);
      else r.then(go, () => go(false));
    } catch {
      go(false);
    }
  }

  /* Everyone out with one message (the host left, the time limit, a budget), and the relay forgets the game. */
  end(msg: string) {
    if (this.ended) return;
    this.ended = msg;
    this.checkpoint = null;
    this.successor = null;
    if (this.handoffTimer) clearTimeout(this.handoffTimer);
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    for (const p of [...this.players.values()]) {
      this.sendTo(p, errorText(msg));
      try {
        p.sock.close(1000, 'ended');
      } catch {
        /* already closed */
      }
    }
    this.players.clear();
    const h = this.host;
    this.host = null;
    if (h) {
      try {
        h.send(errorText(msg));
        h.close(1000, 'ended');
      } catch {
        /* already closed */
      }
    }
    this.o.onEnd?.(msg);
  }
}

/* Stands for a player's network in the host's bans: a hash of their IP and the game, so it differs per game. */
export async function ipTag(ip: string, code: string) {
  if (!ip) return '';
  const d = await crypto.subtle.digest('SHA-256', textBytes(`tagballs-relay:${code}:${ip}`));
  return [...new Uint8Array(d).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* The join a relay URL asks for (/relay/<code>?spectate=1&gid=..&pw=..&group=..), cleaned. */
export function relayQuery(url: URL): HostedQuery {
  const q: HostedQuery = {};
  if (url.searchParams.get('spectate') === '1') q.spectate = '1';
  const gid = url.searchParams.get('gid') ?? '';
  if (/^[A-Za-z0-9_-]{8,40}$/.test(gid)) q.gid = gid;
  const pw = url.searchParams.get('pw') ?? '';
  if (pw) q.pw = pw.slice(0, 32);
  const group = url.searchParams.get('group') ?? '';
  if (/^[a-z0-9]{6}$/.test(group)) q.group = group;
  if (url.searchParams.get('host') === '1') q.host = '1';
  if (url.searchParams.get('eng') === 'rs') q.eng = 'rs';
  return q;
}
