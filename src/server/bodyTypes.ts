
export type FieldType = 'string' | 'number' | 'boolean';

interface TextRoute {
  /* the path, as the router matches it */
  path: RegExp;
  fields: Readonly<Record<string, FieldType>>;
}

const TEXT_ROUTES: readonly TextRoute[] = [
  { path: /^\/api\/fun\/gift$/, fields: { item: 'string', to: 'string', note: 'string', currency: 'string', qty: 'number', private: 'boolean', price: 'number' } },
  { path: /^\/api\/store\/gift$/, fields: { itemId: 'string', to: 'string', note: 'string', private: 'boolean', price: 'number' } },
  { path: /^\/api\/store\/heirloom$/, fields: { itemId: 'string', to: 'string', note: 'string' } },
  { path: /^\/api\/wall\/u\/[^/]+$/, fields: { text: 'string' } },
  { path: /^\/api\/messages\/[^/]+$/, fields: { text: 'string' } },
  { path: /^\/api\/maps\/[^/]+\/comments$/, fields: { body: 'string' } },
  { path: /^\/api\/friends\/[a-z]+$/, fields: { name: 'string', code: 'string' } },
  { path: /^\/api\/groups\/[^/]+\/invite$/, fields: { name: 'string' } },
  { path: /^\/api\/teams\/[^/]+\/invite$/, fields: { name: 'string' } },
  { path: /^\/api\/communities\/[^/]+\/invite$/, fields: { name: 'string' } },
  /* community posts (communityPosts.ts): the text everyone in the community reads */
  { path: /^\/api\/communities\/[^/]+\/posts$/, fields: { text: 'string', link: 'string', news: 'boolean' } },
  { path: /^\/api\/communities\/[^/]+\/posts\/[^/]+\/reply$/, fields: { text: 'string' } },
  { path: /^\/api\/communities\/[^/]+\/posts\/[^/]+\/react$/, fields: { react: 'string' } },
  { path: /^\/api\/communities\/[^/]+\/posts\/[^/]+\/report$/, fields: { reason: 'string' } },
  { path: /^\/api\/shares\/[^/]+$/, fields: { name: 'string' } },
  { path: /^\/api\/pets\/visit$/, fields: { to: 'string' } },
  { path: /^\/api\/clans\/[^/]+\/invite$/, fields: { name: 'string' } },
];

const textRouteOf = (path: string) => TEXT_ROUTES.find((r) => r.path.test(path));

/* the first field of the wrong type, or null */
export function wrongField(body: unknown, fields: Readonly<Record<string, FieldType>>): string | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return '';
  const b = body as Record<string, unknown>;
  for (const [k, t] of Object.entries(fields)) {
    const v = b[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== t || (t === 'number' && !Number.isFinite(v))) return k;
  }
  return null;
}

const BAD = (k: string) => (k ? `Send ${k} as ${k === 'qty' || k === 'price' ? 'a number' : k === 'private' ? 'true or false' : 'text'}.` : 'Send a JSON object.');

/* api.ts, before privacyRefusal: a POST or PUT to a route here with a field of the wrong type */
export async function bodyTypeRefusal(req: Request, path: string): Promise<string | null> {
  if (req.method !== 'POST' && req.method !== 'PUT') return null;
  const route = textRouteOf(path);
  if (!route) return null;
  let v: unknown;
  try {
    const t = await req.clone().text();
    if (!t || t.length > 64_000) return null;
    v = JSON.parse(t);
  } catch {
    /* not JSON: the route reads it as {} */
    return null;
  }
  const bad = wrongField(v, route.fields);
  return bad === null ? null : BAD(bad);
}
