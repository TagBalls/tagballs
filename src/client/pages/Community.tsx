import { useEffect, useState } from 'react';
import { useSocial } from '../lib/social';
import { CommunityChat } from '../ui/communityChat';
import { useMe } from '../lib/me';
import { act, communityIdNamed, getCommunity } from '../lib/communities';
import { Link } from '../ui/bits';
import { RefreshButton } from '../ui/refresh';
import { SideBar, SideNav, type SideGroup, type SideLink } from '../ui/sideNav';
import { useInSocial, useSocialKids } from '../ui/socialFrame';
import { IconChat, IconChevron, IconGear, IconLink, IconPlus, IconUsers } from '../ui/icons';
import { Emblem } from '../ui/communityTag';
import { CommunitySheet } from '../ui/communitySheet';
import { Asks, Door, Invite, Members, Settings } from '../ui/communityParts';
import { CommunityHome } from '../ui/communityHome';
import { mayDo, type CommunityView } from '../../shared/communities';
import { COMMUNITY_HOME_ON } from '../../shared/communityHomeLive';
import { COMMUNITIES_PATH, communityHref, communityOfSlug } from '../../shared/communityPath';
import { navigate } from '../lib/router';
import { t } from '../../i18n/t/social';
import './communities.css';

type Place = 'members' | 'chat' | 'asks' | 'invite' | 'settings';
const PLACES: readonly Place[] = ['members', 'chat', 'asks', 'invite', 'settings'];

/* /communities/<id> or /community/<name> (shared/communityPath.ts): the id, from the address or World's name lookup (0 while asked) */
export default function Community({ slug }: { slug: string }) {
  const named = communityOfSlug(slug);
  const [id, setId] = useState(() => ('id' in named ? named.id : 0));
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if ('id' in named) return;
    let alive = true;
    communityIdNamed(named.name).then((v) => alive && setId(v), () => alive && setLost(true));
    return () => void (alive = false);
  }, [slug]);
  return lost ? <Gone /> : id ? <CommunityOf id={id} /> : <div className="page cm-page" aria-busy="true"><section className="cm-feat" aria-hidden><div className="cm-hero skel" /></section></div>;
}
const Gone = () => (
  <div className="page cm-page">
    <div className="panel cm-empty" data-testid="cm-gone"><span>{t('social.community.gone')}</span><Link to={COMMUNITIES_PATH} className="btn sm">{t('social.community.all')}</Link></div>
  </div>
);

function CommunityOf({ id }: { id: number }) {
  const me = useMe();
  const [c, setC] = useState<CommunityView | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [tries, setTries] = useState(0);
  const [place, setPlace] = useState<Place>(() => (PLACES.includes(location.hash.slice(1) as Place) ? (location.hash.slice(1) as Place) : 'members'));
  const [navOpen, setNavOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const hash = () => {
      const h = location.hash.slice(1) as Place;
      if (PLACES.includes(h)) setPlace(h);
    };
    addEventListener('hashchange', hash);
    return () => removeEventListener('hashchange', hash);
  }, []);
  const code = new URLSearchParams(location.search).get('join');
  useEffect(() => {
    let alive = true;
    setErr('');
    getCommunity(id).then((v) => alive && setC(v), (e) => alive && ((e as { status?: number }).status === 404 ? setC(null) : setErr((e as Error).message)));
    return () => void (alive = false);
  }, [id, tries, me?.id]);
  /* a by-name address with an old name (held 90 days after a rename) shows the current one, the query and place kept;
     /communities/<id> and invite links stay as they are */
  useEffect(() => {
    if (c && location.pathname.startsWith('/community/') && location.pathname !== communityHref(c)) history.replaceState(history.state, '', communityHref(c) + location.search + location.hash);
  }, [c?.name]);
  const run = async (action: string, body: Record<string, unknown> = {}) => {
    setNote('');
    try {
      const v = await act(id, action, body);
      if (v) setC(v);
      else setC(null);
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  const role = c?.you?.role ?? null;
  const officer = mayDo(role, 'answer');
  const owner = role === 'owner';
  const L = (pid: Place, label: string, icon: JSX.Element, n?: number) => ({ id: pid, label, href: `/communities/${id}${pid === 'members' ? '' : `#${pid}`}`, icon, n, testid: `cm-place-${pid}` });
  const groups: SideGroup[] = [
    { id: 'back', label: t('social.community.all'), icon: <IconChevron size={15} />, sep: true, links: [{ id: 'back', label: t('social.community.all'), href: COMMUNITIES_PATH, icon: <IconChevron size={15} />, testid: 'cm-back' }] },
    { id: 'members', label: t('social.community.members'), icon: <IconUsers size={15} />, links: [L('members', t('social.community.members'), <IconUsers size={15} />, c?.members)] },
    /* members: the chat, with the lines from others not read yet */
    ...(c?.you ? [{ id: 'chat', label: t('social.community.chat'), icon: <IconChat size={15} />, links: [L('chat', t('social.community.chat'), <IconChat size={15} />, place === 'chat' ? 0 : c.you.unread)] }] : []),
    ...(officer ? [
      { id: 'asks', label: t('social.community.asks'), icon: <IconPlus size={15} />, links: [L('asks', t('social.community.asks'), <IconPlus size={15} />, c?.requests?.length)] },
      { id: 'invite', label: t('social.community.invite'), icon: <IconLink size={15} />, links: [L('invite', t('social.community.invite'), <IconLink size={15} />)] },
    ] : []),
    ...(owner ? [{ id: 'settings', label: t('social.community.settings'), icon: <IconGear size={15} />, links: [L('settings', t('social.community.settings'), <IconGear size={15} />)] }] : []),
  ];
  const pick = (p: string) => {
    setNavOpen(false);
    if (p === 'back') return navigate(COMMUNITIES_PATH);
    setPlace(p as Place);
  };
  const cur = groups.find((g) => g.links.some((l) => l.id === place)) ?? groups[1];
  /* the social poll's newest chat line moved past the page's while the chat is closed: the count asks again (a page read) */
  const cm = useSocial().poll?.cm;
  useEffect(() => {
    if (COMMUNITY_HOME_ON || !c?.you || place === 'chat' || cm === undefined || cm <= (c.you.last ?? 0)) return;
    let alive = true;
    getCommunity(id).then((v) => alive && setC(v), () => {});
    return () => void (alive = false);
  }, [cm, place]);
  /* the chat read up to `last`: nothing unread, and the poll's mark is not news */
  const seen = (last: number) => setC((v) => (v?.you && (v.you.last !== last || v.you.unread) ? { ...v, you: { ...v.you, last, unread: 0 } } : v));
  /* refused (removed, banned, disbanded): the page again, from the server */
  const out = () => {
    setPlace('members');
    setTries((n) => n + 1);
  };
  /* in Social (pages/Social.tsx): the community's places are Social's list under Communities, All communities first, and
     no panel here; a pick there switches the place here, as this page's own panel did */
  const social = useInSocial();
  const kids: SideLink[] = [{ id: 'back', label: t('social.community.all'), href: COMMUNITIES_PATH }, ...groups.slice(1).flatMap((g) => g.links).map((l) => ({ ...l, cls: 'sub' }))];
  /* (the single page hands Social no list: its places are sections of the page) */
  useSocialKids(social && c && !COMMUNITY_HOME_ON ? { links: kids, cur: place, pick } : null);
  if (err) {
    return (
      <div className="page cm-page">
        <div className="panel cm-empty" data-testid="cm-error"><span>{t('social.community.error')}</span><button type="button" className="btn sm" onClick={() => setTries((n) => n + 1)}>{t('social.community.retry')}</button></div>
      </div>
    );
  }
  if (c === null) return <Gone />;
  if (COMMUNITY_HOME_ON) {
    if (!c) return <div className="page cm-page cm-home" aria-busy="true"><div className="cm-top cm-top-one page-head"><span className="cm-emblem skel" style={{ width: 40, height: 40 }} aria-hidden /><h1><span className="skel cm-skel-title" /></h1></div><div className="panel cm-post skel cm-post-skel" /></div>;
    return (
      <>
        <CommunityHome c={c} me={me ?? null} code={code} note={note} run={run} onOut={out} onSeen={seen} onEdit={() => setEditing(true)} />
        {editing && c && <CommunitySheet edit={c} onClose={() => setEditing(false)} onDone={(_, v) => (setEditing(false), v && setC(v))} />}
      </>
    );
  }
  return (
    <div className="page cm-page" data-testid="cm-page">
      <div className="cm-top cm-top-one page-head">
        {c ? <Emblem e={c.emblem} tag={c.tag} size={40} /> : <span className="cm-emblem skel" style={{ width: 40, height: 40 }} aria-hidden />}
        <h1 data-testid="cm-title">{c ? <>{c.name} <span className="cm-h-tag" style={{ color: `color-mix(in srgb, ${c.emblem.color} 78%, var(--ink))` }}>[{c.tag}]</span></> : <span className="skel cm-skel-title" />}<RefreshButton parts={['communities']} /></h1>
        {c && <Door c={c} signedIn={!!me} code={code} run={run} />}
      </div>
      <div className={social ? 'cm-in-social' : `store-layout${navOpen ? ' nav-open' : ''}`}>
        {!social && <SideBar name="cm" label={c?.name ?? t('social.community.members')} open={navOpen} onToggle={() => setNavOpen((v) => !v)} current={<>{cur.icon}<span>{cur.label}</span></>}>
          <SideNav name="cm" groups={groups} cur={place} onPick={pick} isOpen={() => true} onFold={() => {}} />
        </SideBar>}
        <div className="store-main">
          {note && <p className="form-err" role="alert" data-testid="cm-note">{note}</p>}
          {c?.hidden && <p className="muted small">{t('social.community.hiddenNote')}</p>}
          {!c ? (
            <section className="cm-feat" aria-hidden><div className="cm-hero skel" /><div className="cm-side"><div className="cm-side-row skel" /><div className="cm-side-row skel" /><div className="cm-side-row skel" /></div></section>
          ) : place === 'chat' && c.you ? (
            <CommunityChat c={c} onOut={out} onSeen={seen} />
          ) : place === 'asks' && officer ? (
            <Asks c={c} run={run} />
          ) : place === 'invite' && officer ? (
            <Invite c={c} run={run} />
          ) : place === 'settings' && owner ? (
            <Settings c={c} run={run} onEdit={() => setEditing(true)} />
          ) : (
            <Members c={c} run={run} myName={me?.name ?? null} />
          )}
        </div>
      </div>
      {editing && c && <CommunitySheet edit={c} onClose={() => setEditing(false)} onDone={(_, v) => (setEditing(false), v && setC(v))} />}
    </div>
  );
}

