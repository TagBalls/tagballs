import { useState, type ReactNode } from 'react';
import './morePanel.css';

const key = (id: string) => `tb:more:${id}`;
function read(id: string) {
  try {
    return localStorage.getItem(key(id)) === '1';
  } catch {
    return false;
  }
}

export function MorePanel({ id, label, testid, children }: { id: string; label: string; testid?: string; children: ReactNode }) {
  const [open, setOpenState] = useState(() => read(id));
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      localStorage.setItem(key(id), v ? '1' : '0');
    } catch {
      /* kept for this visit */
    }
  };
  return (
    <section className={`more-panel${open ? ' open' : ''}`} data-testid={testid}>
      <button type="button" className="more-panel-btn" aria-expanded={open} data-testid={testid ? `${testid}-toggle` : undefined} onClick={() => setOpen(!open)}>
        <span>{label}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && <div className="more-panel-body">{children}</div>}
    </section>
  );
}
