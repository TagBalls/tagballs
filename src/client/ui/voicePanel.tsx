import { useEffect, useRef } from 'react';
import { talk, useTalk } from '../game/voiceTalk';
import { useVoice } from '../game/voice';
import { setVoiceMutedName, setVoiceSettings, useVoiceSettings, voiceMutedName } from '../lib/voiceSettings';
import { usePeople } from '../lib/voiceNow';
import { getSettings, keyLabel, useSettings } from '../lib/settings';
import { Clean } from '../lib/cleanText';
import { VOICE_CHANNEL_LABEL, VOICE_MSG, VOICE_TO } from '../../shared/voice';
import { useMe } from '../lib/me';
import { IconLock } from './icons';
import { OutputSelect, meterPos, micName, useDevices } from './audioSettings';
import './voice.css';
import { CallSection } from './callSection';


/* the microphone part: its level while you talk (voice's own microphone: nothing is opened for it) and the
   microphones to pick from once their names show; then where voices play, and how loud. A guest (listen: true) gets
   only where voices play and how loud: no microphone is ever opened or listed for one */
function MicPart({ listen }: { listen?: boolean }) {
  const vs = useVoiceSettings();
  const dev = useDevices();
  const t = useTalk();
  const level = t.talking ? t.level : 0;
  const err = t.err;
  const named = dev.mics.some((d) => d.label);
  const dead = vs.deadMics ?? [];
  const pick = (device: string) => setVoiceSettings({ device });
  if (listen) {
    return (
      <div className="vp-mic" data-testid="mic-menu">
        <div className="vp-out" data-testid="vp-output"><OutputSelect dev={dev} /></div>
        <label className="vp-vol">
          <span>Volume</span>
          <input type="range" min={0} max={1} step={0.05} value={vs.volume} onChange={(e) => setVoiceSettings({ volume: Number(e.target.value) })} aria-label="Voice volume" data-testid="vp-volume" />
        </label>
      </div>
    );
  }
  return (
    <div className="vp-mic" data-testid="mic-menu">
      <div className="voice-menu-meter">
        <span className="voice-meter" aria-hidden><b style={{ width: `${Math.round(meterPos(level) * 100)}%` }} /></span>
        {err && <small className="voice-err">{err}</small>}
      </div>
      {named && (
      <label className={`voice-menu-opt${!vs.device ? ' on' : ''}`}>
        <input type="radio" name="voice-mic" checked={!vs.device} onChange={() => pick('')} />
        <span>{dev.autoName ? `Auto: ${dev.autoName}` : 'Auto'}</span>
      </label>
      )}
      {named && dev.mics.map((d, i) => (
        <label key={d.deviceId} className={`voice-menu-opt${vs.device === d.deviceId ? ' on' : ''}`}>
          <input type="radio" name="voice-mic" checked={vs.device === d.deviceId} onChange={() => pick(d.deviceId)} />
          <span>{micName(d, i, dead)}</span>
        </label>
      ))}
      <div className="vp-out" data-testid="vp-output"><OutputSelect dev={dev} /></div>
      <label className="vp-vol">
        <span>Volume</span>
        <input type="range" min={0} max={1} step={0.05} value={vs.volume} onChange={(e) => setVoiceSettings({ volume: Number(e.target.value) })} aria-label="Voice volume" data-testid="vp-volume" />
      </label>
    </div>
  );
}

export function VoicePanel({ onClose, where }: { onClose: () => void; where: 'nav' | 'pill' }) {
  const t = useTalk();
  const vs = useVoiceSettings();
  const people = usePeople();
  const { voice } = useVoice();
  useSettings();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as Element)?.closest?.('[data-voice-opener]') && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose]);
  const inGame = t.channel === 'team' || t.channel === 'all' || t.channel === 'nearby';
  /* a guest listens: no way to talk here, the mic shown locked with a sign-in link (server/api.ts guestIce) */
  const guest = useMe() === null;
  /* (the badge's channel used to switch Team and All on a click; the badge now opens this panel, so the switch is here) */
  const chKey = getSettings().keys.voiceChannel?.[0];
  return (
    <div
      ref={box}
      className={`voice-menu vp vp-${where}`}
      role="dialog"
      aria-label="Voice"
      data-testid="voice-panel"
      onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => !(e.target as Element).closest?.('input[type=range], select') && e.preventDefault()}
      onPointerUp={(e) => { const el = (e.target as Element).closest?.('input[type=range]'); if (el) setTimeout(() => (el as HTMLElement).blur(), 0); }}
      onChange={(e) => (e.target as Element).tagName === 'SELECT' && (e.target as HTMLElement).blur()}
    >
      {/* voice chat on or off: off, this browser joins no voice at all (no microphone asked for, no connection) */}
      <label className="voice-menu-opt vp-on">
        <input type="checkbox" checked={vs.on} onChange={(e) => setVoiceSettings({ on: e.target.checked })} data-testid="vp-voice-on" />
        <span>Voice chat</span>
      </label>
      {/* a call with chosen friends (ui/callPanel.tsx) */}
      <CallSection />
      <div className="vp-head">
        <span>{t.channel === 'call' ? 'Voice in your call' : t.channel === 'all' ? 'Voice with everyone' : `Voice with your ${VOICE_TO[t.channel] === 'people nearby' ? 'room' : VOICE_TO[t.channel]}`}</span>
        {t.choices.length ? (
          <button type="button" className={`voice-tag vp-ch-pick c-${t.channel}`} data-testid="vp-channel" title={chKey ? `Switch channel (${keyLabel(chKey)})` : 'Switch channel'} aria-label={`Voice channel: ${VOICE_CHANNEL_LABEL[t.channel]}, switch`} onClick={() => talk.cycle()}>{VOICE_CHANNEL_LABEL[t.channel]}</button>
        ) : (
          <span className={`voice-tag c-${t.channel}`} data-testid="vp-channel">{VOICE_CHANNEL_LABEL[t.channel]}</span>
        )}
      </div>
      {guest ? (
        <a className="vp-locked" href="/account" target="_blank" rel="noopener" data-testid="vp-signin-talk" title={VOICE_MSG.guestTalk}>
          <IconLock size={14} />
          <span>Sign in to talk</span>
        </a>
      ) : (
      <div className="seg vp-mode" role="radiogroup" aria-label="How you talk" data-testid="vp-mode">
        {(['ptt', 'open'] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={vs.mode === m} className={vs.mode === m ? 'on' : ''} data-mode={m} onClick={() => setVoiceSettings({ mode: m })}>{m === 'ptt' ? 'Hold to talk' : 'Open mic'}</button>
        ))}
      </div>
      )}
      <div className="vp-toggles">
        {!guest && (
          <label className="voice-menu-opt">
            <input type="checkbox" checked={!!vs.micMuted} onChange={(e) => talk.setMicMuted(e.target.checked)} data-testid="mic-menu-mute" />
            <span>Mute my mic</span>
          </label>
        )}
        <label className="voice-menu-opt">
          <input type="checkbox" checked={vs.muteAll} onChange={(e) => setVoiceSettings({ muteAll: e.target.checked })} data-testid="vp-mute-all" />
          <span>Mute all</span>
        </label>
        {inGame && (
          <label className="voice-menu-opt">
            <input type="checkbox" checked={!!vs.muteTeam} onChange={(e) => setVoiceSettings({ muteTeam: e.target.checked })} data-testid="vp-mute-team" />
            <span>Mute team</span>
          </label>
        )}
        {t.choices.length > 0 && (
          <label className="voice-menu-opt">
            <input type="checkbox" checked={vs.hearAll !== false} onChange={(e) => setVoiceSettings({ hearAll: e.target.checked })} data-testid="vp-hear-all" />
            <span>Hear All channel</span>
          </label>
        )}
        {voice?.nbo && (
          <label className="voice-menu-opt">
            <input type="checkbox" checked={voice.nb} onChange={(e) => voice.setNearby(e.target.checked)} data-testid="vp-nearby" />
            <span>Nearby voice here</span>
          </label>
        )}
      </div>
      {/* (a call's people are in its own section above) */}
      {people.length > 0 && t.channel !== 'call' && (
        <ul className="vp-people" aria-label="In voice">
          {people.map((p) => {
            const mine = !!p.user && voiceMutedName(p.user);
            return (
              <li key={p.key} className={`vp-person${p.talking ? ' talking' : ''}${p.muted ? ' muted' : ''}`} data-testid="vp-person">
                <b className={`vp-av c-${p.ch}`} aria-hidden>{(p.name[0] ?? '?').toUpperCase()}</b>
                <span className="vp-name"><Clean name text={p.name} /></span>
                <span className={`voice-tag c-${p.ch}`}>{VOICE_CHANNEL_LABEL[p.ch]}</span>
                {p.user && (
                  <button type="button" className={`vp-mute${mine ? ' on' : ''}`} aria-pressed={mine} onClick={() => setVoiceMutedName(p.user!, !mine)} data-testid="vp-mute">
                    {mine ? 'Unmute' : 'Mute'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <MicPart listen={guest} />
      <a className="voice-menu-link" href="/settings#sound" target="_blank" rel="noopener">Audio settings ↗</a>
    </div>
  );
}
