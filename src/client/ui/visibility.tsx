/* Map visibility in the UI (shared/mapVisibility.ts): a badge on your unlisted and private maps, the three-way picker
   used when publishing and on the map page, and the map page's control that saves a change. The server enforces it
   (src/server/mapVisibility.ts); this only shows and asks. */
import { useState } from 'react';
import { VISIBILITIES, VISIBILITY_INFO, type MapVisibility } from '../../shared/mapVisibility';
import { api } from '../lib/api';
import { IconEyeOff, IconGlobe, IconLock } from './icons';
import './visibility.css';

const ICON: Record<MapVisibility, (p: { size?: number }) => JSX.Element> = { public: IconGlobe, unlisted: IconEyeOff, private: IconLock };

/* "Private" with a lock, "Unlisted" with an eye-off; nothing for public maps */
export function VisibilityBadge({ v, short }: { v?: MapVisibility | string | null; short?: boolean }) {
  if (v !== 'private' && v !== 'unlisted') return null;
  const I = ICON[v];
  const { label, desc } = VISIBILITY_INFO[v];
  return (
    <span className={`pill gray vis-badge ${v}`} title={desc} aria-label={label}>
      <I size={12} />
      {!short && label}
    </span>
  );
}

/* three options with a line each; a radio group */
/* `locked`: options that can't be picked, with why (a shared map can't go private: server/mapPins.ts) */
export function VisibilityPicker({ value, onChange, disabled, name = 'visibility', locked }: { value: MapVisibility; onChange: (v: MapVisibility) => void; disabled?: boolean; name?: string; locked?: { opts: MapVisibility[]; why: string } }) {
  return (
    <div className="vis-pick" role="radiogroup" aria-label="Who can see it">
      {VISIBILITIES.map((v) => {
        const I = ICON[v];
        const on = v === value;
        const no = !on && !!locked?.opts.includes(v);
        return (
          <label key={v} className={`vis-opt${on ? ' on' : ''}${disabled || no ? ' off' : ''}`} title={no ? locked!.why : undefined}>
            <input type="radio" name={name} value={v} checked={on} disabled={disabled || no} onChange={() => onChange(v)} />
            <span className="vis-ico"><I size={17} /></span>
            <span className="vis-text">
              <b>{VISIBILITY_INFO[v].label}</b>
              <span className="muted small">{no ? locked!.why : VISIBILITY_INFO[v].desc}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

/* The map page: its maker (or an admin) changes who can see it; it saves on pick. */
export function MapVisibilityControl({ id, value, onChange, locked }: { id: string; value: MapVisibility; onChange: (v: MapVisibility) => void; locked?: { opts: MapVisibility[]; why: string } }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (v: MapVisibility) => {
    if (v === value || busy) return;
    setBusy(true);
    setErr('');
    try {
      onChange((await api<{ visibility: MapVisibility }>(`/maps/${encodeURIComponent(id)}/visibility`, { method: 'POST', body: { visibility: v } })).visibility);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <section className="vis-control panel">
      <h3>Who can see it</h3>
      <VisibilityPicker value={value} onChange={pick} disabled={busy} name={`vis-${id}`} locked={locked} />
      {err && <p className="err small">{err}</p>}
    </section>
  );
}
