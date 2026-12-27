import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import type { Queue } from '../../shared/maps';
import { api } from '../lib/api';
import { navigate } from '../lib/router';
import { plainClick } from '../lib/navClick';
import type { SearchCounts } from '../lib/useMapSearch';
import { sizeWord } from '../lib/mapInfo';
import { t } from '../../i18n/t/site';
import { Link } from './bits';
import { IconPlay } from './icons';
import { MapCard, makerOf, modeWord, type CardMap } from './mapCard';
import { MapPreview } from './MapPreview';
import { loadRotation, queueTitle, rotationNow, rotationQueues, type RotationView } from './mapShelves';
import './mapsFeatured.css';

interface SearchPage { maps: CardMap[]; total: number; counts: SearchCounts }
const pages = new Map<string, { at: number; v: Promise<SearchPage> }>();
/* one small page of a list, kept a minute (a failed answer is dropped, so the next look asks again) */
function mapPage(qs: string): Promise<SearchPage> {
  const was = pages.get(qs);
  if (was && Date.now() - was.at < 60_000) return was.v;
  const v = api<SearchPage>(`/maps?${qs}`);
  pages.set(qs, { at: Date.now(), v });
  v.catch(() => pages.delete(qs));
  return v;
}
/* the three lists Featured shows (the hero and the rows take from the same answers) */
const FEATURED_QS = { fresh: 'limit=8&view=new', week: 'limit=4&sort=playsweek', picks: 'limit=4&sort=picks' } as const;

interface Data { rot: RotationView | null; fresh: CardMap[]; week: CardMap[]; picks: CardMap[]; counts: SearchCounts | null; failed: boolean }
const settled = <T,>(p: PromiseSettledResult<T>) => (p.status === 'fulfilled' ? p.value : null);
function useFeatured(onCounts: (c: SearchCounts) => void) {
  const [d, setD] = useState<Data | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.allSettled([rotationNow() ?? loadRotation(), mapPage(FEATURED_QS.fresh), mapPage(FEATURED_QS.week), mapPage(FEATURED_QS.picks)]).then(([r, f, w, p]) => {
      if (!live) return;
      const week = settled(w);
      /* (the week list is every map in order: its counts are the whole catalog's, for the panel) */
      if (week) onCounts(week.counts);
      setD({ rot: settled(r), fresh: settled(f)?.maps ?? [], week: week?.maps ?? [], picks: settled(p)?.maps ?? [], counts: week?.counts ?? null, failed: [r, f, w, p].every((x) => x.status === 'rejected') });
    });
    return () => void (live = false);
  }, [tries]); // eslint-disable-line react-hooks/exhaustive-deps
  return { d, retry: () => (setD(null), setTries((n) => n + 1)) };
}

type Slide = { key: string; tone: string; eyebrow: string; m: CardMap; line: string; quick?: Queue };
/* a big number is a reason; a small one isn't: below this the slide shows the map, not the count */
const SAY_GAMES = 20;
function slidesOf(d: Data): Slide[] {
  const out: Slide[] = [];
  const seen = new Set<string>();
  const add = (s: Omit<Slide, 'm'>, m: CardMap | undefined) => {
    if (!m || seen.has(m.id) || !m.tiles?.length) return;
    seen.add(m.id);
    out.push({ ...s, m });
  };
  const ctf = d.rot ? rotationQueues(d.rot).find((q) => q.queue === 'ctf') : undefined;
  if (d.rot && ctf?.ids.length) add({ key: 'week', tone: 'week', eyebrow: t('site.mapsFeatured.weekEyebrow'), line: t('site.mapsFeatured.weekLine', { n: ctf.ids.length, mode: queueTitle('ctf') }), quick: 'ctf' }, d.rot.maps[ctf.ids[0]]);
  const fresh = d.fresh[0];
  if (fresh) add({ key: 'new', tone: 'new', eyebrow: t('site.mapsFeatured.newEyebrow'), line: fresh.description?.trim() || t('site.mapsFeatured.by', { name: makerOf(fresh) }) }, fresh);
  const top = d.week.find((m) => (m.week ?? 0) > 0);
  if (top) add({ key: 'played', tone: 'played', eyebrow: t('site.mapsFeatured.playedEyebrow'), line: (top.week ?? 0) >= SAY_GAMES ? t('site.mapsFeatured.playedLine', { n: top.week ?? 0 }) : top.description?.trim() || t('site.mapsFeatured.by', { name: makerOf(top) }) }, top);
  const pick = d.picks[0];
  if (pick) add({ key: 'pick', tone: 'pick', eyebrow: t('site.mapsFeatured.pickEyebrow'), line: pick.description?.trim() || t('site.mapsFeatured.by', { name: makerOf(pick) }) }, pick);
  return out;
}

const facts = (m: CardMap) => [modeWord(m), sizeWord(m), t('site.mapsFeatured.by', { name: makerOf(m) })].join(' · ');
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const ADVANCE_MS = 9000;

/* the width of a box, in steps of 20 px (a picture is drawn again only when its box really changes) */
function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const at = () => setW(Math.max(120, Math.round(el.clientWidth / 20) * 20));
    at();
    const ro = new ResizeObserver(at);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function Hero({ slides, onTry, onPlace }: { slides: Slide[]; onTry: (id: string) => void; onPlace: (p: string) => void }) {
  const [at, setAt] = useState(0);
  const [hold, setHold] = useState(false);
  const n = slides.length;
  const [artRef, artW] = useWidth<HTMLDivElement>();
  const phone = typeof matchMedia !== 'undefined' && matchMedia('(max-width: 640px)').matches;
  const artH = phone ? 160 : 236;
  useEffect(() => {
    if (n < 2 || hold || reduced()) return;
    const id = setInterval(() => !document.hidden && setAt((i) => (i + 1) % n), ADVANCE_MS);
    return () => clearInterval(id);
  }, [n, hold, at]);
  const go = (d: number) => setAt((i) => (i + d + n) % n);
  return (
    <section className="panel mfh" aria-roledescription="carousel" aria-label={t('site.mapsFeatured.featured')} data-testid="maps-hero" onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      {slides.map((s, i) => (
        <div key={s.key} className={`mfh-slide mf-${s.tone}${i === at ? ' on' : ''}`} aria-hidden={i !== at} data-testid={`maps-hero-${s.key}`} {...(i !== at ? { inert: '' } : {})}>
          <div className="mfh-text">
            <span className="mf-eyebrow">{s.eyebrow}</span>
            <h2 className="mfh-title"><Link to={`/map/${encodeURIComponent(s.m.id)}`}>{s.m.name}</Link></h2>
            <p className="mfh-line">{s.line}</p>
            <p className="mfh-facts">{facts(s.m)}</p>
            <div className="mfh-cta">
              {s.quick ? (
                <button type="button" className="btn primary" onClick={() => navigate(`/play?mode=${s.quick}`)} data-testid="maps-hero-play"><IconPlay size={15} />{t('site.mapsFeatured.play')}</button>
              ) : (
                <button type="button" className="btn primary" onClick={() => onTry(s.m.id)} data-testid="maps-hero-try"><IconPlay size={15} />{t('site.mapsFeatured.try')}</button>
              )}
              {s.quick ? (
                <button type="button" className="btn" onClick={() => onPlace('play')}>{t('site.mapsFeatured.seeAll')}</button>
              ) : (
                <Link to={`/editor?from=${encodeURIComponent(s.m.id)}`} className="btn" data-testid="maps-hero-copy">{t('site.mapsFeatured.copy')}</Link>
              )}
            </div>
          </div>
          <div className="mfh-art" ref={i === 0 ? artRef : undefined}>
            {artW > 0 && Math.abs(i - at) <= 1 && <MapPreview def={s.m as MapDef} cover={{ w: artW, h: artH }} keep eager={i === at} />}
          </div>
        </div>
      ))}
      {n > 1 && (
        <div className="mfh-nav">
          <button type="button" className="mfh-arrow" aria-label={t('site.mapsFeatured.prev')} onClick={() => go(-1)}>‹</button>
          <span className="mfh-dots">
            {slides.map((s, i) => <button key={s.key} type="button" className={`mfh-dot${i === at ? ' on' : ''}`} aria-label={s.eyebrow} aria-current={i === at ? 'true' : undefined} onClick={() => setAt(i)} />)}
          </span>
          <button type="button" className="mfh-arrow" aria-label={t('site.mapsFeatured.next')} onClick={() => go(1)}>›</button>
        </div>
      )}
    </section>
  );
}

/* a map in a short row: a small picture, its name, who made it and the mode */
function Row({ m }: { m: CardMap }) {
  return (
    <li className="mfr">
      <span className="mfr-art"><MapPreview def={m as MapDef} cover={{ w: 76, h: 52 }} keep /></span>
      <span className="mfr-text">
        <Link to={`/map/${encodeURIComponent(m.id)}`} className="mfr-name">{m.name}</Link>
        <span className="mfr-by">{makerOf(m)} · {modeWord(m)}</span>
      </span>
    </li>
  );
}

function Shelf({ id, title, maps, onAll, onTry }: { id: string; title: string; maps: CardMap[]; onAll: () => void; onTry: (id: string) => void }) {
  if (!maps.length) return null;
  return (
    <section className="mf-shelf" data-testid={`maps-row-${id}`}>
      <div className="mf-shelf-head">
        <h2>{title}</h2>
        <button type="button" className="linkbtn" onClick={onAll} data-testid={`maps-row-all-${id}`}>{t('site.mapsFeatured.seeAll')}</button>
      </div>
      <ul className="mc-grid">{maps.slice(0, 4).map((m) => <MapCard key={m.id} m={m} keep onPlay={() => onTry(m.id)} />)}</ul>
    </section>
  );
}

export function MapsFeatured({ onTry, onPlace, onCounts }: { onTry: (id: string) => void; onPlace: (p: string) => void; onCounts: (c: SearchCounts) => void }) {
  const { d, retry } = useFeatured(onCounts);
  if (!d) {
    return (
      <div className="mf-place" aria-busy="true" data-testid="maps-featured-wait">
        <div className="mf-bento"><div className="panel skel mfh" /><div className="panel skel mfp" /></div>
        <div className="mf-modes mf-modes-wait">{[0, 1, 2, 3].map((i) => <div key={i} className="panel skel mfm" />)}</div>
      </div>
    );
  }
  if (d.failed) {
    return (
      <div className="panel empty mf-err" data-testid="maps-error">
        <p>{t('site.maps.error')}</p>
        <button type="button" className="btn sm" onClick={retry}>{t('site.maps.retry')}</button>
      </div>
    );
  }
  const slides = slidesOf(d);
  const inHero = new Set(slides.map((s) => s.m.id));
  const side = d.fresh.filter((m) => !inHero.has(m.id)).slice(0, 3);
  const queues = d.rot ? rotationQueues(d.rot).filter((q) => q.ids.length) : [];
  if (!slides.length && !queues.length) {
    return (
      <div className="panel empty" data-testid="maps-featured-empty">
        <p>{t('site.mapsFeatured.none')}</p>
        <Link to="/editor" className="btn primary sm">{t('site.maps.make')}</Link>
      </div>
    );
  }
  return (
    <div className="mf-place" data-testid="maps-featured">
      <div className={`mf-bento${side.length ? '' : ' solo'}`}>
        {slides.length > 0 ? <Hero slides={slides} onTry={onTry} onPlace={onPlace} /> : <div />}
        {side.length > 0 && (
          <section className="panel mfp" data-testid="maps-new-side">
            <div className="mfp-head">
              <span className="mf-eyebrow">{t('site.mapsFeatured.newMaps')}</span>
              <button type="button" className="linkbtn" onClick={() => onPlace('new')}>{t('site.mapsFeatured.seeAll')}</button>
            </div>
            <ul className="mfp-list">{side.map((m) => <Row key={m.id} m={m} />)}</ul>
          </section>
        )}
      </div>
      {queues.length > 0 && (
        <section className="mf-shelf" data-testid="maps-modes">
          <div className="mf-shelf-head">
            <h2>{t('site.mapsFeatured.quickPlay')}</h2>
            <button type="button" className="linkbtn" onClick={() => onPlace('play')}>{t('site.mapsFeatured.seeAll')}</button>
          </div>
          <ul className="mf-modes">
            {queues.slice(0, 8).map((q) => (
              <li key={q.queue}>
                <a href={`/play?mode=${q.queue}`} className="panel mfm" aria-label={`${t('site.mapsFeatured.play')} ${queueTitle(q.queue)}`} data-testid={`maps-mode-card-${q.queue}`} onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); navigate(`/play?mode=${q.queue}`); }}>
                  <span className="mfm-art">
                    {q.ids.slice(0, 3).map((id) => d.rot!.maps[id]).filter((m): m is CardMap => !!m?.tiles?.length).map((m) => <span key={m.id} className="mfm-tile"><MapPreview def={m as MapDef} cover={{ w: 40, h: 40 }} keep /></span>)}
                  </span>
                  <span className="mfm-text">
                    <span className="mfm-name" title={queueTitle(q.queue)}>{queueTitle(q.queue)}</span>
                    <span className="mfm-n">{t('site.mapsFeatured.qpCount', { n: q.ids.length })}</span>
                  </span>
                  <IconPlay size={14} className="mfm-go" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Shelf id="picks" title={t('site.maps.picks')} maps={d.picks} onAll={() => onPlace('picks')} onTry={onTry} />
      <Shelf id="week" title={t('site.mapsFeatured.popular')} maps={d.week.filter((m) => (m.week ?? 0) > 0)} onAll={() => onPlace('popular')} onTry={onTry} />
      <Shelf id="new" title={t('site.maps.new')} maps={d.fresh} onAll={() => onPlace('new')} onTry={onTry} />
    </div>
  );
}

