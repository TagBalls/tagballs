import { useEffect, useRef, useState, type ReactElement } from 'react';
import './twoStep.css';

/* how long the question waits */
const TWO_STEP_MS = 5000;

export function TwoStep({ ask, ok, cancel = 'Cancel', danger = true, menu, tight, skip, onOk, children }: {
  /* the question, e.g. "End the game?" */
  ask: string;
  /* the button that does it, e.g. "End" */
  ok: string;
  /* the button that goes back */
  cancel?: string;
  /* the do-it button in red (else the site's primary) */
  danger?: boolean;
  /* inside a role=menu list */
  menu?: boolean;
  /* small buttons, for a crowded row (the host's player row) */
  tight?: boolean;
  /* no question this time: the first press does it */
  skip?: boolean;
  onOk: () => void;
  /* the button, given what its press calls */
  children: (arm: (e?: { detail?: number }) => void) => ReactElement;
}) {
  const [armed, setArmed] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  /* pressed from the keyboard (a click with no pointer: detail 0): focus follows the question and comes back */
  const keys = useRef(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), TWO_STEP_MS);
    /* (capture, first: this Esc only takes the question back, it doesn't also close the menu round it) */
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      keys.current = true;
      setArmed(false);
    };
    const onDown = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      keys.current = false;
      setArmed(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    if (keys.current) box.current?.querySelector<HTMLButtonElement>('[data-two-step="no"]')?.focus();
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
      /* back to the button, if the question had the focus */
      if (keys.current) requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('button')?.focus());
    };
  }, [armed]);
  const arm = (e?: { detail?: number }) => {
    if (skip) return onOk();
    keys.current = e?.detail === 0;
    setArmed(true);
  };
  const role = menu ? 'menuitem' : undefined;
  return (
    <span className="two-step-box" ref={box}>
      {armed ? (
        <span className={`two-step${menu ? ' in-menu' : ''}${tight ? ' tight' : ''}`} role="group" aria-label={ask} data-testid="two-step">
          <span className="two-step-ask">{ask}</span>
          <button type="button" role={role} className={`btn sm ${danger ? 'danger' : 'primary'}`} data-two-step="ok" onClick={() => { keys.current = false; setArmed(false); onOk(); }}>{ok}</button>
          <button type="button" role={role} className="btn sm ghost" data-two-step="no" onClick={(e) => { keys.current = e.detail === 0; setArmed(false); }}>{cancel}</button>
        </span>
      ) : children(arm)}
    </span>
  );
}
