import { hasTurn, PUBLIC_STUN, voicePeerMuted, type IceServer, type RtcSignal, type VoiceChannel, type VoicePeer } from '../../shared/voice';
import { getVoiceSettings, talkLevel, voiceMutedName } from '../lib/voiceSettings';
import { socialState, subscribeSocial } from '../lib/social';
import { isHiddenPlayer, isHiddenUser, subscribeIgnores } from '../lib/ignore';
import { onSettings } from '../lib/settings';
import { subscribeVoiceSettings } from '../lib/voiceSettings';
import { applySink, onDevicesChange, outputId } from '../lib/audioOut';
import { mic } from './voiceMic';
import { VOICE_MAX_BITRATE } from '../../shared/voiceBitrate';
import { withVoiceOpus } from './voiceSdp';

const voiceDesc = (d: RTCSessionDescriptionInit): RTCSessionDescriptionInit => (d.sdp ? { type: d.type, sdp: withVoiceOpus(d.sdp, VOICE_MAX_BITRATE) } : d);

/* a sender's most (VOICE_MAX_BITRATE), set on an answered connection (an offered one asks for it in addTransceiver);
   a browser that can't keeps its own */
async function capBitrate(sender: RTCRtpSender) {
  try {
    const prm = sender.getParameters();
    if (!prm.encodings?.length) prm.encodings = [{}];
    if (prm.encodings[0].maxBitrate === VOICE_MAX_BITRATE) return;
    prm.encodings[0].maxBitrate = VOICE_MAX_BITRATE;
    await sender.setParameters(prm);
  } catch {
    /* not supported here */
  }
}

export type PeerState = 'connecting' | 'connected' | 'failed' | 'idle';

export interface MeshPeer {
  key: string;
  id: number;
  k: number;
  tx: boolean;
  /* the channel they talk on when it isn't Team: Nearby (heard by distance) or All; and ha: false when they hear only
     that one (their Hear All channel off) */
  ch?: 'nearby' | 'all';
  ha?: false;
  /* how loud this connection plays (0 to 1, times the voice volume): Nearby's distance (game/voice.ts) */
  gain: number;
  /* (group peers: their name and account) */
  name?: string;
  user?: string;
  /* a call's friend (server/calls.ts, d): a direct connection even with relay servers, the relay only as a fallback */
  d?: true;
  /* a call's pair that may use the relay (server/calls.ts rl; perPeerRelay): without it, no relay server at all */
  rl?: true;
  /* when its connection was made (restarts: an ask for a new offer just after one is ignored) */
  madeAt?: number;
  /* a connection gone quiet (disconnected), given DROP_MS to come back by itself (restarts) */
  quiet?: ReturnType<typeof setTimeout>;
  /* new relay credentials came while an offer and answer were under way: its ICE restart once they finish (renewIce) */
  renew?: boolean;
  offerer: boolean;
  pc: RTCPeerConnection | null;
  sender: RTCRtpSender | null;
  /* the track on it now, and whether it's the microphone (not silence) */
  sent: MediaStreamTrack | null;
  mic: boolean;
  state: PeerState;
  audio: HTMLAudioElement | null;
  /* talking now: level 0 to 1, and when the last packet came */
  level: number;
  heardAt: number;
  tries: number;
  /* the browser refused to play it (no click or key on this page yet: its autoplay rule) */
  blocked?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface MeshHost {
  /* your id on this mesh's list (the lower id offers) */
  you(): number;
  send(to: number, k: number, d: RtcSignal): void;
  /* the account behind a peer, for mutes */
  userOf(p: MeshPeer): string | undefined;
  /* whether this peer hears channel ch */
  hears(p: MeshPeer, ch: VoiceChannel): boolean;
  /* a teammate in this game (Mute team) */
  mate?(p: MeshPeer): boolean;
  /* not heard now by the channel rules (game/voice.ts: an All talker while you hear only Team, say): silent, never
     marked talking */
  unheard?(p: MeshPeer): boolean;
  changed(): void;
}

/* how long to gather candidates before sending a description anyway, how long a connection may take, how many tries */
const ICE_WAIT_MS = 2500;
const CONNECT_MS = 15_000;
const TRIES = 3;
/* restarts: a connection disconnected this long is made again (the browser says failed only after about 30 s), and an
   ask for a new offer (AGAIN) within this long of the last one is the same drop, already being handled */
const DROP_MS = 4000;
const AGAIN_MIN_MS = 6000;
/* restarts: the answering side's ask for a new offer (its connection dropped or never came). This mesh never trickles
   candidates (they go inside the description), so an end of candidates alone means this. */
const AGAIN: RtcSignal = { ice: null };
const noTurn = (list: IceServer[]) => list.map((s) => ({ ...s, urls: (typeof s.urls === 'string' ? [s.urls] : s.urls).filter((u) => !/^turns?:/i.test(u)) })).filter((s) => s.urls.length);
/* a connection's DTLS certificate fingerprint as its description says: an offer with the one already in use is a new
   offer on the same connection (an ICE restart: renewIce), any other is a new connection */
const iceUfragOf = (sdp: string) => /^a=ice-ufrag:(\S+)/m.exec(sdp)?.[1] ?? '';
const fingerprintOf = (sdp: string | undefined) => /^a=fingerprint:(.+)$/im.exec(sdp ?? '')?.[1]?.trim().toLowerCase() ?? '';
/* a packet this recent counts (older: the stream stopped), and a voice over the Talking threshold is talking, held
   this long after it drops */
const HEARD_MS = 260;
const HOLD_MS = 300;

/* the receiver's packet time, on whichever clock this browser uses for it */
const ageOf = (t: number) => Math.min(Math.abs(performance.now() - t), Math.abs(Date.now() - t));

export class Mesh {
  ice: IceServer[] = PUBLIC_STUN;
  /* TURN relay servers came with ice: every connection goes through them only (iceTransportPolicy 'relay'), so no
     other player's browser, or its relay, ever sees your address (shared/voice.ts, "Whose browsers connect") */
  relay = false;
  /* a call's mesh (server/calls.ts): the relay only on a pair the server marks rl; every other connection gets no
     relay server, so it can only go direct (game and group meshes: off, every connection as `relay` says) */
  perPeerRelay = false;
  /* a call's mesh: a dropped connection comes back (the counted tries start again once one is up; a disconnected one
     is made again after DROP_MS; the answering side asks for a new offer, AGAIN). Game and group meshes: off, as before */
  restarts = false;
  /* you may talk (the server's word) */
  tx = false;
  readonly peers = new Map<string, MeshPeer>();
  private early: { at: number; from: number; k: number; d: RtcSignal }[] = [];
  /* each connection's setup messages and ICE restarts, one at a time in order */
  private queues = new Map<string, Promise<void>>();
  private track: MediaStreamTrack | null = null;
  private ch: VoiceChannel = 'team';
  private closed = false;
  private unDevices: () => void;
  private unPeople: (() => void)[];
  /* the active channel's mesh (game/voiceTalk.ts: one channel at a time, by page): only it plays and marks talkers;
     the other stays connected, silent, so a switch is instant */
  active = true;

  constructor(private host: MeshHost, readonly tag: string) {
    this.unDevices = onDevicesChange(() => this.followOutput());
    /* a block, an ignore, a mute (yours, Mute all or Mute team) on someone already connected: at once, not with the
       next peer list or step */
    const refresh = () => this.refresh();
    this.unPeople = [subscribeSocial(refresh), subscribeIgnores(refresh), onSettings(refresh), subscribeVoiceSettings(refresh)];
  }

  /* every connection's microphone and output again (cheap: nothing changes unless someone's state did) */
  private refresh() {
    if (this.closed) return;
    for (const p of this.peers.values()) {
      this.applyRoute(p);
      this.applyOutput(p);
    }
  }

  /* never sent your microphone: someone you blocked or ignored (signed in, from your friends list; a guest player you
     ignored in this game, by id: lib/ignore.ts) */
  withheld(p: MeshPeer) {
    const u = this.host.userOf(p);
    return this.tag === 'room' ? isHiddenPlayer({ id: p.id, user: u }) : isHiddenUser(u);
  }

  /* a device came or went: on the system default, each voice is attached again so it plays on the new default (the
     picked output is pointed again in applyOutput) */
  private followOutput() {
    if (outputId()) return;
    for (const p of this.peers.values()) {
      const a = p.audio;
      if (!a?.srcObject) continue;
      const s = a.srcObject;
      a.srcObject = null;
      a.srcObject = s;
      this.play(p);
    }
  }

  /* play their voice; a refusal for want of a click or key marks it (the pill says a key unlocks sound) */
  private play(p: MeshPeer) {
    const a = p.audio;
    if (!a) return;
    a.play().then(
      () => {
        if (p.blocked) {
          p.blocked = false;
          this.host.changed();
        }
      },
      (e: unknown) => {
        if ((e as Error)?.name !== 'NotAllowedError' || p.audio !== a || p.blocked) return;
        p.blocked = true;
        this.host.changed();
      },
    );
  }
  /* a voice is waiting for the first click or key */
  get locked() {
    for (const p of this.peers.values()) if (p.blocked && p.audio) return true;
    return false;
  }

  /* the server's list (and whether you may talk) */
  setPeers(list: VoicePeer[] | (VoicePeer & { name?: string; user?: string; d?: true; rl?: true })[], tx: boolean) {
    if (this.closed) return;
    /* may talk now, or not any more: every connection is rebuilt with the right directions */
    if (tx !== this.tx) {
      this.tx = tx;
      for (const p of this.peers.values()) this.closePeer(p);
      this.peers.clear();
    }
    const want = new Map(list.map((q) => [`${q.id}:${q.k}`, q]));
    for (const [key, p] of this.peers) {
      if (!want.has(key)) {
        this.closePeer(p);
        this.peers.delete(key);
      }
    }
    for (const [key, q] of want) {
      let had = this.peers.get(key);
      const extra = q as { name?: string; user?: string; d?: true; rl?: true };
      /* the server changed whether they may talk (a moderator's mute starts or ends) on a connection already up: it's
         made again with the right directions, so a muted talker's audio stops at once (their page isn't trusted to
         stop sending; a listen-only peer's audio is never played: onTrack) */
      /* (or whether it may be direct: a friendship ended mid-call, so relay only from now: server/calls.ts) */
      if (had && (had.tx !== q.tx || had.d !== extra.d)) {
        this.closePeer(had);
        this.peers.delete(key);
        had = undefined;
      }
      if (had) {
        had.ch = q.ch;
        had.ha = q.ha;
        had.name = extra.name ?? had.name;
        had.user = extra.user ?? had.user;
        if (had.rl !== extra.rl) {
          if (extra.rl) had.rl = true;
          else delete had.rl;
          if (extra.rl && had.state === 'failed') this.revive(had);
          else if (!extra.rl && this.perPeerRelay) this.direct(had);
        }
        /* (their channel or Hear All channel changed: whether they hear yours too) */
        this.applyRoute(had);
        continue;
      }
      const p: MeshPeer = { key, id: q.id, k: q.k, tx: q.tx, ch: q.ch, ha: q.ha, name: extra.name, user: extra.user, ...(extra.d ? { d: true as const } : {}), ...(extra.rl ? { rl: true as const } : {}), gain: 1, offerer: this.host.you() < q.id, pc: null, sender: null, sent: null, mic: false, state: 'connecting', audio: null, level: 0, heardAt: 0, tries: 0 };
      this.peers.set(key, p);
      /* nobody would send anything: no connection at all */
      if (!q.tx && !this.tx) {
        p.state = 'idle';
        continue;
      }
      if (p.offerer) void this.offer(p);
      else p.timer = setTimeout(() => this.timeout(p), CONNECT_MS);
    }
    /* messages that came before the list did */
    const now = performance.now();
    const early = this.early.filter((e) => now - e.at < 8000);
    this.early = [];
    for (const e of early) void this.onSignal(e.from, e.k, e.d);
    this.host.changed();
  }

  /* what to send: the microphone's track (or none) to whoever channel ch reaches */
  route(track: MediaStreamTrack | null, ch: VoiceChannel) {
    this.track = track;
    this.ch = ch;
    for (const p of this.peers.values()) this.applyRoute(p);
  }
  /* the microphone is routed now (you talk on this mesh's channel), and once more by who hears it now: a team switch
     that left the server's list as it was (game/voice.ts checkTeams) */
  get carrying() {
    return !!this.track && this.tx;
  }
  reroute() {
    for (const p of this.peers.values()) this.applyRoute(p);
  }
  /* how many connections channel ch reaches (up or on their way; not failed, not listen-only both ways) */
  reach(ch: VoiceChannel) {
    let n = 0;
    for (const p of this.peers.values()) if ((p.state === 'connected' || p.state === 'connecting') && this.host.hears(p, ch)) n++;
    return n;
  }
  /* anyone connected, or on their way (game/voiceTalk.ts runs its loop only then) */
  get live() {
    for (const p of this.peers.values()) if (p.state === 'connected' || p.state === 'connecting') return true;
    return false;
  }
  /* the microphone is on a connection right now */
  get sending() {
    for (const p of this.peers.values()) if (p.mic) return true;
    return false;
  }

  /* the microphone to whoever the channel reaches, silence to everyone else you may talk to */
  private applyRoute(p: MeshPeer) {
    if (!p.sender || !this.tx) return;
    const live = !!this.track && this.host.hears(p, this.ch) && !this.withheld(p);
    const t = live ? this.track : mic.silence();
    if (p.sent === t) return;
    p.sent = t;
    p.mic = live;
    void p.sender.replaceTrack(t).catch(() => {});
  }

  close() {
    this.closed = true;
    this.unDevices();
    for (const un of this.unPeople) un();
    for (const p of this.peers.values()) this.closePeer(p);
    this.peers.clear();
    this.early = [];
    this.track = null;
  }

  renewIce(list: IceServer[]) {
    if (this.closed) return;
    this.ice = list;
    if (!hasTurn(list)) return;
    for (const p of this.peers.values()) void this.inTurn(p.key, () => this.restartIce(p));
  }
  /* job after everything already queued for this connection */
  private inTurn(key: string, job: () => Promise<unknown>): Promise<void> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(job).then(
      () => {},
      () => {},
    );
    this.queues.set(key, next);
    void next.then(() => {
      if (this.queues.get(key) === next) this.queues.delete(key);
    });
    return next;
  }
  /* the servers a connection to p is given (a call: a pair without rl gets no relay server, so it never allocates one;
     perPeerRelay) */
  private serversFor(p: MeshPeer) {
    return this.perPeerRelay && !p.rl ? noTurn(this.ice) : this.ice;
  }
  private async restartIce(p: MeshPeer) {
    const pc = p.pc;
    if (!pc || this.closed || this.peers.get(p.key) !== p || (this.perPeerRelay && !p.rl) || pc.connectionState === 'closed') return;
    try {
      pc.setConfiguration({ ...pc.getConfiguration(), iceServers: this.serversFor(p) as RTCIceServer[] });
    } catch {
      return;
    }
    /* (still connecting: it gathers with the new servers; an exchange under way: once it's done) */
    if (p.state !== 'connected') return;
    if (pc.signalingState !== 'stable') return void (p.renew = true);
    p.renew = false;
    pc.restartIce();
    try {
      await this.setLocal(pc, voiceDesc(await pc.createOffer()));
      if (p.pc !== pc || (pc.signalingState as RTCSignalingState) !== 'have-local-offer') return;
      this.host.send(p.id, p.k, { sdp: { type: 'offer', sdp: pc.localDescription!.sdp } });
    } catch {
      /* (the connection stays as it was; if its relay ends, its own failure handling takes over) */
    }
  }
  /* an offer on a connection already up (the other side's ICE restart: renewIce): answered on the same connection. The
     lower id's own offer wins a clash (the other side rolls its back); true when it was handled here */
  private async reanswer(p: MeshPeer, d: RTCSessionDescriptionInit & { sdp: string }): Promise<boolean> {
    const pc = p.pc;
    if (!pc || pc.connectionState === 'closed' || !pc.remoteDescription || !fingerprintOf(d.sdp) || fingerprintOf(d.sdp) !== fingerprintOf(pc.remoteDescription.sdp)) return false;
    if (pc.signalingState === 'have-local-offer') {
      if (p.offerer) return true;
      await pc.setLocalDescription({ type: 'rollback' });
    } else if (pc.signalingState !== 'stable') return true;
    await pc.setRemoteDescription(d);
    await this.setLocal(pc, voiceDesc(await pc.createAnswer()));
    if (p.pc !== pc) return true;
    this.host.send(p.id, p.k, { sdp: { type: 'answer', sdp: pc.localDescription!.sdp } });
    this.renewed(p);
    return true;
  }
  /* an exchange finished: an ICE restart that waited for it goes now */
  private renewed(p: MeshPeer) {
    if (p.renew && p.pc?.signalingState === 'stable') void this.inTurn(p.key, () => this.restartIce(p));
  }

  /* ---------- connections ---------- */

  private makePc(p: MeshPeer) {
    const servers = this.serversFor(p);
    const relayOnly = this.relay && !p.d && (!this.perPeerRelay || !!p.rl);
    const pc = new RTCPeerConnection({ iceServers: servers as RTCIceServer[], ...(relayOnly ? { iceTransportPolicy: 'relay' as const } : {}) });
    p.pc = pc;
    p.madeAt = performance.now();
    clearTimeout(p.quiet);
    p.quiet = undefined;
    pc.ontrack = (e) => this.onTrack(p, e);
    const upd = () => {
      if (p.pc !== pc) return;
      const s = pc.connectionState ?? pc.iceConnectionState;
      if (s === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        clearTimeout(p.quiet);
        p.quiet = undefined;
        if (p.state !== 'connected') {
          p.state = 'connected';
          p.tries = 0;
          clearTimeout(p.timer);
          this.host.changed();
        }
      } else if (s === 'failed' || pc.iceConnectionState === 'failed') this.retry(p);
      /* (restarts: a connection closed under the mesh is a drop: the mesh's own closes drop their handle first, so they
         never get here) */
      else if (this.restarts && s === 'closed') this.retry(p);
      else if (this.restarts && p.state === 'connected' && (s === 'disconnected' || pc.iceConnectionState === 'disconnected') && !p.quiet) {
        p.quiet = setTimeout(() => {
          p.quiet = undefined;
          if (p.pc === pc && pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') this.retry(p);
        }, DROP_MS);
      }
    };
    pc.onconnectionstatechange = upd;
    pc.oniceconnectionstatechange = upd;
    return pc;
  }

  /* send when you may talk (a track goes on only while you do), receive when they may */
  private direction(p: MeshPeer): RTCRtpTransceiverDirection {
    const send = this.tx, recv = p.tx;
    return send && recv ? 'sendrecv' : send ? 'sendonly' : recv ? 'recvonly' : 'inactive';
  }

  private async offer(p: MeshPeer) {
    if (this.peers.get(p.key) !== p || this.closed) return;
    clearTimeout(p.timer);
    p.pc?.close();
    const pc = this.makePc(p);
    /* (the stream's most, VOICE_MAX_BITRATE) */
    const tr = pc.addTransceiver('audio', { direction: this.direction(p), sendEncodings: [{ maxBitrate: VOICE_MAX_BITRATE }] });
    p.sender = tr.sender;
    p.sent = null;
    this.applyRoute(p);
    p.timer = setTimeout(() => this.timeout(p), CONNECT_MS);
    try {
      await this.setLocal(pc, voiceDesc(await pc.createOffer()));
      if (p.pc !== pc) return;
      this.host.send(p.id, p.k, { sdp: { type: 'offer', sdp: pc.localDescription!.sdp } });
    } catch {
      this.retry(p);
    }
  }

  onSignal(from: number, k: number, d: RtcSignal): Promise<void> {
    return this.inTurn(`${from}:${k}`, () => this.signal(from, k, d));
  }
  private async signal(from: number, k: number, d: RtcSignal) {
    if (this.closed) return;
    const key = `${from}:${k}`;
    const p = this.peers.get(key);
    if (!p) {
      if (this.early.length < 32) this.early.push({ at: performance.now(), from, k, d });
      return;
    }
    try {
      /* (restarts: the answering side lost the connection, or never got an offer: offer again, unless this side made one
         just now for the same drop) */
      if (this.restarts && p.offerer && 'ice' in d && d.ice === null && !d.sdp) {
        if (p.state === 'failed' || (p.state !== 'connected' && performance.now() - (p.madeAt ?? 0) < AGAIN_MIN_MS)) return;
        this.retry(p);
        return;
      }
      /* (an ICE restart on the connection up, from either side: renewIce) */
      if (d.sdp?.type === 'offer' && (await this.reanswer(p, d.sdp))) return;
      if (d.sdp?.type === 'offer' && !p.offerer) {
        /* (restarts: the offering side tries again after this side had given up: from the start) */
        if (this.restarts && p.state === 'failed') {
          p.state = 'connecting';
          p.tries = 0;
          this.host.changed();
        }
        p.pc?.close();
        clearTimeout(p.timer);
        const pc = this.makePc(p);
        await pc.setRemoteDescription(d.sdp);
        const tr = pc.getTransceivers().find((t) => t.receiver.track?.kind === 'audio') ?? pc.getTransceivers()[0];
        if (tr) {
          tr.direction = this.direction(p);
          p.sender = tr.sender;
          p.sent = null;
          this.applyRoute(p);
        }
        await this.setLocal(pc, voiceDesc(await pc.createAnswer()), () => p.sender && void capBitrate(p.sender));
        if (p.pc !== pc) return;
        p.timer = setTimeout(() => this.timeout(p), CONNECT_MS);
        this.host.send(p.id, p.k, { sdp: { type: 'answer', sdp: pc.localDescription!.sdp } });
      } else if (d.sdp?.type === 'answer' && p.pc && p.pc.signalingState === 'have-local-offer') {
        /* (the offering side's offer, or either side's ICE restart: renewIce) */
        await p.pc.setRemoteDescription(d.sdp);
        this.renewed(p);
      } else if (d.ice && p.pc?.remoteDescription) {
        await p.pc.addIceCandidate(d.ice);
      }
    } catch {
      this.retry(p);
    }
  }

  /* set a description and wait for the candidates it gathers (they go inside the description), up to ICE_WAIT_MS. The
     listeners go on before it is set: after an ICE restart the gathering state still says complete from the round
     before when the description is set, and the new round's candidates come after. A description
     that gathers nothing new (no ICE restart) is done at once. */
  private async setLocal(pc: RTCPeerConnection, d: RTCSessionDescriptionInit, then?: () => void) {
    let started = false, finished = false, wake = () => {};
    const done = new Promise<void>((res) => (wake = res));
    const finish = () => {
      finished = true;
      wake();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'gathering') started = true;
      else if (pc.iceGatheringState === 'complete' && started) finish();
    };
    const onCand = (e: RTCPeerConnectionIceEvent) => {
      if (e.candidate) started = true;
      else if (started) finish();
    };
    pc.addEventListener('icegatheringstatechange', onState);
    pc.addEventListener('icecandidate', onCand);
    const t = setTimeout(finish, ICE_WAIT_MS);
    try {
      const was = pc.localDescription?.sdp ?? '';
      await pc.setLocalDescription(d);
      then?.();
      if (pc.iceGatheringState === 'gathering' || pc.iceGatheringState === 'new') started = true;
      if (!started && pc.iceGatheringState === 'complete' && (!was || iceUfragOf(was) === iceUfragOf(pc.localDescription?.sdp ?? ''))) finish();
      if (!finished) await done;
    } finally {
      clearTimeout(t);
      pc.removeEventListener('icegatheringstatechange', onState);
      pc.removeEventListener('icecandidate', onCand);
    }
  }

  private timeout(p: MeshPeer) {
    if (p.state !== 'connected' && this.peers.get(p.key) === p) this.retry(p);
  }

  /* not up: the offerer tries again (a lost message, a slow poll); after TRIES, it can't connect */
  private retry(p: MeshPeer) {
    if (this.peers.get(p.key) !== p || p.state === 'failed') return;
    p.tries++;
    if (p.tries >= TRIES) return this.failPeer(p);
    const was = p.state;
    p.state = 'connecting';
    clearTimeout(p.quiet);
    p.quiet = undefined;
    if (was === 'connected') this.host.changed();
    if (p.offerer) void this.offer(p);
    else {
      clearTimeout(p.timer);
      p.timer = setTimeout(() => this.timeout(p), CONNECT_MS);
      /* (restarts: ask the offering side for a new offer; it may not know the connection dropped) */
      if (this.restarts) this.host.send(p.id, p.k, AGAIN);
    }
  }

  /* a call's pair that lost the relay (down to two): made again without any relay server, its tries from the start;
     the answering side drops its connection too (so a page that keeps a relayed one carries nothing to it) and asks
     for a new offer. A pair that can't connect directly then fails, and a call of two says Can't connect directly. */
  private direct(p: MeshPeer) {
    if (this.peers.get(p.key) !== p || p.state === 'failed' || !p.pc) return;
    p.tries = 0;
    p.state = 'connecting';
    this.host.changed();
    if (p.offerer) return void this.offer(p);
    const pc = p.pc;
    p.pc = null;
    p.sender = null;
    try {
      pc.close();
    } catch {
      /* closed already */
    }
    clearTimeout(p.timer);
    p.timer = setTimeout(() => this.timeout(p), CONNECT_MS);
    this.host.send(p.id, p.k, AGAIN);
  }

  /* a connection that had failed, tried again from the start (its pair may use the relay now) */
  private revive(p: MeshPeer) {
    if (this.peers.get(p.key) !== p || p.state !== 'failed') return;
    p.tries = 0;
    p.state = 'connecting';
    this.host.changed();
    if (p.offerer) void this.offer(p);
    else {
      p.timer = setTimeout(() => this.timeout(p), CONNECT_MS);
      if (this.restarts) this.host.send(p.id, p.k, AGAIN);
    }
  }

  failPeer(p: MeshPeer) {
    if (this.peers.get(p.key) !== p || p.state === 'failed') return;
    this.closePeer(p);
    p.state = 'failed';
    this.host.changed();
  }

  private closePeer(p: MeshPeer) {
    clearTimeout(p.timer);
    clearTimeout(p.quiet);
    p.quiet = undefined;
    try {
      p.pc?.close();
    } catch {
      /* already closed */
    }
    p.pc = null;
    p.sender = null;
    p.sent = null;
    p.mic = false;
    if (p.audio) {
      p.audio.pause();
      p.audio.srcObject = null;
      p.audio.remove();
    }
    p.audio = null;
    p.level = 0;
    p.heardAt = 0;
  }

  /* their audio: played only when the server says they may talk */
  private onTrack(p: MeshPeer, e: RTCTrackEvent) {
    if (!p.tx || e.track.kind !== 'audio') return;
    const stream = e.streams[0] ?? new MediaStream([e.track]);
    if (!p.audio) {
      const a = document.createElement('audio');
      a.autoplay = true;
      a.dataset.voice = String(p.id);
      a.dataset.mesh = this.tag;
      a.style.display = 'none';
      document.body.appendChild(a);
      p.audio = a;
    }
    p.audio.srcObject = stream;
    applySink(p.audio);
    this.applyOutput(p);
    this.play(p);
  }

  /* Mute all, muted by you, or blocked */
  /* Mute all, Mute team, muted by you, or blocked (shared/voice.ts voicePeerMuted) */
  muted(p: MeshPeer) {
    const vs = getVoiceSettings();
    const u = this.host.userOf(p)?.toLowerCase();
    if (voicePeerMuted({ all: vs.muteAll, team: !!vs.muteTeam, muted: voiceMutedName }, { user: u, mate: !!this.host.mate?.(p) })) return true;
    return !!u && !!socialState().friends?.blocked?.some((b) => b.name.toLowerCase() === u);
  }

  private applyOutput(p: MeshPeer) {
    if (!p.audio) return;
    applySink(p.audio);
    const v = Math.max(0, Math.min(1, getVoiceSettings().volume * p.gain));
    if (Math.abs(p.audio.volume - v) > 0.004) p.audio.volume = v;
    const m = !this.active || this.muted(p) || !!this.host.unheard?.(p);
    if (p.audio.muted !== m) p.audio.muted = m;
  }

  /* a browser that blocked playing sound before the first click or key: try again on one */
  unlock() {
    for (const p of this.peers.values()) if (p.audio?.paused) this.play(p);
  }

  /* 20 times a second: who's talking (a recent packet with a voice in it), and the outputs' volume and mutes */
  tick() {
    for (const p of this.peers.values()) this.applyOutput(p);
    this.listen();
  }

  /* each connection's latest packet: a voice in it marks them talking (cheap: one read per connection, so the game
     calls it every frame, game/voice.ts speakingNow, and the ring lights with the first packet); true when anyone's
     talking state changed */
  listen() {
    const now = performance.now(), thr = talkLevel();
    let changed = false;
    for (const p of this.peers.values()) {
      const was = p.heardAt > 0 && now - p.heardAt < HOLD_MS;
      const r = p.pc?.getReceivers()[0];
      const src = p.tx && r?.getSynchronizationSources ? r.getSynchronizationSources()[0] : undefined;
      const lv = src && ageOf(src.timestamp) < HEARD_MS ? src.audioLevel ?? 0 : 0;
      /* (over your Talking threshold: Settings > Voice) */
      if (lv > thr) {
        p.heardAt = now;
        p.level = lv;
      } else if (now - p.heardAt > HOLD_MS) p.level = 0;
      if (was !== (p.heardAt > 0 && now - p.heardAt < HOLD_MS)) changed = true;
    }
    return changed;
  }

  /* talking now (a voice within HOLD_MS), heard (Nearby: close enough) and not muted by you */
  talking(p: MeshPeer) {
    return this.active && p.heardAt > 0 && performance.now() - p.heardAt < HOLD_MS && p.gain > 0 && !this.muted(p) && !this.host.unheard?.(p);
  }

  /* tests: what each connection got */
  async debug() {
    const out: { id: number; key: string; state: PeerState; tx: boolean; sending: boolean; packets: number; bytes: number; audioLevel: number; playing: boolean; talking: boolean; muted: boolean }[] = [];
    for (const p of this.peers.values()) {
      let packets = 0, bytes = 0, audioLevel = 0;
      if (p.pc) {
        const stats = await p.pc.getStats();
        stats.forEach((s: { type: string; kind?: string; packetsReceived?: number; bytesReceived?: number; audioLevel?: number }) => {
          if (s.type === 'inbound-rtp' && s.kind === 'audio') {
            packets += s.packetsReceived ?? 0;
            bytes += s.bytesReceived ?? 0;
            audioLevel = Math.max(audioLevel, s.audioLevel ?? 0);
          }
        });
      }
      out.push({ id: p.id, key: p.key, state: p.state, tx: p.tx, sending: p.mic, packets, bytes, audioLevel, playing: !!p.audio && !p.audio.paused, talking: this.talking(p), muted: this.muted(p) });
    }
    return out;
  }
}
