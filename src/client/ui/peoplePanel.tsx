import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { GameClient } from '../game/client';
import { setGroupPeople, joinGroup, useGroup } from '../lib/group';
import { useMe } from '../lib/me';
import { FRIENDS_POLL_MS, loadFriendsIfOlder, openCard, socialState, useSocial } from '../lib/social';
import { askLeaveFirst, navigate } from '../lib/router';
import { friendWhereOf, friendsOnline, memberWhere, PEOPLE_PER, type PeopleWay, type PeopleWhere } from '../lib/peopleWhere';
import { Avatar } from './avatar';
import { Clean } from '../lib/cleanText';
import { InviteToGroupButton } from './groupInvite';
import './peoplePanel.css';

/* the accounts playing or watching in this game (by account name, lower case) */
const hereNames = (client: GameClient) => new Set([...client.players.values()].flatMap((p) => (p.user && !p.bot ? [p.user.toLowerCase()] : [])));

async function goTo(way: PeopleWay): Promise<string | null> {
  if (way.kind === 'path') {
    /* (a seated player is asked before leaving where leaving costs something, as any way out: lib/router.ts) */
    navigate(way.to);
    return null;
  }
  /* a friend's group: the leave question first (a ranked game, a cup), so Stay keeps your group and your game */
  if (way.kind === 'place') return null;
  const to = `/group/${way.code}`;
  return new Promise((done) => {
    const run = () => void joinGroup(way.code).then(() => (navigate(to, false, true), done(null)), (e) => done((e as Error).message));
    if (!askLeaveFirst(to, run)) run();
    else done(null);
  });
}

function Row({ who, where, invite, onGone }: { who: { name: string; user?: string; av?: string; flair?: string | null }; where: PeopleWhere; invite?: boolean; onGone: () => void }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <li className="ppl-row" data-testid="pp-row" data-name={who.user ?? who.name} data-where={where.text}>
      <span className="ppl-face">
        <Avatar u={{ name: who.name, av: who.av, flair: who.flair }} size={28} />
        <span className={`pdot p-${where.dot}`} aria-hidden />
      </span>
      <span className="ppl-who">
        {who.user ? (
          <button type="button" className="ppl-name" data-testid="pp-name" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openCard({ user: who.user!, name: who.name, flair: who.flair }, { clientX: r.left, clientY: r.bottom }); }}>
            <Clean name text={who.name} />
          </button>
        ) : (
          <span className="ppl-name"><Clean name text={who.name} /></span>
        )}
        <span className="ppl-where" data-testid="pp-where">{where.text}</span>
      </span>
      <span className="ppl-acts">
        {where.way && (
          <button
            type="button"
            className={`btn sm ${where.way.label === 'Spectate' ? 'ghost' : 'primary'}`}
            data-testid="pp-join"
            disabled={busy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setErr('');
              setBusy(true);
              void goTo(where.way!).then((why) => {
                setBusy(false);
                if (why) setErr(why);
                else onGone();
              });
            }}
          >
            {where.way.label}
          </button>
        )}
        {where.why && <span className="ppl-why" data-testid="pp-why">{where.why}</span>}
        {invite && <InviteToGroupButton user={who.user} label="Invite" />}
      </span>
      {err && <span className="ppl-err" role="status">{err}</span>}
    </li>
  );
}

function Section({ title, n, children, testid }: { title: string; n?: number; children: ReactNode; testid: string }) {
  return (
    <section className="ppl-sec" data-testid={testid}>
      <h3>
        {title}
        {n !== undefined && n > 0 && <span className="ppl-n"> {n}</span>}
      </h3>
      {children}
    </section>
  );
}

const Note = ({ children, testid }: { children: ReactNode; testid?: string }) => <p className="ppl-note" data-testid={testid}>{children}</p>;

function GroupPart({ client, onGone }: { client: GameClient; onGone: () => void }) {
  const grp = useGroup();
  const v = grp.view;
  if (!grp.code) return <Section title="Your group" testid="pp-group"><Note testid="pp-no-group">Not in a group</Note></Section>;
  if (!v) return <Section title="Your group" testid="pp-group"><Note testid="pp-loading">Loading</Note></Section>;
  const here = hereNames(client);
  const others = v.members.filter((m) => m.id !== v.you);
  return (
    <Section title="Your group" n={others.length + 1} testid="pp-group">
      {others.length ? (
        <ul className="ppl-list">
          {others.map((m) => (
            <Row key={m.id} who={{ name: m.name, user: m.user, av: m.av, flair: m.flair }} where={memberWhere(m, { here: !!m.user && here.has(m.user.toLowerCase()), game: v.game })} onGone={onGone} />
          ))}
        </ul>
      ) : (
        <Note testid="pp-alone">Just you</Note>
      )}
    </Section>
  );
}

function FriendsPart({ client, onGone }: { client: GameClient; onGone: () => void }) {
  const me = useMe();
  const s = useSocial();
  const grp = useGroup();
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(PEOPLE_PER);
  const load = (ms?: number) => loadFriendsIfOlder(ms).then(() => setFailed(!socialState().friends));
  useEffect(() => {
    if (!me) return;
    void load(5_000);
    const t = setInterval(() => !document.hidden && void load(), FRIENDS_POLL_MS);
    return () => clearInterval(t);
  }, [me?.id]);
  if (!me) return <Section title="Friends online" testid="pp-friends"><Note testid="pp-signin">Sign in to see friends</Note></Section>;
  if (!s.friends) {
    return (
      <Section title="Friends online" testid="pp-friends">
        {failed ? (
          <p className="ppl-note" data-testid="pp-offline">
            Can’t reach the server
            <button type="button" className="btn sm ghost" data-testid="pp-retry" onClick={() => { setFailed(false); void load(0); }}>Retry</button>
          </p>
        ) : (
          <Note testid="pp-loading">Loading</Note>
        )}
      </Section>
    );
  }
  const here = hereNames(client);
  const on = friendsOnline(s.friends.friends, grp.view?.members ?? []);
  return (
    <Section title="Friends online" n={on.length} testid="pp-friends">
      {on.length ? (
        <>
          <ul className="ppl-list">
            {on.slice(0, shown).map((f) => (
              <Row key={f.name} who={{ name: f.displayName || f.name, user: f.name, av: f.av, flair: f.flair }} where={friendWhereOf(f, { here: here.has(f.name.toLowerCase()) })} invite onGone={onGone} />
            ))}
          </ul>
          {on.length > shown && <button type="button" className="btn sm ghost ppl-more" data-testid="pp-more" onClick={() => setShown((n) => n + PEOPLE_PER)}>Show more</button>}
        </>
      ) : (
        <Note testid="pp-no-friends">No friends online</Note>
      )}
    </Section>
  );
}

export function PeopleSheet({ client, onClose }: { client: GameClient; onClose: () => void }) {
  useEffect(() => {
    setGroupPeople(true);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      /* (a card or a menu over it closes first) */
      if (document.querySelector('.pcard, .pmenu')) return;
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', esc, true);
    return () => {
      setGroupPeople(false);
      window.removeEventListener('keydown', esc, true);
    };
  }, []);
  /* (on the page's body, over the game and a custom game's lobby panel at every width, as the player menu is) */
  return createPortal(
    <div className="game-menu-wrap ppl-wrap" data-testid="people-sheet" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="game-menu gm-sheet ppl-sheet" role="dialog" aria-label="People">
        <div className="game-menu-head">
          <h2 className="gm-head-title">People</h2>
          <button className="icon-btn" data-testid="pp-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="ppl-body">
          <GroupPart client={client} onGone={onClose} />
          <FriendsPart client={client} onGone={onClose} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
