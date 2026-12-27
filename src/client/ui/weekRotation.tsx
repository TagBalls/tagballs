/* Weekly rotation (shared/weeklyRotation.ts, server/weeklyRotation.ts): the Maps page's This week tab (this week's capture
   the flag maps with pictures, next week's, and when every other map is back) and the small card on Home. Map editors
   take a map out or put one in for a week from the tab. */
import { useEffect, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { BUILTIN_BY_ID } from '../../shared/maps';
import type { WeekMap, WeekView } from '../../shared/weeklyRotation';
import { WEEKLY_ON } from '../../shared/weeklyRotationLive';
import { api } from '../lib/api';
import { withEditors } from '../../shared/mapCredit';
import { MapPreview } from './MapPreview';
import { Link } from './bits';
import { IconMap } from './icons';
import { PagedList } from './pager';
import { PER } from '../../shared/paging';
import './weekRotation.css';
import { fullWhen, relWhen } from '../lib/when';

/* map pictures: built-in maps here, published ones (their rotation version) from the server once a visit */
const defs = new Map<string, Promise<MapDef | null>>();
function loadDef(id: string): Promise<MapDef | null> {
  const have = BUILTIN_BY_ID[id];
  if (have) return Promise.resolve(have);
  let p = defs.get(id);
  if (!p) {
    p = api<{ map: MapDef }>(`/maps/${encodeURIComponent(id)}?v=rotation`).then((r) => r.map ?? null, () => null);
    defs.set(id, p);
  }
  return p;
}
function Art({ id, w, h }: { id: string; w: number; h: number }) {
  const [def, setDef] = useState<MapDef | null | undefined>(() => BUILTIN_BY_ID[id]);
  useEffect(() => {
    let dead = false;
    void loadDef(id).then((d) => !dead && setDef(d));
    return () => {
      dead = true;
    };
  }, [id]);
  return <span className="wr-art">{def ? <MapPreview def={def} maxW={w} maxH={h} /> : <IconMap size={22} />}</span>;
}

const when = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const day = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

let cache: { at: number; v: WeekView } | null = null;
function useWeek() {
  const [v, setV] = useState<WeekView | null>(() => (cache && Date.now() - cache.at < 60_000 ? cache.v : null));
  const [err, setErr] = useState('');
  const editor = undefined;
  useEffect(() => {
    if (!WEEKLY_ON) return;
    let live = true;
    /* everyone but map editors gets the public view, which the Worker shares from its cache (?pub=1); editors also
       get the pins */
    api<WeekView>('/rotation/week?pub=1')
      .then((r) => {
        cache = { at: Date.now(), v: r };
        if (live) setV(r);
      })
      .catch((e) => live && setErr((e as Error).message));
    return () => void (live = false);
  }, [undefined]);
  return { v, setV: (x: WeekView) => ((cache = { at: Date.now(), v: x }), setV(x)), err, setErr };
}

function Tags({ m }: { m: WeekMap }) {
  return m.added ? <span className="pill blue">New</span> : null;
}

/* the Maps page's This week tab */
export function WeekRotation() {
  const { v, setV, err, setErr } = useWeek();
  const staff = undefined;
  const [busy, setBusy] = useState('');
  if (!WEEKLY_ON) return null;
  if (err) return <div className="form-err">{err}</div>;
  if (!v) return <div className="skel" style={{ height: 320 }} />;
  const pin = async (week: 'now' | 'next', id: string, p: 'in' | 'out' | 'clear') => {
    setBusy(`${week}:${id}`);
    try {
      setV(await api<WeekView>('/rotation/week', { method: 'POST', body: { week, id, pin: p } }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const tools = (week: 'now' | 'next', m: WeekMap, inWeek: boolean) => {
    return null;
  };
  /* maps a map editor took out stay listed for them, so they can undo it */
  const outNow: string[] = [];
  return (
    <div className="wr" data-testid="week-rotation">
      <section className="panel wr-sec">
        <div className="wr-head">
          <div>
            <h2>This week</h2>
            <p className="muted">Public capture the flag maps. Every map in the rotation comes back on a schedule.</p>
          </div>
          <span className="wr-when" data-testid="wk-ends" title={fullWhen(v.ends)}>Next maps {relWhen(v.ends)}, {when(v.ends)}</span>
        </div>
        <ul className="wr-grid">
          {v.now.map((m) => (
            <li key={m.id} className="wr-card">
              <Link to={`/map/${encodeURIComponent(m.id)}`} className="wr-card-art" aria-label={`${m.name}: map page`}><Art id={m.id} w={260} h={130} /></Link>
              <div className="wr-card-body">
                <Link to={`/map/${encodeURIComponent(m.id)}`} className="wr-name">{m.name}</Link>
                {m.author && <span className="wr-by muted">by {[m.author, withEditors(m.editors)].filter(Boolean).join(' ')}</span>}
                <span className="wr-tags"><Tags m={m} />{tools('now', m, true)}</span>
              </div>
            </li>
          ))}
        </ul>
        {outNow.length > 0 && (
          <p className="wr-out muted small">
            Taken out this week: {outNow.map((id, i) => (
              <span key={id}>{i ? ', ' : ''}{BUILTIN_BY_ID[id]?.name ?? id} <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => void pin('now', id, 'clear')}>Undo</button></span>
            ))}
          </p>
        )}
      </section>
      {v.on && (
        <section className="panel wr-sec">
          <div className="wr-head">
            <h2>Next week</h2>
            <span className="wr-when">From {when(v.ends)}</span>
          </div>
          <ul className="wr-grid small">
            {v.next.map((m) => (
              <li key={m.id} className="wr-card">
                <Link to={`/map/${encodeURIComponent(m.id)}`} className="wr-card-art" aria-label={`${m.name}: map page`}><Art id={m.id} w={200} h={96} /></Link>
                <div className="wr-card-body">
                  <Link to={`/map/${encodeURIComponent(m.id)}`} className="wr-name">{m.name}</Link>
                  <span className="wr-tags"><Tags m={m} />{tools('next', m, true)}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {v.on && v.later.length > 0 && (
        <section className="panel wr-sec">
          <div className="wr-head">
            <h2>Later</h2>
            <span className="muted small">Every other map and when it’s back</span>
          </div>
          <ul className="wr-later">
            <PagedList items={v.later} per={PER.board} param="wpage" keyOf={(m) => m.id} label="Later pages" className="tight" testId="week-later-pager" render={(m) => (
              <li>
                <Link to={`/map/${encodeURIComponent(m.id)}`} className="wr-later-name">{m.name}</Link>
                <span className="wr-later-back">{m.back ? `Back ${day(m.back)}` : 'Not scheduled yet'}</span>
                {tools('now', m, false)}
              </li>
            )} />
          </ul>
        </section>
      )}
    </div>
  );
}

