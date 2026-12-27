import { audioOut, soundOff } from './sound';
import { SFX_MORE_LIVE } from './sfxMoreLive';
import { getSettings, onSettings } from '../lib/settings';

type Off = keyof typeof soundOff;
type Bus = 'map' | 'game';

let forced = false;
/* (tests) play everything with the switch off */
const forceSfxMore = (v: boolean) => void (forced = v);
export const sfxMoreOn = () => SFX_MORE_LIVE || forced;

/* Settings > Sound > Map sounds, 0 to 1 */
let mapVol = 1;
function setMapVolume(v: number) {
  mapVol = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
  if (B) B.map.gain.value = mapVol * MAP_TRIM;
}
/* the map bus sits a little under the game's own sounds */
const MAP_TRIM = 1;

interface Buses { c: AudioContext; map: GainNode; game: GainNode; noise: AudioBuffer }
let B: Buses | null = null;
function bus(): Buses {
  const { c, out } = audioOut();
  if (!B || B.c !== c) {
    const map = c.createGain();
    map.gain.value = mapVol * MAP_TRIM;
    map.connect(out);
    const game = c.createGain();
    game.gain.value = 1;
    game.connect(out);
    /* one shared stretch of white noise, read from a random spot each time */
    const len = Math.floor(c.sampleRate * 3);
    const noise = c.createBuffer(1, len, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    B = { c, map, game, noise };
  }
  return B;
}

/* ---------- where things are ---------- */
const L = { x: 0, y: 0 };
export function setListener(x: number, y: number) {
  L.x = x;
  L.y = y;
}
/* loudness 0 to 1 (silent past `reach` tiles, a gentle curve in) and pan -0.7 to 0.7 by x */
export function where(x: number, y: number, reach = 20): { g: number; pan: number } {
  return whereFrom(x, y, L.x, L.y, reach);
}
/* where(), heard from (lx, ly) */
function whereFrom(x: number, y: number, lx: number, ly: number, reach = 20): { g: number; pan: number } {
  const d = Math.hypot(x - lx, y - ly);
  const k = Math.max(0, 1 - d / reach);
  return { g: k * k * (3 - 2 * k), pan: Math.max(-1, Math.min(1, (x - lx) / 12)) * 0.7 };
}
/* (clientPerfLive.ts GC_PAGE) where's answer, into `out` */
export function whereTo(out: { g: number; pan: number }, x: number, y: number, reach = 20): { g: number; pan: number } {
  const d = Math.hypot(x - L.x, y - L.y);
  const k = Math.max(0, 1 - d / reach);
  out.g = k * k * (3 - 2 * k);
  out.pan = Math.max(-1, Math.min(1, (x - L.x) / 12)) * 0.7;
  return out;
}

/* ---------- what played (tests and the e2e read it) ---------- */
const sfxLog = { n: {} as Record<string, number>, loops: {} as Record<string, number>, dropped: 0 };
const note = (name: string) => void (sfxLog.n[name] = (sfxLog.n[name] ?? 0) + 1);

/* ---------- rate limits ---------- */
const lastAt = new Map<string, number>();
function gate(key: string, gap: number, now: number) {
  const t = lastAt.get(key);
  if (t !== undefined && now - t < gap && now >= t) return false;
  lastAt.set(key, now);
  return true;
}
/* at most this many one-shots start in any 0.1 s */
const BUDGET = 10;
let win = { t: -1, n: 0 };
function budget(now: number) {
  if (now - win.t >= 0.1 || now < win.t) win = { t: now, n: 0 };
  if (win.n >= BUDGET) {
    sfxLog.dropped++;
    return false;
  }
  win.n++;
  return true;
}

/* ---------- building blocks ---------- */
interface V { c: AudioContext; t: number; out: AudioNode }
function voice(name: string, k: number, pan: number, b: Bus, gap: number, off?: Off, key = name): V | null {
  if (!sfxMoreOn() || (off && soundOff[off]) || !(k > 0.02)) return null;
  if (b === 'map' && mapVol <= 0) return null;
  const S = bus();
  const now = S.c.currentTime;
  if (!gate(key, gap, now) || !budget(now)) return null;
  note(name);
  const g = S.c.createGain();
  g.gain.value = Math.min(1, k);
  const p = S.c.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan || 0));
  g.connect(p).connect(b === 'map' ? S.map : S.game);
  return { c: S.c, t: now, out: g };
}
function env(v: V, g: GainNode, t: number, peak: number, attack: number, dur: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.001, attack));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  g.connect(v.out);
}
/* an oscillator sliding f0 to f1, optionally through a filter */
function osc(v: V, type: OscillatorType, f0: number, dur: number, gain: number, at = 0, f1?: number, attack = 0.005, filter?: [BiquadFilterType, number, number?]) {
  const t = v.t + at;
  const o = v.c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = v.c.createGain();
  if (filter) {
    const f = v.c.createBiquadFilter();
    f.type = filter[0];
    f.frequency.value = filter[1];
    f.Q.value = filter[2] ?? 0.8;
    o.connect(f).connect(g);
  } else o.connect(g);
  env(v, g, t, gain, attack, dur);
  o.start(t);
  o.stop(t + dur + 0.03);
}
/* a burst of filtered noise, its filter sweeping f0 to f1 */
function nz(v: V, dur: number, gain: number, type: BiquadFilterType, f0: number, f1 = f0, q = 1, at = 0, attack = 0.003) {
  const S = bus();
  const t = v.t + at;
  const s = v.c.createBufferSource();
  s.buffer = S.noise;
  const f = v.c.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = v.c.createGain();
  s.connect(f).connect(g);
  env(v, g, t, gain, attack, dur);
  s.start(t, Math.random() * Math.max(0, S.noise.duration - dur - 0.1));
  s.stop(t + dur + 0.03);
}
/* a struck metal: a sine carrier with an inharmonic modulator, its brightness dying with it */
function fm(v: V, f: number, ratio: number, index: number, dur: number, gain: number, at = 0) {
  const t = v.t + at;
  const car = v.c.createOscillator();
  const mod = v.c.createOscillator();
  const mg = v.c.createGain();
  car.frequency.value = f;
  mod.frequency.value = f * ratio;
  mg.gain.setValueAtTime(f * index, t);
  mg.gain.exponentialRampToValueAtTime(f * index * 0.05 + 1, t + dur);
  mod.connect(mg).connect(car.frequency);
  const g = v.c.createGain();
  car.connect(g);
  env(v, g, t, gain, 0.002, dur);
  car.start(t);
  mod.start(t);
  car.stop(t + dur + 0.03);
  mod.stop(t + dur + 0.03);
}
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const cl = (s: number | undefined, lo = 0.2) => Math.max(lo, Math.min(1, s ?? 0.6));

/* ---------- one-shots ----------
   Each takes k (0 to 1: how loud, from where()) and pan; s is how hard (0 to 1) where it matters. */
export const more = {
  /* ===== map pieces ===== */
  /* a bumper: a rubbery thwack and a springy ping */
  bumper(k: number, pan = 0, s = 0.7) {
    const v = voice('bumper', k * cl(s, 0.4), pan, 'map', 0.06);
    if (!v) return;
    osc(v, 'sine', 190, 0.13, 0.32, 0, 70);
    nz(v, 0.05, 0.24, 'bandpass', 1900, 600, 1.2);
    osc(v, 'triangle', 880, 0.1, 0.07, 0.005, 640);
  },
  /* someone else's portal trip (game/portalTrip.ts): sound.ts portal's two halves, each where it happens. In at the
     entrance: the falling zap; out at the exit, a moment later: the rising sparkle. Same notes and levels as your own
     trip, so it reads as a portal; the Portals switch hushes both. */
  portalIn(k: number, pan = 0) {
    const v = voice('portalIn', k, pan, 'map', 0.08, 'portals');
    if (!v) return;
    osc(v, 'square', 1400, 0.16, 0.13, 0, 260, 0.01);
    osc(v, 'sine', 700, 0.18, 0.34, 0, 140, 0.01);
    nz(v, 0.14, 0.22, 'bandpass', 5000, 900, 1, 0, 0.01);
  },
  portalOut(k: number, pan = 0) {
    const v = voice('portalOut', k, pan, 'map', 0.08, 'portals');
    if (!v) return;
    [988, 1319, 1760, 2349].forEach((f, i) => osc(v, 'triangle', f, 0.1, 0.2, 0.17 + i * 0.035, undefined, 0.01));
    osc(v, 'sine', 523, 0.22, 0.24, 0.17, 1046, 0.01);
  },
  /* a kicker throwing you: a woody thunk and a rising whoosh */
  kicker(k: number, pan = 0) {
    const v = voice('kicker', k, pan, 'map', 0.2);
    if (!v) return;
    osc(v, 'triangle', 240, 0.08, 0.2, 0, 140);
    nz(v, 0.26, 0.12, 'bandpass', 600, 2400, 1.2, 0.02, 0.06);
  },
  /* round a loop-de-loop: a swelling whoosh that climbs */
  loop(k: number, pan = 0) {
    const v = voice('loop', k, pan, 'map', 1);
    if (!v) return;
    nz(v, 0.55, 0.17, 'bandpass', 400, 2300, 1, 0, 0.18);
    osc(v, 'sine', 200, 0.5, 0.05, 0, 430, 0.15);
  },
  /* landing on a grind rail: a bright metal clink; leaving it, a lighter tink */
  railOn(k: number, pan = 0) {
    const v = voice('railOn', k, pan, 'map', 0.12);
    if (!v) return;
    fm(v, 1250 * rnd(0.96, 1.04), 1.41, 2, 0.2, 0.13);
    nz(v, 0.04, 0.1, 'highpass', 5000);
  },
  railOff(k: number, pan = 0) {
    const v = voice('railOff', k, pan, 'map', 0.12);
    if (!v) return;
    fm(v, 1650 * rnd(0.96, 1.04), 1.41, 1.4, 0.12, 0.07);
  },
  /* a gate switching: shut is a rising power hum ending in a chunk, open a falling one */
  gate(k: number, pan = 0, shut = true) {
    const v = voice('gate', k, pan, 'map', 0.1, undefined, `gate${shut}`);
    if (!v) return;
    if (shut) {
      osc(v, 'sawtooth', 110, 0.16, 0.05, 0, 230, 0.02, ['lowpass', 900]);
      nz(v, 0.05, 0.12, 'bandpass', 900, 900, 1.5, 0.13);
      osc(v, 'sine', 95, 0.12, 0.18, 0.13, 60);
    } else {
      osc(v, 'sawtooth', 230, 0.2, 0.05, 0, 90, 0.01, ['lowpass', 900]);
      nz(v, 0.18, 0.08, 'lowpass', 1200, 300);
    }
  },
  /* a button wall or timed door sliding: a stony grind and a thud as it stops */
  door(k: number, pan = 0, open = true) {
    const v = voice('door', k, pan, 'map', 0.15, undefined, `door${open}`);
    if (!v) return;
    nz(v, 0.42, 0.15, 'bandpass', open ? 520 : 300, open ? 300 : 520, 2, 0, 0.05);
    osc(v, 'sine', 75, 0.12, 0.17, 0.38, 50);
  },
  /* into sand: a soft dull fwump, bigger the harder */
  sand(k: number, pan = 0, s = 0.6) {
    const v = voice('sand', k * cl(s, 0.35), pan, 'map', 0.12);
    if (!v) return;
    nz(v, 0.24, 0.24, 'lowpass', 1800, 250, 1);
    osc(v, 'sine', 140, 0.1, 0.12, 0, 60);
    nz(v, 0.14, 0.06, 'bandpass', 3200, 1800, 2, 0.04);
  },
  /* into the ball pit: a plastic clatter */
  pit(k: number, pan = 0, s = 0.6) {
    const v = voice('pit', k * cl(s, 0.35), pan, 'map', 0.12);
    if (!v) return;
    const n = 4 + Math.round(cl(s) * 4);
    for (let i = 0; i < n; i++) osc(v, 'triangle', rnd(900, 1900), 0.035, 0.06, i * 0.022 + rnd(0, 0.015));
    nz(v, 0.14, 0.08, 'highpass', 3000);
    osc(v, 'sine', 180, 0.08, 0.08, 0, 110);
  },
  /* onto a sticky wall: a wet squelch; a slick one: a quick zip */
  sticky(k: number, pan = 0, s = 0.6) {
    const v = voice('sticky', k * cl(s, 0.35), pan, 'map', 0.15);
    if (!v) return;
    nz(v, 0.13, 0.2, 'bandpass', 700, 1500, 3);
    osc(v, 'sine', 300, 0.1, 0.1, 0.01, 160);
  },
  slick(k: number, pan = 0) {
    const v = voice('slick', k, pan, 'map', 0.15);
    if (!v) return;
    nz(v, 0.11, 0.1, 'highpass', 3000, 6500, 1);
    osc(v, 'sine', 900, 0.08, 0.025, 0, 1500);
  },
  /* through a one-way wall: a membrane swish */
  oneway(k: number, pan = 0) {
    const v = voice('oneway', k, pan, 'map', 0.2);
    if (!v) return;
    nz(v, 0.16, 0.24, 'bandpass', 2400, 800, 2);
    osc(v, 'sine', 660, 0.08, 0.05, 0.02, 990);
  },
  /* up or down the stairs to another layer: two soft steps, rising or falling */
  stairs(k: number, pan = 0, up = true) {
    const v = voice('stairs', k, pan, 'map', 0.25);
    if (!v) return;
    osc(v, 'triangle', up ? 330 : 440, 0.06, 0.12);
    osc(v, 'triangle', up ? 440 : 294, 0.07, 0.12, 0.09);
    nz(v, 0.03, 0.06, 'lowpass', 1500);
    nz(v, 0.03, 0.06, 'lowpass', 1500, 1500, 1, 0.09);
  },
  /* into low gravity: a floaty rising shimmer; a gravity flip: a whoop */
  lowg(k: number, pan = 0) {
    const v = voice('lowg', k, pan, 'map', 0.5);
    if (!v) return;
    osc(v, 'sine', 440, 0.5, 0.08, 0, 880, 0.08);
    osc(v, 'sine', 660, 0.4, 0.04, 0.05, 1320, 0.08);
    nz(v, 0.3, 0.03, 'bandpass', 2000, 3000, 2, 0, 0.1);
  },
  flip(k: number, pan = 0) {
    const v = voice('flip', k, pan, 'map', 0.4);
    if (!v) return;
    osc(v, 'triangle', 300, 0.22, 0.12, 0, 900);
    osc(v, 'sine', 150, 0.25, 0.1, 0, 450);
  },
  /* onto your team's speed tile: a quick zing */
  speed(k: number, pan = 0) {
    const v = voice('speed', k, pan, 'map', 0.25);
    if (!v) return;
    osc(v, 'square', 700, 0.12, 0.035, 0, 1800, 0.005, ['lowpass', 3000]);
    nz(v, 0.12, 0.07, 'bandpass', 3000, 6000, 1.5);
  },
  /* falling into a hole: a whistle dropping away */
  fall(k: number, pan = 0) {
    const v = voice('fall', k, pan, 'map', 0.3);
    if (!v) return;
    osc(v, 'sine', 1400, 0.6, 0.09, 0, 300, 0.01);
    osc(v, 'triangle', 2100, 0.5, 0.025, 0, 450, 0.01);
  },
  /* a crate, block or bowling pin knocked: wood, or a dull clank for metal */
  knock(k: number, pan = 0, s = 0.6, metal = false, key = 'knock') {
    const v = voice('knock', k * cl(s, 0.25), pan, 'map', 0.07, undefined, key);
    if (!v) return;
    if (metal) {
      fm(v, 420 * rnd(0.95, 1.05), 2.76, 1.4, 0.16, 0.2);
      nz(v, 0.03, 0.12, 'bandpass', 2500, 2500, 2);
    } else {
      const f = rnd(200, 260);
      osc(v, 'triangle', f, 0.07, 0.25, 0, f * 0.8);
      nz(v, 0.04, 0.2, 'bandpass', 950, 700, 2);
    }
  },
  /* a hinge turning (a swinging door, turnstile, see-saw): a short creak */
  creak(k: number, pan = 0, s = 0.6, key = 'creak') {
    const v = voice('creak', k * cl(s, 0.3), pan, 'map', 0.3, undefined, key);
    if (!v) return;
    const f = rnd(420, 760);
    nz(v, 0.22, 0.5, 'bandpass', f, f * 1.2, 9, 0, 0.04);
    osc(v, 'sawtooth', 150, 0.2, 0.06, 0, 175, 0.04, ['lowpass', 700]);
  },
  /* a see-saw or catapult arm hitting its stop */
  thunk(k: number, pan = 0, s = 0.6) {
    const v = voice('thunk', k * cl(s, 0.3), pan, 'map', 0.15);
    if (!v) return;
    osc(v, 'sine', 115, 0.14, 0.3, 0, 60);
    osc(v, 'triangle', 260, 0.05, 0.08);
    nz(v, 0.08, 0.15, 'lowpass', 700);
  },
  /* a trampoline throwing a ball back */
  tramp(k: number, pan = 0, s = 0.6) {
    const v = voice('tramp', k * cl(s, 0.4), pan, 'map', 0.15);
    if (!v) return;
    osc(v, 'triangle', 160, 0.26, 0.16, 0, 430);
    osc(v, 'sine', 80, 0.08, 0.1);
  },
  /* a rope bridge under a ball: a rope-and-wood creak, and a hollow knock crossing each plank */
  bridge(k: number, pan = 0, s = 0.6) {
    const v = voice('bridge', k * cl(s, 0.3), pan, 'map', 0.18);
    if (!v) return;
    const f = rnd(480, 820);
    nz(v, 0.22, 0.45, 'bandpass', f, f * 0.85, 9, 0, 0.05);
    osc(v, 'sawtooth', 118, 0.2, 0.07, 0, 140, 0.05, ['lowpass', 600]);
  },
  plank(k: number, pan = 0, s = 0.6) {
    const v = voice('plank', k * cl(s, 0.3), pan, 'map', 0.06);
    if (!v) return;
    const f = rnd(300, 380);
    osc(v, 'triangle', f, 0.07, 0.15, 0, f * 0.85);
    osc(v, 'sine', f / 2, 0.09, 0.1);
    nz(v, 0.02, 0.07, 'bandpass', 1200, 1200, 1.5);
  },
  /* an anvil dropper letting go: a falling whistle; the anvil landing: a heavy slam with a metal ring */
  anvilDrop(k: number, pan = 0) {
    const v = voice('anvilDrop', k, pan, 'map', 0.3);
    if (!v) return;
    osc(v, 'sine', 1800, 0.7, 0.05, 0, 500, 0.02);
    nz(v, 0.7, 0.04, 'bandpass', 2500, 800, 2, 0, 0.2);
  },
  anvilSlam(k: number, pan = 0) {
    const v = voice('anvilSlam', k, pan, 'map', 0.2);
    if (!v) return;
    osc(v, 'sine', 70, 0.4, 0.38, 0, 35);
    fm(v, 380, 2.76, 2, 0.5, 0.1);
    nz(v, 0.3, 0.24, 'lowpass', 1200, 150);
  },
  /* a cannonball launcher firing; its ball stopping */
  launcher(k: number, pan = 0) {
    const v = voice('launcher', k, pan, 'map', 0.2);
    if (!v) return;
    osc(v, 'sine', 95, 0.3, 0.3, 0, 40);
    nz(v, 0.25, 0.22, 'lowpass', 2500, 250);
    nz(v, 0.3, 0.08, 'bandpass', 600, 2800, 1, 0.02, 0.05);
  },
  ballThud(k: number, pan = 0) {
    const v = voice('ballThud', k, pan, 'map', 0.1);
    if (!v) return;
    osc(v, 'sine', 90, 0.18, 0.22, 0, 45);
    nz(v, 0.1, 0.12, 'lowpass', 600);
  },
  /* a catapult arm flinging: a whump and a woody rush */
  catapult(k: number, pan = 0) {
    const v = voice('catapult', k, pan, 'map', 0.8);
    if (!v) return;
    osc(v, 'sine', 120, 0.2, 0.25, 0, 55);
    nz(v, 0.35, 0.14, 'bandpass', 400, 1600, 1, 0, 0.04);
    nz(v, 0.18, 0.1, 'bandpass', 700, 900, 8, 0.05, 0.03);
  },
  /* a Boostball boost pad taken: a quick rising zap, bigger for a big pad */
  pad(k: number, pan = 0, big = false) {
    const v = voice('pad', k, pan, 'map', 0.08, 'boosts');
    if (!v) return;
    osc(v, 'triangle', 520, 0.12, 0.12, 0, 1040);
    osc(v, 'sine', 1040, 0.1, 0.06, 0.04, 2080);
    if (big) nz(v, 0.2, 0.1, 'bandpass', 2000, 5000, 1.5);
  },
  /* stunned on a shock floor: a buzzing zap with crackles */
  shockFloor(k: number, pan = 0) {
    const v = voice('shockFloor', k, pan, 'map', 0.3, 'hazards');
    if (!v) return;
    nz(v, 0.12, 0.2, 'bandpass', 4000, 2000, 3);
    osc(v, 'sawtooth', 120, 0.18, 0.06, 0, 100, 0.005, ['lowpass', 1500]);
    for (let i = 0; i < 3; i++) osc(v, 'square', 2500 - i * 300, 0.02, 0.035, 0.05 + i * 0.05, undefined, 0.002, ['lowpass', 4000]);
  },
  /* a checkpoint reached (gravity maps, race lines) */
  checkpoint(k = 1, pan = 0) {
    const v = voice('checkpoint', k, pan, 'game', 0.2);
    if (!v) return;
    osc(v, 'sine', 1047, 0.35, 0.12);
    osc(v, 'sine', 1568, 0.3, 0.06, 0.06);
    osc(v, 'sine', 2093, 0.2, 0.03, 0.12);
  },
  coin(k = 1, pan = 0) {
    const v = voice('coin', k, pan, 'game', 0.03);
    if (!v) return;
    osc(v, 'square', 988, 0.07, 0.07, 0, undefined, 0.002, ['lowpass', 5000]);
    osc(v, 'square', 1319, 0.22, 0.07, 0.07, undefined, 0.002, ['lowpass', 6000]);
    osc(v, 'sine', 2637, 0.18, 0.025, 0.07);
  },
  /* the Wisp caught: a bright little chime run */
  wisp(k = 1, pan = 0) {
    const v = voice('wisp', k, pan, 'game', 0.2);
    if (!v) return;
    [1319, 1760, 2217, 2637].forEach((f, i) => osc(v, 'triangle', f, 0.18, 0.08, i * 0.045));
    osc(v, 'sine', 5274, 0.25, 0.015, 0.18);
    nz(v, 0.3, 0.03, 'highpass', 6000, 6000, 1, 0.05, 0.05);
  },

  /* ===== abilities, items, powers ===== */
  /* a Dash: a rushing burst */
  dash(k: number, pan = 0) {
    const v = voice('dash', k, pan, 'game', 0.1, 'powerups');
    if (!v) return;
    nz(v, 0.22, 0.28, 'bandpass', 600, 3500, 0.8, 0, 0.01);
    osc(v, 'sine', 220, 0.18, 0.1, 0, 660);
  },
  /* Hover (item): a lift with an airy rise */
  hover(k: number, pan = 0) {
    const v = voice('hover', k, pan, 'game', 0.15, 'powerups');
    if (!v) return;
    osc(v, 'sine', 300, 0.35, 0.1, 0, 700, 0.03);
    nz(v, 0.35, 0.12, 'bandpass', 800, 2500, 1, 0, 0.08);
    osc(v, 'triangle', 600, 0.25, 0.04, 0.05, 1400);
  },
  /* a Mine dropped and armed: two quick beeps over a click */
  mine(k: number, pan = 0) {
    const v = voice('mine', k, pan, 'game', 0.2, 'powerups');
    if (!v) return;
    osc(v, 'sine', 440, 0.05, 0.1);
    osc(v, 'square', 1760, 0.05, 0.04, 0.02, undefined, 0.003, ['lowpass', 3500]);
    osc(v, 'square', 1760, 0.05, 0.04, 0.14, undefined, 0.003, ['lowpass', 3500]);
  },
  /* Oil laid: a wet splat and a drip */
  oil(k: number, pan = 0) {
    const v = voice('oil', k, pan, 'game', 0.12, 'powerups');
    if (!v) return;
    nz(v, 0.18, 0.25, 'lowpass', 900, 200, 2);
    osc(v, 'sine', 220, 0.12, 0.12, 0, 90);
    osc(v, 'sine', 600, 0.05, 0.04, 0.13, 900);
  },
  /* Tethers: roped (a thwip pulling taut) and let go (a snap) */
  tetherOn(k: number, pan = 0) {
    const v = voice('tetherOn', k, pan, 'game', 0.15);
    if (!v) return;
    nz(v, 0.1, 0.14, 'bandpass', 3000, 900, 1.5);
    osc(v, 'sawtooth', 180, 0.18, 0.06, 0.05, 240, 0.005, ['lowpass', 900]);
  },
  tetherOff(k: number, pan = 0) {
    const v = voice('tetherOff', k, pan, 'game', 0.15);
    if (!v) return;
    nz(v, 0.04, 0.18, 'highpass', 3000);
    osc(v, 'triangle', 400, 0.1, 0.08, 0, 150);
  },
  /* the Grapple ability: the hook flying out and biting, and the rope let go */
  grapple(k: number, pan = 0) {
    const v = voice('grapple', k, pan, 'game', 0.12, 'powerups');
    if (!v) return;
    nz(v, 0.12, 0.16, 'bandpass', 1500, 5000, 1.5);
    osc(v, 'square', 900, 0.08, 0.03, 0, 2400, 0.003, ['lowpass', 4000]);
    nz(v, 0.05, 0.14, 'bandpass', 1800, 600, 2, 0.1);
  },
  ungrapple(k: number, pan = 0) {
    const v = voice('ungrapple', k, pan, 'game', 0.12, 'powerups');
    if (!v) return;
    nz(v, 0.1, 0.12, 'bandpass', 4000, 1200, 1.5);
    osc(v, 'triangle', 1200, 0.08, 0.04, 0, 500);
  },
  /* the Grapple's rope snapped by a big hit: a sharp crack and the rope whipping back */
  ropeSnap(k: number, pan = 0) {
    const v = voice('ropeSnap', k, pan, 'game', 0.12, 'powerups');
    if (!v) return;
    nz(v, 0.035, 0.3, 'highpass', 2500);
    osc(v, 'square', 1800, 0.05, 0.05, 0, 700, 0.002, ['bandpass', 2400, 2]);
    nz(v, 0.16, 0.12, 'bandpass', 3500, 700, 1.2, 0.03);
    osc(v, 'triangle', 320, 0.12, 0.06, 0.02, 110);
  },
  /* Heavy switched on: a deep clunk */
  heavy(k: number, pan = 0) {
    const v = voice('heavy', k, pan, 'game', 0.2, 'powerups');
    if (!v) return;
    osc(v, 'sine', 90, 0.2, 0.3, 0, 55);
    fm(v, 300, 2.4, 1.2, 0.2, 0.08);
    nz(v, 0.06, 0.12, 'lowpass', 800);
  },
  /* the Heavy powerup let go: a short hollow lift, the weight coming off */
  heavyOff(k: number, pan = 0) {
    const v = voice('heavyOff', k, pan, 'game', 0.15, 'powerups');
    if (!v) return;
    osc(v, 'sine', 70, 0.12, 0.16, 0, 150);
    nz(v, 0.08, 0.06, 'bandpass', 600, 1800, 1.5);
  },
  /* Arrows: the string drawn, loosed, and the arrow biting a wall */
  draw(k: number, pan = 0) {
    const v = voice('draw', k, pan, 'game', 0.3, 'powerups');
    if (!v) return;
    osc(v, 'sawtooth', 140, 0.3, 0.05, 0, 190, 0.1, ['lowpass', 1100]);
  },
  loose(k: number, pan = 0) {
    const v = voice('loose', k, pan, 'game', 0.06, 'powerups');
    if (!v) return;
    osc(v, 'sawtooth', 220, 0.22, 0.08, 0, 205, 0.003, ['lowpass', 1600]);
    nz(v, 0.18, 0.1, 'bandpass', 1500, 4000, 1.2, 0.01);
  },
  thunkArrow(k: number, pan = 0) {
    const v = voice('thunkArrow', k, pan, 'game', 0.06, 'powerups');
    if (!v) return;
    osc(v, 'triangle', 300, 0.06, 0.14, 0, 180);
    nz(v, 0.03, 0.12, 'bandpass', 2000, 2000, 2);
  },
  /* a key pressed with nothing to do (no one to swap, tether, sling): a soft "nuh-uh" */
  dud() {
    const v = voice('dud', 1, 0, 'game', 0.4);
    if (!v) return;
    osc(v, 'square', 220, 0.09, 0.035, 0, 190, 0.005, ['lowpass', 1200]);
    osc(v, 'square', 165, 0.12, 0.035, 0.09, undefined, 0.005, ['lowpass', 1200]);
  },
  /* the new modes: a lap done, a race finished, someone turned zombie, a light trail crash, a round won */
  lap(k = 1) {
    const v = voice('lap', k, 0, 'game', 0.3);
    if (!v) return;
    osc(v, 'triangle', 784, 0.12, 0.12);
    osc(v, 'triangle', 1175, 0.25, 0.13, 0.1);
  },
  finish(k = 1) {
    const v = voice('finish', k, 0, 'game', 0.5);
    if (!v) return;
    [523, 659, 784, 1047].forEach((f, i) => osc(v, 'triangle', f, i === 3 ? 0.4 : 0.1, 0.11, i * 0.08));
  },
  zombie(k: number, pan = 0) {
    const v = voice('zombie', k, pan, 'game', 0.3);
    if (!v) return;
    osc(v, 'sawtooth', 150, 0.45, 0.09, 0, 85, 0.04, ['lowpass', 700, 3]);
    osc(v, 'sine', 75, 0.4, 0.1, 0.02, 50, 0.04);
  },
  crash(k: number, pan = 0) {
    const v = voice('crash', k, pan, 'game', 0.15);
    if (!v) return;
    nz(v, 0.3, 0.24, 'bandpass', 3000, 500, 1.2);
    osc(v, 'sawtooth', 400, 0.3, 0.05, 0, 80, 0.005, ['lowpass', 2000]);
  },
  round(k = 1) {
    const v = voice('round', k, 0, 'game', 0.5);
    if (!v) return;
    osc(v, 'sine', 659, 0.14, 0.14);
    osc(v, 'sine', 988, 0.3, 0.14, 0.12);
  },
};

/* ---------- loops ---------- */
interface Built { set: (p: number, t: number) => void; srcs: AudioScheduledSourceNode[] }
type Builder = (c: AudioContext, into: AudioNode, noise: AudioBuffer) => Built;

function noiseSrc(c: AudioContext, noise: AudioBuffer) {
  const s = c.createBufferSource();
  s.buffer = noise;
  s.loop = true;
  return s;
}
function filt(c: AudioContext, type: BiquadFilterType, f: number, q = 1) {
  const x = c.createBiquadFilter();
  x.type = type;
  x.frequency.value = f;
  x.Q.value = q;
  return x;
}
function lfo(c: AudioContext, rate: number, depth: number, target: AudioParam, type: OscillatorType = 'sine') {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = rate;
  const d = c.createGain();
  d.gain.value = depth;
  o.connect(d).connect(target);
  return o;
}
function gainN(c: AudioContext, v: number) {
  const g = c.createGain();
  g.gain.value = v;
  return g;
}
function oscN(c: AudioContext, type: OscillatorType, f: number) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = f;
  return o;
}

const BUILD: Record<string, Builder> = {
  /* a metal scrape: a narrow band of noise and two inharmonic partials, chattering; pitch by speed */
  grind(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 2600, 5);
    const am = gainN(c, 0.8);
    const chat = lfo(c, 31, 0.25, am.gain, 'square');
    n.connect(bp).connect(am).connect(into);
    const p1 = oscN(c, 'sine', 1150), p2 = oscN(c, 'sine', 1810);
    const pg = gainN(c, 0.07);
    p1.connect(pg);
    p2.connect(pg);
    pg.connect(am);
    return {
      srcs: [n, chat, p1, p2],
      set(p, t) {
        bp.frequency.setTargetAtTime(1800 + 2600 * p, t, 0.08);
        p1.frequency.setTargetAtTime(1150 * (0.8 + 0.6 * p), t, 0.08);
        p2.frequency.setTargetAtTime(1810 * (0.8 + 0.6 * p), t, 0.08);
      },
    };
  },
  /* a jet (Boost on Shift, Thrusters): a roar with a low rumble and a flutter */
  jet(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 1200, 0.9);
    const lp = filt(c, 'lowpass', 220, 0.7);
    const am = gainN(c, 0.85);
    const fl = lfo(c, 14, 0.18, am.gain);
    const lg = gainN(c, 1.6);
    n.connect(bp).connect(am);
    n.connect(lp).connect(lg).connect(am);
    am.connect(into);
    return { srcs: [n, fl], set(p, t) { bp.frequency.setTargetAtTime(900 + 1300 * p, t, 0.1); } };
  },
  /* a fan's hum: a low whirr beating at the blades' rate */
  fan(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 240, 2.5);
    const am = gainN(c, 0.6);
    const blades = lfo(c, 17, 0.5, am.gain);
    const ng = gainN(c, 2.2);
    n.connect(bp).connect(ng).connect(am).connect(into);
    const o = oscN(c, 'triangle', 92);
    const og = gainN(c, 0.12);
    o.connect(og).connect(into);
    return { srcs: [n, blades, o], set() {} };
  },
  /* the wind inside a fan's airflow: a gusting rush, brighter the stronger */
  wind(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 900, 0.7);
    const am = gainN(c, 0.7);
    const gust = lfo(c, 0.35, 0.3, am.gain);
    n.connect(bp).connect(am).connect(into);
    return { srcs: [n, gust], set(p, t) { bp.frequency.setTargetAtTime(600 + 1000 * p, t, 0.15); } };
  },
  /* a conveyor: a low mechanical rumble that clatters at its speed */
  conveyor(c, into, noise) {
    const n = noiseSrc(c, noise);
    const lp = filt(c, 'lowpass', 420, 1);
    const am = gainN(c, 0.65);
    const clat = lfo(c, 8, 0.3, am.gain, 'square');
    n.connect(lp).connect(am).connect(into);
    const o = oscN(c, 'triangle', 66);
    const og = gainN(c, 0.18);
    o.connect(og).connect(into);
    return { srcs: [n, clat, o], set(p, t) { clat.frequency.setTargetAtTime(5 + 10 * p, t, 0.2); } };
  },
  /* a motor (a spinning wall, pendulum, gears): a low hum with a wobble and a gear's ticking */
  motor(c, into, noise) {
    const o1 = oscN(c, 'triangle', 58), o2 = oscN(c, 'sine', 116);
    const og = gainN(c, 0.5);
    o1.connect(og);
    o2.connect(og);
    const wob = lfo(c, 2.5, 1.5, o1.frequency);
    og.connect(into);
    const n = noiseSrc(c, noise);
    const hp = filt(c, 'highpass', 3000, 0.8);
    const tk = gainN(c, 0.12);
    const ticks = lfo(c, 7, 0.12, tk.gain, 'square');
    n.connect(hp).connect(tk).connect(into);
    return { srcs: [o1, o2, wob, n, ticks], set(p, t) { ticks.frequency.setTargetAtTime(4 + 10 * p, t, 0.2); } };
  },
  /* a magnet wall: an electric hum, trembling */
  magnet(c, into) {
    const a = oscN(c, 'sine', 60), b = oscN(c, 'sine', 120), s = oscN(c, 'sawtooth', 180);
    const g = gainN(c, 0.45);
    const lp = filt(c, 'lowpass', 500, 0.7);
    const sg = gainN(c, 0.3);
    a.connect(g);
    b.connect(g);
    s.connect(lp).connect(sg).connect(g);
    const trem = lfo(c, 6, 0.25, g.gain);
    g.connect(into);
    return { srcs: [a, b, s, trem], set() {} };
  },
  /* a portal: a soft shimmering chord with a slow sweep */
  portal(c, into, noise) {
    const lp = filt(c, 'lowpass', 1200, 2);
    const sweep = lfo(c, 0.3, 600, lp.frequency);
    const g = gainN(c, 0.3);
    const os = [523.25, 524.9, 784.9].map((f) => oscN(c, 'sine', f));
    for (const o of os) o.connect(g);
    g.connect(lp).connect(into);
    const n = noiseSrc(c, noise);
    const hp = filt(c, 'highpass', 5000);
    const ng = gainN(c, 0.05);
    n.connect(hp).connect(ng).connect(into);
    return { srcs: [...os, sweep, n], set() {} };
  },
  /* a black or white hole: a deep churning rumble */
  hole(c, into, noise) {
    const n = noiseSrc(c, noise);
    const lp = filt(c, 'lowpass', 150, 6);
    const churn = lfo(c, 0.2, 60, lp.frequency);
    const ng = gainN(c, 1.8);
    n.connect(lp).connect(ng).connect(into);
    const o = oscN(c, 'sine', 44);
    const og = gainN(c, 0.35);
    o.connect(og).connect(into);
    return { srcs: [n, churn, o], set() {} };
  },
  /* a moving platform or floor: a servo hum */
  platform(c, into, noise) {
    const o = oscN(c, 'triangle', 82), w = oscN(c, 'sine', 660);
    const og = gainN(c, 0.45), wg = gainN(c, 0.035);
    o.connect(og).connect(into);
    w.connect(wg).connect(into);
    const n = noiseSrc(c, noise);
    const lp = filt(c, 'lowpass', 260);
    const ng = gainN(c, 0.6);
    n.connect(lp).connect(ng).connect(into);
    return { srcs: [o, w, n], set() {} };
  },
  /* rolling through sand: a grainy hiss */
  sand(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 1500, 0.9);
    const am = gainN(c, 0.55);
    const grains = lfo(c, 23, 0.4, am.gain);
    const grains2 = lfo(c, 37, 0.2, am.gain);
    n.connect(bp).connect(am).connect(into);
    return { srcs: [n, grains, grains2], set(p, t) { bp.frequency.setTargetAtTime(1100 + 900 * p, t, 0.1); } };
  },
  /* wading through the ball pit: plastic clatter */
  pit(c, into, noise) {
    const n = noiseSrc(c, noise);
    const hp = filt(c, 'highpass', 2200);
    const a1 = gainN(c, 0.5);
    const l1 = lfo(c, 19, 0.5, a1.gain, 'square');
    n.connect(hp).connect(a1).connect(into);
    const bp = filt(c, 'bandpass', 900, 2);
    const a2 = gainN(c, 0.5);
    const l2 = lfo(c, 13, 0.5, a2.gain, 'square');
    n.connect(bp).connect(a2).connect(into);
    return { srcs: [n, l1, l2], set(p, t) { l1.frequency.setTargetAtTime(12 + 14 * p, t, 0.2); } };
  },
  /* carving a bank or wall: an airy hiss rising with speed */
  carve(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 900, 1.4);
    n.connect(bp).connect(into);
    return { srcs: [n], set(p, t) { bp.frequency.setTargetAtTime(700 + 1600 * p, t, 0.1); } };
  },
  /* rolling over a bridge (a floor with open space under it): a hollow wooden rumble */
  hollow(c, into, noise) {
    const n = noiseSrc(c, noise);
    const lp = filt(c, 'lowpass', 170, 7);
    const ng = gainN(c, 1.6);
    n.connect(lp).connect(ng).connect(into);
    const o = oscN(c, 'triangle', 95);
    const am = gainN(c, 0.15);
    const l = lfo(c, 9, 0.08, am.gain);
    o.connect(am).connect(into);
    return { srcs: [n, o, l], set(p, t) { lp.frequency.setTargetAtTime(140 + 140 * p, t, 0.1); } };
  },
  ride(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 700, 1.3);
    const am = gainN(c, 0.85);
    const sway = lfo(c, 1.6, 0.15, am.gain);
    n.connect(bp).connect(am).connect(into);
    const hp = filt(c, 'highpass', 3200, 0.7);
    const ag = gainN(c, 0.22);
    n.connect(hp).connect(ag).connect(into);
    return {
      srcs: [n, sway],
      set(p, t) {
        bp.frequency.setTargetAtTime(650 + 1250 * p, t, 0.08);
        hp.frequency.setTargetAtTime(3000 + 1500 * p, t, 0.1);
        sway.frequency.setTargetAtTime(1.2 + 1.6 * p, t, 0.2);
      },
    };
  },
  /* a crate or block shoved along: a gritty scrape */
  scrape(c, into, noise) {
    const n = noiseSrc(c, noise);
    const bp = filt(c, 'bandpass', 700, 3);
    const am = gainN(c, 0.6);
    const l = lfo(c, 27, 0.4, am.gain);
    n.connect(bp).connect(am).connect(into);
    return { srcs: [n, l], set(p, t) { bp.frequency.setTargetAtTime(500 + 700 * p, t, 0.1); } };
  },
};
export type LoopName = keyof typeof BUILD;

/* each loop's loudest (its gain at level 1), its bus and the switch that hushes it */
const LOOP_SPEC: Record<string, { max: number; bus: Bus; off?: Off }> = {
  grind: { max: 0.16, bus: 'map' }, jet: { max: 0.12, bus: 'game', off: 'boosts' }, fan: { max: 0.08, bus: 'map' }, wind: { max: 0.12, bus: 'map' },
  conveyor: { max: 0.06, bus: 'map' }, motor: { max: 0.06, bus: 'map' }, magnet: { max: 0.045, bus: 'map' }, portal: { max: 0.04, bus: 'map', off: 'portals' },
  hole: { max: 0.07, bus: 'map' }, platform: { max: 0.05, bus: 'map', off: 'hazards' }, sand: { max: 0.11, bus: 'map' }, pit: { max: 0.08, bus: 'map' },
  carve: { max: 0.07, bus: 'map', off: 'rolling' }, hollow: { max: 0.12, bus: 'map', off: 'rolling' }, scrape: { max: 0.12, bus: 'map' },
  /* (a boost: Settings' Boosts switch hushes it with the rest) */
  ride: { max: 0.22, bus: 'map', off: 'boosts' },
};

interface LoopV { env: GainNode; pan: StereoPannerNode; b: Built; quiet: number }
const live = new Map<string, LoopV>();
/* how long a loop sits at zero before it's stopped and freed (s) */
const FREE_AFTER = 1.2;

/* Sets loop `name` to `level` (0 to 1) at `pan`, with its parameter p (0 to 1: speed, strength). Call it every frame for
   every loop (0 when there's nothing): a loop fades in and out smoothly and is freed once quiet. */
export function setLoop(name: LoopName, level: number, pan = 0, p = 0) {
  const spec = LOOP_SPEC[name];
  if (!sfxMoreOn() || (spec.off && soundOff[spec.off]) || (spec.bus === 'map' && mapVol <= 0) || !Number.isFinite(level)) level = 0;
  level = Math.max(0, Math.min(1, level));
  let v = live.get(name);
  if (level < 0.004) {
    sfxLog.loops[name] = 0;
    if (!v) return;
    const now = v.env.context.currentTime;
    if (!v.quiet) {
      v.quiet = now || 1e-6;
      v.env.gain.setTargetAtTime(0, now, 0.05);
    } else if (now - v.quiet > FREE_AFTER) killLoop(name);
    return;
  }
  const S = bus();
  if (!v) {
    const env = S.c.createGain();
    env.gain.value = 0;
    const pn = S.c.createStereoPanner();
    env.connect(pn).connect(spec.bus === 'map' ? S.map : S.game);
    const inner = S.c.createGain();
    inner.connect(env);
    const b = BUILD[name](S.c, inner, S.noise);
    for (const s of b.srcs) s.start();
    v = { env, pan: pn, b, quiet: 0 };
    live.set(name, v);
  }
  const t = S.c.currentTime;
  v.quiet = 0;
  v.env.gain.setTargetAtTime(level * spec.max, t, 0.06);
  v.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), t, 0.08);
  v.b.set(Math.max(0, Math.min(1, p)), t);
  sfxLog.loops[name] = level;
}
function killLoop(name: string) {
  const v = live.get(name);
  if (!v) return;
  live.delete(name);
  for (const s of v.b.srcs) {
    try {
      s.stop();
    } catch {
      /* already stopped */
    }
  }
  try {
    v.env.disconnect();
  } catch {
    /* already gone */
  }
  sfxLog.loops[name] = 0;
}
/* every loop off at once (a pop, leaving, a pause); fade: let them die away over a moment instead of cutting */
export function hushLoops(fade = true) {
  for (const name of [...live.keys()]) {
    if (fade) setLoop(name as LoopName, 0);
    else killLoop(name);
  }
}
/* (tests) the loops playing now */
const loopsLive = () => [...live.keys()];
export const LOOP_NAMES = Object.keys(BUILD) as LoopName[];

if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __sfxMore?: unknown }).__sfxMore = { log: sfxLog, force: forceSfxMore, loopsLive, more };

/* Settings > Sound > Map sounds, applied as this file loads and on every change (as game/sound.ts does its own) */
{
  let vol = NaN;
  const apply = () => {
    const v = getSettings().mapSoundVolume ?? 1;
    if (v !== vol) setMapVolume((vol = v));
  };
  apply();
  onSettings(apply);
}
