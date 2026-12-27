import { CLIP_MAX_BYTES, CLIP_THUMB_MAX } from '../shared/clips';
import { MAP_BYTES_LIMIT } from '../shared/mapLimits';
import { SHARE_MAX_BYTES } from '../shared/replayShares';
import { networkOf } from '../shared/network';

const BODY_DEFAULT = 1_000_000;
/* a map's JSON with room for the rest of its request (a run's log beside it: soloRuns.ts CLEAR_MAX_BODY) */
const BODY_MAP = MAP_BYTES_LIMIT + 131_072;
const BODY_CLIP = Math.ceil(CLIP_MAX_BYTES * 1.4) + CLIP_THUMB_MAX + 64_000;
const BODY_REPLAY = SHARE_MAX_BYTES;
const BODY_INTERNAL = 16_000_000;

interface BodyCapRow {
  methods: readonly string[];
  test: RegExp;
  /* bytes, or null: a route with its own capped, streamed path (never read here) */
  cap: number | null;
  why: string;
}
const W = ['POST', 'PUT', 'PATCH'];
const BODY_CAPS: readonly BodyCapRow[] = [
  { methods: ['POST'], test: /^\/api\/(?:rooms|maps|maps\/clear-check)$/, cap: BODY_MAP, why: 'a map (MAP_BYTES_LIMIT)' },
  { methods: ['PUT'], test: /^\/api\/admin\/maps\/[^/]+$/, cap: BODY_MAP, why: 'a built-in map edit (MAP_BYTES_LIMIT, mapOverrides.ts)' },
  { methods: W, test: /^\/api\/drafts(?:\/[^/]+)?$/, cap: BODY_MAP, why: 'a draft (DRAFT_MAX)' },
  { methods: ['POST'], test: /^\/api\/templates$/, cap: BODY_MAP, why: 'a template (DRAFT_MAX, mapTemplates.ts)' },
  /* (mapShares.ts takes a version number after /versions too) */
  { methods: ['POST'], test: /^\/api\/shares\/[a-z0-9-]{3,20}\/versions(?:\/\d+)?$/, cap: BODY_MAP, why: 'a map version (DRAFT_MAX)' },
  { methods: ['POST'], test: /^\/api\/solo\/(?:clear|clear-token)$/, cap: BODY_MAP, why: 'a run with its map (CLEAR_MAX_BODY)' },
  { methods: ['POST'], test: /^\/api\/(?:clips|home-clips|feedback)$/, cap: BODY_CLIP, why: 'a clip in base64 (CLIP_MAX_BYTES)' },
  { methods: ['POST'], test: /^\/api\/shared-replays$/, cap: BODY_REPLAY, why: 'a replay file (SHARE_MAX_BYTES)' },
  { methods: ['POST'], test: /^\/api\/map-images$/, cap: BODY_DEFAULT, why: 'a map photo (mapImages.ts BODY_MAX, 420 KB)' },
  { methods: ['POST'], test: /^\/api\/solo\/[^/]+$/, cap: BODY_DEFAULT, why: 'a solo run (soloRuns.ts SOLO_MAX_BODY, 96 KB)' },
  { methods: ['POST'], test: /^\/api\/(?:login|register|google|prestige)$/, cap: BODY_DEFAULT, why: 'a form read by api.ts body() (400 KB by default)' },
  { methods: ['PUT'], test: /^\/api\/(?:me|admin\/guest-chat|admin\/rotation)$/, cap: BODY_DEFAULT, why: 'settings read by api.ts body() (400 KB by default)' },
  { methods: ['POST'], test: /^\/api\/admin\/(?:hidden-maps|map-credit\/[^/]+|map-tests\/[^/]+|party-maps\/[^/]+|maps\/[^/]+\/feature)$/, cap: BODY_DEFAULT, why: 'staff map tools read by api.ts body() (400 KB by default)' },
  { methods: ['POST'], test: /^\/api\/maps\/[^/]+\/(?:vote|test|comments(?:\/\d+(?:\/report)?)?)$/, cap: BODY_DEFAULT, why: 'a vote, a test, a comment or its report read by api.ts body() (400 KB by default)' },
  { methods: W, test: /^\/api\/league(?:\/.*)?$/, cap: BODY_DEFAULT, why: 'the Bot League (shared/botLeague.ts SUBMIT.bodyBytes, 160 KB)' },
  { methods: ['POST'], test: /^\/api\/wiki\/[^/]+(?:\/restore)?$/, cap: BODY_DEFAULT, why: 'a wiki page (wiki.ts, 120 KB)' },
  { methods: ['POST'], test: /^\/api\/email\/hook\/(?:resend|ses)$/, cap: BODY_DEFAULT, why: 'mail bounce webhooks (emailHooks.ts, 100 and 200 KB)' },
  { methods: ['POST'], test: /^\/api\/stripe\/webhook$/, cap: BODY_DEFAULT, why: 'the Stripe webhook (store.ts, 1 MB)' },
  { methods: ['PATCH'], test: /^\/api\/clips\/[^/]+(?:\/file)?$/, cap: BODY_DEFAULT, why: 'a clip renamed: its title (clips.ts checks the body against BODY_MAX; 1 MB here)' },
  { methods: ['PUT'], test: /^\/__internal\/box-bundle$/, cap: null, why: 'the rooms bundle: streamed and capped by scaler.ts' },
  { methods: ['*'], test: /^\/__internal\//, cap: BODY_INTERNAL, why: 'a frames file or a League report (12 MB)' },
];

/* the cap for a request's body: bytes, or null for a route that reads its own body with its own cap */
function bodyCapFor(method: string, path: string): number | null {
  const m = method.toUpperCase();
  for (const r of BODY_CAPS) if ((r.methods.includes('*') || r.methods.includes(m)) && r.test.test(path)) return r.cap;
  return BODY_DEFAULT;
}

const mb = (n: number) => Math.round(n / 100_000) / 10;
const tooLargeText = (cap: number) => `That's too big to send: ${mb(cap)} MB at most.`;
const tooLarge = (cap: number) =>
  new Response(JSON.stringify({ error: tooLargeText(cap), max: cap }), { status: 413, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const hasBody = (req: Request) => req.method !== 'GET' && req.method !== 'HEAD' && req.body !== null;

/* What this isolate holds of page bodies at once (/api only; internal callers are ours and bounded by their cap): past
   it a new large body is turned away with a 503 rather than read further, once no slow body can be cut for it, so many
   bodies at their cap together can't fill memory (128 MB a World or a Worker isolate; 24 MB of bodies, about twice that
   with the copies a route makes). */
const HELD_MAX = 24_000_000;
/* a declared length up to this is a small body: never counted against HELD_MAX (sign-in, webhooks, purchases, chat) */
const SMALL_MAX = 65_536;
/* a small body's first buffer, and a body's with no length (G2) */
const FIRST_BUF = 4096;
/* a declared large body's first reserved step */
const FIRST_STEP = 65_536;
const NET_SHARE = Math.max(4_000_000, Math.ceil(BODY_REPLAY * 1.25));
/* the clock for a page body (see the top of this file) */
interface ReadClock {
  /* the whole read, small and large bodies */
  smallMs: number;
  largeMs: number;
  /* the longest gap between two pieces */
  idleMs: number;
  /* after graceMs, at least minRate bytes a second on average since the start */
  graceMs: number;
  minRate: number;
  /* under this average (after graceMs) a body may be cut to make room for another while the budget is full */
  fairRate: number;
}
/* (fairRate 64 KB/s, 512 kbit/s: a 3.2 MB replay in 50 s) */
const READ_CLOCK: ReadClock = { smallMs: 10_000, largeMs: 120_000, idleMs: 10_000, graceMs: 5_000, minRate: 16_384, fairRate: 65_536 };

let held = 0;
const byNet = new Map<string, number>();
/* the holds whose bodies are still being read: the ones that may be cut for room */
const reading = new Set<BodyHold>();
const heldBy = (net: string) => byNet.get(net) ?? 0;
const json = (status: number, body: unknown, more?: Record<string, string>) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...more } });
const BUSY_TEXT = 'Busy right now. Try again in a moment.';
const SLOW_TEXT = 'That took too long to send. Try again.';

/* one body's reservation from HELD_MAX and its network's share: grows before each buffer is made, handed back once */
class BodyHold {
  private n = 0;
  private done = false;
  private wasCut = false;
  /* while its body is read: bytes so far, when the read began, its clock and how to stop it */
  got = 0;
  private t0 = 0;
  private clock: ReadClock | null = null;
  private now: () => number = Date.now;
  private onCut: (() => void) | null = null;
  /* share: false for a body this isolate already counted once against the network (HELD_HEADER) */
  constructor(readonly net: string, readonly share = true) {}
  get bytes() {
    return this.n;
  }
  get cut() {
    return this.wasCut;
  }
  /* its body is being read: it may be cut for room once past its grace and under the fair rate */
  start(clock: ReadClock | undefined, now: () => number, onCut: () => void) {
    if (this.done) return;
    this.clock = clock ?? null;
    this.now = now;
    this.t0 = now();
    this.onCut = onCut;
    reading.add(this);
  }
  /* the read ended (its bytes are kept until free) */
  stop() {
    reading.delete(this);
    this.onCut = null;
  }
  /* bytes a second on average since the read began; null within the grace, or without a clock */
  rate(): number | null {
    if (!this.clock) return null;
    const ms = this.now() - this.t0;
    return ms < this.clock.graceMs ? null : (this.got * 1000) / Math.max(1, ms);
  }
  /* its rate when it is under its clock's fair rate (it may be cut for room), else null */
  slowRate(): number | null {
    const r = this.rate();
    return r !== null && r < this.clock!.fairRate ? r : null;
  }
  /* reserve up to `total` bytes in all, cutting slow bodies to make room when that is enough; false (nothing taken,
     nothing cut) when it can't */
  grow(total: number): boolean {
    const d = total - this.n;
    if (d <= 0) return true;
    if (this.done) return false;
    const needAll = held + d - HELD_MAX;
    const needNet = this.share ? heldBy(this.net) + d - NET_SHARE : 0;
    if (needAll > 0 || needNet > 0) {
      const cut = roomFor(this, needAll, needNet);
      if (!cut) return false;
      for (const h of cut) h.cutNow();
    }
    held += d;
    if (this.share) byNet.set(this.net, heldBy(this.net) + d);
    this.n = total;
    return true;
  }
  /* cut for room: its share back now, its read answered 408 */
  private cutNow() {
    const f = this.onCut;
    this.wasCut = true;
    this.stop();
    this.free();
    f?.();
  }
  /* hand everything back; a second call does nothing */
  free() {
    if (this.done) return;
    this.done = true;
    this.stop();
    held -= this.n;
    if (this.share) {
      const left = heldBy(this.net) - this.n;
      if (left > 0) byNet.set(this.net, left);
      else byNet.delete(this.net);
    }
    this.n = 0;
  }
}
/* the bodies to cut so `me` gets its step: slowest first, each past its grace and under its fair rate; one on another
   network frees only the budget. null when even all of them would not be enough (then none is cut) */
function roomFor(me: BodyHold, needAll: number, needNet: number): BodyHold[] | null {
  const slow: { h: BodyHold; r: number }[] = [];
  for (const h of reading) {
    if (h === me || h.bytes === 0) continue;
    const r = h.slowRate();
    if (r !== null) slow.push({ h, r });
  }
  slow.sort((a, b) => a.r - b.r);
  const out: BodyHold[] = [];
  for (const { h } of slow) {
    if (needAll <= 0 && needNet <= 0) break;
    const same = me.share && h.share && h.net === me.net;
    if (!same && needAll <= 0) continue;
    out.push(h);
    needAll -= h.bytes;
    if (same) needNet -= h.bytes;
  }
  return needAll <= 0 && needNet <= 0 ? out : null;
}

/* a body the site Worker read and passed on, by its mark (HELD_HEADER): read again in this isolate, it is not counted
   against its network twice. A mark only this isolate made counts; any other is ignored (counted as usual) */
export const HELD_HEADER = 'x-tb-body-held';
const passed = new Set<string>();

type ReadFail = 'over' | 'broken' | 'busy' | 'slow';
interface ReadOpts {
  /* the reservation (none: not counted, as for internal calls) */
  hold?: BodyHold;
  /* the clock (none: no time limit, as for internal calls) */
  clock?: ReadClock;
  now?: () => number;
}

/* A body's bytes, at most `cap`: 'over' by its declared length before anything is read, or as soon as the count
   passes the cap while reading (the rest is cancelled, never read); 'broken' when the sender's stream fails; 'busy'
   when the hold can't reserve the next buffer; 'slow' past the clock, or when the hold was cut for room. The buffer
   starts at 4 KB (a small body or one with no length) or 64 KB (a declared large one) and doubles as bytes come,
   capped at the declared length. A small body (declared length up to SMALL_MAX) reserves nothing and is read up to
   SMALL_MAX; a declared larger one reserves each buffer before it is made; one with no length is free while within
   SMALL_MAX, then reserves each buffer before making it. On every failure the hold is handed back. */
async function readBodyCapped(req: Request, cap: number, o: ReadOpts = {}): Promise<Uint8Array | ReadFail> {
  const declared = req.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= cap)) return 'over';
  if (!req.body) return new Uint8Array(0);
  const d = declared === null ? null : Number(declared);
  const small = d !== null && d <= SMALL_MAX;
  const limit = small ? Math.min(cap, SMALL_MAX) : cap;
  const hold = small ? undefined : o.hold;
  const reader = req.body.getReader();
  const now = o.now ?? Date.now;
  const clock = o.clock;
  /* (cut for room by another body's step: BodyHold.grow) */
  let cutNow: (() => void) | null = null;
  const cutP = hold ? new Promise<'cut'>((res) => (cutNow = () => res('cut'))) : null;
  const fail = async (why: ReadFail) => {
    hold?.free();
    await reader.cancel().catch(() => {});
    return why;
  };
  let size = Math.min(limit, d !== null && !small ? FIRST_STEP : FIRST_BUF, d ?? Infinity);
  const counts = (n: number) => !!hold && (d !== null || n > SMALL_MAX);
  if (counts(size) && !hold!.grow(size)) return fail('busy');
  let buf = new Uint8Array(size);
  let got = 0;
  const t0 = now();
  let last = t0;
  hold?.start(clock, now, () => cutNow?.());
  /* (when the read must have made its next progress by: the whole deadline, the gap, the average rate) */
  const until = (c: ReadClock) => Math.min(t0 + (small ? c.smallMs : c.largeMs), last + c.idleMs, t0 + c.graceMs + (got / c.minRate) * 1000);
  try {
    for (;;) {
      const racers: Promise<ReadableStreamReadResult<Uint8Array> | 'late' | 'cut'>[] = [reader.read()];
      if (cutP) racers.push(cutP);
      let timer: ReturnType<typeof setTimeout> | null = null;
      if (clock) {
        const wait = until(clock) - now();
        if (wait <= 0) return await fail('slow');
        racers.push(new Promise<'late'>((res) => (timer = setTimeout(() => res('late'), wait))));
      }
      const r = racers.length > 1 ? await Promise.race(racers).finally(() => timer !== null && clearTimeout(timer)) : await racers[0];
      if (r === 'late' || r === 'cut' || hold?.cut) return await fail('slow');
      if (r.done) break;
      const value = r.value;
      const n = value.byteLength;
      if (got + n > limit) return await fail('over');
      if (got + n > buf.length) {
        /* (doubling, never past the declared length while the body keeps to it) */
        let next = Math.max(buf.length * 2, got + n);
        if (d !== null && got + n <= d) next = Math.min(next, d);
        size = Math.min(limit, next);
        if (counts(size) && !hold!.grow(size)) return await fail('busy');
        const nb = new Uint8Array(size);
        nb.set(buf.subarray(0, got));
        buf = nb;
      }
      buf.set(value, got);
      got += n;
      if (hold) hold.got = got;
      last = now();
    }
  } catch {
    hold?.free();
    return 'broken';
  }
  hold?.stop();
  return got === buf.length ? buf : buf.slice(0, got);
}

interface Capped {
  req: Request;
  /* hands back what the body held of this isolate's budget: call once the route has answered (again: nothing) */
  release(): void;
}
const none = () => {};
interface CapOpts {
  /* the sender's address (default: cf-connecting-ip); its network takes the share */
  ip?: string;
  /* tests: a faster clock */
  clock?: ReadClock;
  /* the site Worker passes the body on (callWorld): mark it, so a read of it again in this isolate is not counted
     against its network a second time */
  passOn?: boolean;
}

/* The request with its body read under its route's cap and held as bytes (its true length in content-length), or the
   answer to give: 413 past the cap, 503 when the budget or the network's share is full, 408 past the clock (or cut for
   room), 400 for a broken stream. A request without a body, or on a route with its own streamed path, comes back as it
   was. */
export async function capBody(req: Request, path = new URL(req.url).pathname, o: CapOpts = {}): Promise<Capped | Response> {
  if (!hasBody(req)) return { req, release: none };
  const cap = bodyCapFor(req.method, path);
  if (cap === null) return { req, release: none };
  const page = path.startsWith('/api/');
  const mark = req.headers.get(HELD_HEADER);
  const again = mark !== null && passed.has(mark);
  const hold = page ? new BodyHold(networkOf(o.ip ?? req.headers.get('cf-connecting-ip') ?? ''), !again) : undefined;
  const got = await readBodyCapped(req, cap, { hold, clock: page ? (o.clock ?? READ_CLOCK) : undefined });
  if (got === 'over') return tooLarge(cap);
  if (got === 'busy') return json(503, { error: BUSY_TEXT }, { 'retry-after': '2' });
  if (got === 'slow') return json(408, { error: SLOW_TEXT });
  if (got === 'broken') return json(400, { error: 'The request was cut off. Try again.' });
  const h = new Headers(req.headers);
  h.set('content-length', String(got.byteLength));
  h.delete(HELD_HEADER);
  let mine: string | null = null;
  if (o.passOn && hold) {
    mine = crypto.randomUUID();
    passed.add(mine);
    h.set(HELD_HEADER, mine);
  }
  const free = hold ? () => { hold.free(); if (mine) passed.delete(mine); } : none;
  /* (a stream's bytes are never a SharedArrayBuffer) */
  return { req: new Request(req.url, { method: req.method, headers: h, body: got as Uint8Array<ArrayBuffer> }), release: free };
}
