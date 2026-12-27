/* Ignore / Unignore for a player (lib/ignore.ts). Ignoring a friend asks whether to remove them too, keeping them
 unless you say so. */
import { useState } from 'react';
import { useMe } from '../lib/me';
import { isHiddenPlayer, isHiddenUser, setIgnored, useIgnores } from '../lib/ignore';
import { useFriends } from '../lib/social';
import { useRelation } from '../lib/social';

const IconMute = ({ size = 14, off }: { size?: number; off?: boolean }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z" />
    {off && <path d="M4 3.5 20 20.5" />}
  </svg>
);

/* Scoreboard rows: the mark of a player whose chat you muted, in the message button's place (same 20 px, so the
   row never changes width). One click unmutes. A blocked player's mark only says so (unblock from their profile).
   null when they are not muted. */
export function MutedMark({ player }: { player: { id: number; user?: string; name: string; bot?: boolean } }) {
  useIgnores();
  const rel = useRelation(player.user);
  const [busy, setBusy] = useState(false);
  if (!isHiddenPlayer(player)) return null;
  if (rel === 'blocked') {
    return (
      <span className="sb-muted" data-tip="Blocked" aria-label={`${player.name} is blocked`} role="img" data-testid="sb-muted">
        <IconMute size={13} off />
      </span>
    );
  }
  return (
    <button
      type="button"
      className="sb-muted"
      data-testid="sb-muted"
      data-tip="Muted. Click to unmute"
      aria-label={`Unmute chat ${player.name}`}
      aria-pressed
      disabled={busy}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        setBusy(true);
        void setIgnored(player, false).catch(() => {}).finally(() => setBusy(false));
      }}
    >
      <IconMute size={13} off />
    </button>
  );
}

/* chat: labeled Mute chat (in games, beside Mute voice) */
export function IgnoreButton({ player, mini, className = '', chat }: { player: { id?: number; user?: string; name: string }; mini?: boolean; className?: string; chat?: boolean }) {
  useIgnores();
  const me = useMe();
  const friends = useFriends();
  const rel = useRelation(player.user);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  if (me === undefined || rel === 'self' || rel === 'blocked') return null;
  const on = player.user
    ? me
      ? !!friends?.ignored.some((u) => u.name.toLowerCase() === player.user!.toLowerCase())
      : isHiddenUser(player.user)
    : isHiddenPlayer({ id: player.id ?? -1 });
  const run = async (next: boolean, unfriend = false) => {
    setBusy(true);
    setAsk(false);
    await setIgnored(player, next, unfriend).catch(() => {});
    setBusy(false);
  };
  const click = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!on && rel === 'friend') return setAsk(true);
    void run(!on);
  };
  if (ask) {
    return (
      <span className={`ign-ask ${className}`} onClick={(e) => e.stopPropagation()}>
        <span>Remove from friends too?</span>
        <button className="btn sm primary" autoFocus onClick={() => run(true)}>Keep</button>
        <button className="btn sm ghost" onClick={() => run(true, true)}>Remove</button>
      </span>
    );
  }
  /* shown as Mute: you stop seeing their chat, emotes and horns (lib/ignore.ts) */
  const label = `${on ? 'Unmute' : 'Mute'}${chat ? ' chat' : ''}`;
  if (mini) {
    return (
      <button type="button" className={`ign-mini${on ? ' on' : ''} ${className}`} disabled={busy} onClick={click} title={label} aria-label={`${label} ${player.name}`} aria-pressed={on}>
        <IconMute off={on} />
      </button>
    );
  }
  return (
    <button type="button" className={`btn sm ghost ign-btn${on ? ' on' : ''} ${className}`} disabled={busy} onClick={click}>
      <IconMute size={15} off={on} />
      {label}
    </button>
  );
}
