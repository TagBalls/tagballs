/* Settings > Voice (voice chat, shared/voice.ts; game/voiceTalk.ts) and the Esc menu's Voice rows. On by default:
   nothing here opens the microphone (push to talk opens it only while the key is down; the mic test is in Audio).
   Kept in this browser (lib/voiceSettings.ts); the keys and who you muted follow the account. Devices and the voice
   volume: Settings > Sound > Audio (ui/audioSettings.tsx); the microphone can be picked here too. */
import { useMe } from '../lib/me';
import { useSettings } from '../lib/settings';
import { TALK_LEVEL_DEFAULT, VOICE_DEFAULTS, setVoiceMutedName, setVoiceSettings, talkLevelOf, talkSliderOf, useVoiceSettings } from '../lib/voiceSettings';
import { canPickOutput } from '../lib/audioOut';
import { VOICE_MSG } from '../../shared/voice';
import { KeyBinds } from './keybinds';
import { MIC_TIP, MicLevel, MicSelect, OutputSelect, useDevices } from './audioSettings';
import { talk } from '../game/voiceTalk';
import './voice.css';

export function VoiceSettingsCard() {
  const vs = useVoiceSettings();
  const s = useSettings();
  const me = useMe();
  const dev = useDevices(vs.on);
  const signedOut = me === null;
  const changed = vs.mode !== VOICE_DEFAULTS.mode || vs.sensitivity !== VOICE_DEFAULTS.sensitivity || (vs.talkLevel ?? TALK_LEVEL_DEFAULT) !== TALK_LEVEL_DEFAULT || vs.hearAll === false;
  const muted = s.voiceMuted ?? [];

  return (
    <section className="panel set-card voice-set" data-testid="voice-settings">
      <div className="set-head">
        <h2>Voice</h2>
        <button className="btn ghost sm" disabled={!changed} onClick={() => setVoiceSettings({ mode: VOICE_DEFAULTS.mode, sensitivity: VOICE_DEFAULTS.sensitivity, talkLevel: TALK_LEVEL_DEFAULT, hearAll: true })}>
          Reset to default
        </button>
      </div>
      <label className="toggle first has-tip" data-tip="Talk with your team and group in games.">
        <span>
          Voice chat
          {/* (a guest listens in games: server/voice.ts) */}
          {signedOut && <small>{VOICE_MSG.guestTalk}</small>}
        </span>
        <input type="checkbox" checked={vs.on} onChange={(e) => setVoiceSettings({ on: e.target.checked })} />
        <i />
      </label>
      {vs.on && !signedOut && (
        <>
          <div className="voice-row has-tip" data-tip="Push to talk: others hear you only while you hold the Talk key. Open mic: they hear you whenever you speak.">
            <span>Talk</span>
            <div className="seg" role="radiogroup" aria-label="Talk">
              <button role="radio" aria-checked={vs.mode === 'ptt'} className={vs.mode === 'ptt' ? 'on' : ''} title="Others hear you only while you hold the Talk key" onClick={() => setVoiceSettings({ mode: 'ptt' })}>Push to talk</button>
              <button role="radio" aria-checked={vs.mode === 'open'} className={vs.mode === 'open' ? 'on' : ''} title="Others hear you whenever you speak" onClick={() => setVoiceSettings({ mode: 'open' })}>Open mic</button>
            </div>
          </div>
          {vs.mode === 'ptt' ? (
            <div className="voice-row voice-key has-tip" data-tip="The key you hold to talk. Tap it to stay on.">
              <span>Talk key</span>
              <KeyBinds only={['voice']} />
            </div>
          ) : (
            <>
              <label className="range has-tip" data-tip="How loud you must speak before the open mic sends your voice.">
                <span>Sensitivity</span>
                <input type="range" min={0} max={1} step={0.05} value={vs.sensitivity} onChange={(e) => setVoiceSettings({ sensitivity: Number(e.target.value) })} />
                <b>{Math.round(vs.sensitivity * 100)}%</b>
              </label>
              <MicLevel dev={dev} mark />
            </>
          )}
          <label className="range has-tip" data-tip="How loud you must be to show as talking to the others." data-testid="voice-threshold">
            <span>Talking threshold</span>
            <input type="range" min={0} max={1} step={0.02} value={talkSliderOf(vs.talkLevel ?? TALK_LEVEL_DEFAULT)} onChange={(e) => setVoiceSettings({ talkLevel: talkLevelOf(Number(e.target.value)) })} />
            <b>{Math.round(talkSliderOf(vs.talkLevel ?? TALK_LEVEL_DEFAULT) * 100)}%</b>
          </label>
          <div className="voice-row voice-key has-tip" data-tip="The key that switches who hears you: Team, Group or All.">
            <span>Channel key</span>
            <KeyBinds only={['voiceChannel']} />
          </div>
          <label className="toggle has-tip" data-tip="Hear players talking to everyone in the game, not just your team." data-testid="voice-hear-all">
            <span>Hear All channel</span>
            <input type="checkbox" checked={vs.hearAll !== false} onChange={(e) => setVoiceSettings({ hearAll: e.target.checked })} />
            <i />
          </label>
          <div className="voice-row voice-key has-tip" data-tip="The key that mutes and unmutes your microphone.">
            <span>Mute mic key</span>
            <KeyBinds only={['micMute']} />
          </div>
          <div className="voice-row has-tip" data-tip={MIC_TIP} data-testid="voice-mic">
            <span>Microphone</span>
            <MicSelect dev={dev} />
          </div>
          <div className="voice-row has-tip" data-tip="Your speakers or headphones, the mic test and the voice volume, on the Sound tab.">
            <span>Microphone and output</span>
            <a className="btn ghost sm" href="#sound">Audio</a>
          </div>
          {muted.length > 0 && (
            <div className="voice-row voice-muted has-tip" data-tip="Players you muted. Click a name to hear them again." data-testid="voice-muted">
              <span>Muted voices</span>
              <span className="voice-muted-list">
                {muted.map((n) => (
                  <button key={n} className="btn ghost sm" onClick={() => setVoiceMutedName(n, false)} aria-label={`Unmute ${n}`}>{n} ✕</button>
                ))}
              </span>
            </div>
          )}
          <p className="muted small voice-note">Audio goes straight between players and is never recorded.</p>
        </>
      )}
    </section>
  );
}

/* Quick settings (ui/gmQuick.tsx): Voice, its volume, slid to 0 for off (like Game music and Horns), then the devices */
export function VoiceEscRow() {
  const vs = useVoiceSettings();
  const me = useMe();
  const dev = useDevices(vs.on && !!me);
  if (!me) return null;
  return (
    <>
      <label className="range has-tip" data-tip="How loud other players' voices are. All the way down turns voice off." data-testid="esc-voice">
        <span>Voice</span>
        <input type="range" min={0} max={1} step={0.05} value={vs.on ? vs.volume : 0} onChange={(e) => { const v = Number(e.target.value); setVoiceSettings(v > 0 ? { volume: v, on: true } : { on: false }); }} />
        <b>{vs.on ? `${Math.round(vs.volume * 100)}%` : 'Off'}</b>
      </label>
      {vs.on && (
        <>
          <label className="gm-switch has-tip" data-tip="Nobody hears you until you turn it off." data-key="micMuted" data-testid="esc-micmute">
            <span>Mute my mic</span>
            <input type="checkbox" checked={!!vs.micMuted} onChange={(e) => talk.setMicMuted(e.target.checked)} />
            <i />
          </label>
          <div className="gm-row voice-esc-mic" title={MIC_TIP} data-testid="esc-mic">
            <span>Microphone</span>
            <MicSelect dev={dev} />
          </div>
        </>
      )}
      {canPickOutput() && (
        <div className="gm-row voice-esc-mic" title="Where every sound plays: speakers or headphones" data-testid="esc-out">
          <span>Output</span>
          <OutputSelect dev={dev} />
        </div>
      )}
    </>
  );
}
