import type { GroupView } from '../../shared/groups';
import { ICE_REFRESH_MS, VOICE_MSG, hasTurn, iceRefreshMs, type IceServer, type RtcSignal, type VoiceChannel } from '../../shared/voice';
import { groupAction, groupPollFast, groupState, pollGroup, subscribeGroup } from '../lib/group';
import { currentMe, subscribeMe } from '../lib/me';
import { isVoiceTab, subscribeVoiceTab } from '../lib/voiceTab';
import { getVoiceSettings, subscribeVoiceSettings } from '../lib/voiceSettings';
import { Mesh } from './voiceMesh';
import { GROUP_VOICE_OFF, setGroupSpeakers, setGroupVoiceState, type GroupVoiceState } from './groupVoiceStore';
import { talk, type TalkMesh } from './voiceTalk';
import { setRelayNote } from '../lib/relayNote';

/* the setup window: polls stay quick this long after the list changes or a setup message moves */
const FAST_MS = 15_000;
/* in voice but the poll doesn't say so (the server restarted): ask again at most this often */
const REJOIN_MS = 10_000;
/* while the microphone is on the group's connections: the poll every second (groupPollFast), kept this far ahead */
const TALK_POLL_MS = 3000;
/* relay credentials last 2 hours (server/voiceIce.ts TURN_TTL): asked again after 90 minutes while in a group (out of
   one, asked again at the next join; shared/voice.ts iceRefreshMs) */

class GroupVoice implements TalkMesh {
  private mesh: Mesh | null = null;
  private code: string | null = null;
  private k = 0;
  private seen: GroupView | null = null;
  private asked = 0;
  private iceAsked = false;
  private ice: IceServer[] | null = null;
  private iceMs = ICE_REFRESH_MS;
  /* the relay servers came (hasTurn): relay only, and the group is told (r) */
  private relay = false;
  private why: string | undefined;
  private fo = false;
  private err: string | undefined;
  private unTalk: (() => void) | null = null;

  constructor() {
    subscribeGroup(() => this.sync());
    subscribeVoiceSettings(() => this.sync());
    subscribeMe(() => this.sync());
    subscribeVoiceTab(() => this.sync());
    this.sync();
  }

  private wanted() {
    const s = groupState();
    /* (one tab of this browser holds group voice: lib/voiceTab.ts) */
    return !!s.code && !!currentMe() && getVoiceSettings().on && !this.err && isVoiceTab() ? s.code : null;
  }

  /* follow the group's state: in or out, and each new view's voice part */
  private sync() {
    const want = this.wanted();
    if (want !== this.code) {
      /* (another tab of this browser took group voice over: its session is the member's now, so no "off") */
      if (this.code) this.leave(isVoiceTab());
      if (want) this.join(want);
    }
    const view = groupState().view;
    if (this.mesh && view && view !== this.seen && view.code === this.code) {
      this.seen = view;
      this.adopt(view);
    }
  }

  private join(code: string) {
    this.code = code;
    this.k = 0;
    this.mesh = new Mesh({ you: () => groupState().view?.you ?? 0, send: (to, k, d) => this.send(to, k, d), userOf: (p) => p.user, hears: (_p, ch) => ch === 'group', changed: () => { this.emit(); talk.poke(); } }, 'group');
    if (this.ice) this.mesh.ice = this.ice;
    this.mesh.relay = this.relay;
    this.mesh.active = this.active;
    /* (the relay servers first: the group links you by whether you hold them) */
    void this.loadIce().then(() => {
      if (this.code === code) this.ask();
    });
    this.unTalk = talk.add(this);
    this.emit();
  }

  private leave(tell = true) {
    const code = this.code;
    this.code = null;
    this.mesh?.close();
    this.mesh = null;
    this.k = 0;
    this.unTalk?.();
    this.unTalk = null;
    if (tell && code && groupState().code === code) void groupAction('voice', { on: false }).catch(() => {});
    this.emit();
  }

  private async loadIce() {
    if (this.iceAsked) return;
    this.iceAsked = true;
    try {
      const r = await fetch('/api/voice/ice', { credentials: 'same-origin' });
      if (!r.ok) return void r.body?.cancel().catch(() => {});
      const j = (await r.json()) as { iceServers?: IceServer[]; note?: string; retry?: number; ttl?: number };
      /* (the relay held back: the plain reason, lib/relayNote.ts) */
      setRelayNote(j.note, j.retry);
      if (Array.isArray(j.iceServers) && j.iceServers.length) {
        this.ice = j.iceServers;
        this.relay = hasTurn(j.iceServers);
        if (this.mesh) {
          this.mesh.ice = j.iceServers;
          this.mesh.relay = this.relay;
        }
        this.iceMs = iceRefreshMs(j.ttl);
        if (this.relay) setTimeout(() => this.freshIce(), this.iceMs);
      }
    } catch {
      /* public STUN */
    }
  }

  /* the relay credentials again before they run out, put on every connection up too; an answer without the relay
     keeps the old list (the group links strangers through the relay only, so the page never drops back to direct
     while in it) */
  private freshIce() {
    if (!this.code) return void (this.iceAsked = false);
    void fetch('/api/voice/ice', { credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) return void r.body?.cancel().catch(() => {});
        const j = (await r.json()) as { iceServers?: IceServer[]; turn?: boolean; ttl?: number };
        if (!j.turn || !Array.isArray(j.iceServers) || !hasTurn(j.iceServers)) return;
        this.ice = j.iceServers;
        this.iceMs = iceRefreshMs(j.ttl);
        if (this.mesh) {
          this.mesh.renewIce(j.iceServers);
          /* (the restart's offer and answer go by the group's poll) */
          groupPollFast(FAST_MS);
        }
      })
      .catch(() => {})
      .finally(() => setTimeout(() => this.freshIce(), this.iceMs));
  }

  /* in voice: a fresh session */
  private ask() {
    this.asked = performance.now();
    groupPollFast(FAST_MS);
    void groupAction('voice', { on: true, ...(this.relay ? { r: true } : {}) }).catch((e) => {
      const msg = (e as Error).message;
      if (msg === VOICE_MSG.guest) {
        this.err = msg;
        this.sync();
      }
    });
  }

  private send(to: number, k: number, d: RtcSignal) {
    groupPollFast(FAST_MS);
    void groupAction('rtc', { to, k, d }).catch(() => {});
  }

  private adopt(view: GroupView) {
    const v = view.voice;
    const mesh = this.mesh!;
    if (!v) {
      if (performance.now() - this.asked > REJOIN_MS) this.ask();
      return;
    }
    /* a new session of ours: everyone connects again */
    if (v.k !== this.k) {
      if (this.k) mesh.setPeers([], mesh.tx);
      this.k = v.k;
      groupPollFast(FAST_MS);
    }
    this.why = v.tx ? undefined : v.why;
    this.fo = !!v.fo;
    const before = new Set(mesh.peers.keys());
    mesh.setPeers(v.peers, v.tx);
    if ([...mesh.peers.keys()].some((key) => !before.has(key))) groupPollFast(FAST_MS);
    for (const m of v.rtc ?? []) {
      groupPollFast(FAST_MS);
      void mesh.onSignal(m.from, m.k, m.d);
    }
    this.emit();
  }

  /* ---------- TalkMesh ---------- */

  channels(): VoiceChannel[] {
    return this.mesh && this.k ? ['group'] : [];
  }
  live() {
    return !!this.mesh?.live;
  }
  canTalk() {
    return !!this.mesh && !!this.k && this.mesh.tx;
  }
  reach(ch: VoiceChannel) {
    return this.mesh && ch === 'group' ? this.mesh.reach(ch) : 0;
  }
  route(track: MediaStreamTrack | null, ch: VoiceChannel) {
    const was = !!this.mesh?.carrying;
    this.mesh?.route(track, ch);
    /* (the press: who's still in the group, now, rather than at the next slow poll) */
    if (!was && this.mesh?.carrying && ch === 'group') {
      groupPollFast(TALK_POLL_MS);
      void pollGroup();
    }
  }
  unlock() {
    this.mesh?.unlock();
  }
  locked() {
    return !!this.mesh?.locked;
  }
  /* the active channel (game/voiceTalk.ts: off the game page) is the only one you hear */
  private active = true;
  setActive(on: boolean) {
    this.active = on;
    if (this.mesh) this.mesh.active = on;
  }
  tick() {
    if (!this.mesh) return;
    /* (talking to the group: the poll stays at a second, so a member removed meanwhile is dropped within about one) */
    if (this.mesh.sending) groupPollFast(TALK_POLL_MS);
    this.mesh.tick();
    setGroupSpeakers(this.speakers());
    this.emit();
  }
  /* every frame while the group is the active channel (voiceTalk.ts frame): a member lights the top bar, the group
     page's rows and the game's list within a frame of their first packet over your Talking threshold */
  listen() {
    if (!this.mesh || !this.active || !this.mesh.listen()) return;
    setGroupSpeakers(this.speakers());
    this.emit();
  }

  /* ---------- views ---------- */

  speakers() {
    if (!this.mesh) return [];
    const out: { id: number; name: string; user?: string; level: number }[] = [];
    for (const p of this.mesh.peers.values()) if (this.mesh.talking(p)) out.push({ id: p.id, name: p.name ?? 'Member', user: p.user, level: Math.min(1, Math.max(0.3, p.level * 3)) });
    return out;
  }
  get sending() {
    return !!this.mesh?.sending;
  }

  private emit() {
    const m = this.mesh;
    const v: GroupVoiceState = m && this.k
      ? { on: true, tx: m.tx, why: this.why, ...(this.fo ? { fo: true } : {}), peers: [...m.peers.values()].map((p) => ({ id: p.id, name: p.name ?? 'Member', user: p.user, state: p.state, speaking: m.talking(p), muted: m.muted(p), level: m.talking(p) ? Math.round(p.level * 20) / 20 : 0 })) }
      : { ...GROUP_VOICE_OFF, err: this.err };
    setGroupVoiceState(v);
    if (!m) setGroupSpeakers([]);
  }

  /* tests */
  async debug() {
    return { k: this.k, tx: !!this.mesh?.tx, sending: this.sending, peers: this.mesh ? await this.mesh.debug() : [] };
  }
}

let gv: GroupVoice | null = null;
/* started once, from the app (main.tsx), so it's there on every page */
export function startGroupVoice() {
  if (!gv) gv = new GroupVoice();
  if (import.meta.env.DEV) (window as unknown as { __tbGroupVoice?: GroupVoice }).__tbGroupVoice = gv;
}
