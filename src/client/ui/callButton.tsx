import { useState, useSyncExternalStore } from 'react';
import { addToCall, startCall, useCall } from '../game/callStore';
import { useMe } from '../lib/me';
import { socialState, subscribeSocial } from '../lib/social';
import { IconPhone } from './icons';
import './callButton.css';

/* Call buttons are shown: signed in, not under 13 (no voice), calls on (SocialPoll.co: VOICE_CALLS off) */
export function useCallsShown(): boolean {
  const me = useMe();
  const off = useSyncExternalStore(subscribeSocial, () => !!socialState().poll?.co);
  return !!me && !me.kid && !off;
}

/* Call (or Add to call) for one friend */
export function CallButton({ name, label, className = 'btn sm ghost' }: { name: string; label?: string; className?: string }) {
  const c = useCall();
  const shown = useCallsShown();
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(false);
  const inIt = c.members.some((m) => m.name.toLowerCase() === name.toLowerCase());
  if (inIt || !shown) return null;
  const add = !!c.id;
  return (
    <>
      <button
        type="button"
        className={className}
        data-testid="call-start"
        aria-label={`${add ? 'Add to call' : 'Call'} ${label ?? name}`}
        disabled={sent}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setSent(true);
          void (add ? addToCall([name]) : startCall([name])).then((e) => {
            setSent(false);
            if (e) setErr(e);
          });
        }}
      >
        <IconPhone size={15} />
        <span className="call-btn-label">{add ? 'Add to call' : 'Call'}</span>
      </button>
      {err && <span className="form-err fr-err">{err}</span>}
    </>
  );
}
