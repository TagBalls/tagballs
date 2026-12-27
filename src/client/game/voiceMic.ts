import { getVoiceSettings, setVoiceSettings, subscribeVoiceSettings } from '../lib/voiceSettings';
import { audioOut, holdAwake } from './sound';
import { pickMic, type MicInfo } from '../lib/micPick';
import { VOICE_FOLLOW_LIVE } from '../../shared/voiceFollowLive';

const BASE: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
/* an Auto-picked microphone whose level stays under this (RMS; a live mic's noise floor is far above it) for this
   long is dead */
const DEAD_LEVEL = 2e-5;
const DEAD_MS = 1500;
const DEAD_STEP_MS = 100;

/* a device's name without the browser's "Default - " */
const cleanLabel = (l: string | undefined) => (l ?? '').replace(/^Default - /, '');

function rms(an: AnalyserNode, buf: Float32Array<ArrayBuffer>) {
  an.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

class Mic {
  stream: MediaStream | null = null;
  track: MediaStreamTrack | null = null;
  /* the last open's time (ms), and whether the browser said no (no permission or no microphone) */
  openMs = 0;
  denied = false;
  /* what's open now: the device it opened on ('' = the default) and whether Auto picked it */
  deviceId = '';
  autoPicked = false;
  /* the device open now as it compares on a device change: its id, or the system default's name */
  private openSig = '';
  /* the microphones the browser listed last */
  private inputs: MicInfo[] = [];
  /* a reopen on its way, and another asked for meanwhile */
  private swapping: Promise<void> | null = null;
  private again = false;
  private deadTimer: ReturnType<typeof setInterval> | undefined;
  private want: Promise<MediaStreamTrack | null> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private buf = new Float32Array(512);
  private listening = false;
  /* each open's number: a release moves it on, so an open still on its way when it lands is stopped, not used */
  private gen = 0;
  private cancelWant: (() => void) | null = null;
  /* asked for and not let go since (an open still on its way checks it when it lands) */
  private wanted = false;
  private subs = new Set<() => void>();

  /* the audio context (its first start is slow), before the first press; nothing that touches a device */
  warm() {
    this.audioCtx();
  }

  /* from the first open on: the device list again when a device comes or goes, and a microphone picked by hand */
  private listen() {
    if (this.listening) return;
    this.listening = true;
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.onDevices());
    /* a microphone picked by hand (Settings, the pill's menu): an open one moves to it */
    let dev = getVoiceSettings().device;
    subscribeVoiceSettings(() => {
      const d = getVoiceSettings().device;
      if (d === dev) return;
      dev = d;
      this.denied = false;
      void this.switchDevice();
    });
  }

  /* a device came or went: Auto picks again, and an open microphone follows the choice */
  async onDevices() {
    this.auto = null;
    await this.autoDevice().catch(() => '');
    this.emit();
    if (VOICE_FOLLOW_LIVE) await this.follow();
  }

  /* the open microphone onto the current choice, when that's another device now (or its track ended) */
  async follow() {
    if (!this.wanted) return;
    if (this.want) await this.want;
    if (!this.wanted || !this.stream) return;
    const target = this.effective(getVoiceSettings().device || (await this.autoDevice()));
    if (this.isOpen && this.sigOf(target) === this.openSig) return;
    /* (the same device under another name, its id for the default's: kept, not opened again) */
    if (this.isOpen && target && this.physical() === target) return;
    await this.reacquire();
  }

  /* a picked microphone that isn't plugged in now opens the default instead (ids show once names do) */
  private effective(id: string) {
    if (!id || !this.inputs.some((d) => d.deviceId)) return id;
    return this.inputs.some((d) => d.deviceId === id) ? id : '';
  }
  /* how a device compares across a device change: its id, or for the default the device behind it now */
  private sigOf(id: string) {
    if (id) return id;
    const d = this.inputs.find((x) => x.deviceId === 'default') ?? this.inputs[0];
    return `default:${d ? d.label || d.deviceId : ''}`;
  }

  /* open the microphone again on the current choice and swap it in for the old one (which stops after) */
  private reacquire(relist = false): Promise<void> {
    if (this.swapping) {
      this.again = true;
      return this.swapping;
    }
    this.swapping = (async () => {
      if (relist) {
        this.auto = null;
        await this.autoDevice().catch(() => '');
      }
      do {
        this.again = false;
        const vs = getVoiceSettings();
        const gen = this.gen;
        const got = await this.getMic(this.effective(vs.device || (await this.autoDevice())));
        if (!this.wanted || gen !== this.gen) {
          got?.stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (!got) {
          /* nothing to open: keep a live one, else it's gone */
          if (!this.isOpen) {
            this.drop();
            this.denied = true;
            this.emit();
          }
          return;
        }
        this.adopt(got.stream, got.id, !vs.device);
      } while (this.again);
    })().finally(() => {
      this.swapping = null;
    });
    return this.swapping;
  }

  /* a new stream becomes the microphone: its level meter, the ended watch, the dead watch; the old one stops after
     the connections have the new track (emit: voiceTalk.ts re-routes) */
  private adopt(stream: MediaStream, id: string, auto: boolean) {
    const old = this.stream;
    this.src?.disconnect();
    this.src = null;
    this.analyser = null;
    this.stream = stream;
    this.track = stream.getAudioTracks()[0] ?? null;
    this.deviceId = id;
    this.autoPicked = auto;
    this.openSig = this.sigOf(id);
    this.denied = false;
    /* (Auto's pick, kept for next time: a device that shows up later never takes over) */
    const used = auto ? this.physical() : undefined;
    if (used && used !== getVoiceSettings().lastMic) setVoiceSettings({ lastMic: used });
    const track = this.track;
    track?.addEventListener?.('ended', () => {
      if (this.track !== track) return;
      /* (the device list is stale now: listed again first, so Auto and the default are what's plugged in) */
      if (VOICE_FOLLOW_LIVE && this.wanted) void this.reacquire(true);
      else this.emit();
    });
    const ctx = this.audioCtx();
    if (ctx && this.track) {
      try {
        this.src = ctx.createMediaStreamSource(stream);
        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 512;
        this.src.connect(this.analyser);
      } catch {
        this.analyser = null;
      }
    }
    if (auto && id) this.watchDead(id);
    this.emit();
    if (old && old !== stream) old.getTracks().forEach((t) => t.stop());
  }

  /* the device the open track is on: its id, or for the browser's default the listed device of the same name */
  private physical(): string | undefined {
    const t = this.track;
    if (!t) return undefined;
    const id = t.getSettings?.().deviceId;
    if (id && id !== 'default' && id !== 'communications') return id;
    return this.inputs.find((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label && d.label === t.label)?.deviceId;
  }

  /* the page's one audio context (game/sound.ts's), held awake while voice uses it (until rest) */
  private hold: (() => void) | null = null;
  audioCtx() {
    if (!this.ctx) {
      try {
        this.ctx = audioOut().c;
      } catch {
        return null;
      }
    }
    if (!this.hold) this.hold = holdAwake();
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /* open (or keep) the microphone: its track, or null when the browser says no or it was let go first. After a no,
     only a fresh ask (a key press: `fresh`) asks the browser again: never a loop of asks, each of which can wake a
     device */
  open(fresh = false): Promise<MediaStreamTrack | null> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.denied && !fresh) return Promise.resolve(null);
    this.wanted = true;
    if (this.track && this.track.readyState === 'live') return Promise.resolve(this.track);
    if (this.swapping) return this.swapping.then(() => (this.isOpen ? this.track : null));
    if (this.want) return this.want;
    this.listen();
    const t0 = performance.now();
    const gen = ++this.gen;
    const inner = (async () => {
      const vs = getVoiceSettings();
      /* Auto: not a Bluetooth headset's microphone when there's another */
      const knew = this.auto !== null;
      let got = await this.getMic(this.effective(vs.device || (await this.autoDevice())));
      /* the first open ever (no names yet) took the default: a headset's? the better one instead */
      if (got && gen === this.gen && !vs.device && !knew && this.auto === null) {
        const better = await this.autoDevice(true);
        const used = got.stream.getAudioTracks()[0]?.getSettings().deviceId;
        if (better && better !== used) {
          const g2 = await this.getMic(better);
          if (g2) {
            got.stream.getTracks().forEach((t) => t.stop());
            got = g2;
          }
        }
      }
      /* let go while it opened (a permission prompt, or a phone waking, can take a while): stopped at once */
      if (gen !== this.gen || !this.wanted) {
        got?.stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      this.want = null;
      this.cancelWant = null;
      if (!got) {
        this.denied = true;
        this.emit();
        return null;
      }
      this.openMs = Math.round(performance.now() - t0);
      this.adopt(got.stream, got.id, !vs.device);
      return this.track;
    })();
    this.want = new Promise<MediaStreamTrack | null>((res) => {
      this.cancelWant = () => res(null);
      inner.then(res, () => res(null));
    });
    this.emit();
    return this.want;
  }

  /* an open on its way (the pill says Connecting) */
  get connecting() {
    return !!this.want;
  }

  /* An Auto pick that stays at digital silence for DEAD_MS is dead: remembered, and the next best one opens. */
  private watchDead(device: string) {
    clearInterval(this.deadTimer);
    let quiet = 0;
    this.deadTimer = setInterval(() => {
      if (this.deviceId !== device || !this.isOpen) return clearInterval(this.deadTimer);
      /* (a suspended audio context reads silence from any microphone: not counted) */
      if (this.ctx?.state !== 'running') return;
      if (this.level() > DEAD_LEVEL) return clearInterval(this.deadTimer);
      quiet += DEAD_STEP_MS;
      if (quiet < DEAD_MS) return;
      clearInterval(this.deadTimer);
      const dead = getVoiceSettings().deadMics ?? [];
      if (!dead.includes(device)) setVoiceSettings({ deadMics: [...dead, device].slice(-8) });
      this.auto = null;
      void this.switchDevice();
    }, DEAD_STEP_MS);
  }

  /* one microphone by id ('' = the browser's default) and the id it opened on; a picked device that's gone falls back
     to the default */
  private async getMic(device: string): Promise<{ stream: MediaStream; id: string } | null> {
    try {
      return { stream: await navigator.mediaDevices.getUserMedia({ audio: device ? { ...BASE, deviceId: { exact: device } } : BASE, video: false }), id: device };
    } catch (e) {
      const name = (e as Error)?.name;
      if (device && (name === 'OverconstrainedError' || name === 'NotFoundError' || name === 'NotReadableError')) {
        /* (Auto's pick without it, not simply the default, which can be a phone that just showed up) */
        const next = pickMic(this.inputs.filter((d) => d.deviceId !== device), getVoiceSettings().deadMics ?? []);
        const stream = await navigator.mediaDevices.getUserMedia({ audio: next ? { ...BASE, deviceId: { exact: next } } : BASE, video: false }).catch(() => null);
        return stream ? { stream, id: next } : null;
      }
      return null;
    }
  }

  /* the microphone Auto picks now ('' = the browser's default), from the device list (kept until it changes) */
  private auto: string | null = null;
  autoLabel = '';
  async autoDevice(fresh = false): Promise<string> {
    if (this.auto !== null && !fresh) return this.auto;
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      const infos: MicInfo[] = list.map((d) => ({ deviceId: d.deviceId, label: d.label }));
      this.inputs = infos;
      const id = pickMic(infos, getVoiceSettings().deadMics ?? [], getVoiceSettings().lastMic);
      /* (no names yet: ask again next time) */
      this.auto = infos.some((d) => d.label) ? id : null;
      const shown = list.find((d) => d.deviceId === (id || 'default')) ?? list.find((d) => d.deviceId === id);
      this.autoLabel = cleanLabel(shown?.label);
      return id;
    } catch {
      return '';
    }
  }

  /* stop it after `ms` (the push to talk key went up), unless it's asked for again first */
  releaseSoon(ms: number) {
    if (this.timer !== undefined || (!this.stream && !this.want)) return;
    this.timer = setTimeout(() => this.release(), ms);
  }

  /* A track of pure silence (from the audio context), on each connection while you aren't talking, so the stream
     never stops: a stream that stops and starts is played late (the listener's jitter buffer grows on each gap;
     measured about a second after a few lines) and a swap to the microphone is heard at once. Costs a few kbps per
     connection; never a microphone. */
  private silent: MediaStreamTrack | null = null;
  private zero: ConstantSourceNode | null = null;
  silence(): MediaStreamTrack | null {
    if (this.silent?.readyState === 'live') return this.silent;
    const ctx = this.audioCtx();
    if (!ctx) return null;
    try {
      /* (a destination with nothing feeding it sends no packets at all: a constant 0 keeps frames, and packets,
         flowing) */
      const dest = ctx.createMediaStreamDestination();
      const zero = ctx.createConstantSource();
      zero.offset.value = 0;
      zero.connect(dest);
      zero.start();
      this.zero = zero;
      this.silent = dest.stream.getAudioTracks()[0] ?? null;
    } catch {
      this.silent = null;
    }
    return this.silent;
  }

  /* Voice off altogether (its last connection gone, voiceTalk.ts remove): the silent track stopped and the context let
     sleep, so voice draws nothing and holds no audio device until it's used again; the next
     silence() or open() wakes it (audioCtx). */
  rest() {
    this.release();
    try {
      this.zero?.stop();
      this.zero?.disconnect();
    } catch {
      /* already stopped */
    }
    this.zero = null;
    this.silent?.stop();
    this.silent = null;
    /* (voice off: a no from the browser is forgotten; turned on again, a press asks once more) */
    this.denied = false;
    /* (the context sleeps once nothing else plays: game/sound.ts) */
    this.hold?.();
    this.hold = null;
  }

  /* every track stopped: the browser's microphone light goes off and a headset goes back to full quality */
  release() {
    clearTimeout(this.timer);
    this.timer = undefined;
    clearInterval(this.deadTimer);
    this.wanted = false;
    /* (an open on its way: dropped now, its stream stopped if it still arrives, and its promise answers null) */
    this.gen++;
    this.want = null;
    const cancel = this.cancelWant;
    this.cancelWant = null;
    cancel?.();
    this.drop();
    this.emit();
  }
  private drop() {
    const s = this.stream;
    this.src?.disconnect();
    this.src = null;
    this.analyser = null;
    this.stream = null;
    this.track = null;
    this.openSig = '';
    s?.getTracks().forEach((t) => t.stop());
  }

  get isOpen() {
    return !!this.track && this.track.readyState === 'live';
  }

  /* the microphone's level now (RMS, 0 to 1); 0 when it's closed */
  level() {
    return this.analyser ? rms(this.analyser, this.buf) : 0;
  }

  /* a new input device picked (or Auto's pick went dead): an open microphone moves to it, still on the connections */
  async switchDevice() {
    if (!this.wanted || (!this.stream && !this.want)) return;
    if (this.want) await this.want;
    if (this.wanted && this.stream) await this.reacquire();
  }

  /* the microphone's name: the one open now, else the one that would open */
  deviceName() {
    const named = (id: string) => cleanLabel(this.inputs.find((d) => d.deviceId === id)?.label);
    if (this.isOpen) return (this.deviceId && named(this.deviceId)) || cleanLabel(this.track?.label) || named('default');
    const id = getVoiceSettings().device;
    if (id) return named(id);
    return this.autoLabel;
  }

  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }
  private emit() {
    this.subs.forEach((s) => s());
  }
}

export const mic = new Mic();
/* tests (scripts/voice-e2e.mjs) */
if (import.meta.env?.DEV && typeof window !== 'undefined') (window as unknown as { __tbMic?: Mic }).__tbMic = mic;
