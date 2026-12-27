/* All sounds are synthesized with Web Audio, so there are no audio files to ship. */
import { VOICE_CLIPS, voiceClip } from './voiceLines';
import { callOvertime } from './overtimeCue';
import { SOUNDS_FIRST_LIVE } from '../../shared/loadingLive';
import { PHYS } from '../../shared/constants';
import { SOUND_BAKE, SOUND_CACHE, SOUND_EARLY, SOUND_WARM } from '../../shared/clientPerfLive';
import { STORE_HORN_MIX } from '../../shared/store';

/* (the end's timings, shared with game/endSounds.ts, which decides the end's sounds) */
import { END_CROWD_AT, END_HIT_LEN } from './endSounds';
/* (the boing's rate limit and shape) */
import { BoingGate, boingShape } from './boing';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
/* (BUS_LIMIT) what master feeds: the bus limiter, out to the speakers (and a replay video) */
let busOut: AudioNode | null = null;
let volume = 0.6;
let siteBus: GainNode | null = null;
let siteVol = 0.6;
/* the game's mute and the site's (muteState.ts): each bus's volume follows its own */
import { isMuted, isSiteMuted, onMuteChange, onSiteMuteChange, setMuted, toggleMute } from './muteState';
/* the output device picked in Settings > Sound > Audio (lib/audioOut.ts) */
import { applySinkCtx, onOutputChange } from '../lib/audioOut';
import { getSettings, onSettings } from '../lib/settings';
import { soundOffFrom, soundOffKey } from '../lib/visualToggles';
export { isMuted, onMuteChange, setMuted, toggleMute };
onMuteChange((m) => {
  if (master && master !== siteBus) master.gain.value = m ? 0 : volume;
});
onSiteMuteChange((m) => {
  if (siteBus) siteBus.gain.value = m ? 0 : siteVol;
});

onOutputChange(() => ctx && applySinkCtx(ctx));

/* (SOUND_BAKE) while a sound is being rendered into a buffer, the synth builds on the offline context */
let bakingCtx: OfflineAudioContext | null = null;
function ac() {
  /* (the offline context has every node the synths make; typed as the live one for the callers) */
  if (bakingCtx) return bakingCtx as unknown as AudioContext;
  if (!ctx) {
    ctx = new AudioContext();
    applySinkCtx(ctx);
    master = ctx.createGain();
    siteBus = ctx.createGain();
    /* (the two buses summed: a unity gain, so the game's sound is sample for sample as before) */
    const mix = ctx.createGain();
    master.connect(mix);
    siteBus.connect(mix);
    busOut = BUS_LIMIT ? busLimiter(ctx, mix) : mix;
    busOut.connect(ctx.destination);
    master.gain.value = isMuted() ? 0 : volume;
    siteBus.gain.value = isSiteMuted() ? 0 : siteVol;
    sleepCheck();
    /* (the device or the browser's audio renderer failed: counted, never thrown; audioErrors) */
    ctx.addEventListener?.('error', () => void audioErrors.n++);
  }
  lastUse = performance.now();
  /* (Safari's 'interrupted': a call or another app took the output; asked back like a suspended one) */
  if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') void ctx.resume().catch(() => {});
  return ctx;
}

const audioErrors = { n: 0 };
let lastUse = 0;
let awakeHolds = 0;
const IDLE_MS = 30_000, HIDDEN_MS = 2_000;
/* (tests) how many times it went to sleep */
const sleepLog = { n: 0 };
function maybeSleep() {
  if (!ctx || ctx.state !== 'running' || awakeHolds > 0 || typeof ctx.suspend !== 'function') return;
  const hidden = typeof document !== 'undefined' && document.hidden;
  if (performance.now() - lastUse < (hidden ? HIDDEN_MS : IDLE_MS)) return;
  sleepLog.n++;
  void ctx.suspend().catch(() => {});
}
/* Something that needs the context running without playing a sound (voice chat's microphone meter and its silent
   track, game/voiceMic.ts, which shares this context: one per page): awake until the returned function is called */
export function holdAwake(): () => void {
  awakeHolds++;
  ac();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    awakeHolds--;
    lastUse = performance.now();
  };
}
/* the sleep check every 5 s, from the first context on (a page that never plays a sound runs no timer, perf #17) */
let sleepTimer = false;
function sleepCheck() {
  if (sleepTimer || typeof window === 'undefined') return;
  sleepTimer = true;
  /* (unref: a test running this file in Node isn't kept alive by it) */
  (setInterval(maybeSleep, 5_000) as unknown as { unref?: () => void }).unref?.();
}
/* a sound that plays through the context without asking for it (the grit's loop): awake while it's heard */
function keepAwake() {
  lastUse = performance.now();
  if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {});
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => document.hidden && setTimeout(maybeSleep, HIDDEN_MS + 50));
  /* a page closed for good lets its context go at once (one kept for the back button keeps it) */
  window.addEventListener('pagehide', (e) => {
    if ((e as PageTransitionEvent).persisted || !ctx) return;
    void ctx.close().catch(() => {});
    ctx = null;
    master = busOut = siteBus = null;
  });
}

const LIMIT = { knee: 10 ** (-4 / 20), ceiling: 10 ** (-1.5 / 20), range: 2 };
const BUS_LIMIT = (globalThis as { __TB_BUS_LIMIT?: boolean }).__TB_BUS_LIMIT ?? true;
function busLimiter(c: BaseAudioContext, from: AudioNode): AudioNode {
  const n = 8193, curve = new Float32Array(n), { knee: T, ceiling: C, range: R } = LIMIT;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1) * 2 - 1) * R, a = Math.abs(x);
    curve[i] = a <= T ? x : Math.sign(x) * (T + (C - T) * Math.tanh((a - T) / (C - T)));
  }
  /* (the shaper reads -1 to 1: the sum goes in at 1/range) */
  const pre = c.createGain();
  pre.gain.value = 1 / R;
  const shape = c.createWaveShaper();
  shape.curve = curve;
  from.connect(pre).connect(shape);
  return shape;
}

export function setVolume(v: number) {
  volume = v;
  if (master && master !== siteBus) master.gain.value = isMuted() ? 0 : v;
}
function setSiteVolume(v: number) {
  siteVol = v;
  if (siteBus) siteBus.gain.value = isSiteMuted() ? 0 : v;
}
/* a site sound: f plays its sounds on the site's bus (its volume and mute) instead of the game's; sounds wired up as f
   runs (a clip still loading keeps the bus it was asked on) */
export function siteSound(f: () => void) {
  try {
    ac();
  } catch {
    return;
  }
  const real = master;
  if (!siteBus || bakingCtx) return void f();
  master = siteBus;
  try {
    f();
  } finally {
    master = real;
  }
}

/* The replay viewer's sounds (pages/ReplayView.tsx: replays and clips, game/replaySound.ts): a bus of their own inside
   the game's, so the game's volume and mute apply on top. A seek or a clip's loop cuts whatever is still ringing at once
   (cut: a 4 ms fade, no click), and a clip's own mute (setOn) turns them off. play runs f with this bus as master, as
   siteSound does with the site's. */
const replayBuses = new WeakSet<AudioNode>();
export function replayBus() {
  let bus: GainNode | null = null;
  let on = true;
  return {
    play(f: () => void) {
      let c: AudioContext;
      try {
        c = ac();
      } catch {
        return;
      }
      if (bakingCtx || !master) return void f();
      if (!bus || bus.context !== c) {
        bus = c.createGain();
        bus.gain.value = on ? 1 : 0;
        bus.connect(master);
        replayBuses.add(bus);
      }
      const real = master;
      master = bus;
      try {
        f();
      } finally {
        master = real;
      }
    },
    cut() {
      const b = bus;
      bus = null;
      if (!b) return;
      try {
        b.gain.cancelScheduledValues(b.context.currentTime);
        b.gain.setTargetAtTime(0, b.context.currentTime, 0.004);
      } catch {
        /* (a closed context) */
      }
      setTimeout(() => {
        try {
          b.disconnect();
        } catch {
          /* already gone */
        }
      }, 60);
    },
    setOn(v: boolean) {
      if (v === on) return;
      on = v;
      if (!bus) return;
      try {
        bus.gain.cancelScheduledValues(bus.context.currentTime);
        bus.gain.setTargetAtTime(v ? 1 : 0, bus.context.currentTime, 0.004);
      } catch {
        bus.gain.value = v ? 1 : 0;
      }
    },
    /* (tests) sounds go through this bus now */
    get live() {
      return !!bus;
    },
  };
}

/* The browser lets this page play sound now. Its autoplay rule holds a page's audio until a click or a key on it (a
   page opened in a new tab has had none; Safari wants the start inside the click itself, sfx.unlock). Wakes the
   context and waits up to `ms` for it to run. soundRunning: it runs already. */
export function soundCanPlay(ms = 400): Promise<boolean> {
  let c: AudioContext;
  try {
    c = ac();
  } catch {
    return Promise.resolve(false);
  }
  if (c.state === 'running') return Promise.resolve(true);
  return new Promise((res) => {
    const t = setTimeout(() => res(c.state === 'running'), ms);
    c.resume().then(
      () => {
        clearTimeout(t);
        res(c.state === 'running');
      },
      () => {
        clearTimeout(t);
        res(false);
      },
    );
  });
}
export const soundRunning = () => !!ctx && ctx.state === 'running';

/* Everything the game plays, as a stream (for saving a replay as a video), at the player's volume. */
export function soundStream(): { stream: MediaStream; stop: () => void } | null {
  try {
    const c = ac();
    const d = c.createMediaStreamDestination();
    (busOut ?? master!).connect(d);
    /* (a recording's sound must keep flowing through quiet stretches: awake until it stops) */
    awakeHolds++;
    let held = true;
    return {
      stream: d.stream,
      stop: () => {
        if (held) {
          held = false;
          awakeHolds--;
        }
        try {
          (busOut ?? master)?.disconnect(d);
        } catch {
          /* already gone */
        }
      },
    };
  } catch {
    return null;
  }
}
/* the shared context and master output, for sounds made elsewhere (editor/editorSfx.ts) */
/* (site: the site's bus, for the editor's sounds) */
export function audioOut(site = false) {
  const c = ac();
  return { c, out: (site && siteBus) || master! };
}

/* Sounds a player has turned off in Settings → Sound, by kind. */
export const soundOff = { horns: false, announcer: false, rolling: false, hits: false, ticks: false, buttons: false, crowd: false, portals: false, boosts: false, bombs: false, pops: false, jumps: false, powerups: false, chat: false, flags: false, emotes: false, fun: false, water: false, hazards: false };
function setSoundOff(o: Partial<typeof soundOff>) {
  Object.assign(soundOff, o);
}

function tone(freq: number, dur: number, type: OscillatorType, gain: number, when = 0, slideTo?: number) {
  const c = ac();
  const t = c.currentTime + when;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master!);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/* (shared/clientPerfLive.ts SOUND_CACHE) the noise buffers, two per length and shape, made once and played in turn:
   filling a fresh one each time cost up to 22 ms at 10x CPU, a dropped frame on every pop */
const NOISE_KEYS = 96;
const noisePool = new Map<string, { bufs: AudioBuffer[]; next: number }>();
function pooledNoise(c: AudioContext, key: string, len: number, fill: (d: Float32Array) => void): AudioBuffer {
  const make = () => {
    const b = c.createBuffer(1, len, c.sampleRate);
    fill(b.getChannelData(0));
    return b;
  };
  if (!SOUND_CACHE || bakingCtx) return make();
  let e = noisePool.get(key);
  if (!e) {
    if (noisePool.size >= NOISE_KEYS) noisePool.delete(noisePool.keys().next().value!);
    noisePool.set(key, (e = { bufs: [], next: 0 }));
  }
  if (e.bufs.length < 2) {
    const b = make();
    e.bufs.push(b);
    return b;
  }
  const b = e.bufs[e.next];
  e.next = (e.next + 1) % e.bufs.length;
  return b;
}

function noiseBuf(c: AudioContext, dur: number) {
  /* (on a grid: a few lengths, not one per landing; the fade a few ms longer at most) */
  const step = dur > 0.1 ? 0.01 : 0.005;
  const len = Math.floor(c.sampleRate * Math.ceil(dur / step - 1e-9) * step);
  return pooledNoise(c, `n${len}`, len, (data) => {
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  });
}

function noise(dur: number, gain: number, filterFrom: number, filterTo: number, type: BiquadFilterType = 'lowpass') {
  const c = ac();
  const t = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noiseBuf(c, dur);
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(filterFrom, t);
  f.frequency.exponentialRampToValueAtTime(filterTo, t + dur);
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(master!);
  src.start(t);
}

/* One oscillator stepping through notes ([Hz, start s, length s, slide to Hz]): two nodes however many notes, so a
   phrase starts in well under a millisecond even on a slow computer. Notes mustn't overlap. */
function seq(type: OscillatorType, notes: readonly (readonly [number, number, number, number?])[], gain: number) {
  const c = ac();
  const t0 = c.currentTime;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  g.gain.setValueAtTime(0.0001, t0);
  let end = 0;
  for (const [f, at, dur, to] of notes) {
    const t = t0 + at;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    end = Math.max(end, at + dur);
  }
  o.connect(g).connect(master!);
  o.start(t0);
  o.stop(t0 + end + 0.02);
}

/* SPLIT (a flag carrier getting past enemies, game/splitMove.ts): a quick whoosh and a snappy two-note flick up */
function splitSound(good: boolean) {
  noise(0.18, 0.22, 700, 5000, 'bandpass');
  seq('triangle', [[good ? 880 : 784, 0.05, 0.05], [good ? 1319 : 1175, 0.1, 0.16, good ? 1568 : 1397]], 0.3);
}

/* A pure bell: a clear strike that rings out. A sine at the note plus a few quieter bell partials (the bright
   inharmonic ones fade fastest), and a soft octave shimmer on top. */
function bell(freq: number, gain: number) {
  const c = ac();
  const t = c.currentTime;
  const parts: [number, number, number][] = [
    /* [ratio, level, seconds to fade] */
    [1, 1, 1.4],
    [2, 0.32, 0.9],
    [2.76, 0.16, 0.5],
    [5.4, 0.07, 0.25],
  ];
  for (const [r, lvl, dur] of parts) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.value = freq * r;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain * lvl, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  /* a light second strike an octave up, like the bell's ring catching */
  tone(freq * 2, 0.5, 'sine', gain * 0.12, 0.07);
}

/* Two glass marbles knocking: a very short, bright click with a couple of inharmonic partials that ring for a few
 milliseconds. Harder hits are louder and a touch brighter. */
let lastClank = -1;
const POP_FIRST = { before: 0.06, after: 0.1, fade: 0.002, whoosh: 0.01 };
/* a pad's whoosh (sfx.boost), seconds */
const WHOOSH = 0.32;
let popOwns = -1;
let lastHit: { g: GainNode; at: number } | null = null;
/* (the hits' shared gate: one in 35 ms between them, none while a pop of yours has the moment) */
function hitFree(now: number) {
  if (now - lastClank < 0.035 || now < popOwns) return false;
  lastClank = now;
  return true;
}
function hitHeld(g: GainNode, now: number) {
  lastHit = { g, at: now };
}
/* (tests: scripts/boing-e2e.mjs) every hit sound asked for (clank, wall, metal, heavy, boing), how hard and near, and
   whether it played; null, nothing kept, until a test sets list to [] */
const hitLog: { list: { k: string; s: number; near: number; at: number; played: boolean }[] | null } = { list: null };
function hitAsked(k: string, s: number, near: number) {
  const l = hitLog.list;
  if (!l) return null;
  const e = { k, s, near, at: performance.now(), played: false };
  if (l.length < 500) l.push(e);
  return e;
}
function popFirst() {
  if (bakingCtx) return;
  const c = ac(), now = c.currentTime, h = lastHit;
  popOwns = now + POP_FIRST.after;
  lastHit = null;
  if (h && now - h.at <= POP_FIRST.before) {
    h.g.gain.cancelScheduledValues(now);
    /* (started this same moment, the usual tag: nothing of it has played yet, so it never does; its 6 ms tick is most of
       its loudness above 1 kHz, and a 2 ms fade still let 2 dB of it through. One already ringing fades.) */
    if (h.at >= now) h.g.gain.setValueAtTime(0, now);
    else h.g.gain.setTargetAtTime(0, now, POP_FIRST.fade);
  }
  /* every pad's whoosh still sounding (each on its own bus, oneAtOnce) fades, so the pop is heard through */
  for (const w of whooshes) {
    if (now - w.at >= WHOOSH) continue;
    w.bus.gain.cancelScheduledValues(now);
    if (w.at >= now) w.bus.gain.setValueAtTime(0, now);
    else w.bus.gain.setTargetAtTime(0, now, POP_FIRST.whoosh);
  }
  whooshes.length = 0;
  sameNow.delete('boost');
}
/* the pads' whooshes started in the last WHOOSH s (their buses), for popFirst and whooshDuck */
const whooshes: { at: number; bus: GainNode }[] = [];
/* A gate or button wall switching where you can hear it: the gate's hum is a
   quiet map sound (its peak about a third of a whoosh's) in the same band, so a whoosh still sounding steps down by
   WHOOSH_DUCK (-10 dB) over 10 ms, and one starting in the next POP_FIRST.after s starts there. Not cut out, as for
   your own pop: the pad's moment stays, the switch is heard through it. */
const WHOOSH_DUCK = 0.3;
let duckUntil = -1;
const duckLog = { n: 0 };
export function whooshDuck() {
  if (bakingCtx) return;
  const c = ac(), now = c.currentTime;
  duckUntil = now + POP_FIRST.after;
  duckLog.n++;
  for (const w of whooshes) {
    if (now - w.at >= WHOOSH || now < w.at) continue;
    const v = w.bus.gain.value;
    w.bus.gain.cancelScheduledValues(now);
    w.bus.gain.setTargetAtTime(v * WHOOSH_DUCK, now, POP_FIRST.whoosh);
  }
}
/* Glass on glass when balls knock; off a wall (wall = true) it's lower and drier, a marble hitting a hard rim. */
const CLANK_LEVEL = { ball: 0.4, wall: 0.33 };
export function clank(strength: number, near: number, wall = false) {
  const log = hitAsked(wall ? 'wall' : 'clank', strength, near);
  if (soundOff.hits) return;
  duckCrowd();
  const c = ac();
  const now = c.currentTime;
  if (!hitFree(now)) return;
  const k = Math.max(0.15, Math.min(1, strength));
  const vol = (wall ? CLANK_LEVEL.wall : CLANK_LEVEL.ball) * k * near;
  if (vol < 0.01) return;
  const pitch = 1 + (Math.random() - 0.5) * 0.12 + k * 0.08;
  const out = c.createGain();
  out.gain.value = vol;
  out.connect(master!);
  hitHeld(out, now);
  const partials = wall
    ? ([[1850, 1, 0.03], [3300, 0.45, 0.02], [5200, 0.15, 0.012]] as const)
    : ([[2950, 1, 0.045], [4720, 0.55, 0.03], [7100, 0.25, 0.018]] as const);
  for (const [f, g, d] of partials) {
    const o = c.createOscillator();
    const e = c.createGain();
    o.type = 'sine';
    o.frequency.value = f * pitch;
    e.gain.setValueAtTime(g, now);
    e.gain.exponentialRampToValueAtTime(0.0001, now + d * (0.8 + k * 0.5));
    o.connect(e).connect(out);
    o.start(now);
    o.stop(now + 0.08);
  }
  /* the tick of contact */
  const len = Math.floor(c.sampleRate * 0.006);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = wall ? 1200 : 2500;
  const ng = c.createGain();
  ng.gain.value = wall ? 0.9 : 0.6;
  src.connect(hp).connect(ng).connect(out);
  src.start(now);
  if (log) log.played = true;
}

/* Off metal (a metal wall, block or prop, an anvil): a hard, short clank. A struck plate's inharmonic partials, low
   and dull for a heavy thing, a click of contact, and a quick metallic ring that dies at once (metal walls are dead). */
export function metalClank(strength: number, near: number) {
  const log = hitAsked('metal', strength, near);
  if (soundOff.hits) return;
  duckCrowd();
  const c = ac();
  const now = c.currentTime;
  if (!hitFree(now)) return;
  const k = Math.max(0.15, Math.min(1, strength));
  const vol = 0.4 * k * near;
  if (vol < 0.01) return;
  const pitch = 1 + (Math.random() - 0.5) * 0.08;
  const out = c.createGain();
  out.gain.value = vol;
  out.connect(master!);
  hitHeld(out, now);
  for (const [f, gg, d] of [[420, 1, 0.09], [1130, 0.6, 0.07], [2210, 0.35, 0.05], [3470, 0.2, 0.03]] as const) {
    const o = c.createOscillator();
    const e = c.createGain();
    o.type = f < 1000 ? 'triangle' : 'sine';
    o.frequency.value = f * pitch;
    e.gain.setValueAtTime(gg, now);
    e.gain.exponentialRampToValueAtTime(0.0001, now + d * (0.7 + k * 0.6));
    o.connect(e).connect(out);
    o.start(now);
    o.stop(now + 0.2);
  }
  /* the knock of contact: band-passed noise */
  const len = Math.floor(c.sampleRate * 0.012);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 900;
  bp.Q.value = 0.8;
  const ng = c.createGain();
  ng.gain.value = 1.2;
  src.connect(bp).connect(ng).connect(out);
  src.start(now);
  if (log) log.played = true;
}

export function heavyThud(strength: number, near: number, wall = false) {
  const log = hitAsked(wall ? 'heavy-wall' : 'heavy', strength, near);
  if (soundOff.hits) return;
  duckCrowd();
  const c = ac();
  const now = c.currentTime;
  if (!hitFree(now)) return;
  const k = Math.max(0.15, Math.min(1, strength));
  const vol = 0.42 * k * near;
  if (vol < 0.01) return;
  const out = c.createGain();
  out.gain.value = vol;
  out.connect(master!);
  hitHeld(out, now);
  const dur = (wall ? 0.13 : 0.18) * (0.75 + k * 0.4);
  const f0 = (wall ? 120 : 105) - k * 25;
  const o = c.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(f0 * 1.9, now);
  o.frequency.exponentialRampToValueAtTime(f0, now + 0.025);
  o.frequency.exponentialRampToValueAtTime(f0 * 0.7, now + dur);
  const e = c.createGain();
  e.gain.setValueAtTime(0.0001, now);
  e.gain.exponentialRampToValueAtTime(1, now + 0.004);
  e.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  o.connect(e).connect(out);
  o.start(now);
  o.stop(now + dur + 0.02);
  /* the knock of contact: noise through a low-pass, a few milliseconds */
  const len = Math.floor(c.sampleRate * 0.03);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = c.createBufferSource();
  src.buffer = buf;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = wall ? 700 : 450;
  const ng = c.createGain();
  ng.gain.value = wall ? 0.7 : 0.55;
  src.connect(lp).connect(ng).connect(out);
  src.start(now);
  if (log) log.played = true;
}

/* Off a rubber or bouncy wall, a trampoline or a rubber prop (game/hitSurface.ts): a springy boing. A triangle note
   that starts high, dips within 30 ms, then springs back up past where it settled, wobbling as the spring settles
   (the wobble fading out), a quieter spring partial a little under three times higher that dies first, and a soft
   rubbery thump under the start. A slow roll gives a small, soft, short, higher boing; a fast hit a bigger, louder,
   longer, deeper one (boing.ts boingShape). `who`: the ball (-1 a spring firing), for the boing's own rate limit
   (boing.ts BoingGate: once a ball in 0.25 s, once in 0.07 s across balls), then the hits' shared gate. */
const boingGate = new BoingGate();
export function boing(strength: number, near: number, who = -1) {
  const log = hitAsked('boing', strength, near);
  if (soundOff.hits) return;
  duckCrowd();
  const c = ac();
  const now = c.currentTime;
  const b = boingShape(strength);
  const vol = b.vol * near;
  if (vol < 0.01 || !boingGate.ok(who, now) || !hitFree(now)) return;
  const { dur, f0, k } = b;
  const out = c.createGain();
  out.gain.value = 1;
  out.connect(master!);
  hitHeld(out, now);
  const o = c.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(f0 * b.dip.from, now);
  o.frequency.exponentialRampToValueAtTime(f0 * b.dip.to, now + b.dip.t);
  o.frequency.exponentialRampToValueAtTime(f0 * b.rise, now + dur);
  /* the spring's wobble, fading out */
  const lfo = c.createOscillator();
  const depth = c.createGain();
  lfo.frequency.value = b.wob * (0.95 + Math.random() * 0.1);
  depth.gain.setValueAtTime(f0 * b.depth, now);
  depth.gain.exponentialRampToValueAtTime(f0 * b.depth * 0.15, now + dur);
  lfo.connect(depth).connect(o.frequency);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(vol, now + 0.006);
  /* hold most of it while the spring wobbles, then let it die away */
  g.gain.exponentialRampToValueAtTime(vol * 0.55, now + dur * 0.5);
  g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  o.connect(g).connect(out);
  /* the spring's own partial, a little under three times up, following the note and gone by a third of it */
  const o2 = c.createOscillator();
  o2.type = 'sine';
  o2.frequency.setValueAtTime(f0 * b.dip.from * 2.7, now);
  o2.frequency.exponentialRampToValueAtTime(f0 * b.dip.to * 2.7, now + b.dip.t);
  o2.frequency.exponentialRampToValueAtTime(f0 * 2.7, now + dur * 0.35);
  depth.connect(o2.frequency);
  const g2 = c.createGain();
  g2.gain.setValueAtTime(0.0001, now);
  g2.gain.exponentialRampToValueAtTime(vol * 0.22, now + 0.004);
  g2.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.35);
  o2.connect(g2).connect(out);
  /* the soft thump of rubber */
  const th = c.createOscillator();
  th.type = 'sine';
  th.frequency.setValueAtTime(140, now);
  th.frequency.exponentialRampToValueAtTime(70, now + 0.06);
  const gt = c.createGain();
  gt.gain.setValueAtTime(0.0001, now);
  gt.gain.exponentialRampToValueAtTime(0.5 * vol * (0.5 + 0.5 * k), now + 0.005);
  gt.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
  th.connect(gt).connect(out);
  for (const x of [o, lfo, o2, th]) {
    x.start(now);
    x.stop(now + dur + 0.02);
  }
  if (log) log.played = true;
}

/* A held note: up in `attack` s, held, then down to nothing by `dur` (a call that sustains, where tone() only decays). */
function held(type: OscillatorType, freq: number, at: number, dur: number, gain: number, attack = 0.012, slideTo?: number) {
  const c = ac();
  const t = c.currentTime + at;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.setValueAtTime(gain, t + dur * 0.55);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master!);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function readySynth() {
  /* the tap */
  tone(170, 0.12, 'sine', 0.35, 0, 80);
  noise(0.05, 0.16, 1800, 300);
  /* the chime: ding, then dong a fourth up */
  for (const [f, at, ring] of [[784, 0, 0.42], [1047, 0.16, 0.4]] as const) {
    tone(f, ring, 'sine', 0.42, at);
    tone(f * 2, ring * 0.6, 'sine', 0.12, at);
    tone(f * 3, ring * 0.3, 'sine', 0.035, at);
  }
}

function goSynth() {
  noise(0.04, 0.26, 5000, 1500, 'bandpass');
  tone(170, 0.14, 'sine', 0.55, 0, 55);
  for (const [f, type, gain] of [[523, 'triangle', 0.2], [659, 'sine', 0.15], [784, 'triangle', 0.16], [1047, 'sine', 0.13], [2093, 'sine', 0.05]] as const)
    held(type, f * 0.97, 0, 0.3, gain, 0.006, f);
}

/* GAME OVER (about 0.5 s): a stadium-horn chord, A, E and A an octave up on filtered detuned saws that open as it
   speaks, held, over a deep boom and a crack. Not the capture fanfare (a run up), not the overtime alarm (two notes,
   twice). */
function endHitSynth() {
  noise(0.06, 0.28, 3500, 9000, 'highpass');
  tone(110, 0.32, 'sine', 0.55, 0, 46);
  for (const [f, g] of [[220, 0.28], [330, 0.21], [440, 0.17]] as const) brass([[f, 0, 0.42]], g, [500, 3000], false);
  held('square', 880, 0, 0.36, 0.05, 0.01);
}
/* (the end hit's start, on the audio clock: the result voice and the end screen's sounds wait for it, afterEnd) */
let endHitAt = -1;
const END_HIT_S = END_HIT_LEN;
/* Run a sound after the end hit (and `extra` s more) if one just played, else now: the winning cap's jingle, the end
   screen's fanfare and crowd, so the end hit always lands first and alone. */
export function afterEnd(fn: () => void, extra = 0) {
  const c = ctx;
  const wait = c && endHitAt >= 0 ? endHitAt + END_HIT_S + extra - c.currentTime : 0;
  if (wait > 0.02 && wait < 3) setTimeout(fn, wait * 1000);
  else fn();
}
/* Run a sound after the end hit that is about to play (game/capMoment.ts: a winning cap's event comes before the
   phase change that plays the hit), then afterEnd's wait; with no hit within `ms`, at that point. A hit that just
   played counts. */
const endWaiters = new Set<() => void>();
export function whenEndHit(fn: () => void, extra: number, ms: number) {
  const c = ctx;
  if (c && endHitAt >= 0 && c.currentTime - endHitAt < END_HIT_S + extra) return afterEnd(fn, extra);
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    endWaiters.delete(go);
    afterEnd(fn, extra);
  };
  endWaiters.add(go);
  setTimeout(() => {
    if (done) return;
    done = true;
    endWaiters.delete(go);
    fn();
  }, ms);
}
const endHitNow = () => {
  endHitAt = ac().currentTime;
  voiceBusyUntil = Math.max(voiceBusyUntil, endHitAt + END_HIT_S);
  for (const w of [...endWaiters]) w();
};

export const sfx = {
  /* off a ramp: a rising whoosh; back down: a soft thud */
  launch: () => noise(0.32, 0.12, 500, 2600, 'bandpass'),
  /* a Tilt switch (shared/tiltSwitch.ts): a wooden creak sliding down as the floor leans, then a low settle; level
     again, the same rising */
  tilt: (level = false) => {
    tone(level ? 140 : 260, 0.34, 'sawtooth', 0.05, 0, level ? 260 : 120);
    noise(0.3, 0.07, level ? 400 : 1400, level ? 1400 : 400, 'bandpass');
    tone(level ? 196 : 98, 0.25, 'sine', 0.18, 0.22);
  },
  /* a cannon (pieces.ts): a clunk as you drop in; the shot, a deep boom with a whoosh, bigger with more charge (k 0 to 1) */
  cannonIn: () => {
    tone(180, 0.07, 'square', 0.08, 0, 90);
    noise(0.05, 0.1, 1800, 400);
  },
  cannon: (k = 0.5) => {
    tone(70 + 40 * k, 0.28 + 0.2 * k, 'sine', 0.3 + 0.25 * k, 0, 38);
    noise(0.22 + 0.2 * k, 0.18 + 0.2 * k, 3000, 300);
    noise(0.35, 0.08 + 0.1 * k, 600, 3500, 'bandpass');
  },
  /* the harder you come down (fall = downward speed, tiles/s), the deeper and louder the thud; the mid knock
     is what laptop and phone speakers can actually play */
  land: (near = 1, fall = 5) => {
    const k = Math.max(0.2, Math.min(1, (fall - 1) / (PHYS.rampMaxLift - 1)));
    tone(120, 0.08 + 0.1 * k, 'sine', (0.2 + 0.35 * k) * near, 0, 50);
    tone(210, 0.05 + 0.04 * k, 'triangle', (0.08 + 0.2 * k) * near, 0, 110);
    noise(0.05 + 0.06 * k, (0.08 + 0.2 * k) * near, 1200, 250);
  },
  pop: (near: number, style?: string, _mine?: boolean) => {
    popSound(near);
    const st = style ? undefined : undefined;
    if (st) {}
  },
  /* everyone popped at once to start a round over (Eggball's huddle, a round's outs; Play.tsx batches them): nobody
     was tagged, so not a pop: one soft puff of air and a low felt thump, about 10 dB under the pop (scripts/mix-test.ts) */
  resetPop: (near = 1) => {
    if (soundOff.pops) return;
    noise(0.16, 0.09 * near, 1600, 250);
    tone(150, 0.14, 'sine', 0.12 * near, 0, 70);
  },
  /* DOUBLE POP and up: a rising stab, one note higher per pop; brighter when it's your side (the announcer's) */
  multiKill: (n: number, good: boolean) => {
    if (soundOff.announcer) return;
    const base = good ? 523 : 440;
    for (let i = 0; i < n; i++) tone(base * 2 ** ((i * 4) / 12), 0.12, 'square', 0.1, i * 0.055);
    tone(base * 2 ** (((n - 1) * 4 + 12) / 12), 0.3, 'triangle', 0.22, n * 0.055);
    noise(0.12, 0.08, 2500, 9000, 'highpass');
  },
  /* the showboat callout, each step louder (tier 0 to 5): a cheeky two-note "ta-da", a step higher each tier, with a
     wobble on the last note from tier 2 up */
  showboat: (tier: number, good: boolean) => {
    if (soundOff.announcer) return;
    const base = (good ? 440 : 392) * 2 ** ((Math.min(tier, 5) * 2) / 12);
    tone(base, 0.09, 'square', 0.07);
    tone(base * 1.5, 0.26, 'triangle', 0.2, 0.08, tier >= 2 ? base * 1.42 : undefined);
    tone(base * 3, 0.12, 'sine', 0.05, 0.08);
  },
  /* SHOWBOAT CAP: a quick four-note fanfare up to a held top note */
  showboatCap: (good: boolean) => {
    if (soundOff.announcer) return;
    const base = good ? 523 : 466;
    [0, 4, 7, 12].forEach((st, i) => tone(base * 2 ** (st / 12), i === 3 ? 0.38 : 0.1, i === 3 ? 'triangle' : 'square', i === 3 ? 0.24 : 0.09, i * 0.07));
    noise(0.16, 0.07, 3000, 9000, 'highpass');
  },
  /* SHOWBOAT DENIED: a sad slide-whistle drop, three short and one long */
  showboatDenied: () => {
    if (soundOff.announcer) return;
    [392, 370, 349].forEach((f, i) => tone(f, 0.14, 'triangle', 0.2, i * 0.16, f * 0.97));
    tone(330, 0.5, 'triangle', 0.22, 0.48, 262);
  },
  golden: () => {
    if (soundOff.announcer) return;
    [0, 4, 7, 12, 16, 19, 24].forEach((st, i) => tone(659 * 2 ** (st / 12), i === 6 ? 0.7 : 0.16, i === 6 ? 'sine' : 'triangle', i === 6 ? 0.2 : 0.11, i * 0.06));
    [0.1, 0.25, 0.42].forEach((d) => tone(2637, 0.08, 'sine', 0.05, d + 0.3));
    noise(0.5, 0.05, 6000, 12000, 'highpass');
  },
  /* a gate button: a crisp switch click going down, a softer one coming back up */
  buttonDown: (near: number) => {
    if (soundOff.buttons) return;
    noise(0.018, 0.32 * near, 2500, 9000, 'highpass');
    tone(1750, 0.025, 'square', 0.07 * near);
    tone(420, 0.04, 'sine', 0.16 * near);
  },
  buttonUp: (near: number) => {
    if (soundOff.buttons) return;
    noise(0.014, 0.18 * near, 1800, 7000, 'highpass');
    tone(1250, 0.02, 'square', 0.04 * near);
  },
  /* our team took a flag: a bright rising three-note chime with a sparkle on top, clearly heard over play */
  grab: () => {
    [659, 880, 1319].forEach((f, i) => {
      tone(f, 0.16, 'triangle', 0.36, i * 0.06);
      tone(f * 2, 0.1, 'sine', 0.1, i * 0.06);
    });
    noise(0.18, 0.08, 3000, 9000, 'highpass');
  },
  /* the waiting room's game is ready: a rising four-note call, twice, so it's heard from another tab */
  gameFound: () => {
    for (const at of [0, 0.62])
      [523, 659, 784, 1047].forEach((f, i) => {
        tone(f, 0.2, 'triangle', 0.3, at + i * 0.09);
        tone(f * 2, 0.12, 'sine', 0.07, at + i * 0.09);
      });
  },
  /* they took one: a falling two-note warning, mid-range so it cuts through */
  /* a Raptor Boat (Eggball's 2-point bank shot, game/eggAnswer.ts): a short low boat horn under a quick rising run and a
     splash; about 0.45 s */
  raptorBoat: () => {
    tone(147, 0.42, 'sawtooth', 0.06, 0, 156);
    tone(220, 0.42, 'sawtooth', 0.045, 0, 233);
    noise(0.3, 0.08, 900, 3200, 'bandpass');
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.15, 'triangle', 0.13, 0.06 + i * 0.055));
  },
  enemyGrab: () => {
    tone(784, 0.14, 'square', 0.16);
    tone(587, 0.2, 'square', 0.16, 0.13);
    tone(392, 0.2, 'triangle', 0.22, 0.13);
  },
  capture: (good: boolean, celeb?: string) => {
    voiceBusyUntil = Math.max(voiceBusyUntil, ac().currentTime + 1.3);
    if (good) ourCapture();
    else enemyCapture();
    const st = celeb ? undefined : undefined;
    if (st) {}
  },
  /* a flag went home: rising when it helps us (we saved ours), falling when it hurts (they popped our carrier) */
  ret: (good = true) => {
    if (good) { tone(587, 0.08, 'sine', 0.22); tone(880, 0.16, 'sine', 0.22, 0.07); }
    else { tone(440, 0.1, 'triangle', 0.24); tone(294, 0.2, 'triangle', 0.24, 0.09); }
  },
  /* SPLIT: a flag carrier got past enemies (game/splitMove.ts); a callout sting like the others, under the announcer switch */
  split: (good: boolean) => {
    if (soundOff.announcer) return;
    splitSound(good);
  },
  /* the Konami code: a quick chiptune climb and a twinkle */
  konami: () => {
    [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.09, 'square', 0.07, i * 0.055));
    tone(2093, 0.35, 'triangle', 0.08, 0.36);
    tone(2637, 0.3, 'sine', 0.05, 0.42);
  },
  /* your powerup ran out: a short slide down */
  powerDown: () => tone(660, 0.22, 'sine', 0.14, 0, 220),
  boost: (near: number) => noise(WHOOSH, 0.35 * near, 400, 5000, 'bandpass'),
  /* a kick of the big ball (shared/kick.ts): a low thump and a slap, bigger the harder (k 0 to 1) */
  kick: (near = 1, k = 0.5) => {
    tone(150 - 40 * k, 0.09 + 0.05 * k, 'sine', (0.22 + 0.2 * k) * near, 0, 60);
    noise(0.05, (0.12 + 0.14 * k) * near, 2400, 500);
  },
  /* an explosion: a sharp mid-range crack (what small speakers can play), the low boom under it, and a rumble */
  bomb: (near: number) => {
    near *= 0.75;
    noise(0.16, 0.75 * near, 3200, 500, 'bandpass');
    noise(0.7, 1.15 * near, 1400, 60);
    tone(110, 0.45, 'sine', 0.6 * near, 0, 38);
    tone(180, 0.18, 'triangle', 0.3 * near, 0, 70);
  },
  powerup: () => bell(1318.5, 0.3),
  /* a Freeze Bomb: a bright crystalline chime over an icy hiss */
  freeze: (near: number) => {
    [1760, 2349, 2794].forEach((n, i) => tone(n, 0.28, 'sine', 0.12 * near, i * 0.04));
    noise(0.3, 0.35 * near, 6000, 2500, 'highpass');
  },
  /* a Shock: an electric zap, a hard buzzy crack with a few short crackles after it */
  shock: (near: number) => {
    noise(0.07, 0.55 * near, 5200, 2200, 'bandpass');
    tone(160, 0.22, 'sawtooth', 0.16 * near, 0, 90);
    tone(1200, 0.12, 'square', 0.07 * near, 0, 300);
    [0.07, 0.13, 0.2].forEach((w, i) => tone(2200 - i * 400, 0.03, 'square', 0.06 * near, w, 900));
  },
  /* a Slow-mo: a deep "wooom" sliding down, like a tape slowing, with a soft whoosh of air under it */
  slowmo: (near: number) => {
    tone(330, 0.9, 'sine', 0.22 * near, 0, 70);
    tone(495, 0.75, 'triangle', 0.08 * near, 0.02, 105);
    tone(165, 1.0, 'sine', 0.14 * near, 0.05, 45);
    noise(0.8, 0.22 * near, 1200, 180);
  },
  /* a Dash: a short airy whoosh sweeping up, a low push under it (dashFx.ts) */
  dash: (near: number) => {
    noise(0.16, 0.34 * near, 700, 3600, 'bandpass');
    tone(180, 0.1, 'sine', 0.1 * near, 0, 420);
  },
  blink: (near: number) => {
    noise(0.18, 0.4 * near, 2500, 7000, 'bandpass');
    tone(420, 0.15, 'sine', 0.2 * near, 0, 1600);
    tone(1900, 0.08, 'triangle', 0.13 * near, 0.13, 2800);
    [2349, 3136].forEach((f, i) => tone(f, 0.07, 'sine', 0.07 * near, 0.17 + i * 0.04));
  },
  /* a ball frozen solid thaws: the ice cracks and shatters, a dry snap then glassy tinkles falling away */
  shatter: (near: number) => {
    noise(0.05, 0.5 * near, 4200, 1800, 'bandpass');
    noise(0.22, 0.3 * near, 7000, 3000, 'highpass');
    [3136, 2637, 3520, 2349].forEach((n, i) => tone(n, 0.07, 'triangle', 0.07 * near, 0.03 + i * 0.035, n * 0.85));
  },
  portal: (near = 1) => {
    if (soundOff.portals) return;
    /* in: down-sweeping square zap with a sine body under it */
    tone(1400, 0.16, 'square', 0.13 * near, 0, 260);
    tone(700, 0.18, 'sine', 0.34 * near, 0, 140);
    noise(0.14, 0.22 * near, 5000, 900, 'bandpass');
    /* out: a quick rising sparkle */
    [988, 1319, 1760, 2349].forEach((fr, i) => tone(fr, 0.1, 'triangle', 0.2 * near, 0.17 + i * 0.035));
    tone(523, 0.22, 'sine', 0.24 * near, 0.17, 1046);
  },
  tick: () => tone(1000, 0.06, 'square', 0.08),
  ready: () => readySynth(),
  go: () => goSynth(),
  endHit: () => {
    endHitNow();
    endHitSynth();
  },
  /* clutch time beginning (Play.tsx): overtimeAlarm, under the Voice switch. Overtime itself is overtimeStart. */
  overtime: () => {
    if (soundOff.announcer) return;
    overtimeAlarm();
  },
  chat: () => tone(1200, 0.05, 'sine', 0.06),
  /* someone emoted: a soft bubble pop, quieter the farther away it is */
  emote: (near = 1) => {
    if (soundOff.emotes) return;
    tone(520, 0.09, 'sine', 0.16 * near, 0, 980);
    tone(1320, 0.05, 'triangle', 0.06 * near, 0.03, 1760);
  },
  /* a quick chat phrase: two soft wooden ticks a fifth apart, quieter than a typed line's beep */
  quickChat: () => {
    tone(1568, 0.03, 'triangle', 0.035);
    tone(2349, 0.04, 'triangle', 0.03, 0.045);
  },
  unlock: () => ac(),
  /* a new degree on the XP bar */
  unlockChime: () => [784, 988, 1175, 1568].forEach((n, i) => tone(n, 0.18, 'triangle', 0.22, i * 0.07)),
  /* a tutorial step done: two soft notes up */
  stepDone: () => [659, 988].forEach((n, i) => tone(n, 0.22, 'sine', 0.13, i * 0.09)),
  /* "Are you there?" (game/awayCue.ts): three quick knocks on one note, then one a fourth up; about 0.5 s, bright
     enough to hear from another tab, unlike the game found call or the watching chime */
  awayAsk: () => {
    [0, 0.11, 0.22].forEach((at) => {
      tone(1047, 0.07, 'triangle', 0.26, at);
      tone(2094, 0.05, 'sine', 0.05, at);
    });
    tone(1397, 0.2, 'triangle', 0.24, 0.34);
    tone(2794, 0.12, 'sine', 0.05, 0.34);
  },
  /* a ranked match's intro (game/eggLineup.tsx): two low notes, a fifth apart, then the octave, quiet under the countdown */
  matchIntro: () => [392, 587, 784].forEach((n, i) => tone(n, 0.2, 'triangle', i === 2 ? 0.12 : 0.16, i * 0.11)),
};

/* Join when a spot opens (game/spotJoinLive.ts), with no speaking voice to count: a bright two-note call as the count
   starts, a tick each second, a higher ring at zero. Loud enough to hear from another tab, through the main volume
   and the mute like everything else. */
export function spotBeep(k: 'start' | 'tick' | 'zero') {
  if (k === 'start') [880, 1318].forEach((n, i) => tone(n, 0.16, 'triangle', 0.3, i * 0.12));
  else if (k === 'tick') tone(988, 0.11, 'triangle', 0.3);
  else {
    tone(1318, 0.28, 'triangle', 0.3);
    tone(1976, 0.32, 'sine', 0.14, 0.04);
  }
}

/* ---------- horns ---------- */

/* ---------- recorded clips ----------
   Horns and the announcer are short CC0 / public-domain recordings (public/sounds, see CREDITS.md), decoded once and
   played through the same master volume as everything else. */
const clips = new Map<string, AudioBuffer | null>();
const loading = new Map<string, Promise<AudioBuffer | null>>();

function loadClip(path: string) {
  if (clips.has(path)) return Promise.resolve(clips.get(path) ?? null);
  let p = loading.get(path);
  if (!p) {
    p = fetch(`/sounds/${path}.mp3`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => ac().decodeAudioData(b))
      .then((buf) => (clips.set(path, buf), buf))
      .catch(() => (clips.set(path, null), null));
    loading.set(path, p);
  }
  return p;
}

/* rate: playback speed (and pitch); delay: seconds from now */
function playClip(path: string, gain: number, rate = 1, delay = 0) {
  const c = ac();
  /* (the bus it was asked on: the site's for a preview, siteSound) */
  const out = master!;
  const go = (buf: AudioBuffer | null) => {
    if (!buf) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(out);
    src.start(c.currentTime + delay);
  };
  const ready = clips.get(path);
  if (ready !== undefined) go(ready);
  else void loadClip(path).then(go);
}

const HORN_CLIPS = ['toot'];

/* Fetch everything a game uses up front, so the first toot or "three" isn't late. (SOUNDS_FIRST_LIVE) The countdown,
   "go", the kickoff and one cheer and one groan (a cap) come first, the rest once those are in and the page is idle:
   on a slow line the 30-odd files don't all share it at once. */
let clipsAsked = false;
export function preloadClips() {
  const all = [...VOICE_CLIPS.map((v) => `voice/${v}`), ...HORN_CLIPS.map((h) => `horns/${h}`), ...CROWD_CLIPS.cheer, ...CROWD_CLIPS.groan, KICKOFF_CLIP];
  if (!SOUNDS_FIRST_LIVE) return void all.forEach((p) => void loadClip(p));
  if (clipsAsked) return;
  clipsAsked = true;
  const first = [voiceClip('three'), voiceClip('two'), voiceClip('one'), voiceClip('go'), KICKOFF_CLIP, CROWD_CLIPS.cheer[0], CROWD_CLIPS.groan[0]].filter((p): p is string => !!p);
  const rest = () => all.forEach((p) => void loadClip(p));
  void Promise.allSettled(first.map(loadClip)).then(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(rest, { timeout: 2000 }) : setTimeout(rest, 300)));
}

/* the player's horn volume (Settings, Sound), on top of the main volume */
let hornLevel = 1;
const setHornVolume = (v: number) => {
  hornLevel = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
};
const hornVolume = () => (soundOff.horns ? 0 : hornLevel);
/* (dev: every horn the page asked to play, scripts/horn-mute-e2e.mjs) */
const hornAsks: string[] = [];
export const playHorn = (id: string, near: number) => {
  if (import.meta.env?.DEV) hornAsks.push(id);
  if (soundOff.horns || hornLevel <= 0) return;
  if (id && id !== 'off' && id !== 'none' && HORN_CLIPS.includes(id)) playClip(`horns/${id}`, 0.55 * near * hornLevel);
  else for (const m of STORE_HORN_MIX[id] ?? []) if (HORN_CLIPS.includes(m.clip)) playClip(`horns/${m.clip}`, 0.3 * near * hornLevel, m.rate, m.at);
};

const onIdle = (f: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 2000 }) : setTimeout(f, 200));
export function warmHorns(_ids: readonly (string | undefined)[], _mine = false) {}

function overtimeAlarm() {
  seq('sawtooth', [[440, 0, 0.14], [659, 0.15, 0.2], [440, 0.4, 0.14], [659, 0.55, 0.36, 698]], 0.7);
  seq('square', [[880, 0, 0.14], [1319, 0.15, 0.2], [880, 0.4, 0.14], [1319, 0.55, 0.36, 1397]], 0.16);
  seq('triangle', [[110, 0, 0.12], [110, 0.2, 0.12], [110, 0.4, 0.12], [110, 0.6, 0.3]], 0.5);
}
/* overtime has begun (Play.tsx, game/overtimeCue.ts): the announcer's "Overtime"; the alarm with the Voice off, as the go
   hit plays for "go", or if the clip won't load */
export function overtimeStart() {
  callOvertime({ voiceOn: !soundOff.announcer, clip: voiceClip('overtime'), ready: (p) => clips.get(p), load: loadClip, voice: playVoice, alarm: overtimeAlarm });
}

/* The announcer: numbers 1 to 10, go, timeover, gameover, youwin, youlose, tie, hurryup, overtime (game/voiceLines.ts:
   a line with no clip that says it stays silent) */
const NUM = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
/* (tests: the Voice's lines asked for, in order; scripts/announcer-e2e.mjs) */
const voiceLog: string[] = [];
export const announce = (what: string | number) => {
  if (soundOff.announcer) return;
  if (voiceLog.length < 200) voiceLog.push(String(what));
  const clip = voiceClip(typeof what === 'number' ? NUM[what] ?? '' : what);
  if (clip) playVoice(clip);
};
/* A line that mustn't land on a cap's jingle or the end hit ("one minute remaining"): after them if they end within
   `late` seconds, else dropped. */
let voiceBusyUntil = 0;
export function announceClear(what: string, late = 1.5) {
  if (soundOff.announcer || !voiceClip(what)) return;
  const wait = ctx ? voiceBusyUntil - ctx.currentTime : 0;
  if (wait <= 0.02) announce(what);
  else if (wait <= late) setTimeout(() => announce(what), wait * 1000);
}

const VOICE_LEVEL = 0.22;
const VOICE_CEIL = 0.95;
const voiceReady = new Map<AudioBuffer, AudioBuffer>();
function levelled(c: BaseAudioContext, buf: AudioBuffer) {
  let out = voiceReady.get(buf);
  if (out) return out;
  const raw = buf.getChannelData(0), n = raw.length, sr = buf.sampleRate;
  const win = Math.max(1, Math.round(sr * 0.06)), a = Math.exp((-2 * Math.PI * 150) / sr);
  /* the rumble under 100 Hz off first (twice a gentle highpass): small speakers don't play it, and on a deep voice it's
     most of the peak, which the limiter would otherwise take off the words */
  const d = new Float32Array(n);
  {
    const b = Math.exp((-2 * Math.PI * 100) / sr);
    let y1 = 0, p1 = 0, y2 = 0, p2 = 0;
    for (let i = 0; i < n; i++) {
      y1 = b * (y1 + raw[i] - p1);
      p1 = raw[i];
      y2 = b * (y2 + y1 - p2);
      p2 = y1;
      d[i] = y2;
    }
  }
  const hp = new Float32Array(n);
  let sum = 0, best = 0, y = 0, x0 = 0;
  for (let i = 0; i < n; i++) {
    y = a * (y + d[i] - x0);
    x0 = d[i];
    hp[i] = y;
    sum += y * y - (i >= win ? hp[i - win] * hp[i - win] : 0);
    if (i >= win - 1) best = Math.max(best, sum / win);
  }
  /* (at most 6 dB of limiting: a line with a big spike in it comes out a little quieter, not crushed) */
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  const kMax = peak > 1e-6 ? (2 * VOICE_CEIL) / peak : 1;
  let k = best > 1e-8 ? Math.min(kMax, VOICE_LEVEL / Math.sqrt(best)) : 1;
  /* the limiter: the gain each sample needs, ramped in over the look-ahead (backwards), let go over the release; the
     limiting takes some loudness off a peaky line, so it's levelled again on what comes out, a few rounds) */
  const ahead = Math.max(1, Math.round(sr * 0.005)), rel = 1 - Math.exp(-1 / (sr * 0.06));
  const g = new Float32Array(n);
  out = c.createBuffer(1, n, sr);
  const o = out.getChannelData(0);
  for (let round = 0; round < 8; round++) {
    let next = 1;
    for (let i = n - 1; i >= 0; i--) {
      const need = Math.min(1, VOICE_CEIL / (Math.abs(d[i] * k) + 1e-9));
      next = Math.min(need, next + 1 / ahead);
      g[i] = next;
    }
    let cur = 1;
    for (let i = 0; i < n; i++) {
      cur = g[i] < cur ? g[i] : Math.min(g[i], cur + (1 - cur) * rel);
      o[i] = d[i] * k * cur;
    }
    sum = 0;
    best = 0;
    y = 0;
    x0 = 0;
    for (let i = 0; i < n; i++) {
      y = a * (y + o[i] - x0);
      x0 = o[i];
      hp[i] = y;
      sum += y * y - (i >= win ? hp[i - win] * hp[i - win] : 0);
      if (i >= win - 1) best = Math.max(best, sum / win);
    }
    /* (within a quarter dB, or the last round: what's in `out` is what was measured) */
    const off = best > 1e-8 ? VOICE_LEVEL / Math.sqrt(best) : 1;
    if (Math.abs(off - 1) < 0.03 || round === 7 || k >= kMax) break;
    k = Math.min(kMax, k * off);
  }
  voiceReady.set(buf, out);
  return out;
}
function playVoice(path: string) {
  const c = ac();
  /* (the bus it was asked on, as playClip: a replay's, replayBus) */
  const out = master!;
  const go = (buf: AudioBuffer | null) => {
    if (!buf) return;
    const src = c.createBufferSource();
    src.buffer = levelled(c, buf);
    src.connect(out);
    src.start();
  };
  const ready = clips.get(path);
  if (ready !== undefined) go(ready);
  else void loadClip(path).then(go);
}

/* the announcer (game/announcerVoice.ts): how long until the jingle, the end hit or a line is done, in seconds; and
   its own line holding the others off until `until` on the audio clock */
export const voiceBusy = () => (ctx ? Math.max(0, voiceBusyUntil - ctx.currentTime) : 0);
export const holdVoice = (until: number) => void (voiceBusyUntil = Math.max(voiceBusyUntil, until));

const CROWD_CLIPS = { cheer: ['crowd/cheer'], groan: ['crowd/groan'] };
const CROWD_LEVEL = 0.6;
const KICKOFF_CLIP = 'crowd/kickoff', KICKOFF_DB = -5;
/* the kickoff cheer playing now, ducked KICKOFF_DUCK_DB for about 0.2 s under each hit (a pop, a clank, a bomb) so the
   hits stay readable through it */
let kickoffNow: { g: GainNode; level: number; until: number } | null = null;
const KICKOFF_DUCK_DB = -6;
function duckCrowd() {
  const k = kickoffNow, c = ctx;
  if (!k || !c || bakingCtx) return;
  const now = c.currentTime;
  if (now > k.until) return void (kickoffNow = null);
  k.g.gain.cancelScheduledValues(now);
  k.g.gain.setTargetAtTime(k.level * 10 ** (KICKOFF_DUCK_DB / 20), now, 0.01);
  k.g.gain.setTargetAtTime(k.level, now + 0.12, 0.08);
}
function crowdClip(kind: 'cheer' | 'groan', gain = 1, delay = 0): boolean {
  const path = CROWD_CLIPS[kind][0];
  if (!clips.get(path)) return false;
  playClip(path, CROWD_LEVEL * gain, 1, delay);
  return true;
}
/* ---------- rolling ----------
   A looping filtered noise whose loudness, brightness and rumble follow your speed. Ice is a thin, bright hiss;
   mud a low, damp drag. */
let roll: { gain: GainNode; filter: BiquadFilterNode; am: GainNode; lfo: OscillatorNode } | null = null;

function rollNodes() {
  if (roll) return roll;
  const c = ac();
  const len = c.sampleRate * 2;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    /* brown-ish noise: softer than white, like grit under a ball */
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    data[i] = last * 3.5;
  }
  const src = c.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 400;
  const am = c.createGain();
  am.gain.value = 1;
  const lfo = c.createOscillator();
  const lfoDepth = c.createGain();
  lfo.frequency.value = 8;
  lfoDepth.gain.value = 0.25;
  lfo.connect(lfoDepth).connect(am.gain);
  const gain = c.createGain();
  gain.gain.value = 0;
  src.connect(filter).connect(am).connect(gain).connect(master!);
  src.start();
  lfo.start();
  roll = { gain, filter, am, lfo };
  return roll;
}

/* (clientPerfLive.ts SOUND_EARLY) the rolling grit's nodes (a 2 s noise buffer filled in script), asked for once */
let rollAsked = false;
function rollSoon() {
  if (rollAsked) return;
  rollAsked = true;
  onIdle(() => void rollNodes());
}
/* (SOUND_EARLY) the audio context and the rolling grit, made in an idle moment as a game page opens, once the page has
   had a click or key (a context made before that starts suspended; the first sound's own click makes it then) */
export function soundEarly() {
  if (!SOUND_EARLY || ctx || typeof navigator === 'undefined') return;
  const ua = (navigator as { userActivation?: { hasBeenActive?: boolean } }).userActivation;
  if (!ua?.hasBeenActive) return;
  onIdle(() => {
    if (ctx) return;
    ac();
    rollSoon();
  });
}

/* others: `others` is how much rolling is going on around you (sum of nearby balls' speed share, by distance) */
let rollOthers: { gain: GainNode; filter: BiquadFilterNode } | null = null;
/* (tests) the grit's level as last set: yours (0 to 1) and the others' */
const rollLog = { k: 0, others: 0 };

/* contact: your ball touches something it can roll on (false: in the air on a gravity map, game/rollContact.ts); off it
   the grit fades out fast (a 25 ms time constant: about -30 dB by 90 ms) and comes back on landing. The slosh keeps
   going (swimming touches nothing). */
export function updateRolling(speed: number, floor: 'ice' | 'mud' | 'water' | null, alive: boolean, others = 0, contact = true) {
  if (!ctx) return;
  /* (SOUND_EARLY) the grit's nodes made in an idle moment, not in a game's first frame; silent until then */
  if (SOUND_EARLY && !roll) {
    rollSoon();
    rollLog.k = alive && contact && !soundOff.rolling ? Math.min(1, speed / 7) : 0;
    rollLog.others = others;
    return;
  }
  const r = rollNodes();
  const t = ctx.currentTime;
  const k = alive && contact && !soundOff.rolling ? Math.min(1, speed / 7) : 0;
  rollLog.k = k;
  rollLog.others = others;
  /* (wading, the grit is all but gone under the water; the slosh below takes over) */
  const base = floor === 'ice' ? 0.045 : floor === 'mud' ? 0.1 : floor === 'water' ? 0.015 : 0.085;
  updateSlosh(alive && floor === 'water' ? speed : 0);
  const grit = k * k * base * 1.8 + (k > 0.02 ? base * 0.2 : 0);
  /* (heard: the context stays awake, or wakes; silent, it may sleep: maybeSleep) */
  if (grit > 0.002 || others > 0.05) keepAwake();
  r.gain.gain.setTargetAtTime(grit, t, contact ? 0.05 : 0.025);
  if (!rollOthers) {
    /* a second, softer and duller voice from the same grit: the rest of the field rolling around you */
    const c = ctx;
    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = 0.83;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 500;
    const gain = c.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master!);
    src.start();
    rollOthers = { gain, filter };
  }
  const o = Math.min(1.5, others);
  rollOthers.gain.gain.setTargetAtTime(o * 0.05, t, 0.12);
  rollOthers.filter.frequency.setTargetAtTime(380 + o * 500, t, 0.15);
  const freq = floor === 'ice' ? 2200 + k * 3000 : floor === 'mud' ? 180 + k * 220 : 320 + k * 1100;
  r.filter.frequency.setTargetAtTime(freq, t, 0.08);
  r.lfo.frequency.setTargetAtTime(floor === 'ice' ? 0.5 : 3 + k * 16, t, 0.1);
}

/* A marble crossing a tile seam: a tiny, dry tick, louder and brighter the faster it goes. */
let lastSeam = 0;
export function seamTick(speed: number, floor: 'ice' | 'mud' | 'water' | null) {
  if (!ctx || floor === 'mud' || floor === 'water' || soundOff.rolling || soundOff.ticks) return;
  const c = ctx;
  const now = c.currentTime;
  if (now - lastSeam < 0.045) return;
  lastSeam = now;
  const k = Math.min(1, speed / 9);
  if (k < 0.15) return;
  const len = Math.floor(c.sampleRate * 0.004);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = (floor === 'ice' ? 3800 : 1900) + k * 900 + Math.random() * 300;
  bp.Q.value = 3;
  const g = c.createGain();
  g.gain.value = 0.12 * k;
  src.connect(bp).connect(g).connect(master!);
  src.start(now);
}

/* ---------- water (shared/water.ts) ----------
   A splash going in, bigger and lower the harder you hit it, and a soft slosh while you move fast through it. Both
   follow the Water sound switch. */
let slosh: { gain: GainNode; filter: BiquadFilterNode; lfo: OscillatorNode } | null = null;
function updateSlosh(speed: number) {
  if (!ctx) return;
  const k = soundOff.water ? 0 : Math.max(0, Math.min(1, (speed - 2) / 4));
  if (!slosh && k <= 0) return;
  if (k > 0.02) keepAwake();
  if (!slosh) {
    const c = ctx;
    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 600;
    filter.Q.value = 1.4;
    /* the slosh: the water's loudness rolls up and down a few times a second, like strokes */
    const am = c.createGain();
    am.gain.value = 0.55;
    const lfo = c.createOscillator();
    const depth = c.createGain();
    lfo.frequency.value = 2.6;
    depth.gain.value = 0.45;
    lfo.connect(depth).connect(am.gain);
    const gain = c.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(am).connect(gain).connect(master!);
    src.start();
    lfo.start();
    slosh = { gain, filter, lfo };
  }
  const t = ctx.currentTime;
  slosh.gain.gain.setTargetAtTime(k * 0.07, t, 0.12);
  slosh.filter.frequency.setTargetAtTime(480 + k * 520, t, 0.15);
  slosh.lfo.frequency.setTargetAtTime(2 + k * 2.2, t, 0.2);
}

let lastSplash = 0;
export const waterSfx = {
  /* strength 0 to 1 (water.ts splashStrength), near 0 to 1 (how close to the camera) */
  splash(strength: number, near = 1) {
    if (soundOff.water || near <= 0.02) return;
    const c = ac();
    const now = c.currentTime;
    /* a crowd all going in at once is one splash, not a roar */
    if (now - lastSplash < 0.06) return;
    lastSplash = now;
    const k = Math.max(0.15, Math.min(1, strength));
    const g = (0.06 + 0.16 * k) * near;
    /* the body of it: noise falling from bright to dull, longer for a big hit */
    noise(0.16 + 0.32 * k, g, 2600 + 1600 * k, 380, 'lowpass');
    /* a hollow plop under it, deeper the harder you hit */
    tone(260 - 110 * k, 0.12 + 0.12 * k, 'sine', g * 0.55, 0, 90);
    /* drops falling back: a few small bright blips just after */
    const drops = 1 + Math.round(k * 3);
    for (let i = 0; i < drops; i++) tone(900 + Math.random() * 900, 0.05, 'sine', g * 0.18, 0.08 + i * 0.05 + Math.random() * 0.04, 1500 + Math.random() * 700);
  },
};

/* ---------- crowd and alarms ---------- */

/* A crowd: many short noise bursts through a vowel-like filter, swelling then fading. */
function crowd(dur: number, gain: number, from: number, to: number, q = 3) {
  const c = ac();
  const t = c.currentTime;
  const len = Math.floor(c.sampleRate * dur);
  /* (SOUND_CACHE: from the pool, as the other noises; filling 1.6 s afresh cost 25 ms at 10x on every cap) */
  const buf = pooledNoise(c, `cr${len}`, len, (data) => {
    for (let i = 0; i < len; i++) {
      /* lumpy noise: lots of overlapping voices */
      const env = Math.sin((i / len) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env * (0.6 + 0.4 * Math.sin(i / 900 + Math.sin(i / 2300) * 3));
    }
  });
  const src = c.createBufferSource();
  src.buffer = buf;
  const f1 = c.createBiquadFilter();
  f1.type = 'bandpass';
  f1.Q.value = q;
  f1.frequency.setValueAtTime(from, t);
  f1.frequency.exponentialRampToValueAtTime(to, t + dur);
  const f2 = c.createBiquadFilter();
  f2.type = 'bandpass';
  f2.Q.value = q;
  f2.frequency.setValueAtTime(from * 2.4, t);
  f2.frequency.exponentialRampToValueAtTime(to * 2.4, t + dur);
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(f1).connect(g);
  src.connect(f2).connect(g);
  g.connect(master!);
  src.start(t);
}

/* Brass phrases for the scores: two detuned saws through a filter that opens as each note speaks (the "wah").
   `wobble` gives the last note a slow vibrato and a sag in pitch. */
function brass(notes: [number, number, number][], gain: number, open: [number, number], wobble: boolean) {
  const c = ac();
  const t0 = c.currentTime;
  notes.forEach(([f, at, dur], i) => {
    const t = t0 + at;
    const last = i === notes.length - 1;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 3;
    lp.frequency.setValueAtTime(open[0], t);
    lp.frequency.exponentialRampToValueAtTime(open[1], t + 0.07);
    lp.frequency.exponentialRampToValueAtTime(open[0] * 1.6, t + dur);
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + 0.03);
    env.gain.setTargetAtTime(0.0001, t + dur * 0.75, dur * 0.2);
    lp.connect(env).connect(master!);
    for (const det of [-7, 7]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      if (last && wobble) {
        const lfo = c.createOscillator();
        const depth = c.createGain();
        lfo.frequency.value = 6;
        depth.gain.setValueAtTime(0, t);
        depth.gain.linearRampToValueAtTime(7, t + 0.25);
        lfo.connect(depth).connect(o.frequency);
        lfo.start(t);
        lfo.stop(t + dur + 0.3);
        o.frequency.setValueAtTime(f, t);
        o.frequency.linearRampToValueAtTime(f * 0.94, t + dur);
      }
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.3);
    }
  });
}
/* We scored: a quick rising fanfare, bright and loud, ending on a held high note. */
function ourCapture() {
  brass([[523, 0, 0.13], [659, 0.12, 0.13], [784, 0.24, 0.13], [1047, 0.36, 0.7]], 0.24, [700, 3200], false);
  [1568, 2093].forEach((f, i) => tone(f, 0.25, 'triangle', 0.06, 0.36 + i * 0.08));
}
/* The other team scored: four falling notes, the last long and wobbling ("wah wah wah waaah"), as loud as ours. */
function enemyCapture() {
  brass([[294, 0, 0.26], [277, 0.3, 0.26], [262, 0.6, 0.26], [247, 0.9, 0.9]], 0.3, [300, 1600], true);
}

export const crowdSfx = {
  /* the other team took our flag: two short, low, muted brass notes falling a fourth ("uh-oh"). Filtered and soft
     at the front so it warns without grating. */
  siren: () => {
    const c = ac();
    const t0 = c.currentTime;
    for (const [f, at, dur] of [[311, 0, 0.17], [233, 0.19, 0.3]] as const) {
      const t = t0 + at;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 2;
      /* a brass "wah": the filter opens as the note speaks, then closes */
      lp.frequency.setValueAtTime(350, t);
      lp.frequency.exponentialRampToValueAtTime(1400, t + 0.05);
      lp.frequency.exponentialRampToValueAtTime(600, t + dur);
      const env = c.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.16, t + 0.025);
      env.gain.setTargetAtTime(0.0001, t + dur * 0.6, dur * 0.25);
      lp.connect(env).connect(master!);
      for (const det of [-6, 6]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.25);
      }
    }
  },
  /* they scored: a real crowd groan (the synthesized one until it's loaded) */
  aww: () => {
    if (!crowdClip('groan')) crowd(1.3, 0.55, 700, 280, 4);
  },
  /* we scored: a real crowd cheer */
  cheer: () => {
    if (!crowdClip('cheer')) crowd(1.6, 0.6, 900, 1300, 2.5);
    [784, 988, 1175].forEach((f, i) => tone(f, 0.18, 'triangle', 0.08, 0.05 + i * 0.07));
  },
  /* watching: a cap or a win for either side gets the crowd's cheer alone, a little softer, without our chime */
  neutral: () => {
    if (!crowdClip('cheer', 0.8)) crowd(1.6, 0.5, 900, 1300, 2.5);
  },
  win: () => {
    brass([[392, 0, 0.12], [523, 0.12, 0.12], [659, 0.24, 0.12], [784, 0.36, 0.2], [659, 0.6, 0.1], [784, 0.72, 0.1], [1047, 0.84, 1.1]], 0.22, [800, 3600], false);
    [1319, 1568].forEach((f) => tone(f, 1.0, 'triangle', 0.05, 0.86));
    [2093, 2637, 3136].forEach((f, i) => tone(f, 0.2, 'sine', 0.04, 0.9 + i * 0.09));
    if (!crowdClip('cheer', 1.1, END_CROWD_AT.win)) setTimeout(() => crowd(2.6, 0.55, 900, 1400, 2.5), END_CROWD_AT.win * 1000);
  },
  /* the game is over and we lost: a slow minor line falling to its root (G, F, E flat, C, the last held and wobbling),
     then the crowd's "awww" on it; not the other team's cap (four falling semitones) */
  lose: () => {
    brass([[392, 0, 0.24], [349, 0.26, 0.24], [311, 0.52, 0.24], [262, 0.78, 1.0]], 0.24, [300, 1500], true);
    if (!crowdClip('groan', 1, END_CROWD_AT.lose)) setTimeout(() => crowd(2.2, 0.5, 750, 260, 4), END_CROWD_AT.lose * 1000);
  },
  /* watching a game someone won: one held major chord that neither rises nor falls, then a softer plain cheer */
  endNeutral: () => {
    brass([[523, 0, 0.9]], 0.16, [900, 2400], false);
    brass([[659, 0, 0.9]], 0.12, [900, 2400], false);
    brass([[784, 0, 0.9]], 0.12, [900, 2400], false);
    if (!crowdClip('cheer', 0.7, END_CROWD_AT.neutral)) setTimeout(() => crowd(1.6, 0.4, 900, 1300, 2.5), END_CROWD_AT.neutral * 1000);
  },
  /* game on: the crowd swells (the go itself is sfx.go or the voice, game/startCue.ts) */
  kickoff: () => {
    const c = ac(), buf = clips.get(KICKOFF_CLIP);
    if (!buf) return void loadClip(KICKOFF_CLIP);
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = buf;
    g.gain.value = CROWD_LEVEL * 10 ** (KICKOFF_DB / 20);
    src.connect(g).connect(master!);
    const t = c.currentTime + 0.12;
    src.start(t);
    kickoffNow = { g, level: g.gain.value, until: t + buf.duration };
  },
};

/* A sharp pop: a bright click, a fast pitch snap and a short low thump, all starting within a couple of ms. */
/* A balloon popping: a sharp crack, a loud burst of air that's mostly low-mid (150 to 600 Hz) held for about a tenth of
 a second, a low thump under it, then a short rubbery flutter as the skin flaps apart. Shaped after the genre's classic pop (loud for ~100 ms, mostly 150 to 600 Hz), not copied. */
const POP_LEVEL = 0.53;
function popSound(near: number) {
  near *= POP_LEVEL;
  if (SOUND_BAKE && playBaked('pop', near)) return;
  popSynth(near);
}
function popSynth(near: number) {
  const c = ac();
  const t = c.currentTime;
  const sr = c.sampleRate;
  const burst = (dur: number, shape: (u: number) => number, tag: string) => {
    const len = Math.floor(sr * dur);
    const buf = pooledNoise(c, `p${tag}${len}`, len, (d) => {
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * shape(i / sr);
    });
    const src = c.createBufferSource();
    src.buffer = buf;
    return src;
  };
  /* crack: a few milliseconds of everything */
  const crack = burst(0.012, (s) => Math.pow(1 - s / 0.012, 2), 'crack');
  const ck = c.createBiquadFilter();
  ck.type = 'highpass';
  ck.frequency.value = 900;
  const cg = c.createGain();
  cg.gain.value = 0.32 * near;
  crack.connect(ck).connect(cg).connect(master!);
  crack.start(t);
  /* the burst of air: full for ~90 ms, then falls away */
  const body = burst(0.36, (s) => (s < 0.1 ? 1 : Math.max(Math.exp(-(s - 0.1) / 0.035), 0.16 * Math.exp(-(s - 0.1) / 0.11))), 'body');
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.1;
  bp.frequency.setValueAtTime(380, t);
  bp.frequency.exponentialRampToValueAtTime(240, t + 0.25);
  const air = c.createBiquadFilter();
  air.type = 'peaking';
  air.frequency.value = 2000;
  air.Q.value = 1.2;
  air.gain.value = 3;
  /* rubber flutter in the tail */
  const flap = c.createGain();
  flap.gain.value = 1;
  const lfo = c.createOscillator();
  const depth = c.createGain();
  lfo.frequency.setValueAtTime(38, t);
  lfo.frequency.linearRampToValueAtTime(22, t + 0.3);
  depth.gain.setValueAtTime(0, t);
  depth.gain.setValueAtTime(0, t + 0.08);
  depth.gain.linearRampToValueAtTime(0.6, t + 0.14);
  lfo.connect(depth).connect(flap.gain);
  const bg = c.createGain();
  bg.gain.value = 1.85 * near;
  body.connect(bp).connect(air).connect(flap).connect(bg).connect(master!);
  body.start(t);
  lfo.start(t);
  lfo.stop(t + 0.36);
  /* thump */
  const o = c.createOscillator();
  const og = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(230, t);
  o.frequency.exponentialRampToValueAtTime(70, t + 0.1);
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(0.3 * near, t + 0.004);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
  o.connect(og).connect(master!);
  o.start(t);
  o.stop(t + 0.15);
}

/* (shared/clientPerfLive.ts SOUND_WARM) the common sounds played once into a muted sink when a game starts, so their
   noise buffers (pooledNoise) exist before the first pop or bomb of the game; nothing is heard. Once per page. A few at
   a time, each batch in an idle moment of its own (perf #3: all at once was a 70 ms task at CPU 4x in the game's first
   second), then the bakes. */
let warmed = false;
export function warmSounds() {
  if (warmed || !SOUND_WARM || !SOUND_CACHE) return;
  warmed = true;
  const jobs: (() => void)[][] = [
    [() => popSound(1), () => sfx.bomb(1), () => sfx.boost(1), () => sfx.grab()],
    /* (SPLIT's noise is the grab's length: this fills the pool's second one) */
    [() => splitSound(true), () => sfx.enemyGrab(), () => sfx.ret(true), () => sfx.freeze(1), () => sfx.shock(1)],
    [() => sfx.multiKill(2, true), () => clank(0.5, 1), () => clank(0.5, 1, true), () => boing(0.5, 1), () => metalClank(0.5, 1), () => heavyThud(0.5, 1)],
    [() => crowdSfx.cheer(), () => crowdSfx.aww()],
    [() => undefined],
  ];
  const step = () => {
    const batch = jobs.shift();
    if (!batch) return void bakeAll();
    try {
      const c = ac();
      const real = master!;
      const sink = c.createGain();
      sink.gain.value = 0;
      master = sink;
      try {
        for (const f of batch) f();
      } finally {
        master = real;
      }
    } catch {
      /* no audio here (an old browser, a test): the sounds make their buffers when they play */
      jobs.length = 0;
    }
    onIdle(step);
  };
  step();
}

/* the crowd (cheers, groans, the uh-oh) can be switched off as a group */
for (const k of Object.keys(crowdSfx) as (keyof typeof crowdSfx)[]) {
  const f = crowdSfx[k] as (...a: unknown[]) => unknown;
  (crowdSfx as Record<string, unknown>)[k] = (...a: unknown[]) => (soundOff.crowd ? undefined : f(...a));
}

/* (SOUND_BAKE) the synths as written, for baking and as the fallback while a bake is still rendering */
const RAW_SFX = { bomb: sfx.bomb, boost: sfx.boost, grab: sfx.grab, enemyGrab: sfx.enemyGrab, ret: sfx.ret, freeze: sfx.freeze, shock: sfx.shock, slowmo: sfx.slowmo, ready: readySynth, go: goSynth, endHit: endHitSynth };
/* the sounds switched off by kind that have no guard of their own (the rest check soundOff where they play) */
const SFX_KIND: Partial<Record<keyof typeof sfx, keyof typeof soundOff>> = {
  boost: 'boosts', bomb: 'bombs', pop: 'pops', launch: 'jumps', land: 'jumps', cannon: 'boosts', cannonIn: 'boosts', freeze: 'bombs', shock: 'bombs', slowmo: 'bombs', blink: 'powerups', shatter: 'bombs', powerup: 'powerups', powerDown: 'powerups', chat: 'chat',
  grab: 'flags', enemyGrab: 'flags', capture: 'flags', ret: 'flags', raptorBoat: 'flags',
};
for (const [k, kind] of Object.entries(SFX_KIND) as [keyof typeof sfx, keyof typeof soundOff][]) {
  const f = sfx[k] as (...a: unknown[]) => unknown;
  (sfx as Record<string, unknown>)[k] = (...a: unknown[]) => (soundOff[kind] ? undefined : f(...a));
}

/* ---------- baked sounds (shared/clientPerfLive.ts SOUND_BAKE) ----------
   A one-shot whose only parameter is how near it is scales linearly with that, so it's rendered once at full volume by
   the synth itself on an OfflineAudioContext (the same code, the same nodes) and played back as one buffer source and
   a gain. Until its bake has rendered (a few ms each, right after the game starts), the synth plays as before. */
const baked = new Map<string, AudioBuffer>();
function playBaked(key: string, gain: number): boolean {
  const buf = baked.get(key);
  if (!buf || bakingCtx) return false;
  const c = ac();
  const src = c.createBufferSource();
  src.buffer = buf;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master!);
  src.start();
  return true;
}
async function bakeOne(key: string, dur: number, build: () => void) {
  if (baked.has(key)) return;
  const live = ac();
  const off = new OfflineAudioContext(1, Math.ceil(live.sampleRate * dur), live.sampleRate);
  const realMaster = master;
  bakingCtx = off;
  master = off.createGain();
  master.connect(off.destination);
  try {
    build();
  } finally {
    bakingCtx = null;
    master = realMaster;
  }
  baked.set(key, await off.startRendering());
}
let bakedAll = false;
async function bakeAll() {
  if (bakedAll || !SOUND_BAKE || typeof OfflineAudioContext === 'undefined') return;
  bakedAll = true;
  const list: [string, number, () => void][] = [
    ['pop', 0.6, () => popSynth(1)],
    ['bomb', 1.1, () => RAW_SFX.bomb(1)],
    ['boost', 0.5, () => RAW_SFX.boost(1)],
    ['grab', 0.45, () => RAW_SFX.grab()],
    ['enemyGrab', 0.45, () => RAW_SFX.enemyGrab()],
    ['ret1', 0.35, () => RAW_SFX.ret(true)],
    ['ret0', 0.4, () => RAW_SFX.ret(false)],
    ['freeze', 0.5, () => RAW_SFX.freeze(1)],
    ['shock', 0.45, () => RAW_SFX.shock(1)],
    ['slowmo', 1.2, () => RAW_SFX.slowmo(1)],
    ['ready', 0.75, () => RAW_SFX.ready()],
    ['go', 0.4, () => RAW_SFX.go()],
    ['endHit', 0.65, () => RAW_SFX.endHit()],
  ];
  for (const [key, dur, build] of list) {
    try {
      await bakeOne(key, dur, build);
    } catch {
      /* (no offline audio here: the synth keeps playing live) */
    }
  }
}
/* the baked play in front of each guarded synth (the guard stays: a kind switched off plays nothing) */
{
  const front = <A extends unknown[]>(k: keyof typeof RAW_SFX, kind: keyof typeof soundOff, key: (...a: A) => string, gain: (...a: A) => number) => {
    const raw = RAW_SFX[k] as unknown as (...a: A) => void;
    (sfx as Record<string, unknown>)[k] = (...a: A) => {
      if (soundOff[kind]) return;
      if (SOUND_BAKE && playBaked(key(...a), gain(...a))) return;
      raw(...a);
    };
  };
  front<[number]>('bomb', 'bombs', () => 'bomb', (near) => near);
  front<[number]>('boost', 'boosts', () => 'boost', (near) => near);
  front<[]>('grab', 'flags', () => 'grab', () => 1);
  front<[]>('enemyGrab', 'flags', () => 'enemyGrab', () => 1);
  front<[boolean?]>('ret', 'flags', (good = true) => (good ? 'ret1' : 'ret0'), () => 1);
  front<[number]>('freeze', 'bombs', () => 'freeze', (near) => near);
  front<[number]>('shock', 'bombs', () => 'shock', (near) => near);
  front<[number]>('slowmo', 'bombs', () => 'slowmo', (near) => near);
  /* (the start and end sounds: under no switch, as the buzzer before them) */
  for (const k of ['ready', 'go', 'endHit'] as const) {
    const raw = RAW_SFX[k];
    (sfx as Record<string, unknown>)[k] = () => {
      if (k === 'endHit') endHitNow();
      if (SOUND_BAKE && playBaked(k, 1)) return;
      raw();
    };
  }
  /* (the crowd's cheer and groan are recordings now, CROWD_CLIPS: already buffers, nothing to bake) */
}

const SAME = { ms: 30, lift: 10 ** (2.5 / 20) };
const sameNow = new Map<string, { at: number; bus: GainNode; near0: number; nearMax: number; n: number }>();
let mainMaster: GainNode | null = null;
const sameLift = (n: number) => 1 + (SAME.lift - 1) * (1 - 1 / Math.max(1, n));
function oneAtOnce(key: string, near: number, play: (near: number) => void) {
  /* (baking, the warm-up's muted sink, a silent one: as it was) */
  if (bakingCtx || !(near > 0)) return play(near);
  duckCrowd();
  const c = ac();
  /* (a site sound, siteSound: as it was, and never taken for the game's master) */
  if (master === siteBus) return play(near);
  /* (the replay viewer's bus, replayBus: as the game's) */
  const onReplay = !!master && replayBuses.has(master);
  if (!mainMaster && !onReplay) mainMaster = master;
  if (master !== mainMaster && !onReplay) return play(near);
  const now = c.currentTime, e = sameNow.get(key);
  /* (a pad's whoosh doesn't start over a pop of yours: popFirst) */
  if (key === 'boost' && now < popOwns) return;
  if (e && now - e.at < SAME.ms / 1000) {
    e.n++;
    e.nearMax = Math.max(e.nearMax, near);
    e.bus.gain.setTargetAtTime((e.nearMax / e.near0) * sameLift(e.n), now, 0.002);
    return;
  }
  const bus = c.createGain();
  bus.connect(master!);
  const real = master;
  master = bus;
  try {
    play(near);
  } finally {
    master = real;
  }
  sameNow.set(key, { at: now, bus, near0: near, nearMax: near, n: 1 });
  if (key === 'boost') {
    for (let i = whooshes.length - 1; i >= 0; i--) if (now - whooshes[i].at >= WHOOSH || now < whooshes[i].at) whooshes.splice(i, 1);
    whooshes.push({ at: now, bus });
    /* (just after a gate switched near you: it starts stepped down, whooshDuck) */
    if (now < duckUntil) bus.gain.value = WHOOSH_DUCK;
  }
}
for (const k of ['pop', 'bomb', 'boost', 'freeze', 'shock', 'slowmo', 'kick', 'land', 'portal', 'shatter', 'blink', 'resetPop'] as const) {
  const f = sfx[k] as (near?: number, ...rest: unknown[]) => void;
  (sfx as Record<string, unknown>)[k] = (near = 1, ...rest: unknown[]) => oneAtOnce(k, near, (n) => f(n, ...rest));
}
/* A flag grab, ours or theirs, steps a pad's whoosh down under it (whooshDuck), as a gate switching does: "they have
   it" is mid-range square and triangle notes at about two thirds of a whoosh beside you.
   Not while flag sounds are off. */
for (const k of ['grab', 'enemyGrab'] as const) {
  const f = sfx[k];
  sfx[k] = () => {
    if (!soundOff.flags) whooshDuck();
    f();
  };
}
export function ourFlagTaken() {
  if (soundOff.crowd) {
    sfx.enemyGrab();
    return;
  }
  whooshDuck();
  crowdSfx.siren();
}
/* a pop of yours takes its moment from the clanks (popFirst), a second one on the same tick too; not while pops are off */
{
  const f = sfx.pop;
  sfx.pop = (near = 1, style?: string, mine?: boolean) => {
    if (mine && !soundOff.pops) popFirst();
    f(near, style);
  };
}

/* Team mechanics (shared/teamMech.ts): a Grapple's hook catching, a sling, a bodyguard taking the hit, and the shuffle
   storm (its warning climbs over the 2 s before) */
export const teamSfx = {
  hook: (near = 1) => {
    if (soundOff.powerups) return;
    noise(0.08, 0.22 * near, 1800, 600, 'bandpass');
    tone(320, 0.07, 'square', 0.06 * near, 0, 180);
  },
  sling: (near = 1) => {
    if (soundOff.boosts) return;
    noise(0.36, 0.3 * near, 300, 3200, 'bandpass');
    tone(260, 0.3, 'sine', 0.12 * near, 0, 720);
  },
  guard: (near = 1) => {
    if (soundOff.pops) return;
    tone(880, 0.25, 'triangle', 0.16 * near, 0, 440);
    tone(1320, 0.2, 'sine', 0.08 * near, 0.03);
  },
  shuffleWarn: () => [392, 523, 659, 784].forEach((f, i) => tone(f, 0.3, 'triangle', 0.13, i * 0.45)),
  shuffle: () => {
    noise(0.5, 0.25, 4000, 300, 'bandpass');
    tone(784, 0.4, 'sine', 0.12, 0, 196);
  },
};

/* ---------- the hazards pack (shared/traps.ts; trapSound.ts decides when) ---------- */

/* the laser hum and the saws' whirr: two quiet voices that swell as a live beam or a blade comes near you */
let hum: { laser: GainNode; saw: GainNode; sawFilter: BiquadFilterNode } | null = null;
function humNodes() {
  if (hum) return hum;
  const c = ac();
  /* the hum: a low buzz (two detuned saws through a lowpass, with a slow wobble) */
  const laser = c.createGain();
  laser.gain.value = 0;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 520;
  for (const f of [118, 119.6]) {
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    o.connect(lp);
    o.start();
  }
  lp.connect(laser).connect(master!);
  /* the whirr: noise through a narrow band that rises and falls with the teeth */
  const len = c.sampleRate;
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const sawFilter = c.createBiquadFilter();
  sawFilter.type = 'bandpass';
  sawFilter.frequency.value = 2400;
  sawFilter.Q.value = 6;
  const am = c.createGain();
  am.gain.value = 0.7;
  const lfo = c.createOscillator();
  lfo.frequency.value = 22;
  const depth = c.createGain();
  depth.gain.value = 0.3;
  lfo.connect(depth).connect(am.gain);
  const saw = c.createGain();
  saw.gain.value = 0;
  src.connect(sawFilter).connect(am).connect(saw).connect(master!);
  src.start();
  lfo.start();
  return (hum = { laser, saw, sawFilter });
}
export const hazardSfx = {
  /* how near (0 to 1) the closest live beam and the closest blade are; 0 and 0 hushes both */
  hum(laser: number, saw: number) {
    if (!ctx && laser <= 0 && saw <= 0) return;
    const h = humNodes(), t = ctx!.currentTime;
    const off = soundOff.hazards;
    h.laser.gain.setTargetAtTime(off ? 0 : laser * laser * 0.05, t, 0.08);
    h.saw.gain.setTargetAtTime(off ? 0 : saw * saw * 0.07, t, 0.08);
    h.sawFilter.frequency.setTargetAtTime(2000 + saw * 1400, t, 0.1);
  },
  /* a laser coming on: a short falling zap */
  zap(near: number) {
    if (soundOff.hazards || near <= 0.02) return;
    tone(1800, 0.12, 'sawtooth', 0.05 * near, 0, 300);
    noise(0.08, 0.06 * near, 5000, 1500, 'bandpass');
  },
  /* a spike trap's spikes peeking: a light metal clink */
  clink(near: number) {
    if (soundOff.hazards || near <= 0.02) return;
    tone(2600, 0.06, 'triangle', 0.07 * near);
    tone(3900, 0.04, 'sine', 0.035 * near, 0.015);
  },
  /* and shooting up: a sharp schink */
  spikes(near: number) {
    if (soundOff.hazards || near <= 0.02) return;
    noise(0.1, 0.16 * near, 6000, 2200, 'highpass');
    tone(1500, 0.09, 'square', 0.04 * near, 0, 2600);
  },
  /* a crusher hitting home: a low thud with a metal edge */
  slam(near: number) {
    if (soundOff.hazards || near <= 0.02) return;
    tone(90, 0.22, 'sine', 0.3 * near, 0, 45);
    noise(0.14, 0.18 * near, 900, 120, 'lowpass');
    tone(420, 0.07, 'square', 0.03 * near);
  },
  /* a floor cracking under a ball, then breaking away */
  crack(near: number) {
    if (soundOff.hazards || near <= 0.02) return;
    noise(0.07, 0.14 * near, 3200, 900, 'bandpass');
    noise(0.05, 0.1 * near, 2400, 700, 'bandpass');
  },
  crumble(near: number) {
    if (soundOff.hazards || near <= 0.02) return;
    noise(0.45, 0.22 * near, 1400, 160, 'lowpass');
    for (let i = 0; i < 4; i++) tone(180 + Math.random() * 220, 0.06, 'triangle', 0.05 * near, 0.05 + i * 0.07);
  },
  /* a floor growing back: a soft rising shimmer */
  regrow(near: number) {
    if (soundOff.hazards || near <= 0.02) return;
    [880, 1175, 1568].forEach((f, i) => tone(f, 0.14, 'sine', 0.035 * near, i * 0.05));
  },
};

/* Glass panes (shared/contraptions.ts glass, client/game/ctFx.ts): a hard knock cracking one, a pane shattering (a bright
   burst, then shards tinkling down) and one growing back. Under "hits", like the other walls' sounds; as loud as a
   crusher's slam at most. */
export const glassSfx = {
  crack(near: number) {
    if (soundOff.hits || near <= 0.02) return;
    noise(0.05, 0.12 * near, 5200, 2600, 'bandpass');
    tone(3100, 0.04, 'triangle', 0.03 * near);
  },
  shatter(near: number) {
    if (soundOff.hits || near <= 0.02) return;
    noise(0.28, 0.2 * near, 9000, 2400, 'highpass');
    noise(0.12, 0.1 * near, 3000, 900, 'bandpass');
    for (let i = 0; i < 7; i++) tone(2200 + Math.random() * 3800, 0.05 + Math.random() * 0.08, 'sine', (0.035 + Math.random() * 0.03) * near, 0.03 + i * 0.035 + Math.random() * 0.03);
  },
  regrow(near: number) {
    if (soundOff.hits || near <= 0.02) return;
    [1320, 1760, 2349].forEach((f, i) => tone(f, 0.12, 'sine', 0.025 * near, i * 0.04));
  },
};

/* Stretchy walls (shared/stretch.ts, stretchArt.ts): an elastic band let go (a twang, deeper and longer the harder it was
   stretched) and a sticky wall's last strands snapping as you pull free. Under "hits", like the walls' own sounds. */
let lastTwang = -1;
export const stretchSfx = {
  /* strength 0 to 1: how hard the band was stretched; near 0 to 1 */
  twang(strength: number, near: number) {
    if (soundOff.hits) return;
    const k = Math.max(0.15, Math.min(1, strength));
    const vol = 0.2 * k * near;
    if (vol < 0.01) return;
    const c = ac();
    const now = c.currentTime;
    if (now - lastTwang < 0.05) return;
    lastTwang = now;
    const dur = 0.25 + k * 0.35;
    const f0 = 150 + (1 - k) * 90 + Math.random() * 12;
    /* a plucked string: a bright attack that settles to its note and wobbles as it dies */
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0 * 1.5, now);
    o.frequency.exponentialRampToValueAtTime(f0, now + 0.04);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.94, now + dur);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400 + k * 1600, now);
    lp.frequency.exponentialRampToValueAtTime(380, now + dur);
    const lfo = c.createOscillator();
    const depth = c.createGain();
    lfo.frequency.value = 11 + k * 5;
    depth.gain.setValueAtTime(f0 * 0.05, now);
    depth.gain.exponentialRampToValueAtTime(0.3, now + dur);
    lfo.connect(depth).connect(o.frequency);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(vol, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(lp).connect(g).connect(master!);
    o.start(now);
    lfo.start(now);
    o.stop(now + dur + 0.02);
    lfo.stop(now + dur + 0.02);
    /* the thwack of the rubber leaving the ball */
    tone(95, 0.05, 'sine', 0.12 * k * near, 0, 60);
  },
  /* strength 0 to 1: how fast you came off */
  snap(strength: number, near: number) {
    if (soundOff.hits) return;
    const k = Math.max(0.3, Math.min(1, strength));
    if (0.12 * k * near < 0.01) return;
    /* a sticky pop: a short wet click and a tiny rising squeak */
    noise(0.045, 0.16 * k * near, 3800, 900, 'bandpass');
    tone(520, 0.07, 'triangle', 0.06 * k * near, 0.005, 1100);
  },
};

/* The gravity powerups' sounds (constants.ts GRAV_PU), under the Jumps switch: an air jump (a bright little chirp, a
   step higher than a jump), a wall kick (a woody tap and a lift), a jet burst (a short rushing whoosh), a Ground Pound
   landing (a deep thud with a crack). near: 0 to 1, how close (1 for your own ball). */
export const gravPuSfx = {
  air(near: number) {
    if (soundOff.jumps || near <= 0.02) return;
    tone(620, 0.12, 'triangle', 0.12 * near, 0, 1240);
    tone(930, 0.08, 'sine', 0.05 * near, 0.03, 1500);
  },
  wall(near: number) {
    if (soundOff.jumps || near <= 0.02) return;
    noise(0.05, 0.12 * near, 2400, 900, 'bandpass');
    tone(330, 0.14, 'triangle', 0.1 * near, 0.01, 700);
  },
  jet(near: number) {
    if (soundOff.jumps || near <= 0.02) return;
    noise(0.28, 0.16 * near, 600, 3200, 'bandpass');
    tone(140, 0.22, 'sawtooth', 0.04 * near, 0, 280);
  },
  pound(near: number) {
    if (soundOff.jumps || near <= 0.02) return;
    tone(70, 0.3, 'sine', 0.34 * near, 0, 38);
    noise(0.18, 0.22 * near, 1200, 150, 'lowpass');
    noise(0.06, 0.08 * near, 5000, 2500, 'highpass');
  },
};

{
  let vol = NaN, site = NaN, horn = NaN, off = '';
  const apply = () => {
    const st = getSettings();
    if (st.volume !== vol) setVolume((vol = st.volume));
    if ((st.siteVolume ?? st.volume) !== site) setSiteVolume((site = st.siteVolume ?? st.volume));
    if ((st.hornVolume ?? 1) !== horn) setHornVolume((horn = st.hornVolume ?? 1));
    if (soundOffKey(st) !== off) {
      off = soundOffKey(st);
      setSoundOff(soundOffFrom(st));
    }
  };
  apply();
  onSettings(apply);
}

/* dev only: the sounds as this page plays them, for scripts/clank-e2e.mjs (its spies wrap these same objects; audioOut
   gives the context and master it taps) */
if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __tbSound?: unknown }).__tbSound = { sfx, crowdSfx, audioOut, CLANK_LEVEL, hitLog, rollLog, sleepLog, hornAsks, quietFor: () => performance.now() - lastUse };
