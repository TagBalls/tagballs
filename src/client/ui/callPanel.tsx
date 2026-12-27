import { useState } from 'react';
import { answerCall, callTitle, callNames as names, leaveCall, useCall } from '../game/callStore';
import { useMe } from '../lib/me';
import { Clean } from '../lib/cleanText';
import { IconPhone } from './icons';
import './callPanel.css';

export function CallCard() {
  const c = useCall();
  const me = useMe();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!me) return null;
  const ring = c.rings[0];
  /* (your call while it rings or first connects; a reconnect shows in the call section, not here) */
  const own = c.id && (c.phase === 'calling' || (c.phase === 'connecting' && !c.members.some((m) => m.again)));
  const line = err || c.note;
  if (!ring && !own && !line) return null;
  const run = async (key: string, f: () => Promise<string | null | void>) => {
    setBusy(key);
    const e = await f();
    setBusy('');
    if (e) {
      setErr(e);
      setTimeout(() => setErr(''), 4000);
    }
  };
  const inCall = c.members.filter((m) => m.link !== 'self' && m.state === 'in').map((m) => m.name);
  return (
    <div className="call-card-host" aria-live="polite">
      {ring && (
        <div className="call-card ring" role="alertdialog" aria-label={`${ring.from} is calling`} data-testid="call-ring">
          <span className="call-ico ringing" aria-hidden><IconPhone size={18} /></span>
          <div className="call-text">
            <b><Clean name text={ring.from} /> is calling</b>
            {ring.with.length > 0 && <small>With {names(ring.with)}</small>}
            {c.id && inCall.length > 0 && <small data-testid="call-busy">Accept leaves your call with {names(inCall)}.</small>}
            {c.rings.length > 1 && <small>{c.rings.length - 1} more calling</small>}
          </div>
          <div className="call-acts">
            <button type="button" className="btn sm primary" data-testid="call-accept" disabled={!!busy} onClick={() => void run('a', () => answerCall(ring.id, true))}>Accept</button>
            <button type="button" className="btn sm ghost" data-testid="call-decline" disabled={!!busy} onClick={() => void run('d', () => answerCall(ring.id, false))}>Decline</button>
          </div>
        </div>
      )}
      {own && (
        <div className="call-card" role="status" data-testid="call-out" data-phase={c.phase}>
          <span className={`call-ico${c.phase === 'calling' ? ' ringing' : ''}`} aria-hidden><IconPhone size={18} /></span>
          <div className="call-text">
            <b><Clean text={callTitle(c)} /></b>
            {c.phase === 'connecting' && <small>{names(inCall)}</small>}
          </div>
          <div className="call-acts">
            <button type="button" className="btn sm ghost danger" data-testid="call-cancel" onClick={() => void leaveCall()}>{c.phase === 'calling' ? 'Cancel' : 'Leave'}</button>
          </div>
        </div>
      )}
      {line && !ring && !own && (
        <div className="call-card note" role="status" data-testid="call-note">
          <span className="call-ico off" aria-hidden><IconPhone size={16} /></span>
          <div className="call-text"><b>{line}</b></div>
        </div>
      )}
    </div>
  );
}
