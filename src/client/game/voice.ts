import { avatarOf } from '../../shared/avatars';
import { FFA_PALETTE } from '../../shared/ffaColors';
import { useSyncExternalStore } from 'react';
import type { ServerMsg } from '../../shared/protocol';
import { ICE_REFRESH_MS, VOICE_MSG, hasTurn, iceRefreshMs, nearbyGain, nearbySends, voiceHears, voiceHearsCh, type GameVoiceChannel, type IceServer, type VoiceChannel } from '../../shared/voice';
import type { GameClient } from './client';
import { Mesh, type MeshPeer, type PeerState } from './voiceMesh';
import { mic } from './voiceMic';
import { getVoiceSettings, subscribeVoiceSettings, talkLevel } from '../lib/voiceSettings';
import { talk, type TalkMesh } from './voiceTalk';
import { groupSpeakers } from './groupVoiceStore';
import { setRoomPeople, type Person } from '../lib/voiceNow';
import { setRelayNote } from '../lib/relayNote';
import { markCh, roomCh, talkMarks } from '../lib/voiceMarks';
import { noTeamGame } from '../../shared/ffaColors';
import { miniOf } from '../../shared/minis';
import { currentMe } from '../lib/me';
import { guestId } from '../lib/guestId';
import { loadFriendsIfOlder } from '../lib/social';

/* your own talking state, held this long after it drops (ownRing; game/voiceTalk.ts holds the pill's the same) */
const OWN_HOLD_MS = 250;
/* not seated yet in World's records (just joined): asked again this many times, this far apart */
const SEAT_TRIES = 3;
const SEAT_WAIT_MS = 2000;

type VoiceMsg = Extract<ServerMsg, { t: 'voice' | 'rtc' }>;

interface VoicePeerView {
  id: number;
  state: PeerState;
  speaking: boolean;
  /* they may talk (the room's word) */
  tx: boolean;
  muted: boolean;
}
interface VoiceView {
  status: 'off' | 'starting' | 'on' | 'error';
  /* you may talk */
  tx: boolean;
  /* why you can't talk (listen only), or why voice stopped */
  why?: string;
  err?: string;
  peers: VoicePeerView[];
  turn: boolean;
  /* who's talking now (player ids, you and group members here included) */
  speaking?: number[];
  /* the same with each one's channel, only talkers on a channel you hear (lib/voiceMarks.ts): the marks by names */
  marks?: Record<number, VoiceChannel>;
  /* Nearby is on here, and you may turn it on or off */
  nb?: boolean;
  nbo?: boolean;
  /* someone in voice here is out of reach without a relay (VOICE_MSG.friendsOnly) */
  fo?: boolean;
}

const OFF: VoiceView = { status: 'off', tx: false, peers: [], turn: false };

export class VoiceChat implements TalkMesh {
  private client: GameClient;
  private turn = false;
  private fo = false;
  private status: VoiceView['status'] = 'off';
  private err: string | undefined;
  private why: string | undefined;
  private mesh: Mesh;
  private subs = new Set<() => void>();
  private viewKey = '';
  private cached: VoiceView = OFF;
  private stopped = false;
  private iceTimer: ReturnType<typeof setTimeout> | null = null;
  /* when to ask for relay credentials again (shared/voice.ts iceRefreshMs, from the answer's lifetime) */
  private iceMs = ICE_REFRESH_MS;
  private unsubClient: (() => void) | null = null;
  private unTalk: (() => void) | null = null;
  nb = false;
  nbo = false;
  private unRing: (() => void) | null = null;
  private unPick: (() => void) | null = null;
  private unTeams: (() => void) | null = null;
  /* the channel and Hear All channel the room last heard from this page */
  private sentPick = '';
  private listenedAt = 0;
  /* player id → speaking level (0 to 1), you included while you talk: the renderer's speaking rings; and each one's
     channel (lib/voiceMarks.ts: only a channel you hear, so an opponent's Team voice never marks them) */
  readonly speaking = new Map<number, number>();
  readonly speakCh = new Map<number, VoiceChannel>();
  /* the teams the microphone was last routed by (checkTeams) */
  private routedTeam = new Map<string, number>();
  private routedMine = -2;
  /* when your own talking state was last on (ownRing's hold) */
  private ownOnAt = 0;
  /* Nearby connections within NEARBY_SEND tiles of your ball (by this page's positions, each voice step) */
  private near = new Set<string>();
  /* the room's socket went down (a drop: the teams may change unseen) and no players list has come since: the
     microphone goes nowhere (blind) */
  private down = false;
  private routedBlind = false;
  private unMsg: (() => void) | null = null;
  /* a game without teams (shared/ffaColors.ts noTeamGame): no Team channel, the room told All */
  private ffa = false;

  /* your player id in this game (the marks keep a slot beside your name: ui/voiceHud.tsx SpeakingMark) */
  get you() {
    return this.client.you;
  }

  constructor(client: GameClient) {
    this.client = client;
    this.mesh = new Mesh(
      {
        you: () => this.client.you,
        send: (to, k, d) => this.client.send({ t: 'rtc', to, k, d }),
        userOf: (p) => this.client.players.get(p.id)?.user,
        hears: (p, ch) => this.hears(p, ch),
        mate: (p) => {
          const me = this.client.me, them = this.client.players.get(p.id);
          return !!me && !!them && me.team === them.team;
        },
        unheard: (p) => !this.audible(p),
        /* (and voice's loop: it runs only while someone's connected, game/voiceTalk.ts) */
        changed: () => { this.emit(); talk.poke(); },
      },
      'room',
    );
    client.voiceTap = (m) => this.onServer(m);
    this.unTeams = client.subscribe(() => this.checkTeams());
    /* a players list (or the join's) on an open socket: the teams are known again after a drop */
    this.unMsg = client.onRoomMsg((m) => {
      if ((m.t === 'players' || m.t === 'init') && this.client.ws.readyState === 1) this.down = false;
    });
    this.ffa = this.noTeams();
    this.unRing = talk.subscribe(() => this.ownRing());
  }

  /* Turn on once the game is joined (a message sent before the socket opens would be lost). */
  async start() {
    if (this.stopped || this.status === 'starting' || this.status === 'on') return;
    this.status = 'starting';
    this.err = undefined;
    this.emit();
    mic.warm();
    /* (who you blocked or ignored: your friends list, if this page hasn't loaded it yet) */
    if (currentMe()) void loadFriendsIfOlder();
    /* a guest's answer without the relay (its bucket empty, a budget, the relay down): why, and no voice at all */
    let guestNo: string | null = null;
    try {
      const r = await this.askIce();
      if (r.ok) {
        const j = (await r.json()) as { iceServers?: IceServer[]; turn?: boolean; note?: string; retry?: number; guest?: boolean; ttl?: number };
        if (Array.isArray(j.iceServers) && j.iceServers.length) this.mesh.ice = j.iceServers;
        this.iceMs = iceRefreshMs(j.ttl);
        this.turn = !!j.turn && hasTurn(this.mesh.ice);
        this.mesh.relay = this.turn;
        if (this.turn) this.freshIce();
        /* A guest listens through the relay only (server/api.ts guestIce): with it, every connection asks for relay
           only, as an account's does with one; without it, never a direct try, so no address is ever exchanged */
        if (j.guest && !this.turn) {
          this.mesh.ice = [];
          guestNo = typeof j.note === 'string' && j.note ? j.note.slice(0, 200) : VOICE_MSG.guest;
        } else setRelayNote(j.note, j.retry); /* (the relay held back: the plain reason, lib/relayNote.ts) */
      } else void r.body?.cancel().catch(() => {});
    } catch {
      /* public STUN still works */
    }
    if (this.stopped) return;
    if (guestNo) return this.fail(guestNo);
    /* voice on, once on each socket: a dropped connection that comes back on a new one (client.ts resume, its seat
       held by the room) is out of voice there (server/voice.ts voiceDropped) and turns it on again */
    let sentOn: unknown = null;
    const go = () => {
      if (this.stopped || !this.client.map || this.client.ws.readyState !== 1 || this.client.ws === sentOn) return;
      sentOn = this.client.ws;
      this.sentPick = this.pickKey();
      this.client.send({ t: 'voice', on: true, ch: this.myCh(), ha: this.myHa(), ...(this.turn ? { r: true } : {}) });
    };
    go();
    this.unsubClient = this.client.subscribe(go);
    /* your channel (the key, the pill) or Hear All channel changed: the room links and tags you again */
    this.unPick = subscribeVoiceSettings(() => {
      if (this.stopped || this.status !== 'on' || this.client.ws.readyState !== 1 || this.pickKey() === this.sentPick) return;
      this.sentPick = this.pickKey();
      this.client.send({ t: 'voice', on: true, ch: this.myCh(), ha: this.myHa(), ...(this.turn ? { r: true } : {}) });
    });
    this.unTalk = talk.add(this);
  }

  /* Leave voice: every connection closes. */
  stop() {
    if (this.status !== 'off' && this.client.ws.readyState === 1) this.client.send({ t: 'voice', on: false });
    this.teardown();
    this.status = 'off';
    this.emit();
  }

  destroy() {
    this.stopped = true;
    this.unsubClient?.();
    this.unPick?.();
    this.unRing?.();
    this.unTeams?.();
    this.unMsg?.();
    this.teardown();
    this.mesh.close();
    this.unTalk?.();
    this.unTalk = null;
    if (this.client.voiceTap) this.client.voiceTap = null;
    this.subs.clear();
  }

  private fail(err: string) {
    this.teardown();
    this.status = 'error';
    this.err = err;
    this.emit();
  }

  /* GET /api/voice/ice: a guest says which browser it is (World gives the relay only to someone seated in a game:
     server/api.ts voiceSeatRefusal), and a page that just joined, not seated yet in World's records (seat: false),
     asks again a few times */
  private async askIce(): Promise<Response> {
    const url = currentMe() ? '/api/voice/ice' : `/api/voice/ice?g=${encodeURIComponent(guestId())}`;
    for (let i = 0; ; i++) {
      const r = await fetch(url, { credentials: 'same-origin' });
      if (!r.ok || i >= SEAT_TRIES || this.stopped) return r;
      const j = (await r.clone().json().catch(() => null)) as { seat?: boolean } | null;
      if (j?.seat !== false) return r;
      void r.body?.cancel().catch(() => {});
      await new Promise((f) => setTimeout(f, SEAT_WAIT_MS));
    }
  }
  /* relay credentials run out (server/voiceIce.ts TURN_TTL, then the relay ends the connection): asked again before,
     and the new ones go on every connection up too (voiceMesh.ts renewIce: setConfiguration and an ICE restart), so a
     long session keeps its relay; an answer without the relay keeps the old list (the room links
     strangers through the relay only, so the page never drops back to direct mid-session) */
  private freshIce() {
    if (this.iceTimer) clearTimeout(this.iceTimer);
    this.iceTimer = setTimeout(() => {
      this.iceTimer = null;
      if (this.stopped || !this.turn || this.status === 'off' || this.status === 'error') return;
      void this.askIce()
        .then(async (r) => {
          if (!r.ok) return void r.body?.cancel().catch(() => {});
          const j = (await r.json()) as { iceServers?: IceServer[]; turn?: boolean; ttl?: number };
          if (!j.turn || !Array.isArray(j.iceServers) || !hasTurn(j.iceServers)) return;
          this.iceMs = iceRefreshMs(j.ttl);
          this.mesh.renewIce(j.iceServers);
        })
        .catch(() => {})
        .finally(() => {
          if (!this.stopped && this.turn && !this.iceTimer && this.status !== 'off' && this.status !== 'error') this.freshIce();
        });
    }, this.iceMs);
  }

  private teardown() {
    if (this.iceTimer) clearTimeout(this.iceTimer);
    this.iceTimer = null;
    this.nb = false;
    this.fo = false;
    this.nbo = false;
    this.mesh.setPeers([], this.mesh.tx);
    this.speaking.clear();
    this.speakCh.clear();
    this.routedTeam.clear();
    this.near.clear();
    setRoomPeople([]);
  }

  /* ---------- the room's messages ---------- */

  private onServer(msg: VoiceMsg) {
    if (this.stopped) return;
    if (msg.t === 'rtc') return void this.mesh.onSignal(msg.from, msg.k, msg.d);
    if (!msg.on) {
      if (msg.err) return this.fail(msg.err);
      this.teardown();
      this.status = 'off';
      return this.emit();
    }
    this.status = 'on';
    this.nb = !!msg.nb;
    this.nbo = !!msg.nbo;
    this.fo = !!msg.fo;
    this.why = msg.tx ? undefined : msg.why ?? VOICE_MSG.listenOnly;
    this.mesh.setPeers(msg.peers ?? [], !!msg.tx);
    this.checkKind();
    this.emit();
  }

  /* a game without teams (Sandbox, Hangout, the labs, Reach the goal, Free for all, Knockout without teams, a race for
     yourself, a mini-game without teams): its internal team numbers aren't teams, so there's no Team channel */
  private noTeams() {
    const c = this.client;
    return noTeamGame({ mode: c.state.mode, def: c.mapDef, rules: c.room?.settings.rules, isPrivate: !!c.room?.private, sandbox: !!c.room?.sandbox, miniTeams: miniOf(c.mapDef)?.teams });
  }
  /* the kind of game changed (the next map): the channels, and the room told the channel you talk on now */
  private checkKind() {
    const ffa = this.noTeams();
    if (ffa === this.ffa) return;
    this.ffa = ffa;
    this.mesh.reroute();
    talk.poke();
    if (this.status === 'on' && this.client.ws.readyState === 1 && this.pickKey() !== this.sentPick) {
      this.sentPick = this.pickKey();
      this.client.send({ t: 'voice', on: true, ch: this.myCh(), ha: this.myHa(), ...(this.turn ? { r: true } : {}) });
    }
  }

  /* the room's socket is down, or came back without a players list yet: nobody gets the microphone (the room has
     ended this voice session, and a teammate may have moved to the other team meanwhile) */
  private blind() {
    if (this.client.ws.readyState !== 1) this.down = true;
    return this.down;
  }

  /* the channel you talk on here (Team or All) and Hear All channel (lib/voiceSettings.ts) */
  private myCh(): GameVoiceChannel {
    return this.ffa || getVoiceSettings().gameCh === 'all' ? 'all' : 'team';
  }
  private myHa() {
    return getVoiceSettings().hearAll !== false;
  }
  private pickKey() {
    return `${this.myCh()}|${this.myHa() ? 1 : 0}`;
  }

  /* whether a connection hears channel ch, by teams as this browser has them now and the channel they talk on and
     their Hear All channel (the room's tags) */
  private hears(p: MeshPeer, ch: VoiceChannel) {
    if (this.blind()) return false;
    const me = this.client.me, them = this.client.players.get(p.id);
    if (!me || !them || !voiceHears(ch, me.team, them.team)) return false;
    /* (no teams here: Team reaches nobody; Nearby: only those close enough) */
    if (ch === 'team' && this.ffa) return false;
    if (ch === 'nearby') return this.near.has(p.key);
    if (ch !== 'team' && ch !== 'all') return true;
    return voiceHearsCh(ch, p.ch === 'all' ? 'all' : 'team', p.ha !== false);
  }
  /* whether you hear this connection now: Nearby always (by distance); an All talker while you hear All (Hear All
     channel on, or on All yourself); a Team talker, only a teammate, while you hear Team (the setting on, or on Team) */
  private audible(p: MeshPeer) {
    if (p.ch === 'nearby') return true;
    if (p.ch === 'all') return voiceHearsCh('all', this.myCh(), this.myHa());
    const me = this.client.me, them = this.client.players.get(p.id);
    return !this.ffa && !!me && !!them && me.team === them.team && voiceHearsCh('team', this.myCh(), this.myHa());
  }

  /* ---------- TalkMesh (game/voiceTalk.ts) ---------- */

  /* the room's channels: Team and All (you talk on the one you picked: voiceTalk.ts channel), or Nearby where it's on */
  channels(): VoiceChannel[] {
    return this.status === 'on' ? (this.nb ? ['nearby'] : this.ffa ? ['all'] : ['team', 'all']) : [];
  }
  /* the active channel (game/voiceTalk.ts: the game page): the only one you hear */
  setActive(on: boolean) {
    this.mesh.active = on;
  }
  setNearby(on: boolean) {
    if (this.nbo && this.client.ws.readyState === 1) this.client.send({ t: 'voiceNearby', on });
  }
  live() {
    return this.status === 'on' && this.mesh.live;
  }
  canTalk() {
    return this.status === 'on' && this.mesh.tx;
  }
  reach(ch: VoiceChannel) {
    return this.mesh.reach(ch);
  }
  route(track: MediaStreamTrack | null, ch: VoiceChannel) {
    this.mesh.route(track, ch);
  }
  unlock() {
    this.mesh.unlock();
  }
  locked() {
    return this.mesh.locked;
  }
  /* every frame while the game's channel is the active one (voiceTalk.ts frame; the renderer reads it too, at most
     every 15 ms between them): the top bar lights within a frame, browsing with the game kept as well */
  listen() {
    this.speakingNow();
  }
  /* 20 times a second (from voiceTalk): outputs, Nearby's gains, who's talking */
  tick() {
    if (this.status !== 'on') return;
    this.checkKind();
    this.checkTeams();
    this.nearbyGains();
    this.mesh.tick();
    this.fill();
    this.emit();
  }

  /* Nearby: each connection on it plays by the distance between your ball and theirs (shared/voice.ts nearbyGain),
     from the positions this browser already has, a few times a second (with the tick) */
  private nearbyGains() {
    const at = (id: number) => {
      const b = this.client.ballOf(id)?.body.getPosition();
      return b && Number.isFinite(b.x) ? b : null;
    };
    const me = at(this.client.you);
    let moved = false;
    for (const p of this.mesh.peers.values()) {
      let near = false;
      if (p.ch !== 'nearby') p.gain = 1;
      else {
        const them = at(p.id);
        const d = me && them ? Math.hypot(me.x - them.x, me.y - them.y) : Infinity;
        p.gain = nearbyGain(d);
        /* (the sender's cut: a little past where their volume reaches zero) */
        near = nearbySends(d);
      }
      if (near !== this.near.has(p.key)) {
        if (near) this.near.add(p.key);
        else this.near.delete(p.key);
        moved = true;
      }
    }
    if (this.near.size > this.mesh.peers.size) for (const k of [...this.near]) if (!this.mesh.peers.has(k)) this.near.delete(k);
    /* someone came within reach or went out of it while the microphone is on: routed again */
    if (moved && this.mesh.carrying) this.mesh.reroute();
  }

  /* The microphone goes only on the connections of players who hear your channel, by the teams as this page has them
     (hears). The room sends a new voice list on a team switch only when the list itself changes: a teammate on All
     who moves to the other team stays linked with the same list, so without this your Team voice stayed on their
     connection until you let go of the key (or for as long as a mic was locked on). While the microphone is on a
     connection, a change of anyone's team routes it again at once. */
  private checkTeams() {
    if (this.status !== 'on') return;
    /* (the socket's state follows every step and every change, talking or not: a drop seen while quiet still holds the
       microphone back until a players list comes) */
    const blind = this.blind();
    if (!this.mesh.carrying) return void (this.routedBlind = blind);
    let changed = blind !== this.routedBlind;
    this.routedBlind = blind;
    const mine = this.client.me?.team ?? -1;
    if (mine !== this.routedMine) {
      this.routedMine = mine;
      changed = true;
    }
    for (const p of this.mesh.peers.values()) {
      const t = this.client.players.get(p.id)?.team ?? -1;
      if (this.routedTeam.get(p.key) !== t) {
        this.routedTeam.set(p.key, t);
        changed = true;
      }
    }
    if (this.routedTeam.size > this.mesh.peers.size + 16) for (const k of [...this.routedTeam.keys()]) if (!this.mesh.peers.has(k)) this.routedTeam.delete(k);
    if (changed) this.mesh.reroute();
  }

  /* who's talking: the rings (renderer), the marks by names, the talking lights; only talkers on a channel you hear,
     each with that channel (lib/voiceMarks.ts) */
  private fill() {
    const me = this.client.me;
    const room: { id: number; ch?: string; level: number }[] = [];
    for (const p of this.mesh.peers.values()) if (this.mesh.talking(p)) room.push({ id: p.id, ch: this.nb ? 'nearby' : p.ch, level: Math.min(1, Math.max(0.3, p.level * 3)) });
    /* (group members talking to the group, in this game: by account) */
    const marks = talkMarks({ you: this.client.you, players: this.client.players, room, group: groupSpeakers() });
    this.speaking.clear();
    this.speakCh.clear();
    for (const [id, m] of marks) {
      this.speaking.set(id, m.lv);
      this.speakCh.set(id, m.ch);
    }
    /* the talking lights and the voice panel (ui/voiceNav.tsx, ui/voicePanel.tsx): everyone on this game's
       connections you hear, talking or not, by their channel; an opponent on their own Team (linked only because you
       talk on All: they hear you, you never hear them) is not listed, never as Team */
    const people: Person[] = [];
    for (const p of this.mesh.peers.values()) {
      const pl = this.client.players.get(p.id);
      const ch = markCh(me?.team, pl?.team, this.nb ? 'nearby' : roomCh(p.ch));
      /* (no teams here: nobody is listed as Team) */
      if (!ch || (ch === 'team' && this.ffa)) continue;
      /* their picture (shared/avatars.ts): a picked one, else their ball in their color */
      const look = pl ? { av: pl.av ? `p:${pl.av}` : avatarOf({ skin: pl.skin, color: pl.fc !== undefined ? FFA_PALETTE[pl.fc]?.key : '' }), flair: pl.flair } : {};
      const on = this.mesh.talking(p);
      people.push({ key: `r${p.id}`, name: pl?.name ?? 'Player', user: pl?.user, ch, talking: on, level: on ? Math.round(p.level * 20) / 20 : 0, muted: this.mesh.muted(p), mate: !!me && pl?.team === me.team, ...look });
    }
    setRoomPeople(people);
    this.ownRing();
  }

  /* your ring: on from the key going down (or the mic locked on, or open mic over the line) while you may talk,
     brighter with your level */
  private ownRing() {
    const t = talk.view(), you = this.client.you;
    /* the key down lights it at once; a mic locked on or open mic, only over your Talking threshold (so background
       noise doesn't keep it lit) */
    const on = t.may && !t.muted && (t.down || ((t.latched || t.talking) && t.level > talkLevel()));
    const now = performance.now();
    if (on) this.ownOnAt = now;
    const lit = on || (this.ownOnAt > 0 && now - this.ownOnAt < OWN_HOLD_MS && t.may && !t.muted);
    if (this.status === 'on' && lit) {
      this.speaking.set(you, Math.min(1, Math.max(0.35, t.level * 8)));
      this.speakCh.set(you, t.channel);
    } else {
      this.speaking.delete(you);
      this.speakCh.delete(you);
    }
  }

  /* the rings, read by the renderer every frame: the connections' newest packets are read at most every 15 ms, so
     another player's ring lights with their first packet with a voice in it, not at the next tick */
  speakingNow(): ReadonlyMap<number, number> {
    const now = performance.now();
    if (this.status === 'on' && now - this.listenedAt > 15) {
      this.listenedAt = now;
      if (this.mesh.listen()) this.fill();
    }
    return this.speaking;
  }

  /* ---------- for the HUD ---------- */

  view(): VoiceView {
    return this.cached;
  }

  private emit() {
    const peers: VoicePeerView[] = [...this.mesh.peers.values()].map((p) => ({ id: p.id, state: p.state, speaking: this.mesh.talking(p), tx: p.tx, muted: this.mesh.muted(p) }));
    const v: VoiceView = { status: this.status, tx: this.mesh.tx, why: this.why, err: this.err, peers, turn: this.turn, speaking: [...this.speaking.keys()].sort((a, b) => a - b), marks: Object.fromEntries(this.speakCh), nb: this.nb, nbo: this.nbo, ...(this.fo ? { fo: true } : {}) };
    const key = JSON.stringify(v);
    if (key === this.viewKey) return;
    this.viewKey = key;
    this.cached = v;
    this.subs.forEach((s) => s());
  }

  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }

  /* tests: what each connection got */
  async debug() {
    return { status: this.status, you: this.client.you, tx: this.mesh.tx, talking: talk.view().talking, sending: this.mesh.sending, mic: mic.isOpen, peers: await this.mesh.debug() };
  }
  /* tests: force one connection to fail */
  failPeer(id: number) {
    for (const p of this.mesh.peers.values()) if (p.id === id) this.mesh.failPeer(p);
  }
}

/* ---------- the one voice chat of this page ---------- */

let active: VoiceChat | null = null;
const activeSubs = new Set<() => void>();
/* (game/voiceHost.ts) */
export const setActiveVoice = (v: VoiceChat | null) => {
  active = v;
  activeSubs.forEach((s) => s());
};
export const activeVoice = () => active;

/* the page's voice chat and its state, for the HUD and player menus (null when voice is off) */
export function useVoice(): { voice: VoiceChat | null; view: VoiceView } {
  const voice = useSyncExternalStore(
    (cb) => {
      activeSubs.add(cb);
      return () => void activeSubs.delete(cb);
    },
    () => active,
  );
  const view = useSyncExternalStore(
    (cb) => (voice ? voice.subscribe(cb) : () => {}),
    () => (voice ? voice.view() : OFF),
  );
  return { voice, view };
}
