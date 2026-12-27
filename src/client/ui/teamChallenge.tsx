/* The scrim challenge form (ui/teams.tsx ChallengeForm loads it when shown): pick your team, theirs, the size, the
   mode, the map, the time and the cap limit. */
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { LISTED_MAPS, QUEUE_LABEL, queueOf } from '../../shared/maps';
import { isRemovedBuiltin } from '../../shared/removedMaps';
import { SCRIM_MODES, SCRIM_SIZES, TEAM_TAG_RE, type ScrimMode, type TeamView } from '../../shared/teams';

/* ---------- challenge ---------- */

const MINUTES = [4, 6, 8, 10, 12, 15];
const CAPS = [1, 3, 5, 0];

/* from: your captain teams (pick one when there are several); vs: the team being challenged, or typed in */
export function ChallengeForm({ from, vs, onDone }: { from: { tag: string; name: string; color: string }[]; vs?: string; onDone: (team?: TeamView) => void }) {
  const [as, setAs] = useState(from[0]?.tag ?? '');
  const [them, setThem] = useState(vs ?? '');
  const [size, setSize] = useState(4);
  const [mode, setMode] = useState<ScrimMode>('ctf');
  const [map, setMap] = useState('');
  const [minutes, setMinutes] = useState(8);
  const [caps, setCaps] = useState(3);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const maps = useMemo(
    () => LISTED_MAPS.filter((m) => queueOf(m) === mode && !isRemovedBuiltin(m.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })),
    [mode],
  );
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await api<{ team: TeamView }>(`/teams/${as}/challenge`, { method: 'POST', body: { vs: them, size, mode, map, minutes, caps } });
      onDone(r.team);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="tm-challenge" onSubmit={send}>
      <div className="tm-ch-grid">
        {from.length > 1 && (
          <label className="tm-field">
            <span>As</span>
            <select value={as} onChange={(e) => setAs(e.target.value)}>
              {from.map((t) => <option key={t.tag} value={t.tag}>{t.tag} · {t.name}</option>)}
            </select>
          </label>
        )}
        {!vs && (
          <label className="tm-field">
            <span>Team tag</span>
            <input value={them} maxLength={4} onChange={(e) => setThem(e.target.value.replace(/[^A-Za-z0-9]/g, ''))} placeholder="XYZ" />
          </label>
        )}
        <div className="tm-field">
          <span>Size</span>
          <div className="seg">
            {SCRIM_SIZES.map((n) => <button key={n} type="button" className={size === n ? 'on' : ''} onClick={() => setSize(n)}>{n}v{n}</button>)}
          </div>
        </div>
        <div className="tm-field">
          <span>Mode</span>
          <div className="seg">
            {SCRIM_MODES.map((m) => <button key={m} type="button" className={mode === m ? 'on' : ''} onClick={() => { setMode(m); setMap(''); }}>{QUEUE_LABEL[m]}</button>)}
          </div>
        </div>
        <label className="tm-field">
          <span>Map</span>
          <select value={map} onChange={(e) => setMap(e.target.value)}>
            <option value="">Any map</option>
            {maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="tm-field">
          <span>Time</span>
          <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {MINUTES.map((n) => <option key={n} value={n}>{n} min</option>)}
          </select>
        </label>
        <label className="tm-field">
          <span>Caps</span>
          <select value={caps} onChange={(e) => setCaps(Number(e.target.value))}>
            {CAPS.map((n) => <option key={n} value={n}>{n ? `First to ${n}` : 'No cap limit'}</option>)}
          </select>
        </label>
      </div>
      {err && <p className="form-err">{err}</p>}
      <div className="tm-make-actions">
        <button className="btn sm primary" disabled={busy || !as || !TEAM_TAG_RE.test(them)}>Challenge</button>
        <button type="button" className="btn sm ghost" onClick={() => onDone()}>Cancel</button>
      </div>
    </form>
  );
}

