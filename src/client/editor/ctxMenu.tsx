/* The map's context menu: a right-click with the Pointer, or a long press on a touch screen, over a tile. Editor.tsx
   decides the rows (settings, eyedropper, copy, cut, turn, clear, paste, undo); this places them and closes. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* sub: a row that opens its own short list beside the menu (hovered or clicked), as Rows and columns does */
export interface CtxItem { id: string; label: string; keys?: string; icon?: React.ReactNode; run: () => void; disabled?: boolean; danger?: boolean; tip?: string; sub?: (CtxItem | 'sep')[] }

export function CtxMenu({ x, y, title, items, onClose }: { x: number; y: number; title?: string; items: (CtxItem | 'sep')[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  const [open, setOpen] = useState<{ id: string; top: number } | null>(null);
  /* kept on screen: flipped left or up when it would run off */
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setAt({ left: Math.max(8, x + r.width > innerWidth - 8 ? x - r.width : x), top: Math.max(8, y + r.height > innerHeight - 8 ? y - r.height : y) });
  }, [x, y]);
  useEffect(() => {
    /* (the long press that opened it lifts its finger after: only a new press closes it) */
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    const t = window.setTimeout(() => window.addEventListener('pointerdown', off, true), 0);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', onClose);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', off, true);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  /* (on the page itself, above the editor's layers) */
  return createPortal(
    <div ref={ref} className="tbe-ctx tbe-tips-scope" role="menu" aria-label={title ?? 'Tile menu'} style={at} data-testid="ctx-menu" onContextMenu={(e) => e.preventDefault()}>
      {title && <span className="tbe-ctx-head">{title}</span>}
      {items.map((it, i) =>
        it === 'sep' ? <hr key={`s${i}`} /> : it.sub ? (
          <button key={it.id} role="menuitem" aria-haspopup="menu" aria-expanded={open?.id === it.id} className={`tbe-fi tbe-ctx-more${open?.id === it.id ? ' on' : ''}`} disabled={it.disabled} data-ctx={it.id} data-tip={it.tip}
            onPointerEnter={(e) => setOpen({ id: it.id, top: e.currentTarget.offsetTop })} onClick={(e) => setOpen(open?.id === it.id ? null : { id: it.id, top: e.currentTarget.offsetTop })}>
            <span className="tbe-fi-ico">{it.icon}</span>
            <span className="tbe-fi-text"><b>{it.label}</b></span>
            <span className="tbe-ctx-arrow" aria-hidden>›</span>
          </button>
        ) : (
          <button key={it.id} role="menuitem" className={`tbe-fi${it.danger ? ' danger' : ''}`} disabled={it.disabled} data-ctx={it.id} data-tip={it.tip} onPointerEnter={() => setOpen(null)} onClick={() => { onClose(); it.run(); }}>
            <span className="tbe-fi-ico">{it.icon}</span>
            <span className="tbe-fi-text"><b>{it.label}</b></span>
            {it.keys && <kbd>{it.keys}</kbd>}
          </button>
        ),
      )}
      {(() => {
        const it = open && items.find((q): q is CtxItem => q !== 'sep' && q.id === open.id);
        if (!it || !it.sub) return null;
        /* (beside the menu: to its right, or its left near the screen's right edge) */
        const left = at.left + 236 * 2 + 8 > innerWidth;
        return (
          <div className={`tbe-ctx tbe-ctx-sub${left ? ' left' : ''}`} role="menu" aria-label={it.label} style={{ top: open!.top - 4 }} data-testid={`ctx-sub-${it.id}`}>
            {it.sub.map((q, i) =>
              q === 'sep' ? <hr key={`s${i}`} /> : (
                <button key={q.id} role="menuitem" className={`tbe-fi${q.danger ? ' danger' : ''}`} disabled={q.disabled} data-ctx={q.id} data-tip={q.tip} onClick={() => { onClose(); q.run(); }}>
                  <span className="tbe-fi-ico">{q.icon}</span>
                  <span className="tbe-fi-text"><b>{q.label}</b></span>
                  {q.keys && <kbd>{q.keys}</kbd>}
                </button>
              ),
            )}
          </div>
        );
      })()}
    </div>,
    document.body,
  );
}
