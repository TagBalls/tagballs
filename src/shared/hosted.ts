/* Games hosted on a player's computer.
   Private custom games only. The room runs in the host's app, so nothing it says is trusted: these games are never
   recorded (no rating, ranked, achievements, records, XP or credits), like offline practice.
   Players reach it three ways: the same computer (in-page socket), the same network (desktop app to desktop app,
   ws:// through the app), or anywhere through the relay (wss://<site>/relay/<code>, browsers included).
   Shared by the relay (server/relay.ts), the registry (server/hosted.ts) and the host (client/game/hosted.ts). */
import type { GroupSeat } from './groups';

/* h + 7 letters or digits: never a private room code (6) or a group code (6) */
const HOSTED_CODE_RE = /^h[a-z0-9]{7}$/;
export const isHostedCode = (c: unknown): c is string => typeof c === 'string' && HOSTED_CODE_RE.test(c);

export const HOSTED_LIMITS = {
  /* hosted games at once, site-wide (the registry checks when one starts); MAX_HOSTED overrides it */
  maxGames: 30,
  /* starts per account in 10 minutes */
  startsPer10Min: 10,
  /* people connected through one relay at once */
  maxPlayers: 24,
  /* one hosted game runs at most this long, then the relay closes it */
  maxMs: 4 * 3600e3,
  /* relay traffic per game, both ways together: a steady rate and a burst, in bytes. 8 v 8 at 60 Hz to 24 people
     is about 0.55 MB/s, so this only stops abuse */
  bytesPerSec: 1_000_000,
  burstBytes: 8_000_000,
  /* one player's messages: per second and the burst (play sends far fewer: key changes, a heartbeat, pings) */
  msgsPerSec: 60,
  msgBurst: 180,
  /* the host's batches (one per tick): per second, and a burst that rides out a stalled relay catching up */
  hostMsgsPerSec: 150,
  hostMsgBurst: 1500,
  /* largest message from a player, and from the host (one batch) */
  playerMsgMax: 4096,
  hostMsgMax: 512 * 1024,
  /* players who arrive before the host app wait this long (and the next host has this long to take over) */
  hostWaitMs: 20_000,
  /* the room's checkpoint the host sends every checkpointMs (the relay keeps only the latest, for the next host) */
  checkpointMs: 2000,
  checkpointMax: 400_000,
  /* the host app checks in this often; a game not heard from for staleMs is gone */
  beatMs: 10_000,
  staleMs: 45_000,
  /* a LAN join ticket lasts this long */
  ticketMs: 120_000,
  /* after home base restarts (a deploy), a game its host checked in for within this long comes back with the host's
     next check-in (server/hosted.ts hosted_games); older, it's gone */
  restoreMs: 10 * 60_000,
};
export type HostedLimits = typeof HOSTED_LIMITS;

export const HOST_LEFT_MSG = 'The host left.';
export const HOST_ENDED_MSG = 'The host ended the game.';
export const HOSTED_GONE_MSG = 'That game has ended or the link is wrong.';
export const HOSTED_FULL_MSG = 'This game is full.';
export const HOSTED_WAIT_MSG = 'The host isn’t here yet. Try again in a moment.';
export const HOSTED_TIME_MSG = 'This game reached its time limit.';
export const HOSTED_BANDWIDTH_MSG = 'This game sent too much through the relay, so it closed.';
export const HOSTED_FLOOD_MSG = 'Too many messages. Disconnected.';
/* under 13 (server/privacy.ts): a hosted game runs on a stranger's computer, out of our reach */
export const HOSTED_KID_MSG = 'This game isn’t available on this account.';
export const HOSTED_BUSY_MSG = 'Too many games are hosted right now. Try again in a few minutes.';
/* the game passed to someone else (the host left, or gave it away with Make host) */
export const hostNowMsg = (name: string) => `${name} is the host now.`;

/* who a player is, as the server tells the host (never their IP, email or admin powers) */
export interface HostedUser {
  id: number;
  name: string;
  display?: string | null;
  xp: number;
  flair: string | null;
  cosmetics?: Record<string, unknown>;
  owned?: string[];
  plus?: boolean;
  hideDegree?: boolean;
  mutedUntil?: number;
  /* (never whether it's a child's account: under 13 can't reach a hosted game, server/hosted.ts) */
}

/* what a player's join asked for (the same query a /ws join has) */
export interface HostedQuery {
  spectate?: string;
  gid?: string;
  pw?: string;
  group?: string;
  /* this player can take over hosting (signed in, a browser that can run the room) */
  host?: string;
  /* 'rs': and can run the Rust room (shared/rustSimLive.ts rustSimHosted): only such a page takes over a game the Rust
     room runs (its checkpoint's eng) */
  eng?: string;
}

/* relay to host (text) */
export type RelayToHost =
  | { t: 'hello'; limits: Pick<HostedLimits, 'maxPlayers' | 'maxMs'> }
  | { t: 'join'; id: number; user: HostedUser | null; seat: GroupSeat | null; q: HostedQuery; tag: string }
  /* you gave the game to `name` (Make host): this connection is over, rejoin as a player */
  | { t: 'passed'; name: string }
  | { t: 'leave'; id: number }
  /* direct connections (WebRTC): an offer, answer or candidate from a player */
  | { t: 'signal'; id: number; data: unknown };
/* host to relay (text) */
/* end: the game is over for everyone (Close game), or with pass, hand it to the next host (leaving).
   pass: give it to player `id` (Make host). */
export type HostToRelay =
  | { t: 'kick'; id: number; msg?: string }
  | { t: 'end'; msg?: string; pass?: boolean }
  | { t: 'pass'; id: number }
  | { t: 'signal'; id: number; data: unknown };
/* relay to a player (text, next to the game's own messages): you're the next host (with the room's checkpoint), or
   the game is moving to `name`'s computer (reconnect in a moment) */
export type RelayToPlayer = { t: 'relay'; host: 'you'; name: string; cp: string } | { t: 'relay'; host: 'moving'; name: string };
/* player to relay: their tab was hidden or shown (the next host is picked from people looking at the game) */
export type PlayerToRelay = { t: 'relay'; hidden: boolean };
/* a frame for this id in the host's batch is the room's checkpoint (text), kept by the relay, never sent on */
export const CHECKPOINT_ID = 0;
/* which room a checkpoint's text is for (server/roomCheckpoint.ts): 'rs' the Rust room's (v 2, eng 'rs'), 'ts' any
   other; read when the game passes on, not on every checkpoint */
export function checkpointEngine(text: string | null): 'rs' | 'ts' {
  try {
    const cp = text ? (JSON.parse(text) as { v?: unknown; eng?: unknown }) : null;
    return cp?.v === 2 && cp.eng === 'rs' ? 'rs' : 'ts';
  } catch {
    return 'ts';
  }
}

/* the registry's answer about a hosted game (GET /api/hosted/<code>) */
export interface HostedInfo {
  code: string;
  host: { name: string; user: string };
  /* you are its host */
  mine: boolean;
  map: string;
  phase: string;
  humans: number;
  /* the host's addresses on its network ("192.168.1.20:41950"), only to people on the same network */
  lan?: string[];
  group?: string;
  /* the host only: yourself as players see you (what the relay tells the host about everyone else) */
  you?: HostedUser;
}

/* Binary frames between host and relay: any number of [u16 player id][u8 kind][u32 length][bytes]. The host sends a
   whole tick's messages to every player as one batch, so the relay gets one message per tick, not one per player. */
export const KIND_TEXT = 0, KIND_BIN = 1;
export interface Frame {
  id: number;
  kind: 0 | 1;
  data: Uint8Array;
}
const HEAD = 7;

export function packFrames(frames: Frame[]): Uint8Array {
  let size = 0;
  for (const f of frames) size += HEAD + f.data.byteLength;
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  let o = 0;
  for (const f of frames) {
    v.setUint16(o, f.id, true);
    v.setUint8(o + 2, f.kind);
    v.setUint32(o + 3, f.data.byteLength, true);
    out.set(f.data, o + HEAD);
    o += HEAD + f.data.byteLength;
  }
  return out;
}

/* null when the bytes don't add up (a broken or hostile batch) */
export function unpackFrames(buf: Uint8Array): Frame[] | null {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: Frame[] = [];
  let o = 0;
  while (o < buf.byteLength) {
    if (o + HEAD > buf.byteLength) return null;
    const id = v.getUint16(o, true), kind = v.getUint8(o + 2), len = v.getUint32(o + 3, true);
    if ((kind !== KIND_TEXT && kind !== KIND_BIN) || o + HEAD + len > buf.byteLength) return null;
    out.push({ id, kind: kind as 0 | 1, data: buf.subarray(o + HEAD, o + HEAD + len) });
    o += HEAD + len;
  }
  return out;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
export const textBytes = (s: string) => enc.encode(s);
export const bytesText = (b: Uint8Array) => dec.decode(b);

/* a LAN address the host may publish: a private IPv4 with a port */
export function isLanAddr(a: unknown): a is string {
  if (typeof a !== 'string') return false;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{2,5})$/.exec(a);
  if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  const port = Number(m[5]);
  if ([m[1], m[2], m[3], m[4]].some((n) => Number(n) > 255) || port < 1024 || port > 65535) return false;
  return x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
}
