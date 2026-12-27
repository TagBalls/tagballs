import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { SideBar, SideNav, type SideGroup } from '../ui/sideNav';
import { SocialFrame, SocialKidsSet, type SocialKids } from '../ui/socialFrame';
import { navigate, onNavigate } from '../lib/router';
import { useSocial } from '../lib/social';
import { useMyTeams } from '../lib/myTeams';
import { COMMUNITIES_ON } from '../../shared/communitiesLive';
import { COMMUNITY_HOME_ON } from '../../shared/communityHomeLive';
import { useMe } from '../lib/me';
import { FORUMS_LIVE } from '../../shared/forumsLive';
import { IconClock, IconFlag, IconGlobe, IconMessage, IconPlus, IconSearch, IconShield, IconSpark, IconTrophy, IconUsers } from '../ui/icons';
import { t } from '../../i18n/t/social';
import { t as ts } from '../../i18n/t/site';
import '../ui/sideNav.css';
import './social.css';
import { CLANS_ON } from '../../shared/clansLive';

export type SocialPlace = 'friends' | 'players' | 'messages' | 'teams' | 'clans' | 'communities' | 'forums';

/* two speech bubbles: the forums (as the More menu had them) */
const IconTalk = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3.5 5h11v8h-6l-3.5 3v-3H3.5z" />
    <path d="M17.5 9h3v8h-1.5v3l-3.5-3h-5.5v-1.5" />
  </svg>
);

/* the Players page's lists (pages/Players.tsx ?list=; its Friends list is the Friends place) */
const PLAYER_LISTS = ['featured', 'active', 'new', 'top'] as const;
const listNow = () => {
  const v = new URLSearchParams(location.search).get('list');
  return (PLAYER_LISTS as readonly string[]).includes(v ?? '') ? (v as string) : 'featured';
};
const playersHref = (l: string) => (l === 'featured' ? '/players' : `/players?list=${l}`);

export default function Social({ place, children }: { place: SocialPlace; children: ReactNode }) {
  const { poll } = useSocial();
  const teams = useMyTeams();
  const [navOpen, setNavOpen] = useState(false);
  /* the Players list follows the address (a click in the panel, Back and Forward) */
  const [list, setList] = useState(listNow);
  const [path, setPath] = useState(location.pathname);
  useEffect(() => onNavigate(() => (setList(listNow()), setPath(location.pathname))), []);
  /* your community: the panel's first item while the community home is on (one click from every Social page) */
  const signedIn = !!useMe();
  /* (its code loads only while the community home is on: lib/communities stays out of Social's chunk) */
  const [myCommunity, setMyCommunity] = useState<{ id: number; name: string; href: string } | null>(null);
  useEffect(() => {
    if (!COMMUNITY_HOME_ON || !signedIn) return setMyCommunity(null);
    let alive = true;
    /* (the address rule of shared/communityPath.ts communityHref, inline so no shared chunk is made for it) */
    void import('../lib/communities').then((m) => m.loadMine().then((v) => {
      const c = v?.community;
      if (alive) setMyCommunity(c ? { id: c.id, name: c.name, href: /^\d+$/.test(c.name) ? `/communities/${c.id}` : `/community/${encodeURIComponent(c.name.replace(/ /g, '_'))}` } : null);
    }), () => {});
    return () => void (alive = false);
  }, [signedIn, place]);
  const myHref = myCommunity?.href ?? '';
  const onMine = !!myCommunity && place === 'communities' && (path === myHref || path === `/communities/${myCommunity.id}`);
  useEffect(() => setNavOpen(false), [place, list]);
  const [playersOpen, setPlayersOpen] = useState(place === 'players');
  useEffect(() => void (place === 'players' && setPlayersOpen(true)), [place]);
  const [kids, setKids] = useState<SocialKids | null>(null);
  const [kidsOpen, setKidsOpen] = useState(true);
  useEffect(() => setKidsOpen(true), [place]);
  const kidsOf = (id: SocialPlace) => (place === id && kids?.links.length ? kids : null);
  const reqs = poll?.requests ?? 0, unread = poll?.unread ?? 0;
  const teamUnread = teams?.teams.reduce((n, x) => n + (x.unread ?? 0), 0) ?? 0;
  const one = (id: SocialPlace, label: string, href: string, icon: JSX.Element, n?: number, sep?: boolean): SideGroup => {
    const k = kidsOf(id);
    if (k) return { id, label, icon, sep, fold: true, links: k.links.map((l) => ({ ...l, id: `${id}:${l.id}` })) };
    return { id, label, icon, sep, links: [{ id, label, href, icon, n, testid: `social-nav-${id}` }] };
  };
  const listIcon: Record<string, JSX.Element> = { featured: <IconSpark size={15} />, active: <IconClock size={15} />, new: <IconPlus size={15} />, top: <IconTrophy size={15} /> };
  const listLabel: Record<string, string> = { featured: ts('site.players.featured'), active: ts('site.players.active'), new: ts('site.players.new'), top: ts('site.players.top') };
  const groups: SideGroup[] = [
    ...(COMMUNITY_HOME_ON && myCommunity ? [{ id: 'mine', label: myCommunity.name, icon: <IconFlag size={15} />, sep: true, links: [{ id: 'mine', label: myCommunity.name, href: myHref, icon: <IconFlag size={15} />, testid: 'social-nav-mine' }] }] : []),
    one('friends', t('social.hub.friends'), '/friends', <IconUsers size={15} />, reqs),
    {
      id: 'players', label: t('social.hub.players'), icon: <IconSearch size={15} />, fold: true, sep: true,
      /* (the Players page's own test ids, kept on its lists) */
      links: PLAYER_LISTS.map((l) => ({ id: `players:${l}`, label: listLabel[l], href: playersHref(l), icon: listIcon[l], testid: `players-nav-${l}` })),
    },
    one('messages', t('social.hub.messages'), '/messages', <IconMessage size={15} />, unread),
    one('teams', t('social.hub.teams'), '/teams', <IconShield size={15} />, teamUnread, !COMMUNITIES_ON),
    ...(CLANS_ON ? [one('clans', 'Clans', '/clans', <IconTrophy size={15} />)] : []),
    ...(COMMUNITIES_ON ? [one('communities', t('common.menu.communities'), '/communities', <IconGlobe size={15} />, undefined, true)] : []),
    /* (a line before Leaders: a link out to its own page) */
    ...(FORUMS_LIVE ? [one('forums', t('social.hub.forums'), '/forum', <IconTalk />, undefined, true)] : []),
    { id: 'leaders', label: ts('site.leaders.title'), icon: <IconTrophy size={15} />, links: [{ id: 'leaders', label: ts('site.leaders.title'), href: '/leaders', icon: <IconTrophy size={15} />, testid: 'social-nav-leaders' }] },
  ];
  const k = kidsOf(place);
  const cur = onMine ? 'mine' : place === 'players' ? `players:${list}` : k ? (k.cur === null ? null : `${place}:${k.cur}`) : place;
  const links = groups.flatMap((g) => g.links);
  const curLink = links.find((l) => l.id === cur) ?? (k ? groups.find((g) => g.id === place) : undefined);
  const pick = (id: string) => {
    const l = links.find((x) => x.id === id);
    setNavOpen(false);
    if (k?.pick && id.startsWith(`${place}:`)) return k.pick(id.slice(place.length + 1));
    if (l) navigate(l.href);
  };
  return (
    <div className="page social-page" data-place={place}>
      {/* the title row, on the Store's measures (one row on every place, so the panel never moves: ui/sideNav.css) */}
      <div className="page-head social-head">
        <h1>{t('social.hub.title')}</h1>
      </div>
      <div className={`store-layout${navOpen ? ' nav-open' : ''}`}>
        <SideBar name="social" label={t('social.hub.title')} open={navOpen} onToggle={() => setNavOpen((v) => !v)} current={<>{curLink?.icon ?? <IconUsers size={15} />}<span>{curLink?.label ?? t('social.hub.title')}</span></>}>
          <SideNav name="social" groups={groups} cur={cur} onPick={pick} isOpen={(g) => (g.id === 'players' ? playersOpen : g.id !== place || kidsOpen)} onFold={(g) => (g.id === 'players' ? setPlayersOpen((v) => !v) : g.id === place && setKidsOpen((v) => !v))} />
        </SideBar>
        <div className="store-main social-main">
          <SocialFrame.Provider value={true}>
            <SocialKidsSet.Provider value={setKids}>
              <Suspense fallback={<div className="panel social-wait skel" aria-busy="true" />}>{children}</Suspense>
            </SocialKidsSet.Provider>
          </SocialFrame.Provider>
        </div>
      </div>
    </div>
  );
}
