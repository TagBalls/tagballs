import { useEffect, useMemo, useState } from 'react';
import { ADV_LIMITS, adventureProblems, type AdventureDef } from '../../shared/adventure';
import type { CourseLevel } from '../../shared/courses';
import { t, useAdventureCopy } from '../../i18n/t/adventure';
import { useMe } from '../lib/me';
import { navigate } from '../lib/router';
import { Link } from '../ui/bits';
import { levelName } from '../ui/levelMark';
import { AdventureMap, type MapGraph } from '../game/adventureMap';
import { deleteAdventure, loadAdventure, loadCourses, publishAdventure, saveAdventure, unpublishAdventure, type AdvNode, type AdvView, type PickCourse, type PickList } from '../lib/adventureRun';
import './adventures.css';

type Info = { name: string; level?: number; stage?: string };
const EMPTY: AdventureDef = { hearts: ADV_LIMITS.hearts, start: -1, goal: -1, nodes: [], links: [] };

/* the version being edited: the draft, else the live one, else nothing yet */
function fromView(v: AdvView): { def: AdventureDef; info: Map<string, Info> } {
  const d = v.draft ?? (v.ver !== undefined && v.nodes ? { hearts: v.hearts!, start: v.start!, goal: v.goal!, links: v.links ?? [], nodes: v.nodes } : null);
  const info = new Map<string, Info>();
  if (!d) return { def: EMPTY, info };
  const nodes: AdventureDef['nodes'] = [];
  for (const x of d.nodes as AdvNode[]) {
    if (!x.map || x.v === undefined) continue;
    nodes.push({ n: x.n, map: x.map, v: x.v, row: x.row });
    info.set(x.map, { name: x.name ?? x.map, ...(typeof x.level === 'number' ? { level: x.level } : {}), stage: x.stage });
  }
  return { def: { hearts: d.hearts, start: d.start, goal: d.goal, nodes, links: d.links.map(([a, b]) => [a, b] as [number, number]) }, info };
}
const freeN = (def: AdventureDef) => {
  for (let n = 0; n <= ADV_LIMITS.maxNode; n++) if (!def.nodes.some((x) => x.n === n)) return n;
  return -1;
};

function Picker({ def, onAdd, onRows }: { def: AdventureDef; onAdd: (c: PickCourse) => void; onRows: (rows: PickCourse[]) => void }) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PickList | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let on = true;
    const tm = setTimeout(() => loadCourses(q.trim(), page).then((d) => on && (setData(d), setErr(false), onRows([...d.courses, ...d.builtins])), () => on && setErr(true)), q ? 250 : 0);
    return () => {
      on = false;
      clearTimeout(tm);
    };
  }, [q, page]); // eslint-disable-line react-hooks/exhaustive-deps
  const full = def.nodes.length >= ADV_LIMITS.maxCourses;
  const row = (c: PickCourse) => {
    const inIt = def.nodes.some((x) => x.map === c.map);
    const word = c.why === 'clear' ? t('adventure.clearFirst') : c.why === 'kind' ? t('adventure.cantTime') : typeof c.level === 'number' ? levelName(c.level as CourseLevel) : '';
    return (
      <li key={c.map} className="avn-pk-row">
        <span className="avn-pk-name">{c.name}</span>
        {word && <span className="avn-pk-word">{word}</span>}
        {c.v !== null && <button type="button" className="btn sm" data-testid={`adv-add-${c.map}`} disabled={inIt || full} onClick={() => onAdd(c)}>{inIt ? t('adventure.added') : t('adventure.add')}</button>}
      </li>
    );
  };
  return (
    <aside className="panel avn-ed-side" aria-label={t('adventure.courses')}>
      <input className="input" type="search" value={q} placeholder={t('adventure.search')} aria-label={t('adventure.search')} data-testid="adv-pick-q" maxLength={60} onChange={(e) => (setQ(e.target.value), setPage(1))} />
      {err ? <p className="muted">{t('adventure.error')}</p> : !data ? <p className="muted" aria-busy="true">&nbsp;</p> : (
        <>
          <h3>{t('adventure.yourCourses')}</h3>
          {data.courses.length ? <ul className="avn-pk" data-testid="adv-pick-own">{data.courses.map(row)}</ul> : <p className="muted">{t('adventure.noCourses')}</p>}
          {data.pages > 1 && (
            <div className="avn-pk-pages">
              <button type="button" className="btn ghost sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>‹</button>
              <span>{data.page} / {data.pages}</span>
              <button type="button" className="btn ghost sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>›</button>
            </div>
          )}
          <h3>{t('adventure.builtins')}</h3>
          <ul className="avn-pk" data-testid="adv-pick-builtin">{data.builtins.map(row)}</ul>
        </>
      )}
    </aside>
  );
}

export default function AdventureEdit({ id }: { id: string }) {
  useAdventureCopy();
  const me = useMe();
  const [view, setView] = useState<AdvView | null>(null);
  const [err, setErr] = useState<'none' | 'error' | null>(null);
  const [def, setDef] = useState<AdventureDef>(EMPTY);
  const [info, setInfo] = useState<Map<string, Info>>(new Map());
  const [saved, setSaved] = useState({ def: JSON.stringify(EMPTY), name: '', about: '' });
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [sel, setSel] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<{ text: string; bad?: boolean } | null>(null);
  const [sure, setSure] = useState(false);
  const [newest, setNewest] = useState<Map<string, number | string>>(new Map());
  const who = me === undefined ? -1 : me?.id ?? 0;

  const apply = (v: AdvView) => {
    const f = fromView(v);
    setView(v);
    setDef(f.def);
    setInfo((old) => new Map([...old, ...f.info]));
    setName(v.name);
    setAbout(v.about);
    setSaved({ def: JSON.stringify(f.def), name: v.name, about: v.about });
  };
  useEffect(() => {
    if (who <= 0) return;
    let on = true;
    loadAdventure(id).then((v) => on && (v.mine ? apply(v) : setErr('none')), (e: Error & { status?: number }) => on && setErr(e.status === 404 ? 'none' : 'error'));
    return () => void (on = false);
  }, [id, who]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (map: string) => info.get(map)?.name ?? map;
  const probs = useMemo(() => adventureProblems(def, (m) => info.get(m)?.name), [def, info]);
  const g = useMemo<MapGraph>(() => ({
    start: def.start, goal: def.goal, links: def.links,
    nodes: def.nodes.map((x) => {
      const i = info.get(x.map);
      /* (the saved stage only while the node still holds that course and version) */
      const savedNode = view && fromView(view).def.nodes.find((y) => y.n === x.n && y.map === x.map && y.v === x.v);
      return { n: x.n, row: x.row, name: i?.name ?? x.map, map: x.map, v: x.v, ...(typeof i?.level === 'number' ? { level: i.level as unknown as string } : {}), stage: savedNode && i?.stage ? i.stage : '' };
    }),
  }), [def, info, view]);

  if (who === 0) return <div className="page avn-page"><div className="panel avn-empty"><p>{t('adventure.signInMake')}</p></div></div>;
  if (err) {
    return (
      <div className="page avn-page">
        <div className="panel avn-empty" role="alert" data-testid="adv-error">
          <p>{err === 'none' ? t('adventure.notFound') : t('adventure.error')}</p>
          <Link to="/adventures" className="btn">{t('adventure.back')}</Link>
        </div>
      </div>
    );
  }
  if (!view) return <div className="page avn-page" aria-busy="true"><div className="avn-map-wait" /></div>;

  const defDirty = JSON.stringify(def) !== saved.def;
  const dirty = defDirty || name !== saved.name || about !== saved.about;
  const canSave = dirty && !busy && !(defDirty && probs.length);
  const set = (d: AdventureDef) => {
    setDef(d);
    setLine(null);
  };
  const add = (c: PickCourse) => {
    if (c.v === null || def.nodes.length >= ADV_LIMITS.maxCourses || def.nodes.some((x) => x.map === c.map)) return;
    const n = freeN(def);
    if (n < 0) return;
    setInfo((old) => new Map(old).set(c.map, { name: c.name, ...(typeof c.level === 'number' ? { level: c.level } : {}) }));
    const nodes = [...def.nodes, { n, map: c.map, v: c.v, row: 0 }];
    if (!def.nodes.length) return (set({ ...def, nodes, start: n }), setSel(n));
    /* (each new course the Goal, on a path from the Goal before it, or from the Start) */
    const from = def.nodes.some((x) => x.n === def.goal) ? def.goal : def.start;
    const links: [number, number][] = def.nodes.some((x) => x.n === from) ? [...def.links, [from, n]] : def.links;
    set({ ...def, nodes, links, goal: n });
    setSel(n);
  };
  const node = sel === null ? undefined : def.nodes.find((x) => x.n === sel);
  const toggle = (a: number, b: number) => {
    const has = def.links.some(([x, y]) => x === a && y === b);
    set({ ...def, links: has ? def.links.filter(([x, y]) => !(x === a && y === b)) : [...def.links, [a, b]] });
  };
  const remove = (n: number) => {
    set({ ...def, nodes: def.nodes.filter((x) => x.n !== n), links: def.links.filter(([a, b]) => a !== n && b !== n), start: def.start === n ? -1 : def.start, goal: def.goal === n ? -1 : def.goal });
    setSel(null);
  };
  const move = (n: number, by: number) => set({ ...def, nodes: def.nodes.map((x) => (x.n === n ? { ...x, row: Math.max(0, Math.min(ADV_LIMITS.maxRows - 1, x.row + by)) } : x)) });
  const run = async (f: () => Promise<AdvView | void>, ok?: string) => {
    setBusy(true);
    setLine(null);
    try {
      const v = await f();
      if (v) apply(v);
      if (ok) setLine({ text: ok });
    } catch (e) {
      setLine({ text: (e as Error).message || t('adventure.error'), bad: true });
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(() => saveAdventure(id, { ...(name !== saved.name ? { name } : {}), ...(about !== saved.about ? { about } : {}), ...(defDirty ? { def } : {}) }), t('adventure.saved'));
  /* (the test run starts from the map's Start, or goes on with Continue) */
  const test = () => navigate(`/adventure/${id}?test=1`);
  const publish = () => run(() => publishAdventure(id), t('adventure.published'));
  const unpublish = () => run(() => unpublishAdventure(id));
  const del = () => {
    if (!sure) return setSure(true);
    void run(async () => {
      await deleteAdventure(id);
      navigate('/adventures');
    });
  };
  const copy = () => {
    try {
      void navigator.clipboard.writeText(`${location.origin}/adventure/${id}`).then(() => setLine({ text: t('adventure.copied') }), () => {});
    } catch {
      /* (no clipboard here: the link is the page's own address without /edit) */
    }
  };
  /* "Use newest": a newer cleared version of a course in the map (from the picker's own rows) */
  const useNewest = (n: number, v: number | string) => set({ ...def, nodes: def.nodes.map((x) => (x.n === n ? { ...x, v } : x)) });

  const draft = view.draft;
  const live = view.state === 'live';
  const unpub = view.state === 'draft' && !!view.published;
  const meta = [
    view.state === 'down' ? t('adventure.stDown') : view.state === 'closed' ? t('adventure.stClosed') : live ? (`${t('adventure.stLive')} · ${t('adventure.linkOnly')}`) : unpub ? t('adventure.stUnpub') : t('adventure.stDraft'),
    t('adventure.facts', { n: def.nodes.length, h: def.hearts }),
    dirty ? t('adventure.unsaved') : draft && (live || unpub) ? t('adventure.draftWait') : '',
  ].filter(Boolean).join(' · ');
  const canTest = !!draft && !dirty && !busy && view.state !== 'down';
  const pubLabel = draft ? (draft.cleared ? t('adventure.publish') : t('adventure.clearFirst')) : unpub || (view.state === 'closed' && view.reopen) ? t('adventure.publish') : null;
  const canPub = !dirty && !busy && view.state !== 'down' && (draft ? draft.cleared : true);
  const exitsOf = (n: number) => def.links.filter(([a]) => a === n).map(([, b]) => b);
  return (
    <div className="page avn-page avn-edit" data-testid="adv-edit">
      <Link to="/adventures" className="avn-back">‹ {t('adventure.back')}</Link>
      <div className="avn-head">
        <div className="avn-title">
          <h1 data-testid="adv-name">{view.name}</h1>
          <p className="avn-meta" data-testid="adv-meta">{meta}</p>
        </div>
        <div className="avn-go">
          <button type="button" className="btn" data-testid="adv-test" disabled={!canTest} onClick={test}>{t('adventure.test')}</button>
          {pubLabel && <button type="button" className="btn primary" data-testid="adv-publish" disabled={!canPub} onClick={() => void publish()}>{pubLabel}</button>}
          {(live || view.state === 'closed') && <button type="button" className="btn ghost sm" data-testid="adv-copy" onClick={copy}>{t('adventure.copyLink')}</button>}
          {live && <Link to={`/adventure/${id}`} className="btn ghost sm">{t('adventure.open')}</Link>}
        </div>
      </div>
      {view.state === 'down' && view.why && <p className="avn-line" role="status">{view.why}</p>}
      <p className={`avn-line avn-ed-line${line?.bad || (!line && probs.length) ? ' bad' : ''}`} role="status" data-testid="adv-problem">
        {line ? line.text : probs.length ? <>{probs[0].text}{probs.length > 1 && <span className="muted"> · {t('adventure.more', { n: probs.length - 1 })}</span>}</> : ' '}
      </p>
      <div className="avn-ed">
        <div className="avn-ed-main">
          {def.nodes.length ? <AdventureMap g={g} run={null} edit sel={sel} onPick={(n) => setSel((s) => (s === n ? null : n))} /> : <div className="am avn-ed-none"><p className="muted">{t('adventure.addFirst')}</p></div>}
          {node && (
            <section className="panel avn-ed-node" data-testid="adv-node-panel">
              <div className="avn-ed-node-head">
                <h3>{nameOf(node.map)}</h3>
                <button type="button" className="btn sm" aria-pressed={def.start === node.n} data-testid="adv-make-start" onClick={() => set({ ...def, start: node.n, goal: def.goal === node.n ? -1 : def.goal })}>{t('adventure.start')}</button>
                <button type="button" className="btn sm" aria-pressed={def.goal === node.n} data-testid="adv-make-goal" onClick={() => set({ ...def, goal: node.n, start: def.start === node.n ? -1 : def.start })}>{t('adventure.goal')}</button>
                <button type="button" className="btn ghost sm" aria-label={t('adventure.up')} onClick={() => move(node.n, -1)}>↑</button>
                <button type="button" className="btn ghost sm" aria-label={t('adventure.down')} onClick={() => move(node.n, 1)}>↓</button>
                {newest.has(node.map) && newest.get(node.map) !== node.v && <button type="button" className="btn sm" onClick={() => useNewest(node.n, newest.get(node.map)!)}>{t('adventure.useNewest')}</button>}
                <button type="button" className="btn ghost sm" data-testid="adv-remove" onClick={() => remove(node.n)}>{t('adventure.remove')}</button>
              </div>
              {def.nodes.length > 1 && node.n !== def.goal && (
                <div className="avn-ed-exits" role="group" aria-label={t('adventure.exits')}>
                  <span className="muted">{t('adventure.exits')}</span>
                  {def.nodes.filter((x) => x.n !== node.n && x.n !== def.start).map((x) => (
                    <button key={x.n} type="button" className={`avn-tab${exitsOf(node.n).includes(x.n) ? ' on' : ''}`} aria-pressed={exitsOf(node.n).includes(x.n)} data-testid={`adv-exit-${x.n}`} onClick={() => toggle(node.n, x.n)}>{nameOf(x.map)}</button>
                  ))}
                </div>
              )}
            </section>
          )}
          <section className="panel avn-ed-form">
            <label>
              <span>{t('adventure.namePh')}</span>
              <input className="input" value={name} maxLength={ADV_LIMITS.nameMax} data-testid="adv-ed-name" onChange={(e) => (setName(e.target.value), setLine(null))} />
            </label>
            <label>
              <span>{t('adventure.about')}</span>
              <textarea className="input" value={about} rows={2} maxLength={ADV_LIMITS.aboutMax} data-testid="adv-ed-about" onChange={(e) => (setAbout(e.target.value), setLine(null))} />
            </label>
            <label className="avn-ed-hearts">
              <span>{t('adventure.heartsLabel')}</span>
              <input className="input" type="number" min={ADV_LIMITS.minHearts} max={ADV_LIMITS.maxHearts} value={def.hearts} data-testid="adv-ed-hearts" onChange={(e) => set({ ...def, hearts: Math.round(Number(e.target.value) || 0) })} />
            </label>
            <div className="avn-ed-btns">
              <button type="button" className="btn primary" data-testid="adv-save" disabled={!canSave} onClick={() => void save()}>{t('adventure.save')}</button>
              <span className="avn-ed-gap" />
              {(live || view.state === 'closed') && <button type="button" className="btn ghost sm" data-testid="adv-unpublish" disabled={busy} onClick={() => void unpublish()}>{t('adventure.unpublish')}</button>}
              <button type="button" className="btn ghost sm danger" data-testid="adv-delete" disabled={busy} onClick={del}>{sure ? t('adventure.deleteSure') : t('adventure.delete')}</button>
            </div>
          </section>
        </div>
        <Picker def={def} onAdd={add} onRows={(rows) => setNewest((m) => {
          const next = new Map(m);
          for (const c of rows) if (c.v !== null) next.set(c.map, c.v);
          return next;
        })} />
      </div>
    </div>
  );
}
