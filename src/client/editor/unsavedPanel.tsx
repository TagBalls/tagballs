import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { sizeText } from '../lib/sizeText';
import { IconTrash } from '../ui/icons';
import { confirmUi } from '../ui/confirmUi';
import type { MapDef } from '../../shared/map';
import './draftLinks.css';

export interface LocalCopy { at: number; map: MapDef }
interface Kept { id: number; by: string[]; at: number; until: number; size: number }

const when = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (t: number) => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });

export function UnsavedPanel(p: {
  doc: string;
  owner: boolean;
  local: LocalCopy | null;
  canOpen: boolean;
  onOpen(map: MapDef, copy: number | null): void;
  onDownload(map: MapDef): void;
  onDropLocal(): void;
  onEmpty(): void;
}) {
  const [list, setList] = useState<Kept[] | null>(p.owner ? null : []);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const load = () =>
    api<{ pending: Kept[] }>(`/drafts/${p.doc}/pending`, { fresh: true })
      .then((r) => setList(r.pending))
      .catch((e) => {
        setList([]);
        setErr((e as Error).message);
      });
  useEffect(() => {
    if (p.owner) void load();
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [p.doc, p.owner]);
  useEffect(() => {
    if (list && !list.length && !p.local && !err) p.onEmpty();
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [list, p.local, err]);
  const mapOf = (id: number) => api<{ pending: { map: MapDef } }>(`/drafts/${p.doc}/pending/${id}`, { fresh: true }).then((r) => r.pending.map);
  const run = async (id: number, fn: () => Promise<void>) => {
    setBusy(id);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };
  const del = (c: Kept) =>
    run(c.id, async () => {
      if (!(await confirmUi(`Delete the copy from ${when(c.at)} for good?`, { ok: 'Delete', danger: true }))) return;
      await api(`/drafts/${p.doc}/pending/${c.id}`, { method: 'DELETE' });
      await load();
    });
  const dropLocal = async () => {
    if (await confirmUi('Delete the copy on this device for good?', { ok: 'Delete', danger: true })) p.onDropLocal();
  };
  return (
    <div className="dh-panel" data-testid="unsaved-copies">
      <h2>Unsaved copies</h2>
      <p className="muted small">These were not saved to the draft: out of room for maps.</p>
      {!list ? (
        <div className="skel tbe-row-skel" />
      ) : (
        <ul className="dh-list">
          {list.map((c) => (
            <li key={c.id} data-testid="unsaved-kept">
              <span className="dh-who">
                <b>{c.by.length ? c.by.join(', ') : 'A live session'}</b>
                <small className="muted">{when(c.at)} · {sizeText(c.size)} · kept until {day(c.until)}</small>
              </span>
              <span className="dh-acts">
                {p.canOpen && <button className="btn sm" disabled={busy !== null} onClick={() => void run(c.id, async () => p.onOpen(await mapOf(c.id), c.id))} data-testid="unsaved-open">Open</button>}
                <button className="btn sm ghost" disabled={busy !== null} onClick={() => void run(c.id, async () => p.onDownload(await mapOf(c.id)))} data-testid="unsaved-download">Download</button>
                <button className="btn sm ghost" disabled={busy !== null} onClick={() => void del(c)} aria-label="Delete copy" data-testid="unsaved-delete"><IconTrash size={14} />Delete</button>
              </span>
            </li>
          ))}
          {p.local && (
            <li data-testid="unsaved-local">
              <span className="dh-who">
                <b>Your copy on this device</b>
                <small className="muted">{when(p.local.at)}</small>
              </span>
              <span className="dh-acts">
                {p.canOpen && <button className="btn sm" onClick={() => p.onOpen(p.local!.map, null)} data-testid="unsaved-local-open">Open</button>}
                <button className="btn sm ghost" onClick={() => p.onDownload(p.local!.map)} data-testid="unsaved-local-download">Download</button>
                <button className="btn sm ghost" onClick={() => void dropLocal()} aria-label="Delete copy" data-testid="unsaved-local-delete"><IconTrash size={14} />Delete</button>
              </span>
            </li>
          )}
        </ul>
      )}
      {err && <p className="form-err">{err}</p>}
    </div>
  );
}
