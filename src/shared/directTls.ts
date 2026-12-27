
const DIRECT_TLS_FEAT = 'direct-tls';
/* a process that takes World's retry proof (rt=) on its own TLS port (server update R2). Before it the room reads rt=
   only on the front's port: on the TLS port a second dial with a ticket the first dial already used is refused with
   the room's "That join has run out" line. World sends the proof only to a process reporting this (directRetryOk); the
   page's second dial without it is a plain one, and a refusal sends the page back to World (dialGame) */
const TLS_RETRY_FEAT = 'tls-only';
/* tls-gate (server-rs/src/gate.rs): a process says this feat in /healthz only while it is registered with its server's
   443 gate. Its direct address is then its own name on 443, wss://p<port>.<server>, which networks that allow only
   443 can reach; without the feat (no gate on that server, the gate down, no wildcard certificate yet) it is the
   process's own TLS port as before. Each answer is judged by itself, so servers and pages of both kinds mix. */
const TLS_GATE_FEAT = 'tls-gate';
export const DIRECT_TLS_PORTS = { first: 9890, last: 9911 } as const;
/* a certificate closer than this to running out: no players for that process (renewal runs at 30 days left) */
const DIRECT_CERT_DAYS = 3;
/* how long the page waits for its socket to open before its one more try (a handshake is three round trips, under
   0.5 s at 150 ms; a lost first packet resends at 1 s, so 3 s holds one resend). The join's own hold
   (RP_JOIN_HOLD_MS, shared/rustSimLive.ts) is the room's; a second try within it keeps the seat by the retry proof */
const DIRECT_WAIT_MS = 3000;
/* the pause before that try, at random in this range: a refused handshake (TLS alert 80 from a busy listener) or a
   server update's many pages do not all come back in the same instant */
const DIRECT_RETRY_MS: readonly [number, number] = [300, 700];
/* an answer older than this names no address (World asks every few seconds while busy) */
const DIRECT_FRESH_MS = 60_000;
/* a process's TLS port is its port + this (gametls.rs TB_TLS_PORT's default; DIRECT_TLS_PORTS) */
export const TLS_PORT_OFFSET = 1000;

export interface DirectTlsHealth {
  up: boolean;
  listening: boolean;
  /* the listener is turning players away now (no handshake budget, no room): no direct address meanwhile */
  refusing: boolean;
  port: number;
  certDays: number | null;
  /* joins its TLS listener handed to the room since it started (gametls.rs `handed`) */
  handed: number;
  /* second dials it has seen, by cause (df=t, c: DirectFellBack); /healthz `retried`, or `fellBack` from a build before
     server update R2; 0 from a process that does not count */
  retried: { timeout: number; closed: number };
  /* handshakes and requests it turned away since it started, every cause summed (gametls.rs `refused`) */
  refused: number;
}
/* why the page dials its goto's address a second time, its df= (one character): t the first dial did not open within
   DIRECT_WAIT_MS, c it closed or failed before opening. The room counts them (tls.retried; tls.fellBack on a build
   before the server update R2) */
type DirectFellBack = 't' | 'c';

/* a process's /healthz `tls`, as World keeps it (hostPick.ts); undefined when absent or not this shape */
export function directHealthOf(t: unknown): DirectTlsHealth | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const o = t as Record<string, unknown>;
  const port = typeof o.port === 'number' && Number.isInteger(o.port) && o.port > 0 && o.port < 65536 ? o.port : 0;
  const days = typeof o.certDays === 'number' && Number.isFinite(o.certDays) ? Math.floor(o.certDays) : null;
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
  const rt = obj(o.retried) ?? obj(o.fellBack) ?? {};
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(1e12, Math.floor(v)) : 0);
  const refused = Math.min(1e12, Object.values(obj(o.refused) ?? {}).reduce<number>((t, v) => t + count(v), 0));
  return { up: o.up === true, listening: o.listening === true, refusing: o.refusing === true, port, certDays: days, handed: count(o.handed), retried: { timeout: count(rt.timeout), closed: count(rt.closed) }, refused };
}

/* whether a process's latest /healthz (fresh and good) says its TLS port takes players now; World hands it none
   otherwise (rustRooms.ts rustProcWhy) */
export function tlsTakes(h: { ok: boolean; at: number; feats?: string[]; tls?: DirectTlsHealth } | undefined, now: number): boolean {
  if (!h || !h.ok || now - h.at > DIRECT_FRESH_MS) return false;
  const t = h.tls;
  return !!h.feats?.includes(DIRECT_TLS_FEAT) && !!t && t.up && t.listening && !t.refusing && !!t.port && t.certDays !== null && t.certDays >= DIRECT_CERT_DAYS;
}

/* whether World may send the page its retry proof for this process (TLS_RETRY_FEAT) */
export function directRetryOk(h: { feats?: string[] } | undefined): boolean {
  return !!h?.feats?.includes(TLS_RETRY_FEAT);
}

export function directFor(
  host: string,
  h: { ok: boolean; at: number; port: number | null; feats?: string[]; tls?: DirectTlsHealth } | undefined,
  now: number,
  gateOk: (name: string) => boolean = () => true,
): string | undefined {
  const m = /^wss:\/\/([a-z0-9.-]+)(?::\d{1,5})?\/p\/(\d{2,5})$/.exec(host);
  if (!m || !h || h.port !== Number(m[2]) || !tlsTakes(h, now)) return undefined;
  if (h.feats!.includes(TLS_GATE_FEAT) && gateOk(m[1])) return `wss://p${m[2]}.${m[1]}`;
  return `wss://${m[1]}:${h.tls!.port}`;
}

export function directOn(direct: unknown, base: string): boolean {
  if (typeof direct !== 'string' || !/^wss?:\/\//.test(base)) return false;
  /* (the base's host as URL reads it: a base with user@ or another odd form names no server here) */
  let b: URL;
  try {
    b = new URL(base);
  } catch {
    return false;
  }
  const host = b.hostname;
  if (b.username || b.password || !/^[a-z0-9.-]+$/.test(host)) return false;
  const own = /^wss:\/\/([a-z0-9.-]+):\d{2,5}$/.exec(direct);
  if (own) return own[1] === host;
  const port = /^\/p\/(\d{2,5})$/.exec(b.pathname)?.[1];
  return !!port && direct === `wss://p${port}.${host}`;
}

/* The address for the page's second dial (`df`, why): the same address with df= and World's retry proof (rt=) when
   World sent one of the right shape (none: the second join runs out if the first reached the room, and the page's way
   back places it again). */
function directRetry(url: URL, retry: unknown, df: DirectFellBack): string {
  const proof = typeof retry === 'string' && /^[A-Za-z0-9_-]{43}$/.test(retry) ? retry : '';
  const u = new URL(url.href);
  u.searchParams.delete('rt');
  u.searchParams.delete('df');
  return `${u.href}${u.search ? '&' : '?'}${[`df=${df}`, proof ? `rt=${proof}` : ''].filter(Boolean).join('&')}`;
}

/* a room's join refusal: its first frame `{"t":"error",...}` (net.rs reject) */
function refusal(data: unknown): boolean {
  return typeof data === 'string' && data.length < 512 && data.startsWith('{"t":"error"');
}

/* a WebSocket as the dial below needs it (the browser's, or a test's) */
interface DirectSock {
  onopen: ((e: never) => void) | null;
  onclose: ((e: never) => void) | null;
  onmessage: ((e: never) => void) | null;
  close(): void;
}
export function dialGame<S extends DirectSock>(o: {
  url: string;
  retry?: unknown;
  move: (url: string) => S;
  current: (s: S) => boolean;
  back: (s: S, ev: never) => boolean;
  waitMs?: number;
  pause?: () => number;
}) {
  const wait = o.waitMs ?? DIRECT_WAIT_MS;
  const pause = o.pause ?? (() => DIRECT_RETRY_MS[0] + Math.random() * (DIRECT_RETRY_MS[1] - DIRECT_RETRY_MS[0]));
  const tryOnce = (to: string, second: boolean) => {
    const d = o.move(to);
    const { onopen, onclose, onmessage } = d;
    let settled = false;
    const giveUp = (why: DirectFellBack, ev: never) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      d.onopen = d.onclose = d.onmessage = null;
      try { d.close(); } catch { /* (already closed) */ }
      if (!o.current(d)) return;
      if (!second) {
        setTimeout(() => { if (o.current(d)) tryOnce(directRetry(new URL(o.url), o.retry, why), true); }, pause());
        return;
      }
      if (!o.back(d, ev)) onclose?.call(d, ev);
    };
    const timer = setTimeout(() => giveUp('t', { code: 4000, reason: 'not open in time' } as never), wait);
    d.onopen = (e: never) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      d.onopen = onopen;
      let heard = false;
      d.onmessage = (e: never) => {
        /* (the second dial refused by the room, its first frame an error: the ticket was used by the first dial and the
           room took no retry proof (a process before TLS_RETRY_FEAT, or the proof out of its window): the way back,
           where World places the join again; with no way back left the page shows the room's line) */
        if (!heard && second && refusal((e as { data?: unknown }).data) && o.current(d)) {
          heard = true;
          d.onopen = d.onclose = d.onmessage = null;
          try { d.close(); } catch { /* (already closed) */ }
          const ev = { code: 4001, reason: 'retry refused' } as never;
          if (o.back(d, ev)) return;
          onmessage?.call(d, e);
          onclose?.call(d, ev);
          return;
        }
        heard = true;
        d.onmessage = onmessage;
        onmessage?.call(d, e);
      };
      /* (before the first message: the way back, as for a socket that never opened) */
      d.onclose = (ev: never) => {
        if (!heard && o.back(d, ev)) return;
        onclose?.call(d, ev);
      };
      onopen?.call(d, e);
    };
    d.onclose = (ev: never) => giveUp('c', ev);
  };
  tryOnce(o.url, false);
}
