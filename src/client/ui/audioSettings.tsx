/* Settings > Sound > Audio (and the Esc menu's Sound tab): the microphone voice uses, the output device every sound
   plays on, a live mic level with Test mic, a test sound, and the voice volume. Device choices are kept in this
   browser (lib/voiceSettings.ts: device ids are per browser).
   - Microphone: Auto (lib/micPick.ts: never a Bluetooth headset's microphone when there's another, so AirPods keep
     playing in full quality) or one by name. Names show once the browser has let this site use the microphone
     (after a mic test).
   - Output: where setSinkId exists (lib/audioOut.ts); the row is left out where it doesn't (Safari). */
import { useCallback, useEffect, useState } from 'react';
import { VOICE_MSG } from '../../shared/voice';
import { canPickOutput, playTestSound } from '../lib/audioOut';
import { isBluetoothMic, pickMic } from '../lib/micPick';
import { gateLevel, getVoiceSettings, setVoiceSettings, useVoiceSettings } from '../lib/voiceSettings';
import './voice.css';

/* the audio devices, and the microphone Auto picks now */
export function useDevices(on = true) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const list = useCallback(async () => {
    try {
      setDevices(await navigator.mediaDevices.enumerateDevices());
    } catch {
      setDevices([]);
    }
  }, []);
  useEffect(() => {
    if (!on) return;
    void list();
    const md = navigator.mediaDevices;
    md?.addEventListener?.('devicechange', list);
    return () => md?.removeEventListener?.('devicechange', list);
  }, [on, list]);
  /* (the browser's own Default and Communications entries repeat a real device) */
  const real = (k: MediaDeviceKind) => devices.filter((d) => d.kind === k && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  const inputs = devices.filter((d) => d.kind === 'audioinput');
  const autoId = pickMic(inputs, getVoiceSettings().deadMics ?? [], getVoiceSettings().lastMic);
  const autoDev = inputs.find((d) => d.deviceId === (autoId || 'default')) ?? inputs.find((d) => d.deviceId === autoId);
  const name = (d?: MediaDeviceInfo) => (d?.label ?? '').replace(/^Default - /, '');
  return { mics: real('audioinput'), outs: real('audiooutput'), autoId, autoName: name(autoDev), outName: name(devices.find((d) => d.kind === 'audiooutput' && d.deviceId === 'default')), list };
}
type Devices = ReturnType<typeof useDevices>;

/* a microphone's name in a list, with what to know about it */
export function micName(d: MediaDeviceInfo, i: number, dead: readonly string[]) {
  return (d.label || `Microphone ${i + 1}`) + (dead.includes(d.deviceId) ? ' (no signal)' : isBluetoothMic(d.label) ? ' (lowers headset sound)' : '');
}

export function MicSelect({ dev }: { dev: Devices }) {
  const vs = useVoiceSettings();
  return (
    <select value={vs.device} onChange={(e) => setVoiceSettings({ device: e.target.value })} aria-label="Microphone">
      <option value="">{dev.autoName ? `Auto: ${dev.autoName}` : 'Auto'}</option>
      {dev.mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{micName(d, i, vs.deadMics ?? [])}</option>)}
    </select>
  );
}

export function OutputSelect({ dev }: { dev: Devices }) {
  const vs = useVoiceSettings();
  if (!canPickOutput()) return null;
  return (
    <select value={vs.output} onChange={(e) => setVoiceSettings({ output: e.target.value })} aria-label="Output">
      <option value="">{dev.outName ? `Default: ${dev.outName}` : 'Default'}</option>
      {dev.outs.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Output ${i + 1}`}</option>)}
    </select>
  );
}

/* the microphone for the level meter, while the test runs (and the pill's microphone menu, ui/voiceHud.tsx) */
function useMicTest(on: boolean, device: string) {
  const [level, setLevel] = useState(0);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!on) return void setLevel(0);
    let stream: MediaStream | null = null, ctx: AudioContext | null = null, timer: ReturnType<typeof setInterval> | undefined, gone = false;
    (async () => {
      try {
        const base: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
        stream = await navigator.mediaDevices.getUserMedia({ audio: device ? { ...base, deviceId: { exact: device } } : base });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        setErr('');
        ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(512);
        timer = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let s = 0;
          for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
          setLevel(Math.sqrt(s / buf.length));
        }, 60);
      } catch {
        setErr(VOICE_MSG.noMic);
      }
    })();
    return () => {
      gone = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
    };
  }, [on, device]);
  return { level, err };
}

/* 0 to 1 on the meter for a level (RMS): the same curve as gateLevel, so the sensitivity mark lines up */
export const meterPos = (rms: number) => (rms <= 0.005 ? 0 : Math.min(1, Math.log(rms / 0.005) / Math.log(24)));

/* Mic level with Test mic (the microphone opens only while the test runs); mark: the open mic sensitivity line */
export function MicLevel({ dev, mark }: { dev: Devices; mark?: boolean }) {
  const vs = useVoiceSettings();
  const [testing, setTesting] = useState(false);
  const { level, err } = useMicTest(testing, vs.device || dev.autoId);
  /* (device names show once the browser has let this site use the microphone) */
  const relist = dev.list;
  useEffect(() => {
    if (testing && !err) void relist();
  }, [testing, err, relist]);
  const pos = meterPos(level), m = meterPos(gateLevel(vs.sensitivity));
  return (
    <>
      <div className="voice-row has-tip" data-tip="How loud your microphone hears you right now. Test mic to try it.">
        <span>Mic level</span>
        <span className="voice-meter-row">
          <span className="voice-meter" aria-hidden>
            <b style={{ width: `${Math.round(pos * 100)}%`, background: mark && pos < m ? 'rgba(255,255,255,.35)' : undefined }} />
            {mark && <i style={{ left: `${Math.round(m * 100)}%` }} />}
          </span>
          <button className="btn ghost sm" onClick={() => setTesting(!testing)}>{testing ? 'Stop test' : 'Test mic'}</button>
        </span>
      </div>
      {err && testing && <p className="small voice-err voice-note">{err}</p>}
    </>
  );
}

/* the Microphone row's hover text (here and in Settings > Voice) */
export const MIC_TIP = 'The microphone voice chat uses. Auto skips a headset’s mic, so AirPods keep their sound quality.';

export function AudioCard() {
  const vs = useVoiceSettings();
  const dev = useDevices();
  const [playing, setPlaying] = useState(false);
  const test = async () => {
    setPlaying(true);
    await playTestSound().catch(() => {});
    setPlaying(false);
  };
  return (
    <section className="panel set-card voice-set" data-testid="audio-settings">
      <div className="set-head">
        <h2>Audio</h2>
      </div>
      { }
      <div className="voice-row first has-tip" data-tip={MIC_TIP}>
        <span>Microphone</span>
        <MicSelect dev={dev} />
      </div>
      <div className="voice-row has-tip" data-tip="Where every sound plays: speakers or headphones. Test plays a sound there.">
        <span>Output</span>
        <span className="voice-meter-row">
          <OutputSelect dev={dev} />
          <button className="btn ghost sm" disabled={playing} onClick={() => void test()} data-testid="test-sound">Test</button>
        </span>
      </div>
      <MicLevel dev={dev} />
      <label className="range has-tip" data-tip="How loud other players' voices are.">
        <span>Voice volume</span>
        <input type="range" min={0} max={1} step={0.05} value={vs.volume} onChange={(e) => setVoiceSettings({ volume: Number(e.target.value) })} />
        <b>{Math.round(vs.volume * 100)}%</b>
      </label>
    </section>
  );
}
