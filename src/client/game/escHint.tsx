import { useEffect, useState } from 'react';
import './view3d/camWidget.css';

const ESC_HINT_MS = 3000;
const KEY = 'tb:escHint';
const subs = new Set<() => void>();

/* the cursor was just hidden: the hint, once a session (sessionStorage; every time where storage is off) */
export function cursorHidden() {
  try {
    if (sessionStorage.getItem(KEY)) return;
    sessionStorage.setItem(KEY, '1');
  } catch {
    /* storage off: shown each time */
  }
  for (const f of subs) f();
}

export function EscHint() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let t = 0;
    const show = () => {
      setOn(true);
      clearTimeout(t);
      t = window.setTimeout(() => setOn(false), ESC_HINT_MS);
    };
    const onLock = () => {
      if (document.pointerLockElement) cursorHidden();
    };
    subs.add(show);
    document.addEventListener('pointerlockchange', onLock);
    return () => {
      subs.delete(show);
      document.removeEventListener('pointerlockchange', onLock);
      clearTimeout(t);
    };
  }, []);
  return (
    <div className={`esc-hint${on ? '' : ' off'}`} aria-hidden={!on} data-testid="esc-hint">
      <div className="esc-box" role="status"><kbd>Esc</kbd> shows your cursor</div>
    </div>
  );
}
