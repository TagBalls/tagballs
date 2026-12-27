/* (its rules from styles.css: first-load CSS split) */
import { CommunityTag } from '../ui/communityTag';
import { ProfileGroups } from '../ui/profileGroups';
import type { ProfileGroups as Groups } from '../../shared/profileGroups';

import { ClanTag } from '../ui/clanTag';
import './Profile.styles.css';
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { rankedOn } from '../lib/rankedOn';
import { RANKED_SEASON_LIVE } from '../../shared/rankedSeasonLive';
import { ProfileActivity } from '../ui/profileActivity';
import { createPortal } from 'react-dom';
import '../ui/boardTitle.css';
import '../ui/profileSimple.css';
import { setSettings, useSettings } from '../lib/settings';
import { type StatWindows } from '../ui/ProfileStats';
import { GameHistory, PlayedWith } from '../ui/history';
import { ProfileStatsTab } from '../ui/playerStats';
import { PairPanel, YouAnd } from '../ui/profilePairs';
import { PAIR_STATS_LIVE } from '../../shared/pairStatsLive';

import { CourseStanding, WorldRecords } from '../ui/runRecords';

import { PlusMark } from '../ui/storebits';
import { FLAIR_BY_ID } from '../../shared/flairs';
import { FLAIRS } from '../../shared/flairs';
import { ACHIEVEMENTS } from '../../shared/achievements';
import { api, shownName, classicgameDate, classicgameProfileUrl, type ListSummary, type MapEntry, type ClassicgameLinkInfo } from '../lib/api';
import { ListCard } from './Lists';
import { MapPreview } from '../ui/MapPreview';
import { makerLine } from '../lib/mapInfo';
import { navigate } from '../lib/router';
import { useMe } from '../lib/me';
import { Flair, Link } from '../ui/bits';
import { FriendButton, messageUser, useRelation } from '../ui/social';

import { IgnoreButton } from '../ui/IgnoreButton';
import { VoiceMuteButton } from '../ui/voiceMute';
import { ExternalLink } from '../ui/externalLink';
import type { StoreItem } from '../../shared/store';
import { ProfileSeen } from '../ui/lastSeen';

import { plainClick, tabHref } from '../lib/navClick';
import { SideBar, SideNav, type SideGroup, type SideLink } from '../ui/sideNav';
import { t as tp } from '../../i18n/t/site';

import { ITEM_BY_ID } from '../../shared/store';
import { IconBrush, IconCheck, IconChevronDown, IconCup, IconEye, IconGear, IconGrid, IconHeart, IconHome, IconLock, IconMap, IconMessage, IconPlay, IconShield, IconStar, IconUser, IconUsers } from '../ui/icons';
import { VisibilityBadge } from '../ui/visibility';
import { RankLine, tierName } from '../ui/ratedBadge';
import { RATED_QUEUES, RATED_QUEUE_LABEL, type QueueRank, type RatedQueue } from '../../shared/ranks';
import { SEASON_PLACEMENT, seasonLabel } from '../../shared/rankedSeason';
import { RatingGraph, ResultStrip, type RankedGame, type RatingPoint } from '../ui/ratingGraph';
import { PrestigeCard, PrestigeMark } from '../ui/prestige';
import { CountryFlag } from '../ui/countryFlag';
import { ProfileBio } from '../ui/bio';

import { Pager, usePage, usePaged } from '../ui/pager';
import { PER, pageOf } from '../../shared/paging';
import { PAGING_LIVE } from '../../shared/pagingLive';
import { WinTargetCard } from '../ui/statsQuick';
import { PlayStyleCard } from '../ui/playStyle';
import type { StyleCard } from '../../shared/playStyle';

import { TP_LEGACY_LIVE } from '../../shared/tpLegacyLive';

import { ProfileRange } from '../ui/profileRange';
import type { ProfileDaysOut } from '../../shared/profileDays';

const RankedTile = lazy(() => import('../ui/rankedPanel').then((m) => ({ default: m.RankedTile })));
/* (the season chart and past seasons, shared/rankedSeasonLive.ts: only with its switch on) */
const RankedSeasonCard = lazy(() => import('../ui/seasonChart').then((m) => ({ default: m.RankedSeasonCard })));

type Cosmetics = { skin: string; horn: string; celeb: string; trail: string; pop?: string; spawn?: string; splat?: string; pet?: string; color?: string; banner?: string; frame?: string; plate?: string; title?: string; emotes?: string[] };

interface ProfileData {
  user: { id: number; name: string; displayName: string | null; flair: string | null; flag?: string | null; xp: number; level: number; levelXp: number; nextLevelXp: number; created: number; flairs: { flair: string; earned: number }[]; cosmetics: Cosmetics; rating?: number; rated?: number; rolling?: { games: number; wins: number }; queues?: QueueRank[]; plus?: boolean; plusSince?: string; plusBadge?: { tier: any; months: number }; classicgame?: ClassicgameLinkInfo | null; tpLegacy?: any | null; serials?: { item: string; serial: number; of: number }[]; prestige?: number; thumbs?: number; claps?: { total: number; week: number } };
  totals: Record<string, number>;
  /* the Stats switch and the 30-day bars (server/profileDays.ts): all time only when the player keeps it private */
  days?: ProfileDaysOut;
  ratingHistory?: { at: number; rating: number }[];
  /* per ranked queue (server/ranks.ts) */
  ratingHistories?: Partial<Record<RatedQueue, { at: number; rating: number }[]>>;
  windows?: StatWindows;
  /* showboats over every saved game (server/showboatStats.ts), ms */
  showboat?: { longest: number; caps: number; denies: number; bestCap: number };
  /* ranked: the rating after each of the last 200 rated games, and the last 20 results, per queue (server/history.ts) */
  ratingGraph?: Partial<Record<RatedQueue, RatingPoint[]>>;
  rankedRecent?: Partial<Record<RatedQueue, RankedGame[]>>;
  /* your win streak (server/streaks.ts): only sent for your own profile */
  streak?: { now: number; best: number };
  /* your last 300 results, newest first (w, t, l: shared/winTarget.ts): only sent for your own profile */
  last?: string;
  /* the play style card: ranked standings per mode (server/playStyle.ts); missing with no ranked games in its modes */
  playStyle?: StyleCard;
  /* the clan, community and teams this viewer may see (server/profileGroups.ts); missing where they see none */
  groups?: Groups;
  recent: { id?: number; ended?: number; map_name: string; mode: string; red: number; blue: number; team: number; result: number; captures: number; tags: number; returns: number; score: number }[];
}

/* profiles seen this visit (per account viewing), shown at once on the way back while they refresh */
const seenProfiles = new Map<string, ProfileData>();

export default function Profile({ name }: { name: string }) {
  const me = useMe();
  const seenKey = `${me?.id ?? 0}:${name.toLowerCase()}`;
  const [data, setData] = useState<ProfileData | null>(() => seenProfiles.get(seenKey) ?? null);
  const [err, setErr] = useState('');
  const [storeOwned, setStoreOwned] = useState<Set<string>>(new Set());
  const [headHot, setHeadHot] = useState(false);
  /* your own profile, seen the way everyone else sees it (?as=public) */
  const [asPublic, setAsPublic] = useState(() => new URLSearchParams(location.search).get('as') === 'public');
  const [tabRaw, setTab] = useProfileTab(() => (/^#(locker|emotes)/.test(location.hash) ? 'collection' : null));
  const placeHref = (id: string) => tabHref(location.search, location.pathname, id, 'overview', PROFILE_PAGERS);
  const decor = null;
  const show = null;
  const load = () =>
    api<ProfileData>(`/profile/${encodeURIComponent(name)}`)
      .then((d) => {
        seenProfiles.set(seenKey, d);
        setData(d);
      })
      .catch((e) => setErr(e.message));
  useEffect(() => {
    void load();
    /* the overview's parts start loading with the profile instead of after it: each part later asks for the same path,
       which api() shares while it's on its way and keeps after (lib/pageCache.ts); only paths that cache keeps */
    const n = encodeURIComponent(name);
    const own = !!me && me.name.toLowerCase() === name.toLowerCase();
    const parts: string[] = [];
    if (!own) parts.push(`/users/${n}/seen`);
    for (const p of parts) void api(p).catch(() => {});
  }, [name]);
  /* which places this player has anything in (the panel leaves the rest out) */
  const extra = useProfileExtras(name, data?.user.id ?? 0);
  const [navOpen, setNavOpen] = useState(false);
  const mineId = me && data && me.id === data.user.id ? me.id : 0;
  const wantStore = !!mineId && tabRaw === 'collection';
  useEffect(() => {
    if (!wantStore) return;
    api<{ owned: string[] }>('/store').then((r) => setStoreOwned(new Set(r.owned))).catch(() => {});
  }, [wantStore]);

  if (err)
    return (
      <div className="page narrow center-page">
        <div className="panel empty" style={{ width: '100%', maxWidth: 460 }}>
          <span className="empty-ico"><IconUser size={26} /></span>
          <h3>{name}</h3>
          <p>{err}</p>
          <Link to="/leaders" className="btn sm">Leaderboards</Link>
        </div>
      </div>
    );
  /* while the profile loads: the loaded page's own frame (its width, the header, the panel and a place), so nothing
     moves when it arrives (a narrower page with a short skeleton was a layout shift of 0.61 on the Locker) */
  if (!data)
    return (
      <div className="page profile profile-sided" aria-busy="true">
        <div className="skel profile-skel-head" />
        <div className="store-layout">
          <div className="skel profile-skel-side" />
          <div className="store-main profile-place">
            <div className="skel profile-skel-card" />
            <div className="skel profile-skel-place" />
          </div>
        </div>
      </div>
    );

  const u = data.user;
  const t = data.totals;
  const own = me?.id === u.id;
  const mine = own && !asPublic;
  const togglePublic = (on: boolean) => {
    setAsPublic(on);
    const q = new URLSearchParams(location.search);
    if (on) q.set('as', 'public');
    else q.delete('as');
    const s = q.toString();
    history.replaceState(history.state, '', `${location.pathname}${s ? `?${s}` : ''}`);
  };
  const tab: ProfileTab = tabRaw === 'road' ? (mine ? 'achievements' : 'overview') : tabRaw;
  const queuesPlayed = (u.queues ?? []).filter(queuePlayed);
  const has: Record<ProfileTab, boolean> = {
    overview: true, stats: true, games: true, ranked: mine || queuesPlayed.length > 0 || !!u.rolling?.games,
    collection: true, achievements: true, maps: true, shouts: true, road: false,
    pets: false, home: false,
    records: mine || !!extra.records || (TP_LEGACY_LIVE && !!u.tpLegacy),
  };
  const P = (id: ProfileTab, label: string, icon: ReactNode, n?: number): SideLink => ({ id, label, href: placeHref(id), icon, testid: `profile-nav-${id}`, n });
  const groups: SideGroup[] = [
    { id: 'play', label: '', icon: null, sep: true, links: [P('overview', tp('site.profile.overview'), <IconUser size={15} />), P('stats', tp('site.profile.stats'), <IconGrid size={15} />), P('games', tp('site.profile.games'), <IconPlay size={15} />), ...(has.ranked ? [P('ranked', tp('site.profile.ranked'), <IconShield size={15} />)] : [])] },
    { id: 'own', label: '', icon: null, sep: true, links: [P('collection', tp('site.profile.collection'), <IconBrush size={15} />), ...(has.pets ? [P('pets', tp('site.profile.pets'), <IconHeart size={15} />, extra.pets || undefined)] : []), ...(has.home ? [P('home', tp('site.profile.home'), <IconHome size={15} />)] : []), P('achievements', tp('site.profile.achievements'), <IconStar size={15} />), ...(has.records ? [P('records', tp('site.profile.records'), <IconCup size={15} />)] : [])] },
    { id: 'made', label: '', icon: null, links: [P('maps', tp('site.profile.maps'), <IconMap size={15} />), ...(mine ? [{ id: 'replays', label: 'Replays', href: '/replays', icon: <IconPlay size={15} />, testid: 'profile-nav-replays' }] : []), P('shouts', tp('site.profile.shouts'), <IconMessage size={15} />)] },
  ];
  const links = groups.flatMap((g) => g.links);
  const curLink = links.find((l) => l.id === tab) ?? links[0];
  const pick = (id: string) => {
    setNavOpen(false);
    if (id === 'replays') return navigate('/replays');
    setTab(id as ProfileTab);
  };
  const owned = new Set(u.flairs.map((f) => f.flair));
  /* level and achievement flairs, then store and Plus flairs this player has */
  const flairList = [...FLAIRS, ...Object.values(FLAIR_BY_ID).filter((f) => !FLAIRS.includes(f) && owned.has(f.id))];
  const hBanner = undefined;
  const banner = undefined as { src: string } | undefined;
  const hFrame = undefined;
  const hPlate = undefined;
  const hFlair = null;
  const tierOf = (id: string) => 0;
  const span = Math.max(1, u.nextLevelXp - u.levelXp);
  const pct = Math.max(0, Math.min(100, ((u.xp - u.levelXp) / span) * 100));
  const flairsHave = FLAIRS.filter((f) => owned.has(f.id)).length;
  const achHave = ACHIEVEMENTS.filter((a) => owned.has(a.id)).length;
  const powers = undefined;
  const claps = (u.thumbs ?? 0);
  const ring = (
    <div className="level-ring" style={{ ['--pct' as string]: `${pct}%` }} title={`${u.level}° of 360`}>
      <div className="inner">
        <b>{u.level}°{!!u.prestige && <PrestigeMark n={u.prestige} />}</b>
        <span>of 360</span>
      </div>
    </div>
  );
  const seeAll = (id: ProfileTab) => (
    <a href={placeHref(id)} className="profile-card-go" data-testid={`profile-see-${id}`} onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); pick(id); }}>{tp('site.profile.seeAll')}</a>
  );

  return (
    <div className="page profile profile-sided" data-place={tab}>
      <section className={`panel career${banner ? ' has-banner' : ''}${''}${undefined}${''}`} style={{ ...(banner ? { ['--banner' as string]: `url(${banner.src})` } : {}), ...{} }} onPointerEnter={() => setHeadHot(true)} onPointerLeave={() => setHeadHot(false)}>
        
        {ring}
        <div className="career-main">
          <div className="career-top">
            <div className="career-who">
              <h1>{<Flair id={u.flair} size={30} title={undefined} still={!headHot} />} {u.plus && <><PlusMark tip={plusTip(u.plusSince)} /> </>}<ClanTag name={u.name} />{shownName(u)}<CommunityTag name={u.name} /><CountryFlag cc={u.flag} className="profile-flag" /></h1>
              {u.cosmetics?.title && null}
              <span className="handle">@{u.name}</span>
              {u.plusBadge && <> </>}
            </div>
            { }
            <div className="profile-actions">
              {mine && null}
              {mine && (
                <ProfileMore>
                  {/* your Leaders board title by your name everywhere (shared/boardTitles.ts), saved with the account */}
                  <TitleSwitch />
                  <button type="button" className="profile-more-item" data-close onClick={() => togglePublic(true)}><IconEye size={14} /> See as others do</button>
                  <Link to="/friends" className="profile-more-item"><IconUsers size={14} /> Friends</Link>
                  <Link to="/account" className="profile-more-item"><IconUser size={14} /> Account</Link>
                  <Link to="/settings" className="profile-more-item"><IconGear size={14} /> Settings</Link>
                </ProfileMore>
              )}
              {!own && <OtherActions name={u.name} displayName={u.displayName} />}
              {/* seeing it as others do: always on screen, one click back */}
              {own && asPublic && <button type="button" className="btn sm" data-testid="profile-back-view" onClick={() => togglePublic(false)}><IconEye size={14} /> Back to my view</button>}
              { }
              
            </div>
          </div>
          {/* one quiet line of facts, plain text; each count opens its place */}
          <p className="profile-facts" data-testid="profile-facts">
            {!mine && <ProfileSeen name={u.name} />}
            { }
            <span data-testid="profile-age" title={`Joined ${new Date(u.created).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })}`}></span>
            {!mine && null}
            {(
              <span className="thumbs-pill" title="Thumbs-up from other players after games">👍 {claps.toLocaleString()}</span>
            )}
            {/* the linked classic account (the account-link exception for its name): its page, in a new tab */}
            {u.classicgame && (
              <ExternalLink className="profile-fact-link classicgame-pill" href={classicgameProfileUrl(u.classicgame.id)} label={`Verified classic account ${u.classicgame.name}${u.classicgame.verified ? `, ${classicgameDate(u.classicgame.verified)}` : ''}. Opens the linked profile in a new tab.`}>
                <IconCheck size={12} /> {u.classicgame.name}
              </ExternalLink>
            )}
            {mine && u.level >= 360 && <button type="button" className="profile-fact-link prestige-pill" onClick={() => setTab('achievements')}>✦ Prestige</button>}
            <ProfileActivity name={u.name} preview={asPublic} />
          </p>
          <div className="xpbar"><i style={{ width: `${pct}%` }} /></div>
          <div className="xp-row">
            <span>{u.xp.toLocaleString()} XP</span>
            <span>{(u.nextLevelXp - u.xp).toLocaleString()} XP to {u.level + 1}°</span>
          </div>
        </div>
      </section>

      <div className={`store-layout${navOpen ? ' nav-open' : ''}`}>
        <SideBar name="profile" label={tp('site.profile.places')} open={navOpen} onToggle={() => setNavOpen((v) => !v)} current={<>{curLink.icon}<span>{curLink.label}</span></>}>
          <SideNav name="profile" groups={groups} cur={tab} onPick={pick} isOpen={() => true} onFold={() => {}} />
        </SideBar>
        <div className="store-main profile-place" data-testid={`profile-place-${tab}`}>

      {/* ---------- Overview: the few things a visitor wants first, each card with the way into its place ---------- */}
      {tab === 'overview' && <>
      {/* the clan, community and teams (ui/profileGroups.tsx), first so a phone shows it without scrolling: nothing when
          this viewer sees none */}
      <ProfileGroups groups={data.groups} mine={own} preview={asPublic} />
      <ProfileBio name={u.name} bio={(u as { bio?: string }).bio ?? ''} mine={mine} />
      { }
      
      {/* the stats by period (ui/profileRange.tsx): Today, This week, This month, All time */}
      <ProfileRange key={`d-${u.name}`} totals={t} days={data.days} />
      <div className="profile-ov-grid">
        <section className="panel profile-card" data-testid="profile-recent">
          <div className="profile-card-head"><h3>{tp('site.profile.recent')}</h3>{seeAll('games')}</div>
          {data.recent.length === 0 ? <p className="muted small">{tp('site.profile.noGames')}</p> : (
            <ul className="profile-recent">
              {data.recent.slice(0, 5).map((g, i) => (
                <li key={g.id ?? i}>
                  <span className={`profile-res ${g.result > 0 ? 'w' : g.result < 0 ? 'l' : 't'}`}>{g.result > 0 ? tp('site.profile.win') : g.result < 0 ? tp('site.profile.loss') : tp('site.profile.tie')}</span>
                  <b>{g.map_name}</b>
                  <span className="muted small">{g.red}:{g.blue}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="profile-ov-side">
          <WearingNow look={u.cosmetics} flair={u.flair} onOpen={() => setTab('collection')} />
          <button type="button" className="panel profile-ach-line" data-testid="profile-ach-line" onClick={() => setTab('achievements')}>
            <span><b>{achHave}</b> of {ACHIEVEMENTS.length} achievements</span>
            <span><b>{flairsHave}</b> of {FLAIRS.length} flairs</span>
            <span className="profile-ach-go">See them</span>
          </button>
          {has.pets && !!extra.pets && (
            <section className="panel profile-card profile-card-line" data-testid="profile-ov-pets">
              <span><IconHeart size={15} /> <b>{extra.pets}</b> {extra.pets === 1 ? tp('site.profile.pet1') : tp('site.profile.petsN')}</span>{seeAll('pets')}
            </section>
          )}
          {has.home && !!extra.home && (
            <section className="panel profile-card profile-card-line" data-testid="profile-ov-home">
              <span><IconHome size={15} /> {tp('site.profile.hasHome')}</span>{seeAll('home')}
            </section>
          )}
        </div>
      </div>
      {/* ranked: the queues played; every queue is under Ranked */}
      {queuesPlayed.length > 0 && <>
        <div className="section-head"><div><span className="eyebrow">Public games with real players</span><h2>Ranked</h2></div>{seeAll('ranked')}</div>
        <div className="rated-row">{queuesPlayed.map((q) => <RatedTile key={q.queue} q={q} />)}</div>
      </>}
      </>}

      { }
      {tab === 'stats' && <>
      { }
      {/* your win streak, wins to your target and the stats switch, under the table and its bars: only you see it
          (ui/statsQuick.tsx, server/streaks.ts) */}
      <ProfileStatsTab key={`ps-${u.name}`} name={u.name} totals={t} days={data.days} windows={data.windows} streak={mine ? <WinTargetCard streak={PAGING_LIVE ? data.streak : undefined} all={data.windows?.all} last={data.last} /> : null} />
      {/* teammates, rivals and you and them (ui/profilePairs.tsx, shared/pairStatsLive.ts); off: Played with as before */}
      {PAIR_STATS_LIVE ? <>
        {me && !own && <YouAnd key={`y-${u.name}`} me={me.name} name={u.name} shown={shownName(u)} />}
        <PairPanel key={`p-${u.name}`} name={u.name} mine={mine} />
      </> : <PlayedWith key={`m-${u.name}`} name={u.name} mine={mine} />}
      </>}

      {/* ---------- Games: the history, a page at a time ---------- */}
      {tab === 'games' && <GameHistory key={`h-${u.name}`} name={u.name} mine={mine} />}

      {/* ---------- Ranked: every queue, the rating over time ---------- */}
      {tab === 'ranked' && <>
      <div className="section-head"><div><span className="eyebrow">Public games with real players</span><h2>{rankedOn() ? <Link to="/ranked" data-testid="profile-ranked-link">Ranked</Link> : 'Ranked'}</h2></div></div>
      {RANKED_SEASON_LIVE && rankedOn() && <Suspense fallback={null}><RankedSeasonCard userId={u.id} /></Suspense>}
      <div className="rated-row">
        {rankedOn() && <Suspense fallback={null}><RankedTile userId={u.id} /></Suspense>}
        {(u.queues ?? []).map((q) => <RatedTile key={q.queue} q={q} />)}
        <div className="panel rated-tile">
          <span className="k">Rolling 300</span>
          <span className="v">{u.rolling?.games ? `${((100 * u.rolling.wins) / u.rolling.games).toFixed(1)}%` : '–'}</span>
          <span className="s">{u.rolling?.games ? `${u.rolling.wins} wins in the last ${u.rolling.games} rated game${u.rolling.games === 1 ? '' : 's'}` : 'Win rate over your last 300 rated games'}</span>
        </div>
      </div>
      {/* where they stand in ranked play, per mode (ui/playStyle.tsx) */}
      {data.playStyle && <PlayStyleCard key={`ps-${u.name}`} card={data.playStyle} mine={mine} />}
      <RankedGraphs key={`r-${u.name}`} graphs={data.ratingGraph} recent={data.rankedRecent} />
      </>}

      {/* ---------- Looks: what they wear and own ---------- */}
      {/* what you wear, then (yours) the Locker to change it */}
      {tab === 'collection' && mine && null}
      {tab === 'collection' && mine && null}
      {/* everything the store sells that you don't own, in one purchase (ui/setComplete.tsx, SET_PRICE_LIVE) */}
      {tab === 'collection' && mine && null}
      {tab === 'collection' && !mine && null}
      {tab === 'collection' && <>
      { }
      
      { }
      
      { }
      
      </>}
      {tab === 'collection' && mine && null}
      {/* spares, shards and crafting (ui/stash.tsx; off until shared/economyLive.ts) */}
      {tab === 'collection' && mine && null}
      { }
      {tab === 'collection' && mine && null}
      {tab === 'collection' && mine && null}

      { }
      {tab === 'pets' && <>
      
      {<p className="muted profile-hint" data-testid="profile-pets-none">{tp('site.profile.noPets')}</p>}
      </>}

      { }
      {tab === 'home' && <>
      
      {<p className="muted profile-hint">{tp('site.profile.noHome')}</p>}
      </>}

      {/* ---------- Achievements: achievements, flairs, the level road ---------- */}
      {tab === 'achievements' && <>
      <div className="section-head">
        <div><span className="eyebrow">Unlocked</span><h2>Achievements <span className="muted small">{achHave} of {ACHIEVEMENTS.length}</span></h2></div>
        <Link to={mine ? '/achievements' : `/achievements?user=${encodeURIComponent(u.name)}`} className="btn sm">See all</Link>
      </div>
      {mine && <PrestigeCard level={u.level} prestige={u.prestige ?? 0} onDone={load} />}
      {!!u.serials?.length && <div className="profile-serials">{u.serials.map((s) => <span key={s.item} className="pill serial-pill"><Flair id={s.item.startsWith('flair.') ? s.item.slice(6) : null} size={14} /> {ITEM_BY_ID[s.item]?.name} #{s.serial} of {s.of}</span>)}</div>}
      <FlairGrid key={`f-${u.name}`} flairs={flairList} owned={owned} worn={u.flair} have={flairsHave} total={FLAIRS.length} />
      </>}

      { }
      {tab === 'records' && <>
      { }
      
      {/* the course ranking's line and first clears, then the world records held on gravity maps and daily courses
          (ui/runRecords.tsx) */}
      <CourseStanding name={u.name} />
      <WorldRecords name={u.name} />
      { }
      
      { }
      {TP_LEGACY_LIVE && u.tpLegacy && null}
      {extra.records === false && !(TP_LEGACY_LIVE && u.tpLegacy) && <p className="muted profile-hint" data-testid="profile-records-none">{tp('site.profile.noRecords')}</p>}
      </>}

      {tab === 'maps' && <>
      <MapsBy name={u.name} mine={mine} />
      {mine && <Favorites />}
      <ListsBy name={u.name} mine={mine} />
      {mine && <StarredLists />}
      </>}

      {tab === 'shouts' && null}
        </div>
      </div>
    </div>
  );
}

/* Someone else's flairs, a page at a time (?page=): four rows at 1440, so Achievements stays about one screen */
const FLAIRS_PER = 16;
function FlairGrid({ flairs, owned, worn, have, total }: { flairs: { id: string; name: string; how: string }[]; owned: Set<string>; worn: string | null; have: number; total: number }) {
  const top = useRef<HTMLDivElement>(null);
  const paged = usePaged(flairs, FLAIRS_PER, { anchor: top });
  /* (an animated flair moves while its card is hovered: an idle page draws nothing) */
  const [hot, setHot] = useState('');
  return (
    <>
      <div className="section-head" ref={top}>
        <div><span className="eyebrow">Collection</span><h2>Flairs <span className="muted small">{have} of {total}</span></h2></div>
      </div>
      <div className="flair-grid">
        {paged.shown.map((f) => {
          const has = owned.has(f.id);
          return (
            <div key={f.id} className={`panel flair-card${has ? '' : ' locked'}${worn === f.id ? ' worn' : ''}`} onPointerEnter={() => setHot(f.id)} onPointerLeave={() => setHot('')}>
              <span className="flair-medal">
                <Flair id={f.id} size={30} still={hot !== f.id} />
                {!has && <span className="lock"><IconLock size={12} /></span>}
              </span>
              <b>{f.name}</b>
              <span>{f.how}</span>
              {worn === f.id && <em className="pill">Wearing</em>}
            </div>
          );
        })}
      </div>
      <Pager info={paged.info} onPage={paged.setPage} label="Flair pages" testId="flair-pager" />
    </>
  );
}

/* Your favorite maps, newest first (only on your own profile). */
function Favorites() {
  const [maps, setMaps] = useState<MapEntry[] | null>(null);
  const top = useRef<HTMLDivElement>(null);
  /* a page of favorites (?fvpage=) */
  const paged = usePaged(maps, PER.cards, { param: 'fvpage', anchor: top });
  useEffect(() => {
    api<{ maps: MapEntry[] }>('/favorites').then((r) => setMaps(r.maps)).catch(() => setMaps([]));
  }, []);
  if (!maps) return null;
  return (
    <>
      <div className="section-head">
        <div><span className="eyebrow">Maps you love</span><h2>Your favorites</h2></div>
        {maps.length > 8 && <Link to="/maps?filter=favorites" className="btn sm">See all {maps.length}</Link>}
      </div>
      {maps.length === 0 ? (
        <p className="muted">No favorites yet.</p>
      ) : (
        <>
          <div className="list-grid" ref={top}>
            {paged.shown.map((m) => (
              <Link key={m.id} to={`/map/${encodeURIComponent(m.id)}`} className="panel list-card">
                <span className="list-card-art"><MapPreview def={m} maxW={220} maxH={96} /></span>
                <span className="list-card-text">
                  <b>{m.name}</b>
                  <span className="muted small">by {makerLine(m)}</span>
                </span>
              </Link>
            ))}
          </div>
          <Pager info={paged.info} onPage={paged.setPage} label="Favorite pages" testId="favorites-pager" />
        </>
      )}
    </>
  );
}

/* This player's public lists (all of yours on your own profile). */
function ListsBy({ name, mine }: { name: string; mine: boolean }) {
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  useEffect(() => {
    api<{ lists: ListSummary[] }>(`/lists?user=${encodeURIComponent(name)}`).then((r) => setLists(r.lists)).catch(() => setLists([]));
  }, [name, mine]);
  if (!lists || (!lists.length && !mine)) return null;
  return (
    <>
      <div className="section-head">
        <div><span className="eyebrow">Made by {name}</span><h2>Map lists</h2></div>
        {mine && <Link to="/lists" className="btn sm">Your lists</Link>}
      </div>
      {lists.length === 0 ? (
        <p className="muted">No lists yet.</p>
      ) : (
        <PagedLists lists={lists} />
      )}
    </>
  );
}
/* lists a page (?lpage=, beside the maps' ?page=) */
function PagedLists({ lists }: { lists: ListSummary[] }) {
  const top = useRef<HTMLDivElement>(null);
  const paged = usePaged(lists, PER.cards, { param: 'lpage', anchor: top });
  return (
    <>
      <div className="list-grid" ref={top}>{paged.shown.map((l) => <ListCard key={l.id} l={l} />)}</div>
      <Pager info={paged.info} onPage={paged.setPage} label="List pages" />
    </>
  );
}

/* Your starred lists (other people's public lists), on your own profile. */
function StarredLists() {
  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const top = useRef<HTMLDivElement>(null);
  /* a page of starred lists (?slpage=) */
  const paged = usePaged(lists, PER.cards, { param: 'slpage', anchor: top });
  useEffect(() => {
    api<{ lists: ListSummary[] }>('/lists/starred?covers=1').then((r) => setLists(r.lists)).catch(() => setLists([]));
  }, []);
  if (!lists) return null;
  return (
    <>
      <div className="section-head">
        <div><span className="eyebrow">Starred</span><h2>Starred lists</h2></div>
        <Link to="/maps?filter=lists" className="btn sm">Find lists</Link>
      </div>
      {lists.length === 0 ? (
        <p className="muted">Lists you star show up here.</p>
      ) : (
        <>
          <div className="list-grid" ref={top}>{paged.shown.map((l) => <ListCard key={l.id} l={l} />)}</div>
          <Pager info={paged.info} onPage={paged.setPage} label="Starred list pages" testId="starred-pager" />
        </>
      )}
    </>
  );
}

/* The maps this player published, a page at a time from the server (GET /api/maps-by/<name>, server/paged.ts) */
type ByMap = { id: string; name: string; mode: string; visibility?: string; up?: number; down?: number; plays?: number; coEditor?: boolean; author?: string };
function MapsBy({ name, mine }: { name: string; mine: boolean }) {
  const [res, setRes] = useState<{ maps: ByMap[]; total: number; page: number; per: number } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const [page, setPage] = usePage({ reset: name, anchor: top });
  useEffect(() => {
    let alive = true;
    api<{ maps: ByMap[]; total: number; page: number; per: number }>(`/maps-by/${encodeURIComponent(name)}?page=${page}`)
      .then((r) => alive && setRes(r))
      .catch(() => alive && setRes({ maps: [], total: 0, page: 1, per: 24 }));
    return () => {
      alive = false;
    };
  }, [name, page]);
  if (!res) return null;
  const maps = res.maps;
  return (
    <>
      <div className="section-head" ref={top}>
        <div><span className="eyebrow">Made by {name}</span><h2>Maps{res.total > maps.length ? <span className="muted small"> {res.total}</span> : null}</h2></div>
        {mine && <Link to="/editor" className="btn sm">New map</Link>}
      </div>
      {maps.length === 0 ? (
        <p className="muted">{mine ? 'You haven’t published a map yet.' : 'No published maps yet.'}</p>
      ) : (
        <div className="profile-maps" data-testid="profile-maps">
          {maps.map((m) => (
            <Link key={m.id} to={m.coEditor ? `/map/${encodeURIComponent(m.id)}` : `/editor?map=${encodeURIComponent(m.id)}`} className="panel profile-map">
              <b>{m.name} <VisibilityBadge v={m.visibility} />{m.coEditor && <span className="pill gray" title={m.author ? `${m.author}’s map` : undefined}>Co-editor</span>}</b>
              <span className="muted small">
                {m.mode === 'nf' ? 'Neutral flag' : m.mode === 'rally' ? 'Rally' : m.mode === 'egg' ? 'Eggball' : 'Capture the flag'}
                {m.coEditor && m.author ? ` · by ${m.author}` : ''}
                {m.up !== undefined ? ` · 👍 ${m.up}` : ''}
                {m.plays ? ` · ${m.plays} plays` : ''}
              </span>
            </Link>
          ))}
        </div>
      )}
      <Pager info={pageOf(res.total, res.page, res.per)} onPage={setPage} label="Map pages" testId="profile-maps-pager" />
    </>
  );
}

/* Rating over time and the last 20 results, one ranked queue at a time (queues with games only) */
function RankedGraphs({ graphs, recent }: { graphs?: ProfileData['ratingGraph']; recent?: ProfileData['rankedRecent'] }) {
  const queues = RATED_QUEUES.filter((q) => (graphs?.[q]?.length ?? 0) > 0 || (recent?.[q]?.length ?? 0) > 0);
  const [pick, setPick] = useState<RatedQueue | null>(null);
  if (!queues.length) return null;
  const q = pick && queues.includes(pick) ? pick : queues[0];
  const pts = graphs?.[q] ?? [];
  return (
    <section className="panel ranked-graph">
      <div className="ranked-graph-head">
        <h3>Rating over time</h3>
        {queues.length > 1 && (
          <div className="seg" role="tablist" aria-label="Queue">
            {queues.map((k) => <button key={k} role="tab" aria-selected={q === k} className={q === k ? 'on' : ''} onClick={() => setPick(k)}>{RATED_QUEUE_LABEL[k]}</button>)}
          </div>
        )}
      </div>
      {pts.length > 0 ? <RatingGraph points={pts} label={RATED_QUEUE_LABEL[q]} /> : <p className="muted small">No rating changes yet.</p>}
      <ResultStrip games={recent?.[q] ?? []} />
    </section>
  );
}

/* Show my title: your board title (Offense master, Defense god, O/D god) by your name in games, chat and cards; off,
   the server leaves it out of what rooms get (api.ts), so nobody sees it; others' still show */
function TitleSwitch() {
  const s = useSettings();
  const on = s.showTitle !== false;
  return (
    <label className="pill gray title-switch" data-testid="show-title">
      <input type="checkbox" checked={on} onChange={(e) => setSettings({ showTitle: e.target.checked ? undefined : false })} />
      Show my title
    </label>
  );
}

/* a ranked queue with any games in it (rated, or this season's placement) */
const queuePlayed = (q: QueueRank) => q.rated > 0 || !!q.season;

/* one ranked queue: its rating, tier and board place, and its own rolling record */
function RatedTile({ q }: { q: QueueRank }) {
  return (
    <div className="panel rated-tile" data-queue={q.queue}>
      <span className="k">{RATED_QUEUE_LABEL[q.queue]}</span>
      <span className="v">{q.rated ? q.rating : '–'}</span>
      <RankLine info={q} number={false} />
      {/* this ranked season (shared/rankedSeason.ts) */}
      <span className="rated-season" data-testid="rated-season">{seasonLabel(q.seasonNow ?? 0)}: {!q.season ? 'not played' : q.season.rated < SEASON_PLACEMENT ? `${q.season.rated} of ${SEASON_PLACEMENT} placement` : `${q.season.rating}${q.season.tier ? ` ${tierName(q.season.tier)}` : ''}${q.season.rank ? `, #${q.season.rank}` : ''}`}</span>
      <span className="rated-roll">{q.rolling.games ? `${((100 * q.rolling.wins) / q.rolling.games).toFixed(1)}% won, last ${q.rolling.games}` : q.rated ? `${q.rated} ranked ${q.queue === 'duel' ? 'duel' : 'game'}${q.rated === 1 ? '' : 's'}` : q.queue === 'duel' ? 'No ranked duels yet' : 'No ranked games yet'}</span>
    </div>
  );
}

/* the profile's places: real navigation (each its own history entry, so Back goes to the last place), in ?tab= */
type ProfileTab = 'overview' | 'stats' | 'games' | 'ranked' | 'collection' | 'pets' | 'home' | 'achievements' | 'records' | 'maps' | 'shouts' | 'road';
const TAB_IDS: ProfileTab[] = ['overview', 'stats', 'games', 'ranked', 'collection', 'pets', 'home', 'achievements', 'records', 'maps', 'shouts', 'road'];
const PROFILE_PAGERS = ['page', 'gpage', 'kpage', 'spage', 'mpage', 'hpage', 'ptpage', 'wrpage', 'hlpage', 'lpage', 'fvpage', 'slpage'];
function useProfileTab(start: () => ProfileTab | null): [ProfileTab, (t: ProfileTab) => void] {
  const read = () => {
    const q = new URLSearchParams(location.search).get('tab');
    return (TAB_IDS as string[]).includes(q ?? '') ? (q as ProfileTab) : start() ?? 'overview';
  };
  const [tab, set] = useState<ProfileTab>(read);
  useEffect(() => {
    const on = () => set(read());
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  const pick = (t: ProfileTab) => {
    if (t === tab) return;
    set(t);
    const q = new URLSearchParams(location.search);
    if (t === 'overview') q.delete('tab');
    else q.set('tab', t);
    for (const k of PROFILE_PAGERS) q.delete(k);
    const qs = q.toString();
    history.pushState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
  };
  return [tab, pick];
}

const plusTip = (ym?: string) => {
  const m = ym && /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return 'Plus member';
  return `Plus member since ${new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`;
};

/* someone else's profile: Add friend (Message once friends), and the rest under More */
function OtherActions({ name, displayName }: { name: string; displayName: string | null }) {
  const rel = useRelation(name);
  return (
    <div className="career-social">
      <FriendButton name={name} guestHint />
      {rel === 'friend' && <button className="btn sm ghost" onClick={() => messageUser(name)}><IconMessage size={15} />Message</button>}
      <ProfileMore>
        
        { }
        {rel === 'friend' && null}
        <IgnoreButton player={{ user: name, name }} chat className="profile-more-item" />
        <span className="profile-more-item profile-more-voice"><VoiceMuteButton p={{ user: name, name }} /></span>
      </ProfileMore>
    </div>
  );
}

/* Overview: what they wear now, small, with the way to Looks */
function WearingNow({ look, flair, onOpen }: { look: Cosmetics; flair: string | null; onOpen: () => void }) {
  const skin = look.skin || 'classic';
  const name = (kind: string, key: string | undefined) => (!key || key === 'classic' ? 'Classic' : key === 'none' ? 'None' : ITEM_BY_ID[`${kind}.${key}`]?.name ?? key[0].toUpperCase() + key.slice(1));
  const item = ITEM_BY_ID[`skin.${skin}`] ?? ({ id: `skin.${skin}`, kind: 'skin', key: skin, name: name('skin', skin), price: 0, rarity: 'common' } as StoreItem);
  return (
    <button type="button" className="panel profile-wearing" data-testid="profile-wearing" onClick={onOpen}>
      <span className="profile-wearing-ball"></span>
      <span className="profile-wearing-text">
        <span className="k">Wearing now</span>
        <span className="profile-wearing-list">
          {flair && <Flair id={flair} size={16} still />}
          <span><b>Skin</b> {name('skin', look.skin)}</span>
          <span><b>Trail</b> {name('trail', look.trail)}</span>
          <span><b>Pop</b> {name('pop', look.pop)}</span>
        </span>
      </span>
      <span className="profile-ach-go">Looks</span>
    </button>
  );
}

/* your own profile's other actions, in a small menu on the page's body (the header clips what overflows it); kept
   mounted, so a box one of them opened stays open */
function ProfileMore({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) setAt({ left: Math.max(8, Math.min(r.left, innerWidth - 228)), top: r.bottom + 6 });
    setOpen((v) => !v);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !btn.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.store-modal, [role=dialog]') && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const shut = () => setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', shut, { passive: true });
    window.addEventListener('resize', shut);
    return () => (document.removeEventListener('pointerdown', away), document.removeEventListener('keydown', esc), window.removeEventListener('scroll', shut), window.removeEventListener('resize', shut));
  }, [open]);
  return (
    <div className="profile-more">
      <button ref={btn} type="button" className="btn sm" aria-expanded={open} aria-haspopup="menu" data-testid="profile-more" onClick={toggle}>More<IconChevronDown size={14} className="profile-chev" /></button>
      {createPortal(
        <div ref={menu} className="panel profile-more-menu" role="menu" data-testid="profile-more-menu" hidden={!open} style={{ left: at.left, top: at.top }} onClick={(e) => (e.target as Element).closest('a, [data-close]') && setOpen(false)}>{children}</div>,
        document.body,
      )}
    </div>
  );
}

function useProfileExtras(name: string, userId: number): { pets?: number; home?: boolean; records?: boolean } {
  /* (once the profile answered: a hidden one asks for nothing more) */
  const pets = undefined;
  const [home, setHome] = useState<boolean | undefined>(undefined);
  const [records, setRecords] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    const n = encodeURIComponent(name);
    
    const no = () => null;
    /* (course points or first clears count too: server/courseRecords.ts; the Records place asks the same paths, kept) */
    void Promise.all([api<{ record?: { played?: number } }>(`/cups/record?user=${n}`).catch(no), api<{ records?: unknown[] }>(`/runs/user/${n}`).catch(no), api<{ pts?: number; firsts?: unknown[] }>(`/records/user/${n}`).catch(no)]).then(async ([c, r, s]) => {
      if (!!c?.record?.played || !!r?.records?.length || !!s?.pts || !!s?.firsts?.length) return live && setRecords(true);
      /* (the league only when neither has anything) */
      const l = null;
      if (live) setRecords(false);
    });
    return () => {
      live = false;
    };
  }, [name, userId]);
  return { pets: undefined, home, records };
}
