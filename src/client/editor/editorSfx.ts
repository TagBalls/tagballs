/* Little sounds for the map editor: every tile family has its own voice when you put it down, erasing pops, a drag
   ticks (at most one sound every 40 ms, with a slight pitch walk), fill whooshes by area, undo and redo blip, and a
   save or publish plays a small happy chord. All synthesized here, nothing copied. They play through the game's
   master output (sound.ts), so the volume and the site mute apply, and the "Editor sounds" setting turns them off. */
import { audioOut } from '../game/sound';
import { isSiteMuted } from '../game/muteState';
import { getSettings } from '../lib/settings';

/* quiet by default: everything below is scaled by this */
const LEVEL = 0.6;
const DRAG_GAP = 40;

type Fam =
  | 'wall' | 'corner' | 'rubber' | 'floor' | 'ice' | 'mud' | 'water' | 'spike' | 'bomb' | 'flag' | 'spawn' | 'speed' | 'zone'
  | 'boost' | 'portal' | 'ramp' | 'powerup' | 'button' | 'gate' | 'erase';

const FAM: Record<string, Fam> = {
  '#': 'wall', '7': 'corner', '9': 'corner', '1': 'corner', '3': 'corner', '=': 'rubber',
  '.': 'floor', i: 'ice', u: 'mud', '?': 'water', '§': 'mud', '°': 'floor', ' ': 'erase',
  '*': 'spike', '@': 'bomb',
  R: 'flag', B: 'flag', Y: 'flag', Q: 'flag', e: 'flag',
  r: 'spawn', b: 'spawn', '(': 'speed', ')': 'speed', '±': 'speed', '[': 'zone', ']': 'zone',
  o: 'boost', m: 'boost', n: 'boost', p: 'portal', '>': 'ramp', '<': 'ramp', '^': 'ramp', v: 'ramp', A: 'ramp', F: 'ramp', Z: 'ramp', X: 'ramp', '%': 'powerup',
  x: 'button', g: 'gate', k: 'gate', h: 'gate', j: 'gate',
  '~': 'rubber', N: 'corner', S: 'corner', E: 'corner', W: 'corner', H: 'corner', L: 'corner', M: 'corner', C: 'corner', '8': 'speed', '2': 'speed', '4': 'speed', '6': 'speed', f: 'speed', y: 'speed', l: 'speed', a: 'speed',
  t: 'gate', T: 'gate', O: 'button', G: 'spike', w: 'button', c: 'spawn', '&': 'rubber', $: 'rubber', P: 'portal', d: 'gate', D: 'gate', U: 'gate', I: 'gate', J: 'gate', K: 'gate',
};
/* red sits a whole tone lower, blue a whole tone higher, so the two halves of a map sound like two sides */
const RED = new Set(['R', 'r', '(', '[', 'm', 'h']);
const BLUE = new Set(['B', 'b', ')', ']', 'n', 'j']);
const teamPitch = (ch: string) => (RED.has(ch) ? 0.891 : BLUE.has(ch) ? 1.122 : 1);
const famOf = (ch: string): Fam => FAM[ch] ?? 'floor';

/* ---------- building blocks ---------- */
type Out = { c: AudioContext; out: AudioNode };
let bus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

function out(): Out {
  const { c, out: master } = audioOut(true);
  if (!bus || bus.context !== c) {
    bus = c.createGain();
    bus.gain.value = LEVEL;
    bus.connect(master);
    const len = c.sampleRate;
    noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  return { c, out: bus };
}

/* one oscillator note with a quick attack and an exponential fall, optionally sliding to f1 */
function osc(o: Out, type: OscillatorType, f0: number, dur: number, gain: number, at = 0, f1?: number) {
  const t = o.c.currentTime + at;
  const n = o.c.createOscillator();
  const g = o.c.createGain();
  n.type = type;
  n.frequency.setValueAtTime(f0, t);
  if (f1) n.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(g).connect(o.out);
  n.start(t);
  n.stop(t + dur + 0.02);
  return n;
}

/* a burst of filtered noise, the filter sweeping from f0 to f1 */
function hiss(o: Out, type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, at = 0, q = 1) {
  const t = o.c.currentTime + at;
  const src = o.c.createBufferSource();
  src.buffer = noiseBuf;
  const f = o.c.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = o.c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(o.out);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.02);
}

/* ---------- a voice per tile family: k = pitch, g = loudness, at = delay ---------- */
const VOICE: Record<Fam, (o: Out, k: number, g: number, at: number) => void> = {
  /* walls thunk: a low knock plus a dull tap */
  wall: (o, k, g, at) => {
    osc(o, 'sine', 170 * k, 0.09, 0.3 * g, at, 85 * k);
    hiss(o, 'lowpass', 1100, 220, 0.04, 0.16 * g, at);
  },
  corner: (o, k, g, at) => VOICE.wall(o, k * 1.19, g * 0.9, at),
  /* rubber: a small boing */
  rubber: (o, k, g, at) => {
    const n = osc(o, 'triangle', 430 * k, 0.17, 0.16 * g, at, 250 * k);
    const lfo = o.c.createOscillator();
    const d = o.c.createGain();
    lfo.frequency.value = 24;
    d.gain.value = 22 * k;
    lfo.connect(d).connect(n.frequency);
    const t = o.c.currentTime + at;
    lfo.start(t);
    lfo.stop(t + 0.19);
  },
  /* floor taps */
  floor: (o, k, g, at) => {
    osc(o, 'sine', 760 * k, 0.035, 0.1 * g, at);
    hiss(o, 'highpass', 3200, 2600, 0.016, 0.07 * g, at);
  },
  /* ice: a glassy tink */
  ice: (o, k, g, at) => {
    osc(o, 'sine', 2200 * k, 0.08, 0.07 * g, at);
    osc(o, 'sine', 3310 * k, 0.05, 0.035 * g, at);
  },
  /* mud: a damp squelch */
  mud: (o, k, g, at) => {
    hiss(o, 'bandpass', 560 * k, 210 * k, 0.09, 0.3 * g, at, 4);
    osc(o, 'sine', 210 * k, 0.07, 0.09 * g, at, 120 * k);
  },
  /* water: a small plip, a drop falling into a pool */
  water: (o, k, g, at) => {
    osc(o, 'sine', 700 * k, 0.07, 0.11 * g, at, 1400 * k);
    hiss(o, 'lowpass', 1800, 500, 0.05, 0.06 * g, at);
  },
  /* spikes: a sharp metal ting */
  spike: (o, k, g, at) => {
    osc(o, 'triangle', 1760 * k, 0.07, 0.06 * g, at);
    osc(o, 'triangle', 2637 * k, 0.05, 0.035 * g, at);
    hiss(o, 'highpass', 5200, 4800, 0.014, 0.08 * g, at);
  },
  /* bombs: a muffled thump and a little fizz of fuse */
  bomb: (o, k, g, at) => {
    osc(o, 'sine', 150 * k, 0.15, 0.3 * g, at, 55 * k);
    hiss(o, 'bandpass', 2600, 1900, 0.12, 0.08 * g, at + 0.02, 2);
  },
  /* flags chime: two bell notes, a fifth apart */
  flag: (o, k, g, at) => {
    for (const [f, d, w] of [[1047, 0.4, 0], [1568, 0.45, 0.06]] as const) {
      osc(o, 'sine', f * k, d, 0.075 * g, at + w);
      osc(o, 'sine', f * 2.76 * k, d * 0.3, 0.012 * g, at + w);
    }
  },
  /* spawns: a soft pluck */
  spawn: (o, k, g, at) => {
    osc(o, 'triangle', 523 * k, 0.14, 0.1 * g, at);
    osc(o, 'sine', 1046 * k, 0.07, 0.03 * g, at);
  },
  /* speed tiles: a quick upward flick */
  speed: (o, k, g, at) => osc(o, 'sine', 620 * k, 0.07, 0.08 * g, at, 1040 * k),
  /* end zones: a soft open fifth */
  zone: (o, k, g, at) => {
    osc(o, 'triangle', 392 * k, 0.16, 0.06 * g, at);
    osc(o, 'triangle', 588 * k, 0.16, 0.045 * g, at);
  },
  /* boosts: a zip upward with a little air */
  boost: (o, k, g, at) => {
    osc(o, 'sine', 440 * k, 0.11, 0.09 * g, at, 1320 * k);
    hiss(o, 'bandpass', 900 * k, 4200 * k, 0.1, 0.07 * g, at, 1.5);
  },
  /* portals: a wobbly warp up */
  portal: (o, k, g, at) => {
    const n = osc(o, 'sine', 300 * k, 0.24, 0.09 * g, at, 1150 * k);
    const lfo = o.c.createOscillator();
    const d = o.c.createGain();
    lfo.frequency.value = 15;
    d.gain.value = 45 * k;
    lfo.connect(d).connect(n.frequency);
    const t = o.c.currentTime + at;
    lfo.start(t);
    lfo.stop(t + 0.26);
    osc(o, 'sine', 1720 * k, 0.12, 0.02 * g, at + 0.12);
  },
  /* ramps: a short slide up */
  ramp: (o, k, g, at) => osc(o, 'triangle', 260 * k, 0.09, 0.1 * g, at, 520 * k),
  /* powerups: three sparkling notes */
  powerup: (o, k, g, at) => {
    [1319, 1760, 2637].forEach((f, i) => osc(o, 'sine', f * k, 0.09, 0.05 * g, at + i * 0.035));
  },
  /* buttons: click, clack */
  button: (o, k, g, at) => {
    osc(o, 'square', 1250 * k, 0.012, 0.035 * g, at);
    osc(o, 'square', 830 * k, 0.014, 0.03 * g, at + 0.032);
  },
  /* gates: a short electric hum */
  gate: (o, k, g, at) => {
    const t = o.c.currentTime + at;
    const n = o.c.createOscillator();
    const f = o.c.createBiquadFilter();
    const e = o.c.createGain();
    n.type = 'sawtooth';
    n.frequency.value = 110 * k;
    f.type = 'lowpass';
    f.frequency.value = 1000;
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(0.06 * g, t + 0.01);
    e.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    n.connect(f).connect(e).connect(o.out);
    n.start(t);
    n.stop(t + 0.14);
  },
  /* erasing: a soft, lower pop */
  erase: (o, k, g, at) => {
    osc(o, 'sine', 420 * k, 0.075, 0.12 * g, at, 150 * k);
    hiss(o, 'lowpass', 700, 300, 0.03, 0.05 * g, at);
  },
};

/* the short tick a drag makes, per family: a pitch and a wave */
const TICK: Record<Fam, [number, OscillatorType]> = {
  wall: [190, 'triangle'], corner: [225, 'triangle'], rubber: [330, 'triangle'], floor: [720, 'sine'], ice: [2000, 'sine'],
  mud: [260, 'sine'], water: [880, 'sine'], spike: [1760, 'triangle'], bomb: [180, 'sine'], flag: [1047, 'sine'], spawn: [523, 'triangle'],
  speed: [880, 'sine'], zone: [392, 'triangle'], boost: [990, 'sine'], portal: [660, 'sine'], ramp: [440, 'triangle'],
  powerup: [1319, 'sine'], button: [1100, 'square'], gate: [220, 'sawtooth'], erase: [300, 'sine'],
};

/* ---------- state: throttling, the stroke in progress, the pitch walk ---------- */
/* (the editor is the site's: its sounds follow the site's mute and volume, game/muteState.ts) */
const on = () => getSettings().editorSounds !== false && !isSiteMuted();
let lastDrag = -1e9;
let lastCell = '';
let walk = 0;
let stroke = { ch: '', erase: false };
const gates: Record<string, number> = {};
function free(key: string, ms: number) {
  const now = performance.now();
  if (now - (gates[key] ?? -1e9) < ms) return false;
  gates[key] = now;
  return true;
}

/* a dev hook for tests: every sound that actually played */
interface Played { s: string; ch?: string; t: number }
const log: Played[] | null = import.meta.env.DEV ? ((window as unknown as { __edSfx?: Played[] }).__edSfx ??= []) : null;
const note = (s: string, ch?: string) => {
  if (!log) return;
  log.push({ s, ch, t: performance.now() });
  if (log.length > 1000) log.splice(0, 500);
};

const famFor = (ch: string, erase: boolean): Fam => (erase ? 'erase' : famOf(ch));

export const edSfx = {
  /* a tile (or a finished line or box) put down; erase = right-click. Also starts a stroke for drag(). */
  put(ch: string, erase?: boolean) {
    const er = erase ?? (stroke.ch === ch && stroke.erase);
    stroke = { ch, erase: er };
    lastCell = '';
    walk = 0;
    if (!on() || !free('put', 25)) return;
    const f = famFor(ch, er);
    VOICE[f](out(), teamPitch(ch), 1, 0);
    note(er ? 'erase' : `put:${f}`, ch);
  },
  /* a line or box drag begins: no sound yet, it ticks as it grows and plays put() when let go */
  start(ch: string, erase: boolean) {
    stroke = { ch, erase };
    lastCell = '';
    walk = 0;
  },
  /* the stroke reached a new cell: a gentle tick, never more than one every 40 ms */
  drag(ch: string, cell: readonly [number, number]) {
    const key = `${cell[0]},${cell[1]}`;
    if (key === lastCell) return;
    lastCell = key;
    if (!on()) return;
    const now = performance.now();
    if (now - lastDrag < DRAG_GAP) return;
    lastDrag = now;
    /* a slow random walk within three semitones of the tile's own pitch */
    walk = Math.max(-3, Math.min(3, walk + (Math.random() < 0.5 ? -1 : 1)));
    const f = famFor(ch, stroke.ch === ch && stroke.erase);
    const [hz, type] = TICK[f];
    const o = out();
    osc(o, type, hz * teamPitch(ch) * 2 ** (walk / 12), 0.03, type === 'sine' || type === 'triangle' ? 0.07 : 0.025);
    note(`tick:${f}`, ch);
  },
  /* a fill: a whoosh that grows with the area, then the tile's own voice as it lands */
  fill(cells: number, ch: string, erase = false) {
    if (!on()) return;
    const o = out();
    const a = Math.log2(1 + Math.max(1, cells));
    const dur = Math.min(0.75, 0.12 + a * 0.06);
    const gain = Math.min(0.2, 0.05 + a * 0.015);
    const top = Math.min(6000, 1200 + a * 380);
    if (erase) hiss(o, 'bandpass', top, 260, dur, gain, 0, 1.2);
    else hiss(o, 'bandpass', 280, top, dur, gain, 0, 1.2);
    VOICE[famFor(ch, erase)](o, teamPitch(ch), 0.8, dur * 0.75);
    note('fill', `${ch}:${cells}`);
  },
  /* a selection cleared */
  erase() {
    if (!on() || !free('put', 25)) return;
    VOICE.erase(out(), 0.9, 1.1, 0);
    note('erase');
  },
  /* stamps and pastes dropped in place */
  drop() {
    if (!on() || !free('put', 25)) return;
    const o = out();
    VOICE.wall(o, 1, 0.8, 0);
    osc(o, 'sine', 600, 0.06, 0.06, 0.02, 900);
    note('drop');
  },
  /* undo blips down, redo blips up */
  undo() {
    if (!on() || !free('hist', 40)) return;
    osc(out(), 'sine', 880, 0.06, 0.08, 0, 587);
    note('undo');
  },
  redo() {
    if (!on() || !free('hist', 40)) return;
    osc(out(), 'sine', 587, 0.06, 0.08, 0, 880);
    note('redo');
  },
  /* a button linked to a gate, or two portals paired */
  link() {
    if (!on() || !free('put', 25)) return;
    const o = out();
    osc(o, 'sine', 988, 0.05, 0.06);
    osc(o, 'sine', 1319, 0.07, 0.06, 0.045);
    note('link');
  },
  /* the Pointer picked something: a soft, short tick (a touch higher when adding to the selection) */
  select(add = false) {
    if (!on() || !free('select', 30)) return;
    osc(out(), 'sine', add ? 1568 : 1319, 0.035, 0.045);
    note(add ? 'select:add' : 'select');
  },
  /* saved or published: a small happy chord, rolled from the bottom */
  saved() {
    if (!on() || !free('saved', 300)) return;
    const o = out();
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      osc(o, 'triangle', f, 0.6, 0.05, i * 0.04);
      osc(o, 'sine', f * 2, 0.3, 0.012, i * 0.04);
    });
    note('saved');
  },
};
