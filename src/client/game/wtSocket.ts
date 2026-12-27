/* A game connection over WebTransport, shaped like the WebSocket GameClient uses (ClientSocket), so the game code doesn't know which it has.
   - One reliable stream (the first bidirectional stream the page opens) carries everything that must arrive in order:
     the join's messages, chat, events, state, a key frame too big for a datagram. Each message on it: a byte (0 text,
     1 binary), its length (u32), the bytes.
   - Datagrams carry what is worth more fresh than complete: snapshots (each one whole: a frame bigger than a datagram
     goes on the stream instead, never split) and the page's inputs and acknowledgements (shared/inputBundle.ts),
     which are small. `lossy` tells GameClient to ask for acked deltas and send a packet every tick.
   - readyState 0 while connecting, 1 once the session and the stream are open, 3 when closed; onclose carries the
     room's close code and reason (1012 an update, 1013 moved), 1006 when the session failed. */
import type { ClientSocket } from './client';
import { isUpDatagram } from '../../shared/datagram';
import { SIM } from './simLink';

type Wt = {
  ready: Promise<void>;
  closed: Promise<{ closeCode?: number; reason?: string }>;
  close(i?: { closeCode?: number; reason?: string }): void;
  datagrams: { readable: ReadableStream<Uint8Array>; writable?: WritableStream<Uint8Array>; createWritable?: () => WritableStream<Uint8Array>; maxDatagramSize?: number };
  createBidirectionalStream(): Promise<{ readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }>;
};

export const wtSupported = () => typeof (globalThis as { WebTransport?: unknown }).WebTransport === 'function';
/* the session's address: the WebSocket's host, path and query (its ticket) on the room's WebTransport port, as the same
   game (a public room by its id, as the seat hold's redial) and as a move (up=1) */
export function wtUrl(ws: string, port: number, room: string | null, key?: string) {
  const u = new URL(ws);
  const to = new URL(`https://${u.hostname}:${port}${u.pathname}${u.search}`);
  /* the server's handover key instead of the join ticket (a signed-in account's ticket is past HTTP/3's 16 KB) */
  if (key) {
    to.searchParams.delete('t');
    to.searchParams.set('wk', key);
  }
  if (room) {
    to.searchParams.set('room', room);
    for (const k of ['mode', 'pings', 'not', 'map', 'seat']) to.searchParams.delete(k);
  }
  to.searchParams.set('up', '1');
  return to.href;
}

/* the way back (shared/connChoiceLive.ts): the WebSocket address this game joined with, by a move key instead of its
   ticket, as the same player (up=1); the same room-naming as wtUrl */
export function wsBackUrl(ws: string, room: string | null, key: string) {
  const to = new URL(ws);
  to.searchParams.delete('t');
  to.searchParams.set('wk', key);
  if (room) {
    to.searchParams.set('room', room);
    for (const k of ['mode', 'pings', 'not', 'map', 'seat']) to.searchParams.delete(k);
  }
  to.searchParams.set('up', '1');
  return to.href;
}

/* the longest a session's close waits for its stream's last messages */
const DRAIN_MS = 300;
/* the most a close waits for the stream's last messages to go (close) */
const FLUSH_MS = 400;
export class WtSocket implements ClientSocket {
  readyState = 0;
  binaryType: BinaryType = 'arraybuffer';
  readonly lossy = true;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onopen: ((e: Event) => void) | null = null;
  readonly url: string;
  /* counts for the corner readout and tests: datagrams sent and dropped for backpressure, big frames on the stream */
  sentDg = 0;
  dropDg = 0;
  gotDg = 0;
  private wt: Wt | null = null;
  private dgw: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private sw: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private maxDg = 1000;
  private queued: MessageEvent[] = [];
  private enc = new TextEncoder();
  private dec = new TextDecoder();
  private ended = false;

  /* hashes: the server's certificate's SHA-256 (serverCertificateHashes: a local server's own certificate) */
  constructor(url: string, hashes?: Uint8Array[]) {
    this.url = url;
    const W = (globalThis as unknown as { WebTransport: new (u: string, o?: object) => Wt }).WebTransport;
    try {
      this.wt = new W(url, {
        requireUnreliable: true,
        congestionControl: 'low-latency',
        ...(hashes?.length ? { serverCertificateHashes: hashes.map((value) => ({ algorithm: 'sha-256', value })) } : {}),
      });
    } catch {
      queueMicrotask(() => this.end(1006, 'unsupported'));
      return;
    }
    void this.start(this.wt);
  }

  private async start(wt: Wt) {
    const drained = () => Promise.race([this.reading, new Promise<void>((r) => setTimeout(r, DRAIN_MS))]);
    wt.closed.then((i) => drained().then(() => this.end(i?.closeCode ?? 1005, i?.reason ?? '')), () => drained().then(() => this.end(1006, 'failed')));
    try {
      await wt.ready;
      const s = await wt.createBidirectionalStream();
      this.sw = s.writable.getWriter();
      const dw = wt.datagrams.createWritable ? wt.datagrams.createWritable() : wt.datagrams.writable!;
      this.dgw = dw.getWriter();
      this.maxDg = wt.datagrams.maxDatagramSize ?? 1000;
      if (this.ended) return;
      this.readyState = 1;
      this.reading = this.readStream(s.readable);
      void this.readDatagrams(wt.datagrams.readable);
      this.onopen?.(new Event('open'));
    } catch {
      this.end(1006, 'failed');
    }
  }

  private reading: Promise<void> = Promise.resolve();
  /* (`dg`: it came as a datagram, the one kind a lossy link may lose: game/simLink.ts drops only these; marked only while it is on) */
  private deliver(data: string | ArrayBuffer, dg?: true) {
    const e = (dg && SIM.on ? { data, dg } : { data }) as MessageEvent;
    if (this.onmessage) this.onmessage(e);
    else this.queued.push(e);
  }
  /* (messages that came before anyone listened: GameClient sets its handlers when it moves onto this socket) */
  flushQueued() {
    for (const e of this.queued.splice(0)) this.onmessage?.(e);
  }

  private async readStream(r: ReadableStream<Uint8Array>) {
    const rd = r.getReader();
    let buf = new Uint8Array(0);
    try {
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        const all = new Uint8Array(buf.length + value.length);
        all.set(buf);
        all.set(value, buf.length);
        let o = 0;
        while (all.length - o >= 5) {
          const len = (all[o + 1] | (all[o + 2] << 8) | (all[o + 3] << 16) | (all[o + 4] << 24)) >>> 0;
          if (all.length - o - 5 < len) break;
          const body = all.subarray(o + 5, o + 5 + len);
          this.deliver(all[o] === 0 ? this.dec.decode(body) : body.slice().buffer);
          o += 5 + len;
        }
        buf = all.slice(o);
      }
    } catch {
      /* (the session's close says why) */
    }
  }

  private async readDatagrams(r: ReadableStream<Uint8Array>) {
    const rd = r.getReader();
    try {
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        this.gotDg++;
        this.deliver(value.slice().buffer, true);
      }
    } catch {
      /* closed */
    }
  }

  send(data: string | ArrayBuffer) {
    if (this.readyState !== 1) return;
    const u = typeof data === 'string' ? null : new Uint8Array(data);
    if (u && isUpDatagram(u) && u.length <= this.maxDg) {
      /* (past 16 waiting, a datagram is dropped: the next tick's packet carries what it did) */
      if ((this.dgw!.desiredSize ?? 1) <= -16) {
        this.dropDg++;
        return;
      }
      this.sentDg++;
      this.dgw!.write(u).catch(() => {});
      return;
    }
    const body = u ?? this.enc.encode(data as string);
    const f = new Uint8Array(5 + body.length);
    f[0] = u ? 1 : 0;
    const n = body.length;
    f[1] = n & 0xff;
    f[2] = (n >>> 8) & 0xff;
    f[3] = (n >>> 16) & 0xff;
    f[4] = (n >>> 24) & 0xff;
    f.set(body, 5);
    this.sw!.write(f).catch(() => {});
  }

  close() {
    if (this.ended) return;
    const wt = this.wt, sw = this.sw;
    let shut = false;
    const end = () => {
      if (shut) return;
      shut = true;
      clearTimeout(t);
      try {
        wt?.close({ closeCode: 1000, reason: '' });
      } catch {
        /* */
      }
    };
    const t = setTimeout(end, FLUSH_MS);
    if (sw) sw.close().then(end, end);
    else end();
    this.end(1000, '');
  }

  private end(code: number, reason: string) {
    if (this.ended) return;
    this.ended = true;
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}
