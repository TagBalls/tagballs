import { useEffect, useState } from 'react';
import { t } from '../../i18n/t/game';
import { api } from '../lib/api';
import { Link } from './bits';
import { useMe } from '../lib/me';
import { rankedUser } from '../lib/rankedUser';
import { clearRankedErr, joinRankedGo, leaveRanked, rankedMe, rankedSizes, useRanked, type RankedMe } from '../lib/rankedLine';
import { clock, rkBlock, rkIn, type RkBlock } from '../lib/rankedRules';

import { countText, moreText, statusLine, summaryText, useRankedSummary, youText, type RkSummaryView } from './rankedDock';
import { rankedGameName } from './rankedSummary';
import { rankedChoice, rankedGamesOnPage, toggleRanked, useRankedPicked } from '../lib/rankedGames';
import type { RankedFamily } from '../../shared/ranked';
/* (in line yourself, a count from before you joined says nothing of what is needed: never a number made up) */
const moreOf = (v: RkSummaryView, me: boolean) => (me && !v.inLine ? null : moreText(v));
import { rankedTierInfo, shownTier } from '../../shared/rankedTiers';
import { pageOf, type PageInfo } from '../../shared/paging';
import { Pager } from './pager';
import { RankedAddOne, RankedSizesPick } from './rankedSizes';
import { pinShown, type PinRow } from '../lib/rankedPage';
import { BOARD_MIN } from '../../shared/boardMin';
import { allRec, pctText, placementRec, recOf, recPctText, recSum, recText, seasonRec, winShare } from '../lib/rankedRecord';
import './rankedDock.css';

type Shown = RankedMe['view']['shown'];
const tierName = (id: string) => rankedTierInfo(id)?.name ?? id;
const tierColor = (id: string | null) => (id ? rankedTierInfo(id)?.color : undefined);
/* (the ranked tiers: no tier while the rating settles, "Settling 1180": shared/rankedTiers.ts shownTier) */
function shownText(sh: Shown) {
  if ('placement' in sh) return t('game.rankedPanel.placement', { n: sh.placement.played, of: sh.placement.of });
  const tier = shownTier(sh);
  return tier ? t('game.rankedPanel.rating', { tier: tierName(tier), n: sh.rating }) : t('game.rankedPanel.settlingRating', { n: sh.rating });
}
/* (the hover line under "Placing · 1180": what gets a tier) */
const shownHint = (sh: Shown) => ('rating' in sh && !shownTier(sh) ? t('game.rankedPanel.settlingHint') : undefined);

const blockText = (b: RkBlock) =>
  b.k === 'guest' ? t('game.rankedPanel.needSignIn') : b.k === 'age' ? t('game.rankedPanel.needAge', { n: b.n, of: b.of }) : t('game.rankedPanel.needGames', { n: b.n, of: b.of });

/* (`label`: the button's word out of line, the ranked page's "Play ranked"; the same button and line otherwise) */
export function RankedButton({ home = false, every = 5000, label }: { home?: boolean; every?: number; label?: string } = {}) {
  const me = useMe();
  const s = useRanked();
  const [mine, setMine] = useState<RankedMe | null>(null);
  /* (the rating read answered or failed: until then a signed-in player's rating line is a quiet bar in its place) */
  const [mineDone, setMineDone] = useState(false);
  const [now, setNow] = useState(Date.now());
  /* the explainer: null shut, '' open, or why you can't join yet as its first line */
  const [how, setHow] = useState<string | null>(null);
  useEffect(() => {
    if (me && !home) rankedMe().then(setMine).catch(() => {}).finally(() => setMineDone(true));
  }, [me?.id, home]);
  const lock = Math.max(mine?.lock ?? 0, s.rk?.s === 'out' ? s.rk.lock ?? 0 : 0);
  useEffect(() => {
    if (lock <= now) return;
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [lock, now]);
  const inLine = rkIn(s);
  const locked = lock > now;
  const block = inLine ? null : rkBlock(me, s.need, now);
  /* (the games you wait for in line, World's word; out of line, the ones picked here: Capture alone with Eggball and Duel
     off. The button speaks for the first; Match sizes are Capture's) */
  const picked = useRankedPicked();
  const lineGames = s.rk?.s === 'line' ? s.rk.g ?? ['capture'] : null;
  const games = lineGames ?? picked;
  const capPicked = games.includes('capture');
  /* (the game choice: out of line, or in line for two games or more; Match sizes go under it then) */
  const gamesShown = rankedChoice() && (!inLine || (lineGames?.length ?? 0) > 1);
  /* (the page's own poll: every 5 s on Play, Home's 10 s) */
  const sum = useRankedSummary(every, true, s.rk, games[0]);
  /* (too few games is known only from World's last refusal, so a press asks again: games played since count) a
     refusal that says how far along opens the explainer at once */
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (asked && block && s.err) (setHow(blockText(block)), setAsked(false), clearRankedErr());
  }, [asked, block?.k, s.err]);
  /* (waiting for the status and the rating: a quiet bar where each line will go, so the button is finished from its first
     frame and keeps its box when the words come; never a guess) */
  const bar = <i className="rk-wait" aria-hidden />;
  const subWait = !inLine && !home && !!me && !mine && !mineDone;
  return (
    <div className={home ? 'rk-play rk-home' : 'rk-play'} data-testid="rk-play" data-block={block?.k}>
      <button type="button" className={home ? 'btn ghost rk-play-btn home-go2' : 'btn rk-play-btn'} data-testid="rk-play-btn" disabled={s.busy || locked}
        title={sum ? (inLine ? [t('game.rankedPanel.leave'), youText(sum), moreOf(sum, true)] : [t('game.rankedPanel.button'), statusLine(sum)]).filter(Boolean).join(' · ') : undefined}
        onPointerEnter={block ? undefined : undefined}
        onClick={() => (inLine ? void leaveRanked() : block && block.k !== 'games' ? setHow(blockText(block)) : (setAsked(true), void joinRankedGo()))}>
        {/* (Home: three lines in its fixed box: Ranked and its status, how many are in line, what the next match needs;
            each line's height kept while it loads, so nothing in the box moves; Play: one line) */}
        {home ? (<>
          <span className="rk-t">
            {inLine ? t('game.rankedPanel.leave') : t('game.rankedPanel.button')}
            {!inLine && sum && <span className="rk-lead" data-testid="rk-play-st" data-k={sum.k}> · {summaryText(sum)}</span>}
          </span>
          <span className="rk-st" data-testid={sum && (inLine ? youText(sum) : countText(sum)) ? 'rk-play-n' : undefined}>{sum ? (inLine ? youText(sum) : countText(sum)) : bar}</span>
          <span className="rk-st rk-more" data-testid={sum && moreOf(sum, inLine) ? 'rk-play-more' : undefined}>{sum && moreOf(sum, inLine)}</span>
        </>) : (<>
          <span className="rk-txt">
            {inLine ? t('game.rankedPanel.leave') : label ?? t('game.rankedPanel.button')}
            {!inLine && (sum ? <span className="rk-st" data-testid="rk-play-st" data-k={sum.k}> · {statusLine(sum)}</span> : <span className="rk-st rk-st-wait">{bar}</span>)}
          </span>
        </>)}
        {!inLine && mine && <span className="rk-sub" title={shownHint(mine.view.shown)} style={{ color: 'rating' in mine.view.shown ? tierColor(shownTier(mine.view.shown)) : undefined }}>{shownText(mine.view.shown)}</span>}
        {subWait && <span className="rk-sub rk-sub-wait">{bar}</span>}
      </button>
      {/* (on Home everything stays on the button's line, so nothing below it moves when the status changes: the
          quiet note is Play's, the lock is in the "?"'s place, a refusal floats under it) */}
      {!inLine && !home && sum?.k === 'quiet' && <span className="rk-how" data-testid="rk-play-quiet">{t('game.rankedPanel.stQuietNote')}</span>}
      {/* (Match sizes: Play's own row; Home keeps its three fixed lines, so there it is in How ranked works) */}
      {!home && !block && capPicked && !gamesShown && <RankedSizesPick />}
      {!home && capPicked && <RankedAddOne sum={sum} />}
      {locked && <span className="rk-err" data-testid="rk-play-lock">{t('game.rankedPanel.lockLeft', { time: clock(Math.ceil((lock - now) / 1000)) })}</span>}
      {s.err && !block && <span className="rk-err" role="alert" data-testid="rk-play-err" onClick={clearRankedErr}>{s.err}</span>}
      {home ? (
        !locked && <button type="button" className="explain-q" data-testid="rk-how" aria-haspopup="dialog" aria-label={t('game.rankedPanel.how')} title={t('game.rankedPanel.how')} onPointerEnter={undefined} onFocus={undefined} onClick={() => setHow('')}>?</button>
      ) : (
        <button type="button" className="rk-how rk-how-btn" data-testid="rk-how" aria-haspopup="dialog" onPointerEnter={undefined} onFocus={undefined} onClick={() => setHow('')}>{t('game.rankedPanel.how')}</button>
      )}
      {how !== null && null}
      {gamesShown && <RankedGames every={every} views={mine?.views} wait={inLine ? lineGames : null} sizes={!home && !block && capPicked} />}
    </div>
  );
}
/* The Play page's Ranked card's Options (ui/playCards.tsx): the same game choice and Match sizes as the button above,
   for a card whose press joins with the saved choice (Capture alone when nothing was picked: lib/rankedGames.ts). In
   line: the games waited for (two or more), and Match sizes, which go to World at once. */
export function RankedOptions({ every = 5000 }: { every?: number }) {
  const s = useRanked();
  const picked = useRankedPicked();
  const inLine = rkIn(s);
  const lineGames = s.rk?.s === 'line' ? s.rk.g ?? ['capture'] : null;
  const games = lineGames ?? picked;
  const gamesShown = rankedChoice() && (!inLine || (lineGames?.length ?? 0) > 1);
  return (
    <div className="rk-opts" data-testid="rk-options">
      {gamesShown ? <RankedGames every={every} wait={inLine ? lineGames : null} sizes={games.includes('capture')} /> : games.includes('capture') && <RankedSizesPick />}
    </div>
  );
}
/* Eggball or Duel on (lib/rankedGames.ts): which ranked games to wait for, several at once, each with how busy it is
   where you play and your standing in it; the first match that forms takes you (World: the others wait). At least one
   stays picked. Not drawn with Capture alone. In line (`wait`, two games or more): the games you wait for, each with how
   many are in line and how many more it needs, not pressable (leave to change). `sizes`: Capture's Match sizes under
   the games while Capture is picked (Play). */
function RankedGames({ every, views, wait, sizes }: { every: number; views?: RankedMe['views']; wait: readonly RankedFamily[] | null; sizes: boolean }) {
  const picked = useRankedPicked();
  return (<>
    <div className="rk-games" role="group" aria-label={t('game.rankedPanel.gamesLabel')} data-testid="rk-games">
      {(wait ?? rankedGamesOnPage()).map((g) => <GameChip key={g} g={g} on={(wait ?? picked).includes(g)} fixed={!!wait} every={every} shown={views?.[g]?.shown} />)}
    </div>
    {sizes && <RankedSizesPick />}
  </>);
}
function GameChip({ g, on, fixed, every, shown }: { g: RankedFamily; on: boolean; fixed: boolean; every: number; shown?: Shown }) {
  const s = useRanked();
  const sum = useRankedSummary(every, true, s.rk, g, g === 'capture' ? rankedSizes(s) : undefined);
  return (
    <button type="button" className={`rk-game${on ? ' on' : ''}`} aria-pressed={on} disabled={fixed} data-testid={`rk-game-${g}`} title={[sum && statusLine(sum), shown && shownText(shown)].filter(Boolean).join(' · ') || undefined} onClick={() => toggleRanked(g)}>
      <b style={{ color: shown && 'rating' in shown ? tierColor(shownTier(shown)) : undefined }}>{rankedGameName(g)}</b>
      {sum && <span className="rk-st" data-testid={`rk-game-st-${g}`}>{moreText(sum) ?? summaryText(sum)}</span>}
    </button>
  );
}
interface Past { season: number; place: number; rating: number; tier: string; peak: string; games: number; wins: number; ties?: number }
/* (chart, seasons: with RANKED_SEASON_LIVE the profile's season card draws them, ui/seasonChart.tsx, so the tile leaves its line and its past seasons out) */
interface UserRanked { view: RankedMe['view']; graph: { ended: number; r: number; result: number }[]; past?: Past[]; chart?: { pts: number[] } | null; seasons?: unknown[]; games?: Partial<Record<RankedFamily, Omit<UserRanked, 'games'>>> }
export function RankedTile({ userId }: { userId: number }) {
  const [d, setD] = useState<UserRanked | null>(null);
  useEffect(() => {
    rankedUser<UserRanked>(userId).then(setD).catch(() => {});
  }, [userId]);
  if (!d) return null;
  /* (Eggball or Duel on: one tile per game, Capture first; a game never played shows only when it is Capture) */
  if (d.games) {
    const shown = rankedGamesOnPage().filter((g) => d.games?.[g] && (g === 'capture' || d.games[g]!.view.games > 0));
    /* (the games with games: two or more get one more tile, their sum) */
    const played = shown.map((g) => d.games![g]!.view).filter((v) => v.games > 0);
    return <>
      {shown.map((g) => <Tile key={g} d={d.games![g]!} title={t('game.rankedPanel.tileTitleOf', { game: rankedGameName(g) })} game={g} />)}
      {played.length > 1 && <Total views={played} />}
    </>;
  }
  return <Tile d={d} title={t('game.rankedPanel.tileTitle')} />;
}
/* the record's lines under the rating: this season's and all time's, each "31 W 24 L, 56%"; in placement the placement
   games' so far (no percent), and all time's only when it holds more */
function Tile({ d, title, game }: { d: Omit<UserRanked, 'games'>; title: string; game?: RankedFamily }) {
  const v = d.view;
  const all = allRec(v);
  const place = placementRec(v);
  return (
    <div className="panel rated-tile" data-testid="rk-tile" data-game={game}>
      <span className="k">{title}</span>
      <span className="v" title={v.games ? shownHint(v.shown) : undefined} style={{ color: 'rating' in v.shown ? tierColor(shownTier(v.shown)) : undefined }}>{v.games ? shownText(v.shown) : '–'}</span>
      {!v.games ? <span className="s">{t('game.rankedPanel.none')}</span> : place ? (<>
        {place.n > 0 && <span className="s rk-rec" data-testid="rk-rec-sofar">{t('game.rankedPanel.recSoFar', { rec: recText(place) })}</span>}
        {all.n > place.n && <span className="s rk-rec" data-testid="rk-rec-all">{t('game.rankedPanel.recAll', { rec: recPctText(all) })}</span>}
      </>) : (<>
        {seasonRec(v).n > 0 && <span className="s rk-rec" data-testid="rk-rec-season">{t('game.rankedPanel.recSeason', { rec: recPctText(seasonRec(v)) })}</span>}
        <span className="s rk-rec" data-testid="rk-rec-all">{t('game.rankedPanel.recAll', { rec: recPctText(all) })}</span>
      </>)}
      {d.graph.length > 1 && !d.chart?.pts.length && <Spark pts={d.graph.map((x) => x.r)} />}
      {(d.seasons?.length ? [] : d.past ?? []).slice(0, 3).map((p) => {
        const r = recOf(p.games, p.wins, p.ties);
        return (
          <span key={p.season} className="s rk-past" data-testid="rk-past" style={{ color: tierColor(p.tier) }}>
            {t('game.rankedPanel.pastSeason', { n: p.season, tier: tierName(p.tier), peak: tierName(p.peak), place: p.place })}
            {r.n > 0 && <span className="rk-past-rec"> · {recPctText(r)}</span>}
          </span>
        );
      })}
    </div>
  );
}
/* every ranked game together: the win percent all time, then this season's record and all time's */
function Total({ views }: { views: RankedMe['view'][] }) {
  const all = recSum(views.map(allRec));
  const season = recSum(views.map(seasonRec));
  const p = winShare(all);
  return (
    <div className="panel rated-tile" data-testid="rk-total">
      <span className="k">{t('game.rankedPanel.totalTitle')}</span>
      <span className="v">{p === null ? '–' : t('game.rankedPanel.pct', { p })}</span>
      {season.n > 0 && <span className="s rk-rec" data-testid="rk-total-season">{t('game.rankedPanel.recSeason', { rec: recPctText(season) })}</span>}
      <span className="s rk-rec" data-testid="rk-total-all">{t('game.rankedPanel.recAll', { rec: recText(all) })}</span>
    </div>
  );
}
function Spark({ pts }: { pts: number[] }) {
  const lo = Math.min(...pts), hi = Math.max(...pts), span = Math.max(1, hi - lo);
  const line = pts.map((r, i) => `${((i / (pts.length - 1)) * 100).toFixed(1)},${(26 - ((r - lo) / span) * 24).toFixed(1)}`).join(' ');
  return <svg className="rk-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><polyline points={line} vectorEffect="non-scaling-stroke" /></svg>;
}

/* (games, wins: this season's, the win percent's; all: ranked games of that game in all, the count the board's rule is
   about, shown in the Games column with this season's on hover; a finished season's frozen rows have no all) */
interface BoardRow { place: number; id: number; name: string; shown: string; rating: number; tier: string; games: number; wins: number; all?: number }
interface Board { rows: BoardRow[]; total: number; page: number; per: number; season: number; past?: number[]; frozen?: boolean }
/* (the ranked page, pages/Ranked.tsx: `game` is its own game pick, so the board draws no picker of its own; `pin` your
   row, drawn under the page when you are on this season's board but not on the page shown: lib/rankedPage.ts pinShown) */
export function RankedBoard({ game: fixed, pin }: { game?: RankedFamily; pin?: PinRow | null } = {}) {
  const me = useMe();
  /* (Eggball or Duel on: a board per game) */
  const [picked, setGame] = useState<RankedFamily>('capture');
  const game = fixed ?? picked;
  useEffect(() => {
    if (fixed) (setSeason(0), setPage(1));
  }, [fixed]);
  const [page, setPage] = useState(1);
  /* (0: the running season) */
  const [season, setSeason] = useState(0);
  const [past, setPast] = useState<number[]>([]);
  const [d, setD] = useState<Board | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<Board>(`/ranked/board?page=${page}${season ? `&season=${season}` : ''}${game !== 'capture' ? `&game=${game}` : ''}`).then((b) => (setD(b), setPast(b.past ?? [])), (e) => setErr((e as Error).message));
  }, [page, season, game]);
  if (err) return <div className="form-err">{err}</div>;
  if (!d) return <div className="skel" style={{ height: 260 }} />;
  const info: PageInfo = pageOf(d.total, d.page, d.per);
  const pinned = pinShown(d.rows, !!d.frozen, pin);
  return (
    <div data-testid="rk-board">
      {rankedChoice() && !fixed && (
        <div className="ld-games rk-board-games" role="radiogroup" aria-label={t('game.rankedPanel.gamesLabel')} data-testid="rk-board-games">
          {rankedGamesOnPage().map((g) => (
            <button key={g} type="button" role="radio" aria-checked={g === game} className={`ld-game${g === game ? ' on' : ''}`} data-testid={`rk-board-game-${g}`} onClick={() => (setGame(g), setSeason(0), setPage(1))}>{rankedGameName(g)}</button>
          ))}
        </div>
      )}
      {past.length > 0 && (
        <select className="rk-season" data-testid="rk-board-season" value={season} aria-label={t('game.rankedPanel.seasonNow')} onChange={(e) => (setSeason(Number(e.target.value)), setPage(1))}>
          <option value={0}>{t('game.rankedPanel.seasonNow')}</option>
          {past.map((n) => <option key={n} value={n}>{t('game.rankedPanel.seasonPast', { n })}</option>)}
        </select>
      )}
      <p className="muted small">{d.frozen ? t('game.rankedPanel.frozen', { n: d.season }) : `${t('game.rankedPanel.boardNote', { n: BOARD_MIN.ranked, s: BOARD_MIN.rankedSeason })} ${t('game.rankedPanel.boardIdle')}`}</p>
      {d.rows.length === 0 ? (
        <p className="lbp-empty" data-testid="rk-board-empty">{t('game.rankedPanel.boardEmpty')}</p>
      ) : (
        <table className="rk-board panel">
          <thead><tr><th className="n">#</th><th>{t('game.rankedPanel.colPlayer')}</th><th className="n">{t('game.rankedPanel.colRating')}</th><th className="n hide-s" title={d.frozen ? undefined : t('game.rankedPanel.colGamesAll')}>{t('game.rankedPanel.colGames')}</th><th className="n hide-s">{t('game.rankedPanel.colWins')}</th><th className="n">{t('game.rankedPanel.colPct')}</th></tr></thead>
          <tbody>
            {(pinned ? [...d.rows, pinned] : d.rows).map((r) => (
              <tr key={`${r.place}:${r.id}`} className={`${me?.id === r.id ? 'me' : ''}${r === pinned ? ' rk-pinned' : ''}`} data-testid={r === pinned ? 'rk-board-pin' : 'rk-board-row'}>
                <td className="n">{r.place}</td>
                <td>{r.id > 0 ? <Link to={`/u/${encodeURIComponent(r.name)}`}>{r.shown}</Link> : r.shown} <span className="muted small" style={{ color: tierColor(r.tier) }}>{tierName(r.tier)}</span></td>
                <td className="n">{r.rating}</td>
                {r.all === undefined ? <td className="n hide-s">{r.games}</td> : <td className="n hide-s" title={t('game.rankedPanel.gamesSeason', { n: r.games })} data-testid="rk-board-games-all">{r.all}</td>}
                <td className="n hide-s">{r.wins}</td>
                <td className="n" data-testid="rk-board-pct">{pctText(r.games, r.wins)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager info={info} onPage={setPage} testId="rk-board-pager" />
    </div>
  );
}
