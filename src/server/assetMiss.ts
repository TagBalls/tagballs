import { preEncoded } from './securityHeaders';

interface AssetFetcher {
  fetch(req: Request): Promise<Response>;
}

/* the extensions the site's files have (never "has a dot": /u/some.name and /lists/v1.2 are app addresses) */
const FILE_EXT = /\.(?:js|mjs|css|map|png|webp|avif|gif|jpe?g|svg|ico|woff2?|wasm|json|txt|xml|webmanifest|mp3|ogg|mp4|webm|zip)$/i;

/* true for an address that names a file (never the app's page): under /assets/ or /api/, or one of the files'
   extensions on its last part */
export function looksLikeFile(pathname: string): boolean {
  return pathname.startsWith('/assets/') || pathname.startsWith('/api/') || FILE_EXT.test(pathname);
}

const missingFile = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

const WASM = /^\/assets\/[\w-]+\.wasm$/;
export const isWasmAddress = (pathname: string) => WASM.test(pathname);

export async function serveWasm(req: Request, assets: AssetFetcher): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  if (!WASM.test(pathname) || (req.method !== 'GET' && req.method !== 'HEAD')) return null;
  if (/\bbr\b/i.test(req.headers.get('accept-encoding') ?? '')) {
    const br = await assets.fetch(new Request(new URL(`${pathname}.br`, req.url), { method: req.method }));
    /* (a copy the platform itself labels as encoded would reach here decoded: never relabel it) */
    if (br.ok && !br.headers.has('content-encoding')) {
      const h = new Headers({ 'content-type': 'application/wasm', 'content-encoding': 'br', 'cache-control': 'public, max-age=31536000, immutable', vary: 'accept-encoding' });
      for (const k of ['content-length', 'etag', 'last-modified']) {
        const v = br.headers.get(k);
        if (v) h.set(k, v);
      }
      return preEncoded(new Response(br.body, { status: 200, headers: h }));
    }
    void br.body?.cancel();
  }
  const r = await serveAsset(req, assets);
  if (!r.ok) return r;
  const out = new Response(r.body, r);
  out.headers.set('vary', 'accept-encoding');
  return out;
}

export async function serveAsset(req: Request, assets: AssetFetcher): Promise<Response> {
  const r = await assets.fetch(req);
  if (r.status !== 404) return r;
  void r.body?.cancel();
  const { pathname } = new URL(req.url);
  if ((req.method !== 'GET' && req.method !== 'HEAD') || looksLikeFile(pathname)) return missingFile();
  const page = await assets.fetch(new Request(new URL('/', req.url), { method: req.method, headers: req.headers }));
  if (!page.ok) return page;
  const h = new Headers(page.headers);
  h.set('cache-control', 'public, max-age=0, must-revalidate');
  return new Response(page.body, { status: 200, headers: h });
}
