import { useEffect, useState } from 'react';
import { QUEUE_LABEL, type Queue } from '../../shared/maps';
import { WEEKLY_ON } from '../../shared/weeklyRotationLive';
import { CAPTURE_LABEL, CAPTURE_LIVE } from '../../shared/captureLive';
import { api } from '../lib/api';
import { navigate } from '../lib/router';
import { IconPlay } from './icons';
import { MapCard, type CardMap } from './mapCard';
import './mapShelves.css';
import { relWhen } from '../lib/when';

/* what a card from the server may carry beyond the map (server/mapSearch.ts) */
type ShelfMap = CardMap;

/* a shelf's first row */
const SHELF_ROW = 4;

/* one shelf: a heading, its Play button, and one row of cards (All shows the rest) */
function Shelf({ id, title, sub, action, maps }: { id: string; title: string; sub?: React.ReactNode; action?: React.ReactNode; maps: ShelfMap[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? maps : maps.slice(0, SHELF_ROW);
  return (
    <section className={`panel shelf${maps.length <= 2 ? ' half' : ''}`} data-testid={`shelf-${id}`}>
      <div className="shelf-head">
        <h2>{title}</h2>
        {action}
        {sub && <p className="muted shelf-sub">{sub}</p>}
      </div>
      <ul className="mc-grid shelf-grid">
        {shown.map((m) => <MapCard key={m.id} m={m} rotation={false} keep />)}
      </ul>
      {maps.length > SHELF_ROW && (
        <button type="button" className="btn ghost sm shelf-more" aria-expanded={all} onClick={() => setAll(!all)} data-testid={`shelf-more-${id}`}>
          {all ? 'Fewer' : `All ${maps.length}`}
        </button>
      )}
    </section>
  );
}

export interface RotationView { queues: { queue: Queue; ids: string[] }[]; maps: Record<string, ShelfMap>; weekEnds: number }
let rotCache: { at: number; v: RotationView } | null = null;
let rotAsk: Promise<RotationView> | null = null;
/* the rotation, kept a minute and asked once at a time: the Maps page's Featured and Quick Play share one answer */
export const rotationNow = () => (rotCache && Date.now() - rotCache.at < 60_000 ? rotCache.v : null);
export function loadRotation(): Promise<RotationView> {
  return (rotAsk ??= api<RotationView>('/maps/rotation').then(
    (r) => {
      rotCache = { at: Date.now(), v: r };
      rotAsk = null;
      return r;
    },
    (e) => {
      rotAsk = null;
      throw e;
    },
  ));
}
/* Capture the flag is one mode (shared/captureLive.ts): its one-flag maps join its shelf */
export function rotationQueues(v: RotationView) {
  return CAPTURE_LIVE
    ? v.queues.filter((q) => q.queue !== 'nf').map((q) => (q.queue === 'ctf' ? { ...q, ids: [...new Set([...q.ids, ...(v.queues.find((x) => x.queue === 'nf')?.ids ?? [])])] } : q))
    : v.queues;
}
/* (OFM by its full name here: the Maps page is where a new player meets it, launch sweep SW-18) */
export const queueTitle = (q: Queue) => (CAPTURE_LIVE && q === 'ctf' ? CAPTURE_LABEL : q === 'ofm' ? 'Open Field Masters' : QUEUE_LABEL[q]);

/* the Play tab */
export function RotationShelves({ onWeek }: { onWeek?: () => void }) {
  const [v, setV] = useState<RotationView | null>(rotationNow);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    loadRotation()
      .then((r) => live && setV(r))
      .catch((e) => live && setErr((e as Error).message));
    return () => void (live = false);
  }, []);
  if (err && !v) return <div className="form-err">{err}</div>;
  if (!v) return <div className="shelves">{[0, 1].map((i) => <div key={i} className="skel" style={{ height: 260 }} />)}</div>;
  const queues = rotationQueues(v);
  const ends = v.weekEnds ? `${relWhen(v.weekEnds)}, ${new Date(v.weekEnds).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}` : '';
  return (
    <div className="shelves" data-testid="rotation-shelves">
      {queues.filter((q) => q.ids.length).map((q) => (
        <Shelf
          key={q.queue}
          id={q.queue}
          title={CAPTURE_LIVE && q.queue === 'ctf' ? CAPTURE_LABEL : QUEUE_LABEL[q.queue]}
          maps={q.ids.map((id) => v.maps[id]).filter(Boolean)}
          sub={q.queue === 'ctf' && WEEKLY_ON && ends ? (
            <>This week’s maps. New ones {ends}.{onWeek && <> <button type="button" className="linkish" onClick={onWeek} data-testid="shelf-week">Next week</button></>}</>
          ) : undefined}
          action={<button type="button" className="btn sm" onClick={() => navigate(`/play?mode=${q.queue}`)} data-testid={`play-${q.queue}`} aria-label={`Play ${CAPTURE_LIVE && q.queue === 'ctf' ? CAPTURE_LABEL : QUEUE_LABEL[q.queue]}`}><IconPlay size={14} />Play</button>}
        />
      ))}
    </div>
  );
}
