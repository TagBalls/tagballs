/* Passwords and sessions with Web Crypto only, so this runs on Node and on Cloudflare Workers. */
import { limit } from './limits';
import type { Db, UserRow } from './db';

const enc = new TextEncoder();
const ITER = limit('auth.ITER'); /* the Workers ceiling for PBKDF2 */

const toB64 = (u8: Uint8Array) => btoa(String.fromCharCode(...u8));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pw: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(pw: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return ['pbkdf2', ITER, toB64(salt), toB64(await derive(pw, salt, ITER))].join('$');
}

export async function checkPassword(pw: string, stored: string) {
  const [kind, iter, salt, hash] = stored.split('$');
  if (kind !== 'pbkdf2') return false;
  const want = fromB64(hash);
  const got = await derive(pw, fromB64(salt), Number(iter));
  let diff = got.length ^ want.length;
  for (let i = 0; i < Math.min(got.length, want.length); i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

export const COOKIE = 'tb_session';
const MAX_AGE = limit('auth.MAX_AGE');

export function randomToken(bytes = 32) {
  const u8 = crypto.getRandomValues(new Uint8Array(bytes));
  return toB64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newSession(db: Db, userId: number) {
  const token = randomToken();
  db.insertSession(token, userId, Date.now());
  return token;
}

export function sessionCookie(token: string, secure: boolean) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure ? '; Secure' : ''}`;
}
export function clearCookie(secure: boolean) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

export function tokenFrom(headers: Headers) {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

/* The signed-in account, or null. A banned account counts as signed out (bannedFrom tells them why). */
export function userFrom(db: Db, headers: Headers): UserRow | null {
  const token = tokenFrom(headers);
  if (!token) return null;
  const u = db.session(token);
  if (!u || (u.banned_until ?? 0) > Date.now()) return null;
  /* when the session was last used: nothing reads it closely, so at most one write per session per N minutes (every
     signed-in call used to write a row, the biggest share of World's writes) */
  const now = Date.now();
  if (now - (touched.get(token) ?? 0) >= TOUCH_MS) {
    if (touched.size > 50_000) touched.clear();
    touched.set(token, now);
    db.touchSession(now, token);
  }
  return u;
}
const TOUCH_MS = limit('auth.TOUCH_MS');
const touched = new Map<string, number>();

/* the session's account when it is banned */
export function bannedFrom(db: Db, headers: Headers): UserRow | null {
  const token = tokenFrom(headers);
  const u = token ? db.session(token) : undefined;
  return u && (u.banned_until ?? 0) > Date.now() ? u : null;
}

export const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{1,14}[A-Za-z0-9_.]$/;

/* Fixed-window limiter, per key. */
const hits = new Map<string, { n: number; reset: number }>();
export function limited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, h] of hits) if (h.reset < now) hits.delete(k);
  const h = hits.get(key);
  if (!h || h.reset < now) {
    hits.set(key, { n: 1, reset: now + windowMs });
    return false;
  }
  h.n++;
  return h.n > max;
}

/* Several fixed windows on one action (an hour and a day): null when every window has room, and the try counts in
   each; else the first full window's index and the ms until it resets, and nothing counts. */
export function limitedAll(wins: readonly (readonly [key: string, max: number, windowMs: number])[]): { i: number; ms: number } | null {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, h] of hits) if (h.reset < now) hits.delete(k);
  for (let i = 0; i < wins.length; i++) {
    const h = hits.get(wins[i][0]);
    if (h && h.reset >= now && h.n >= wins[i][1]) return { i, ms: h.reset - now };
  }
  for (const [key, , windowMs] of wins) {
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else h.n++;
  }
  return null;
}
