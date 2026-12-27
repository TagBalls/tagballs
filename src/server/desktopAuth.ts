/* Desktop app sign-in through the browser. Google refuses sign-in inside apps, so the app (desktop/) hands it to the
   system browser and gets a session back:
     1. app      POST /api/desktop/start            → { code, secret, confirm }  (code goes in the browser link; the
                                                      secret never leaves the app; confirm is shown to the player)
     2. browser  /desktop-signin?code=…             signs in any usual way, then GET /api/desktop/info?code= says
                                                      what asked (country, same network or not, how long ago), never
                                                      the confirm code; the player types the code the app shows and
                                                      Continue sends POST /api/desktop/claim { code, confirm }: a fresh
                                                      session for that account, kept here
     3. app      GET /api/desktop/poll?code=        with header x-desktop-secret: pending until claimed, then the
                                                      session once (and the code is gone)
   Signing in this way earns the Desktop flair; an app already signed in gets it from POST /api/desktop/flair.
   The confirm step is required: the browser never gets the confirm code, so a link someone else sends you can't be
   finished without the code their app shows them. 5 wrong codes end it. Codes live in memory (the World object, or the Node server),
   expire after 10 minutes and work once. Nothing on the website calls these, so web players never see it.
   Deleting a Google account from the app works the same way (Google refuses inside apps, so the Google confirm is in
   the browser too):
     1. app      POST /api/desktop/delete/start     signed in, Google connected → { code, secret, confirm }, the code
                                                      tied to this account; the app opens /desktop-signin?code=… in
                                                      the system browser (desktop/src/preload.js openBrowser)
     2. browser  GET /api/desktop/info?code=        { confirm, delete: true, name }: the page shows the code and a
                                                      Google button; POST /api/desktop/delete/confirm { code, confirm,
                                                      credential } with a fresh Google sign-in for that account
     3. app      GET /api/desktop/poll?code=        pending until confirmed, then done (no session handed over), and
                                                      DELETE /api/me { desktop: code, secret } uses the code once */
import { limit } from './limits';
import type { Db, UserRow } from './db';
import { limited, newSession, randomToken, sessionCookie } from './auth';
import { networkOf } from '../shared/network';
import { verifyGoogleToken } from './google';
import { whereOf } from './regions';

/* The Desktop flair (shared/webBonusLive.ts): earned once by signing in with the app, kept for good. True when new. */
function grantDesktopFlair(db: Db, uid: number, now = Date.now()) {
  return false;
}

const CODE_TTL_MS = 10 * 60_000;
/* after Continue, the app has at least this long to pick the session up */
const PICKUP_MS = 2 * 60_000;
const MAX_PENDING = 5000;
/* wrong confirm codes before a sign-in code is gone (31^6 codes: a guess wins about 1 in 177 million) */
const MAX_TRIES = limit('desktopAuth.MAX_TRIES');
/* no 0/O, 1/I/L: easy to compare by eye */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

interface Pending {
  secret: string;
  confirm: string;
  expires: number;
  /* set by claim: the session for the app to pick up, and whose it is */
  token?: string;
  uid?: number;
  /* a delete confirm (uid set at start), and once the browser confirmed it with Google */
  del?: boolean;
  ok?: boolean;
  /* where the app asked from (shown on the browser page), when, and wrong codes typed so far */
  net?: string;
  cc?: string;
  at: number;
  tries: number;
}

function humanCode() {
  const r = crypto.getRandomValues(new Uint8Array(6));
  const c = [...r].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${c.slice(0, 3)}-${c.slice(3)}`;
}

/* the codes in play; a class so tests can run their own with a fake clock */
class DesktopCodes {
  private codes = new Map<string, Pending>();
  constructor(private now: () => number = Date.now) {}

  private sweep() {
    const t = this.now();
    for (const [k, p] of this.codes) if (p.expires <= t) this.codes.delete(k);
  }
  private live(code: string) {
    const p = this.codes.get(code);
    if (p && p.expires <= this.now()) {
      this.codes.delete(code);
      return undefined;
    }
    return p;
  }

  /* a live code (for the attempt limits: desktopRoute tries) */
  known(code: string) {
    return !!this.live(code);
  }

  start(from: { net?: string; cc?: string } = {}) {
    this.sweep();
    if (this.codes.size >= MAX_PENDING) return null;
    /* 256 random bits each */
    const code = randomToken(32);
    const t = this.now();
    const p: Pending = { secret: randomToken(32), confirm: humanCode(), expires: t + CODE_TTL_MS, at: t, tries: 0, net: from.net, cc: from.cc };
    this.codes.set(code, p);
    return { code, secret: p.secret, confirm: p.confirm, expiresIn: CODE_TTL_MS / 1000 };
  }

  /* the app's delete confirm for this account */
  startDelete(uid: number) {
    const s = this.start();
    if (!s) return null;
    Object.assign(this.codes.get(s.code)!, { del: true, uid });
    return s;
  }

  /* for the browser page, while nobody has used it yet: what asked, never a sign-in code's confirm code. `net`: the
     page's own network, to say whether the app asked from the same one. A delete code (tied to the account that
     started it, and needing that account's own Google sign-in) still shows its code to compare. */
  info(code: string, net?: string): { expiresIn: number; ago: number; sameNetwork: boolean; cc?: string; delete?: true; uid?: number; confirm?: string } | null {
    const t = this.now();
    const p = this.live(code);
    if (!p || p.token || p.ok) return null;
    const asked = { expiresIn: Math.round((p.expires - t) / 1000), ago: Math.max(0, Math.round((t - p.at) / 1000)), sameNetwork: !!net && net === p.net, ...(p.cc ? { cc: p.cc } : {}) };
    return p.del ? { ...asked, confirm: p.confirm, delete: true as const, uid: p.uid! } : asked;
  }

  /* Continue on the browser page: the confirm code the player typed from the app; MAX_TRIES wrong ones end it */
  claim(code: string, confirm: string, mint: () => string, uid?: number): 'ok' | 'gone' | 'mismatch' {
    const p = this.live(code);
    /* (a delete code never signs anyone in) */
    if (!p || p.token || p.del) return 'gone';
    if (!sameConfirm(confirm, p.confirm)) {
      if (++p.tries >= MAX_TRIES) this.codes.delete(code);
      return 'mismatch';
    }
    p.token = mint();
    p.uid = uid;
    p.expires = Math.max(p.expires, this.now() + PICKUP_MS);
    return 'ok';
  }

  /* the browser page's delete confirm: whose account, once the confirm code matches (the Google check is the route's) */
  deleteOf(code: string, confirm: string): { uid: number } | 'gone' | 'mismatch' {
    const p = this.live(code);
    if (!p || !p.del || p.ok) return 'gone';
    if (!sameConfirm(confirm, p.confirm)) return 'mismatch';
    return { uid: p.uid! };
  }
  /* Google said it's them: the app may delete now */
  confirmDelete(code: string) {
    const p = this.live(code);
    if (!p || !p.del || p.ok) return false;
    p.ok = true;
    p.expires = Math.max(p.expires, this.now() + PICKUP_MS);
    return true;
  }
  /* DELETE /api/me from the app: the code it started, confirmed in the browser, for this account, once */
  takeDelete(code: string, secret: string, uid: number) {
    const p = this.live(code);
    if (!p || !p.del || !p.ok || !secret || secret !== p.secret || p.uid !== uid) return false;
    this.codes.delete(code);
    return true;
  }

  cancel(code: string) {
    const p = this.live(code);
    if (!p || p.token || p.ok) return false;
    this.codes.delete(code);
    return true;
  }

  /* the app: 'pending' until claimed, then the session once */
  poll(code: string, secret: string): { status: 'pending' } | { status: 'done'; token: string; uid?: number } | { status: 'confirmed' } | { status: 'gone' } {
    const p = this.live(code);
    if (!p || !secret || secret !== p.secret) return { status: 'gone' };
    /* a delete confirm: kept until DELETE /api/me uses it */
    if (p.del) return p.ok ? { status: 'confirmed' } : { status: 'pending' };
    if (!p.token) return { status: 'pending' };
    this.codes.delete(code);
    return { status: 'done', token: p.token, uid: p.uid };
  }
}

const sameConfirm = (given: unknown, confirm: string) => typeof given === 'string' && given.toUpperCase().replace(/[^A-Z0-9]/g, '') === confirm.replace('-', '');

const codes = new DesktopCodes();

/* DELETE /api/me { desktop, secret } (api.ts) */
export function desktopDeleteOk(code: unknown, secret: unknown, uid: number, store: DesktopCodes = codes) {
  return isCode(code) && typeof secret === 'string' && store.takeDelete(code, secret, uid);
}

/* The site's own Set-Cookie (auth.ts sessionCookie) as fields, so the app sets exactly the same cookie. It has no
   Domain, so it's host-only; the app sets it the same way. */
function cookieParts(setCookie: string) {
  const [pair, ...attrs] = setCookie.split(';').map((s) => s.trim());
  const at = pair.indexOf('=');
  const flag = (k: string) => attrs.find((a) => a.toLowerCase().startsWith(k.toLowerCase()));
  return {
    name: pair.slice(0, at),
    value: pair.slice(at + 1),
    path: flag('Path=')?.slice(5) ?? '/',
    httpOnly: !!flag('HttpOnly'),
    secure: !!attrs.find((a) => a.toLowerCase() === 'secure'),
    sameSite: (flag('SameSite=')?.slice(9).toLowerCase() ?? 'lax') as 'lax' | 'strict' | 'none',
    maxAge: Number(flag('Max-Age=')?.slice(8) ?? 0),
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const isCode = (c: unknown): c is string => typeof c === 'string' && /^[\w-]{40,64}$/.test(c);
const TEN_MIN = 10 * 60_000;
function tooMany(store: DesktopCodes, code: unknown, ip: string, uid?: number) {
  if (uid !== undefined && limited(`desk-user:${uid}`, limit('desktopAuth.desk-user.count'), TEN_MIN)) return true;
  if (isCode(code) && store.known(code)) return limited(`desk-code:${code}`, limit('desktopAuth.desk-code.count'), TEN_MIN);
  return limited(`desk-claim:${networkOf(ip)}`, limit('desktopAuth.desk-claim.count'), TEN_MIN);
}

export async function desktopRoute(
  ctx: { db: Db; user: UserRow | null; secure: boolean; ip: string; codes?: DesktopCodes; googleClientId?: string },
  req: Request,
  path: string,
  url: URL,
): Promise<Response | null> {
  const store = ctx.codes ?? codes;
  const ip = ctx.ip;
  const body = async () => (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (path === '/api/desktop/start' && req.method === 'POST') {
    if (limited(`desk-start:${networkOf(ip)}`, limit('desktopAuth.desk-start.count'), limit('desktopAuth.desk-start.ms'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    const s = store.start({ net: networkOf(ip), cc: whereOf(req.headers).cc ?? undefined });
    return s ? json(200, s) : json(503, { error: 'Busy. Try again in a minute.' });
  }
  if (path === '/api/desktop/info' && req.method === 'GET') {
    const code = url.searchParams.get('code');
    if (tooMany(store, code, ip, ctx.user?.id)) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    const i = isCode(code) ? store.info(code, networkOf(ip)) : null;
    if (!i) return json(404, { error: 'This sign-in link has expired.' });
    if (!i.delete || !i.uid) return json(200, i);
    /* a delete confirm: whose account it is, by name */
    const u = ctx.db.userById(i.uid);
    return u ? json(200, { confirm: i.confirm, expiresIn: i.expiresIn, delete: true, name: u.display_name || u.name }) : json(404, { error: 'This link has expired.' });
  }
  if (path === '/api/desktop/delete/start' && req.method === 'POST') {
    if (!ctx.user) return json(401, { error: 'Sign in first.' });
    if (!ctx.user.google_sub || !ctx.googleClientId) return json(400, { error: 'Use your password to delete.' });
    if (limited(`desk-start:${networkOf(ip)}`, limit('desktopAuth.desk-start.count.2'), limit('desktopAuth.desk-start.ms.2'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    const s = store.startDelete(ctx.user.id);
    return s ? json(200, s) : json(503, { error: 'Busy. Try again in a minute.' });
  }
  if (path === '/api/desktop/delete/confirm' && req.method === 'POST') {
    if (!ctx.googleClientId) return json(404, { error: 'Google sign-in is not set up.' });
    const b = await body();
    if (tooMany(store, b.code, ip, ctx.user?.id)) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    const d = isCode(b.code) ? store.deleteOf(b.code, String(b.confirm ?? '')) : 'gone';
    if (d === 'gone') return json(404, { error: 'This link has expired.' });
    if (d === 'mismatch') return json(400, { error: 'That code does not match.' });
    const u = ctx.db.userById(d.uid);
    if (!u?.google_sub) return json(404, { error: 'This link has expired.' });
    const g = await verifyGoogleToken(String(b.credential ?? ''), ctx.googleClientId).catch((e: Error) => e);
    if (g instanceof Error) return json(401, { error: g.message });
    if (g.sub !== u.google_sub) return json(401, { error: 'Use the Google account you sign in with.' });
    return store.confirmDelete(b.code as string) ? json(200, { ok: true }) : json(404, { error: 'This link has expired.' });
  }
  if (path === '/api/desktop/claim' && req.method === 'POST') {
    if (!ctx.user) return json(401, { error: 'Sign in first.' });
    if (limited(`desk-claim-user:${ctx.user.id}`, limit('desktopAuth.desk-claim-user.count'), limit('desktopAuth.desk-claim-user.ms'))) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    const b = await body();
    if (tooMany(store, b.code, ip, ctx.user.id)) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    if (!isCode(b.code)) return json(404, { error: 'This sign-in link has expired.' });
    const user = ctx.user;
    const r = store.claim(b.code, String(b.confirm ?? ''), () => newSession(ctx.db, user.id), user.id);
    if (r === 'gone') return json(404, { error: 'This sign-in link has expired.' });
    if (r === 'mismatch') return json(400, { error: 'That code does not match.' });
    return json(200, { ok: true });
  }
  if (path === '/api/desktop/cancel' && req.method === 'POST') {
    const b = await body();
    if (tooMany(store, b.code, ip)) return json(429, { error: 'Too many tries. Wait a few minutes.' });
    if (isCode(b.code)) store.cancel(b.code);
    return json(200, { ok: true });
  }
  if (path === '/api/desktop/poll' && req.method === 'GET') {
    /* every 2 s for up to 10 minutes */
    if (limited(`desk-poll:${networkOf(ip)}`, limit('desktopAuth.desk-poll.count'), limit('desktopAuth.desk-poll.ms'))) return json(429, { error: 'Too many requests. Slow down a little.' });
    const code = url.searchParams.get('code');
    const r = isCode(code) ? store.poll(code, req.headers.get('x-desktop-secret') ?? '') : { status: 'gone' as const };
    if (r.status !== 'done') return json(r.status === 'gone' ? 404 : 200, { status: r.status });
    /* the app itself picked up a session it started: that's a desktop sign-in */
    if (r.uid) grantDesktopFlair(ctx.db, r.uid);
    return json(200, { status: 'done', cookie: cookieParts(sessionCookie(r.token, ctx.secure)) });
  }
  if (path === '/api/desktop/flair' && req.method === 'POST') {
    if (!ctx.user) return json(401, { error: 'Sign in first.' });
    return json(404, { error: 'Not found.' });
  }
  return null;
}
