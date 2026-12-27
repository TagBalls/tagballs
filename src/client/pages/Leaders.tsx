/* (its rules from styles.css: first-load CSS split) */
import './Leaders.styles.css';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { COOKIELESS_LIVE } from '../../shared/privacyLive';
import { RefreshButton } from '../ui/refresh';
import { levelForXp } from '../../shared/protocol';
import { api, shownName } from '../lib/api';
import { Flair, fmtDuration, Link } from '../ui/bits';
import { Pager, usePage, usePaged } from '../ui/pager';
import { PER, pageOf, type PageInfo } from '../../shared/paging';
import { IconFlag, IconGrid, IconPlay, IconShield, IconSpark, IconStar, IconThumbUp, IconTrophy, IconUser, IconUsers } from '../ui/icons';
import { PlusMark } from '../ui/storebits';
import { PrestigeMark } from '../ui/prestige';
import { CountryFlag } from '../ui/countryFlag';
import { PlayerAvatar } from '../ui/avatar';
import { SideBar, SideNav, type SideGroup } from '../ui/sideNav';
import { LeadersFeatured } from '../ui/leadersFeatured';
import { t } from '../../i18n/t/site';
import { RankLine, TierBadge } from '../ui/ratedBadge';
import { TeamTag } from '../ui/teams';

import { SEASON_PLACEMENT, seasonLabel } from '../../shared/rankedSeason';
import { PLACEMENT_GAMES, RATED_QUEUES, RATED_QUEUE_LABEL, TEAM_PLACEMENT, isRatedQueue, tierFor, type RankInfo, type RatedQueue } from '../../shared/ranks';
import type { AwardPeriod } from '../../shared/leaderAwards';
import type { TeamBoardRow } from '../../shared/teams';
import { StatBoards } from '../ui/statBoards';
import { PickMenu } from '../ui/pickMenu';
import { useMe } from '../lib/me';
import './leaders.css';
import { fullWhen, relWhen } from '../lib/when';
import { rankedOn } from '../lib/rankedOn';

import { boardMinOf } from '../../shared/boardMin';
import { FloorYouRow, floorEmpty, floorNote, type FloorYou } from '../ui/boardFloor';
import { LAST300, isLast300Line, type Last300Line } from '../../shared/last300';
const RankedBoard = lazy(() => import('../ui/rankedPanel').then((m) => ({ default: m.RankedBoard })));

const STATS = [
  ['score', 'Score'], ['rating', 'Rating'], ['teams', 'Teams'], ['winrate', 'Win rate'], ['captures', 'Captures'], ['wins', 'Wins'], ['games', 'Games'], ['stats', 'More stats'], ['degree', 'Degree'],
] as const;
const PERIODS = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['all', 'All time']] as const;
/* boards that don't follow the period: rating is every rated game, win rate the last 300, teams their scrim Elo */
const NO_PERIOD = new Set<string>(['rating', 'winrate', 'teams', 'degree']);

/* The board and period live in the URL (?board=wins&period=month) so links work; the last choice is remembered for
   a plain /leaders. */
const PICK_KEY = 'tagballs.leaders';
const isStat = (v: unknown): v is string => STATS.some((s) => s[0] === v);
const isPeriod = (v: unknown): v is string => PERIODS.some((p) => p[0] === v);
/* the Rating board has one per ranked queue (?queue=), in place of the periods */
function firstPick(): { stat: string; period: string; queue: RatedQueue } {
  let saved: { stat?: unknown; period?: unknown; queue?: unknown } = {};
  try {
    saved = JSON.parse(localStorage.getItem(PICK_KEY) ?? '{}') ?? {};
  } catch {
    /* private window */
  }
  const q = new URLSearchParams(location.search);
  const stat = q.get('board') ?? saved.stat;
  const period = q.get('period') ?? saved.period;
  const queue = q.get('queue') ?? saved.queue;
  /* (a bare /leaders opens Featured, as /maps and /store do: this week's score board is its answer) */
  if (!q.has('board')) return { stat: 'score', period: 'week', queue: isRatedQueue(queue) ? queue : 'ctf' };
  return { stat: isStat(stat) ? stat : 'score', period: isPeriod(period) ? period : 'week', queue: isRatedQueue(queue) ? queue : 'ctf' };
}
/* the Degree board (server/db.ts leaders): prestige first, then degree */
const DEGREE_NOTE = 'Prestige first, then degree. Hidden degrees stay off.';
/* who counts on each Rating board */
/* the Win rate board's two lines (server/last300.ts): casual or ranked games, each player's newest LAST300 with stats on */
const LINES = [['casual', 'Casual'], ['ranked', 'Ranked']] as const;
const LINE_NOTE: Record<Last300Line, string> = { casual: `Newest ${LAST300} casual games with stats on.`, ranked: `Newest ${LAST300} ranked games with stats on.` };
const QUEUE_NOTE: Record<RatedQueue, string> = {
  ctf: `Capture the flag, 2 v 2 or bigger with real players. Placed after ${PLACEMENT_GAMES} ranked games.`,
  nf: `Neutral flag, 2 v 2 or bigger with real players. Placed after ${PLACEMENT_GAMES} ranked games.`,
  duel: `Duels, 1 v 1 with real players. Placed after ${PLACEMENT_GAMES} ranked duels.`,
  ofm: `OFM, 1 v 1: hold the one flag longest. Placed after ${PLACEMENT_GAMES} ranked games.`,
  egg: `Eggball, 6 v 6 rooms; counts with 4 or more real players a side. Placed after ${PLACEMENT_GAMES} ranked games.`,
};

interface Row { name: string; displayName: string | null; flair: string | null; flag?: string | null; xp: number; value: number; games: number; wins: number; plus?: number; raw?: number; prestige?: number; av?: string }
/* the last closed day, week and month: top 3 and what they won (src/server/leaderAwards.ts) */
interface Winner { rank: number; value: number; xp: number; name: string; displayName: string | null; flair: string | null; plus: number; award: string | null }
interface Closed { period: AwardPeriod; start: number; end: number; rows: Winner[] }
const LAST: Record<AwardPeriod, string> = { day: 'Yesterday', week: 'Last week', month: 'Last month' };
const utc = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
/* when the current UTC day, week (from Monday) or month ends (shared/leaderAwards.ts periods) */
function periodEnds(p: AwardPeriod, now = Date.now()): number {
  const d = new Date(now), y = d.getUTCFullYear(), m = d.getUTCMonth(), day = Date.UTC(y, m, d.getUTCDate());
  if (p === 'day') return day + 864e5;
  if (p === 'week') return day + (((8 - d.getUTCDay()) % 7) || 7) * 864e5;
  return Date.UTC(y, m + 1, 1);
}
const span = (c: Closed) => {
  if (c.period === 'month') return utc(c.start, { month: 'long' });
  const from = utc(c.start, { month: 'short', day: 'numeric' });
  if (c.period === 'day') return from;
  const sameMonth = new Date(c.start).getUTCMonth() === new Date(c.end - 1).getUTCMonth();
  return `${from} to ${utc(c.end - 1, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
};

export default function Leaders() {
  const [pick] = useState(firstPick);
  /* (COOKIELESS_LIVE: remembered once the visitor picks one, not for just opening the page) */
  const [opened] = useState(() => JSON.stringify({ stat: pick.stat, period: pick.period, queue: pick.queue }));
  const [period, setPeriod] = useState<string>(pick.period);
  const [stat, setStat] = useState<string>(pick.stat);
  const [queue, setQueue] = useState<RatedQueue>(pick.queue);
  /* the Win rate board: casual or ranked games (?line=ranked; casual without it) */
  const [line, setLine] = useState<Last300Line>(() => {
    const l = new URLSearchParams(location.search).get('line');
    return isLast300Line(l) ? l : 'casual';
  });
  const [lineBoard, setLineBoard] = useState(() => rankedOn() && !new URLSearchParams(location.search).has('queue'));
  /* the Rating board: all time, or this ranked season (shared/rankedSeason.ts) */
  const [season, setSeason] = useState(() => new URLSearchParams(location.search).get('season') === '1');
  const [seasonN, setSeasonN] = useState<number | null>(null);
  const chips = useRef<HTMLDivElement>(null);
  /* the place: Featured (a bare /leaders) or a board; the left panel's drawer on phones */
  const [feat, setFeat] = useState(() => !new URLSearchParams(location.search).has('board'));
  const [navOpen, setNavOpen] = useState(false);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (feat) {
      history.replaceState(history.state, '', location.pathname);
      return;
    }
    const q = new URLSearchParams(location.search);
    q.set('board', stat);
    q.set('period', period);
    if (stat === 'rating') q.set('queue', queue);
    else q.delete('queue');
    if (stat === 'rating' && season) q.set('season', '1');
    else q.delete('season');
    if (stat === 'winrate' && line === 'ranked') q.set('line', line);
    else q.delete('line');
    history.replaceState(history.state, '', `${location.pathname}?${q}`);
    try {
      const now = JSON.stringify({ stat, period, queue });
      if (!COOKIELESS_LIVE || now !== opened || localStorage.getItem(PICK_KEY) !== null) localStorage.setItem(PICK_KEY, now);
    } catch {
      /* private window */
    }
    /* phones: keep the chosen chip in view in the sideways row */
    const on = chips.current?.querySelector<HTMLElement>('.on');
    const row = chips.current;
    if (on && row && row.scrollWidth > row.clientWidth) row.scrollTo({ left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2, behavior: 'smooth' });
  }, [stat, period, queue, season, line, feat]);
  const [shown, setShown] = useState<{ key: string; stat: string; rows: Row[] } | null>(null);
  const rows = shown?.rows ?? null;
  const me = useMe();
  /* the board a page at a time (server/boardPages.ts, 50 a page; page 1 has the podium); a new board or period: page 1 */
  const boardTop = useRef<HTMLDivElement>(null);
  const boardKey = `${stat}|${period}|${queue}|${season}|${stat === 'winrate' ? line : ''}`;
  const [page, setPage] = usePage({ reset: boardKey, anchor: boardTop });
  const [info, setInfo] = useState<PageInfo>(() => pageOf(0, 1, PER.board));
  const shownKey = useRef('');
  /* your own place on the Rating board (signed in) */
  const [you, setYou] = useState<RankInfo | null>(null);
  /* your games under a board's floor (Win rate, all time: shared/boardMin.ts), signed in */
  const [floorYou, setFloorYou] = useState<FloorYou | null>(null);
  const [err, setErr] = useState('');
  const [closed, setClosed] = useState<Closed[] | null>(null);
  useEffect(() => {
    api<{ periods: Closed[] }>('/leaders/awards').then((r) => setClosed(r.periods)).catch(() => setClosed([]));
  }, []);
  useEffect(() => {
    /* (More stats loads its own board: ui/statBoards.tsx) */
    if (stat === 'teams' || stat === 'stats' || (stat === 'rating' && lineBoard)) return;
    /* (the board on screen stays up, dimmed, until the next one comes) */
    if (shownKey.current !== boardKey) (setYou(null), setFloorYou(null));
    setErr('');
    let live = true;
    api<{ rows: Row[]; total: number; page: number; per: number; you?: RankInfo | FloorYou | null; season?: number }>(`/leaders?period=${period}&stat=${stat}${stat === 'rating' ? `&queue=${queue}${season ? '&season=1' : ''}` : ''}${stat === 'winrate' ? `&line=${line}` : ''}&page=${page}`)
      .then((r) => {
        if (!live) return;
        shownKey.current = boardKey;
        setShown({ key: boardKey, stat, rows: r.rows });
        setInfo(pageOf(r.total, r.page, r.per));
        setYou(stat === 'rating' ? (r.you as RankInfo | null | undefined) ?? null : null);
        setFloorYou(stat !== 'rating' ? (r.you as FloorYou | null | undefined) ?? null : null);
        setSeasonN(r.season ?? null);
      })
      .catch((e) => { if (live) (setErr(e.message), setShown({ key: boardKey, stat, rows: [] })); });
    return () => {
      live = false;
    };
  }, [period, stat, queue, season, page, lineBoard, line]);
  /* the Teams board (server/teams.ts): placed teams by rating */
  const [teamRows, setTeamRows] = useState<TeamBoardRow[] | null>(null);
  useEffect(() => {
    if (stat !== 'teams') return;
    setTeamRows(null);
    setErr('');
    api<{ rows: TeamBoardRow[] }>('/teams/board').then((r) => setTeamRows(r.rows)).catch((e) => { setErr(e.message); setTeamRows([]); });
  }, [stat]);
  /* the Rating board: everyone on it is placed, so the tier follows the number */
  /* (the rows on screen are formatted as the board they came from, also while the next one loads) */
  const bs = shown?.stat ?? stat;
  const loading = !!shown && shown.key !== boardKey && stat !== 'teams' && stat !== 'stats';
  const tier = (r: Row) => (bs === 'rating' ? <TierBadge tier={tierFor(r.raw ?? r.value).id} size={18} /> : null);
  const fmt = (v: number) => (bs === 'hold' || bs === 'prevent' ? fmtDuration(v) : bs === 'winrate' ? `${v}%` : bs === 'degree' ? `${v}°` : v.toLocaleString());
  /* the degree board: the prestige badge goes with the value */
  const val = (r: Row) => <>{tier(r)}{fmt(r.value)}{bs === 'degree' && <PrestigeMark n={r.prestige} />}</>;
  const statLabel = bs === 'winrate' ? 'Win rate (300)' : STATS.find((s) => s[0] === bs)![1];
  /* the fewest games this board takes (shared/boardMin.ts): 0 for none */
  const floor = boardMinOf(stat, period);
  /* page 1: the top 3 on the podium, the rest in the table; later pages: all in the table */
  const first = info.page === 1;
  const top = first ? rows?.slice(0, 3) ?? [] : [];
  const order = [top[1], top[0], top[2]];
  const tableRows = rows ? (first ? rows.slice(3) : rows) : [];
  const rankAt = (i: number) => info.from + (first ? 3 : 0) + i + 1;

  /* The left panel's places (ui/sideNav.tsx, as the Store's and Maps'): Featured, then every board; Ranked opens to its
     modes. Each is a real link; a board's time, mode and season stay in the head row's menus, one click deeper. */
  const place = feat ? 'featured' : stat === 'rating' ? (lineBoard ? 'rating-line' : `rating-${queue}`) : stat;
  const hrefOf = (id: string) => {
    if (id === 'featured') return '/leaders';
    const [b, q, s] = id.split('-');
    const u = new URLSearchParams({ board: b });
    if (b === 'rating') {
      if (q !== 'line') u.set('queue', q ?? queue);
      if (s === 'season' || (s === undefined && season)) u.set('season', '1');
    } else if (!NO_PERIOD.has(b)) u.set('period', period);
    return `/leaders?${u}`;
  };
  const goPlace = (id: string) => {
    setNavOpen(false);
    if (id === 'featured') {
      setFeat(true);
      setStat('score');
      setPeriod('week');
      return;
    }
    const [b, q, s] = id.split('-');
    setFeat(false);
    setStat(b);
    if (b === 'rating') setLineBoard(q === 'line');
    if (b === 'rating' && isRatedQueue(q)) setQueue(q);
    if (s === 'season') setSeason(true);
  };
  const BOARD: Record<string, string> = {
    score: t('site.leaders.score'), rating: t('site.leaders.ranked'), wins: t('site.leaders.wins'), captures: t('site.leaders.captures'), games: t('site.leaders.games'),
    winrate: t('site.leaders.winrate'), degree: t('site.leaders.degree'), teams: t('site.leaders.teams'), stats: t('site.leaders.stats'),
  };
  const L = (id: string, icon: JSX.Element | null, testid: string, label = BOARD[id]) => ({ id, label, href: hrefOf(id), icon, testid });
  const groups: SideGroup[] = [
    { id: 'featured', label: t('site.leaders.featured'), icon: <IconSpark size={15} />, sep: true, links: [L('featured', <IconSpark size={15} />, 'lb-nav-featured', t('site.leaders.featured'))] },
    { id: 'score', label: BOARD.score, icon: <IconStar size={15} />, links: [L('score', <IconStar size={15} />, 'lb-board-score')] },
    { id: 'rating', label: BOARD.rating, icon: <IconShield size={15} />, fold: true, links: [...(rankedOn() ? [L('rating-line', null, 'lb-nav-rating-line', 'Ranked line')] : []), ...RATED_QUEUES.map((k) => L(`rating-${k}`, null, `lb-nav-rating-${k}`, k === 'ctf' ? t('site.leaders.ctf') : k === 'nf' ? t('site.leaders.nf') : RATED_QUEUE_LABEL[k]))] },
    { id: 'wins', label: BOARD.wins, icon: <IconTrophy size={15} />, links: [L('wins', <IconTrophy size={15} />, 'lb-board-wins')] },
    { id: 'captures', label: BOARD.captures, icon: <IconFlag size={15} />, links: [L('captures', <IconFlag size={15} />, 'lb-nav-captures')] },
    { id: 'games', label: BOARD.games, icon: <IconPlay size={15} />, links: [L('games', <IconPlay size={15} />, 'lb-nav-games')] },
    { id: 'winrate', label: BOARD.winrate, icon: <IconThumbUp size={15} />, links: [L('winrate', <IconThumbUp size={15} />, 'lb-nav-winrate')] },
    { id: 'degree', label: BOARD.degree, icon: <IconUser size={15} />, sep: true, links: [L('degree', <IconUser size={15} />, 'lb-nav-degree')] },
    { id: 'teams', label: BOARD.teams, icon: <IconUsers size={15} />, links: [L('teams', <IconUsers size={15} />, 'lb-nav-teams')] },
    { id: 'stats', label: BOARD.stats, icon: <IconGrid size={15} />, links: [L('stats', <IconGrid size={15} />, 'lb-nav-stats')] },
  ];
  const curGroup = groups.find((g) => g.links.some((l) => l.id === place));
  const curLabel = curGroup?.links.find((l) => l.id === place)?.label ?? t('site.leaders.featured');

  return (
    <div className="page lbp">
      {/* the title row, on the Store's and Maps' measures: the title, then what the board counts (time, or the ranked
          mode and season), each a labelled menu, on the right; Featured has none. Nothing sits above the panel's line,
          so the panel's top and the first block's top are one line on every place and the panel never moves
          (ui/sideNav.css); on phones the menus take their own line. */}
      <div className="lbp-top page-head">
        {/* (the menus sit right beside the title off Featured: no room for the seasonal piece, ui/seasonPiece.css) */}
        <h1 data-piece={feat ? undefined : 'off'}>{t('site.leaders.title')}<RefreshButton parts={['leaders', 'rank']} /></h1>
      <div className={`lbp-bar${feat ? ' feat' : ''}`} data-testid="lb-controls" ref={chips}>
        <div className="lbp-scope">
          {stat === 'rating' ? (
            <>
              <PickMenu label="Mode" value={lineBoard ? 'line' : queue} options={[...(rankedOn() ? [['line', 'Ranked line'] as const] : []), ...RATED_QUEUES.map((k) => [k, RATED_QUEUE_LABEL[k]] as const)]} onPick={(v) => { setLineBoard(v === 'line'); if (v !== 'line') setQueue(v as RatedQueue); }} testid="lb-queue" />
              { }
              {lineBoard && null}
              {!lineBoard && <PickMenu label="Season" value={season ? 'season' : 'all'} options={[['all', 'All time'], ['season', seasonN !== null ? seasonLabel(seasonN) : 'This season']] as const} onPick={(v) => setSeason(v === 'season')} testid="lb-season" />}
            </>
          ) : stat === 'winrate' ? (
            <PickMenu label="Games" value={line} options={LINES} onPick={(v) => setLine(v as Last300Line)} testid="lb-line" />
          ) : !NO_PERIOD.has(stat) ? (
            <>
              <PickMenu label="Time" value={period} options={PERIODS} onPick={setPeriod} testid="lb-period" />
              {/* (the day, week and month are UTC's: when this one turns over, in your own clock; lib/when.ts) */}
              {period !== 'all' && <span className="muted small lb-resets" title={fullWhen(periodEnds(period as AwardPeriod))} data-testid="lb-resets">New {period === 'day' ? 'day' : period} {relWhen(periodEnds(period as AwardPeriod))}</span>}
            </>
          ) : null}
        </div>
      </div>
      </div>
      <div className={`store-layout${navOpen ? ' nav-open' : ''}`}>
        <SideBar name="leaders" label={t('site.leaders.title')} open={navOpen} onToggle={() => setNavOpen((v) => !v)} current={<>{curGroup?.icon}<span>{curLabel}</span></>}>
          <SideNav name="leaders" groups={groups} cur={place} onPick={goPlace} isOpen={(g) => folds[g.id] ?? g.links.some((l) => l.id === place)} onFold={(g) => setFolds((o) => ({ ...o, [g.id]: !(o[g.id] ?? g.links.some((l) => l.id === place)) }))} />
        </SideBar>
        <div className="store-main">
      {feat ? (
        <LeadersFeatured week={shown?.key === boardKey ? rows : null} weekErr={!!err} closed={closed} me={me} hrefOf={hrefOf} onPlace={goPlace} />
      ) : (<>
      {err && <div className="form-err" style={{ marginBottom: 16 }}>{err}</div>}
      {stat === 'rating' && lineBoard ? (
        <>
          {/* (the ranked page, pages/Ranked.tsx: you, your games, the board and how it works) */}
          <h2 className="lbp-rk-h"><Link to="/ranked" data-testid="lb-ranked-link">{t('site.leaders.ranked')}</Link></h2>
          <Suspense fallback={null}><RankedBoard /></Suspense>
        </>
      ) : stat === 'stats' ? (
        <StatBoards period={period} />
      ) : stat === 'teams' ? (
        <TeamsBoard rows={teamRows} />
      ) : rows === null ? (
        <>
          <div className="podium">{[0, 1, 2].map((i) => <div key={i} className="skel" style={{ height: i === 1 ? 190 : 160 }} />)}</div>
          <div className="skel" style={{ height: 260 }} />
        </>
      ) : rows.length === 0 ? (<>
        <p className={`lbp-empty${loading ? ' loading' : ''}`} data-testid="lb-empty" aria-busy={loading || undefined}>
          {stat === 'rating' ? 'Nobody placed yet.' : floor > 0 ? floorEmpty(floor) : NO_PERIOD.has(stat) || period === 'all' ? 'No games yet.' : `No games ${({ day: 'today', week: 'this week', month: 'this month' } as Record<string, string>)[period]} yet.`}
          {' '}<Link to={stat === 'rating' && queue === 'duel' ? '/play?mode=duel' : '/play'} className="btn sm primary"><IconPlay size={14} />Play</Link>
        </p>
        <FloorYouRow you={floorYou} />
      </>) : (
        <div className={`lbp-body${loading ? ' loading' : ''}`} aria-busy={loading || undefined} data-testid="lb-body">
          {first && <div className="podium">
            {order.map((r, i) => {
              if (!r) return <div key={i} />;
              const place = rows.indexOf(r) + 1;
              return (
                <Link key={r.name} to={`/u/${encodeURIComponent(r.name)}`} title={`@${r.name}`} className={`panel podium-spot p${place}`}>
                  <PlayerAvatar name={shownName(r)} av={r.av} flair={r.flair} size={place === 1 ? 60 : 52} className="podium-ball" />
                  <span className={`medal m${place}`}>{place}</span>
                  <span className="podium-name">{!!r.plus && <PlusMark />}<span>{shownName(r)}</span><CountryFlag cc={r.flag} /></span>
                  {/* (first place, the tallest spot, keeps the @handle line's room when it has none: the podium is one height
                     on every board, so the table under it never moves; leaders.css .podium) */}
                  {r.displayName ? <span className="handle">@{r.name}</span> : place === 1 && <span className="handle podium-keep" aria-hidden="true">@</span>}
                  <span className="podium-val">{val(r)}</span>
                  <span className="podium-sub">{bs === 'degree' ? `${(r.xp).toLocaleString()} XP` : <>{statLabel} · {levelForXp(r.xp)}°<PrestigeMark n={r.prestige} /></>}</span>
                </Link>
              );
            })}
          </div>}
          {tableRows.length > 0 && (
            <div className="panel board" ref={boardTop}>
              <table className="leaders">
                <thead>
                  <tr><th className="rank">#</th><th>Player</th><th className="num hide-sm">{bs === 'degree' ? 'XP' : 'Degree'}</th><th className="num hide-sm">Games</th><th className="num hide-sm">Wins</th><th className="val">{statLabel}</th></tr>
                </thead>
                <tbody>
                  {tableRows.map((r, i) => (
                    <tr key={r.name} className={me && me.name === r.name ? 'me' : undefined} aria-current={me && me.name === r.name ? 'true' : undefined}>
                      <td className="rank">{rankAt(i)}</td>
                      <td className="lbp-player">
                        <Link to={`/u/${encodeURIComponent(r.name)}`} title={`@${r.name}`} className="leader-name">
                          {/* (the flair's place is kept when there's none, so every name starts in one column) */}
                          <span className="lbp-flair"><PlayerAvatar name={shownName(r)} av={r.av} flair={r.flair} size={28} /></span>
                          <span className="leader-names">
                            <span className="lbp-nameline">{!!r.plus && <PlusMark />}<span className="lbp-n">{shownName(r)}</span><CountryFlag cc={r.flag} /></span>
                            {r.displayName && <span className="handle">@{r.name}</span>}
                          </span>
                        </Link>
                      </td>
                      <td className="num hide-sm">{bs === 'degree' ? `${r.xp.toLocaleString()}` : <>{levelForXp(r.xp)}°<PrestigeMark n={r.prestige} /></>}</td>
                      <td className="num hide-sm">{r.games}</td>
                      <td className="num hide-sm">{r.wins}</td>
                      <td className="val"><span className="lb-val">{val(r)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pager info={info} onPage={setPage} label="Leaderboard pages" testId="leaders-pager" />
          {/* your place on the Rating board: under it, so the board itself starts where every board does */}
          {stat === 'rating' && you && (
            <div className="panel lb-you lbp-you">
              <span className="lb-you-k">You · {RATED_QUEUE_LABEL[queue]}</span>
              <RankLine info={you} />
            </div>
          )}
          {/* your games under the board's floor: under it too, never a rank */}
          <FloorYouRow you={floorYou} />
          {/* on the Win rate board: your place and rate once listed */}
          {bs === 'winrate' && floorYou?.rank && floorYou.need <= 0 && (
            <div className="panel lb-you lbp-you" data-testid="lb-last300-you">
              <span className="lb-you-k">You</span>
              <span>#{floorYou.rank.toLocaleString('en')} · {floorYou.value}% · {floorYou.games} games</span>
            </div>
          )}
          <p className="muted small lbp-note" data-testid="lb-board-note">{stat === 'rating' ? (season ? `${RATED_QUEUE_LABEL[queue]} this season. Placed after ${SEASON_PLACEMENT} ranked games.` : QUEUE_NOTE[queue]) : stat === 'degree' ? DEGREE_NOTE : stat === 'winrate' ? `${floorNote(floor)} ${LINE_NOTE[line]}` : `${floor > 0 ? `${floorNote(floor)} ` : ''}Games with at least two people count. Bots don’t.`}</p>
        </div>
      )}
      {/* the last day's, week's and month's winners: only the ones that had some */}
      {closed && closed.some((c) => c.rows.length > 0) && (
        <section className="awards">
          <div className="awards-head">
            <h2>Last winners</h2>
            <p className="muted small">Top 3 each day, week and month win a flair. Top 10 win XP.</p>
          </div>
          <div className="awards-grid">
            {closed.filter((c) => c.rows.length > 0).map((c) => (
              <div key={c.period} className="panel awards-card">
                <div className="awards-when"><b>{LAST[c.period]}</b><span className="muted">{span(c)}</span></div>
                {c.rows.length === 0 ? (
                  <p className="muted small">No winners</p>
                ) : (
                  c.rows.map((w) => (
                    <Link key={w.rank} to={`/u/${encodeURIComponent(w.name)}`} title={`@${w.name}`} className="awards-row">
                      <span className={`medal m${w.rank}`}>{w.rank}</span>
                      {!!w.plus && <PlusMark />}
                      <span className="awards-name">{shownName(w)}</span>
                      <Flair id={w.award} size={18} />
                      <span className="awards-xp">+{w.xp.toLocaleString()} XP</span>
                    </Link>
                  ))
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      </>)}
        </div>
      </div>
    </div>
  );
}

const shortDay = (t: number) => {
  const d = new Date(t);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};
const wl = (r: TeamBoardRow) => `${r.wins}–${r.losses}${r.draws ? `–${r.draws}` : ''}`;

function TeamsBoard({ rows }: { rows: TeamBoardRow[] | null }) {
  if (rows === null) {
    return (
      <>
        <div className="podium">{[0, 1, 2].map((i) => <div key={i} className="skel" style={{ height: i === 1 ? 190 : 160 }} />)}</div>
        <div className="skel" style={{ height: 260 }} />
      </>
    );
  }
  if (!rows.length) {
    return (
      <p className="lbp-empty" data-testid="lb-empty">
        No ranked teams yet. Teams place after {TEAM_PLACEMENT} scrims. <Link to="/teams" className="btn sm">Teams</Link>
      </p>
    );
  }
  const top = rows.slice(0, 3);
  const order = [top[1], top[0], top[2]];
  return (
    <>
      <div className="podium">
        {order.map((r, i) => {
          if (!r) return <div key={i} />;
          const place = rows.indexOf(r) + 1;
          return (
            <Link key={r.tag} to={`/team/${r.tag}`} className={`panel podium-spot lb-team-spot p${place}`}>
              <span className={`medal m${place}`}>{place}</span>
              <TeamTag t={r} />
              <span className="podium-name"><span>{r.name}</span></span>
              <span className="podium-val"><TierBadge tier={r.tier} size={20} />{r.rating}</span>
              <span className="podium-sub">{wl(r)} · {shortDay(r.last)}</span>
            </Link>
          );
        })}
      </div>
      {rows.length > 3 && <TeamTable rows={rows} />}
      <p className="muted small lbp-note">Teams place after {TEAM_PLACEMENT} scrims.</p>
    </>
  );
}

/* the teams after the podium, 50 a page */
function TeamTable({ rows }: { rows: TeamBoardRow[] }) {
  const top = useRef<HTMLDivElement>(null);
  const paged = usePaged(rows.slice(3), PER.board, { param: 'tpage', anchor: top });
  return (
    <>
    <div className="panel board" ref={top}>
      <table className="leaders lb-teams">
        <thead>
          <tr><th className="rank">#</th><th>Team</th><th className="num">W–L</th><th className="num hide-sm">Last match</th><th className="val">Rating</th></tr>
        </thead>
        <tbody>
          {paged.shown.map((r, i) => (
            <tr key={r.tag}>
              <td className="rank">{paged.info.from + i + 4}</td>
              <td className="lbp-player">
                <Link to={`/team/${r.tag}`} className="leader-name lb-team-name">
                  <TeamTag t={r} />
                  <span className="leader-names"><span>{r.name}</span></span>
                </Link>
              </td>
              <td className="num">{wl(r)}</td>
              <td className="num hide-sm">{shortDay(r.last)}</td>
              <td className="val"><span className="lb-val"><TierBadge tier={r.tier} size={18} />{r.rating}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <Pager info={paged.info} onPage={paged.setPage} label="Team pages" testId="leaders-teams-pager" />
    </>
  );
}
