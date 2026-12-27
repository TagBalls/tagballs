import { useEffect, useState, type ReactNode } from 'react';
import { navigate, onNavigate } from '../lib/router';
import { usePulse } from '../lib/pulse';
import { useShownGames } from '../lib/shownGames';
import { rankedOn } from '../lib/rankedOn';
import { SideBar, SideNav, type SideGroup, type SideLink } from '../ui/sideNav';

import { StatsSwitch } from '../ui/statsQuick';
import { BetaTag } from '../ui/betaTag';
import { IconBolt, IconBot, IconClock, IconCube, IconCup, IconMap, IconPlay, IconShield, IconSpark, IconStar, IconUsers } from '../ui/icons';
import { HANGOUTS_LIVE } from '../../shared/hangoutsLive';
import { adventureOn } from '../../shared/adventureLive';
import type { GroupListing } from '../../shared/groups';
import { t as tc } from '../../i18n/t/home';
import './games.css';
import { PLAYER_LEAGUES_ON } from '../../shared/playerLeaguesLive';

/* the places with their own address (the Sandbox is a game, not a place) */
export type PlayPlace = 'games' | 'groups' | 'courses' | 'records' | 'adventures' | 'minis' | 'daily' | 'cups' | 'ranked' | 'hangouts' | 'leagues';
type Tab = 'games' | 'groups' | 'staff' | 'experiments';
const readTab = (): Tab => {
  const t = new URLSearchParams(location.search).get('tab');
  return t === 'groups' ? 'groups' : t === 'staff' ? 'staff' : t === 'experiments' ? 'experiments' : 'games';
};
const tabPath = (t: Tab) => (t === 'games' ? '/games' : `/games?tab=${t}`);
const PATH: Record<Exclude<PlayPlace, 'games' | 'groups'>, string> = { courses: '/courses', records: '/records', adventures: '/adventures', minis: '/minis', daily: '/daily', cups: '/cups', ranked: '/ranked', hangouts: '/hangouts', leagues: '/leagues' };
/* Adventures' line under Courses, while ADVENTURE_LIVE is on: its words come with Adventures' own copy (i18n/t/adventure.ts),
   asked for only then, so the panel carries nothing for it while it is off */
function useAdventureLabel(): string {
  const [label, setLabel] = useState('');
  useEffect(() => {
    if (!adventureOn()) return;
    let off = () => {};
    let live = true;
    void import('../../i18n/t/adventure').then((m) => {
      if (!live) return;
      const set = () => setLabel(m.t('adventure.title'));
      set();
      off = m.onAdventureCopy(set);
    }, () => {});
    return () => {
      live = false;
      off();
    };
  }, []);
  return label;
}

export default function PlayShell({ place, children }: { place: PlayPlace; children?: ReactNode }) {
  const staffOk = undefined;
  const expOk = undefined;
  const [picked, setPicked] = useState<Tab>(readTab);
  useEffect(() => onNavigate(() => setPicked(readTab())), []);
  const tab: Tab = (picked === 'staff') || (picked === 'experiments') ? 'games' : picked;
  /* (the Groups lobby's own address lights Groups, as /games?tab=groups does) */
  const cur = place === 'games' ? tab : place;
  /* the counts beside Play and Groups: the combined poll's last answers (lib/pulse.ts; Play asks for them every 5 s) */
  const rooms = useShownGames();
  const groups = usePulse<GroupListing[]>('groups');
  const [navOpen, setNavOpen] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const advLabel = useAdventureLabel();
  const L = (id: string, label: string, href: string, icon: ReactNode, testid: string, n?: number): SideLink => ({ id, label, href, icon, testid, n });
  const navGroups: SideGroup[] = [
    { id: 'games', label: tc('home.play.play'), icon: <IconPlay size={15} />, links: [L('games', tc('home.play.play'), tabPath('games'), <IconPlay size={15} />, 'games-tab-games', rooms?.length)] },
    ...(rankedOn() ? [{ id: 'ranked', label: tc('home.play.ranked'), icon: <IconShield size={15} />, links: [L('ranked', tc('home.play.ranked'), PATH.ranked, <IconShield size={15} />, 'games-nav-ranked')] }] : []),
    ...(HANGOUTS_LIVE ? [{ id: 'hangouts', label: tc('home.play.hangouts'), icon: <IconUsers size={15} />, links: [L('hangouts', tc('home.play.hangouts'), PATH.hangouts, <IconUsers size={15} />, 'games-nav-hangouts')] }] : []),
    { id: 'groups', label: tc('home.play.groups'), icon: <IconUsers size={15} />, sep: true, links: [L('groups', tc('home.play.groups'), tabPath('groups'), <IconUsers size={15} />, 'games-tab-groups', groups?.length)] },
    ...([]),
    ...([]),
    { id: 'ways', label: tc('home.play.more'), icon: <IconSpark size={15} />, links: [
      L('courses', tc('home.play.courses'), PATH.courses, <IconBolt size={15} />, 'games-nav-courses'),
      /* (the ranking across courses and the newest first clears, pages/Records.tsx RecordsHub; English first) */
      L('records', 'Records', PATH.records, <IconStar size={15} />, 'games-nav-records'),
      ...(advLabel ? [L('adventures', advLabel, PATH.adventures, <IconMap size={15} />, 'games-nav-adventures')] : []),
      L('minis', tc('home.play.minis'), PATH.minis, <IconSpark size={15} />, 'games-nav-minis'),
      L('daily', tc('home.play.daily'), PATH.daily, <IconClock size={15} />, 'games-nav-daily'),
      /* (Leagues in Cups' place once on: shared/playerLeaguesLive.ts; English only for now) */
      PLAYER_LEAGUES_ON ? L('leagues', 'Leagues', PATH.leagues, <IconCup size={15} />, 'games-nav-leagues') : L('cups', tc('home.play.cups'), PATH.cups, <IconCup size={15} />, 'games-nav-cups'),
      L('sandbox', tc('home.play.sandbox'), '/sandbox', <IconCube size={15} />, 'games-nav-sandbox'),
      L('league', 'Bot League', '/league', <IconBot size={15} />, 'games-nav-league'),
    ] },
  ];
  const links = navGroups.flatMap((g) => g.links);
  const goPlace = (id: string) => {
    setNavOpen(false);
    /* (Play's own parts swap in place, as its tabs did; another place is a new step in the history) */
    if (id === 'games' || id === 'groups' || id === 'staff' || id === 'experiments') return navigate(tabPath(id), place === 'games');
    const l = links.find((x) => x.id === id);
    if (l) navigate(l.href);
  };
  /* (Cups with Leagues on has no panel link: its own for the title and the phone's switcher, sweep SW-9) */
  const cupsLink = place === 'cups' ? L('cups', tc('home.play.cups'), PATH.cups, <IconCup size={15} />, 'games-nav-cups') : undefined;
  const here = links.find((l) => l.id === (place === 'games' || place === 'groups' ? 'games' : place)) ?? cupsLink;
  const curLink = links.find((l) => l.id === cur) ?? cupsLink;
  const title = place === 'courses' ? tc('home.courses.title') : place === 'adventures' ? advLabel || '\u00a0' : place === 'ranked' ? tc('home.play.ranked') : here?.label ?? tc('home.play.play');
  return (
    <div className="page games-page play-page" data-place={cur}>
      <div className="page-head games-head">
        <h1 data-testid="play-title">{title}{(place === 'minis' || place === 'cups') && <BetaTag what={title} />}</h1>
        <div className="pl-head-acts" ref={setSlot} data-testid="play-head-actions" />
      </div>
      <div className={`store-layout${navOpen ? ' nav-open' : ''}`}>
        <SideBar name="games" label={tc('home.play.play')} open={navOpen} onToggle={() => setNavOpen((v) => !v)} current={<>{curLink?.icon}<span>{curLink?.label}</span></>}>
          <SideNav name="games" groups={navGroups} cur={cur} onPick={goPlace} isOpen={() => true} onFold={() => {}} />
          { }
          <StatsSwitch place="play" />
        </SideBar>
        <div className="store-main">
          
        </div>
      </div>
    </div>
  );
}
