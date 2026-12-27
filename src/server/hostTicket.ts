/* Rooms on our own Node box: a region's public rooms can run outside
   Cloudflare, where the clock keeps real time. Joins, accounts and matchmaking still go through World: the Worker picks
   the room as before, then answers the join with {t:'goto', url} carrying a ticket, signed with the ROOM_HOST_KEY secret
   both sides hold, that says which room, who the player is (their account as World sees it, or a guest) and that
   Quick Play picked it. The page connects straight to the box. The box calls World back through the Worker's
   /api/__host/<path> with the same key, for the paths a room's Durable Object already calls (HOST_PATHS).
   Shared by the Worker and the Node box: Web Crypto only. */
import type { UserLite } from './hostTypes';
import { ROOM_POSTS, ROOM_READ_PATTERNS } from './roomWrites';

interface HostTicket {
  /* the public room's name (pub-<region>-<mode>-<id>) and region */
  room: string;
  region: string;
  /* the account as World read it from the cookie, or null for a guest */
  user: UserLite | null;
  /* Quick Play picked the room (it may fill an open ranked seat) */
  matched: boolean;
  /* ms since the epoch: a ticket is good for a minute */
  exp: number;
  /* one use: a random id the box remembers until the ticket runs out, so a copied ticket (a link, a log) joins once */
  nonce?: string;
  /* the network the join came from (ticketNet: an IPv4 address, or an IPv6 /64), for the box to compare with the
     socket's own; absent when the Worker didn't know it */
  net?: string;
  host?: string;
  port?: number;
}
export const TICKET_MS = 60_000;
/* the process a ticket names: World's `proc` (match, rust-join) when its shape holds and it agrees with the address's
   /p/<port>, else the port alone from the address, else nothing. Never guessed: a wrong one refuses every join there */
type TicketProc = { host?: string; port?: number };
const procPort = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 65535;
export const procHostOk = (h: unknown): h is string => typeof h === 'string' && /^[a-z0-9-]{1,16}$/.test(h);
function ticketProc(proc: unknown, address: string): TicketProc {
  const m = /\/p\/(\d{2,5})$/.exec(address);
  const at = m ? Number(m[1]) : NaN;
  const p = proc && typeof proc === 'object' ? (proc as { host?: unknown; port?: unknown }) : null;
  if (p && procHostOk(p.host) && procPort(p.port) && (!m || p.port === at)) return { host: p.host, port: p.port };
  return procPort(at) ? { port: at } : {};
}
/* the network a ticket is bound to: IPv4 as is, IPv6 by its /64 (one household or phone), lowercase; '' unknown */
function ticketNet(ip: string | null | undefined): string {
  const a = (ip ?? '').trim().toLowerCase();
  if (!a) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) return a;
  const v4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (v4) return v4[1];
  if (!a.includes(':')) return '';
  /* the first four groups, with :: expanded */
  const [head, tail = ''] = a.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = a.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  if (groups.length < 4) return '';
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
/* a ticket's one-use id */
const ticketNonce = () => b64u(crypto.getRandomValues(new Uint8Array(12)));

/* the longest ticket a box takes (its HTTP server's header limit is set above it, roomHost.ts) */
const TICKET_MAX = 900_000;

const enc = new TextEncoder();
const b64u = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => {
  const t = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const b = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
  return b;
};
const hmacKey = (key: string) => crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

async function signTicket(key: string, t: HostTicket): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(t)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(key), enc.encode(body)));
  return `${body}.${b64u(sig)}`;
}
/* a join's ticket, the one way every join to a server signs it: the hop (worker.ts gotoRoomHost) and the found answer's
   goto (directGo.ts mintDirect). One use (nonce), good for TICKET_MS, the network the join was asked from (`ip`), the
   process World placed it on (`proc` at `base`) */
export async function signJoin(key: string, o: { room: string; region: string; user: UserLite | null; matched: boolean; ip: string | null | undefined; proc?: unknown; base: string }, now: number): Promise<{ t: string; nonce: string }> {
  const net = ticketNet(o.ip);
  const nonce = ticketNonce();
  const t = await signTicket(key, { room: o.room, region: o.region, user: o.user, matched: o.matched, exp: now + TICKET_MS, nonce, ...(net ? { net } : {}), ...ticketProc(o.proc, o.base) });
  return { t, nonce };
}

export async function retryProof(key: string, nonce: string): Promise<string> {
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(`${key}\u0000retry`), enc.encode(nonce))));
}

/* the ticket if its signature holds and it hasn't run out, else null */
export async function readTicket(key: string, s: string | null, now: number): Promise<HostTicket | null> {
  if (!key || !s || s.length > TICKET_MAX) return null;
  /* (exactly <body>.<sig>: a ticket written with a third piece is not one; ticket.rs read refuses it the same way) */
  const parts = s.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  try {
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(key), unb64u(sig), enc.encode(body)))) return null;
    const t = JSON.parse(new TextDecoder().decode(unb64u(body))) as HostTicket;
    /* a public room, or a custom game, cup match or scrim by its code (roomPlace.ts customOnServer) */
    if (typeof t.room !== 'string' || !(/^pub-[a-z]+(-[a-z0-9]+)?-[a-z0-9_]+$/.test(t.room) || /^[a-z0-9]{3,12}$/.test(t.room)) || typeof t.exp !== 'number' || t.exp < now) return null;
    /* (the one-use id and the network, when there: short strings) */
    if (t.nonce !== undefined && (typeof t.nonce !== 'string' || t.nonce.length > 40)) return null;
    if (t.net !== undefined && (typeof t.net !== 'string' || t.net.length > 64)) return null;
    /* (the process it names, when there: a short id and a port) */
    if (t.host !== undefined && !procHostOk(t.host)) return null;
    if (t.port !== undefined && !procPort(t.port)) return null;
    return t;
  } catch {
    return null;
  }
}

/* ROOM_HOSTS: each region's boxes, one address or a list:
     {"wnam": ["wss://rooms-west.tagballs.example"], "enam": "wss://rooms-east.tagballs.example"}
   Regions not in it stay on Cloudflare. Which rooms may go to a box: roomPlace.ts. A region without a box of its own
   may use a box region on Automatic (regions.ts choosePublic). */
export interface RoomHostConfig {
  regions: Record<string, string[]>;
}
const HOST_URL = /^wss?:\/\/[a-z0-9.-]+(:\d+)?$/;
export function roomHosts(raw: string | undefined): RoomHostConfig {
  const out: RoomHostConfig = { regions: {} };
  if (!raw) return out;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    for (const [k, v] of Object.entries(o)) {
      if (!/^[a-z]{2,8}$/.test(k)) continue;
      const list = (Array.isArray(v) ? v : [v]).filter((u): u is string => typeof u === 'string' && HOST_URL.test(u)).slice(0, 8);
      if (list.length) out.regions[k] = [...new Set(list)];
    }
  } catch {
    /* a broken value: every room on Cloudflare */
  }
  return out;
}

/* World's internal paths a room host may call (what GameRoom's own `call` uses for public rooms) */
/* (the table, with each path's durable decision, is roomWrites.ts ROOM_POSTS) */
const HOST_PATHS: ReadonlySet<string> = new Set(ROOM_POSTS.keys());
export const hostPathOk = (path: string) => HOST_PATHS.has(path) || ROOM_READ_PATTERNS.some((r) => r.test(path));

/* the key check, in constant time: every character of the real key is compared whatever the given length (a length
   difference is folded into the result, not returned early, so the time shows neither; past the end of `given`,
   charCodeAt is NaN, which ^ treats as 0) */
export function hostKeyOk(given: string | null, real: string | undefined) {
  if (!real || !given) return false;
  let d = given.length ^ real.length;
  for (let i = 0; i < real.length; i++) d |= given.charCodeAt(i) ^ real.charCodeAt(i);
  return d === 0;
}
