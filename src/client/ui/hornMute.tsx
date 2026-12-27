/* Mute horn / Unmute horn for one player (lib/hornMute.ts): only their horn's sound, for you. Beside Mute chat in the
   player's menu (ui/playerMenu.tsx) and card in a game (ui/social.tsx); the Friends page lists the muted horns. */
import { useMe } from '../lib/me';
import { isHornMuted, setHornMuted, useHornMutes } from '../lib/hornMute';
import { t } from '../../i18n/t/common';
import { IconSound, IconSoundOff } from './icons';

export function HornMuteButton({ player, className = '' }: { player: { id?: number; user?: string; name: string; bot?: boolean }; className?: string }) {
  useHornMutes();
  const me = useMe();
  if (player.bot || (!player.user && player.id === undefined) || (player.user && me && me.name.toLowerCase() === player.user.toLowerCase())) return null;
  const on = isHornMuted(player);
  return (
    <button
      type="button"
      className={`btn sm ghost ign-btn horn-mute${on ? ' on' : ''} ${className}`}
      data-testid="horn-mute"
      aria-pressed={on}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        setHornMuted(player, !on);
      }}
    >
      {on ? <IconSound size={15} /> : <IconSoundOff size={15} />}
      {on ? t('common.hornMute.unmute') : t('common.hornMute.mute')}
    </button>
  );
}
