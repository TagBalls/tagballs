
const WHO_COOKIE = 'tb_who';
const WHO_TTL_MS = 60 * 60_000;
/* the Worker keeps the key this long before asking World again (so a rotated key reaches every Worker within it) */
const WHO_KEY_MS = 30 * 60_000;
/* after World didn't hand the key over, don't ask again for this long: under load a retry on every request piled up
   (3,000 key calls in a 25 minute test) and only added to World's queue */
const WHO_KEY_RETRY_MS = 15_000;

const enc = new TextEncoder();
const b64u = (u8: Uint8Array) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

interface Who {
  uid: number;
  exp: number;
}

/* the session token's fingerprint: 8 bytes of SHA-256, base64url */
export async function sessionTag(token: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(token)));
  return b64u(d.slice(0, 8));
}

const keys = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string) {
  let k = keys.get(secret);
  if (!k) {
    if (keys.size > 4) keys.clear();
    k = crypto.subtle.importKey('raw', fromB64u(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keys.set(secret, k);
  }
  return k;
}

/* a new random key, base64url (World stores it) */
export function newWhoKey() {
  return b64u(crypto.getRandomValues(new Uint8Array(32)));
}

/* `<uid>.<exp base36>.<session tag>.<signature>` */
async function mintWho(secret: string, uid: number, token: string, now = Date.now()): Promise<string> {
  const body = `${uid}.${(now + WHO_TTL_MS).toString(36)}.${await sessionTag(token)}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body)));
  return `${body}.${b64u(sig)}`;
}

/* the account, when the note is well signed, not expired and made for this session token; else null */
async function verifyWho(secret: string, value: string | null, token: string | null, now = Date.now()): Promise<Who | null> {
  if (!value || !token || value.length > 200) return null;
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const [u, e, tag, sig] = parts;
  const uid = Number(u), exp = parseInt(e, 36);
  if (!Number.isInteger(uid) || uid <= 0 || !Number.isFinite(exp) || exp <= now) return null;
  let raw: Uint8Array;
  try {
    raw = fromB64u(sig);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), raw as BufferSource, enc.encode(`${u}.${e}.${tag}`));
  if (!ok || tag !== (await sessionTag(token))) return null;
  return { uid, exp };
}

/* should World mint a new one? (none, bad, or past half its life) */
export const whoStale = (w: Who | null, now = Date.now()) => !w || w.exp - now < WHO_TTL_MS / 2;

function whoCookie(value: string, secure: boolean) {
  return `${WHO_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(WHO_TTL_MS / 1000)}${secure ? '; Secure' : ''}`;
}
function clearWhoCookie(secure: boolean) {
  return `${WHO_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

function whoFromCookie(headers: Headers): string | null {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === WHO_COOKIE) return v.join('=') || null;
  }
  return null;
}

/* The Worker's side: the key from World, kept WHO_KEY_MS per isolate (one call at a time), and the verified account of a
   request, remembered per request object so several uses check once. */
export class WhoGate {
  private key: { value: string; at: number } | null = null;
  private loading: Promise<string | null> | null = null;
  private failedAt = -Infinity;
  private seen = new WeakMap<Request, Promise<Who | null>>();
  constructor(private fetchKey: () => Promise<string | null>, private now: () => number = Date.now) {}

  secret(): Promise<string | null> {
    const k = this.key;
    if (k && this.now() - k.at < WHO_KEY_MS) return Promise.resolve(k.value);
    /* World didn't answer a moment ago: the old key if there is one, else nobody is known here until the retry */
    if (this.now() - this.failedAt < WHO_KEY_RETRY_MS) return Promise.resolve(k?.value ?? null);
    const failed = () => {
      this.failedAt = this.now();
      return k?.value ?? null;
    };
    this.loading ??= this.fetchKey()
      .then((v) => {
        if (!v) return failed();
        this.key = { value: v, at: this.now() };
        return v;
      })
      .catch(failed)
      .finally(() => (this.loading = null));
    return this.loading;
  }

  /* the request's account by its tb_who note, or null (signed out, no note yet, or not valid) */
  of(req: Request, token: string | null): Promise<Who | null> {
    let p = this.seen.get(req);
    if (!p) {
      const value = whoFromCookie(req.headers);
      p = !token || !value ? Promise.resolve(null) : this.secret().then((s) => (s ? verifyWho(s, value, token, this.now()) : null)).catch(() => null);
      this.seen.set(req, p);
    }
    return p;
  }

  /* for tests and key rotation */
  forget() {
    this.key = null;
  }
}

/* World's side (worker.ts World.serve): adds a fresh note to an answer when the Worker asked for one (x-tb-who-need, set
   only by the Worker) and the session is good and not banned; clears the note when the answer changes the session
   cookie (sign in, sign out, account deleted), so a note never outlives the session it was made for. */
export async function attachWho(
  req: Request,
  res: Response,
  o: { session(token: string): { id: number; banned_until?: number | null } | undefined | null; secret(): string; sessionCookie: string; secure: boolean; now?: number },
): Promise<Response> {
  if (res.status === 101 || (res as { webSocket?: unknown }).webSocket) return res;
  const setsSession = (res.headers.get('set-cookie') ?? '').includes(`${o.sessionCookie}=`);
  let token: string | null = null;
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === o.sessionCookie) token = v.join('=') || null;
  }
  if (!setsSession && !(token && req.headers.get('x-tb-who-need') === '1')) return res;
  let cookie: string | null = null;
  const now = o.now ?? Date.now();
  if (setsSession) cookie = clearWhoCookie(o.secure);
  else if (token) {
    const u = o.session(token);
    if (u && (u.banned_until ?? 0) <= now) cookie = whoCookie(await mintWho(o.secret(), u.id, token, now), o.secure);
  }
  if (!cookie) return res;
  const out = new Response(res.body, res);
  out.headers.append('set-cookie', cookie);
  return out;
}
