import { VOICE_LEVEL_QUIET } from '../../shared/clientPerfLive';
import { useSyncExternalStore } from 'react';
import { VOICE_CHANNELS, VOICE_MIC_HOLD_MS, VOICE_MSG, VOICE_TAP_MS, type VoiceChannel } from '../../shared/voice';
import { getSettings } from '../lib/settings';
import { isGamePath } from '../lib/social';
import { gateLevel, getVoiceSettings, setVoiceSettings, talkLevel } from '../lib/voiceSettings';
import { ownSpeaking, setVoiceNow } from '../lib/voiceNow';
import { VOICE_NAV_FRAME } from '../../shared/voiceNavLive';

/* the loop's pace while there's something to measure (the old tick's, so a talker still lights within a frame or
   two), and its idle look (ms) */
const VOICE_STEP_MS = 50;
const VOICE_IDLE_MS = 1000;
import { mic } from './voiceMic';
import { HeldKeys, isMeta } from './heldKeys';

export interface TalkMesh {
  /* the channels this mesh carries */
  channels(): VoiceChannel[];
  /* you may talk on it */
  canTalk(): boolean;
  /* connections channel ch reaches */
  reach(ch: VoiceChannel): number;
  route(track: MediaStreamTrack | null, ch: VoiceChannel): void;
  tick(): void;
  unlock(): void;
  /* a voice waiting for the first click or key */
  locked?(): boolean;
  /* the active channel's mesh plays; the others stay connected, silent */
  setActive?(on: boolean): void;
  /* each step while its channel is the active one: read the newest packets, so a talker lights within a step of their
     first packet over the Talking threshold */
  listen?(): void;
  /* anyone connected on it, or on their way: there's something to listen for */
  live?(): boolean;
}

export interface TalkView {
  /* any voice on this page */
  on: boolean;
  /* the active channel: you talk on it only */
  channel: VoiceChannel;
  channels: VoiceChannel[];
  /* what the channel key and the pill switch between here (a game's Team and All), else none */
  choices: VoiceChannel[];
  /* the microphone is on the connections now */
  talking: boolean;
  /* the key is down (push to talk), a tap locked the mic on, and your mic is muted */
  down: boolean;
  latched: boolean;
  muted: boolean;
  /* may talk on the channel, and how many would hear you */
  may: boolean;
  reach: number;
  /* voices held by the browser until the first click or key */
  locked: boolean;
  err?: string;
  /* the microphone is on its way (a device waking can take seconds): the pill says Connecting, its mic cancels */
  connecting?: boolean;
  /* your own level while you talk (0 to 1) */
  level: number;
  /* you're talking now: the key down, or a locked-on (open) mic over your Talking threshold (lib/voiceNow.ts
     ownSpeaking; without VOICE_NAV_FRAME, the same as talking) */
  speaking: boolean;
}

const HOLD_MS = 300;
/* your own talking state (the top bar's light), held this long after it drops: at most about 4 changes a second */
const SPEAK_HOLD_MS = 250;

/* off the game page (the group page, or browsing with the game kept): you talk to the group when you're in one */
const offGame = () => typeof location !== 'undefined' && !isGamePath(location.pathname);

/* a key press in a text box belongs to the box */
const typingIn = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes((el as HTMLInputElement).type);
};

class Talk {
  private meshes = new Set<TalkMesh>();
  private down = false;
  private pressAt = 0;
  /* the key down's own time (the event's, so a busy page doesn't turn a tap into a hold) */
  private downStamp = 0;
  private latched = false;
  /* latched when this press began */
  private wasLatched = false;
  /* the microphone is on its way */
  private opening = false;
  private talking = false;
  private loudAt = 0;
  private level = 0;
  /* in voice (the key listeners are on) */
  private on = false;
  /* the step (VOICE_STEP_MS) while there's something to measure, the idle check (VOICE_IDLE_MS) otherwise, nothing
     while the page is hidden: one timer, no frame loop */
  private timer: ReturnType<typeof setTimeout> | null = null;
  private wasBusy = false;
  private subs = new Set<() => void>();
  private viewKey = '';
  /* (VOICE_LEVEL_QUIET) the view but its level, and when the level last went out */
  private restKey = '';
  private levelAt = 0;
  private cached: TalkView = { on: false, channel: 'team', channels: [], choices: [], talking: false, down: false, latched: false, muted: false, may: false, reach: 0, locked: false, level: 0, speaking: false };
  /* the channel the track went out on last (a page change can move it: the group page) */
  private routedCh: VoiceChannel | null = null;
  /* the last press: key to microphone open, and key to the track on the connections (ms) */
  lastPress: { mic: number; routed: number; reused: boolean } | null = null;

  constructor() {
    /* the microphone reopened (a new device) or stopped under you: the connections follow */
    mic.subscribe(() => {
      if (this.talking) this.setTalking(!!mic.track, mic.track);
      this.emit();
    });
  }

  add(m: TalkMesh) {
    this.meshes.add(m);
    this.activate(this.channel());
    if (!this.on) {
      this.on = true;
      window.addEventListener('keydown', this.onKey, true);
      window.addEventListener('keyup', this.onKey, true);
      window.addEventListener('blur', this.onBlur);
      window.addEventListener('pointerdown', this.unlock, true);
      window.addEventListener('keydown', this.unlock, true);
      document.addEventListener('visibilitychange', this.wake);
      document.addEventListener('visibilitychange', this.onHidden);
    }
    this.emit();
    this.wake();
    return () => this.remove(m);
  }

  private remove(m: TalkMesh) {
    m.route(null, this.channel());
    this.meshes.delete(m);
    if (!this.meshes.size) {
      window.removeEventListener('keydown', this.onKey, true);
      window.removeEventListener('keyup', this.onKey, true);
      window.removeEventListener('blur', this.onBlur);
      window.removeEventListener('pointerdown', this.unlock, true);
      window.removeEventListener('keydown', this.unlock, true);
      document.removeEventListener('visibilitychange', this.wake);
      document.removeEventListener('visibilitychange', this.onHidden);
      this.on = false;
      this.keys.letGo();
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.down = false;
      this.latched = false;
      this.opening = false;
      this.setTalking(false);
      /* (voice off: the microphone and the silent track let go, its audio context asleep) */
      mic.rest();
    }
    this.emit();
  }

  /* the channels up now (the game's one, the group's) */
  channels(): VoiceChannel[] {
    const have = new Set<VoiceChannel>();
    for (const m of this.meshes) for (const c of m.channels()) have.add(c);
    return VOICE_CHANNELS.filter((c) => have.has(c));
  }
  /* the active one: the game's on the game page (Team, or All when you picked it), the group's anywhere else (the kept
     game's without a group); a call (game/callMesh.ts) over both, on every page, unless you switched off it */
  private offCall = false;
  channel(): VoiceChannel {
    const list = this.channels();
    if (list.includes('call') && !this.offCall) return 'call';
    const game = getVoiceSettings().gameCh === 'all' && list.includes('all') ? 'all' : list.find((c) => c !== 'group' && c !== 'call');
    if (offGame()) return list.includes('group') ? 'group' : game ?? (list.includes('call') ? 'call' : 'group');
    return game ?? (list.includes('group') ? 'group' : list.includes('call') ? 'call' : 'team');
  }
  /* the channels you can switch between here: a game's Team and All, on its page; with a call, Call first; nothing
     anywhere else */
  choices(): VoiceChannel[] {
    const list = this.channels();
    const call: VoiceChannel[] = list.includes('call') ? ['call'] : [];
    if (offGame()) return call.length && list.includes('group') ? ['call', 'group'] : [];
    const game: VoiceChannel[] = list.includes('team') && list.includes('all') ? ['team', 'all'] : list.find((c) => c === 'team' || c === 'nearby') ? [list.find((c) => c === 'team' || c === 'nearby')!] : [];
    const out = [...call, ...game];
    return out.length > 1 ? out : [];
  }
  /* the next one (the Voice channel key, a click on the pill's channel): Team, All, Team; with a call Call, Team, All */
  cycle() {
    const list = this.choices();
    if (!list.length) return;
    const cur = this.channel();
    const next = list[(list.indexOf(cur) + 1) % list.length];
    this.offCall = next !== 'call';
    if (next === 'team' || next === 'all') setVoiceSettings({ gameCh: next });
    this.reroute();
    this.emit();
  }
  /* a call started or ended (game/callMesh.ts): the call is the channel again */
  callChanged() {
    this.offCall = false;
    this.activate(this.channel());
    this.reroute();
    this.emit();
  }
  /* each mesh plays (and marks talkers) only while its channel is the active one */
  private activate(ch: VoiceChannel) {
    for (const m of this.meshes) m.setActive?.(m.channels().includes(ch));
  }

  private serving(ch: VoiceChannel) {
    return [...this.meshes].filter((m) => m.channels().includes(ch));
  }
  private may(ch: VoiceChannel) {
    return this.serving(ch).some((m) => m.canTalk());
  }
  private reach(ch: VoiceChannel) {
    let n = 0;
    for (const m of this.serving(ch)) if (m.canTalk()) n += m.reach(ch);
    return n;
  }

  /* ---------- the key ---------- */

  /* a microphone on its way, given up (the pill's mic while it says Connecting): nothing opens, a late one is stopped */
  cancel() {
    this.latched = false;
    this.wasLatched = false;
    this.down = false;
    this.keys.letGo();
    this.opening = false;
    this.setTalking(false);
    mic.release();
    this.emit();
  }

  /* your microphone muted or not: muted, it's let go at once (a headset's sound quality comes back right away) */
  setMicMuted(on: boolean) {
    setVoiceSettings({ micMuted: on });
    /* (unmuted: a no from the browser is forgotten, the next press asks again) */
    if (!on) mic.denied = false;
    if (on) {
      this.opening = false;
      this.latched = false;
      this.wasLatched = false;
      this.setTalking(false);
      mic.release();
    }
    this.emit();
  }

  private keys = new HeldKeys((c) => (getSettings().keys.voice ?? []).includes(c), () => (getSettings().keys.voice ?? []).some(isMeta));
  private onKey = (e: KeyboardEvent) => {
    /* every page but the editor and Settings (their own keys: the editor's say, a key being bound) */
    if (location.pathname.startsWith('/editor') || location.pathname.startsWith('/settings')) return;
    const keys = getSettings().keys;
    const isTalk = (keys.voice ?? []).includes(e.code);
    /* (every key event first: Cmd down or a lost Cmd keyup lets go of the talk key) */
    const change = this.keys.event(e, isTalk && e.type === 'keydown' ? !e.repeat && !typingIn(e) && !this.down : true);
    if (change === 'lost') return this.release();
    if ((keys.voiceChannel ?? []).includes(e.code)) {
      if (e.type === 'keydown' && !e.repeat && !typingIn(e) && getVoiceSettings().on) this.cycle();
      return;
    }
    if ((keys.micMute ?? []).includes(e.code)) {
      if (e.type === 'keydown' && !e.repeat && !typingIn(e) && getVoiceSettings().on) this.setMicMuted(!getVoiceSettings().micMuted);
      return;
    }
    if (!isTalk) return;
    if (e.type === 'keydown') {
      if (change !== 'down') return;
      this.down = true;
      this.pressAt = performance.now();
      this.downStamp = e.timeStamp;
      this.wasLatched = this.latched;
      if (getVoiceSettings().mode === 'ptt' && !this.talking) void this.press(true);
    } else if (this.down && change === 'up') {
      this.down = false;
      if (getVoiceSettings().mode !== 'ptt') return this.emit();
      /* a tap flips the lock (never on while muted); a hold leaves it as it was, unless the mic went off meanwhile */
      const tap = e.timeStamp - this.downStamp < VOICE_TAP_MS;
      this.latched = tap ? !this.wasLatched && !getVoiceSettings().micMuted : this.wasLatched && this.talking;
      if (!this.latched) this.letGo();
    }
    this.emit();
  };
  /* the talk key let go without its keyup: as a hold ending, the lock left as it was */
  private release() {
    if (!this.down) return;
    this.down = false;
    if (getVoiceSettings().mode === 'ptt' && !this.latched) this.letGo();
    this.emit();
  }
  private onBlur = () => {
    this.keys.letGo();
    this.release();
  };
  /* the page hidden without a blur first (a Mac's Cmd+Tab to a full-screen app, a phone's app switcher) */
  private onHidden = () => {
    if (document.visibilityState !== 'hidden') return;
    this.keys.letGo();
    this.release();
  };
  /* the first click or key: sound may play, and the microphone's audio context starts early */
  private unlock = () => {
    mic.warm();
    for (const m of this.meshes) m.unlock();
  };

  /* the key went down (`fresh`: asks the browser again after a no), or the mic is locked on and can talk again: open
     the microphone and put it on. Never awaited by anything the game runs: the frame and the keys go on meanwhile */
  private async press(fresh = false) {
    const ch = this.channel();
    const vs = getVoiceSettings();
    if (!vs.on || vs.micMuted || !this.may(ch) || this.opening) return;
    if (mic.denied && !fresh) return;
    const at = this.pressAt;
    const reused = mic.isOpen;
    this.opening = true;
    this.emit();
    const track = await mic.open(fresh);
    this.opening = false;
    const micAt = performance.now();
    /* let go while it opened (unless a tap locked it on), muted, or not push to talk any more */
    if ((!this.down && !this.latched) || getVoiceSettings().mode !== 'ptt' || getVoiceSettings().micMuted) return;
    if (!track) return this.emit();
    this.setTalking(true, track);
    this.lastPress = { mic: Math.round(micAt - at), routed: Math.round(performance.now() - at), reused };
    /* (the pill says Talking now, not at the next step) */
    this.emit();
  }

  private letGo() {
    this.latched = false;
    this.setTalking(false);
    mic.releaseSoon(VOICE_MIC_HOLD_MS);
  }

  /* the track on (or off) the connections the channel reaches; off everywhere else */
  private setTalking(on: boolean, track: MediaStreamTrack | null = mic.track) {
    this.talking = on && !!track;
    const ch = this.channel();
    this.routedCh = ch;
    for (const m of this.meshes) m.route(this.talking && m.channels().includes(ch) ? track : null, ch);
  }
  private reroute() {
    if (this.talking) this.setTalking(true);
  }

  /* ---------- each step (VOICE_STEP_MS while there's something to measure, else each idle look) ---------- */

  private tick() {
    for (const m of this.meshes) m.tick();
    const vs = getVoiceSettings();
    const ch = this.channel();
    /* the channel moved under a live mic (onto the group page or off it): the track follows */
    if (this.talking && ch !== this.routedCh) this.reroute();
    this.activate(ch);
    const can = vs.on && !vs.micMuted && this.may(ch);
    if (vs.mode === 'open') {
      /* open mic: the microphone while anyone can hear you, the track while you're loud enough */
      const heard = can && this.reach(ch) > 0;
      if (heard && !mic.isOpen && !mic.connecting) void mic.open();
      if (!heard && mic.isOpen) mic.releaseSoon(VOICE_MIC_HOLD_MS);
      this.level = mic.level();
      if (this.level > gateLevel(vs.sensitivity)) this.loudAt = performance.now();
      const loud = heard && mic.isOpen && performance.now() - this.loudAt < HOLD_MS;
      if (loud !== this.talking) this.setTalking(loud);
    } else {
      /* push to talk: the key down or the mic locked on means talking whenever you may, someone to hear you or not;
         voice off or muted takes it off */
      const want = this.down || this.latched;
      if (this.talking && !(want && can)) {
        this.setTalking(false);
        mic.releaseSoon(VOICE_MIC_HOLD_MS);
      } else if (want && can && !this.talking) void this.press();
      this.level = this.talking ? mic.level() : 0;
    }
    this.emit();
  }

  private busy() {
    if (this.down || this.latched || this.talking || this.opening || mic.isOpen) return true;
    for (const m of this.meshes) if (m.live ? m.live() : true) return true;
    return false;
  }
  private wake = () => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    /* (hidden: a live mic keeps its step, and so does open mic with someone connected, so it can open for them) */
    if (!this.on || (document.hidden && !this.talking && !(getVoiceSettings().mode === 'open' && this.busy()))) return;
    this.timer = setTimeout(this.step, this.busy() ? VOICE_STEP_MS : VOICE_IDLE_MS);
  };
  private step = () => {
    this.timer = null;
    this.tick();
    const ch = this.channel();
    for (const m of this.meshes) if (m.listen && m.channels().includes(ch)) m.listen();
    this.wake();
  };

  /* ---------- for the pill ---------- */

  private speakingNow() {
    const vs = getVoiceSettings();
    if (!VOICE_NAV_FRAME) return this.talking;
    const ch = this.channel();
    const may = this.meshes.size > 0 && !!vs.on;
    const on = may && ownSpeaking({ may: this.may(ch), muted: !!vs.micMuted, down: this.down && vs.mode === 'ptt', latched: this.latched, talking: this.talking, level: this.level }, talkLevel());
    const now = performance.now();
    if (on) this.speakAt = now;
    return on || (may && !vs.micMuted && this.speakAt > 0 && now - this.speakAt < SPEAK_HOLD_MS);
  }
  private speakAt = 0;

  view(): TalkView {
    return this.cached;
  }
  /* (the mic coming into use or going out of it, or someone connecting or leaving, changes the loop's pace at once) */
  poke = () => {
    const b = this.on && this.busy();
    if (b !== this.wasBusy) {
      this.wasBusy = b;
      this.wake();
    }
  };
  private emit() {
    this.poke();
    const ch = this.channel();
    const vs = getVoiceSettings();
    const v: TalkView = {
      on: this.meshes.size > 0 && vs.on, channel: ch, channels: this.channels(), choices: this.choices(), talking: this.talking, down: this.down,
      latched: this.latched, muted: !!vs.micMuted, may: this.may(ch), reach: this.reach(ch), locked: [...this.meshes].some((m) => !!m.locked?.()), err: mic.denied ? VOICE_MSG.noMic : undefined,
      connecting: this.opening || mic.connecting,
      /* (VOICE_LEVEL_QUIET: only while talking, the one time the light shows it) */
      level: VOICE_LEVEL_QUIET && !this.talking ? 0 : Math.round(this.level * 500) / 500,
      speaking: this.speakingNow(),
    };
    const key = JSON.stringify(v);
    if (key === this.viewKey) return;
    /* (VOICE_LEVEL_QUIET: a change of the level alone goes out at most 10 times a second) */
    if (VOICE_LEVEL_QUIET) {
      const now = performance.now(), rest = JSON.stringify({ ...v, level: 0 });
      if (rest === this.restKey && now - this.levelAt < 100) return;
      this.restKey = rest;
      this.levelAt = now;
    }
    this.viewKey = key;
    this.cached = v;
    setVoiceNow({ on: v.on, talking: v.talking, speaking: v.speaking, level: v.level, channel: v.channel, muted: v.muted, alone: v.on && v.may && v.reach === 0, locked: v.on && v.locked });
    this.subs.forEach((s) => s());
  }
  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }
}

export const talk = new Talk();
if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __tbTalk?: Talk }).__tbTalk = talk;

export function useTalk(): TalkView {
  return useSyncExternalStore((cb) => talk.subscribe(cb), () => talk.view());
}
