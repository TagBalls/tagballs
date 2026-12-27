
interface CacheRule {
  ttl: number;
  /* true: the same for everyone; false: only for requests without a session */
  anyone: boolean;
}

const RULES: Record<string, CacheRule> = {
  '/api/rooms': { ttl: 3_000, anyone: true },
  /* room boxes by region and the regions waking (api.ts /api/hosts: World's memory, never the session; Joiner settings,
     the Games page and the waiting screen poll it every 15 s) */
  '/api/hosts': { ttl: 5_000, anyone: true },
  '/api/groups': { ttl: 3_000, anyone: true },
  '/api/activity': { ttl: 15_000, anyone: true },
  '/api/home-clips': { ttl: 60_000, anyone: true },
  '/api/cups/past': { ttl: 60_000, anyone: true },
  '/api/leaders/awards': { ttl: 60_000, anyone: true },
  /* the ranked season board (rankedLine.ts read): the same for everyone, 60 s */
  '/api/ranked/board': { ttl: 60_000, anyone: true },
  '/api/map-overrides': { ttl: 60_000, anyone: true },
  '/api/stats': { ttl: 30_000, anyone: true },
  '/api/busy': { ttl: 60_000, anyone: true },
  '/api/wiki': { ttl: 60_000, anyone: true },
  '/api/store/stats': { ttl: 60_000, anyone: true },
  '/api/packs/authors': { ttl: 300_000, anyone: true },
  '/api/teams/board': { ttl: 30_000, anyone: true },
  '/api/players/counts': { ttl: 60_000, anyone: true },
  /* the waiting line as a watcher sees it (waiting.ts publicView): counts only; the combined poll's lists=wait */
  '/api/wait/public': { ttl: 5_000, anyone: true },
  /* the Hangouts places' counts for guests (world.ts hangoutsView: people by region, the same for every guest; signed in,
     friends ride on it); the page asks every 10 s while /hangouts is open */
  '/api/hangouts': { ttl: 5_000, anyone: false },
  /* the places' maps (shared/worldMaps.ts PLACE_MAPS: fixed until a deploy) */
  '/api/hangouts/maps': { ttl: 300_000, anyone: true },
  /* bandwidth hour sums (ops.ts netPublic): the same for everyone */
  '/api/bandwidth': { ttl: 300_000, anyone: true },
  '/api/update': { ttl: 2_000, anyone: true },
  /* Home's row of maps (homeMaps.ts: never reads the session, no viewer's vote on its cards; World keeps it 10 min) */
  '/api/home/maps': { ttl: 300_000, anyone: true },
  /* your vote, your rating or your own row ride on these when signed in */
  /* (maps answers for guests: 60 s, from 30 (round 4, db-bench --mix: the guest map lists were 27% misses and 260 MB
     an hour out of World at 100 calls/s); a guest sees a new map or vote count up to a minute late, signed in at once) */
  '/api/maps': { ttl: 60_000, anyone: false },
  '/api/maps/rotation': { ttl: 60_000, anyone: false },
  /* the tags with their counts (mapSearch.ts topTags): the same for everyone; a new tag shows up to 5 min late */
  '/api/maps/tags': { ttl: 300_000, anyone: true },
  /* the course picker's pages for guests (courseList.ts; the query is the key) */
  '/api/courses': { ttl: 30_000, anyone: false },
  /* the Adventures list (adventures.ts): a guest's page is the same for everyone (404s are never kept, so the switch
     off caches nothing) */
  '/api/adventures': { ttl: 30_000, anyone: false },
  '/api/store': { ttl: 60_000, anyone: false },
  '/api/cups': { ttl: 15_000, anyone: false },
  '/api/cups/ping': { ttl: 15_000, anyone: false },
  '/api/leaders': { ttl: 30_000, anyone: false },
  '/api/devblog/counts': { ttl: 30_000, anyone: true },
  /* the players list (social.ts, never reads the session) */
  '/api/users/browse': { ttl: 30_000, anyone: true },
};

/* the rule for a request, or null (not cached). `session`: the request carries a session cookie. */
export function cacheRule(method: string, url: URL, session: boolean): CacheRule | null {
  if (method !== 'GET') return null;
  const p = url.pathname;
  let rule = RULES[p];
  /* the boards: every stat but Rating is the same for everyone (Rating adds your own place) */
  if (p === '/api/leaders' && url.searchParams.get('stat') !== 'rating') rule = { ttl: 30_000, anyone: true };
  /* Active players (activePlayers.ts): 15 s, so someone who stops showing everyone when they're online (Settings,
     Privacy) leaves it within 15 s; World reads it fresh each time */
  if (p === '/api/users/browse' && url.searchParams.get('sort') === 'active') rule = { ttl: 15_000, anyone: true };
  /* this week's maps: map editors also get the pins, so only the public view (?pub=1, Home) is shared */
  if (p === '/api/rotation/week') rule = url.searchParams.get('pub') === '1' ? { ttl: 60_000, anyone: true } : { ttl: 60_000, anyone: false };
  /* a profile (signed in: private games masked by who's asking, your own streak) and its online line (signed in: a
     player who blocked you shows nothing) */
  /* (30 s: a player who turns Show my activity off is hidden from guests within it; World's copy goes at once, api.ts) */
  if (!rule && /^\/api\/profile\/[^/]+$/.test(p)) rule = { ttl: 30_000, anyone: false };
  if (!rule && /^\/api\/users\/[^/]+\/seen$/.test(p)) rule = { ttl: 10_000, anyone: false };
  /* one map, its numbers: your vote and whether it's yours ride on them */
  if (!rule && /^\/api\/maps\/[^/]+(\/stats)?$/.test(p) && !p.endsWith('/brief')) rule = { ttl: 60_000, anyone: false };
  if (!rule && /^\/api\/rank\/[^/]+$/.test(p)) rule = { ttl: 30_000, anyone: true };
  if (!rule && /^\/api\/bio\/[^/]+$/.test(p)) rule = { ttl: 60_000, anyone: false };
  
  if (!rule && /^\/api\/maps-by\/[^/]+$/.test(p)) rule = { ttl: 60_000, anyone: false };
  if (!rule && /^\/api\/history\/[^/]+\/(stats|mates)$/.test(p)) rule = { ttl: 30_000, anyone: false };
  /* an adventure's board (your own row is marked when signed in) and a live version's course (a draft's is the maker's,
     no-store, never kept: only 200s are), guests only, 30 s like the list (adventures.ts) */
  if (!rule && /^\/api\/adventures\/a\d+\/(board|v\/\d+\/stage\/\d+)$/.test(p)) rule = { ttl: 30_000, anyone: false };
  if (!rule) return null;
  if (!rule.anyone && session) return null;
  return rule;
}

/* World's own copy of a guest answer (api.ts handle, in World's memory cache): misses from different data centers and
   isolates for the same key within this time cost World one build. Half the rule's TTL, so a guest sees at most 1.5
   TTLs of staleness; none for the live lists (rooms, groups, the line: under 15 s, cheap from memory anyway). */
export const worldTtl = (rule: CacheRule) => (rule.ttl >= 15_000 ? rule.ttl / 2 : 0);
/* the guest answers built from published maps: dropped from World's copy by a map write (hotCache.ts MAPS_TAG) */
export const isMapAnswer = (path: string) => /^\/api\/(maps(\/|$)|maps-by\/|rotation\/)/.test(path);

interface Entry {
  exp: number;
  status: number;
  body: string;
  headers: [string, string][];
}

const mem = new Map<string, Entry>();
const inflight = new Map<string, Promise<Entry | null>>();
/* the fills on their way: a bust of their key marks them, and a marked one isn't kept (it may be from before the write) */
const fills = new Set<{ key: string; dead: boolean }>();
const MAX_KEYS = 2000;

export const keyOf = (url: URL) => {
  const q = [...url.searchParams].filter(([k]) => k !== '_').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${url.pathname}?${new URLSearchParams(q)}`;
};
const edge = () => (globalThis as { caches?: { default?: Cache } }).caches?.default;
/* response headers kept: nothing that names the caller */
const KEEP = new Set(['content-type', 'cache-control']);

function respond(e: Entry, src: string): Response {
  const h = new Headers(e.headers);
  h.set('x-tb-src', src);
  return new Response(e.body, { status: e.status, headers: h });
}

/* Answers from the cache, or fetches with `fill` (called without the caller's cookie) and keeps a 200. `fresh`: past
   both layers to World (and kept, so the next readers here get it too). */
export async function cachedGet(req: Request, rule: CacheRule, fill: (req: Request) => Promise<Response>, now = Date.now(), fresh = false): Promise<Response> {
  const url = new URL(req.url);
  const key = keyOf(url);
  if (!fresh) {
    const hit = mem.get(key);
    if (hit && hit.exp > now) return respond(hit, 'mem');
  }
  let p = fresh ? undefined : inflight.get(key);
  let src = 'mem';
  if (!p) {
    src = 'world';
    const f = { key, dead: false };
    fills.add(f);
    p = (async () => {
      const ck = `${url.origin}/__tbcache${key}`;
      const c = edge();
      if (!fresh) {
        try {
          const got = await c?.match(ck);
          if (got) {
            const exp = Number(got.headers.get('x-tb-exp')) || now + rule.ttl;
            const e: Entry = { exp, status: got.status, body: await got.text(), headers: [...got.headers].filter(([k]) => KEEP.has(k)) };
            if (exp > Date.now() && !f.dead) {
              remember(key, e);
              src = 'edge';
              return e;
            }
          }
        } catch {
          /* no edge cache here: memory only */
        }
      }
      const h = new Headers(req.headers);
      h.delete('cookie');
      const res = await fill(new Request(req.url, { method: 'GET', headers: h }));
      const body = await res.text();
      const e: Entry = { exp: Date.now() + rule.ttl, status: res.status, body, headers: [...res.headers].filter(([k]) => KEEP.has(k)) };
      /* (a bust while this was on its way: the answer may be from before the write, so it isn't kept) */
      if (res.status !== 200 || f.dead) return e;
      remember(key, e);
      try {
        const put = new Headers(e.headers);
        put.set('cache-control', `public, max-age=${Math.max(1, Math.round(rule.ttl / 1000))}`);
        put.set('x-tb-exp', String(e.exp));
        await c?.put(ck, new Response(body, { status: 200, headers: put }));
      } catch {
        /* best effort */
      }
      return e;
    })().finally(() => fills.delete(f));
    if (!fresh) {
      const mine = p;
      inflight.set(key, mine);
      void mine.finally(() => inflight.get(key) === mine && inflight.delete(key)).catch(() => {});
    }
  }
  const e = await p;
  if (!e) return new Response('{"error":"Server error."}', { status: 502, headers: { 'content-type': 'application/json' } });
  return respond(e, src);
}

function remember(key: string, e: Entry) {
  if (mem.size >= MAX_KEYS) {
    const now = Date.now();
    for (const [k, v] of mem) if (v.exp <= now) mem.delete(k);
    if (mem.size >= MAX_KEYS) mem.clear();
  }
  mem.set(key, e);
}

/* Files that never change under their name (map photos, /api/map-images/<id>: a new photo gets a new id), kept in
   the data center's cache (caches.default) as bytes, so a map's photos reach World once per data center, not once
   per visitor. No memory layer (photos are up to a few hundred KB) and no cookie sent. Only 200s are kept, for
   FILE_TTL: a photo staff remove stops showing within that everywhere (at once in the data center that removed it:
   bustFile). The answer keeps World's own headers (browsers keep it a year, as before). */
const FILE_TTL = 600_000;
export const isCachedFile = (method: string, path: string) => (method === 'GET' || method === 'HEAD') && /^\/api\/map-images\/[A-Za-z0-9_-]+$/.test(path);
const fileKey = (url: URL) => `${url.origin}/__tbfile${url.pathname}`;
export async function cachedFile(req: Request, fill: (req: Request) => Promise<Response>, ttl = FILE_TTL): Promise<Response> {
  const url = new URL(req.url);
  const c = edge();
  const key = fileKey(url);
  try {
    const got = await c?.match(key);
    if (got) {
      const h = new Headers(got.headers);
      h.set('cache-control', h.get('x-tb-cc') ?? 'public, max-age=31536000, immutable');
      h.delete('x-tb-cc');
      h.set('x-tb-src', 'edge');
      return new Response(req.method === 'HEAD' ? null : got.body, { status: 200, headers: h });
    }
  } catch {
    /* no edge cache here */
  }
  const h = new Headers(req.headers);
  h.delete('cookie');
  const res = await fill(new Request(req.url, { method: 'GET', headers: h }));
  if (res.status !== 200 || !c) return res;
  const bytes = await res.arrayBuffer();
  const put = new Headers(res.headers);
  put.set('x-tb-cc', res.headers.get('cache-control') ?? '');
  put.set('cache-control', `public, max-age=${Math.round(ttl / 1000)}`);
  try {
    await c.put(key, new Response(bytes, { status: 200, headers: put }));
  } catch {
    /* best effort */
  }
  const out = new Headers(res.headers);
  out.set('x-tb-src', 'world');
  return new Response(req.method === 'HEAD' ? null : bytes, { status: 200, headers: out });
}
/* staff removed a photo: this data center stops serving it at once */
export async function bustFile(url: URL) {
  try {
    await edge()?.delete(fileKey(url));
  } catch {
    /* best effort */
  }
}

/* a write here that should show at once in this isolate (others catch up within the TTL) */
export function bust(pathPrefix: string) {
  for (const f of fills) if (f.key.startsWith(pathPrefix)) f.dead = true;
  for (const k of mem.keys()) if (k.startsWith(pathPrefix)) mem.delete(k);
  for (const k of inflight.keys()) if (k.startsWith(pathPrefix)) inflight.delete(k);
}

