/* The editor's tool rail: the tools in a few groups, each group one button showing the tool last used in it. A small
   triangle, a right-click or a long press opens the group's flyout with every tool, its name and its key (the same
   pattern as Draw wall's own rail, cadTool.tsx). On phones the rail is the bottom bar (editor.css), with a Pieces
   button that opens the palette and a More flyout for the view switches. Editor.tsx owns the tools themselves. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface RailTool { id: string; name: string; key: string; icon: (p: { size?: number }) => React.ReactElement; hint: string }
export interface RailGroup { id: string; name: string; tools: string[] }
/* a More flyout row: a switch or an action (phones) */
interface RailExtra { id: string; label: string; icon: React.ReactNode; keys?: string; on?: boolean; run: () => void }

interface Fly { id: string; x: number; y: number; up: boolean }

export function ToolRail(p: {
  tools: RailTool[];
  groups: RailGroup[];
  tool: string;
  editable: boolean;
  onTool: (id: string) => void;
  /* phones: the palette sheet, and the switches the rail shows beside the tools elsewhere */
  onPieces?: () => void;
  piecesOn?: boolean;
  extras: RailExtra[];
  /* the switches and buttons after the tools (desktop and tablets) */
  children?: React.ReactNode;
  onTip: (target: EventTarget | null) => void;
  /* what each tool does, by id, for its hover tip (else its name and hint) */
  tips?: Record<string, string>;
}) {
  const byId = Object.fromEntries(p.tools.map((t) => [t.id, t]));
  const tipOf = (t: RailTool) => p.tips?.[t.id] ?? `${t.name}: ${t.hint}`;
  const groupOf = (id: string) => p.groups.find((g) => g.tools.includes(id));
  /* the tool each group shows: the one used last in it */
  const [last, setLast] = useState<Record<string, string>>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('tb.editor.railLast') || '{}');
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    const g = groupOf(p.tool);
    if (!g || last[g.id] === p.tool) return;
    const next = { ...last, [g.id]: p.tool };
    setLast(next);
    try { localStorage.setItem('tb.editor.railLast', JSON.stringify(next)); } catch { /* this visit */ }
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [p.tool]);
  const [fly, setFly] = useState<Fly | null>(null);
  const hold = useRef(0);
  const held = useRef(false);
  const flyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fly) return;
    const off = (e: PointerEvent) => {
      const t = e.target as Element;
      if (flyRef.current?.contains(t) || t.closest?.(`[data-rail-group="${fly.id}"]`)) return;
      setFly(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setFly(null); } };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', off, true);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', close);
    };
    function close() { setFly(null); }
  }, [fly]);
  /* the flyout beside a button on the rail, or above it on the bottom bar */
  const open = (id: string, el: Element) => {
    const r = el.getBoundingClientRect();
    const rail = el.closest('.tbe-rail')?.getBoundingClientRect();
    const across = !!rail && rail.width > rail.height;
    p.onTip(null);
    setFly(fly?.id === id ? null : across
      ? { id, x: Math.round(Math.max(8, Math.min(r.left, innerWidth - 240))), y: Math.round(innerHeight - r.top + 8), up: true }
      : { id, x: Math.round(r.right + 8), y: Math.round(r.top), up: false });
  };
  const pressHandlers = (id: string) => ({
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); open(id, e.currentTarget); },
    onPointerDown: (e: React.PointerEvent) => {
      held.current = false;
      const el = e.currentTarget;
      clearTimeout(hold.current);
      hold.current = window.setTimeout(() => { held.current = true; open(id, el); }, 450);
    },
    onPointerUp: () => clearTimeout(hold.current),
    onPointerLeave: () => clearTimeout(hold.current),
    onPointerCancel: () => clearTimeout(hold.current),
  });
  const pick = (id: string) => {
    setFly(null);
    p.onTool(id);
  };
  const flyGroup = fly && p.groups.find((g) => g.id === fly.id);
  return (
    <>
      {p.onPieces && (
        <button className={`tbe-tool tbe-rail-pieces${p.piecesOn ? ' on' : ''}`} data-tut="pieces" data-tip="Pieces: the palette of everything you can paint" aria-label="Pieces" aria-pressed={!!p.piecesOn} disabled={!p.editable} onClick={p.onPieces}>
          <IPieces size={20} />
        </button>
      )}
      {p.groups.map((g) => {
        const active = g.tools.includes(p.tool);
        const t = byId[active ? p.tool : last[g.id] && g.tools.includes(last[g.id]) ? last[g.id] : g.tools[0]];
        if (!t) return null;
        const many = g.tools.length > 1;
        return (
          <div key={g.id} className={`tbe-tool-wrap${fly?.id === g.id ? ' open' : ''}`} data-rail-group={g.id}>
            <button
              className={`tbe-tool${active ? ' on' : ''}`}
              data-tut={g.tools.map((id) => `tool-${id}`).join(' ')}
              data-tip={`${tipOf(t)}${t.key ? ` · ${t.key}` : ''}${many ? `  (${g.tools.length - 1} more)` : ''}`}
              aria-label={t.name}
              aria-haspopup={many ? 'menu' : undefined}
              aria-expanded={many ? fly?.id === g.id : undefined}
              disabled={!p.editable}
              onClick={() => { if (held.current) { held.current = false; return; } pick(t.id); }}
              {...(many ? pressHandlers(g.id) : {})}
            >
              <t.icon size={20} />
            </button>
            {many && p.editable && <button className="tbe-tool-more" aria-label={`More: ${g.name}`} data-tip={`More ${g.name.toLowerCase()} tools: ${g.tools.map((id) => byId[id]?.name).filter(Boolean).join(', ')}`} data-fly={g.id} tabIndex={-1} onClick={(e) => open(g.id, e.currentTarget.parentElement!.firstElementChild!)} />}
          </div>
        );
      })}
      {p.extras.length > 0 && (
        <div className={`tbe-tool-wrap tbe-rail-morebox${fly?.id === 'more' ? ' open' : ''}`} data-rail-group="more">
          <button className="tbe-tool" aria-label="More tools" data-tip="More: symmetry, grid, keep existing, fit and shortcuts" aria-haspopup="menu" aria-expanded={fly?.id === 'more'} data-testid="rail-more" onClick={(e) => open('more', e.currentTarget)}>
            <IDots size={20} />
          </button>
        </div>
      )}
      {p.children}
      {/* (on the page itself, so nothing in the editor, like the coach's rings, draws over it) */}
      {fly && createPortal(
        <div ref={flyRef} className={`tbe-fly tbe-tips-scope${fly.up ? ' up' : ''}`} role="menu" aria-label={flyGroup?.name ?? 'More'} style={fly.up ? { left: fly.x, bottom: fly.y } : { left: fly.x, top: fly.y }}>
          {flyGroup && <span className="tbe-fly-head">{flyGroup.name}</span>}
          {flyGroup
            ? flyGroup.tools.map((id) => {
              const t = byId[id];
              return (
                <button key={id} className={`tbe-fi${p.tool === id ? ' on' : ''}`} role="menuitem" data-fly-tool={id} data-tip={tipOf(t)} onClick={() => pick(id)}>
                  <span className="tbe-fi-ico"><t.icon size={18} /></span>
                  <span className="tbe-fi-text"><b>{t.name}</b><small>{t.hint}</small></span>
                  <kbd>{t.key}</kbd>
                </button>
              );
            })
            : p.extras.map((x) => (
              <button key={x.id} className={`tbe-fi${x.on ? ' on' : ''}`} role="menuitem" aria-pressed={x.on} data-extra={x.id} onClick={() => { x.run(); if (x.on === undefined) setFly(null); }}>
                <span className="tbe-fi-ico">{x.icon}</span>
                <span className="tbe-fi-text"><b>{x.label}</b></span>
                {x.keys && <kbd>{x.keys}</kbd>}
              </button>
            ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/* the palette, as one button on a phone's bottom bar: four pieces */
function IPieces({ size = 20 }: { size?: number }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" aria-hidden>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <circle cx="16.8" cy="7.2" r="3.4" />
      <path d="M7.2 13.5 10.8 20H3.6z" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="3.25" />
    </svg>
  );
}
function IDots({ size = 20 }: { size?: number }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="12" cy="5.5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="18.5" r="1.6" />
    </svg>
  );
}
