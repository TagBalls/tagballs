import { useEffect, useRef, useState } from 'react';
import { DISCORD_URL } from '../lib/api';
import { openFeedback } from '../lib/feedback';
import './betaTag.css';

export function BetaTag({ what = 'This' }: { what?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <span className="beta-wrap" ref={ref}>
      <button type="button" className="beta-tag beta-btn" aria-expanded={open} data-tip={`${what} (beta). Click to join Discord or give feedback.`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((v) => !v); }}>Beta</button>
      {open && (
        <span className="beta-card" role="dialog" aria-label="Beta">
          <b>{what} (beta)</b>
          <span>Still being tuned. Tell us what works and what doesn’t.</span>
          <span className="beta-card-btns">
            <a className="btn primary beta-discord" data-testid="beta-discord" href={DISCORD_URL} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>Join Discord</a>
            <button type="button" className="btn sm ghost beta-feedback" data-testid="beta-feedback" onClick={() => { setOpen(false); void openFeedback(); }}>Give feedback</button>
          </span>
        </span>
      )}
    </span>
  );
}
