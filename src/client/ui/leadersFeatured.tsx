import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { api, shownName } from '../lib/api';
import { plainClick } from '../lib/navClick';
import { refreshPage } from '../lib/pageCache';
import { seasonLabel, SEASON_PLACEMENT } from '../../shared/rankedSeason';
import type { RankInfo } from '../../shared/ranks';
import { t } from '../../i18n/t/site';
import { Flair, Link } from './bits';
import { PlayerAvatar } from './avatar';
import { PlusMark } from './storebits';
import { IconPlay } from './icons';
import './mapsFeatured.css';
import './leadersFeatured.css';

interface LeaderRow { name: string; displayName: string | null; flair: string | null; value: number; plus?: number; av?: string }
interface Winner { rank: number; xp: number; name: string; displayName: string | null; flair: string | null; plus: number; award: string | null }
interface ClosedPeriod { period: 'day' | 'week' | 'month'; start: number; end: number; rows: Winner[] }
interface Board { rows: LeaderRow[]; total?: number; season?: number; you?: RankInfo | null }

const kept = new Map<string, { at: number; v: Promise<Board> }>();
/* one board page, kept a minute (a failed answer is dropped, so the next look asks again) */
function board(qs: string): Promise<Board> {
  const hit = kept.get(qs);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const v = api<Board>(`/leaders?${qs}`);
  kept.set(qs, { at: Date.now(), v });
  v.catch(() => kept.delete(qs));
  return v;
}
const SEASON_QS = 'period=all&stat=rating&queue=ctf&season=1&page=1';
const ADVANCE_MS = 9000;
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const utc = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleDateString(undefined, { timeZone: 'UTC', ...o });
function span(c: ClosedPeriod) {
  if (c.period === 'month') return utc(c.start, { month: 'long' });
  const from = utc(c.start, { month: 'short', day: 'numeric' });
  if (c.period === 'day') return from;
  const same = new Date(c.start).getUTCMonth() === new Date(c.end - 1).getUTCMonth();
  return t('site.leadersFeatured.span', { from, to: utc(c.end - 1, same ? { day: 'numeric' } : { month: 'short', day: 'numeric' }) });
}
const profile = (name: string) => `/u/${encodeURIComponent(name)}`;
const fmt = (n: number) => n.toLocaleString();

type Pod = { name: string; label: string; sub: string; pic: (size: number) => JSX.Element };
interface Slide { id: string; cls: string; eyebrow: string; title: string; line: string; place: string; pods: Pod[] }

export function LeadersFeatured({ week, weekErr, closed, me, hrefOf, onPlace }: {
  week: LeaderRow[] | null; weekErr: boolean; closed: ClosedPeriod[] | null; me: { name: string } | null | undefined;
  hrefOf: (place: string) => string; onPlace: (place: string) => void;
}) {
  const [season, setSeason] = useState<Board | null>(null);
  const [mine, setMine] = useState<Board | null>(null);
  useEffect(() => {
    let live = true;
    board(SEASON_QS).then((b) => live && setSeason(b), () => live && setSeason({ rows: [] }));
    return () => void (live = false);
  }, [me?.name]);
  /* your own page of the all-time ranked board, only when you're placed past the first page of this week's */
  const inWeek = me && week ? week.findIndex((r) => r.name === me.name) : -1;
  const rank = season?.you?.rank ?? null;
  useEffect(() => {
    if (!me || inWeek >= 0 || !rank) return;
    let live = true;
    board(`period=all&stat=rating&queue=ctf&page=${Math.ceil(rank / 50)}`).then((b) => live && setMine(b), () => {});
    return () => void (live = false);
  }, [me?.name, inWeek >= 0, rank]);

  const go = (place: string) => (e: ReactMouseEvent) => {
    if (!plainClick(e)) return;
    e.preventDefault();
    onPlace(place);
  };
  if (weekErr && !week?.length) {
    return (
      <div className="panel lf-err" data-testid="lf-error">
        <p>{t('site.leadersFeatured.error')}</p>
        <button type="button" className="btn sm" onClick={() => refreshPage(['leaders', 'rank'])} data-testid="lf-retry">{t('site.leadersFeatured.retry')}</button>
      </div>
    );
  }
  const ball = (r: LeaderRow, size: number) => <PlayerAvatar name={shownName(r)} av={r.av} flair={r.flair} size={size} />;
  const slides: Slide[] = [];
  if (week?.length) {
    const [a, b] = week;
    slides.push({
      id: 'week', cls: 'lf-week', eyebrow: t('site.leadersFeatured.weekEyebrow'), title: shownName(a), place: 'score',
      line: b ? t('site.leadersFeatured.weekLine', { n: a.value, gap: a.value - b.value }) : t('site.leadersFeatured.weekSolo', { n: a.value }),
      pods: week.slice(0, 3).map((r) => ({ name: r.name, label: shownName(r), sub: fmt(r.value), pic: (z) => ball(r, z) })),
    });
  }
  if (season?.rows.length) {
    const a = season.rows[0];
    slides.push({
      id: 'season', cls: 'lf-season', eyebrow: t('site.leadersFeatured.seasonEyebrow', { season: seasonLabel(season.season ?? 0) }), title: shownName(a), place: 'rating-ctf-season',
      line: t('site.leadersFeatured.seasonLine', { n: a.value, p: SEASON_PLACEMENT }),
      pods: season.rows.slice(0, 3).map((r) => ({ name: r.name, label: shownName(r), sub: fmt(r.value), pic: (z) => ball(r, z) })),
    });
  }
  const lastWeek = closed?.find((c) => c.period === 'week' && c.rows.length);
  if (lastWeek) {
    slides.push({
      id: 'last', cls: 'lf-last', eyebrow: t('site.leadersFeatured.lastEyebrow', { span: span(lastWeek) }), title: shownName(lastWeek.rows[0]), place: 'score',
      line: t('site.leadersFeatured.lastLine'),
      pods: lastWeek.rows.slice(0, 3).map((w) => ({ name: w.name, label: shownName(w), sub: `+${fmt(w.xp)} XP`, pic: (z) => <Flair id={w.award} size={Math.round(z * 0.8)} /> })),
    });
  }
  const ready = week !== null && season !== null;
  return (
    <div className="mf-place lf" data-testid="lf">
      <div className="mf-bento">
        {!ready ? <div className="panel mfh skel" aria-busy="true" /> : slides.length ? <Hero slides={slides} hrefOf={hrefOf} go={go} /> : (
          <div className="panel mfh lf-none" data-testid="lf-empty">
            <p>{t('site.leadersFeatured.empty')}</p>
            <Link to="/play" className="btn primary"><IconPlay size={15} />{t('site.leadersFeatured.play')}</Link>
          </div>
        )}
        <Side week={week} season={season} mine={mine} inWeek={inWeek} me={me} ball={ball} hrefOf={hrefOf} go={go} />
      </div>
      {closed && closed.some((c) => c.rows.length) && (
        <ul className="lf-cards" data-testid="lf-winners">
          {closed.filter((c) => c.rows.length).map((c) => (
            <li key={c.period} className="panel lfc">
              <div className="lfc-text">
                <span className="mf-eyebrow lfc-when">{{ day: t('site.leadersFeatured.day'), week: t('site.leadersFeatured.week'), month: t('site.leadersFeatured.month') }[c.period]} · {span(c)}</span>
                <Link to={profile(c.rows[0].name)} className="lfc-name">{shownName(c.rows[0])}</Link>
                <span className="lfc-sub">{t('site.leadersFeatured.won', { n: c.rows[0].xp })}</span>
              </div>
              <span className="lfc-art">
                {c.rows.slice(0, 3).map((w) => (
                  <Link key={w.rank} to={profile(w.name)} className="lfc-tile" title={`${w.rank}. ${shownName(w)}`}><Flair id={w.award} size={26} /></Link>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="lf-boards">
        <Short title={t('site.leadersFeatured.weekEyebrow')} rows={week} place="score" ball={ball} me={me} hrefOf={hrefOf} go={go} testid="lf-week" />
        <Short title={season ? t('site.leadersFeatured.seasonEyebrow', { season: seasonLabel(season.season ?? 0) }) : ''} rows={season?.rows ?? null} place="rating-ctf-season" ball={ball} me={me} hrefOf={hrefOf} go={go} testid="lf-season" />
      </div>
    </div>
  );
}

type Go = (place: string) => (e: ReactMouseEvent) => void;

function Hero({ slides, hrefOf, go }: { slides: Slide[]; hrefOf: (p: string) => string; go: Go }) {
  const [at, setAt] = useState(0);
  const [hold, setHold] = useState(false);
  const n = slides.length;
  const i = at % n;
  useEffect(() => {
    if (n < 2 || hold || reduced()) return;
    const id = setInterval(() => !document.hidden && setAt((x) => (x + 1) % n), ADVANCE_MS);
    return () => clearInterval(id);
  }, [n, hold]);
  return (
    <section className="panel mfh" aria-roledescription="carousel" aria-label={slides[i].eyebrow} data-testid="lf-hero"
      onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      {slides.map((s, k) => (
        <div key={s.id} className={`mfh-slide ${s.cls}${k === i ? ' on' : ''}`} aria-hidden={k !== i || undefined} data-slide={s.id}>
          <div className="mfh-text">
            <span className="mf-eyebrow">{s.eyebrow}</span>
            <h2 className="mfh-title"><Link to={profile(s.pods[0].name)} tabIndex={k === i ? undefined : -1}>{s.title}</Link></h2>
            <p className="mfh-line">{s.line}</p>
            <div className="mfh-cta">
              <a href={hrefOf(s.place)} className="btn primary" onClick={go(s.place)} tabIndex={k === i ? undefined : -1}>{t('site.leadersFeatured.seeBoard')}</a>
            </div>
          </div>
          <div className="lf-podium">
            {[1, 0, 2].map((p) => {
              const d = s.pods[p];
              if (!d) return <span key={p} />;
              return (
                <Link key={p} to={profile(d.name)} className={`lf-pod p${p + 1}`} tabIndex={k === i ? undefined : -1}>
                  <span className="lf-pod-pic">{d.pic(p ? 64 : 84)}</span>
                  <span className={`medal m${p + 1}`}>{p + 1}</span>
                  <span className="lf-pod-name">{d.label}</span>
                  <span className="lf-pod-sub">{d.sub}</span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
      {n > 1 && (
        <div className="mfh-nav">
          <button type="button" className="mfh-arrow" aria-label={t('site.leadersFeatured.prev')} onClick={() => setAt((x) => (x + n - 1) % n)}>‹</button>
          <span className="mfh-dots">
            {slides.map((s, k) => <button key={s.id} type="button" className={`mfh-dot${k === i ? ' on' : ''}`} aria-label={s.eyebrow} aria-current={k === i || undefined} onClick={() => setAt(k)} />)}
          </span>
          <button type="button" className="mfh-arrow" aria-label={t('site.leadersFeatured.next')} onClick={() => setAt((x) => (x + 1) % n)}>›</button>
        </div>
      )}
    </section>
  );
}
function Row({ r, rank, me, ball }: { r: LeaderRow; rank: number; me: { name: string } | null | undefined; ball: (r: LeaderRow, size: number) => JSX.Element }) {
  const you = !!me && me.name === r.name;
  return (
    <li className={`lfr${you ? ' me' : ''}`} aria-current={you || undefined}>
      <span className="lfr-rank">{rank}</span>
      {ball(r, 28)}
      <Link to={profile(r.name)} className="lfr-name" title={`@${r.name}`}>{!!r.plus && <PlusMark />}{shownName(r)}</Link>
      <span className="lfr-val">{fmt(r.value)}</span>
    </li>
  );
}

/* beside the hero: your place (signed in), else the players close behind the podium, else a way in */
function Side({ week, season, mine, inWeek, me, ball, hrefOf, go }: {
  week: LeaderRow[] | null; season: Board | null; mine: Board | null; inWeek: number; me: { name: string } | null | undefined;
  ball: (r: LeaderRow, size: number) => JSX.Element; hrefOf: (p: string) => string; go: Go;
}) {
  if (week === null || season === null || me === undefined) return <div className="panel mfp skel" aria-busy="true" />;
  let head = '', place = '', rows: { r: LeaderRow; rank: number }[] = [];
  if (me && inWeek >= 0) {
    head = t('site.leadersFeatured.yourWeek');
    place = 'score';
    rows = week.map((r, k) => ({ r, rank: k + 1 })).slice(Math.max(0, inWeek - 1), inWeek + 2);
  } else if (me && season.you?.rank && mine) {
    const at = mine.rows.findIndex((r) => r.name === me.name);
    const first = (Math.ceil(season.you.rank / 50) - 1) * 50;
    head = t('site.leadersFeatured.yourRanked');
    place = 'rating-ctf';
    if (at >= 0) rows = mine.rows.map((r, k) => ({ r, rank: first + k + 1 })).slice(Math.max(0, at - 1), at + 2);
  } else if (!me && week.length > 3) {
    head = t('site.leadersFeatured.behind');
    place = 'score';
    rows = week.slice(3, 6).map((r, k) => ({ r, rank: k + 4 }));
  }
  if (!rows.length) {
    return (
      <div className="panel mfp lf-way" data-testid="lf-side">
        <span className="mf-eyebrow">{me ? t('site.leadersFeatured.yourPlace') : t('site.leadersFeatured.behind')}</span>
        <p>{me ? t('site.leadersFeatured.notOn') : t('site.leadersFeatured.signInLine')}</p>
        {me ? <Link to="/play" className="btn sm primary"><IconPlay size={14} />{t('site.leadersFeatured.play')}</Link> : <Link to="/account" className="btn sm">{t('site.leadersFeatured.signIn')}</Link>}
      </div>
    );
  }
  return (
    <div className="panel mfp" data-testid="lf-side">
      <div className="mfp-head">
        <span className="mf-eyebrow">{head}</span>
        <a href={hrefOf(place)} className="linkbtn" onClick={go(place)}>{t('site.leadersFeatured.seeAll')}</a>
      </div>
      <ol className="mfp-list lf-near">{rows.map(({ r, rank }) => <Row key={r.name} r={r} rank={rank} me={me} ball={ball} />)}</ol>
    </div>
  );
}

/* a short board: its first eight, See all into its place */
function Short({ title, rows, place, ball, me, hrefOf, go, testid }: {
  title: string; rows: LeaderRow[] | null; place: string; ball: (r: LeaderRow, size: number) => JSX.Element; me: { name: string } | null | undefined;
  hrefOf: (p: string) => string; go: Go; testid: string;
}) {
  if (rows === null) return <div className="panel lf-short skel" aria-busy="true" />;
  if (!rows.length) return null;
  return (
    <section className="panel lf-short" data-testid={testid}>
      <div className="mf-shelf-head lf-short-head">
        <h2>{title}</h2>
        <a href={hrefOf(place)} className="linkbtn" onClick={go(place)}>{t('site.leadersFeatured.seeAll')}</a>
      </div>
      <ol className="lf-list">{rows.slice(0, 8).map((r, k) => <Row key={r.name} r={r} rank={k + 1} me={me} ball={ball} />)}</ol>
    </section>
  );
}

