import { hasTurn, iceRefreshMs, PUBLIC_STUN, type IceServer, type RtcSignal, type VoiceChannel } from '../../shared/voice';
import { CALL_FAST_MS, CALL_MSG, CALL_SETTLE_MS, CALL_SLOW_MS, type CallAnswer, type CallIce, type CallView } from '../../shared/calls';
import { api } from '../lib/api';
import { currentMe, subscribeMe } from '../lib/me';
import { socialState, subscribeSocial } from '../lib/social';
import { getVoiceSettings, setVoiceSettings, subscribeVoiceSettings } from '../lib/voiceSettings';
import { setRelayNote } from '../lib/relayNote';
import { Mesh } from './voiceMesh';
import { talk, type TalkMesh } from './voiceTalk';
import { CALL_OFF, setCallActions, setCallState, type CallPerson } from './callStore';
import { callNote, callPhase, directFailed } from './callRules';

/* in a call but its voice session isn't there (World restarted): ask again at most this often */
const REJOIN_MS = 5000;
const NOTE_MS = 4000;
/* a line that explains an end the person didn't choose stays longer */
const NOTE_LONG_MS = 8000;
/* relay credentials last 2 hours (server/voiceIce.ts TURN_TTL): asked again well before (at most this long, and by the
   answer's lifetime, shared/voice.ts iceRefreshMs), so the call's slow poll (CALL_SLOW_MS, 30 s each way) has time to
   carry the connections' ICE restarts (voiceMesh.ts renewIce) before the relay ends their old allocations */
const ICE_FRESH_MS = 45 * 60_000;

class CallMesh implements TalkMesh {
  private mesh: Mesh | null = null;
  private view: CallView | null = null;
  private answer: CallAnswer = { call: null, rings: [] };
  private mark = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  /* when the timer fires (a slow one is brought forward when something starts being set up: kick) */
  private due = 0;
  private fastUntil = 0;
  private asking = false;
  private askedVoice = 0;
  /* the call's ICE servers: public STUN, or World's relay credentials for a call with a pair that may use the relay
     (for voice session iceK, got at iceAt) */
  private ice: IceServer[] = PUBLIC_STUN;
  private relay = false;
  private iceK = 0;
  private iceAt = 0;
  private iceMs = ICE_FRESH_MS;
  private iceAsking = false;
  /* the call being left: an answer that still has it (asked before the leave landed) is read as no call */
  private leaving = '';
  private met = false;
  private note: string | undefined;
  private noteTimer: ReturnType<typeof setTimeout> | null = null;
  /* connections that were up once (a drop after that reads Reconnecting) */
  private wasUp = new Set<string>();
  private unTalk: (() => void) | null = null;

  constructor() {
    subscribeSocial(() => this.onSocial());
    subscribeMe(() => this.onSocial(true));
    subscribeVoiceSettings(() => this.onSettings());
    setCallActions({ start: (n) => this.start(n), add: (n) => this.add(n), answer: (id, y) => this.answerRing(id, y), leave: () => this.leave() });
    this.onSocial(true);
  }

  /* ---------- asking ---------- */

  private onSocial(force = false) {
    if (!currentMe()) {
      if (this.mesh || this.answer.rings.length) this.adopt({ call: null, rings: [] });
      return;
    }
    /* (calls turned off, VOICE_CALLS: a call or ring here has ended) */
    if (socialState().poll?.co) {
      if (this.view || this.answer.rings.length) this.adopt({ call: null, rings: [] }, this.view ? 'Call ended' : undefined);
      return;
    }
    const vc = socialState().poll?.vc;
    const k = JSON.stringify(vc ?? null);
    if (!force && k === this.mark) return;
    this.mark = k;
    if (vc || force || this.view) this.ask(true);
  }
  private onSettings() {
    if (!getVoiceSettings().on && this.view) void this.leave();
  }

  private settle() {
    this.fastUntil = performance.now() + CALL_SETTLE_MS;
  }
  private fast() {
    const v = this.view;
    if (performance.now() < this.fastUntil || this.answer.rings.length) return true;
    if (!v) return false;
    if (v.members.some((m) => m.state === 'ringing')) return true;
    if (!this.mesh) return true;
    for (const p of this.mesh.peers.values()) if (p.state !== 'connected' && p.state !== 'idle') return true;
    return false;
  }
  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.view && !this.answer.rings.length && performance.now() >= this.fastUntil) return;
    const ms = this.fast() ? CALL_FAST_MS : CALL_SLOW_MS;
    this.due = performance.now() + ms;
    this.timer = setTimeout(() => this.ask(), ms);
  }
  /* something is being set up now (a setup message sent, a connection dropped): a slow ask is brought forward */
  private kick() {
    if (this.asking || !this.fast()) return;
    if (!this.timer || this.due > performance.now() + CALL_FAST_MS) this.schedule();
  }
  private async ask(settle = false) {
    if (settle) this.settle();
    if (this.asking) return;
    this.asking = true;
    try {
      this.adopt(await api<CallAnswer>('/call', { fresh: true }));
    } catch (e) {
      /* (calls turned off, VOICE_CALLS: 404, the call has ended; offline, a restart, 429: the next ask) */
      if ((e as { status?: number }).status === 404 && (this.view || this.answer.rings.length)) this.adopt({ call: null, rings: [] }, this.view ? 'Call ended' : undefined);
    } finally {
      this.asking = false;
      this.schedule();
    }
  }

  /* ---------- actions ---------- */

  private async act(path: string, body: unknown): Promise<string | null> {
    this.settle();
    try {
      /* (an answer with a call is your call now; a decline answers without one and leaves the call you're in alone) */
      const r = await api<{ call?: CallView | null }>(path, { method: 'POST', body });
      if (r && 'call' in r) this.adopt({ call: r.call ?? null, rings: this.answer.rings.filter((x) => !path.includes(x.id)) });
      return null;
    } catch (e) {
      return (e as Error).message || 'Something went wrong.';
    } finally {
      void this.ask();
    }
  }
  private async start(names: string[]) {
    /* (a Call pressed with voice off: you want voice) */
    if (!getVoiceSettings().on) setVoiceSettings({ on: true });
    return this.view ? this.act(`/call/${this.view.id}/add`, { to: names }) : this.act('/call', { to: names });
  }
  private add(names: string[]) {
    return this.view ? this.act(`/call/${this.view.id}/add`, { to: names }) : this.start(names);
  }
  private async answerRing(id: string, yes: boolean) {
    if (yes && !getVoiceSettings().on) setVoiceSettings({ on: true });
    this.answer = { ...this.answer, rings: this.answer.rings.filter((r) => r.id !== id) };
    this.emit();
    return this.act(`/call/${id}/answer`, { yes });
  }
  /* direct: a call of two whose connection failed for good (World tells the other page, CallAnswer.ended) */
  private async leave(direct = false) {
    const v = this.view;
    if (!v || this.leaving) return;
    this.leaving = v.id;
    this.met = false;
    this.adopt({ call: null, rings: this.answer.rings }, direct ? CALL_MSG.direct : 'Call ended');
    await api(`/call/${v.id}/leave`, { method: 'POST', body: direct ? { why: 'direct' } : {} }).catch(() => {});
    this.leaving = '';
  }

  /* relay credentials from the call itself, once a voice session (and again before they run out), only when World says
     a pair of yours may use the relay (g); a call of two never asks */
  private askIce(v: CallView) {
    if (!v.g || !v.k || this.iceAsking) return;
    if (this.iceK === v.k && performance.now() - this.iceAt < Math.min(ICE_FRESH_MS, this.iceMs)) return;
    this.iceAsking = true;
    void api<CallIce>(`/call/${v.id}/ice`, { method: 'POST', body: {} })
      .then((j) => {
        if (this.view?.id !== v.id) return;
        const again = this.iceK === v.k && this.relay;
        this.iceK = v.k;
        this.iceAt = performance.now();
        setRelayNote(j.note, j.retry);
        const list = Array.isArray(j.iceServers) && j.iceServers.length ? j.iceServers : PUBLIC_STUN;
        this.iceMs = iceRefreshMs(j.ttl);
        if (again) {
          if (!hasTurn(list)) return;
          this.ice = list;
          this.mesh?.renewIce(list);
          this.settle();
          this.kick();
          return;
        }
        this.ice = list;
        this.relay = hasTurn(list);
        if (this.mesh) {
          this.mesh.ice = list;
          this.mesh.relay = this.relay;
        }
      })
      .catch(() => {
        /* (public STUN; asked again on a later answer) */
      })
      .finally(() => {
        this.iceAsking = false;
      });
  }

  /* ---------- the answer ---------- */

  private adopt(a: CallAnswer, why?: string) {
    const was = this.view;
    if (this.leaving && a.call?.id === this.leaving) a = { ...a, call: null };
    /* voice off here: rings declined, silently */
    if (!getVoiceSettings().on) {
      for (const r of a.rings) void api(`/call/${r.id}/answer`, { method: 'POST', body: { yes: false } }).catch(() => {});
      a = { ...a, rings: [] };
    }
    const v = a.call;
    this.answer = a;
    if (v && !this.mesh) this.join(v);
    if (!v && this.mesh) this.drop();
    if (was && v && was.id !== v.id) {
      this.drop();
      this.join(v);
    }
    const n = why ?? callNote(was, v, this.met, a.ended);
    if (n) this.flash(n, n === CALL_MSG.direct ? NOTE_LONG_MS : NOTE_MS);
    this.view = v;
    if (!v) {
      this.met = false;
      this.wasUp.clear();
      this.ice = PUBLIC_STUN;
      this.relay = false;
      this.iceK = 0;
    } else {
      if (v.members.some((m) => m.link !== 'self' && m.state === 'in')) this.met = true;
      const mesh = this.mesh!;
      if (was?.rev !== v.rev) this.settle();
      if (!v.k) {
        if (performance.now() - this.askedVoice > REJOIN_MS) {
          this.askedVoice = performance.now();
          void (async () => {
            if (this.view?.id !== v.id) return;
            const r = await api<{ call?: CallView }>(`/call/${v.id}/voice`, { method: 'POST', body: { on: true } }).catch(() => null);
            if (r?.call) this.adopt({ call: r.call, rings: this.answer.rings });
          })();
        }
      } else {
        /* (no pair of yours may use the relay now, a call back down to two: its credentials are let go, never asked
           again) */
        if (!v.g && this.relay) {
          this.ice = mesh.ice = PUBLIC_STUN;
          this.relay = mesh.relay = false;
          this.iceK = 0;
        }
        this.askIce(v);
        mesh.setPeers(v.peers, v.tx);
        for (const m of v.rtc ?? []) void mesh.onSignal(m.from, m.k, m.d);
      }
    }
    this.emit();
  }

  private join(v: CallView) {
    this.mesh = new Mesh({ you: () => this.view?.you ?? v.you, send: (to, k, d) => this.send(to, k, d), userOf: (p) => p.user, hears: (_p, ch) => ch === 'call', changed: () => { this.emit(); this.kick(); talk.poke(); } }, 'call');
    this.mesh.ice = this.ice;
    this.mesh.relay = this.relay;
    this.mesh.perPeerRelay = true;
    this.mesh.restarts = true;
    this.mesh.active = this.active;
    this.askedVoice = 0;
    this.unTalk = talk.add(this);
    talk.callChanged();
  }
  private drop() {
    this.mesh?.close();
    this.mesh = null;
    this.unTalk?.();
    this.unTalk = null;
    talk.callChanged();
  }
  private send(to: number, k: number, d: RtcSignal) {
    const v = this.view;
    if (!v) return;
    this.settle();
    void api(`/call/${v.id}/rtc`, { method: 'POST', body: { to, k, d } }).catch(() => {});
    this.kick();
  }
  private flash(n: string, ms = NOTE_MS) {
    this.note = n;
    if (this.noteTimer) clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => {
      this.note = undefined;
      this.emit();
    }, ms);
  }

  /* ---------- TalkMesh ---------- */

  channels(): VoiceChannel[] {
    return this.mesh && this.view?.k ? ['call'] : [];
  }
  live() {
    return !!this.mesh?.live;
  }
  canTalk() {
    return !!this.mesh && !!this.view?.k && this.mesh.tx;
  }
  reach(ch: VoiceChannel) {
    return this.mesh && ch === 'call' ? this.mesh.reach(ch) : 0;
  }
  route(track: MediaStreamTrack | null, ch: VoiceChannel) {
    this.mesh?.route(track, ch);
  }
  unlock() {
    this.mesh?.unlock();
  }
  locked() {
    return !!this.mesh?.locked;
  }
  private active = true;
  setActive(on: boolean) {
    this.active = on;
    if (this.mesh) this.mesh.active = on;
  }
  tick() {
    if (!this.mesh) return;
    this.mesh.tick();
    this.emit();
  }
  listen() {
    if (!this.mesh || !this.active || !this.mesh.listen()) return;
    this.emit();
  }

  /* ---------- the page's view ---------- */

  private emit() {
    const v = this.view, m = this.mesh;
    if (!v) {
      setCallState({ ...CALL_OFF, rings: this.answer.rings, ...(this.note ? { note: this.note } : {}) });
      return;
    }
    const peers = new Map([...(m?.peers.values() ?? [])].map((p) => [p.id, p]));
    const members: CallPerson[] = v.members.map((x) => {
      const p = peers.get(x.id);
      if (!p) return x;
      if (p.state === 'connected') this.wasUp.add(p.key);
      return { ...x, peer: p.state, ...(p.rl ? { rl: true as const } : {}), ...(p.state !== 'connected' && this.wasUp.has(p.key) ? { again: true } : {}), speaking: !!m?.talking(p), muted: !!m?.muted(p), level: m?.talking(p) ? Math.round(p.level * 20) / 20 : 0 };
    });
    setCallState({ phase: callPhase(v, members), id: v.id, members, rings: this.answer.rings, tx: v.tx, ...(v.why ? { why: v.why } : {}), ...(this.note ? { note: this.note } : {}), ...(v.ro ? { ro: true } : {}), met: this.met });
    /* a call of two whose one connection failed for good: no relay for two, so it can't connect; left on both pages */
    if (directFailed(members)) void this.leave(true);
  }

  /* tests */
  async debug() {
    return { view: this.view, peers: this.mesh ? await this.mesh.debug() : [] };
  }
}

let cv: CallMesh | null = null;
/* started once, with voiceHost.ts */
export function startCalls() {
  if (!cv) cv = new CallMesh();
  if (import.meta.env.DEV) (window as unknown as { __tbCall?: CallMesh }).__tbCall = cv;
}
