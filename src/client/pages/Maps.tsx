/* (its rules from styles.css: first-load CSS split) */
import './Maps.styles.css';
import { RefreshButton } from '../ui/refresh';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPrivateGame, favMap, type MapSort } from '../lib/api';
import { markCourseTrip } from '../lib/courseTrip';
import { POOL_MAX } from '../../shared/protocol';
import { adventureOn } from '../../shared/adventureLive';
import { useMapSearch, type MapTab } from '../lib/useMapSearch';
import { effectiveSort } from '../ui/MapQueryBar';
import { Pager, usePage } from '../ui/pager';
import { PER, pageOf } from '../../shared/paging';
import { RotationShelves } from '../ui/mapShelves';
import { SORT_DIRS, hasText, parseQuery } from '../../shared/mapSearch';
import { hashTag } from '../../shared/mapTags';
import { IconHash, TagsPlace } from '../ui/mapTags';
import { navigate } from '../lib/router';
import { fortunateId } from '../../shared/fortunate';
import { useMe } from '../lib/me';
import { Link } from '../ui/bits';
import { AddManyToList } from '../ui/mapLists';
import { IconCheck, IconClock, IconFlag, IconHeart, IconList, IconMap, IconPlay, IconPlus, IconSpark, IconStar, IconThumbUp, IconUser } from '../ui/icons';
import { MapFiles } from '../ui/mapFiles';
import { MapCardMenu, UndoBar, cardPowers, restoreOne } from '../ui/mapDelete';
import { ListBrowse } from '../ui/listBrowse';
import * as EI from '../editor/icons';
import { PROGRESS_LIVE } from '../../shared/progressLive';
import { RecentPlays } from '../ui/recentPlays';
import { WEEKLY_ON } from '../../shared/weeklyRotationLive';
import { WeekRotation } from '../ui/weekRotation';
import { MapCard, type CardMap } from '../ui/mapCard';
import { listLine } from '../../shared/mapStats';
import { MAIN_MODES, MAIN_SORTS, MORE_MODES, MORE_SORTS, MapsBrowseBar, MapsSearch, activeCount, modeLabel, type BrowseState } from '../ui/mapsFilter';
import { SideBar, SideNav, type SideGroup } from '../ui/sideNav';
import { MapsFeatured } from '../ui/mapsFeatured';
import type { SearchCounts } from '../lib/useMapSearch';
import { t } from '../../i18n/t/site';
import './maps.css';

type Tab = 'featured' | 'play' | 'browse' | 'mine';
/* views inside a tab: this week and next (Play), other people's lists (Browse), your recent games' maps (My maps) */
type Sub = 'week' | 'lists' | 'recent' | 'tags';
const SUB_TAB: Record<Sub, Tab> = { week: 'play', lists: 'browse', recent: 'mine', tags: 'browse' };
/* the panel's lists: All maps in that order */
const LIST_SORT = { new: 'new', top: 'top', picks: 'picks' } as const;
const SHOW_PARAM: Partial<Record<MapTab, string>> = { builtin: 'official', community: 'community', imported: 'imported', favs: 'favorites' };
const PARAM_SHOW: Record<string, MapTab> = { official: 'builtin', builtin: 'builtin', community: 'community', imported: 'imported', favorites: 'favs', favs: 'favs' };
/* the old tabs' links, and where each opens now */
const OLD_SORT: Record<string, MapSort> = { hot: 'hot', trending: 'trending', top: 'top', plays: 'plays', promising: 'hotnew' };
const SORTS = new Set<string>(['match', ...MAIN_SORTS.map(([s]) => s), ...MORE_SORTS]);
const MODES = new Set(['ctf', 'nf', 'egg', 'rally', 'gravity', 'race', 'knock', 'infect', 'trails', 'disc', 'hang', 'mini']);

interface Kept { sort?: MapSort | null; mode?: string | null; show?: MapTab; more?: boolean }
const KEEP = 'tb.maps';
function kept(): Kept {
  try {
    return JSON.parse(localStorage.getItem(KEEP) ?? '{}') as Kept;
  } catch {
    return {};
  }
}
function keep(p: Kept) {
  try {
    localStorage.setItem(KEEP, JSON.stringify({ ...kept(), ...p }));
  } catch {
    /* (private windows: not kept) */
  }
}

/* the page's state from its address, else what this browser used last */
function fromUrl(): { tab: Tab; sub: Sub | null; b: BrowseState; weekPlays: boolean } {
  const p = new URLSearchParams(location.search);
  const k = kept();
  const f = p.get('filter') ?? '';
  /* (cleaned as the index cleans a tag: a filtered word is no tag, shared/mapTags.ts hashTag) */
  const tagQ = (p.get('tag') ?? '').split(',').map((t) => hashTag(t.trim())).filter(Boolean).map((t) => `tag:${t}`);
  const query = [p.get('q') ?? '', ...tagQ].filter(Boolean).join(' ');
  const urlSort = p.get('sort') ?? '';
  const sortP = SORTS.has(urlSort) ? (urlSort as MapSort) : f in OLD_SORT ? OLD_SORT[f] : null;
  const showP = PARAM_SHOW[p.get('show') ?? ''] ?? PARAM_SHOW[f] ?? null;
  const modeP = MODES.has(p.get('mode') ?? '') ? p.get('mode') : null;
  const dirP = p.get('dir') === 'asc' || p.get('dir') === 'desc' ? (p.get('dir') as 'asc' | 'desc') : null;
  const sub: Sub | null = f === 'week' && WEEKLY_ON ? 'week' : f === 'lists' ? 'lists' : f === 'tags' ? 'tags' : f === 'recent' && PROGRESS_LIVE ? 'recent' : null;
  /* a link that says how to browse opens Browse with only what it says; Browse alone gets this browser's last choices */
  const browseLink = !!(query || sortP || showP || modeP || f === 'all');
  /* (a bare /maps opens Featured, as /store does) */
  const tab: Tab = location.pathname === '/maps/mine' ? 'mine' : sub ? SUB_TAB[sub] : browseLink || p.get('tab') === 'browse' ? 'browse' : f === 'rotation' || p.get('tab') === 'play' ? 'play' : 'featured';
  const b: BrowseState = browseLink
    ? { query, sort: sortP, dir: dirP, mode: modeP, show: showP ?? 'all' }
    : { query: '', sort: k.sort && SORTS.has(k.sort) ? k.sort : null, dir: null, mode: k.mode && MODES.has(k.mode) ? k.mode : null, show: k.show && k.show in SHOW_PARAM ? k.show : 'all' };
  return { tab, sub, b, weekPlays: p.get('week') === '1' };
}

export default function Maps() {
  const me = useMe();
  const [init] = useState(fromUrl);
  const [tab, setTab] = useState<Tab>(init.tab);
  const [sub, setSub] = useState<Sub | null>(init.sub);
  const [b, setB] = useState<BrowseState>(() => (init.weekPlays && init.b.sort === 'plays' ? { ...init.b, sort: 'playsweek' } : init.b));
  const [more, setMore] = useState(() => kept().more === true);
  const setBrowse = (p: Partial<BrowseState>) =>
    setB((was) => {
      const next = { ...was, ...p };
      if (next.dir && !SORT_DIRS[next.sort ?? 'trending']) next.dir = null;
      keep({ sort: next.sort === 'match' ? null : next.sort, mode: next.mode, show: next.show });
      return next;
    });
  const [navOpen, setNavOpen] = useState(false);
  /* the Filter panel and My maps' Import, each opened from the head row into the content column */
  const [filterOpen, setFilterOpen] = useState(false);
  const [imp, setImp] = useState(false);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const pickTab = (to: Tab) => {
    setTab(to);
    setSub(null);
    setNavOpen(false);
    setImp(false);
    setFilterOpen(false);
    stopSelecting();
  };
  const openSub = (s: Sub) => {
    setTab(SUB_TAB[s]);
    setSub(s);
    stopSelecting();
    scrollTo({ top: 0 });
  };
  /* Popular by default, Best match while there are words */
  const sort: MapSort = b.sort === null || (b.sort === 'match' && !hasText(b.query)) ? (hasText(b.query) ? 'match' : 'trending') : effectiveSort(b.sort, b.query);
  const dir = SORT_DIRS[sort] ? b.dir : null;
  /* the address follows the page, so Back from a map returns to the same view and a search can be shared */
  useEffect(() => {
    const q = new URLSearchParams();
    if (sub) {
      q.set('filter', sub);
      if (sub === 'lists') for (const k of ['lq', 'lsort']) { const v = new URLSearchParams(location.search).get(k); if (v) q.set(k, v); }
    } else if (tab === 'browse') {
      q.set('tab', 'browse');
      if (b.query.trim()) q.set('q', b.query.trim());
      if (b.sort && b.sort !== 'match') q.set('sort', b.sort);
      if (dir) q.set('dir', dir);
      if (b.mode) q.set('mode', b.mode);
      if (SHOW_PARAM[b.show]) q.set('show', SHOW_PARAM[b.show]!);
    } else if (tab === 'play') {
      q.set('tab', 'play');
    }
    /* (Featured is plain /maps) */
    for (const [k, v] of new URLSearchParams(location.search)) if (/^[a-z]*page$/.test(k)) q.set(k, v);
    const want = tab === 'mine' && !sub ? '/maps/mine' : `/maps${q.toString() ? `?${q}` : ''}`;
    if (location.pathname + location.search !== want) history.replaceState(history.state, '', want);
  }, [tab, sub, b, dir]);

  const browsing = tab === 'browse' && !sub;
  const gridTop = useRef<HTMLDivElement>(null);
  const [page, setPage] = usePage({ reset: `${tab}|${sub}|${b.mode}|${b.show}|${b.query.trim()}|${sort}|${dir}`, anchor: gridTop });
  const { maps, setMaps, counts, total, loading: sorting, err, setErr, reload } = useMapSearch({ q: b.query, sort, dir, view: null, filter: b.show, mode: b.mode, limit: PER.cards, page }, browsing);
  const info = pageOf(total, page, PER.cards);
  /* a page past the end (a shared link, maps gone since): the last page */
  useEffect(() => {
    if (browsing && maps && !maps.length && total > 0 && page > info.pages) setPage(info.pages);
  }, [maps, total, page]);
  const [busy, setBusy] = useState('');
  /* Select (Browse): tick maps, kept in the order ticked, for the bar's bulk actions */
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [bulkMsg, setBulkMsg] = useState('');
  const togglePick = (id: string) => {
    setBulkMsg('');
    setPicked((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  };
  function stopSelecting() {
    setSelecting(false);
    setPicked([]);
    setBulkMsg('');
  }
  useEffect(() => {
    if (!selecting) return;
    /* Esc leaves select mode, unless it's closing the list menu */
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.list-menu') && stopSelecting();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [selecting]);
  const favPicked = async () => {
    if (!me) return navigate('/account');
    const todo = picked.filter((id) => !maps?.find((m) => m.id === id)?.myFav);
    setBusy('bulk');
    setErr('');
    try {
      for (const id of todo) {
        const r = await favMap(id, true);
        setMaps((ms) => ms && ms.map((x) => (x.id === id ? { ...x, ...r } : x)));
      }
      setBulkMsg(todo.length ? `Favorited ${todo.length}.` : 'All favorited already.');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const playPicked = async () => {
    setBusy('bulk');
    try {
      navigate(`/g/${await createPrivateGame({ pool: picked })}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy('');
    }
  };
  const play = async (id: string) => {
    setBusy(id);
    try {
      const code = await createPrivateGame({ mapId: id });
      /* (a course map's run comes back here, lib/courseTrip.ts) */
      markCourseTrip(code);
      navigate(`/g/${code}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy('');
    }
  };

  /* a card's Delete or Archive (ui/mapDelete.tsx): the card leaves the list where it is, nothing else reloads, and the
     one who deleted it gets Undo, which puts the card back in its place */
  const [gone, setGone] = useState<{ m: CardMap; at: number; how: 'deleted' | 'archived' } | null>(null);
  const dropCard = (m: CardMap, how: 'deleted' | 'archived') => {
    const at = (maps ?? []).findIndex((x) => x.id === m.id);
    setMaps((ms) => ms && ms.filter((x) => x.id !== m.id));
    setGone({ m, at, how });
  };
  const undoCard = async () => {
    const g = gone;
    if (!g) return;
    await restoreOne(g.m.id);
    setMaps((ms) => {
      if (!ms || ms.some((x) => x.id === g.m.id)) return ms;
      const n = [...ms];
      n.splice(g.at < 0 ? n.length : Math.min(g.at, n.length), 0, g.m as never);
      return n;
    });
  };
  const shown = (maps ?? []) as CardMap[];
  const filtered = activeCount(b) > 0;
  /* how the list is ranked, in plain words, under its order row; said as it is when its first map doesn't meet the
     list's rule (nothing rising this week, nothing rated enough: shared/mapStats.ts listLine) */
  const why = listLine(sort, page === 1 ? shown[0] ?? null : undefined, dir);
  /* a tag chip or the Tags place: All maps (or the list you're on) filtered by that tag too, shown as a chip to take off */
  const tagOn = new Set(parseQuery(b.query).tags);
  const tagGo = (tag: string, fresh?: boolean) => {
    stopSelecting();
    setTab('browse');
    setSub(null);
    if (fresh) setBrowse({ query: `tag:${tag}`, mode: null, show: 'all', sort: 'plays', dir: null });
    else if (!tagOn.has(tag)) setBrowse({ query: `${b.query.trim()} tag:${tag}`.trim() });
    scrollTo({ top: 0 });
  };
  const back = (label: string, to: Tab) => (
    <button type="button" className="maps-back" onClick={() => pickTab(to)} data-testid="maps-back">← {label}</button>
  );

  /* the whole catalog's counts for the panel: from an answer that lists every map (no words, every source, not a
     list that keeps only some), else Featured's */
  const [allCounts, setAllCounts] = useState<SearchCounts | null>(null);
  useEffect(() => {
    if (browsing && counts && !hasText(b.query) && b.show === 'all' && sort !== 'picks') setAllCounts(counts);
  }, [counts]); // eslint-disable-line react-hooks/exhaustive-deps
  /* where you are, in the panel's words */
  const place: string = sub === 'week' ? 'play' : sub ?? (tab !== 'browse' ? tab : b.show === 'favs' ? 'favs' : b.mode ? `mode-${b.mode}` : b.sort && b.sort in LIST_SORT && !hasText(b.query) ? b.sort : 'all');
  const goPlace = (id: string) => {
    setNavOpen(false);
    if (id === 'adventures') return navigate('/adventures');
    if (id === 'featured' || id === 'play' || id === 'mine') return pickTab(id);
    if (id === 'lists' || id === 'recent' || id === 'tags') return openSub(id);
    stopSelecting();
    setTab('browse');
    setSub(null);
    if (id === 'all') setBrowse({ query: '', mode: null, show: 'all', sort: null, dir: null });
    else if (id === 'favs') setBrowse({ query: '', mode: null, show: 'favs', sort: null, dir: null });
    else if (id === 'popular') setBrowse({ query: '', mode: null, show: 'all', sort: 'playsweek', dir: null });
    else if (id.startsWith('mode-')) setBrowse({ mode: id.slice(5), show: b.show === 'favs' ? 'all' : b.show });
    else if (id in LIST_SORT) setBrowse({ query: '', mode: null, show: 'all', sort: LIST_SORT[id as keyof typeof LIST_SORT], dir: null });
    scrollTo({ top: 0 });
  };
  const hrefOf = (id: string) =>
    id === 'featured' ? '/maps' : id === 'play' ? '/maps?tab=play' : id === 'mine' ? '/maps/mine' : id === 'lists' || id === 'recent' || id === 'tags' ? `/maps?filter=${id}` : id === 'all' ? '/maps?tab=browse' : id === 'favs' ? '/maps?show=favorites' : id.startsWith('mode-') ? `/maps?mode=${id.slice(5)}` : `/maps?sort=${id}`;
  const L = (id: string, label: string, icon: ReactNode, testid: string, n?: number) => ({ id, label, href: hrefOf(id), icon, n, testid });
  const modeN = (k: string) => allCounts?.modes[k as keyof SearchCounts['modes']] ?? 0;
  /* the modes with maps (all of them until the counts come) */
  const modes = [...MAIN_MODES, ...MORE_MODES].filter((k) => !allCounts || modeN(k) > 0 || b.mode === k);
  const groups: SideGroup[] = [
    { id: 'featured', label: t('site.maps.featured'), icon: <IconSpark size={15} />, links: [L('featured', t('site.maps.featured'), <IconSpark size={15} />, 'maps-nav-featured')] },
    { id: 'play', label: t('site.maps.quickPlay'), icon: <IconPlay size={15} />, sep: !adventureOn(), links: [L('play', t('site.maps.quickPlay'), <IconPlay size={15} />, 'maps-tab-play')] },
    ...(adventureOn() ? [{ id: 'adventures', label: 'Adventures', icon: <IconMap size={15} />, sep: true, links: [{ id: 'adventures', label: 'Adventures', href: '/adventures', icon: <IconMap size={15} />, testid: 'maps-nav-adventures' }] }] : []),
    { id: 'all', label: t('site.maps.all'), icon: <IconMap size={15} />, links: [L('all', t('site.maps.all'), <IconMap size={15} />, 'maps-tab-browse')] },
    { id: 'modes', label: t('site.maps.modes'), icon: <IconFlag size={15} />, fold: true, links: modes.map((k) => L(`mode-${k}`, modeLabel(k), null, `maps-nav-mode-${k}`, modeN(k))) },
    { id: 'tags', label: t('site.maps.tags'), icon: <IconHash size={15} />, links: [L('tags', t('site.maps.tags'), <IconHash size={15} />, 'maps-nav-tags')] },
    { id: 'new', label: t('site.maps.new'), icon: <IconClock size={15} />, links: [L('new', t('site.maps.new'), <IconClock size={15} />, 'maps-nav-new')] },
    { id: 'top', label: t('site.maps.top'), icon: <IconThumbUp size={15} />, links: [L('top', t('site.maps.top'), <IconThumbUp size={15} />, 'maps-nav-top')] },
    { id: 'picks', label: t('site.maps.picks'), icon: <IconStar size={15} />, sep: true, links: [L('picks', t('site.maps.picks'), <IconStar size={15} />, 'maps-nav-picks')] },
    { id: 'mine', label: t('site.maps.mine'), icon: <IconUser size={15} />, links: [L('mine', t('site.maps.mine'), <IconUser size={15} />, 'maps-tab-mine')] },
    ...(me ? [{ id: 'favs', label: t('site.maps.favs'), icon: <IconHeart size={15} />, links: [L('favs', t('site.maps.favs'), <IconHeart size={15} />, 'maps-nav-favs')] }] : []),
    { id: 'lists', label: t('site.maps.lists'), icon: <IconList size={15} />, links: [L('lists', t('site.maps.lists'), <IconList size={15} />, 'maps-nav-lists')] },
    ...(me && PROGRESS_LIVE ? [{ id: 'recent', label: t('site.maps.recent'), icon: <IconClock size={15} />, links: [L('recent', t('site.maps.recent'), <IconClock size={15} />, 'maps-nav-recent')] }] : []),
  ];
  const curGroup = groups.find((g) => g.links.some((l) => l.id === place));
  const curLink = curGroup?.links.find((l) => l.id === place);
  const leadBack = sub === 'week' ? back('Play', 'play') : sub === 'lists' ? back('Browse', 'browse') : sub === 'recent' ? back('My maps', 'mine') : null;
  const leadTools = browsing ? <MapsBrowseBar part="head" b={b} set={setBrowse} counts={counts} signedIn={!!me} more={more} onMore={(o) => { setMore(o); keep({ more: o }); }} open={filterOpen} setOpen={setFilterOpen} />
    : tab === 'mine' && !sub ? <MineTools signedIn={me === undefined ? undefined : !!me} imp={imp} onImp={setImp} onSub={openSub} onFavs={() => { setTab('browse'); setSub(null); setBrowse({ show: 'favs' }); }} />
    : null;
  return (
    <div className="page maps-page" data-view={tab}>
      { }
      <div className="maps-head page-head">
        <h1>{t('site.maps.title')}<RefreshButton parts={['maps', 'lists', 'rotation']} /></h1>
        {/* the search, every place (words take you to All maps; ui/sideNav.css .page-find) */}
        <div className="page-find">
          <MapsSearch key="search" q={b.query} onQuery={(query) => {
            if (!browsing) { stopSelecting(); setTab('browse'); setSub(null); }
            setBrowse({ query });
          }} />
        </div>
        <span className="maps-head-gap" />
        <Link to="/learn" className="maps-earn" data-testid="maps-earn"><span className="maps-earn-lead">Make a map. </span>Earn TagCoins when others play it.</Link>
        {/* (a mode picked: the editor opens on that mode's template, editor/modeTemplates.ts) */}
        <Link to={b.mode ? `/editor?template=${b.mode === 'mini' ? 'more' : `mode-${b.mode}`}` : '/editor'} className="btn sm maps-make" data-testid="maps-make" aria-label={t('site.maps.make')} title={t('site.maps.make')}><IconPlus size={15} /><span className="maps-make-t">{t('site.maps.make')}</span></Link>
      </div>
      <div className={`store-layout${navOpen ? ' nav-open' : ''}`}>
        <SideBar name="maps" label={t('site.maps.title')} open={navOpen} onToggle={() => setNavOpen((v) => !v)} current={<>{curGroup?.icon}<span>{curLink?.label ?? t('site.maps.featured')}</span></>}>
          <SideNav name="maps" groups={groups} cur={place} onPick={goPlace} isOpen={(g) => folds[g.id] ?? g.links.some((l) => l.id === place)} onFold={(g) => setFolds((o) => ({ ...o, [g.id]: !(o[g.id] ?? g.links.some((l) => l.id === place)) }))} />
        </SideBar>
        <div className="store-main">
          { }
          <div ref={gridTop} />
          {(leadBack || leadTools) && <div className="maps-lead mfl-row" data-testid="maps-lead">{leadBack}{leadTools}</div>}
      {browsing && <MapsBrowseBar part="below" b={b} set={setBrowse} counts={counts} signedIn={!!me} more={more} onMore={(o) => { setMore(o); keep({ more: o }); }} open={filterOpen} setOpen={setFilterOpen} />}
      {tab === 'mine' && !sub && imp && <MineImport />}
      {err && !(browsing && !shown.length) && <div className="form-err" style={{ marginBottom: 16 }}>{err}</div>}
      {sub === 'week' ? (
        <WeekRotation />
      ) : sub === 'lists' ? (
        <ListBrowse />
      ) : sub === 'recent' ? (
        <RecentPlays />
      ) : sub === 'tags' ? (
        <TagsPlace onTag={(tag) => tagGo(tag, true)} />
      ) : tab === 'featured' ? (
        <MapsFeatured onTry={(id) => void play(id)} onPlace={goPlace} onCounts={(c) => setAllCounts((was) => was ?? c)} />
      ) : tab === 'play' ? (
        <RotationShelves onWeek={WEEKLY_ON ? () => openSub('week') : undefined} />
      ) : tab === 'mine' ? (
        <MineTab signedIn={me === undefined ? undefined : !!me} />
      ) : (
        <>
          {maps !== null && !!shown.length && (
            <div className="maps-count">
              <span data-testid="maps-total">{total.toLocaleString()} {total === 1 ? 'map' : 'maps'}</span>
              {why && <span className="maps-why" data-testid="maps-why">{why}</span>}
              <span className="maps-count-act">
                <button type="button" className="linkbtn" onClick={() => openSub('lists')} data-testid="maps-lists">Map lists</button>
                <button type="button" className={`linkbtn${selecting ? ' on' : ''}`} aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))} data-testid="maps-select">
                  <IconCheck size={14} />{selecting ? 'Done' : 'Select'}
                </button>
              </span>
            </div>
          )}
          {maps === null ? (
            <ul className="mc-grid" aria-busy="true">{Array.from({ length: 8 }, (_, i) => <li key={i} className="skel mc-skel" />)}</ul>
          ) : shown.length === 0 ? (
            <div className="panel maps-empty" data-testid="maps-empty">
              <span>{err ? t('site.maps.error') : b.show === 'favs' && !b.query.trim() && !b.mode ? 'No favorites yet. Tap the heart on a map’s page.' : place === 'picks' || (place.startsWith('mode-') && !hasText(b.query)) ? t('site.maps.noneHere') : 'No maps match.'}</span>
              {err && <button type="button" className="btn sm" onClick={reload} data-testid="maps-retry">{t('site.maps.retry')}</button>}
              {!err && (place === 'picks' || place.startsWith('mode-')) && !hasText(b.query) ? (
                <button type="button" className="btn sm" onClick={() => goPlace('all')} data-testid="maps-empty-all">{t('site.maps.all')}</button>
              ) : !err && filtered && <button type="button" className="btn sm" onClick={() => setBrowse({ query: '', mode: null, show: 'all', sort: null, dir: null })}>Clear filters</button>}
            </div>
          ) : (
            <ul className={`mc-grid${sorting ? ' maps-sorting' : ''}`}>
              {shown.map((m) => (
                <MapCard key={m.id} m={m} busy={busy === m.id} onPlay={() => void play(m.id)} sort={sort} tick={selecting ? picked.indexOf(m.id) + 1 : undefined} onTick={() => togglePick(m.id)} keep onTag={tagGo} tagOn={tagOn} menu={cardPowers(m, me) ? <MapCardMenu m={m} me={me} onGone={(how) => dropCard(m, how)} /> : undefined} />
              ))}
            </ul>
          )}
          {maps && !!shown.length && <Pager info={info} onPage={setPage} label="Map pages" testId="maps-pager" />}
        </>
      )}
      {gone && (
        <UndoBar
          key={gone.m.id}
          text={gone.how === 'archived' ? t('site.mapDelete.archived', { name: gone.m.name }) : t('site.mapDelete.deleted', { name: gone.m.name })}
          onUndo={gone.how === 'deleted' ? undoCard : undefined}
          onDone={() => setGone(null)}
        />
      )}
      {selecting && browsing && (
        <div className="panel select-bar" role="toolbar" aria-label="Selected maps">
          <span className="select-count"><b>{picked.length}</b> selected</span>
          {bulkMsg && <span className="muted small">{bulkMsg}</span>}
          <span className="select-act">
            {!!picked.length && <button type="button" className="btn sm ghost" onClick={() => { setPicked([]); setBulkMsg(''); }}>Clear</button>}
            <AddManyToList mapIds={picked} />
            <button type="button" className="btn sm" disabled={!picked.length || busy === 'bulk'} title={me ? undefined : 'Sign in to save favorites'} onClick={() => void favPicked()}>
              <IconHeart size={15} />
              Favorite
            </button>
            <button type="button" className="btn sm primary" disabled={!picked.length || picked.length > POOL_MAX || busy === 'bulk'} title={picked.length > POOL_MAX ? `Up to ${POOL_MAX} maps in a game` : undefined} onClick={() => void playPicked()}>
              <IconPlay size={14} />
              {picked.length ? `Play these ${picked.length}` : 'Play these'}
            </button>
            <button type="button" className="btn sm" onClick={stopSelecting}>Done</button>
          </span>
        </div>
      )}
        </div>
      </div>
    </div>
  );
}

/* My maps' links in the head row: your other map places, and Import a classic map (its form opens under the line) */
function MineTools({ signedIn, imp, onImp, onSub, onFavs }: { signedIn: boolean | undefined; imp: boolean; onImp: (on: boolean) => void; onSub: (s: Sub) => void; onFavs: () => void }) {
  if (signedIn === undefined) return null;
  return (
    <div className="maps-mine-tools">
      {signedIn && <button type="button" className="linkbtn" onClick={onFavs} data-testid="maps-mine-favs"><IconHeart size={14} />Favorites</button>}
      {signedIn && <Link to="/lists" className="linkbtn"><IconList size={14} />Your lists</Link>}
      {/* (your adventures and New adventure: pages/Adventures.tsx) */}
      {signedIn && adventureOn() && <Link to="/adventures" className="linkbtn" data-testid="maps-mine-adventures"><IconMap size={14} />Adventures</Link>}
      {signedIn && PROGRESS_LIVE && <button type="button" className="linkbtn" onClick={() => onSub('recent')} data-testid="maps-mine-recent">Recently played</button>}
      <button type="button" className={`linkbtn${imp ? ' on' : ''}`} aria-expanded={imp} onClick={() => onImp(!imp)} data-testid="maps-import">Import ClassicGame map</button>
    </div>
  );
}

/* Import: a Fortunate Maps link (or its number) opens straight into the editor (/editor?import=<id>) */
function MineImport() {
  const [impLink, setImpLink] = useState('');
  const impId = fortunateId(impLink);
  return (
    <form className="maps-import" onSubmit={(e) => { e.preventDefault(); if (impId) navigate(`/editor?import=${impId}`); }}>
      <input value={impLink} onChange={(e) => setImpLink(e.target.value)} placeholder="Fortunate Maps link or number" aria-label="Fortunate Maps link or number" autoFocus data-testid="maps-import-link" />
      <button className="btn primary" disabled={!impId} data-testid="maps-import-go">Import and test</button>
      <Link to="/editor?import=1" className="maps-import-files">Or PNG and JSON files</Link>
      {impLink.trim() && !impId && <p className="maps-import-err">That isn’t a Fortunate Maps link.</p>}
    </form>
  );
}

/* My maps: your files (ui/mapFiles.tsx) */
function MineTab({ signedIn }: { signedIn: boolean | undefined }) {
  if (signedIn === undefined) return <div className="skel" style={{ height: 320 }} />;
  return (
    <>
      {!signedIn ? (
        <div className="panel empty">
          <span className="empty-ico"><EI.IFolder size={26} /></span>
          <h3>My maps</h3>
          <p>Sign in to keep your maps in one place.</p>
          <Link to="/account" className="btn primary sm">Sign in</Link>
        </div>
      ) : (
        <div className="panel maps-mine">
          <MapFiles
            page
            onOpen={(it) => navigate(it.kind === 'map' ? `/editor?map=${encodeURIComponent(it.key)}` : `/editor?draft=${it.key}`)}
            onView={(id) => navigate(`/map/${encodeURIComponent(id)}`)}
          />
        </div>
      )}
    </>
  );
}
