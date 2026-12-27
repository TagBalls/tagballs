/* A notification's row in the bell's panel (ui/Bell.tsx loads it when the panel opens). */
import { api } from '../lib/api';
import type { Note } from '../../shared/social';
import { Avatar, messageUser, shown } from './social';
import { Flair, Link } from './bits';

import { TeamNoteActions, teamNoteText } from './teams';
import { ShareNoteActions } from './mapFiles';
import { IconLock } from './icons';
import { localWhen } from '../lib/reminders';
import { useMe } from '../lib/me';
import { IconBell } from './Bell';
import { useState } from 'react';

const ago = (t: number) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export function Row({ n, go, answer, close }: { n: Note & { answered?: string }; go: (to: string) => void; answer: (n: Note, a: 'accept' | 'decline') => void; close: () => void }) {
  const me = useMe();
  const a = n.actor;
  const who = a ? <b>{shown(a)}</b> : null;
  const profile = a ? `/u/${encodeURIComponent(a.name)}` : '';
  let text: React.ReactNode = null;
  let click: (() => void) | null = null;
  let to: string | null = null;
  let actions: React.ReactNode = null;
  switch (n.kind) {
    case 'request':
      text = n.answered === 'accept' ? <>You and {who} are friends</> : n.answered === 'decline' ? <>Declined {who}</> : <>{who} sent you a friend request</>;
      to = profile;
      if (n.pending && !n.answered)
        actions = (
          <>
            <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); answer(n, 'accept'); }}>Accept</button>
            <button className="btn sm ghost" onClick={(e) => { e.stopPropagation(); answer(n, 'decline'); }}>Decline</button>
          </>
        );
      break;
    case 'accepted':
      text = <>{who} accepted your friend request</>;
      to = profile;
      break;
    case 'message':
      text = (n.count ?? 1) > 1 ? <>{n.count} new messages from {who}</> : <>New message from {who}</>;
      click = () => {
        close();
        messageUser(a!.name);
      };
      break;
    case 'invite':
      /* someone's map (mapShares.ts): edit or view it with them */
      if (n.share) {
        const sh = n.share;
        text = <>{who} invited you to {sh.role === 'editor' ? 'edit' : 'view'} <b>{sh.map}</b></>;
        if (sh.active) to = `/editor?draft=${sh.doc}`;
        actions = <ShareNoteActions share={sh} go={go} />;
        break;
      }
      /* teams (ui/teams.tsx): a team invite, a scrim challenge, a scrim that's on */
      if (n.team) {
        text = teamNoteText(n, who);
        to = n.join ?? '/teams';
        actions = <TeamNoteActions n={n} go={go} />;
        break;
      }
      text = n.join?.startsWith('/group/') ? <>{who} invited you to {n.map || 'their group'}</> : <>{who} invited you to a game{n.map ? ` on ${n.map}` : ''}</>;
      click = () => {
        close();
        messageUser(a!.name);
      };
      if (n.join) actions = <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); go(n.join!); }}>Join</button>;
      break;
    case 'notice':
      /* a reminder (server/reminders.ts): its time in your zone and words, as of now */
      text = n.tpl && typeof n.when === 'number' ? localWhen(n.tpl, n.when) : n.text;
      if (n.join) to = n.join!;
      break;
    case 'gift':
      text = (
        <>
          {who} sent you <b>{n.item}</b>{n.wish ? ' from your wishlist' : ''}
          {n.private && <span className="bell-private" title="Only you see it"><IconLock size={11} /> Private</span>}
          {n.text && <span className="bell-quote">“{n.text}”</span>}
        </>
      );
      /* ♥ Thanks: once, a short notice to the giver (server/notify.ts) */
      if (a) actions = <GiftThanks n={n} />;
      if (n.join && !n.join.startsWith('/store?tab=fun')) to = n.join!;
      else if (me) {
        const fun = undefined;
        to = `/u/${encodeURIComponent(me.name)}?tab=collection${''}`;
      }
      break;
    case 'wall':
      text = (
        <>
          {(n.count ?? 1) > 1 ? <>{n.count} new posts from {who} on your wall</> : <>{who} posted on your wall</>}
          {n.text && <span className="bell-quote">“{n.text}”</span>}
        </>
      );
      if (n.join) to = n.join!;
      else if (me) to = `/u/${encodeURIComponent(me.name)}?tab=shouts`;
      break;
    case 'forum':
      /* forum posts (server/forumHome.ts): one row per thread while unread */
      text = (
        <>
          {(n.count ?? 1) > 1 ? <>{n.count} new posts in <b>{n.title}</b></> : <>{who ?? 'TagBalls'} {n.why === 'mention' ? 'mentioned you in' : n.why === 'reply' ? 'replied to your post in' : 'posted in'} <b>{n.title}</b></>}
          {(n.count ?? 1) === 1 && n.text && <span className="bell-quote">“{n.text}”</span>}
        </>
      );
      if (n.join) to = n.join!;
      break;
    case 'call':
      text = n.text;
      if (n.join) actions = <button className="btn sm primary" onClick={(e) => { e.stopPropagation(); go(n.join!); }}>Spectate</button>;
      break;
  }
  if (to) click = null;
  return (
    <div
      className={`bell-row${n.read ? '' : ' unread'}${click || to ? ' clickable' : ''}`}
      role={click ? 'button' : undefined}
      tabIndex={click ? 0 : undefined}
      onClick={click ?? undefined}
      onKeyDown={(e) => click && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), click())}
    >
      {/* (the link covers the row; its buttons sit above it, bell.css) */}
      {to && <Link to={to} className="bell-row-link" aria-labelledby={`bell-t-${n.id}`} onClick={close} />}
      {a ? <Avatar u={a} size={18} /> : n.flair ? <span className="fr-avatar bell-site"><Flair id={n.flair} size={18} /></span> : <span className="fr-avatar bell-site"><IconBell size={17} /></span>}
      <div className="bell-body">
        <span className="bell-text" id={`bell-t-${n.id}`}>{text}</span>
        <span className="bell-time">{ago(n.at)}</span>
        {actions && <div className="bell-actions">{actions}</div>}
      </div>
    </div>
  );
}

function GiftThanks({ n }: { n: Note }) {
  const [done, setDone] = useState(!!n.thanked);
  const [busy, setBusy] = useState(false);
  if (done) return <span className="bell-thanked" data-testid="gift-thanked">♥ Thanked</span>;
  return (
    <button className="btn sm" data-testid="gift-thanks" disabled={busy} onClick={(e) => {
      e.stopPropagation();
      setBusy(true);
      api(`/notifications/${n.id}/thanks`, { method: 'POST' }).then(() => setDone(true)).catch(() => setBusy(false));
    }}>♥ Thanks</button>
  );
}

/* "Desktop notifications": asks the browser when turned on. In the bell's footer and on the Settings page. */
