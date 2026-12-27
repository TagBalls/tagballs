/* Voice chat on screen (game/voice.ts, game/groupVoice.ts, game/voiceTalk.ts):
   - VoiceHud: the pill in a game's top left (Hold K to talk, Talking to team, Listening, or why voice stopped), the
     channel picker (Team, Group, All, Nearby) and Mute all voice. The pill's mic opens the voice panel
     (ui/voicePanel.tsx), the same as the top bar's.
   - VoiceList: under the pill, everyone in the channel with you, talkers on top in green, muted ones marked, anyone
     voice can't reach on this network marked (ui/voiceNav.tsx HudVoiceList).
   - GroupVoicePill: the same pill on the group page (the group channel only).
   - SpeakingMark / MemberSpeakingMark: a small mark beside a name while that player talks, in their channel's look
     (Tab, chat, the Esc menu, the group page: ui/voiceMark.tsx); useMemberMark (ui/voiceMark.tsx) lights the member's
     row on the group page.
   - VoiceMuteButton: Mute voice / Unmute voice for one account (player menu, profile card, Esc menu); separate from
     Mute chat (ui/IgnoreButton.tsx). */
import { useState, useSyncExternalStore } from 'react';
import type { GameClient } from '../game/client';
import { useVoice } from '../game/voice';
import { useGroupVoice } from '../game/groupVoiceStore';
import { talk, useTalk, type TalkView } from '../game/voiceTalk';
import { mic } from '../game/voiceMic';
import { VoicePanel } from './voicePanel';
import { keyLabel, useSettings } from '../lib/settings';
import { setVoiceSettings, useVoiceSettings } from '../lib/voiceSettings';
import { useMe } from '../lib/me';
import { HudVoiceList } from './voiceNav';
import { useVoiceNow } from '../lib/voiceNow';
import { markFor } from '../lib/voiceMarks';
import { VoiceMarkSpan } from './voiceMark';
import { avatarOf } from '../../shared/avatars';
import { FFA_PALETTE } from '../../shared/ffaColors';
import { VOICE_CHANNEL_LABEL, VOICE_MSG, VOICE_TO } from '../../shared/voice';
import { IconLock, IconMic, IconMicOff, IconSound, IconSoundOff } from './icons';
import './voice.css';
import { useRelayNote } from '../lib/relayNote';

/* the pill's words (nobody on your channel yet shows by the pill's look, not a sentence: Pill) */
function pillLabel(t: TalkView, key: string, open: boolean) {
  if (t.err) return t.err;
  if (t.locked) return VOICE_MSG.unlock;
  if (!t.may) return 'Listening';
  if (t.muted) return 'Muted';
  if (t.connecting) return 'Connecting';
  const to = VOICE_TO[t.channel];
  if (t.latched) return `Mic on to ${to}, tap ${key} to stop`;
  if (t.talking) return `Talking to ${to}`;
  if (open) return 'Open mic';
  return key ? `Hold ${key} to talk, tap to keep on` : 'Set a talk key';
}

/* the microphone's name (the one open now, else the one that would open), for the mic button's tooltip */
const useMicName = () => useSyncExternalStore((cb) => mic.subscribe(cb), () => mic.deviceName());

/* (guest: listens through the relay (server/api.ts guestIce), with a locked "Sign in to talk" in the mic's place that
   opens sign-in in a new tab, the game keeps running; without relay servers (guest listening off, none set up) the
   room refuses one and the pill is a small "Sign in to use voice"; the relay held back (a network's limit, the relay
   down): the reason, no voice) */
function Pill({ t, starting, error, hint, guest }: { t: TalkView; starting?: boolean; error?: string; hint?: string; guest?: boolean }) {
  const vs = useVoiceSettings();
  const micLabel = useMicName();
  const s = useSettings();
  const [menu, setMenu] = useState(false);
  const key = s.keys.voice?.[0] ? keyLabel(s.keys.voice[0]) : '';
  const label = error ?? (starting ? 'Voice' : pillLabel(t, key, vs.mode === 'open'));
  const live = !error && !starting;
  const canMute = live && t.may;
  /* nobody on your channel can hear you yet: the alone look (a dashed edge), said only in the tooltip */
  const alone = canMute && !t.muted && t.reach === 0;
  const muted = canMute && t.muted;
  /* (a microphone on its way: the mic button gives it up) */
  const cancel = canMute && !t.muted && !!t.connecting;
  return (
    <div className={`voice-pill ch-${t.channel}${t.talking ? ' talking' : ''}${alone ? ' alone' : ''}${live && t.locked ? ' locked' : ''}${error || t.err ? ' err' : ''}${live && !t.may ? ' listen' : ''}${muted ? ' self-muted' : ''}`} title={hint ?? (alone ? VOICE_MSG.nobody : undefined)} data-testid="voice-pill">
      {error && guest && error === VOICE_MSG.guest ? (
        /* (a guest has no relay servers, so no voice: shared/voice.ts "Whose browsers connect") */
        <a className="voice-signin-talk" href="/account" target="_blank" rel="noopener" data-testid="voice-signin-use" title={VOICE_MSG.guest}>
          <IconMicOff size={14} />
          Sign in to use voice
        </a>
      ) : live && guest ? (
        <a className="voice-signin-talk" href="/account" target="_blank" rel="noopener" data-testid="voice-signin-talk" title={VOICE_MSG.guestTalk}>
          <IconLock size={13} />
          Sign in to talk
        </a>
      ) : canMute ? (
        <button
          type="button"
          className={`voice-self${muted ? ' on' : ''}`}
          aria-pressed={muted}
          title={cancel ? 'Cancel' : muted ? 'Unmute my mic' : 'Mute my mic'}
          aria-label={cancel ? 'Cancel' : muted ? 'Unmute my mic' : 'Mute my mic'}
          data-testid="voice-self"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (cancel ? talk.cancel() : talk.setMicMuted(!t.muted))}
        >
          {muted ? <IconMicOff size={15} /> : <IconMic size={15} />}
        </button>
      ) : <IconMicOff size={15} />}
      {menu && live && <VoicePanel where="pill" onClose={() => setMenu(false)} />}
      {live ? (
        <button
          type="button"
          className="voice-body"
          aria-haspopup="dialog"
          aria-expanded={menu}
          aria-label="Voice settings"
          title={micLabel ? `Voice settings (microphone: ${micLabel})` : 'Voice settings'}
          data-voice-opener
          data-testid="voice-body"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setMenu((m) => !m)}
        >
          <span className="voice-label">{label}</span>
          <span className={`voice-ch only c-${t.channel}`} data-testid="voice-channel">{VOICE_CHANNEL_LABEL[t.channel]}</span>
        </button>
      ) : error && guest && error === VOICE_MSG.guest ? null : <span className="voice-label">{label}</span>}
      {live && (
        <button
          type="button"
          className={`voice-muteall${vs.muteAll ? ' on' : ''}`}
          aria-pressed={vs.muteAll}
          title={vs.muteAll ? 'Unmute voice' : 'Mute all voice'}
          aria-label={vs.muteAll ? 'Unmute voice' : 'Mute all voice'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setVoiceSettings({ muteAll: !vs.muteAll })}
        >
          {vs.muteAll ? <IconSoundOff size={15} /> : <IconSound size={15} />}
        </button>
      )}
    </div>
  );
}

function VoiceOff() {
  return (
    <button type="button" className="voice-off" data-testid="voice-off" title="Turn voice chat on" onMouseDown={(e) => e.preventDefault()} onClick={() => setVoiceSettings({ on: true })}>
      <IconMicOff size={14} />
      <span>Voice off</span>
    </button>
  );
}

/* someone in voice here is out of reach: without a TURN relay, voice connects only people who chose each other
   (shared/voice.ts, "Whose browsers connect") */
function FriendsOnly() {
  /* (the relay held back for a while: why, and when it's back: lib/relayNote.ts) */
  const why = useRelayNote();
  return (
    <span className="voice-peer voice-fo" role="status" data-testid="voice-friends-only">
      {why ?? VOICE_MSG.friendsOnly}
    </span>
  );
}

/* the pill, your own state (the top left's second row, Play.tsx .hud-tl-row) */
export function VoiceHud({ hidden }: { client?: GameClient; hidden?: boolean }) {
  const vs = useVoiceSettings();
  const { voice, view } = useVoice();
  const t = useTalk();
  const g = useGroupVoice();
  const me = useMe();
  /* (a guest listens: the pill with "Sign in to talk" in the mic's place) */
  if (!hidden && !vs.on) return <VoiceOff />;
  if (hidden || ((!voice || view.status === 'off') && !g.on)) return null;
  const error = voice && view.status === 'error' ? view.err ?? 'Voice is off' : undefined;
  return (
    <div className="voice-hud" data-testid="voice-hud">
      <Pill t={t} starting={!!voice && view.status === 'starting' && !g.on} error={error} hint={!t.may ? view.why ?? g.why : undefined} guest={me === null} />
      {(t.channel === 'group' ? g.fo : view.status === 'on' && view.fo) && <FriendsOnly />}
    </div>
  );
}

/* under the pill: everyone in the channel with you, talkers on top (ui/voiceNav.tsx HudVoiceList), and anyone voice
   couldn't reach on this network marked */
export function VoiceList({ client, hidden }: { client: GameClient; hidden?: boolean }) {
  const { voice, view } = useVoice();
  const t = useTalk();
  const g = useGroupVoice();
  const me = useMe();
  const vn = useVoiceNow();
  if (hidden || ((!voice || view.status === 'off') && !g.on)) return null;
  const roomOn = !!voice && view.status === 'on';
  /* (the active channel's: the game's here, the group's when that's the one) */
  const failed = new Set(t.channel === 'group' ? g.peers.filter((p) => p.state === 'failed').map((p) => `g${p.id}`) : roomOn ? view.peers.filter((p) => p.state === 'failed').map((p) => `r${p.id}`) : []);
  const pl = client.me;
  /* your picture: a picked one, else your ball in your color (as game/voice.ts gives everyone else's) */
  const look = pl ? { av: pl.av ? `p:${pl.av}` : avatarOf({ skin: pl.skin, color: pl.fc !== undefined ? FFA_PALETTE[pl.fc]?.key : '' }), flair: pl.flair } : {};
  const name = pl?.name ?? me?.name;
  const you = name ? { name, ...look, ch: t.channel, talking: vn.speaking, muted: t.may && t.muted, level: vn.level } : null;
  return <HudVoiceList you={you} failed={failed} />;
}

/* the group page's pill and who's talking (the group channel) */
export function GroupVoicePill() {
  const g = useGroupVoice();
  const t = useTalk();
  const vs = useVoiceSettings();
  const me = useMe();
  if (me && !vs.on) return <div className="voice-hud grp-voice" data-testid="group-voice"><VoiceOff /></div>;
  if (!g.on) return null;
  const talking = g.peers.filter((p) => p.speaking);
  return (
    <div className="voice-hud grp-voice" data-testid="group-voice">
      <Pill t={t} hint={!t.may ? g.why : undefined} />
      {g.fo && <FriendsOnly />}
      {g.peers.some((p) => p.state === 'failed') && (
        <span className="voice-peer failed" role="status">
          {g.peers.filter((p) => p.state === 'failed').map((p) => p.name).join(', ')}: {VOICE_MSG.noNet}
        </span>
      )}
      {talking.length > 0 && <span className="voice-sr" role="status">{talking.map((p) => p.name).join(', ')} talking</span>}
    </div>
  );
}

const heardTalking = new Set<number>();
export function SpeakingMark({ id, chat }: { id: number; chat?: boolean }) {
  const { voice, view } = useVoice();
  if (!voice || view.status !== 'on' || (chat && id === voice.you)) return null;
  const ch = markFor(id, { you: voice.you, chat, marks: view.marks });
  if (ch) heardTalking.add(id);
  if (!ch && id !== voice.you && !heardTalking.has(id) && !view.peers.some((p) => p.id === id)) return null;
  return <VoiceMarkSpan ch={ch} pad={chat} />;
}

export { MemberSpeakingMark } from './voiceMark';
export { VoiceMuteButton } from './voiceMute';
