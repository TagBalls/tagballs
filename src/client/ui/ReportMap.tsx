import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAP_REPORT_NOTE_MAX, MAP_REPORT_REASONS, type MapReportReason } from '../../shared/mapReports';
import { api } from '../lib/api';
import { imgUrl } from '../../shared/mapImages';
import { useMe } from '../lib/me';
import { Link } from './bits';
import { IconFlag } from './icons';
import './mapReports.css';

interface Mine { reason: MapReportReason; note: string; at: number }

export function ReportMapButton({ mapId, mapName, inGame, badge, className = 'btn' }: { mapId: string; mapName: string; inGame?: boolean; badge?: boolean; className?: string }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<Mine | null>(null);
  const [count, setCount] = useState(0);
  const [images, setImages] = useState<string[]>([]);
  useEffect(() => {
    setMine(null);
    setCount(0);
    setImages([]);
    /* editor test maps can't be reported */
    if (!mapId || mapId.startsWith('test-')) return;
    let live = true;
    api<{ mine: Mine | null; open?: number; images?: string[] }>(`/maps/${encodeURIComponent(mapId)}/report`)
      .then((r) => {
        if (!live) return;
        setMine(me ? r.mine : null);
        setCount(r.open ?? 0);
        setImages(r.images ?? []);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [mapId, me?.id]);
  if (!mapId || mapId.startsWith('test-')) return null;
  return (
    <>
      <button type="button" className={`${className} mr-btn${mine ? ' mr-done' : ''}`} onClick={() => setOpen(true)} title={mine ? 'You reported this map' : 'Report or suggest'}>
        <IconFlag size={15} />{mine ? 'Reported' : inGame ? 'Report map' : 'Report'}
      </button>
      {images.length > 0 && <ReportPhotos mapId={mapId} images={images} className={className} />}
      
      {open && (
        <ReportDialog
          mapId={mapId}
          mapName={mapName}
          mine={mine}
          signedIn={!!me}
          inGame={inGame}
          onClose={() => setOpen(false)}
          onSent={(m, n) => {
            setMine(m);
            if (n !== undefined) setCount(n);
          }}
        />
      )}
    </>
  );
}

/* Report photo: one click with one photo; with several, pick the one */
function ReportPhotos({ mapId, images, className }: { mapId: string; images: string[]; className: string }) {
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [pick, setPick] = useState(false);
  const [err, setErr] = useState('');
  const send = async (id: string) => {
    setErr('');
    try {
      await api(`/map-images/${id}/report`, { method: 'POST', body: { mapId } });
      setSent((s) => new Set(s).add(id));
      setPick(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const all = images.every((id) => sent.has(id));
  return (
    <span className="mr-photos">
      <button type="button" className={`${className} mr-btn${all ? ' mr-done' : ''}`} disabled={all} data-testid="report-photo" title="Report a photo on this map" onClick={() => (images.length === 1 ? void send(images[0]) : setPick(!pick))}>
        <IconFlag size={15} />{all ? 'Photo reported' : 'Report photo'}
      </button>
      {pick && (
        <span className="mr-photo-pick" role="menu" aria-label="Which photo">
          {images.map((id) => (
            <button key={id} type="button" role="menuitem" disabled={sent.has(id)} title={sent.has(id) ? 'Reported' : 'Report this photo'} onClick={() => void send(id)}>
              <img src={imgUrl(id)} alt="" loading="lazy" />
            </button>
          ))}
        </span>
      )}
      {err && <span className="form-err small">{err}</span>}
    </span>
  );
}

function ReportDialog({ mapId, mapName, mine, signedIn, inGame, onClose, onSent }: {
  mapId: string;
  mapName: string;
  mine: Mine | null;
  signedIn: boolean;
  inGame?: boolean;
  onClose: () => void;
  onSent: (m: Mine, open?: number) => void;
}) {
  const [reason, setReason] = useState<MapReportReason | null>(mine?.reason ?? null);
  const [note, setNote] = useState(mine?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('button, textarea')?.focus();
  }, [done]);
  const send = async () => {
    if (!reason) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ mine: Mine; open?: number }>(`/maps/${encodeURIComponent(mapId)}/report`, { method: 'POST', body: { reason, note } });
      onSent(r.mine, r.open);
      setDone(true);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return createPortal(
    /* keys stay in the dialog: Esc closes it, not the game menu, and typing doesn't steer the ball */
    <div
      className="mr-back"
      onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' && !busy) onClose();
      }}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <div className="panel mr-box" role="dialog" aria-modal="true" aria-label={`Report ${mapName}`} ref={box}>
        {!signedIn ? (
          <>
            <h3>Report {mapName}</h3>
            <p className="muted">Sign in to report maps.</p>
            <div className="mr-btns">
              <button className="btn" onClick={onClose}>Close</button>
              {!inGame && <Link to="/account" className="btn primary">Sign in</Link>}
            </div>
          </>
        ) : done ? (
          <>
            <h3>Thanks</h3>
            <p className="muted">Admins will take a look at {mapName}.</p>
            <div className="mr-btns"><button className="btn primary" onClick={onClose}>Done</button></div>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <h3>Report or suggest</h3>
            <p className="muted mr-map">{mapName}</p>
            <div className="mr-reasons" role="radiogroup" aria-label="Reason">
              {MAP_REPORT_REASONS.map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={reason === id} className={`mr-reason${reason === id ? ' on' : ''}`} onClick={() => setReason(id)}>
                  {label}
                </button>
              ))}
            </div>
            <textarea value={note} maxLength={MAP_REPORT_NOTE_MAX} rows={3} placeholder="Note (optional)" aria-label="Note" onChange={(e) => setNote(e.target.value)} />
            {note.length > MAP_REPORT_NOTE_MAX - 60 && <span className="muted small mr-left">{MAP_REPORT_NOTE_MAX - note.length} left</span>}
            {err && <p className="form-err">{err}</p>}
            <div className="mr-btns">
              <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
              <button className="btn primary" disabled={busy || !reason}>{mine ? 'Update' : 'Send'}</button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}

