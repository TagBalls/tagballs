import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IconChevron } from './icons';

const KEY = 'tb.hostDock';
type Kind = 'host' | 'staff';
function saved(kind: Kind): boolean | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')?.[kind];
    return typeof v === 'boolean' ? v : null;
  } catch {
    return null;
  }
}
function keep(kind: Kind, open: boolean) {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    localStorage.setItem(KEY, JSON.stringify({ ...(v && typeof v === 'object' ? v : {}), [kind]: open }));
  } catch {
    /* private window */
  }
}

export function HostDock({ kind, admin, children }: { kind: Kind; admin?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(() => saved(kind) ?? kind === 'host');
  /* (the top right's height, for the phone layout: the top-left rows start under it, game.css --hud-tr-h) */
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tr = ref.current?.closest<HTMLElement>('.hud-tr'), play = ref.current?.closest<HTMLElement>('.play');
    if (!tr || !play || typeof ResizeObserver === 'undefined') return;
    /* (the corner and this row; Auto's passing note under them doesn't count) */
    const set = () => {
      const top = tr.getBoundingClientRect().top;
      const b = Math.max(0, ...[...tr.children].filter((e) => !e.classList.contains('hud-auto-note')).map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0).map((r) => r.bottom - top));
      play.style.setProperty('--hud-tr-h', `${Math.round(b)}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(tr);
    return () => {
      ro.disconnect();
      play.style.removeProperty('--hud-tr-h');
    };
  }, []);
  const flip = (v: boolean) => {
    setOpen(v);
    keep(kind, v);
  };
  return (
    /* (a click leaves no focus on its buttons: a focused one wouldn't fade and Space would press it again) */
    <div ref={ref} className={`host-dock${open ? ' open' : ''}`} data-testid="host-dock" onMouseDown={(e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); }}>
      <div className="host-dock-items" hidden={!open}>{children}</div>
      {open ? (
        <button type="button" className="icon-btn host-dock-fold" data-testid="host-dock-fold" aria-expanded title="Hide host controls" aria-label="Hide host controls" onClick={() => flip(false)}>
          <IconChevron size={16} className="up" />
        </button>
      ) : (
        <button type="button" className="btn small ghost host-dock-fold host-dock-chip" data-testid="host-dock-fold" aria-expanded={false} title="Show host controls" onClick={() => flip(true)}>
          Host{admin && <span className="admin-tag">Admin</span>}
          <IconChevron size={14} />
        </button>
      )}
    </div>
  );
}
