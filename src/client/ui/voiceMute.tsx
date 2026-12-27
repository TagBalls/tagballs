/* Mute voice / Unmute voice for one account (player menu, profile card and page, the Esc menu's list): their voice
   is silent for you and shows no talking mark, kept with your account (lib/voiceSettings.ts). Separate from Mute chat
   (ui/IgnoreButton.tsx). Its own small file: player cards are on every page. */
import { useSettings } from '../lib/settings';
import { setVoiceMutedName, useVoiceSettings, voiceMutedName } from '../lib/voiceSettings';
import { useMe } from '../lib/me';
import type { PlayerInfo } from '../../shared/protocol';
import { IconMic, IconMicOff } from './icons';

/* mini: just the icon (the Esc menu's list) */
export function VoiceMuteButton({ p, mini }: { p: Pick<PlayerInfo, 'user'> & { bot?: boolean; name?: string }; mini?: boolean }) {
  const vs = useVoiceSettings();
  const me = useMe();
  useSettings();
  if (!vs.on || !me || p.bot || !p.user || p.user.toLowerCase() === me.name.toLowerCase()) return null;
  const on = voiceMutedName(p.user);
  const label = on ? 'Unmute voice' : 'Mute voice';
  if (mini) {
    return (
      <button type="button" className={`ign-mini voice-mute-mini${on ? ' on' : ''}`} title={label} aria-label={`${label}${p.name ? ` ${p.name}` : ''}`} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); setVoiceMutedName(p.user!, !on); }}>
        {on ? <IconMicOff size={14} /> : <IconMic size={14} />}
      </button>
    );
  }
  return (
    <button type="button" className={`btn sm ghost ign-btn${on ? ' on' : ''}`} aria-pressed={on} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); setVoiceMutedName(p.user!, !on); }}>
      {on ? <IconMic size={15} /> : <IconMicOff size={15} />}
      {label}
    </button>
  );
}
