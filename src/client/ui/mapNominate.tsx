/* Nominate for rotation (server/mapNoms.ts, behind GROUP_NOM_ON): on the map page and the editor's publish panel, for
   the map's maker and editors. Shows how far the map is from each threshold (shared/mapNom.ts NOM), the button (off,
   with the reason, until it can be pressed), and the nomination's answer with the map editors' note. */
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { GROUP_NOM_ON } from '../../shared/groupNomLive';
import { NOM, nomShort, type NomState } from '../../shared/mapNom';
import './mapNominate.css';

function Meter({ label, have, need, pct }: { label: string; have: number; need: number; pct?: boolean }) {
  const ok = have >= need;
  const shown = pct ? `${Math.round(have * 100)}%` : `${have}/${need}`;
  return (
    <div className={`nom-m${ok ? ' ok' : ''}`}>
      <span className="nom-m-k">{label}</span>
      <b>{shown}</b>
      <i style={{ width: `${Math.min(100, Math.round((have / need) * 100))}%` }} />
      {pct && <span className="nom-m-need">needs {Math.round(need * 100)}%</span>}
    </div>
  );
}

export function NominateBox({ id, compact }: { id: string; compact?: boolean }) {
  const me = useMe();
  const [st, setSt] = useState<NomState | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!GROUP_NOM_ON || !me || !id.startsWith('u-')) return;
    let live = true;
    api<{ state: NomState }>(`/maps/${encodeURIComponent(id)}/nominate`).then((r) => live && setSt(r.state)).catch(() => {});
    return () => {
      live = false;
    };
  }, [id, me?.id]);
  if (!GROUP_NOM_ON || !st || !st.mine) return null;
  const last = st.last;
  /* in the rotation without a nomination of ours: the trials box says so already */
  if (st.inRotation && last?.status !== 'approved') return null;
  const send = async (withdraw: boolean) => {
    setBusy(true);
    setErr('');
    try {
      setSt((await api<{ state: NomState }>(`/maps/${encodeURIComponent(id)}/nominate`, { method: 'POST', body: withdraw ? { withdraw: true } : {} })).state);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  const p = st.progress;
  const shortWhy = `Not yet: ${nomShort(p).join(', ')}.`;
  const pending = last?.status === 'pending';
  const title = pending ? 'Nominated for rotation' : st.inRotation ? 'In the rotation' : last?.status === 'declined' && st.until ? 'Nomination declined' : 'Nominate for rotation';
  return (
    <div className={`nom panel${compact ? ' compact' : ''}${pending ? ' wait' : ''}`} data-testid="nominate">
      <div className="nom-head">
        <b>{title}</b>
        {!st.inRotation && (pending ? (
          <button className="btn sm ghost" disabled={busy} data-testid="nom-withdraw" onClick={() => void send(true)}>Withdraw</button>
        ) : (
          <button className="btn sm primary" disabled={busy || !!st.why} title={st.why || undefined} data-testid="nom-go" onClick={() => void send(false)}>Nominate</button>
        ))}
      </div>
      {st.inRotation ? (
        <span className="muted small">Public games play the version you nominated.{last?.note ? ` Note: ${last.note}` : ''}</span>
      ) : pending ? (
        <span className="muted small">Map editors look at nominations in turn. Later saves don’t change the version you nominated.</span>
      ) : (
        <>
          <div className="nom-meters">
            <Meter label="Plays" have={p.plays} need={NOM.minPlays} />
            <Meter label="Players" have={p.players} need={NOM.minPlayers} />
            <Meter label="Ratings" have={p.ratings} need={NOM.minRatings} />
            <Meter label="Liked" have={p.liked} need={NOM.minLiked} pct />
          </div>
          {last?.status === 'declined' && last.note && <span className="nom-note small">Map editors: {last.note}</span>}
          {/* (the meters say what's short: the same words only go on the button's tip) */}
          {st.why && st.why !== shortWhy && <span className="muted small" data-testid="nom-why">{st.why}</span>}
        </>
      )}
      {!st.inRotation && <span className="muted small nom-slots">Nominations waiting: {st.used} of {st.max}</span>}
      {err && <span className="err small" role="alert">{err}</span>}
    </div>
  );
}
