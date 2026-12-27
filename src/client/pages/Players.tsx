import { lazyPart } from '../ui/lazyPart';
import { PlayerAvatar } from '../ui/avatar';
import { RefreshButton } from '../ui/refresh';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { useFriends } from '../lib/social';
import { navigate, onNavigate } from '../lib/router';
import { Link } from '../ui/bits';
import { IconSearch } from '../ui/icons';
import { CommunityTag } from '../ui/communityTag';
import { ClanTag } from '../ui/clanTag';
import { PlayersFeatured, ago, browsePage, type BrowseRow } from '../ui/playersFeatured';
import type { PlayerCounts } from '../../shared/adminAudit';
import { pageOf } from '../../shared/paging';
import { Pager, usePage } from '../ui/pager';
import { t } from '../../i18n/t/site';
import './players.css';

/* what players have been up to (ui/activity.tsx), loaded after the list */
const ActivityFeed = lazyPart(() => import('../ui/activity').then((m) => m.ActivityFeed));

/* one page from the server (numbered pages, shared/paging.ts) */
type Paged = { users: BrowseRow[]; total?: number; page?: number; per?: number };
type ListKey = 'new' | 'top' | 'active';
type Place = 'featured' | 'friends' | ListKey;
const PLACES: readonly Place[] = ['featured', 'friends', 'active', 'new', 'top'];
const isPlace = (v: unknown): v is Place => PLACES.includes(v as Place);
const placeOfUrl = (): Place => {
  const v = new URLSearchParams(location.search).get('list');
  return isPlace(v) ? v : 'featured';
};
const hrefOf = (p: string) => (p === 'featured' ? '/players' : p === 'friends' ? '/friends' : `/players?list=${p}`);
const shown = (u: { name: string; displayName?: string | null }) => u.displayName || u.name;

export default function Players() {
  const me = useMe();
  const friendsData = useFriends();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Paged | null>(null);
  const [place, setPlace] = useState<Place>(placeOfUrl);
  /* Social's panel picks the list (a page change; Back and Forward too) */
  useEffect(() => onNavigate(() => {
    if (location.pathname !== '/players') return;
    setQ('');
    setPlace(placeOfUrl());
  }), []);
  useEffect(() => {
    if (place === 'friends') navigate('/friends', true);
  }, []);
  const list: ListKey | null = place === 'new' || place === 'top' || place === 'active' ? place : null;
  const [rows, setRows] = useState<Paged | null>(null);
  /* ?page=: a new list or search starts at page 1 */
  const top = useRef<HTMLElement>(null);
  const term = q.trim();
  const [page, setPage] = usePage({ reset: `${place}|${term.length < 2 ? '' : term}`, anchor: top });
  const [err, setErr] = useState('');
  const [counts, setCounts] = useState<PlayerCounts | null>(null);
  /* (a try again: the same list asked again) */
  const [tries, setTries] = useState(0);
  useEffect(() => {
    api<PlayerCounts>('/players/counts').then(setCounts, () => {});
  }, []);
  /* the place in the URL once picked here (the first one came from it): a page change, so Social's panel follows */
  const opened = useRef(true);
  useEffect(() => {
    if (opened.current) return void (opened.current = false);
    navigate(hrefOf(place));
  }, [place]);
  useEffect(() => {
    if (term.length >= 2 || !list) return;
    let alive = true;
    setRows(null);
    setErr('');
    /* (page 1 is the one Featured asked for: kept a minute, ui/playersFeatured.ts) */
    (page === 1 ? browsePage(list) : api<Paged>(`/users/browse?sort=${list}&page=${page}`)).then((r) => alive && setRows(r), (e) => {
      if (!alive) return;
      setRows({ users: [] });
      setErr((e as Error).message);
    });
    return () => void (alive = false);
  }, [list, page, term.length >= 2, tries]);
  useEffect(() => {
    if (term.length < 2) return setFound(null);
    let alive = true;
    const tm = setTimeout(() => {
      api<Paged>(`/users/search?q=${encodeURIComponent(term)}&page=${page}`).then((r) => alive && setFound(r), (e) => alive && setErr((e as Error).message));
    }, 200);
    return () => (alive = false, clearTimeout(tm));
  }, [term, page]);
  const goPlace = (p: string) => {
    if (!isPlace(p)) return;
    if (p === 'friends') return navigate('/friends');
    setQ('');
    setPlace(p);
  };
  const friends = friendsData?.friends ?? null;
  const searching = term.length >= 2;
  const res = found ?? rows;
  const shownRows = res?.users ?? null;
  const info = pageOf(res?.total ?? shownRows?.length ?? 0, res?.page ?? 1, res?.per ?? 40);
  return (
    <div className="page players-page">
      {/* the title row, on the Store's measures: the title, then the search on the right (one row on every place, so
          the panel's top and the first block's top are one line and the panel never moves: ui/sideNav.css) */}
      <div className="pl-top page-head">
        <h1>{t('site.players.title')}<RefreshButton parts={['users', 'players']} /></h1>
        <div className="page-find">
          <div className="players-search">
            <IconSearch size={16} />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('site.players.find')} aria-label={t('site.players.find')} maxLength={20} data-testid="players-search" />
          </div>
        </div>
      </div>
      {!searching && place === 'featured' ? (
        <>
          <PlayersFeatured counts={counts} friends={friends} signedIn={me === undefined ? undefined : !!me} hrefOf={hrefOf} onPlace={goPlace} />
          {/* what players have been up to (ui/activity.tsx) */}
          <section className="players-activity" data-testid="players-activity">
            <ActivityFeed />
          </section>
        </>
      ) : (
        <>
          {err && <p className="form-err">{err}</p>}
          <section className="panel players-list" data-testid="players-list" ref={top}>
            {!shownRows ? (
              Array.from({ length: 8 }, (_, i) => <div key={i} className="players-row skel-row" aria-hidden><span className="skel players-skel" /></div>)
            ) : shownRows.length === 0 ? (
              <div className="players-empty" data-testid="players-empty">
                <span>{err ? t('site.players.error') : found ? t('site.players.noMatch', { q: term }) : list === 'active' ? t('site.players.nobodyToday') : t('site.players.none')}</span>
                {err && <button type="button" className="btn sm" onClick={() => setTries((n) => n + 1)} data-testid="players-retry">{t('site.players.retry')}</button>}
              </div>
            ) : (
              shownRows.map((u) => (
                <Link key={u.name} to={`/u/${encodeURIComponent(u.name)}`} className="players-row">
                  <PlayerAvatar name={shown(u)} av={u.av} flair={u.flair} size={30} />
                  <span className="players-name">
                    <b><ClanTag name={u.name} plain />{shown(u)}<CommunityTag name={u.name} plain /></b>
                    {u.displayName && u.displayName !== u.name && <span className="muted small">@{u.name}</span>}
                  </span>
                  {u.joined && list === 'new' && !found ? <span className="muted small">{t('site.players.joined', { day: new Date(u.joined).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) })}</span> : null}
                  {u.seen && list === 'active' && !found ? <span className="muted small" title={new Date(u.seen).toLocaleString()}>{ago(u.seen)}</span> : null}
                  <span className="lvl-chip">{u.level}°</span>
                </Link>
              ))
            )}
          </section>
          <Pager info={info} onPage={setPage} label="Player pages" testId="players-pager" />
        </>
      )}
    </div>
  );
}
