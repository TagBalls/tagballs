
export type VoiceChannel = 'team' | 'group' | 'nearby' | 'all' | 'call';
export const VOICE_CHANNELS: VoiceChannel[] = ['team', 'group', 'nearby', 'all', 'call'];
export const isVoiceChannel = (c: unknown): c is VoiceChannel => c === 'team' || c === 'group' || c === 'nearby' || c === 'all' || c === 'call';
/* a game's two channels, Team first (the default) */
export type GameVoiceChannel = 'team' | 'all';
export const isGameVoiceChannel = (c: unknown): c is GameVoiceChannel => c === 'team' || c === 'all';
export const VOICE_CHANNEL_LABEL: Record<VoiceChannel, string> = { team: 'Team', group: 'Group', nearby: 'Nearby', all: 'All', call: 'Call' };
/* "Talking to …" */
export const VOICE_TO: Record<VoiceChannel, string> = { team: 'team', group: 'group', nearby: 'people nearby', all: 'everyone', call: 'call' };

/* Nearby: a listener hears a speaker at full volume within NEARBY_FULL tiles, fading (eased) to silent at
   NEARBY_SILENT and beyond; the gain multiplies the voice volume of that one connection. */
const NEARBY_FULL = 2;
const NEARBY_SILENT = 7;
export function nearbyGain(tiles: number): number {
  if (!Number.isFinite(tiles) || tiles >= NEARBY_SILENT) return 0;
  if (tiles <= NEARBY_FULL) return 1;
  const u = 1 - (tiles - NEARBY_FULL) / (NEARBY_SILENT - NEARBY_FULL);
  return u * u;
}
const NEARBY_SEND = NEARBY_SILENT + 1;
export const nearbySends = (tiles: number) => Number.isFinite(tiles) && tiles < NEARBY_SEND;

interface VoiceMutes {
  all: boolean;
  team: boolean;
  /* an account muted by you (lower case) */
  muted: (user: string) => boolean;
}
export function voicePeerMuted(m: VoiceMutes, peer: { user?: string; mate?: boolean }): boolean {
  if (m.all) return true;
  if (m.team && peer.mate) return true;
  return !!peer.user && m.muted(peer.user.toLowerCase());
}

/* push to talk: the microphone stays open this long after the key goes up (a quick second line needs no new open) */
export const VOICE_MIC_HOLD_MS = 1500;
export const VOICE_TAP_MS = 250;

/* Whether a speaker on channel `ch` reaches a listener in the same game (the group channel goes through the group's own
   connections, never the room's). Spectators are a team of their own. */
export function voiceHears(ch: VoiceChannel, speakerTeam: number, listenerTeam: number): boolean {
  /* (nearby reaches everyone linked; each listener turns it down by distance; all reaches everyone in the game, each
     listener's Hear All channel deciding: voiceHearsCh) */
  if (ch === 'nearby' || ch === 'all') return true;
  if (ch === 'team') return speakerTeam === listenerTeam;
  return false;
}
/* Whether a player hears a game channel, by the channel they talk on and their Hear All channel: on, both; off, only
   their own (shared by the room's links, the sender's routing and the listener's own check) */
export function voiceHearsCh(ch: GameVoiceChannel, theirs: GameVoiceChannel, hearAll: boolean): boolean {
  return hearAll || ch === theirs;
}

/* accounts younger than this listen only in public games */
export const VOICE_AGE_MS = 864e5;
export const VOICE_MAX_LINKS = 15;

/* A player in voice you connect to, as the room (or group) tells each member: their player id (a member id in a
   group), their voice session (a fresh number each time they turn voice on, so a reused id or an old message never
   reaches the wrong connection), whether they may talk, their channel when it isn't Team (so a listener can tag it
   and a talker reach only who hears it), and ha: false when their Hear All channel is off (they hear only their own). */
export interface VoicePeer {
  id: number;
  k: number;
  tx: boolean;
  ch?: 'nearby' | 'all';
  ha?: false;
}

/* Group voice in the group's poll (server/groupVoice.ts): you're in it (k: your session, tx: you may talk, why: why
   not), the members in it you connect to (peers: member ids; name and account for the speaking marks), and setup
   messages waiting for you. */
export interface GroupVoiceView {
  k: number;
  tx: boolean;
  why?: string;
  peers: (VoicePeer & { name: string; user?: string })[];
  rtc?: { from: number; k: number; d: RtcSignal }[];
  /* someone in voice here is out of reach: no relay on one side (VOICE_MSG.friendsOnly) */
  fo?: true;
}

/* one setup message: a description (offer or answer) or a network candidate (null: no more candidates) */
export interface RtcSignal {
  sdp?: { type: 'offer' | 'answer'; sdp: string };
  ice?: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } | null;
}

const RTC_SDP_MAX = 16_000;
const RTC_ICE_MAX = 1_000;

const NO_ADDR = '0.0.0.0';
/* a candidate line's attribute (without "a=" or "candidate:") made relay only, or null to drop it */
function relayCandidate(c: string): string | null {
  const t = c.trim().split(/\s+/);
  /* foundation component transport priority address port "typ" type [raddr a rport p] [ext ...] */
  if (t.length < 8 || t[6].toLowerCase() !== 'typ' || t[7].toLowerCase() !== 'relay') return null;
  for (let i = 8; i + 1 < t.length; i += 2) {
    const k = t[i].toLowerCase();
    if (k === 'raddr') t[i + 1] = NO_ADDR;
    else if (k === 'rport') t[i + 1] = '0';
  }
  return t.join(' ');
}
/* a description with only relay candidates and no addresses in its connection lines */
function relaySdp(sdp: string): string {
  const out: string[] = [];
  for (const line of sdp.split(/\r?\n/)) {
    if (/^a=candidate:/i.test(line)) {
      const c = relayCandidate(line.slice('a=candidate:'.length));
      if (c) out.push(`a=candidate:${c}`);
    } else if (/^a=remote-candidates:/i.test(line)) continue;
    else if (/^c=/i.test(line)) out.push(`c=IN IP4 ${NO_ADDR}`);
    else if (/^a=rtcp:/i.test(line)) out.push(`a=rtcp:${/^a=rtcp:(\d{1,5})/i.exec(line)?.[1] ?? '9'} IN IP4 ${NO_ADDR}`);
    else if (/^o=/i.test(line)) {
      const t = line.split(/\s+/);
      out.push(t.length >= 6 ? [...t.slice(0, 4), 'IP4', '127.0.0.1'].join(' ') : line);
    } else out.push(line);
  }
  return out.join('\r\n');
}

/* a candidate line's attribute (without "a=" or "candidate:") that is a relay one */
const isRelayCandidate = (c: string) => {
  const t = c.trim().split(/\s+/);
  return t.length >= 8 && t[6].toLowerCase() === 'typ' && t[7].toLowerCase() === 'relay';
};
/* a description with no relay candidates (a voice call of two: direct only, server/calls.ts) */
function noRelaySdp(sdp: string): string {
  return sdp
    .split(/\r?\n/)
    .filter((line) => !(/^a=candidate:/i.test(line) && isRelayCandidate(line.slice('a=candidate:'.length))))
    .join('\r\n');
}

/* A setup message from a browser, checked and stripped to what it may carry, or null. relay: between players who
   didn't choose each other, relay candidates only (relaySdp; a trickled candidate that isn't one is dropped).
   noRelay: the other way, no relay candidate (a voice call that may not use the relay: noRelaySdp; a trickled relay
   candidate is dropped). */
export function cleanSignal(d: unknown, relay = false, noRelay = false): RtcSignal | null {
  if (!d || typeof d !== 'object') return null;
  const o = d as Record<string, unknown>;
  if (o.sdp !== undefined) {
    const s = o.sdp as Record<string, unknown> | null;
    if (!s || (s.type !== 'offer' && s.type !== 'answer') || typeof s.sdp !== 'string' || s.sdp.length > RTC_SDP_MAX || !s.sdp.startsWith('v=0')) return null;
    return { sdp: { type: s.type, sdp: relay ? relaySdp(s.sdp) : noRelay ? noRelaySdp(s.sdp) : s.sdp } };
  }
  if ('ice' in o) {
    if (o.ice === null) return { ice: null };
    const c = o.ice as Record<string, unknown>;
    if (!c || typeof c !== 'object' || typeof c.candidate !== 'string' || c.candidate.length > RTC_ICE_MAX) return null;
    const mid = typeof c.sdpMid === 'string' && c.sdpMid.length <= 32 ? c.sdpMid : null;
    const line = typeof c.sdpMLineIndex === 'number' && Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex < 16 ? c.sdpMLineIndex : null;
    let cand = c.candidate;
    if (relay && cand !== '') {
      /* (the empty candidate ends the list; anything else must be a relay one) */
      const m = /^(?:a=)?candidate:(.*)$/is.exec(cand.trim());
      const r = m ? relayCandidate(m[1]) : null;
      if (!r) return null;
      cand = `candidate:${r}`;
    } else if (noRelay && cand !== '') {
      const m = /^(?:a=)?candidate:(.*)$/is.exec(cand.trim());
      if (!m || isRelayCandidate(m[1])) return null;
    }
    return { ice: { candidate: cand, sdpMid: mid, sdpMLineIndex: line } };
  }
  return null;
}

/* Whether a description offers to send audio: an audio media section (m=audio, any case) that isn't rejected (port 0)
   and whose direction is sendrecv or sendonly. A section's direction is its last direction attribute, exactly
   a=sendrecv, a=sendonly, a=recvonly or a=inactive (anything else, a=recvonly-x, is not a direction), sendrecv when it
   has none. A session-level direction (before the first m= line) is not read: a browser may ignore it, so a section
   without its own counts as sending. */
const DIRS = new Set(['sendrecv', 'sendonly', 'recvonly', 'inactive']);
const dirOf = (lines: string[], dflt: string) => {
  let d = dflt;
  for (const l of lines) {
    const m = /^a=([A-Za-z-]+)\s*$/.exec(l);
    if (m && DIRS.has(m[1].toLowerCase())) d = m[1].toLowerCase();
  }
  return d;
};
export function sdpSends(sdp: string): boolean {
  const lines = sdp.split(/\r?\n/);
  const first = lines.findIndex((l) => /^m=/i.test(l));
  if (first < 0) return false;
  for (let i = first; i < lines.length; ) {
    let j = i + 1;
    while (j < lines.length && !/^m=/i.test(lines[j])) j++;
    const m = /^m=(\S+)\s+(\d+)/i.exec(lines[i]);
    if (m && m[1].toLowerCase() === 'audio' && Number(m[2]) !== 0) {
      const d = dirOf(lines.slice(i + 1, j), 'sendrecv');
      if (d === 'sendrecv' || d === 'sendonly') return true;
    }
    i = j;
  }
  return false;
}

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}
export const PUBLIC_STUN: IceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
/* when a page asks for relay credentials again (game/voice.ts, game/groupVoice.ts, game/callMesh.ts): three quarters
   of the way through their lifetime as the answer gives it (ttl, s: server/voiceIce.ts TURN_TTL, 2 hours: at 90
   minutes), at most ICE_REFRESH_MS and at least 5 s; an answer without one, ICE_REFRESH_MS. The new ones go on the
   connections up too (voiceMesh.ts renewIce), before the relay ends the old ones */
export const ICE_REFRESH_MS = 90 * 60_000;
export const iceRefreshMs = (ttl: unknown) => (typeof ttl === 'number' && ttl > 0 ? Math.max(5000, Math.min(ICE_REFRESH_MS, Math.round(ttl * 750))) : ICE_REFRESH_MS);
/* the list holds a TURN relay (then voice goes through relays only: game/voiceMesh.ts relay) */
export const hasTurn = (list: IceServer[]) => list.some((s) => (typeof s.urls === 'string' ? [s.urls] : s.urls).some((u) => /^turns?:/.test(u)));

/* copy */
export const VOICE_MSG = {
  /* the group's voice (server/groupVoice.ts): accounts only */
  guest: 'Sign in to use voice.',
  /* a guest in a game's voice: listening, the mic needs an account */
  guestTalk: 'Sign in to talk.',
  /* voice without a TURN relay: only people who chose each other connect (server/voice.ts close) */
  friendsOnly: 'Voice reaches friends and your group only',
  listenOnly: 'New accounts can listen but not talk yet.',
  muted: 'You’re muted, so you can listen but not talk.',
  noNet: 'Voice couldn’t connect on this network',
  noMic: 'No microphone. Check your browser’s permission.',
  slow: 'Slow down. Voice is back in a few seconds.',
  /* (the alone look's tooltip: the pill shows it by its look, no sentence) */
  nobody: 'Nobody to hear you yet',
  /* the browser holds voices until a click or key on the page (its autoplay rule, after a reload) */
  unlock: 'Press any key to hear voice',
} as const;
