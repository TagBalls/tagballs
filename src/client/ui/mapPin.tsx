/* Rotation versions on a map's page (server/mapPins.ts, behind MAP_PIN_ON): which saved version public games play,
   a picker for the newer and older ones, the maker's "not in rotation yet" note, and map editors' Promote with how much
   changed. The page shows the rotation version first; picking another previews it and Play uses it. */
import { useMemo, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { mapDiff, mapDiffText, type MapPinInfo, type PinVersion } from '../../shared/mapPin';
import { api } from '../lib/api';
import './mapPin.css';
import { confirmUi } from './confirmUi';

const day = (t: number) => (t ? new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' }) : 'Before versions');

function label(v: PinVersion, pin: MapPinInfo) {
  if (v.pinned) return `Rotation version · ${day(v.at)}`;
  if (v.id > pin.version) return `Newer · ${day(v.at)}${v.by ? ` · ${v.by}` : ''}${v.latest ? ' · newest' : ''}`;
  return `Older · ${day(v.at)}${v.by ? ` · ${v.by}` : ''}`;
}

export function RotationTag() {
  return <span className="pill green" data-testid="rotation-tag" title="Public games play this version">Rotation version</span>;
}

/* `rotDef`: the pinned version's map (for the diff); `shown`: the version on the page; `maker`: the viewer made it;
   `staff`: may promote (map editors) */
export function VersionPicker({ id, pin, versions, shown, def, rotDef, maker, staff, onPick, onPromoted }: {
  id: string;
  pin: MapPinInfo;
  versions: PinVersion[];
  shown: number;
  def: MapDef;
  rotDef: MapDef | null;
  maker: boolean;
  staff: boolean;
  onPick: (version: number) => void;
  onPromoted: (pin: MapPinInfo) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const cur = versions.find((v) => v.id === shown);
  const isPinned = shown === pin.version;
  const diff = useMemo(() => (!isPinned && rotDef ? mapDiffText(mapDiff(rotDef, def)) : ''), [isPinned, rotDef, def]);
  const promote = async () => {
    if (!(await confirmUi(`Put this version in the rotation? Public games play it from their next map. ${diff}.`))) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ pin: { version: number; at: number; by: string } }>(`/maps/${encodeURIComponent(id)}/pin`, { method: 'POST', body: { version: shown } });
      const newest = versions.find((v) => v.latest)?.id;
      onPromoted({ ...r.pin, newer: newest !== undefined && newest !== r.pin.version });
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="pin-row" data-testid="version-picker">
      <label className="pin-pick">
        <span>Version</span>
        <select value={shown} onChange={(e) => onPick(Number(e.target.value))} aria-label="Version">
          {versions.map((v) => <option key={v.id} value={v.id}>{label(v, pin)}</option>)}
        </select>
      </label>
      {!isPinned && cur && (
        <p className="pin-note small" data-testid="pin-note">
          {cur.id > pin.version ? 'Newer version by the maker, not in rotation yet.' : 'Older version, not in rotation.'}
          {cur.note ? <span className="muted"> “{cur.note}”</span> : null}
        </p>
      )}
      {isPinned && maker && pin.newer && <p className="pin-note small" data-testid="pin-maker-note">Your newest version isn’t in rotation yet.</p>}
      {staff && !isPinned && (
        <div className="pin-promote">
          <button className="btn sm" disabled={busy} onClick={() => void promote()} data-testid="pin-promote">Promote to rotation</button>
          <span className="muted small" data-testid="pin-diff">{diff} from the rotation version</span>
        </div>
      )}
      {err && <p className="err small">{err}</p>}
    </div>
  );
}
