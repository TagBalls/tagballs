import { useEffect, useMemo, useState } from 'react';
import { fmtRunTime } from '../../shared/runs';
import { MAP_REPORT_REASONS, type MapReportReason } from '../../shared/mapReports';
import { t, useAdventureCopy } from '../../i18n/t/adventure';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { Link } from '../ui/bits';
import { prefetchRoomRs } from '../game/roomRsPrefetch';
import { AdventureMap, type MapGraph } from '../game/adventureMap';
import { endRun, fromServer, guestEnd, guestRun, guestStart, keptTry, loadAdventure, settleTry, startRun, takeTryNote, type AdvView, type PageRun, type TryNote } from '../lib/adventureRun';
import './adventures.css';

/* hearts as a row (up to 10), else a number */
export function Hearts({ n, max }: { n: number; max: number }) {
  const label = t('adventure.hearts', { n, max });
  if (max > 10) return <span className="avn-hearts" role="img" aria-label={label} data-testid="adv-hearts" data-n={n}><i className="avn-heart" />{n}/{max}</span>;
  return (
    <span className="avn-hearts" role="img" aria-label={label} data-testid="adv-hearts" data-n={n}>
      {Array.from({ length: max }, (_, i) => <i key={i} className={`avn-heart${i < n ? '' : ' gone'}`} />)}
    </span>
  );
}

const playUrl = (id: string, n: number, test = false) => `/adventure/${id}/play?n=${n}${test ? '&test=1' : ''}`;
/* the graph a page plays: the live version, or the draft for its maker's test run */
export function playGraph(v: AdvView, test: boolean) {
  if (test) return v.draft ? { ver: v.draft.ver, hearts: v.draft.hearts, start: v.draft.start, goal: v.draft.goal, nodes: v.draft.nodes, links: v.draft.links } : null;
  return v.ver !== undefined && v.nodes ? { ver: v.ver, hearts: v.hearts!, start: v.start!, goal: v.goal!, nodes: v.nodes, links: v.links ?? [] } : null;
}
const skinOf = (me: unknown) => ((me as { cosmetics?: { skin?: string } } | null)?.cosmetics?.skin);

function Report({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState<MapReportReason>(MAP_REPORT_REASONS[0][0]);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  if (sent) return <p className="muted avn-report" data-testid="adv-reported">{t('adventure.reported')}</p>;
  if (!open) return <button type="button" className="btn ghost sm avn-report" data-testid="adv-report" onClick={() => setOpen(true)}>{t('adventure.report')}</button>;
  const send = () => api(`/adventures/${encodeURIComponent(id)}/report`, { method: 'POST', body: { reason: why, note: '' } }).then(() => setSent(true), (e: Error) => setErr(e.message));
  return (
    <div className="avn-report avn-report-form">
      <select className="input" value={why} aria-label={t('adventure.report')} onChange={(e) => setWhy(e.target.value as MapReportReason)}>
        {MAP_REPORT_REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <button type="button" className="btn sm" onClick={() => void send()}>{t('adventure.report')}</button>
      {err && <span className="muted">{err}</span>}
    </div>
  );
}

export default function Adventure({ id }: { id: string }) {
  useAdventureCopy();
  const me = useMe();
  const [view, setView] = useState<AdvView | null>(null);
  const [err, setErr] = useState<'none' | 'error' | null>(null);
  const [run, setRun] = useState<PageRun | null>(null);
  const [note, setNote] = useState<TryNote | null>(() => takeTryNote(id));
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  /* a try left open by a page that went, while World settles it */
  const [settling, setSettling] = useState(false);
  const who = me === undefined ? -1 : me?.id ?? 0;
  const [test] = useState(() => new URLSearchParams(location.search).get('test') === '1');
  /* (the room's module, ahead of the first course: game/roomRsPrefetch.ts) */
  useEffect(() => prefetchRoomRs('plain'), []);
  useEffect(() => {
    if (who < 0) return;
    let on = true;
    setErr(null);
    loadAdventure(id).then(async (v) => {
      if (!on) return;
      setView(v);
      const pg = playGraph(v, test);
      if (test && (!v.mine || who === 0)) return setErr('none');
      if (!pg) return setRun(null);
      const g = pg;
      /* (the run just over: the answer of its last try, kept by the play page) */
      if (note?.run && note.run.state !== 'on') return setRun(note.run);
      if (who === 0) return setRun(guestRun(id, pg.ver, g));
      const mineRun = (x: AdvView) => (test ? x.you?.test ?? null : x.you?.run ?? null);
      let r = mineRun(v);
      if (keptTry(id) || r?.trying !== undefined) {
        setSettling(true);
        const got = await settleTry(id, r, () => loadAdventure(id).then(mineRun)).catch(() => ({ run: r, note: null }));
        if (!on) return;
        setSettling(false);
        r = got.run;
        if (got.note) setNote(got.note);
      }
      setRun(r && r.state === 'on' ? fromServer(r, g.hearts) : null);
    }, (e: Error & { status?: number }) => on && setErr(e.status === 404 ? 'none' : 'error'));
    return () => void (on = false);
  }, [id, who, again]); // eslint-disable-line react-hooks/exhaustive-deps
  const pg = useMemo(() => (view ? playGraph(view, test) : null), [view, test]);
  const g = useMemo<MapGraph | null>(() => (pg ? { start: pg.start, goal: pg.goal, nodes: pg.nodes, links: pg.links } : null), [pg]);
  if (err) {
    return (
      <div className="page avn-page">
        <div className="panel avn-empty" role="alert" data-testid="adv-error">
          <p>{err === 'none' ? t('adventure.notFound') : t('adventure.error')}</p>
          {err === 'error' ? <button type="button" className="btn" onClick={() => setAgain((n) => n + 1)}>{t('adventure.retry')}</button> : <Link to="/adventures" className="btn">{t('adventure.back')}</Link>}
        </div>
      </div>
    );
  }
  if (!view) return <div className="page avn-page" aria-busy="true"><div className="avn-map-wait" /></div>;
  const live = (test ? view.state !== 'down' && view.state !== 'gone' : view.state === 'live') && !!g && !!pg;
  const max = pg?.hearts ?? 0;
  const over = run && run.state !== 'on' ? run : null;
  const going = run && run.state === 'on' ? run : null;
  const choose = !!going && going.route.length > 0 && going.open.length > 1;
  const begin = async (fresh: boolean) => {
    if (!g || !pg || busy) return;
    setNote(null);
    if (who === 0) {
      const r = fresh || !going ? guestStart(id, pg.ver, { ...g, hearts: max }) : going;
      setRun(r);
      if (r.open.length === 1) navigate(playUrl(id, r.open[0]));
      return;
    }
    setBusy(true);
    try {
      if (fresh && going) await endRun(going.id).catch(() => null);
      const r = fresh || !going ? fromServer((await startRun(id, test)).run, max) : going;
      setRun(r);
      if (r.state === 'on' && r.open.length === 1) navigate(playUrl(id, r.open[0], test));
    } catch {
      setErr('error');
    } finally {
      setBusy(false);
    }
  };
  const pick = (n: number) => {
    if (!going) return void begin(false);
    if (going.open.includes(n)) navigate(playUrl(id, n, test));
  };
  const back = () => {
    setNote(null);
    if (who === 0) guestEnd(id);
    setRun(null);
  };
  const nameOf = (n: number) => view.nodes?.find((x) => x.n === n)?.name ?? t('adventure.course');
  const best = view.you?.best;
  return (
    <div className="page avn-page" data-testid="adv-page">
      {test ? <Link to={`/adventure/${id}/edit`} className="avn-back">‹ {t('adventure.toEditor')}</Link> : <Link to="/adventures" className="avn-back">‹ {t('adventure.back')}</Link>}
      <div className="avn-head">
        <div className="avn-title">
          <h1 data-testid="adv-name">{view.name}</h1>
          <p className="avn-meta" data-testid="adv-meta">{[test ? t('adventure.testRun') : '', !test && view.by ? t('adventure.by', { name: view.by }) : '', pg ? t('adventure.facts', { n: pg.nodes.length, h: max }) : '', !test && view.rate !== undefined ? t('adventure.rate', { p: view.rate }) : '', view.you?.cleared ? t('adventure.cleared') : ''].filter(Boolean).join(' · ')}</p>
        </div>
        {live && !over && (
          <div className="avn-go">
            {going && <Hearts n={going.hearts} max={going.max} />}
            {!choose && <button type="button" className="btn primary lg" data-testid={going ? 'adv-continue' : 'adv-start'} disabled={busy || settling} onClick={() => void begin(false)}>{going ? t('adventure.continue') : t('adventure.start')}</button>}
            {going && <button type="button" className="btn ghost sm" data-testid="adv-start-over" disabled={busy} onClick={() => void begin(true)}>{t('adventure.startOver')}</button>}
          </div>
        )}
        {view.mine && !test && <Link to={`/adventure/${id}/edit`} className="btn ghost sm" data-testid="adv-edit-link">{t('adventure.edit')}</Link>}
      </div>
      {view.state === 'closed' && !test && <p className="avn-line" role="status">{t('adventure.closed')}</p>}
      {note && !over && (
        <p className="avn-line" role="status" data-testid="adv-note">
          {note.cleared ? t('adventure.done', { name: nameOf(note.node) }) : t('adventure.left', { name: nameOf(note.node) })}
          {note.lost > 0 && <> · {t('adventure.lost', { n: note.lost })}</>}
          {note.back > 0 && <> · {t('adventure.gotBack')}</>}
          {note.cleared && note.lost === 0 && note.back === 0 && note.covered === false && (note.run?.hearts ?? max) < max && <> · {t('adventure.noBack')}</>}
        </p>
      )}
      {over && (
        <div className={`panel avn-end ${over.state}`} role="status" data-testid={over.state === 'won' ? 'adv-won' : 'adv-lost'}>
          <h2>{over.state === 'won' ? t('adventure.clearedIn', { t: fmtRunTime(over.ticks), h: over.hearts }) : over.state === 'lost' ? t('adventure.out') : t('adventure.over')}</h2>
          {over.state === 'won' && test && <p data-testid="adv-test-won">{t('adventure.testWon')}</p>}
          {over.state === 'won' && note?.held && !test && <p className="muted">{t('adventure.held')}</p>}
          <div className="avn-end-btns">
            <button type="button" className="btn primary" data-testid="adv-again" disabled={busy || !live} onClick={() => void begin(true)}>{t('adventure.again')}</button>
            {test ? <Link to={`/adventure/${id}/edit`} className="btn ghost" data-testid="adv-to-editor">{t('adventure.toEditor')}</Link> : <button type="button" className="btn ghost" data-testid="adv-end-back" onClick={back}>{t('adventure.backMap')}</button>}
          </div>
          {over.guest && <p className="muted avn-quiet" data-testid="adv-guest-line">{t('adventure.signIn')}</p>}
        </div>
      )}
      {settling && <p className="avn-line" role="status" data-testid="adv-settling">{t('adventure.checking')}</p>}
      {choose && <p className="avn-pick" role="status" data-testid="adv-pick">{t('adventure.pick')}</p>}
      {g && <AdventureMap g={g} run={run ? { route: run.route, open: run.open, on: run.state === 'on' } : null} onPick={live && !over && !settling ? pick : undefined} skin={skinOf(me)} />}
      {!over && who === 0 && going && <p className="muted avn-quiet" data-testid="adv-guest-line">{t('adventure.signIn')}</p>}
      <div className="avn-below">
        {best && !test && <p data-testid="adv-best">{t('adventure.yourBest', { t: fmtRunTime(best.ticks), h: best.hearts })}</p>}
        {!test && view.about && <p className="avn-about" data-testid="adv-about">{view.about}</p>}
        {who > 0 && !view.mine && <Report id={id} />}
      </div>
    </div>
  );
}
