import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { api } from '../lib/api';
import { plainClick } from '../lib/navClick';
import { refreshPage } from '../lib/pageCache';
import type { SocialUser, Friend } from '../../shared/social';
import type { PlayerCounts } from '../../shared/adminAudit';
import { t } from '../../i18n/t/site';
import { Link } from './bits';
import { T } from './T';
import { PlayerAvatar } from './avatar';
import { PresenceLine } from './socialBits';
import { IconPlay } from './icons';
import './mapsFeatured.css';
import './playersFeatured.css';

export type BrowseRow = SocialUser & { joined?: number; seen?: number };
interface Page { users: BrowseRow[]; total?: number }
const kept = new Map<string, { at: number; v: Promise<Page> }>();
/* one page of a list, kept a minute (a failed answer is dropped, so the next look asks again) */
export function browsePage(sort: 'new' | 'top' | 'active', page = 1): Promise<Page> {
  const k = `${sort}:${page}`;
  const hit = kept.get(k);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const v = api<Page>(`/users/browse?sort=${sort}&page=${page}`);
  kept.set(k, { at: Date.now(), v });
  v.catch(() => kept.delete(k));
  return v;
}
/* a count says something only from here up; below it the page shows the people instead */
const BIG = 20;
const ADVANCE_MS = 9000;
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const profile = (name: string) => `/u/${encodeURIComponent(name)}`;
const shown = (u: { name: string; displayName?: string | null }) => u.displayName || u.name;
/* "Just now", "5 min ago", "3 h ago" */
export function ago(at: number) {
  const m = Math.floor(Math.max(0, Date.now() - at) / 60_000);
  return m < 2 ? t('site.playersFeatured.now') : m < 60 ? t('site.playersFeatured.min', { n: m }) : t('site.playersFeatured.hours', { n: Math.floor(m / 60) });
}
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

type Go = (place: string) => (e: ReactMouseEvent) => void;
interface Slide { id: string; cls: string; eyebrow: string; title: string; line: string; place: string; body: JSX.Element }

export function PlayersFeatured({ counts, friends, signedIn, hrefOf, onPlace }: {
  counts: PlayerCounts | null; friends: Friend[] | null; signedIn: boolean | undefined;
  hrefOf: (place: string) => string; onPlace: (place: string) => void;
}) {
  const [d, setD] = useState<{ active: Page | null; fresh: Page | null; top: Page | null; err: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    const no = () => null;
    void Promise.all([browsePage('active').catch(no), browsePage('new').catch(no), browsePage('top').catch(no)]).then(([active, fresh, top]) => {
      if (live) setD({ active, fresh, top, err: !active && !fresh && !top });
    });
    return () => void (live = false);
  }, []);
  const go: Go = (place) => (e) => {
    if (!plainClick(e)) return;
    e.preventDefault();
    onPlace(place);
  };
  if (d?.err) {
    return (
      <div className="panel pf-err" data-testid="pf-error">
        <p>{t('site.playersFeatured.error')}</p>
        <button type="button" className="btn sm" onClick={() => refreshPage(['users', 'players'])} data-testid="pf-retry">{t('site.playersFeatured.retry')}</button>
      </div>
    );
  }
  const on = (friends ?? []).filter((f) => f.presence.state !== 'offline').sort((a, b) => (a.presence.state === 'game' ? 0 : 1) - (b.presence.state === 'game' ? 0 : 1));
  const today = d?.active?.users ?? [];
  const top = d?.top?.users ?? [];
  const slides: Slide[] = [];
  if (on.length) {
    slides.push({
      id: 'friends', cls: 'pf-friends', eyebrow: t('site.playersFeatured.friendsEyebrow'), title: t('site.playersFeatured.friendsTitle', { n: on.length }), line: '', place: 'friends',
      body: (
        <ul className="pf-on">
          {on.slice(0, 3).map((f) => (
            <li key={f.name} className="pf-on-row">
              <PlayerAvatar name={shown(f)} av={f.av} flair={f.flair} size={36} />
              <span className="pf-on-who">
                <Link to={profile(f.name)} className="pf-on-name">{shown(f)}</Link>
                <PresenceLine p={f.presence} />
              </span>
              {f.presence.state === 'game' && f.presence.watch && <Link to={f.presence.watch} className="btn sm ghost">{t('site.playersFeatured.spectate')}</Link>}
              {f.presence.state === 'game' && f.presence.join && <Link to={f.presence.join} className="btn sm primary">{t('site.playersFeatured.join')}</Link>}
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (today.length) {
    const n = d?.active?.total ?? today.length;
    slides.push({
      id: 'today', cls: 'pf-today', eyebrow: t('site.playersFeatured.todayEyebrow'),
      title: n >= BIG ? t('site.playersFeatured.todayCount', { n }) : shown(today[0]),
      line: n >= BIG ? t('site.playersFeatured.todayLine') : ago(today[0].seen ?? Date.now()), place: 'active',
      body: (
        <ul className="pf-faces">
          {today.slice(0, 6).map((u) => (
            <li key={u.name}>
              <Link to={profile(u.name)} className="pf-face" title={`@${u.name}`}>
                <PlayerAvatar name={shown(u)} av={u.av} flair={u.flair} size={44} />
                <span className="pf-face-name">{shown(u)}</span>
                {u.seen && <span className="pf-face-sub">{ago(u.seen)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (top.length) {
    slides.push({
      id: 'top', cls: 'pf-top', eyebrow: t('site.playersFeatured.topEyebrow'), title: shown(top[0]), line: t('site.playersFeatured.topLine', { n: top[0].level }), place: 'top',
      body: (
        <div className="pf-podium">
          {[1, 0, 2].map((p) => {
            const u = top[p];
            if (!u) return <span key={p} />;
            return (
              <Link key={p} to={profile(u.name)} className={`pf-pod p${p + 1}`} title={`@${u.name}`}>
                <span className="pf-pod-pic"><PlayerAvatar name={shown(u)} av={u.av} flair={u.flair} size={p ? 60 : 78} /></span>
                <span className="pf-pod-name">{shown(u)}</span>
                <span className="lvl-chip">{u.level}°</span>
              </Link>
            );
          })}
        </div>
      ),
    });
  }
  const fresh = d?.fresh?.users ?? null;
  return (
    <div className="mf-place pf" data-testid="pf">
      <div className="mf-bento">
        {!d ? <div className="panel mfh skel" aria-busy="true" /> : slides.length ? <Hero slides={slides} hrefOf={hrefOf} go={go} /> : (
          <div className="panel mfh pf-none" data-testid="pf-empty">
            <p>{t('site.playersFeatured.empty')}</p>
            <Link to="/play" className="btn primary"><IconPlay size={15} />{t('site.playersFeatured.play')}</Link>
          </div>
        )}
        {!d ? <div className="panel mfp skel" aria-busy="true" /> : fresh?.length ? (
          <div className="panel mfp" data-testid="pf-new">
            <div className="mfp-head">
              <span className="mf-eyebrow">{t('site.playersFeatured.newEyebrow')}</span>
              <a href={hrefOf('new')} className="linkbtn" onClick={go('new')}>{t('site.playersFeatured.seeAll')}</a>
            </div>
            <ul className="mfp-list">
              {fresh.slice(0, 3).map((u) => (
                <li key={u.name} className="pfr">
                  <PlayerAvatar name={shown(u)} av={u.av} flair={u.flair} size={34} />
                  <span className="pfr-text">
                    <Link to={profile(u.name)} className="pfr-name">{shown(u)}</Link>
                    {u.joined && <span className="pfr-sub">{t('site.playersFeatured.joined', { day: day(u.joined) })}</span>}
                  </span>
                  <span className="lvl-chip">{u.level}°</span>
                </li>
              ))}
            </ul>
          </div>
        ) : <div className="panel mfp pf-way"><span className="mf-eyebrow">{t('site.playersFeatured.newEyebrow')}</span><p>{t('site.playersFeatured.noneNew')}</p></div>}
      </div>
      {/* the site's own numbers: only the big ones (no row of small numbers) */}
      {(top.length > 0 || (counts && (counts.total >= BIG || counts.active.week >= BIG))) && (
        <ul className="pf-cards" data-testid="player-counts">
          {top.length > 0 && <Card n={`${top[0].level}°`} label={t('site.playersFeatured.topCard', { name: shown(top[0]) })} place="top" go={go} hrefOf={hrefOf} people={top} />}
          {counts && counts.total >= BIG && <Card n={counts.total} label={t('site.playersFeatured.accounts')} place="new" go={go} hrefOf={hrefOf} people={fresh} />}
          {counts && counts.active.day >= BIG && <Card n={counts.active.day} label={t('site.playersFeatured.onToday')} place="active" go={go} hrefOf={hrefOf} people={today} />}
          {counts && counts.active.week >= BIG && <Card n={counts.active.week} label={t('site.playersFeatured.onWeek')} place="active" go={go} hrefOf={hrefOf} people={today} />}
          {counts && counts.active.month >= BIG && <Card n={counts.active.month} label={t('site.playersFeatured.onMonth')} place="active" go={go} hrefOf={hrefOf} people={today} />}
        </ul>
      )}
      {signedIn === false && (
        <p className="pf-in"><T m={t.rich('site.playersFeatured.signInLine', {}, { link: (x) => <Link to="/account">{x}</Link> })} /></p>
      )}
    </div>
  );
}

function Card({ n, label, place, go, hrefOf, people }: { n: number | string; label: string; place: string; go: Go; hrefOf: (p: string) => string; people: BrowseRow[] | null }) {
  return (
    <li className="panel pfc">
      <a href={hrefOf(place)} onClick={go(place)} className="pfc-link">
        <span className="pfc-text"><b className="pfc-n">{typeof n === 'number' ? n.toLocaleString() : n}</b><span className="pfc-l">{label}</span></span>
        <span className="pfc-art">{(people ?? []).slice(0, 3).map((u) => <PlayerAvatar key={u.name} name={shown(u)} av={u.av} size={30} />)}</span>
      </a>
    </li>
  );
}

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
    <section className="panel mfh" aria-roledescription="carousel" aria-label={slides[i].eyebrow} data-testid="pf-hero"
      onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      {slides.map((s, k) => (
        <div key={s.id} className={`mfh-slide ${s.cls}${k === i ? ' on' : ''}`} aria-hidden={k !== i || undefined} data-slide={s.id}>
          <div className="mfh-text">
            <span className="mf-eyebrow">{s.eyebrow}</span>
            <h2 className="mfh-title">{s.title}</h2>
            {s.line && <p className="mfh-line">{s.line}</p>}
            <div className="mfh-cta">
              <a href={hrefOf(s.place)} className="btn" onClick={go(s.place)}>{t('site.playersFeatured.seeAll')}</a>
            </div>
          </div>
          <div className="pf-art">{s.body}</div>
        </div>
      ))}
      {n > 1 && (
        <div className="mfh-nav">
          <button type="button" className="mfh-arrow" aria-label={t('site.playersFeatured.prev')} onClick={() => setAt((x) => (x + n - 1) % n)}>‹</button>
          <span className="mfh-dots">
            {slides.map((s, k) => <button key={s.id} type="button" className={`mfh-dot${k === i ? ' on' : ''}`} aria-label={s.eyebrow} aria-current={k === i || undefined} onClick={() => setAt(k)} />)}
          </span>
          <button type="button" className="mfh-arrow" aria-label={t('site.playersFeatured.next')} onClick={() => setAt((x) => (x + 1) % n)}>›</button>
        </div>
      )}
    </section>
  );
}
