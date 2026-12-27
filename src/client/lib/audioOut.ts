/* The output device (speakers or a headset) every sound plays on: game sounds (game/sound.ts), music (game/music.ts),
   voice (game/voiceMesh.ts) and the test sound here. Picked in Settings > Sound > Audio and the Esc menu's Sound tab
   (ui/audioSettings.tsx), kept in this browser (lib/voiceSettings.ts `output`: device ids are per browser).
   Needs setSinkId: Chrome and Edge route everything; Firefox has it on media elements only (music and voice, not the
   synthesized game sounds); Safari has none, so there the picker is left out and sound plays on the system default.
   Devices coming and going (shared/voiceFollowLive.ts): every element and context is pointed again (a picked output
   that's unplugged plays on the default until it's back), so AirPods connecting take the sound without a click. */
import { getVoiceSettings, subscribeVoiceSettings } from './voiceSettings';
import { VOICE_FOLLOW_LIVE } from '../../shared/voiceFollowLive';

type Sinkable = { setSinkId?: (id: string) => Promise<void> };

export const canPickOutput = () => typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
/* the outputs listed at the last device change (null: not listed yet), and a count of device changes */
let outs: string[] | null = null;
let gen = 0;
const devSubs = new Set<() => void>();
let watching = false;
function watchDevices() {
  if (watching || !VOICE_FOLLOW_LIVE || typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
  watching = true;
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    try {
      outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId).map((d) => d.deviceId);
    } catch {
      outs = null;
    }
    gen++;
    devSubs.forEach((f) => f());
  });
}

/* '' = the system default; a picked output that isn't plugged in now plays on the default */
export const outputId = () => {
  const id = getVoiceSettings().output;
  return id && outs?.length && !outs.includes(id) ? '' : id;
};

/* what each element or context was last pointed at, and at which device change (a change asks once; a rejected id
   isn't asked again and again until the devices change) */
const asked = new WeakMap<object, string>();

export function applySink(el: HTMLMediaElement) {
  const s = el as HTMLMediaElement & Sinkable;
  if (typeof s.setSinkId !== 'function') return;
  const id = outputId();
  if (asked.get(el) === `${id}#${gen}`) return;
  asked.set(el, `${id}#${gen}`);
  void s.setSinkId(id).catch(() => {});
}

export function applySinkCtx(ctx: AudioContext) {
  const c = ctx as AudioContext & Sinkable;
  if (typeof c.setSinkId !== 'function') return;
  const id = outputId();
  const was = asked.get(ctx);
  if (was === `${id}#${gen}`) return;
  asked.set(ctx, `${id}#${gen}`);
  if (was === undefined && id === '') return;
  void c.setSinkId(id).catch(() => {});
}

/* the output to use changed: another one picked, back to the default, or a device came or went */
export function onOutputChange(cb: () => void) {
  let was = outputId();
  const un = subscribeVoiceSettings(() => {
    const id = outputId();
    if (id === was) return;
    was = id;
    cb();
  });
  const unDev = onDevicesChange(() => {
    was = outputId();
    cb();
  });
  return () => {
    un();
    unDev();
  };
}

/* a device came or went (after the outputs are listed again) */
export function onDevicesChange(cb: () => void) {
  watchDevices();
  devSubs.add(cb);
  return () => void devSubs.delete(cb);
}

/* ---------- the test sound: a short two-note chime on the picked output ---------- */

function chime(ctx: BaseAudioContext, out: AudioNode, t0: number) {
  for (const [f, at] of [[660, 0], [880, 0.16]] as const) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t0 + at);
    g.gain.linearRampToValueAtTime(0.25, t0 + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + at + 0.4);
    o.connect(g).connect(out);
    o.start(t0 + at);
    o.stop(t0 + at + 0.45);
  }
}

/* 16-bit mono WAV bytes of a rendered buffer (the element path below) */
function toWav(b: AudioBuffer): ArrayBuffer {
  const data = b.getChannelData(0), out = new ArrayBuffer(44 + data.length * 2), v = new DataView(out);
  const str = (at: number, s: string) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + data.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, b.sampleRate, true);
  v.setUint32(28, b.sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 32767, true);
  return out;
}

/* a browser with setSinkId on media elements but not on audio contexts (Firefox): the chime rendered to a file and
   played from an element, which can be pointed at the output */
async function playChimeElement(id: string) {
  const rate = 48000;
  const off = new OfflineAudioContext(1, Math.round(rate * 0.7), rate);
  chime(off, off.destination, 0);
  const url = URL.createObjectURL(new Blob([toWav(await off.startRendering())], { type: 'audio/wav' }));
  const el = new Audio(url);
  await (el as HTMLMediaElement & Required<Sinkable>).setSinkId(id).catch(() => {});
  await el.play().catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
  URL.revokeObjectURL(url);
}

export async function playTestSound(): Promise<void> {
  if (typeof AudioContext === 'undefined') return;
  const id = outputId();
  const ctx = new AudioContext();
  const c = ctx as AudioContext & Sinkable;
  if (typeof c.setSinkId !== 'function' && id && canPickOutput()) {
    await ctx.close().catch(() => {});
    return playChimeElement(id);
  }
  if (typeof c.setSinkId === 'function' && id) await c.setSinkId(id).catch(() => {});
  await ctx.resume().catch(() => {});
  chime(ctx, ctx.destination, ctx.currentTime);
  await new Promise((r) => setTimeout(r, 700));
  await ctx.close().catch(() => {});
}
