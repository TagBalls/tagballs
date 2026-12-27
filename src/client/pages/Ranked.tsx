import { useEffect, useState } from 'react';
import { t } from '../../i18n/t/ranked';
import { t as tg } from '../../i18n/t/game';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { Flair, Link } from '../ui/bits';

import { RankedBoard, RankedButton } from '../ui/rankedPanel';
import { leaveRanked, useRanked } from '../lib/rankedLine';
import { clock, rkBlock, rkIn, rkView } from '../lib/rankedRules';
import { rankedChoice } from '../lib/rankedGames';
import { useRankedSummary, youText } from '../ui/rankedSummary';
import { rankedOn } from '../lib/rankedOn';
import { builtinInfo } from '../lib/builtinIndex';
import { recPctText, recText } from '../lib/rankedRecord';
import { rankedTierInfo, rankedTiers, shownTier } from '../../shared/rankedTiers';
import { rankedFlairId } from '../../shared/rankedFlairs';
import { gameRows, howNums, pinRow, seasonLeft, tierScale, youState, type GameRow, type RankedPageData, type YouState } from '../lib/rankedPage';
import type { RankedFamily } from '../../shared/ranked';
import { RANKED_SEASON_LIVE, type SeasonChart as SeasonChartData } from '../../shared/rankedSeasonLive';
import { SeasonChart, SeasonsList } from '../ui/seasonChart';
import './ranked.css';

const tierColor = (id: string | null) => (id ? rankedTierInfo(id)?.color : undefined);
const tierName = (id: string) => rankedTierInfo(id)?.name ?? id;
type ReplayLite = { id: string; mapId: string; date: number; ticks: number };
const RES: Record<GameRow['result'], () => string> = { win: () => t('ranked.resWin'), loss: () => t('ranked.resLoss'), tie: () => t('ranked.resTie'), left: () => t('ranked.resLeft') };

export default function Ranked() {
  const me = useMe();
  const line = useRanked();
  const [game, setGame] = useState<RankedFamily>('capture');
  const [d, setD] = useState<RankedPageData | null>(null);
  const [err, setErr] = useState('');
  const [again, setAgain] = useState(0);
  const [replays, setReplays] = useState<ReplayLite[]>([]);
  const on = rankedOn();
  useEffect(() => {
    if (me === undefined || !on) return;
    let live = true;
    setErr('');
    api<RankedPageData>(`/ranked/page${game !== 'capture' ? `?game=${game}` : ''}`, { fresh: true }).then(
      (x) => live && setD(x),
      (e) => live && (setD(null), setErr((e as Error).message || t('ranked.err'))),
    );
    return () => void (live = false);
  }, [me?.id, game, again, on]);
  /* (this browser's replays, matched to the games by map and end: only with games to match) */
  const haveGames = !!d?.games?.length;
  useEffect(() => {
    if (!haveGames) return;
    let live = true;
    import('../game/replay').then((m) => m.listReplays()).then((l) => live && setReplays(l.map((r) => ({ id: r.id, mapId: r.mapId, date: r.date, ticks: r.ticks }))), () => {});
    return () => void (live = false);
  }, [haveGames]);

  const now = Date.now();
  if (!on) {
    return (
      <div className="rkp">
        <p className="muted">{t('ranked.off')}</p>
      </div>
    );
  }
  const y = youState(me, rkBlock(me, line.need, now), d);
  const placed = y?.k === 'placed';
  const pin = pinRow(me, y, d?.view);
  const rows = d?.games ? gameRows(d.games, placed, (id) => builtinInfo(id)?.name ?? null, replays) : null;
  const left = d ? seasonLeft(d.season, now) : null;
  return (
    <div className="rkp" role="region" aria-label={t('ranked.title')} data-testid="ranked-page">
      <div className="rkp-head">
        {d && left ? (
          <span className="rkp-meta" data-testid="rkp-season">
            {d.season.n > 0 ? t('ranked.season', { n: d.season.n, name: d.season.name ?? '' }) : t('ranked.preseason')}
            {' · '}{t('ranked.daysLeft', { days: left.days })}{' · '}{t('ranked.ends', { d: left.end })}
          </span>
        ) : !err && <span className="rkp-meta" aria-hidden><i className="rk-wait" /></span>}
      </div>
      {rankedChoice() && (
        null
      )}

      <section className="panel rkp-you" data-testid="rkp-you" data-state={y?.k ?? (err ? 'error' : 'loading')}>
        {err && !y ? (
          <div className="rkp-err" role="alert" data-testid="rkp-err">
            <span>{err}</span>
            <button type="button" className="btn sm" onClick={() => setAgain((n) => n + 1)}>{t('ranked.retry')}</button>
          </div>
        ) : me === undefined ? <div className="skel rkp-skel" /> : <You y={y} need={line.need?.k === 'games' ? line.need.n : null} queued={rkIn(line)} chart={RANKED_SEASON_LIVE ? d?.chart : null} />}
      </section>

      {me && y && y.k !== 'guest' && (
        <section className="rkp-sec" data-testid="rkp-games-sec">
          <h2>{t('ranked.gamesTitle')}</h2>
          {!rows ? (err ? null : <div className="skel" style={{ height: 120 }} />) : rows.length === 0 ? (
            <p className="rkp-empty" data-testid="rkp-games-empty">{t('ranked.gamesEmpty')}</p>
          ) : <Games rows={rows} now={now} />}
        </section>
      )}

      {RANKED_SEASON_LIVE && me && !!d?.seasons?.length && (
        <section className="rkp-sec" data-testid="rkp-seasons">
          <h2>{t('ranked.pastTitle')}</h2>
          <SeasonsList rows={d.seasons} />
        </section>
      )}

      <section className="rkp-sec" data-testid="rkp-board">
        <h2>{t('ranked.boardTitle')}</h2>
        <RankedBoard game={game} pin={pin} />
      </section>

      <How you={placed ? (y as Extract<YouState, { k: 'placed' }>) : null} season={d?.season.n ?? 0} game={game} />

      <section className="rkp-sec" data-testid="rkp-rewards">
        <h2>{t('ranked.rewardsTitle')}</h2>
        <p className="rkp-text">{t('ranked.rewardsText')}</p>
        <ul className="rkp-flairs">
          {rankedTiers().map((x) => (
            <li key={x.id} data-testid="rkp-flair"><Flair id={rankedFlairId(x.id)} size={22} still /><span>{t('ranked.flairName', { tier: x.name })}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/* you now: who can't play yet and why, or the rating (or placement) with your worldwide place under it (equal ratings
   share a place: server/rankedStore.ts placeOf), the season's record and graph, and Play ranked */
/* (chart: the season chart with its peak, in the graph's place: only with RANKED_SEASON_LIVE) */
function You({ y, need, queued, chart }: { y: YouState | null; need: number | null; queued: boolean; chart?: SeasonChartData | null }) {
  /* (signed in, the page's read still out: the placed layout with quiet bars for its lines and Play ranked already
     usable, the same elements in the same places, so the button stays put when the numbers come) */
  if (!y) {
    const bar = <i className="rk-wait" aria-hidden />;
    return (
      <div className="rkp-you-in" data-testid="rkp-wait">
        <div className="rkp-now">
          <span className="rkp-big">{bar}</span>
          <span className="rkp-line">{bar}</span>
          <span className="rkp-line muted">{bar}</span>
          <div className="rkp-go">{queued ? <Queue /> : <RankedButton label={t('ranked.play')} />}</div>
        </div>
        <figure className="rkp-graph">
          <figcaption className="muted small">{bar}</figcaption>
          <div className="rkp-plot"><svg className="skel rkp-graph-wait" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden /></div>
        </figure>
      </div>
    );
  }
  if (y.k === 'guest') {
    return (
      <div className="rkp-need" data-testid="rkp-need">
        <span>{tg('game.rankedPanel.needSignIn')}</span>
        <Link to="/account" className="btn primary" data-testid="rkp-signin">{t('ranked.signIn')}</Link>
      </div>
    );
  }
  if (y.k === 'blocked') {
    const b = y.block;
    return (
      <div className="rkp-need" data-testid="rkp-need">
        <span>{b.k === 'age' ? tg('game.rankedPanel.needAge', { n: b.n, of: b.of }) : tg('game.rankedPanel.needGames', { n: need ?? b.n, of: b.of })}</span>
        {b.k === 'games' && <Link to="/games" className="btn primary" data-testid="rkp-play-more">{t('ranked.playMore', { n: Math.max(1, b.of - (need ?? b.n)) })}</Link>}
      </div>
    );
  }
  /* (in the line: where it stands and Leave, where Play ranked was; joining from any Ranked button lands here) */
  const button = <div className="rkp-go">{queued ? <Queue /> : <RankedButton label={t('ranked.play')} />}</div>;
  if (y.k === 'none') {
    return (
      <div className="rkp-you-in">
        <div className="rkp-now">
          <span className="rkp-big muted">{tg('game.rankedPanel.placement', { n: 0, of: howNums().placement })}</span>
          <span className="rkp-line" data-testid="rkp-none">{t('ranked.noneYet', { n: howNums().placement })}</span>
          {button}
        </div>
      </div>
    );
  }
  if (y.k === 'placement') {
    return (
      <div className="rkp-you-in">
        <div className="rkp-now">
          <span className="rkp-big" data-testid="rkp-big">{tg('game.rankedPanel.placement', { n: y.played, of: y.of })}</span>
          {y.rec.n > 0 && <span className="rkp-line" data-testid="rkp-rec">{tg('game.rankedPanel.recSoFar', { rec: recText(y.rec) })}</span>}
          {button}
        </div>
        <div className="rkp-graph rkp-graph-none"><span className="muted small">{t('ranked.graphPlacement')}</span></div>
      </div>
    );
  }
  /* (the ranked tiers: no tier while the rating settles, shared/rankedTiers.ts shownTier) */
  const tier = shownTier(y);
  return (
    <div className="rkp-you-in">
      <div className="rkp-now">
        <span className="rkp-big" data-testid="rkp-big" title={tier ? undefined : tg('game.rankedPanel.settlingHint')} style={{ color: tierColor(tier) }}>{tier ? tg('game.rankedPanel.rating', { tier: tierName(tier), n: y.rating }) : tg('game.rankedPanel.settlingRating', { n: y.rating })}</span>
        <span className="rkp-line muted" data-testid="rkp-place">{y.place !== null ? t('ranked.place', { n: y.place }) : y.placeOver !== null ? t('ranked.placeOver', { n: y.placeOver }) : y.toPlace > 0 ? (y.toPlaceSeason ? t('ranked.toPlaceSeason', { n: y.toPlace }) : t('ranked.toPlace', { n: y.toPlace })) : y.settling ? t('ranked.settling') : t('ranked.offBoard')}</span>
        <span className="rkp-line" data-testid="rkp-rec">{tg('game.rankedPanel.recSeason', { rec: recPctText(y.rec) })}</span>
        {button}
      </div>
      {chart?.pts.length ? <div className="rkp-graph rkp-chart"><SeasonChart chart={chart} /></div> : <Graph pts={y.graph} color={tierColor(tier)} />}
    </div>
  );
}

/* In the ranked line (lib/rankedLine.ts, the same state the corner shows): looking, the time waited, how many are in
   line or what the next match needs when World says, and Leave; a ready check says a match was found (its card is the
   corner's, as on every page). */
function Queue() {
  const s = useRanked();
  const [, tick] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, []);
  const v = rkView(s, Date.now());
  const sum = useRankedSummary(5000, true, s.rk, (s.rk?.s === 'line' ? s.rk.g?.[0] : undefined) ?? 'capture');
  const who = v.k === 'line' ? (sum && youText(sum)) || (v.alone ? tg('game.rankedDock.alone') : v.n > 1 ? tg('game.rankedDock.inLine', { n: v.n }) : '') : '';
  return (
    <div className="rkp-queue" data-testid="rkp-queue" data-k={v.k}>
      <span className="rkp-pulse" aria-hidden />
      <b>{v.k === 'check' || v.k === 'sub' ? tg('game.rankedDock.found') : v.k === 'play' ? tg('game.rankedDock.playing') : t('ranked.searching')}</b>
      {v.k === 'line' && <span className="rkp-qtime" data-testid="rkp-queue-time">{clock(v.waited)}</span>}
      {who && <span className="rkp-qwho" data-testid="rkp-queue-who">{who}</span>}
      {v.k === 'line' && <button type="button" className="btn sm" data-testid="rkp-leave" disabled={s.busy} onClick={() => void leaveRanked()}>{tg('game.rankedPanel.leave')}</button>}
    </div>
  );
}

/* the season rating after each game this season */
function Graph({ pts, color }: { pts: { ended: number; r: number }[]; color?: string }) {
  if (pts.length < 2) return <div className="rkp-graph rkp-graph-none"><span className="muted small">{t('ranked.graphFew')}</span></div>;
  const rs = pts.map((p) => p.r);
  const lo = Math.min(...rs), hi = Math.max(...rs), span = Math.max(1, hi - lo);
  const line = pts.map((p, i) => `${((i / (pts.length - 1)) * 100).toFixed(2)},${(36 - ((p.r - lo) / span) * 32).toFixed(2)}`).join(' ');
  return (
    <figure className="rkp-graph" data-testid="rkp-graph" data-points={pts.length}>
      <figcaption className="muted small">{t('ranked.graphLabel', { n: pts.length })}</figcaption>
      <div className="rkp-plot">
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={t('ranked.graphAria', { lo, hi })}>
          <polygon points={`0,40 ${line} 100,40`} style={{ fill: color }} className="rkp-area" />
          <polyline points={line} style={{ stroke: color }} vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="rkp-ax hi">{t('ranked.num', { n: hi })}</span>
        <span className="rkp-ax lo">{t('ranked.num', { n: lo })}</span>
      </div>
    </figure>
  );
}

function Games({ rows, now }: { rows: GameRow[]; now: number }) {
  const today = new Date(now).toDateString();
  return (<>
    <table className="rk-board rkp-table panel" data-testid="rkp-games">
      <thead><tr>
        <th>{t('ranked.colResult')}</th><th className="n">{t('ranked.colScore')}</th><th className="n">{t('ranked.colChange')}</th>
        <th className="hide-s">{t('ranked.colMap')}</th><th className="n">{t('ranked.colWhen')}</th><th className="n" aria-label={t('ranked.colReplay')} />
      </tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} data-testid="rkp-game" data-result={r.result}>
            <td>{r.game ? <Link to={`/m/${r.game}`} className={`rkp-res ${r.result}`} data-testid="rkp-match"><b>{RES[r.result]()}</b></Link> : <b className={`rkp-res ${r.result}`}>{RES[r.result]()}</b>}</td>
            <td className="n">{r.score ? t('ranked.score', { a: r.score[0], b: r.score[1] }) : '–'}</td>
            <td className="n" data-testid="rkp-delta">{r.delta === null ? '–' : <span className={r.delta >= 0 ? 'rk-up' : 'rk-down'}>{r.delta >= 0 ? `+${r.delta}` : `${r.delta}`}</span>}</td>
            <td className="hide-s rkp-map">{r.map}</td>
            <td className="n rkp-when">{new Date(r.ended).toDateString() === today ? t('ranked.whenToday', { d: r.ended }) : t('ranked.whenDay', { d: r.ended })}</td>
            <td className="n">{r.replay ? <Link to={`/replays/${r.replay}`} data-testid="rkp-replay">{t('ranked.watch')}</Link> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <p className="muted small rkp-note">{t('ranked.replayNote')}</p>
  </>);
}

/* How ranked works, every number from the rules (lib/rankedPage.ts howNums), and the tiers as one scale */
/* (season: whose map pool to list, Capture's only) */
/* (you: your rating and tier once placed; a settling rating's mark goes by its rating) */
function How({ you, season, game }: { you: { rating: number; tier: string; settling: boolean } | null; season: number; game: RankedFamily }) {
  const h = howNums();
  const { tiers, at } = tierScale();
  return (
    <section className="rkp-sec rkp-how" data-testid="rkp-how">
      <h2>{t('ranked.howTitle')}</h2>
      <ul className="rkp-text">
        <li data-testid="rkp-how-join">{h.lobby ? t('ranked.howJoinLobby', { s: h.readyS }) : t('ranked.howJoin', { s: h.readyS })}</li>
        <li data-testid="rkp-how-who">{t('ranked.howWho', { days: h.accountDays, games: h.minGames })}</li>
        <li data-testid="rkp-how-game">{t('ranked.howGame', { min: h.minutes, caps: h.caps })}</li>
        {h.fair && <li data-testid="rkp-how-size">{h.botSeats ? t('ranked.howSize', { n: h.side, all: 2 * h.side, s: h.botWaitS }) : t('ranked.howSizePeople', { n: h.side })}</li>}
        {h.fair && <li data-testid="rkp-how-match">{t('ranked.howMatch', { few: h.few, w: h.window, min: h.openMin })}</li>}
        {h.fair && game === 'capture' && <li data-testid="rkp-how-pool">{t('ranked.howPool', { maps: h.pool(season).map((id) => builtinInfo(id)?.name ?? id).join(', ') })}</li>}
        <li data-testid="rkp-how-placement">{t('ranked.howPlacement', { n: h.placement, season: h.seasonPlacement })}</li>
        <li data-testid="rkp-how-rating">{t('ranked.howRating', { start: h.start })}</li>
        <li data-testid="rkp-how-leave">{t('ranked.howLeave', { a: h.leaveMin[0], b: h.leaveMin[1], c: h.leaveMin[2] })}</li>
        <li data-testid="rkp-how-away">{t('ranked.howAway')}</li>
        <li data-testid="rkp-how-dodge">{t('ranked.howDodge', { a: h.dodgeMin[0], b: h.dodgeMin[1], c: h.dodgeMin[2] })}</li>
        <li data-testid="rkp-how-season">{t('ranked.howSeason', { back: h.back, start: h.start, n: h.seasonPlacement })}</li>
        <li data-testid="rkp-how-board">{t('ranked.howBoard', { all: h.boardAll, season: h.boardSeason, days: h.boardDays })}</li>
        <li data-testid="rkp-how-fair">{t('ranked.howFair', { n: h.sameWins })}</li>
      </ul>
      <h3>{t('ranked.tiersTitle')}</h3>
      <div className="rkp-scale" data-testid="rkp-scale">
        <div className="rkp-bar">
          {tiers.map((x) => <span key={x.id} style={{ flexGrow: x.w, background: x.color }} />)}
          {you !== null && <i className="rkp-you-mark" style={{ left: `${(at(you.rating, shownTier(you) ?? undefined) * 100).toFixed(2)}%` }} title={t('ranked.youMark')} data-testid="rkp-you-mark" />}
        </div>
        <div className="rkp-names">
          {tiers.map((x) => (
            <span key={x.id} style={{ flexGrow: x.w }} data-testid="rkp-tier" data-min={x.min ?? ''} data-max={x.max ?? ''}>
              <b style={{ color: x.color }}>{x.name}</b>
              <small>{x.top !== undefined ? t('ranked.tierTop', { p: x.top, n: x.min ?? 0 }) : x.min === null ? t('ranked.tierUnder', { n: (x.max ?? 0) + 1 }) : x.max === null ? t('ranked.tierFrom', { n: x.min }) : t('ranked.tierRange', { a: x.min, b: x.max })}</small>
            </span>
          ))}
        </div>
      </div>
      <p className="rkp-text"><Link to="/learn" data-testid="rkp-wiki">{t('ranked.wiki')}</Link></p>
    </section>
  );
}
