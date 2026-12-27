import { SpotClock, openSpot, type SpotEvent, type SpotNote, type SpotState } from './spotJoin';
import type { GameClient } from './client';
import { TEAM_SPEC } from '../../shared/constants';
import { rankedSeatsLocked } from '../ui/ratedBadge';
import { holdAwake, isMuted, sfx, spotBeep } from './sound';
import { getSettings } from '../lib/settings';
import { titleBack, titleBase } from '../lib/tabTitle';
import { t } from '../../i18n/t/game';
import { getLang } from '../../i18n/core';
import { LANG_INFO } from '../../i18n/langs';

interface SpotView {
  state: SpotState;
  secs: number;
  note: SpotNote;
  /* a ranked game is on: the wait is for the next game */
  ranked: boolean;
}

type Sound = 'voice' | 'beep' | 'off';
/* the browser's voice failed once (no voice installed, blocked, or a line that never started): beeps from then on */
let voiceBroken = false;
/* a line not started by then: the voice doesn't work here (a first line can take a moment while the voice loads) */
const VOICE_START_MS = 2500;
const synth = (): SpeechSynthesis | null => (typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined' ? speechSynthesis : null);

function soundMode(): Sound {
  const s = getSettings();
  if (isMuted() || !(s.volume > 0)) return 'off';
  if (s.announcerOn === false) return 'beep';
  /* (the voice list can still be loading: speaking works with the default voice, and a failure falls back to beeps) */
  return synth() && !voiceBroken ? 'voice' : 'beep';
}

/* On the click that starts the wait: the audio context and the voice, so a hidden tab may play them later */
function unlockSound() {
  try {
    sfx.unlock();
  } catch {
    /* no Web Audio: the title still counts */
  }
  const sy = synth();
  if (!sy) return;
  try {
    sy.getVoices();
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    sy.speak(u);
  } catch {
    /* speech blocked: beeps */
  }
}

/* a worker's steady tick, or the page's own timer where workers can't start */
function startTicker(fn: () => void): () => void {
  let stop = () => {};
  const fallback = () => {
    const i = setInterval(fn, 250);
    stop = () => clearInterval(i);
  };
  try {
    const w = new Worker(new URL('./spotTick.worker.ts', import.meta.url), { type: 'module', name: 'tagballs-spot' });
    w.onmessage = () => fn();
    w.onerror = () => {
      w.terminate();
      fallback();
    };
    stop = () => w.terminate();
  } catch {
    fallback();
  }
  return () => stop();
}

export class SpotJoinLive {
  readonly clock = new SpotClock();
  /* what it said or played, in order (tests: "voice:Game starting. 5", "beep:tick", "title:3 · Game starting") */
  readonly log: string[] = [];
  ver = 0;
  private stopTicker: (() => void) | null = null;
  private unsub: (() => void) | null = null;
  private awake: (() => void) | null = null;
  private title: string | null = null;
  private base = '';
  /* (every title this count showed: lib/tabTitle.ts titleBack) */
  private titles = new Set<string>();
  private shown = '';
  private fresh = false;
  /* the last line asked of the voice: when, and whether it started */
  private asked: { at: number; started: boolean } | null = null;
  private subs = new Set<() => void>();

  constructor(private client: GameClient) {}

  view(): SpotView {
    const now = Date.now();
    return { state: this.clock.state, secs: this.clock.secs(now), note: this.clock.noteNow(now), ranked: this.clock.state !== 'off' && rankedSeatsLocked(this.client) };
  }
  subscribe(l: () => void) {
    this.subs.add(l);
    return () => void this.subs.delete(l);
  }

  on() {
    if (this.clock.state !== 'off') return;
    unlockSound();
    this.clock.start(Date.now());
    this.stopTicker = startTicker(this.tick);
    this.unsub = this.client.subscribe(this.tick);
    this.tick();
    this.changed(true);
  }
  off() {
    if (this.clock.state === 'off') return;
    this.clock.cancel();
    this.log.push('cancel');
    this.stop();
    this.changed(true);
  }

  tick = () => {
    const c = this.client;
    if (c.gone || c.closed) return this.off();
    if (this.clock.state === 'off') return;
    const now = Date.now();
    const seated = !!c.me && c.me.team !== TEAM_SPEC;
    const spot = c.room && c.map ? openSpot({ phase: c.state.phase, teamSize: c.room.settings.teamSize, teams: c.state.teams, ranked: rankedSeatsLocked(c), players: c.players.values() }) : null;
    if (this.asked && !this.asked.started && now - this.asked.at > VOICE_START_MS) {
      voiceBroken = true;
      this.asked = null;
      this.log.push('voice-broken');
    }
    for (const e of this.clock.step(now, spot, seated)) this.event(e);
    /* (seated: the last number is left to finish) */
    if ((this.clock.state as SpotState) === 'off') this.stop(false);
    /* (the title again, in case something else wrote it: the game's marquee, the count to the next game) */
    else if (this.title !== null && document.title !== this.title) document.title = this.title;
    this.changed();
  };

  private event(e: SpotEvent) {
    const c = this.client;
    switch (e.k) {
      case 'start':
        this.log.push('start');
        this.fresh = true;
        this.awake ??= soundMode() === 'off' ? null : holdAwake();
        break;
      case 'count': {
        this.setTitle(t('game.spotJoin.title', { n: e.n }));
        /* (the first number of a count comes with "Game starting") */
        const first = this.fresh;
        this.fresh = false;
        this.say(first ? t('game.spotJoin.voiceStart', { n: e.n }) : String(e.n), first ? 'start' : 'tick');
        break;
      }
      case 'join':
        this.log.push(`join:${e.team}`);
        if (soundMode() === 'beep') this.beep('zero');
        this.setTitle(null);
        c.send({ t: 'team', team: e.team });
        break;
      case 'taken':
      case 'refused':
        this.log.push(e.k);
        this.quiet();
        break;
      case 'joined':
        this.log.push('joined');
        break;
      case 'keep':
        /* (a message for the room's idle clock that changes nothing: this page isn't in the room's own line) */
        c.send({ t: 'queue', on: false });
        break;
    }
  }

  private say(text: string, beep: 'start' | 'tick') {
    const mode = soundMode();
    if (mode === 'off') return void this.log.push(`silent:${text}`);
    if (mode === 'beep') return this.beep(beep);
    const sy = synth()!;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = LANG_INFO[getLang()].tag;
      /* (the game's default volume, 0.6, is the voice at full: lower settings lower it) */
      u.volume = Math.min(1, getSettings().volume / 0.6);
      u.rate = 1.1;
      const asked = { at: Date.now(), started: false };
      this.asked = asked;
      u.onstart = () => void (asked.started = true);
      u.onerror = (ev) => {
        if (ev.error === 'interrupted' || ev.error === 'canceled') return;
        voiceBroken = true;
        this.beep(beep);
      };
      /* (numbers waiting behind a slow one are dropped, so the voice never falls behind the count) */
      if (sy.pending) sy.cancel();
      sy.speak(u);
      this.log.push(`voice:${text}`);
    } catch {
      voiceBroken = true;
      this.beep(beep);
    }
  }
  private beep(k: 'start' | 'tick' | 'zero') {
    try {
      spotBeep(k);
      this.log.push(`beep:${k}`);
    } catch {
      /* no Web Audio */
    }
  }

  private setTitle(s: string | null) {
    if (typeof document === 'undefined') return;
    if (s === null) {
      if (this.title !== null) titleBack((x) => this.titles.has(x), this.base);
      this.title = null;
      this.titles.clear();
      return;
    }
    if (this.title === null) this.base = titleBase(document.title);
    this.title = s;
    this.titles.add(s);
    document.title = s;
    this.log.push(`title:${s}`);
  }
  /* the count stopped: its title, voice and the held audio go */
  private quiet(voice = true) {
    this.setTitle(null);
    this.asked = null;
    try {
      if (voice) synth()?.cancel();
    } catch {
      /* nothing to stop */
    }
    this.awake?.();
    this.awake = null;
  }
  private stop(voice = true) {
    this.quiet(voice);
    this.stopTicker?.();
    this.stopTicker = null;
    this.unsub?.();
    this.unsub = null;
  }
  private changed(force = false) {
    const v = this.view();
    const key = `${v.state}|${v.secs}|${v.note}|${v.ranked}`;
    if (!force && key === this.shown) return;
    this.shown = key;
    this.ver++;
    this.subs.forEach((l) => l());
  }
}

const live = new WeakMap<GameClient, SpotJoinLive>();
export function spotJoinFor(client: GameClient): SpotJoinLive {
  let s = live.get(client);
  if (!s) {
    s = new SpotJoinLive(client);
    live.set(client, s);
  }
  /* (dev server: tests read what it said) */
  if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __spotJoin?: SpotJoinLive }).__spotJoin = s;
  return s;
}
