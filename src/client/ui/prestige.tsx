/* Prestige (server/prestige.ts): the badge with its count beside a degree, and the card that offers it at 360°. The
   button has to be held for 2 seconds, then a dialog asks once more. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAX_DEGREE } from '../../shared/protocol';
import { api } from '../lib/api';
import { refreshMe } from '../lib/me';
import './prestige.css';

const HOLD_MS = 2000;

/* "✦2": shown after a degree */
export function PrestigeMark({ n, size = 'sm' }: { n?: number | null; size?: 'sm' | 'lg' }) {
  if (!n) return null;
  return <span className={`prestige-mark ${size}`} title={`Prestige ${n}: went round the full ${MAX_DEGREE}° ${n === 1 ? 'once' : `${n} times`}`} aria-label={`Prestige ${n}`}>✦{n}</span>;
}

/* A button you hold down for `ms`: a fill shows the progress, letting go early cancels. Space or Enter held works too. */
function HoldButton({ ms = HOLD_MS, onDone, disabled, children }: { ms?: number; onDone: () => void; disabled?: boolean; children: React.ReactNode }) {
  const [k, setK] = useState(0);
  const start = useRef(0);
  const raf = useRef(0);
  const stop = () => {
    cancelAnimationFrame(raf.current);
    start.current = 0;
    setK(0);
  };
  const begin = () => {
    if (disabled || start.current) return;
    start.current = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - start.current) / ms);
      setK(p);
      if (p >= 1) {
        stop();
        onDone();
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return (
    <button
      type="button"
      className={`btn hold-btn${k > 0 ? ' holding' : ''}`}
      disabled={disabled}
      style={{ ['--hold' as string]: `${k * 100}%` }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); begin(); }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); begin(); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stop(); }}
      onBlur={stop}
    >
      <span className="hold-fill" aria-hidden />
      <span className="hold-label">{k > 0 ? `Keep holding` : children}</span>
    </button>
  );
}

/* On your own profile: at 360° the offer, before it what it will be, after it the count. */
export function PrestigeCard({ level, prestige, onDone }: { level: number; prestige: number; onDone?: () => void }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ready = level >= MAX_DEGREE;
  if (!ready && !prestige) return null;
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      await api('/prestige', { method: 'POST', body: { confirm: true } });
      setAsk(false);
      await refreshMe();
      onDone?.();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <section className="panel prestige-card">
      <div className="prestige-head">
        <span className="prestige-medal" aria-hidden>✦</span>
        <div>
          <span className="eyebrow">Prestige</span>
          <h2>{ready ? 'Full circle' : `Prestige ${prestige}`}</h2>
        </div>
        {prestige > 0 && <PrestigeMark n={prestige} size="lg" />}
      </div>
      <p className="muted">
        {ready
          ? `Start again at 1°. You keep every flair, item and unlock, and get ✦${prestige + 1} next to your degree.`
          : `You went round ${prestige === 1 ? 'once' : `${prestige} times`}. Reach ${MAX_DEGREE}° again to go for ✦${prestige + 1}.`}
      </p>
      {ready && (
        <div className="prestige-act">
          <HoldButton onDone={() => setAsk(true)}>Hold to prestige</HoldButton>
          <span className="muted small">Hold 2 seconds</span>
        </div>
      )}
      {/* in a portal: panels make their own stacking, so a dialog inside one would sit under the next panel */}
      {ask && createPortal(
        <div className="store-modal" role="dialog" aria-modal="true" aria-label="Prestige" onClick={() => !busy && setAsk(false)}>
          <div className="panel store-confirm prestige-confirm" onClick={(e) => e.stopPropagation()}>
            <span className="prestige-medal big" aria-hidden>✦</span>
            <h3>Prestige to ✦{prestige + 1}?</h3>
            <p>Your degree goes back to 1°. Everything you own stays. This can’t be undone.</p>
            {err && <div className="form-err">{err}</div>}
            <div className="store-confirm-btns">
              <button className="btn ghost" disabled={busy} onClick={() => setAsk(false)} autoFocus>Cancel</button>
              <button className="btn primary" disabled={busy} onClick={go} data-testid="prestige-confirm">{busy ? 'Prestiging' : 'Prestige'}</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
