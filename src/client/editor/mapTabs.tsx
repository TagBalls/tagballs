/* The editor's map tabs (several maps at once, editor/docs.ts): one per open map in this browser tab, an unsaved dot,
   close, Open in new window, and + for a new map, My maps or a map kept on this device. Pages/Editor.tsx keeps each
   tab's map, history and view; this only draws the strip. */
import { useEffect, useRef, useState } from 'react';
import type { DocRow } from './docs';
import './mapTabs.css';

interface MapTab { tid: string; name: string; dirty: boolean; locked?: boolean; kind?: 'view' | 'admin' | 'live' }

const IX = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M3 3l6 6M9 3 3 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
);
const IWin = () => (
  <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M8 2h4v4M12 2 7 7" /><path d="M10.5 8.5v3a.5.5 0 0 1-.5.5H2.5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5h3" />
  </svg>
);
const IPlus = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
);
const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

export function MapTabs(p: {
  tabs: MapTab[];
  active: string;
  recent: () => DocRow[];
  onSwitch: (tid: string) => void;
  onClose: (tid: string) => void;
  onWindow: (tid: string) => void;
  onNew: () => void;
  /* the + itself: a map at once from your default (editor/newDefault.ts) */
  onQuick: () => void;
  /* the default in a few words, for the +'s tip */
  quickWords?: string;
  onMine: () => void;
  onRecent: (k: string) => void;
}) {
  const [plus, setPlusAt] = useState<{ x: number; y: number } | null>(null);
  const setPlus = (v: false) => setPlusAt(v || null);
  const [menu, setMenu] = useState<{ tid: string; x: number; y: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!plus && !menu) return;
    const off = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.tbt-pop')) { setPlus(false); setMenu(null); }
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPlus(false); setMenu(null); } };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', off, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [plus, menu]);
  /* the shown tab stays in view */
  useEffect(() => {
    stripRef.current?.querySelector<HTMLElement>('.tbt-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [p.active, p.tabs.length]);
  const recent = plus ? p.recent().slice(0, 8) : [];
  return (
    <div className="tbt" ref={boxRef} data-testid="map-tabs">
      <div className="tbt-strip" ref={stripRef} role="tablist" aria-label="Open maps">
        {p.tabs.map((t) => (
          <div
            key={t.tid}
            className={`tbt-tab${t.tid === p.active ? ' on' : ''}${t.locked ? ' locked' : ''}`}
            role="tab"
            aria-selected={t.tid === p.active}
            data-tid={t.tid}
            data-tip={`${t.name || 'Untitled'}${t.locked ? ': open in another tab' : t.dirty ? ': not saved yet' : ''}. Right-click for more; middle-click closes it.`}
            onPointerDown={(e) => { if (e.button === 1) { e.preventDefault(); p.onClose(t.tid); } }}
            onClick={() => t.tid !== p.active && p.onSwitch(t.tid)}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ tid: t.tid, x: e.clientX, y: e.clientY }); setPlus(false); }}
          >
            {t.kind === 'view' ? <span className="tbt-kind">View</span> : t.kind === 'admin' ? <span className="tbt-kind">Admin</span> : t.kind === 'live' ? <span className="tbt-kind live">Live</span> : null}
            <span className="tbt-name">{t.name || 'Untitled'}</span>
            {t.dirty && <i className="tbt-dot" aria-label="Not saved yet" data-testid="tab-dirty" />}
            <button className="tbt-x tbt-win" aria-label={`Open ${t.name} in a new window`} data-tip="Open in new window: moves this map to a browser window of its own" onClick={(e) => { e.stopPropagation(); p.onWindow(t.tid); }}><IWin /></button>
            <button className="tbt-x" aria-label={`Close ${t.name}`} data-tip="Close tab: closes this map in the editor" onClick={(e) => { e.stopPropagation(); p.onClose(t.tid); }}><IX /></button>
          </div>
        ))}
        <div className="tbt-plus-box">
          {/* + makes a map at once from your default; the caret beside it: New map…, My maps and maps on this device */}
          <button className="tbt-plus" aria-label="New map" data-tip={`New map: a new tab with your default map${p.quickWords ? ` (${p.quickWords})` : ''}. Change the default in File › New map…`} data-testid="tab-quick" onClick={() => { setPlus(false); setMenu(null); p.onQuick(); }}><IPlus /></button>
          <button className={`tbt-plus tbt-caret${plus ? ' on' : ''}`} aria-label="Open another map" data-tip="Open another map in a new tab: New map… to pick one, one of yours, or one on this device" data-testid="tab-plus" aria-haspopup="menu" aria-expanded={!!plus} onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setPlusAt(plus ? null : { x: Math.max(8, Math.min(b.left, innerWidth - 330)), y: b.bottom + 4 }); setMenu(null); }}><ICaret /></button>
          {plus && (
            <div className="nav-menu tbt-pop tbt-plus-menu" role="menu" style={{ left: plus.x, top: plus.y }}>
              <button role="menuitem" data-testid="tab-new" data-tip="New map…: pick a blank map, a template (yours too) or an import, and set your default" onClick={() => { setPlus(false); p.onNew(); }}><IPlus /><span>New map…</span></button>
              <button role="menuitem" data-testid="tab-mine" data-tip="My maps: open one of your drafts or published maps" onClick={() => { setPlus(false); p.onMine(); }}><span className="tbt-mi-gap" /><span>My maps…</span></button>
              {recent.length > 0 && <span className="tbt-head">On this device</span>}
              {recent.map((r) => (
                <button key={r.k} role="menuitem" className="tbt-recent" data-k={r.k} data-tip="Opens this map, kept on this device, in a new tab" onClick={() => { setPlus(false); p.onRecent(r.k); }}>
                  <span className="tbt-mi-gap" />
                  <span className="tbt-rname">{r.name || 'Untitled'}</span>
                  <small>{r.w}×{r.h} · {ago(r.at)}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {menu && (
        <div className="nav-menu tbt-pop tbt-ctx" role="menu" style={{ left: Math.min(menu.x, innerWidth - 220), top: menu.y + 4 }}>
          <button role="menuitem" data-tip="Open in new window: moves this map to a browser window of its own" onClick={() => { const t = menu.tid; setMenu(null); p.onWindow(t); }}><IWin /><span>Open in new window</span></button>
          <button role="menuitem" data-tip="Close tab: closes this map in the editor" onClick={() => { const t = menu.tid; setMenu(null); p.onClose(t); }}><IX /><span>Close tab</span></button>
          {p.tabs.length > 1 && (
            <button role="menuitem" data-tip="Close other tabs: keeps only this map open" onClick={() => { const keep = menu.tid; setMenu(null); for (const t of p.tabs) if (t.tid !== keep) p.onClose(t.tid); }}><span className="tbt-mi-gap" /><span>Close other tabs</span></button>
          )}
        </div>
      )}
    </div>
  );
}

/* the + menu's caret */
function ICaret() {
  return <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>;
}
