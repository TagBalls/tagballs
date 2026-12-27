import type { OnlineData, SocialPoll } from '../shared/social';
import { PULSE_REFRESH_MS } from '../shared/pulse';

export const PRESENCE_SHARDS = 8;
/* how often a shard tells World who's on (and gets the online numbers back) */
export const SYNC_MS = 5_000;
/* the online numbers are asked for at once when the last ones are older than this */
const COUNTS_STALE_MS = 30_000;
/* a session's account, remembered this long without a poll */
const TOKEN_MS = 10 * 60_000;
/* a shard stops syncing this long after its last poll */
const ACTIVE_MS = 3 * 60_000;
/* someone already sent goes again only after this long (unless their page or flag changed) */
const RESEND_MS = 60_000;

/* FNV-1a, so a session or browser id always lands on the same shard */
export function shardOf(key: string, n = PRESENCE_SHARDS): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % n;
}

export interface PulseIn {
  /* the session token (signed in) and the cookie to show World, or a guest's browser id */
  token: string | null;
  cookie: string | null;
  gid: string | null;
  ip: string;
  game: boolean;
  page: string | null;
  auto: boolean;
  /* the change mark the page has, and whether it asks for the social poll now */
  v: string | null;
  fresh: boolean;
}

export interface PulseOut {
  online: OnlineData | null;
  social?: SocialPoll;
  v?: string;
  signedOut?: boolean;
}

interface PresenceDeps {
  /* a request to World (callWorld): the social poll, and the syncs */
  world(path: string, init?: RequestInit): Promise<Response>;
  now?(): number;
}

const GUEST_ID = /^[A-Za-z0-9_-]{8,40}$/;

export class PresenceShard {
  /* changed since the last sync: [at, page, auto] per account; [at, ip, game, page, auto] per guest */
  private accounts = new Map<number, [number, string | null, number]>();
  private guests = new Map<string, [number, string, number, string | null, number]>();
  /* session token -> account */
  private tokens = new Map<string, { uid: number; at: number }>();
  /* each account's change count (bumps from World) and when it was last seen here */
  private ver = new Map<number, number>();
  private lastSeen = new Map<number, number>();
  /* a restart makes every mark from before it stale */
  readonly epoch = Math.random().toString(36).slice(2, 8);
  private counts: { data: OnlineData; at: number } | null = null;
  /* what World last got for each one, and when it was sent: [sent at, page, auto] / [sent at, ip, game, page, auto] */
  private sentA = new Map<number, [number, string | null, number]>();
  private sentG = new Map<string, [number, string, number, string | null, number]>();
  private syncing: Promise<void> | null = null;
  lastPulse = 0;

  constructor(private deps: PresenceDeps) {}

  private now() {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private mark(uid: number, at: number) {
    return `${this.epoch}.${this.ver.get(uid) ?? 0}.${Math.floor(at / 1000).toString(36)}`;
  }

  /* is the page's mark still good for this account? */
  private markOk(uid: number, v: string | null, now: number) {
    if (!v) return false;
    const [ep, n, t] = v.split('.');
    if (ep !== this.epoch || Number(n) !== (this.ver.get(uid) ?? 0)) return false;
    const at = parseInt(t ?? '', 36) * 1000;
    return Number.isFinite(at) && now - at < PULSE_REFRESH_MS;
  }

  async pulse(p: PulseIn): Promise<PulseOut> {
    const now = this.now();
    this.lastPulse = now;
    const out: PulseOut = { online: null };
    if (p.token) {
      const known = this.tokens.get(p.token);
      const uid = known && now - known.at < TOKEN_MS ? known.uid : null;
      if (uid !== null) {
        known!.at = now;
        this.accounts.set(uid, [now, p.page, p.auto ? 1 : 0]);
        this.lastSeen.set(uid, now);
      }
      if (uid === null || p.fresh || !this.markOk(uid, p.v, now)) {
        /* the poll from World: read the change count first, so a change during the call asks again next time */
        const before = uid !== null ? (this.ver.get(uid) ?? 0) : 0;
        const q = new URLSearchParams();
        if (p.page) q.set('p', p.page);
        if (p.auto) q.set('auto', '1');
        const res = await this.deps
          .world(`https://world/api/social?${q}`, { headers: { cookie: p.cookie ?? '', 'x-tb-pulse': '1', 'cf-connecting-ip': p.ip } })
          .catch(() => null);
        if (res?.status === 401) {
          if (p.token) this.tokens.delete(p.token);
          out.signedOut = true;
        } else if (res?.ok) {
          const id = Number(res.headers.get('x-tb-uid'));
          out.social = (await res.json()) as SocialPoll;
          if (Number.isInteger(id) && id > 0) {
            this.tokens.set(p.token, { uid: id, at: now });
            this.lastSeen.set(id, now);
            /* World marked them online itself (the social poll does) */
            const was = uid === id ? before : (this.ver.get(id) ?? 0);
            out.v = `${this.epoch}.${was}.${Math.floor(now / 1000).toString(36)}`;
          }
        }
        /* World didn't answer: keep the page's mark, it asks again next time */
      } else out.v = p.v ?? undefined;
    } else if (p.gid && GUEST_ID.test(p.gid)) {
      this.guests.set(p.gid, [now, p.ip.slice(0, 64), p.game ? 1 : 0, p.page, p.auto ? 1 : 0]);
    }
    if (!this.counts || now - this.counts.at > COUNTS_STALE_MS) await this.sync(true).catch(() => {});
    out.online = this.counts?.data ?? null;
    return out;
  }

  /* World: these accounts' social polls changed. Every shard hears every change; only accounts polling here are kept
     (anyone else asks World on their first poll here anyway). */
  bump(uids: number[]) {
    for (const u of uids) if (this.lastSeen.has(u)) this.ver.set(u, (this.ver.get(u) ?? 0) + 1);
  }

  /* Sends World what changed since the last sync (due: new, changed, or last sent RESEND_MS ago); takes back the online
     numbers. Nothing due: no call, unless `counts` (a poll wants the online numbers). One at a time. */
  sync(counts = false): Promise<void> {
    this.syncing ??= (async () => {
      const now = this.now();
      const accounts = new Map<number, [number, string | null, number]>(), guests = new Map<string, [number, string, number, string | null, number]>();
      for (const [k, v] of this.accounts) {
        const was = this.sentA.get(k);
        if (!was || was[1] !== v[1] || was[2] !== v[2] || now - was[0] >= RESEND_MS) accounts.set(k, v);
      }
      for (const [k, v] of this.guests) {
        const was = this.sentG.get(k);
        if (!was || was[1] !== v[1] || was[2] !== v[2] || was[3] !== v[3] || was[4] !== v[4] || now - was[0] >= RESEND_MS) guests.set(k, v);
      }
      if (!accounts.size && !guests.size && !counts) return;
      /* (the rest wait here: a newer poll replaces them, and they go once due) */
      for (const k of accounts.keys()) this.accounts.delete(k);
      for (const k of guests.keys()) this.guests.delete(k);
      const body = {
        accounts: [...accounts].map(([id, [at, page, auto]]) => [id, at, page, auto]),
        guests: [...guests].map(([id, [at, ip, game, page, auto]]) => [id, at, ip, game, page, auto]),
      };
      try {
        const res = await this.deps.world('https://world/__internal/presence-sync', { method: 'POST', body: JSON.stringify(body) });
        if (!res.ok) throw new Error(`presence sync: ${res.status}`);
        const r = (await res.json()) as { online: OnlineData };
        this.counts = { data: r.online, at: this.now() };
        for (const [k, v] of accounts) this.sentA.set(k, [now, v[1], v[2]]);
        for (const [k, v] of guests) this.sentG.set(k, [now, v[1], v[2], v[3], v[4]]);
      } catch (e) {
        /* World didn't take it: keep what changed for the next sync (newer marks win) */
        for (const [k, v] of accounts) if (!this.accounts.has(k)) this.accounts.set(k, v);
        for (const [k, v] of guests) if (!this.guests.has(k)) this.guests.set(k, v);
        throw e;
      }
    })().finally(() => (this.syncing = null));
    return this.syncing;
  }

  /* the alarm's work: sync, forget old sessions and marks; true while it should keep waking */
  async tick(): Promise<boolean> {
    const now = this.now();
    await this.sync().catch(() => {});
    for (const [t, k] of this.tokens) if (now - k.at > TOKEN_MS) this.tokens.delete(t);
    for (const [k, v] of this.sentA) if (now - v[0] > TOKEN_MS) this.sentA.delete(k);
    for (const [k, v] of this.sentG) if (now - v[0] > TOKEN_MS) this.sentG.delete(k);
    for (const [u, at] of this.lastSeen)
      if (now - at > TOKEN_MS) {
        this.lastSeen.delete(u);
        this.ver.delete(u);
      }
    return now - this.lastPulse < ACTIVE_MS;
  }

  }

/* The shard's HTTP face (the Presence object, worker.ts): POST /pulse (PulseIn), POST /bump {uids}. */
export async function presenceCall(shard: PresenceShard, req: Request): Promise<Response> {
  const p = new URL(req.url).pathname;
  if (p === '/pulse' && req.method === 'POST') {
    const b = (await req.json().catch(() => null)) as PulseIn | null;
    if (!b) return Response.json({ error: 'bad pulse' }, { status: 400 });
    return Response.json(await shard.pulse(b));
  }
  if (p === '/bump' && req.method === 'POST') {
    const b = (await req.json().catch(() => null)) as { uids?: number[] } | null;
    shard.bump(Array.isArray(b?.uids) ? b!.uids.slice(0, 10_000) : []);
    return Response.json({ ok: true });
  }
  return Response.json({ error: 'not found' }, { status: 404 });
}
