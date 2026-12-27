
import { DIRECT_TLS_PORTS } from '../shared/directTls';

const SELF_FRAMED: string[] = [];
/* wss://*.tagballs.example:9890 ... :9911, one per port */
const DIRECT_TLS_SOURCES = Array.from({ length: DIRECT_TLS_PORTS.last - DIRECT_TLS_PORTS.first + 1 }, (_, i) => `wss://*.tagballs.example:${DIRECT_TLS_PORTS.first + i}`);

const g = 'https://accounts.google.com/gsi/';
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${g}client`,
  `style-src 'self' 'unsafe-inline' ${g}style`,
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' wss://tagballs.example wss://*.tagballs.example ${DIRECT_TLS_SOURCES.join(' ')} ${g}`,
  `frame-src 'self' ${g}`,
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://classicgame.eu",
  "frame-ancestors 'none'",
].join('; ');

/* answers whose body is already compressed as their Content-Encoding says (assetMiss.ts serveWasm) */
const PRE_ENCODED = new WeakSet<Response>();
export function preEncoded(res: Response): Response {
  PRE_ENCODED.add(res);
  return res;
}

export function withSecurityHeaders(req: Request, res: Response): Response {
  if (res.status === 101 || (res as Response & { webSocket?: unknown }).webSocket) return res;
  const url = new URL(req.url);
  /* (answers from fetch() and the assets binding have read-only headers; a pre-encoded answer, assetMiss.ts serveWasm's
     brotli copy, keeps encodeBody 'manual' so the runtime sends its bytes as they are) */
  const out = PRE_ENCODED.has(res) ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers, encodeBody: 'manual' } as ResponseInit) : new Response(res.body, res);
  const h = out.headers;
  const self = SELF_FRAMED.includes(url.pathname);
  h.append('content-security-policy', `frame-ancestors ${self ? "'self'" : "'none'"}`);
  h.set('x-frame-options', self ? 'SAMEORIGIN' : 'DENY');
  h.set('x-content-type-options', 'nosniff');
  h.set('referrer-policy', 'strict-origin-when-cross-origin');
  if (url.protocol === 'https:') h.set('strict-transport-security', 'max-age=31536000');
  
  if ((h.get('content-type') ?? '').startsWith('text/html') && !h.has('content-security-policy-report-only')) h.set('content-security-policy-report-only', CSP_REPORT_ONLY);
  return out;
}
