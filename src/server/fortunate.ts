import { limit } from './limits';
import { fromClassicGame } from '../shared/classicgameImport';
import { decodePng } from '../shared/png';
import { FM_BASE, fortunatePage } from '../shared/fortunate';
import { limited } from './auth';

const FM_UA = 'TagBalls map importer (+https://tagballs.example; fetches one map when a player imports it)';
const FM_TTL = 60 * 60_000;
const MISSING_TTL = 10 * 60_000;
const DOWN_TTL = 60_000;
/* new maps a player may fetch per 10 minutes, and everyone per hour */
const FM_PER_PLAYER = limit('fortunate.FM_PER_PLAYER');
const FM_PER_HOUR = limit('fortunate.FM_PER_HOUR');
const PNG_MAX = 1_000_000;
const JSON_MAX = 1_000_000;
const TIMEOUT_MS = 10_000;
const CACHE_MAX = 300;

type Answer = { status: number; body: Record<string, unknown>; until: number };
const cache = new Map<string, Answer>();
const pending = new Map<string, Promise<Answer>>();

const reply = (a: Pick<Answer, 'status' | 'body'>) =>
  new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json', 'cache-control': a.status === 200 ? 'private, max-age=3600' : 'no-store' } });

class Missing extends Error {}
class Down extends Error {}

async function get(f: typeof fetch, url: string, accept: string) {
  let r: Response;
  try {
    r = await f(url, { headers: { 'user-agent': FM_UA, accept }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Down();
  }
  /* an id the site doesn't have sends you to its home page */
  if ((r.status >= 300 && r.status < 400) || r.status === 404 || r.status === 410) throw new Missing();
  if (!r.ok) throw new Down();
  return r;
}

async function bytes(r: Response, max: number) {
  const n = Number(r.headers.get('content-length') ?? 0);
  if (n > max) throw new Error('too big');
  const b = new Uint8Array(await r.arrayBuffer());
  if (b.length > max) throw new Error('too big');
  return b;
}

const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const named = (s: unknown) => (typeof s === 'string' && s.trim() && !/^untitled$/i.test(s.trim()) ? s.trim() : '');

async function load(id: string, f: typeof fetch, now: number): Promise<Answer> {
  const ok = (body: Record<string, unknown>): Answer => ({ status: 200, body, until: now + FM_TTL });
  const fail = (status: number, error: string, ttl: number): Answer => ({ status, body: { error }, until: now + ttl });
  try {
    const [pr, jr] = await Promise.all([
      get(f, `${FM_BASE}/png/${id}.png`, 'image/png'),
      /* a map with no JSON still has its tiles */
      get(f, `${FM_BASE}/json/${id}.json`, 'application/json').catch((e) => { if (e instanceof Missing) return null; throw e; }),
    ]);
    let png: Uint8Array;
    try {
      png = await bytes(pr, PNG_MAX);
    } catch {
      return fail(422, 'That map’s image is too large to import.', FM_TTL);
    }
    let mapJson: Record<string, unknown> | null = null;
    const warnings: string[] = [];
    try {
      const v = jr ? JSON.parse(new TextDecoder().decode(await bytes(jr, JSON_MAX))) : null;
      mapJson = v && typeof v === 'object' && !Array.isArray(v) ? v : null;
    } catch {
      mapJson = null;
    }
    if (!mapJson) warnings.push('its JSON file couldn’t be read, so it has no portals, buttons or spawn points');
    const info = (mapJson?.info ?? {}) as { name?: unknown; author?: unknown };
    let name = named(info.name), author = named(info.author);
    /* old maps: the name and author from the map page's title, "<name> by <author>" */
    if (!name || !author) {
      try {
        const html = (await (await get(f, fortunatePage(id), 'text/html')).text()).slice(0, 100_000);
        const title = unescape(/<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? '').trim();
        const m = /^(.*?)\s+by\s+(.+)$/i.exec(title);
        name ||= named(m ? m[1] : title);
        author ||= named(m?.[2]);
      } catch { /* the files are enough */ }
    }
    let px;
    try {
      px = await decodePng(png);
    } catch (e) {
      return fail(422, `That map’s image couldn’t be read: ${(e as Error).message}`, FM_TTL);
    }
    const r = fromClassicGame(px.w, px.h, px.data, mapJson as never, { name: name || undefined, author: author || undefined, source: 'via Fortunate Maps', url: fortunatePage(id) });
    let bin = '';
    for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
    return ok({ id, def: r.def, warnings: [...warnings, ...r.warnings], errors: r.errors, name: r.def.name, author: r.def.author ?? '', url: fortunatePage(id), png: btoa(bin), json: mapJson });
  } catch (e) {
    if (e instanceof Missing) return fail(404, `Fortunate Maps has no map #${id}. Check the link.`, MISSING_TTL);
    return fail(502, 'Fortunate Maps isn’t answering right now. Try again in a few minutes, or import its PNG and JSON files.', DOWN_TTL);
  }
}

/* who: the player asking ('u:<id>', or 'ip:<address>' when signed out) */
export async function fortunateRoute(req: Request, path: string, who: string, deps: { fetch?: typeof fetch; now?: () => number } = {}): Promise<Response | null> {
  if (!path.startsWith('/api/import/fortunate/') || req.method !== 'GET') return null;
  const id = path.slice('/api/import/fortunate/'.length);
  if (!/^\d{1,8}$/.test(id)) return reply({ status: 400, body: { error: 'That is not a Fortunate Maps link or map number.' } });
  const now = (deps.now ?? Date.now)();
  const kept = cache.get(id);
  if (kept && kept.until > now) return reply(kept);
  const going = pending.get(id);
  if (going) return reply(await going);
  if (limited(`fm:${who}`, FM_PER_PLAYER, limit('fortunate.fm.ms'))) return reply({ status: 429, body: { error: 'You’ve imported a lot of maps. Wait a few minutes.' } });
  if (limited('fm:all', FM_PER_HOUR, limit('fortunate.fm-all.ms'))) return reply({ status: 429, body: { error: 'Lots of maps are being imported right now. Try again later.' } });
  const p = load(id, deps.fetch ?? fetch, now);
  pending.set(id, p);
  try {
    const a = await p;
    cache.delete(id);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(id, a);
    return reply(a);
  } finally {
    pending.delete(id);
  }
}
