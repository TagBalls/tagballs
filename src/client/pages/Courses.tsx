import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { fmtRunTime, timedOf, type RunBoard } from '../../shared/runs';
import { TICK_RATE } from '../../shared/constants';
import { clearRate, courseOrder, levelKey, nextCourse, COURSE_PAGE, COURSE_TABS, FEATURED_FALLBACK, SKIP_MAX, type CourseExtra, type CourseLevel, type CourseSort, type CourseTab, type FeaturedCourse } from '../../shared/courses';
import type { OnlineData } from '../../shared/social';
import { pageOf } from '../../shared/paging';
import { t } from '../../i18n/t/home';
import { api, createPrivateGame, type MapEntry } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { usePulse } from '../lib/pulse';
import { playLine } from '../lib/playLine';
import { playOrAsk } from '../ui/firstPlay';
import { localBests, markFrom, noteLevels, saveRun, saveView, savedView, type LocalBests } from '../lib/coursePick';
import { MapPreview } from '../ui/MapPreview';
import { Pager } from '../ui/pager';
import { IconPlay } from '../ui/icons';
import { Link } from '../ui/bits';

/* (a course's level mark, shared with the in-game course panel and the map picker) */
import { LevelMark, useOfferedLevels } from '../ui/levelMark';
import './courses.css';

type Course = MapEntry & CourseExtra & { players?: number };
interface Page { courses: Course[]; total: number; next: string | null; featured?: FeaturedCourse }

const TABS: { id: CourseTab; label: () => string }[] = [
  { id: 'all', label: () => t('home.courses.all') },
  { id: 'builtin', label: () => t('home.courses.builtin') },
  { id: 'community', label: () => t('home.courses.community') },
  { id: 'new', label: () => t('home.courses.new') },
  { id: 'popular', label: () => t('home.courses.popular') },
  { id: 'todo', label: () => t('home.courses.todo') },
  /* (courses nobody has cleared: first clears to hunt; English first) */
  { id: 'uncleared', label: () => 'Uncleared' },
  { id: 'favs', label: () => t('home.courses.favs') },
];
const SORTS: { id: CourseSort; label: () => string }[] = [
  { id: 'level', label: () => t('home.courses.sortLevel') },
  { id: 'popular', label: () => t('home.courses.sortPopular') },
  { id: 'new', label: () => t('home.courses.sortNew') },
  { id: 'name', label: () => t('home.courses.sortName') },
];
const LEN: Record<string, () => string> = { Short: () => t('home.courses.lenShort'), Medium: () => t('home.courses.lenMedium'), Long: () => t('home.courses.lenLong') };

/* ---------- the list ---------- */

const pages = new Map<string, { at: number; p: Page }>();
const KEEP_MS = 60_000;
function query(tab: CourseTab, sort: CourseSort, q: string, page: number, skip: string[], level: CourseLevel | null = null) {
  const s = new URLSearchParams({ tab, page: String(page) });
  if (tab !== 'new' && tab !== 'popular' && sort !== 'level') s.set('sort', sort);
  if (level) s.set('level', String(level));
  if (q) s.set('q', q);
  if (tab === 'todo' && skip.length) s.set('skip', skip.slice(0, SKIP_MAX).join(','));
  return `/courses?${s}`;
}
async function fetchPage(url: string, fresh = false): Promise<Page> {
  const hit = pages.get(url);
  if (hit && !fresh && Date.now() - hit.at < KEEP_MS) return hit.p;
  const p = await api<Page>(url);
  pages.set(url, { at: Date.now(), p });
  noteLevels(p.courses);
  if (pages.size > 40) pages.delete(pages.keys().next().value!);
  return p;
}

/* your best on a card: the server's, or one played here when faster or the only one */
function bestOf(c: Course, here: LocalBests): { ticks: number; here: boolean } | null {
  const h = here[c.id]?.ticks;
  if (c.best !== undefined && (h === undefined || c.best <= h)) return { ticks: c.best, here: false };
  return h !== undefined ? { ticks: h, here: true } : null;
}
const kindOf = (c: Pick<MapDef, 'mode' | 'gravity' | 'id' | 'timedRuns' | 'goal'>) => {
  const k = timedOf(c)?.kind;
  if (k === 'course') return c.mode === 'ctf' && !c.goal ? t('home.courses.kindCapture') : t('home.courses.kindCourse');
  if (k === 'race') return t('home.courses.kindRace');
  return c.mode === 'ctf' || c.mode === 'nf' ? t('home.courses.kindCapture') : t('home.courses.kindGame');
};
/* a par in whole seconds: 45 s, 1:10 (as Today's course shelf, pages/Records.tsx) */
const parText = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
const underPar = (c: Course, ticks: number) => c.par !== undefined && ticks <= c.par * TICK_RATE;

function Stats({ c, here }: { c: Course; here: LocalBests }) {
  const b = c.timed ? bestOf(c, here) : null;
  const rate = clearRate(c.fin, c.players);
  return (
    <span className="cp-stats">
      {b && <span className="cp-best" data-testid="course-best">{fmtRunTime(b.ticks)}{underPar(c, b.ticks) && <i className="cp-par">{t('home.courses.underPar')}</i>}</span>}
      {b && <span className="cp-cleared">{t('home.courses.cleared')}</span>}
      {c.timed && !b && c.fin === 0 && <span className="cp-unc" data-testid="course-unc">No clears yet</span>}
      {rate !== null && <span title={t('home.courses.players', { n: c.players ?? 0 })}>{t('home.courses.clearRate', { n: rate })}</span>}
      {(c.up ?? 0) > 0 && <span>{t('home.courses.likes', { n: c.up ?? 0 })}</span>}
    </span>
  );
}

function Card({ c, here, open }: { c: Course; here: LocalBests; open: (c: Course) => void }) {
  return (
    <button type="button" className="cp-card" data-testid={`course-card-${c.id}`} data-level={c.level ?? ''} onClick={() => open(c)}>
      <span className="cp-pic"><MapPreview def={c as MapDef} maxW={236} maxH={132} cover={{ w: 236, h: 132 }} /></span>
      <span className="cp-card-body">
        <span className="cp-name">{c.name}</span>
        <span className="cp-kind">{c.level && <LevelMark l={c.level} />}{[kindOf(c), c.length ? LEN[c.length]?.() : '', c.author ? t('home.courses.by', { name: c.author }) : ''].filter(Boolean).join(' · ')}</span>
        <Stats c={c} here={here} />
      </span>
    </button>
  );
}

/* a card's box before its data: the same parts, so nothing moves when the page comes */
function Skel() {
  return (
    <div className="cp-card cp-skel" aria-hidden>
      <span className="cp-pic" />
      <span className="cp-card-body"><span className="cp-name">&nbsp;</span><span className="cp-kind">&nbsp;</span><span className="cp-stats" /></span>
    </div>
  );
}

/* ---------- the sheet ---------- */

function Sheet({ c, here, close }: { c: Course; here: LocalBests; close: () => void }) {
  const [board, setBoard] = useState<RunBoard | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!c.timed) return;
    let live = true;
    api<RunBoard>(`/runs/map/${encodeURIComponent(c.id)}`).then((b) => live && setBoard(b), () => {});
    return () => {
      live = false;
    };
  }, [c.id, c.timed]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', key);
    box.current?.querySelector<HTMLElement>('.cp-sheet-go .primary')?.focus();
    return () => window.removeEventListener('keydown', key);
  }, [close]);
  const b = c.timed ? bestOf(c, here) : null;
  const together = async (race = false) => {
    setBusy(true);
    try {
      const code = await createPrivateGame({ mapId: c.id, ...(race ? { rules: { gravRace: 1 } } : {}) });
      markFrom(c.id);
      navigate(`/g/${code}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="cp-shade" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="cp-sheet panel" role="dialog" aria-modal="true" aria-label={c.name} ref={box} data-testid="course-sheet">
        <button type="button" className="cp-sheet-x" aria-label={t('home.courses.close')} onClick={close}>×</button>
        <div className="cp-sheet-pic"><MapPreview def={c as MapDef} maxW={480} maxH={220} cover={{ w: 480, h: 220 }} eager /></div>
        <h2>{c.name}</h2>
        <p className="cp-kind">{c.level && <LevelMark l={c.level} testId="sheet-level" />}{[kindOf(c), c.length ? LEN[c.length]?.() : '', c.par !== undefined ? t('home.courses.par', { t: parText(c.par) }) : '', c.author ? t('home.courses.by', { name: c.author }) : ''].filter(Boolean).join(' · ')}</p>
        {c.timed ? (
          <div className="cp-times">
            <div>
              <span className="cp-label">{t('home.courses.best')}</span>
              <b data-testid="sheet-best">{b ? fmtRunTime(b.ticks) : '–'}</b>
              {b?.here && <span className="muted small"> · {t('home.courses.here')}</span>}
              {b && underPar(c, b.ticks) && <i className="cp-par">{t('home.courses.underPar')}</i>}
            </div>
            <div>
              <span className="cp-label">{t('home.courses.top')}</span>
              {/* (boxed before the answer: 3 rows, so nothing moves when it comes) */}
              <ol className="cp-sheet-top" data-testid="sheet-top">
                {board === null ? [0, 1, 2].map((i) => <li key={i} className="cp-skel-line" />)
                  : board.top.length ? board.top.slice(0, 3).map((r) => <li key={r.rank}><span>{r.display || r.name}</span><b>{fmtRunTime(r.ticks)}</b></li>)
                  : <li className="muted">{t('home.courses.noTimes')}</li>}
              </ol>
              {/* (the record, first clear, every time and earlier boards: /records/<id>) */}
              <Link to={`/records/${encodeURIComponent(c.id)}`} className="small cp-sheet-rec" data-testid="sheet-records">All records</Link>
            </div>
          </div>
        ) : <p className="muted small">{t('home.courses.notTimed')}</p>}
        <div className="cp-sheet-go">
          <div>
            <button type="button" className="btn primary" data-testid="course-alone" onClick={() => navigate(`/course/${encodeURIComponent(c.id)}`)}><IconPlay size={15} />{t('home.courses.alone')}</button>
            <span className="muted small">{t('home.courses.aloneNote')}</span>
          </div>
          <div>
            <button type="button" className="btn" data-testid="course-together" disabled={busy} onClick={() => together()}>{t('home.courses.together')}</button>
            <span className="muted small">{t('home.courses.togetherNote')}</span>
          </div>
          
        </div>
        {err && <p className="error small">{err}</p>}
      </div>
    </div>
  );
}

/* ---------- the featured course ---------- */

function Featured({ f, c, play, withOthers }: { f: FeaturedCourse; c: Course | undefined; play: () => void; withOthers: () => void }) {
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => go.current?.focus({ preventScroll: true }), []);
  return (
    <section className="cp-feat panel" data-testid="courses-featured" data-course={f.id}>
      <span className="cp-feat-pic">{c && <MapPreview def={c as MapDef} maxW={236} maxH={132} cover={{ w: 236, h: 132 }} />}</span>
      <div className="cp-feat-body">
        <span className="cp-label">{t('home.courses.start')}</span>
        <h2 className="cp-feat-name">{f.name}</h2>
        {c && <p className="cp-kind">{c.level && <LevelMark l={c.level} testId="featured-level" />}{[kindOf(c), c.length ? LEN[c.length]?.() : ''].filter(Boolean).join(' · ')}</p>}
        <div className="cp-feat-go">
          <button type="button" className="btn primary lg" ref={go} data-testid="courses-play" onClick={play}><IconPlay size={17} />{t('home.courses.play')}</button>
          <button type="button" className="btn" data-testid="courses-line" onClick={withOthers}>{t('home.courses.together')}</button>
        </div>
      </div>
    </section>
  );
}

/* ---------- the page ---------- */

export default function Courses() {
  const me = useMe();
  const start = useMemo(() => {
    const asked = new URLSearchParams(location.search).get('tab') as CourseTab | null;
    const saved = savedView();
    return asked && (COURSE_TABS as readonly string[]).includes(asked) && asked !== saved?.tab ? { tab: asked } as Partial<NonNullable<typeof saved>> : saved;
  }, []);
  const [tab, setTab] = useState<CourseTab>(start?.tab ?? 'all');
  const [sort, setSort] = useState<CourseSort>(start?.sort ?? 'level');
  const [level, setLevel] = useState<CourseLevel | null>(start?.level ?? null);
  /* (only the levels with a course on offer get a chip: ui/levelMark.tsx useOfferedLevels) */
  const offered = useOfferedLevels();
  const [q, setQ] = useState(start?.q ?? '');
  const [typed, setTyped] = useState(start?.q ?? '');
  const [page, setPage] = useState(start?.page ?? 1);
  const [data, setData] = useState<Page | null>(null);
  const [err, setErr] = useState(false);
  const [tries, setTries] = useState(0);
  const [sheet, setSheet] = useState<Course | null>(null);
  const [note, setNote] = useState('');
  const here = useMemo(() => localBests(), [data]);
  const skip = useMemo(() => Object.keys(here), [here]);
  const restore = useRef(start?.scroll ?? null);
  const url = query(tab, sort, q, page, skip, level);

  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(id);
  }, [typed]);
  useEffect(() => {
    let live = true;
    setErr(false);
    fetchPage(url, tries > 0).then((p) => live && setData(p), () => live && setErr(true));
    return () => {
      live = false;
    };
  }, [url, tries, me?.id]);
  /* back from a game: the same scroll once the page's cards are there (the router puts a new page at the top just
     after it draws, so this tries for a moment, as its own Back does) */
  useEffect(() => {
    if (!data || restore.current === null) return;
    const y = restore.current;
    restore.current = null;
    const until = performance.now() + 1500;
    let raf = 0;
    const put = () => {
      window.scrollTo(0, y);
      if (Math.abs(window.scrollY - y) > 2 && performance.now() < until) raf = requestAnimationFrame(put);
    };
    raf = requestAnimationFrame(put);
    return () => cancelAnimationFrame(raf);
  }, [data]);
  /* the view, kept for this tab: on each change, and with the scroll when a card or a game opens (never on the way
     out: by then the router may have scrolled to the top) */
  const keep = () => saveView({ tab, sort, q, page, scroll: window.scrollY, level });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else keep();
  }, [tab, sort, q, page, level]);
  const pick = (to: CourseTab) => {
    setTab(to);
    setPage(1);
    setData(null);
    setNote('');
  };
  const pickLevel = (to: CourseLevel | null) => {
    setLevel(to);
    setPage(1);
    setData(null);
    setNote('');
  };
  const closeSheet = useMemo(() => () => setSheet(null), []);
  const open = (c: Course) => {
    keep();
    setSheet(c);
  };

  const timedIds = (list: Course[]) => {
    const timed = list.filter((c) => c.timed);
    return (timed.length ? timed : list).map((c) => c.id);
  };
  const cleared = () => new Set([...Object.keys(here), ...(data?.courses.filter((c) => c.best !== undefined).map((c) => c.id) ?? [])]);
  /* Surprise me: a course you haven't cleared, from this filter; else from Not cleared yet */
  const surprise = async () => {
    keep();
    let n = data ? nextCourse(timedIds(data.courses), new Set(), cleared(), true) : null;
    if (!n) {
      const p = await fetchPage(query('todo', 'level', '', 1, skip, level)).catch(() => null);
      n = p ? nextCourse(timedIds(p.courses), new Set(), cleared(), true) : null;
    }
    if (!n) return setNote(t('home.courses.emptyTodo'));
    navigate(`/course/${encodeURIComponent(n.id)}`);
  };
  /* back to back: courses one after another from this filter's maps on screen, a count of clears */
  const run = () => {
    if (!data?.courses.length) return;
    keep();
    const ids = timedIds(data.courses);
    const n = nextCourse(ids, new Set(), cleared(), tab === 'todo');
    if (!n) return setNote(t('home.courses.emptyTodo'));
    saveRun({ tab, sort, q, ids, played: [n.id], clears: 0, next: null, finished: null });
    navigate(`/course/${encodeURIComponent(n.id)}`);
  };

  const info = pageOf(data?.total ?? 0, page, COURSE_PAGE);
  /* the featured course: the list's, else the online answer the top bar polls (same source), else the pack's first */
  const pulse = usePulse<OnlineData>('online');
  const feat = data?.featured ?? pulse?.course ?? FEATURED_FALLBACK;
  /* the first view's order: featured, then not cleared yet, then cleared; Freefall never first; with Easiest first,
     the same inside each level (shared/courses.ts) */
  const plain = !q && (sort === 'popular' || sort === 'level') && (tab === 'all' || tab === 'builtin');
  const list = data ? (plain ? courseOrder(data.courses, feat.id, cleared(), sort === 'level') : data.courses) : null;
  const playFeat = () => {
    keep();
    navigate(`/course/${encodeURIComponent(feat.id)}`);
  };
  return (
    <div className="courses" data-testid="courses-page">
      {/* (a place of Play's layout, pages/PlayShell.tsx: its title and panel are the layout's; these on its title row) */}
      
      <Featured f={feat} c={data?.courses.find((c) => c.id === feat.id)} play={playFeat} withOthers={() => playOrAsk(() => playLine('gravity'), me)} />
      <div className="cp-bar-row">
        <div className="cp-tabs" role="tablist">
          {TABS.map((x) => <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} className={`cp-tab${tab === x.id ? ' on' : ''}`} data-testid={`courses-tab-${x.id}`} onClick={() => pick(x.id)}>{x.label()}</button>)}
        </div>
        <div className="cp-find">
          <input type="search" className="input" placeholder={t('home.courses.search')} aria-label={t('home.courses.search')} value={typed} data-testid="courses-search" onChange={(e) => (setTyped(e.target.value), setPage(1))} />
          { }
          <select className="input" aria-label={t('home.courses.levels')} value={level ?? ''} data-testid="courses-levels" onChange={(e) => pickLevel(e.target.value ? (Number(e.target.value) as CourseLevel) : null)}>
            <option value="">{t('home.courses.levelAll')}</option>
            {(offered ?? []).map((l) => <option key={l} value={l}>{t('home.courses.level', { l: levelKey(l) })}</option>)}
          </select>
          {tab !== 'new' && tab !== 'popular' && (
            <select className="input" aria-label={t('home.courses.sort')} value={sort} data-testid="courses-sort" onChange={(e) => (setSort(e.target.value as CourseSort), setPage(1))}>
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label()}</option>)}
            </select>
          )}
        </div>
      </div>
      {note && <p className="muted cp-note" data-testid="courses-note">{note}</p>}
      {err ? (
        <div className="panel cp-blank" data-testid="courses-error"><p>{t('home.courses.error')}</p><button type="button" className="btn" onClick={() => setTries((n) => n + 1)}>{t('home.courses.tryAgain')}</button></div>
      ) : tab === 'favs' && !me ? (
        <div className="panel cp-blank" data-testid="courses-empty"><p>{t('home.courses.favsGuest')}</p></div>
      ) : list && !list.length ? (
        <div className="panel cp-blank" data-testid="courses-empty">
          <p>{tab === 'todo' ? t('home.courses.emptyTodo') : t('home.courses.empty')}</p>
          {tab !== 'all' && <button type="button" className="btn" onClick={() => pick('all')}>{t('home.courses.all')}</button>}
          {level !== null && <button type="button" className="btn" data-testid="courses-empty-levels" onClick={() => pickLevel(null)}>{t('home.courses.levelAll')}</button>}
        </div>
      ) : (
        <div className="cp-grid" data-testid="courses-grid" aria-busy={!list}>
          {list ? list.map((c) => <Card key={c.id} c={c} here={here} open={open} />) : Array.from({ length: 12 }, (_, i) => <Skel key={i} />)}
        </div>
      )}
      <Pager info={info} onPage={(n) => (setPage(n), window.scrollTo(0, 0))} testId="courses-pager" />
      {sheet && <Sheet c={sheet} here={here} close={closeSheet} />}
    </div>
  );
}
