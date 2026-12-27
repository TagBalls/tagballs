import { hostKeyOk, roomHosts } from './hostTicket';

interface AcmeEnv {
  ROOM_HOST_KEY?: string;
  ROOM_HOSTS?: string;
  CF_DNS_TOKEN?: string;
  CF_DNS_ZONE?: string;
}
type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
const CF = 'https://api.cloudflare.com/client/v4';
const ACME_VALUE = /^[A-Za-z0-9_-]{43}$/;

function acmeNameOk(name: string, env: AcmeEnv): boolean {
  if (!/^[a-z0-9.-]{3,253}$/.test(name)) return false;
  const boxes = Object.values(roomHosts(env.ROOM_HOSTS).regions).flat().map((u) => /^wss?:\/\/([^/:]+)/.exec(u)?.[1]);
  if (boxes.includes(name)) return true;
  return false;
}

export async function acmeChallenge(req: Request, env: AcmeEnv, fetcher: Fetcher = (u, i) => fetch(u, i)): Promise<Response> {
  const no = (status: number, error: string) => Response.json({ error }, { status });
  if (req.method !== 'POST') return no(405, 'POST only');
  if (!hostKeyOk(req.headers.get('x-tb-host-key'), env.ROOM_HOST_KEY)) return no(403, 'not allowed');
  const b = (await req.json().catch(() => null)) as { name?: unknown; value?: unknown; op?: unknown } | null;
  const name = typeof b?.name === 'string' ? b.name.toLowerCase() : '';
  const value = typeof b?.value === 'string' ? b.value : '';
  const op = b?.op === 'clear' ? 'clear' : b?.op === 'set' ? 'set' : b?.op === 'wild' ? 'wild' : b?.op === 'wild-check' ? 'wild-check' : null;
  if (!op || !acmeNameOk(name, env) || (op === 'set' && !ACME_VALUE.test(value)) || (value && !ACME_VALUE.test(value))) return no(400, 'not a name or value this answers for');
  const zone = env.CF_DNS_ZONE;
  if (!env.CF_DNS_TOKEN || !zone || !/^[a-f0-9]{32}$/.test(zone)) return no(503, 'certificates are not set up (CF_DNS_TOKEN, zone)');
  const from = req.headers.get('cf-connecting-ip') ?? '';
  const cf = (path: string, init: RequestInit = {}) => fetcher(`${CF}/zones/${zone}/${path}`, { ...init, headers: { authorization: `Bearer ${env.CF_DNS_TOKEN}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000) });
  const records = async (type: string, n: string) => {
    const r = await cf(`dns_records?type=${type}&name=${encodeURIComponent(n)}&per_page=50`);
    const j = (await r.json().catch(() => null)) as { success?: boolean; result?: { id: string; content: string; proxied?: boolean }[] } | null;
    if (!r.ok || !j?.success || !Array.isArray(j.result)) throw new Error(`DNS answered ${r.status}`);
    return j.result;
  };
  try {
    /* the name must already point at the asking box */
    const own = { A: await records('A', name), AAAA: await records('AAAA', name) };
    const addrs = [...own.A, ...own.AAAA].map((x) => x.content);
    if (!from || !addrs.includes(from)) return no(403, 'the name does not point at the address asking');
    if (op === 'wild' || op === 'wild-check') {
      const wild = `*.${name}`;
      let missing = 0, stale = 0;
      for (const type of ['A', 'AAAA'] as const) {
        const want = own[type].map((x) => x.content);
        const have = await records(type, wild);
        for (const h of have) {
          if (want.includes(h.content) && h.proxied !== true) continue;
          stale++;
          if (op === 'wild') await cf(`dns_records/${h.id}`, { method: 'DELETE' });
        }
        for (const content of want) {
          if (have.some((h) => h.content === content && h.proxied !== true)) continue;
          missing++;
          if (op !== 'wild') continue;
          const r = await cf('dns_records', { method: 'POST', body: JSON.stringify({ type, name: wild, content, ttl: 60, proxied: false, comment: 'tagballs gate wildcard (acmeDns.ts)' }) });
          if (!r.ok) return no(502, `DNS answered ${r.status}`);
        }
      }
      return Response.json({ ok: true, wildcard: missing + stale === 0 ? 'exists' : op === 'wild' ? 'created' : 'missing' });
    }
    const txt = `_acme-challenge.${name}`;
    if (op === 'set') {
      if ((await records('TXT', txt)).some((x) => x.content === value || x.content === `"${value}"`)) return Response.json({ ok: true });
      const r = await cf('dns_records', { method: 'POST', body: JSON.stringify({ type: 'TXT', name: txt, content: value, ttl: 60, comment: 'tagballs acme (acmeDns.ts)' }) });
      if (!r.ok) return no(502, `DNS answered ${r.status}`);
      return Response.json({ ok: true });
    }
    for (const x of await records('TXT', txt)) {
      if (value && x.content !== value && x.content !== `"${value}"`) continue;
      await cf(`dns_records/${x.id}`, { method: 'DELETE' });
    }
    return Response.json({ ok: true });
  } catch (e) {
    return no(502, (e as Error).message.slice(0, 120));
  }
}
