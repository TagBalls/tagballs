import { useEffect, useState, type ReactNode } from 'react';
import { navigate } from '../lib/router';
import { SpotSlot } from './spotSlot';
import './loadWait.css';

export const SLOW_MS = 8000;

/* true once `ms` have passed since `since` changed (or mount); false on the very render `since` changes */
export function useSlow(ms = SLOW_MS, since: unknown = 0) {
  const [slowFor, setSlowFor] = useState<{ v: unknown } | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSlowFor({ v: since }), ms);
    return () => clearTimeout(t);
  }, [ms, since]);
  return !!slowFor && Object.is(slowFor.v, since);
}

interface LoadWaitProps {
  /* the step now, a few words in sentence case */
  step: string;
  /* all the steps, to show dots for; `step` is one of them */
  steps?: string[];
  /* a hard failure: what went wrong (replaces the wait) */
  error?: string | null;
  /* the failure's heading (default "Couldn’t connect") */
  errorTitle?: string;
  /* where Back goes (default home); or a function */
  back?: string | (() => void);
  backLabel?: string;
  /* Retry (default: load the page again); null: no Retry */
  onRetry?: (() => void) | null;
  /* a failure's own next steps, in place of Retry and Back */
  errorActions?: ReactNode;
  /* under the step: a tip, a line of context */
  children?: ReactNode;
  variant?: 'full' | 'over' | 'inline';
  /* how long before "Still working" (ms) */
  slowMs?: number;
  className?: string;
}

export function LoadWait({ step, steps, error, errorTitle, back = '/', backLabel = 'Back', onRetry, errorActions, children, variant = 'inline', slowMs = SLOW_MS, className = '' }: LoadWaitProps) {
  const slow = useSlow(slowMs);
  const retry = onRetry === null ? null : (onRetry ?? (() => location.reload()));
  const goBack = () => (typeof back === 'function' ? back() : navigate(back));
  const at = steps ? Math.max(0, steps.indexOf(step)) : -1;
  const actions = (
    <div className="lw-actions">
      {retry && <button type="button" className="btn sm" data-testid="load-retry" onClick={retry}>Retry</button>}
      <button type="button" className="btn sm ghost" data-testid="load-back" onClick={goBack}>{backLabel}</button>
    </div>
  );
  if (error) {
    return (
      <div className={`load-wait lw-${variant} lw-err ${className}`} role="alert" data-testid="load-wait" data-state="error">
        <span className="lw-x" aria-hidden>!</span>
        <b className="lw-step">{errorTitle ?? 'Couldn’t connect'}</b>
        <p className="lw-msg">{error}</p>
        {errorActions ? <div className="lw-actions">{errorActions}</div> : actions}
      </div>
    );
  }
  return (
    <div className={`load-wait lw-${variant} ${className}`} role="status" aria-live="polite" data-testid="load-wait" data-state={slow ? 'slow' : 'wait'} data-step={step}>
      <span className="lw-orbit" aria-hidden>
        <i className="lw-ball lw-red" />
        <i className="lw-ball lw-blue" />
      </span>
      <b className="lw-step" key={step}>{step}</b>
      {steps && steps.length > 1 && (
        <ol className="lw-dots" aria-label={`Step ${at + 1} of ${steps.length}`}>
          {steps.map((s, i) => <li key={s} className={i < at ? 'done' : i === at ? 'on' : ''} title={s} />)}
        </ol>
      )}
      {children}
      {/* one of the site's features while you wait, after a second, in a box kept for it (ui/spotSlot.tsx) */}
      <SpotSlot where="wait" />
      {slow && (
        <div className="lw-slow" data-testid="load-slow">
          <span>Still working</span>
          {actions}
        </div>
      )}
    </div>
  );
}

/* the small ring for a busy button: <button><Spin />Setting up the room</button> */
export const Spin = ({ size = 14 }: { size?: number }) => <i className="lw-spin" style={{ width: size, height: size }} aria-hidden />;
