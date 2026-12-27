import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { IconCheck, IconTrash } from '../ui/icons';
import { sizeText } from '../lib/sizeText';
import { Thumb } from '../ui/mapFiles';
import type { MapDef } from '../../shared/map';
import { draftHistory, type SnapMeta } from './draftHistory';
import './draftLinks.css';

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
const REASON: Record<SnapMeta['reason'], string> = { timer: 'Automatic', big: 'Before a big change', paste: 'Before a paste', restore: 'Before a restore', join: 'Before someone joined', point: 'Save point' };

export function useAutoSnap(o: { key: string | null; def: MapDef; by: string; peers: { id: number; name: string; role?: string }[]; owner: boolean }) {
  const prev = useRef<{ key: string | null; def: MapDef }>({ key: o.key, def: o.def });
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = { key: o.key, def: o.def };
    if (!o.key || p.key !== o.key || p.def === o.def) return;
    void draftHistory().changed(o.key, p.def, o.def, o.by)?.catch(() => {});
  }, [o.key, o.def]);
  useEffect(() => {
    seen.current = null;
  }, [o.key]);
  useEffect(() => {
    const ids = new Set(o.peers.map((p) => p.id));
    const had = seen.current;
    seen.current = ids;
    if (!had || !o.key || !o.owner) return;
    const fresh = o.peers.find((p) => !had.has(p.id) && p.role !== 'viewer');
    if (fresh) void draftHistory().snap(o.key, prev.current.def, { by: o.by, reason: 'join', note: `Before ${fresh.name} joined` }).catch(() => {});
  }, [o.peers]);
  /* a snapshot now (a paste, a restore) */
  return (reason: 'paste' | 'restore', def: MapDef = prev.current.def) => (o.key ? draftHistory().snap(o.key, def, { by: o.by, reason }).catch(() => null) : Promise.resolve(null));
}

interface Row { id: string; at: number; by: string; title: string; tag: string; thumb: string[]; open: () => Promise<MapDef | null>; del?: () => Promise<unknown>; lock?: string }
interface Version { id: number; by: string; at: number; note: string; thumb?: string[]; size?: number; current?: boolean; pinned?: boolean }

export function HistoryPanel(props: {
  /* this device's snapshots of this map */
  histKey: string;
  /* the account draft whose save points show (signed in), or null */
  doc: string | null;
  signedIn: boolean;
  canEdit: boolean;
  /* the draft is yours: its save points can be deleted */
  owner?: boolean;
  by: string;
  current(): MapDef;
  /* a save point on the account: makes sure there's a draft, then keeps a version (Editor savePoint); true, or why not */
  onSavePoint(note: string): Promise<true | string>;
  onRestore(map: MapDef): Promise<void>;
  onFork(map: MapDef, at: number): Promise<void>;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /* the save points' bytes against this map's limit (server/mapRoom.ts MAP_VERSIONS_BYTES) */
  const [saved, setSaved] = useState<{ used: number; max: number } | null>(null);
  const h = draftHistory();

  const load = async () => {
    const local = await h.list(props.histKey).catch(() => [] as SnapMeta[]);
    const out: Row[] = local.map((s) => ({ id: s.id, at: s.at, by: s.by, title: s.note || REASON[s.reason], tag: 'On this device', thumb: s.thumb, open: () => h.load(s.id) }));
    if (props.doc && props.signedIn) {
      const doc = props.doc;
      const got = await api<{ versions: Version[]; saved?: { used: number; max: number } }>(`/shares/${doc}/versions?thumbs=1`, { fresh: true }).catch(() => ({ versions: [] as Version[], saved: undefined }));
      setSaved(got.saved ?? null);
      for (const v of got.versions)
        out.push({
          id: `v${v.id}`, at: v.at, by: v.by, title: v.note || 'Save point', tag: `On your account${v.size ? ` · ${sizeText(v.size)}` : ''}`, thumb: v.thumb ?? [],
          open: () => api<{ map: MapDef }>(`/shares/${doc}/versions/${v.id}`).then((r) => r.map),
          ...(v.current ? { lock: 'Live' } : v.pinned ? { lock: 'In rotation' } : { del: () => api(`/shares/${doc}/versions/${v.id}`, { method: 'DELETE' }) }),
        });
    }
    setRows(out.sort((a, b) => b.at - a.at));
  };
  useEffect(() => {
    void load();
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [props.histKey, props.doc]);

  const savePoint = async () => {
    setBusy(true);
    setErr('');
    const n = note.trim();
    if (props.signedIn) {
      const ok = await props.onSavePoint(n);
      if (ok !== true) setErr(ok || 'Could not save. Try again.');
    } else await h.snap(props.histKey, props.current(), { by: props.by, reason: 'point', note: n }).catch(() => setErr('Could not save on this device.'));
    setNote('');
    await load();
    setBusy(false);
  };
  const remove = async (r: Row) => {
    setBusy(true);
    setErr('');
    try {
      await r.del!();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const act = async (r: Row, what: 'restore' | 'fork') => {
    setBusy(true);
    setErr('');
    try {
      const map = await r.open();
      if (!map) throw new Error('That snapshot is gone.');
      if (what === 'restore') await props.onRestore(map);
      else await props.onFork(map, r.at);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="dh-panel" data-testid="draft-history">
      <h2>Draft history</h2>
      <p className="muted small">
        {props.signedIn ? 'Snapshots every few minutes on this device. Save points go to your account.' : 'Snapshots and save points stay on this device.'}
        {props.owner && saved && saved.used > 0 && <span data-testid="dh-saved"> Save points use {sizeText(saved.used)} of {sizeText(saved.max)}.</span>}
      </p>
      {props.canEdit && (
        <form className="tbe-share-add" onSubmit={(e) => { e.preventDefault(); void savePoint(); }}>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note" aria-label="Save point note" maxLength={80} data-testid="dh-note" data-tip="Note: a few words to find this save point by later" />
          <button className="btn sm" disabled={busy} data-testid="dh-save" data-tip={props.signedIn ? 'Save point: keeps the map as it is now, on your account' : 'Save point: keeps the map as it is now, on this device'}><IconCheck size={14} />Save point</button>
        </form>
      )}
      {err && <p className="form-err">{err}</p>}
      {!rows ? (
        <div className="skel tbe-row-skel" />
      ) : rows.length === 0 ? (
        <p className="muted small">Nothing yet. Snapshots start once you edit.</p>
      ) : (
        <ul className="dh-list">
          {rows.slice(0, 60).map((r) => (
            <li key={r.id} data-testid="dh-row">
              <Thumb rows={r.thumb} />
              <span className="dh-who">
                <b>{r.title}</b>
                <small className="muted">{r.by} · {ago(r.at)} · {r.tag}</small>
              </span>
              <span className="dh-acts">
                {props.canEdit && <button className="btn sm" disabled={busy} onClick={() => void act(r, 'restore')} data-testid="dh-restore" data-tip="Restore: puts the map back to this copy. The map as it is now is kept first, so nothing is lost.">Restore</button>}
                <button className="btn sm ghost" disabled={busy} onClick={() => void act(r, 'fork')} data-testid="dh-fork" data-tip="Open as new draft: a separate draft from this copy; this one stays as it is">Open as new draft</button>
                {props.owner && r.del && <button className="btn sm ghost" disabled={busy} onClick={() => void remove(r)} aria-label="Delete save point" data-testid="dh-delete" data-tip="Delete this save point for good, to make room"><IconTrash size={14} /></button>}
                {props.owner && r.lock && <span className="pill green" title="Published maps keep the version that is live">{r.lock}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
