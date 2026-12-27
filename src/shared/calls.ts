import type { IceServer, RtcSignal, VoicePeer } from './voice';

/* most people in a call, you included (a mesh: each browser one connection per other person; design section 2) */
export const CALL_MAX = 5;
/* how long a call rings */
export const CALL_RING_MS = 45_000;
/* a page that stopped asking this long drops out of its call (it asks every CALL_SLOW_MS at least) */
export const CALL_STALE_MS = 75_000;
/* the page's ask while nothing is being set up, and while something is */
export const CALL_SLOW_MS = 30_000;
export const CALL_FAST_MS = 1000;
/* after a change the page asks fast this long */
export const CALL_SETTLE_MS = 15_000;

export type CallLink = 'self' | 'direct' | 'relay' | 'none' | 'blocked';


/* someone in your call as you see them: a number for this call only (never an account id), their name, ringing or in,
   and how your browser reaches them: direct (friends both ways), relay (through the relay only), none (no path: one
   browser has no relay), blocked (you blocked them: never linked). Someone who blocked you shows as none. */
export interface CallMember {
  id: number;
  name: string;
  state: 'ringing' | 'in';
  link: CallLink;
  /* in voice now (their page is connected to the call) */
  v?: true;
}

/* your call (GET /api/call): you (your number), your voice session (k: 0 until your page turns voice on), whether you
   may talk (tx; why not), the people, those your browser connects to (peers, with d: direct), setup messages waiting,
   and rev: changes with every change to the people */
export interface CallView {
  id: string;
  rev: number;
  you: number;
  k: number;
  tx: boolean;
  why?: string;
  members: CallMember[];
  /* d: friends both ways (a direct connection); rl: this pair may use the relay (direct first for friends; relay to
     relay for anyone else) */
  peers: (VoicePeer & { name: string; user: string; d?: true; rl?: true })[];
  rtc?: { from: number; k: number; d: RtcSignal }[];
  /* you have a pair that may use the relay: ask POST /api/call/<id>/ice for relay credentials (once a voice session) */
  g?: true;
  /* the relay is off (VOICE_CALL_RELAY): a group call connects friends of each other only */
  ro?: true;
}

/* POST /api/call/<id>/ice: relay credentials, only for a call with a pair that may use the relay (else public STUN) */
export interface CallIce {
  iceServers: IceServer[];
  turn: boolean;
  note?: string;
  retry?: number;
  /* how long the relay credentials last (s; shared/voice.ts iceRefreshMs) */
  ttl?: number;
}

/* a call ringing you: who rang, who else is in it, ms left */
export interface CallRing {
  id: string;
  from: string;
  with: string[];
  left: number;
}

export interface CallAnswer {
  call: CallView | null;
  rings: CallRing[];
  /* your call of two just ended because the other page couldn't connect directly (no relay for two) */
  ended?: 'direct';
}

/* the social poll's few bytes (SocialPoll.vc): the call you're in (c, its rev r) and how many calls ring you (n); the
   page asks GET /api/call when any of it changes */
export interface CallMark {
  c?: string;
  r?: number;
  n?: number;
}

export const CALL_MSG = {
  friends: 'You can call friends only.',
  full: `A call has ${CALL_MAX} people at most.`,
  slow: 'Too many calls. Try again in a few minutes.',
  gone: 'That call ended.',
  guest: 'Sign in to call.',
  /* a call of two whose networks can't connect browser to browser (no relay for two) */
  direct: 'Can’t connect directly',
  /* the relay is off: the call section's line (CallView.ro) */
  relayOff: 'Only friends of each other can connect right now.',
} as const;
