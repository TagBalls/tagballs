/* The open groups as cards (Play with friends, pages/PlayWithFriends.tsx, and the top bar's group item, ui/groupChip.tsx
   NavGroup): the group's look and name, what it plays and whether it's in a game, its size; the card opens it (Join, or
   Open for your own), Spectate is the one separate control. */
import { lineLabel } from '../../shared/maps';
import { groupTitle, type GroupListing } from '../../shared/groups';
import { navigate } from '../lib/router';
import { useMe } from '../lib/me';
import { Flair, Link, RowLink } from './bits';
import { IconLock } from './icons';

/* a listed group: what it's doing, and what it plays */
export const groupStatus = (g: GroupListing) => (!g.game ? 'Waiting' : g.game.warmup ? 'Game lobby' : 'In game');
export const groupWhat = (g: GroupListing) => {
  if (g.game) return [g.game.kind === 'public' ? 'Public game' : 'Custom game', g.game.map].filter(Boolean).join(' · ');
  return [g.mode === 'public' ? (g.queue && g.queue !== 'any' ? lineLabel(g.queue) : 'Any game') : 'Custom game', g.mode === 'public' ? '' : g.map].filter(Boolean).join(' · ');
};

export function GroupRow({ g, mine, onGo }: { g: GroupListing; mine: boolean; onGo?: () => void }) {
  const live = !!g.game && !g.game.warmup;
  /* under 13: no watching a game hosted on someone's computer (/h/: server/hosted.ts refuses it too) */
  const kid = !!useMe()?.kid;
  const watch = g.game?.watch && !(kid && g.game.watch.startsWith('/h/')) ? g.game.watch : '';
  const go = (to: string) => {
    onGo?.();
    navigate(to);
  };
  /* (the card is the target: it opens the group; a group with a password isn't joinable from here, its link or code is) */
  const open = !g.locked || mine;
  return (
    <div
      className={`panel games-row groups-row${open ? ' games-card has-row-link' : ''}`}
      data-testid="group-row"
      role={open ? 'button' : undefined}
      tabIndex={open ? 0 : undefined}
      /* (a click on the link or a button is theirs) */
      onClick={open ? (e) => !(e.target as HTMLElement).closest('a, button') && go(`/group/${g.code}`) : undefined}
      onKeyDown={open ? (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(`/group/${g.code}`); } } : undefined}
    >
      { }
      {open && <RowLink to={`/group/${g.code}`} onNav={onGo} />}
      <span className="groups-av">{g.leader?.flair ? <Flair id={g.leader.flair} size={20} /> : <span>{g.leader?.name[0]?.toUpperCase() ?? '?'}</span>}</span>
      <div className="games-main">
        <div className="games-title">
          {g.locked && <span className="groups-lock" title="Password" aria-label="Password"><IconLock size={14} /></span>}
          <b className={g.leader?.plus && !g.name ? 'plus-name' : undefined}>{groupTitle(g.name, g.leader?.name)}</b>
          <span className={`pill ${live ? 'green' : 'gray'}`}>{groupStatus(g)}</span>
        </div>
        <span className="muted small">{g.name && g.leader ? `${g.leader.name} · ${groupWhat(g)}` : groupWhat(g)}</span>
      </div>
      <div className="games-people">
        <b>{g.size}</b>/{g.max}
      </div>
      <div className="games-actions">
        {watch && <Link to={watch} className="btn sm ghost" onClick={(e) => e.stopPropagation()} onNav={onGo}>Spectate</Link>}
        {open && <span className="games-go-cue" data-testid="group-row-join">{mine ? 'Open' : 'Join'}</span>}
      </div>
    </div>
  );
}
