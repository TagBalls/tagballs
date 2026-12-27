/* One check in World's router (api.ts route) for every state-changing call made with the session cookie: POST, PUT, PATCH or DELETE under /api/ with tb_session is refused unless it comes from the site itself.
   SameSite=Lax already stops most cross-site posts; this also stops a page on a same-site name, and an old browser.
   - Allowed: an Origin equal to the request's own origin (the URL Cloudflare routed to us: the site, staging), one of
     OWN_HOSTS over https (shared/chatRules.ts: the site's names), or one named in the PAGE_ORIGINS setting
     (originsFrom). Only development and the deploy chain's lanes set PAGE_ORIGINS (the page there comes from Vite on
     another port, and wrangler dev hands the Worker the site's route as the request's URL); the production and
     staging configs never do (origin-check-test reads them). No other localhost is let in.
   - No Origin header: allowed unless Sec-Fetch-Site says cross-site or same-site (a browser always sends Origin on
     these methods; programs without one carry no Origin and no Sec-Fetch-Site).
   - Origin "null" (a sandboxed frame, a file): refused.
   - Exempt, by exact path (ORIGIN_EXEMPT) or prefix (ORIGIN_EXEMPT_PREFIX): Stripe's and the mail services' webhooks,
     one-click unsubscribe (sent by mail programs), the desktop app's own calls (start, cancel, the browser's delete
     confirm: no session is used), room boxes' host calls, and the Bot API socket.
   Calls without the session cookie are not checked (nothing they do acts as an account), except the sign-in calls
: a page on another site posting the attacker's own Google credential or password
   would sign the visitor into the attacker's account (login CSRF), so those are checked with or without a cookie. They
   also take JSON only (signInTypeRefusal, 415): a form or text/plain post, the kinds another site can send without the
   browser asking first, is refused, so a browser too old to send Origin can't post one either. */
import { OWN_HOSTS } from '../shared/chatRules';
import { COOKIE } from './auth';

const ORIGIN_EXEMPT: readonly string[] = [
  '/api/stripe/webhook',
  '/api/email/hook/resend',
  '/api/email/hook/ses',
  '/api/email/unsub',
  '/api/desktop/start',
  '/api/desktop/cancel',
  '/api/desktop/delete/confirm',
  '/api/bot',
];
const ORIGIN_EXEMPT_PREFIX: readonly string[] = ['/api/__host/', '/api/bot/'];
/* calls that hand out a session: checked even without the session cookie */
const SIGN_IN_PATHS: readonly string[] = ['/api/google', '/api/login', '/api/register', '/api/desktop/claim'];

export const OWN_ORIGINS: readonly string[] = OWN_HOSTS.map((h) => `https://${h}`);

/* the allowed origins for a Worker or server: the site's names plus PAGE_ORIGINS (comma-separated, each an exact
   http(s) origin such as http://localhost:5197; anything else in it is ignored, never widened to a pattern) */
export function originsFrom(pageOrigins?: string | null): readonly string[] {
  const more = (pageOrigins ?? '').split(',').map((s) => s.trim()).filter((s) => {
    try {
      const u = new URL(s);
      return (u.protocol === 'http:' || u.protocol === 'https:') && u.origin === s;
    } catch {
      return false;
    }
  });
  return more.length ? [...OWN_ORIGINS, ...more] : OWN_ORIGINS;
}

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const hasSession = (h: Headers) => (h.get('cookie') ?? '').split(';').some((p) => p.trim().startsWith(`${COOKIE}=`));

const ORIGIN_REFUSED = 'That came from another site. Reload the page and try again.';

/* null when the call may go on, else why not */
export function originRefusal(req: Request, allowed: readonly string[] = OWN_ORIGINS): string | null {
  if (!WRITES.has(req.method)) return null;
  const url = new URL(req.url);
  const path = url.pathname;
  if (!path.startsWith('/api/') || exempt(path)) return null;
  if (!hasSession(req.headers) && !SIGN_IN_PATHS.includes(path)) return null;
  return foreign(req, url, allowed);
}

const SIGN_IN_TYPE_REFUSED = 'Sign-in takes JSON.';
/* a sign-in call (SIGN_IN_PATHS) with a body that isn't JSON: null when it may go on, else why not (api.ts: 415) */
export function signInTypeRefusal(req: Request): string | null {
  if (req.method !== 'POST' || !SIGN_IN_PATHS.includes(new URL(req.url).pathname)) return null;
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return type === 'application/json' ? null : SIGN_IN_TYPE_REFUSED;
}

const exempt = (path: string) => ORIGIN_EXEMPT.includes(path) || ORIGIN_EXEMPT_PREFIX.some((p) => path.startsWith(p));

/* the Origin rule itself: the request's own origin, the site's names, PAGE_ORIGINS; no Origin only when the
   browser doesn't say the call came from another site */
function foreign(req: Request, url: URL, allowed: readonly string[]): string | null {
  const origin = req.headers.get('origin');
  if (origin === null) {
    const site = req.headers.get('sec-fetch-site');
    return site === 'cross-site' || site === 'same-site' ? ORIGIN_REFUSED : null;
  }
  return origin === url.origin || allowed.includes(origin) ? null : ORIGIN_REFUSED;
}

export async function forumForward(req: Request, forward: (req: Request) => Promise<Response>, allowed: readonly string[] = OWN_ORIGINS): Promise<Response> {
  const bad = originRefusal(req, allowed);
  if (bad) return Response.json({ error: bad }, { status: 403 });
  return forward(req);
}

export function socketOriginRefusal(req: Request, allowed: readonly string[] = OWN_ORIGINS): string | null {
  if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return null;
  const url = new URL(req.url);
  if (exempt(url.pathname) || !hasSession(req.headers)) return null;
  return foreign(req, url, allowed);
}
