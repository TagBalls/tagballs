/* Quick settings (pages/Play.tsx GameMenu: the gear in the game's corner and on the Esc scoreboard): one short panel of
   what people change mid-game, each applying at once: sound and mute, game music, voice and the mic, netcode, the
   Server chip (for the next game), quality, frame rate, frames and ping, the view (Play.tsx GmView), names, replays and full screen. All settings opens the Settings page: an online game keeps running
   behind it (lib/gameKeep.ts), a game in this tab only (the Sandbox) opens it in a new tab. */
import { useEffect, useState, type ReactNode } from 'react';
import { setSettings, type Settings } from '../lib/settings';
import { gameMusicPlays } from '../lib/musicWhere';
import { isMuted, onMuteChange, toggleMute } from '../game/muteState';
import { setVolume } from '../game/sound';
import { NetcodeRow, RegionChip } from './serverNear';
import { VoiceEscRow } from './voiceSettings';
import { LazyMusicPicks } from './musicLazy';
import { useHudStore } from '../game/useClient';
import { autoLevel, autoNotch, autoPlain } from '../game/autoNotch';
import { AUTO_CALM } from '../../shared/clientPerfLive';
import { groupById, myPetMode, petPlayLabel, switchValue } from '../lib/visualToggles';
import { fullScreenOk, toggleFullScreen, useFullScreen } from '../lib/fullScreen';
import { isTouch } from '../lib/device';
import { plainClick } from '../lib/navClick';

import './hud.css';
import { BACKDROP_TIP, EVENT_MSGS_TIP, FRAME_RATE_TIP, NETCODE_TIP, QUALITY_TIP } from '../lib/settingTips';
import { FrameRateSelect } from './frameRateSelect';

export function GmQuick({ s, view, onAll, newTab }: { s: Settings; view: ReactNode; onAll: () => void; newTab?: boolean }) {
  const [muted, setMutedNow] = useState(isMuted);
  /* (AUTO2) what Auto has turned down right now */
  const autoLine = useHudStore(autoNotch);
  useEffect(() => onMuteChange(setMutedNow), []);
  const fs = useFullScreen();
  const names = groupById('others').items.find((i) => i.key === 'showNames');
  /* (the end-of-game finale: Play.tsx; Space or Esc skip one) */
  const replays = groupById('effects').items.find((i) => i.key === 'showReplays');
  return (
    <div className="gm-quick" data-testid="gm-quick">
      <section className="gm-group" data-group="sound">
        <h3>Sound</h3>
        <div className="gmq-sound">
          <label className="range has-tip" data-tip="How loud the game is.">
            <span>Sound</span>
            <input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => { setSettings({ volume: Number(e.target.value) }); setVolume(Number(e.target.value)); }} />
            <b>{Math.round(s.volume * 100)}%</b>
          </label>
          <button type="button" className={`btn sm${muted ? ' on' : ''}`} data-testid="gmq-mute" aria-pressed={muted} title="Silence every sound until you unmute" onClick={() => toggleMute()}>{muted ? 'Unmute' : 'Mute'}</button>
        </div>
        <label className="range has-tip" data-tip="How loud the music is in games. All the way down turns it off.">
          <span>Game music</span>
          {/* (down to 0 is game music off, up from 0 on; the site's music and its volume as they were: lib/musicWhere.ts) */}
          <input type="range" min={0} max={1} step={0.05} value={gameMusicPlays(s) ? s.musicVolume : 0} onChange={(e) => { const v = Number(e.target.value); setSettings(v > 0 ? { musicVolume: v, musicOn: true } : { musicOn: false }); }} />
          <b>{gameMusicPlays(s) ? `${Math.round(s.musicVolume * 100)}%` : 'Off'}</b>
        </label>
        {/* what plays, Next, genres, streamer safe (ui/musicPicks.tsx) */}
        <LazyMusicPicks tid="gmq-music" />
        {/* voice, its mic and output (ui/voiceSettings.tsx); the channel shows on the voice pill */}
        <VoiceEscRow />
      </section>
      <section className="gm-group" data-group="game">
        <h3>Game</h3>
        {/* (what each choice feels like is its hover text: lib/settingTips.ts) */}
        <NetcodeRow s={s} className="range" tip={NETCODE_TIP} />
        {/* Find a game's regions and While you wait (ui/joinerSheet.tsx), for the next game */}
        <div className="gm-row gmq" title="The server for your next game">
          <span>Server</span>
          <RegionChip testid="gmq-region-chip" />
        </div>
        <div className="gm-row">
          <span>Quality</span>
          <div className="seg" role="radiogroup" aria-label="Quality">
            {(['auto', 'high', 'medium', 'low'] as const).map((q) => (
              <button key={q} role="radio" className={`has-tip tip-lines${(s.quality ?? 'auto') === q ? ' on' : ''}`} aria-checked={(s.quality ?? 'auto') === q} data-tip={QUALITY_TIP[q]} onClick={() => setSettings({ quality: q })}>
                {q === 'auto' ? `Auto (${autoLevel(autoLine)})` : q[0].toUpperCase() + q.slice(1)}
              </button>
            ))}
          </div>
        </div>
        {(s.quality ?? 'auto') === 'auto' && (autoLine || AUTO_CALM) && <div className="gm-row gm-auto-line" data-testid="gm-auto-line"><span>{autoLine ? autoPlain(autoLine) : 'Auto: full picture'}</span></div>}
        {/* the same Frame rate as Settings > Display (ui/frameRateSelect.tsx), at once */}
        <div className="gm-row has-tip tip-lines" data-tip={FRAME_RATE_TIP} data-testid="gmq-frame-rate-row">
          <span>Frame rate</span>
          <FrameRateSelect value={s.frameRate ?? 'auto'} testid="gmq-frame-rate" />
        </div>
        { }
        <div className="gm-row has-tip" data-tip={BACKDROP_TIP}>
          <span>Backdrop</span>
          
        </div>
        <div className="gm-row" title="Your frame rate and ping in the corner of the game">
          <span>Frames and ping</span>
          <div className="seg" role="radiogroup" aria-label="Frames and ping">
            {([false, true] as const).map((v) => (
              /* (the top-right ping meter's frame rate: Settings showFps, the Screen group's Frames and ping) */
              <button key={String(v)} role="radio" data-testid={v ? 'gmq-fps-on' : 'gmq-fps-off'} className={!!s.showFps === v ? 'on' : ''} aria-checked={!!s.showFps === v} onClick={() => setSettings({ showFps: v })}>
                {v ? 'On' : 'Off'}
              </button>
            ))}
          </div>
        </div>
        {/* Game event messages (lib/visualToggles.ts eventMsgsOn) */}
        <div className="gm-row" title={EVENT_MSGS_TIP}>
          <span>Game event messages</span>
          <div className="seg" role="radiogroup" aria-label="Game event messages">
            {([false, true] as const).map((v) => (
              <button key={String(v)} role="radio" data-testid={v ? 'gmq-events-on' : 'gmq-events-off'} className={!!s.eventMsgs === v ? 'on' : ''} aria-checked={!!s.eventMsgs === v} onClick={() => setSettings({ eventMsgs: v })}>
                {v ? 'On' : 'Off'}
              </button>
            ))}
          </div>
        </div>
        <div className="gm-switches">
          {names && (
            <label className="gm-switch has-tip" data-tip={names.hint} data-key="showNames">
              <span>{names.short ?? names.label}</span>
              <input type="checkbox" checked={switchValue(s, 'showNames')} onChange={(e) => setSettings({ showNames: e.target.checked })} />
              <i />
            </label>
          )}
          {replays && (
            <label className="gm-switch has-tip" data-tip={replays.hint} data-key="showReplays">
              <span>{replays.short ?? replays.label}</span>
              <input type="checkbox" checked={switchValue(s, 'showReplays')} onChange={(e) => setSettings({ showReplays: e.target.checked })} />
              <i />
            </label>
          )}
          {!isTouch() && fullScreenOk() && (
            <label className="gm-switch has-tip" data-tip="Fill the whole screen with the game." data-testid="gmq-fullscreen">
              <span>Full screen</span>
              <input type="checkbox" checked={fs} onChange={() => toggleFullScreen()} />
              <i />
            </label>
          )}
        </div>
        { }
        <label className="range gmq-pet has-tip" data-tip="How much your pet shows while you play, when Your pet is Faint." data-testid="gmq-pet-play">
          <span>Your pet in play</span>
          <input type="range" min={0} max={1} step={0.02} value={s.myPetPlay ?? 0.36} disabled={s.myPet === false || myPetMode(s) !== 'dim'} onChange={(e) => setSettings({ myPetPlay: Number(e.target.value) })} />
          <b>{petPlayLabel(s.myPetPlay ?? 0.36)}</b>
        </label>
      </section>
      {/* (the View row is the whole width, so its six fit) */}
      {view}
      <span className="gmq-foot">
        {newTab ? (
          <a href="/settings#display" target="_blank" rel="noopener" className="btn sm ghost gmq-all" data-testid="gm-all-settings">All settings ↗</a>
        ) : (
          /* a real link: Cmd, Ctrl or middle click opens Settings in a new tab mid-game (lib/navClick.ts) */
          <a href="/settings#display" className="btn sm ghost gmq-all" data-testid="gm-all-settings" onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); onAll(); }}>All settings</a>
        )}
      </span>
    </div>
  );
}
