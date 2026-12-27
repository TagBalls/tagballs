import { Suspense, lazy, useState } from 'react';
import { friendAction, openCard, useRelation, type CardPlayer } from '../lib/social';
import { useMe } from '../lib/me';
import { Link } from './bits';
import { Clean } from '../lib/cleanText';
import { agoText, type Presence, type Relation } from '../../shared/social';
import { gameStatusText } from '../lib/peopleWhere';

export type P = { size?: number };
export const Ico = ({ size = 16, children }: P & { children: React.ReactNode }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
export const IconUserPlus = (p: P) => <Ico {...p}><circle cx="9.5" cy="8" r="3.8" /><path d="M2.5 20c1.2-3.7 3.9-5.3 7-5.3 1.6 0 3 .4 4.2 1.2M18 13v6M15 16h6" /></Ico>;
export const IconUserCheck = (p: P) => <Ico {...p}><circle cx="9.5" cy="8" r="3.8" /><path d="M2.5 20c1.2-3.7 3.9-5.3 7-5.3 1.6 0 3 .4 4.2 1.2M15 16.5l2 2 4-4.5" /></Ico>;
export const IconUserClock = (p: P) => <Ico {...p}><circle cx="9.5" cy="8" r="3.8" /><path d="M2.5 20c1.2-3.7 3.9-5.3 7-5.3 1.2 0 2.3.2 3.3.7" /><circle cx="18" cy="17" r="3.5" /><path d="M18 15.5V17l1 .8" /></Ico>;

export const IconSend = (p: P) => <Ico {...p}><path d="M4 12 20 4l-6 16-3-7z" /><path d="m11 13 9-9" /></Ico>;

/* A small note in the toast corner: errors from friend actions and invites. */
export function note(text: string) {
  window.dispatchEvent(new CustomEvent('tb-social-note', { detail: text }));
}

const LABEL: Record<Relation, string> = { none: 'Add friend', outgoing: 'Requested', incoming: 'Accept', friend: 'Friends', blocked: 'Blocked', self: '' };

/* Add friend / Requested / Accept / Friends. `mini`: an icon button for dense tables. Guests see a sign-in link
 (when `guestHint`), or nothing. */
export function FriendButton({ name, mini, guestHint, className = '' }: { name: string; mini?: boolean; guestHint?: boolean; className?: string }) {
  const me = useMe();
  const rel = useRelation(name);
  const [busy, setBusy] = useState(false);
  if (me === undefined || rel === 'self') return null;
  if (!me) return guestHint ? <Link to="/account" className={`btn sm ghost fr-btn ${className}`}>Sign in to add friends</Link> : null;
  if (mini && rel === 'blocked') return null;
  const r: Relation = rel ?? 'none';
  const act = r === 'none' ? 'request' : r === 'incoming' ? 'accept' : null;
  const click = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!act) return;
    setBusy(true);
    try {
      await friendAction(act, name);
    } catch (err) {
      note((err as Error).message);
    }
    setBusy(false);
  };
  const label = LABEL[r];
  if (mini) {
    const Icon = r === 'friend' ? IconUserCheck : r === 'outgoing' ? IconUserClock : IconUserPlus;
    return (
      <button type="button" className={`fr-mini r-${r} ${className}`} disabled={!act || busy || rel === null} onClick={click} title={label} aria-label={`${label}: ${name}`}>
        <Icon size={14} />
      </button>
    );
  }
  const Icon = r === 'friend' ? IconUserCheck : r === 'outgoing' ? IconUserClock : IconUserPlus;
  return (
    <button type="button" className={`btn sm fr-btn r-${r}${act ? '' : ' ghost'} ${className}`} disabled={!act || busy || rel === null} onClick={click}>
      {r !== 'blocked' && <Icon size={15} />}
      {label}
    </button>
  );
}


/* A player's name: a button that opens their card. Accounts get the full card; bots and guests a small one. */
export function PlayerName({ player, className, children }: { player: Partial<CardPlayer> & { name: string }; className?: string; children?: React.ReactNode }) {
  const content = children ?? <Clean name text={player.name} />;
  /* a bot or a guest: a small card of its own (LiteCard): what they are, and a guest's Whisper and Mute */
  const x = player as Partial<CardPlayer> & { name: string; bot?: boolean; botLevel?: string };
  const p: CardPlayer = player.user ? (player as CardPlayer)
    : { user: '', name: x.name, flair: x.flair, lite: x.bot ? 'bot' : 'guest', id: x.id, botLevel: x.botLevel, skin: x.skin, team: x.team };
  return (
    <button
      type="button"
      className={`pname ${className ?? ''}`}
      /* keep focus where it is: in a game's chat, losing focus closes the chat before the click lands */
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        /* the card opens under the name (or above it near the bottom of the screen) */
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        openCard(p, { clientX: r.left, clientY: r.bottom });
      }}
    >
      {content}
    </button>
  );
}

/* Invite friends: the button now, the friends list and search when the real one (social.tsx) has loaded. A guest has
   none. */
const InviteReal = lazy(() => import('./social').then((m) => ({ default: m.InviteFriends })));
export function InviteFriends({ group }: { group?: string } = {}) {
  const me = useMe();
  if (!me) return null;
  return (
    <Suspense fallback={<div className="invite-friends"><button className="btn" data-testid="invite-open" aria-expanded={false}>{group ? 'Invite' : 'Invite friends'}</button></div>}>
      <InviteReal group={group} />
    </Suspense>
  );
}

/* lastOn: when an offline friend was last on (ms), shown instead of "Offline"; tip: more on hover (their last game) */
export function PresenceLine({ p, lastOn, tip }: { p: Presence; lastOn?: number | null; tip?: string }) {
  if (p.state === 'game') {
    /* what they're doing now: In a game: Capture the flag on Pocket (lib/peopleWhere.ts) */
    return <span className="fr-status game"><i />{gameStatusText(p)}</span>;
  }
  if (p.state === 'site') return <span className="fr-status site"><i />Online</span>;
  if (lastOn) return <span className="fr-status off" title={[new Date(lastOn).toLocaleString(), tip].filter(Boolean).join('\n')}><i />Last on {agoText(lastOn)}</span>;
  return <span className="fr-status off" title={tip}><i />Offline</span>;
}
