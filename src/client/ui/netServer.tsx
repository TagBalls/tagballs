import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { observeMove } from '../lib/observeMove';
import { IconChevron } from './icons';


export const READOUT_FADE: number | null = 0.4;

/* the game's connection, one [label, words, test id] a line: Server, Connection, Ping, Netcode, Frames (pages/Play.tsx
   connLines); shown at the popover's top and, joined, as the readout's tooltip */
export type ConnLine = [string, string, string];
/* the Connection choice in a game (shared/connChoiceLive.ts; game/client.ts connCan, moveTo): the transport in use is
   the pressed one; the other moves the game there; one that cannot be had here is off with its reason */
type ConnChoice = { can: () => { now: 'ws' | 'wt'; pin: 'ws' | 'wt' | 'auto'; auto: boolean; wt: boolean; ws: boolean; why: { wt: string; ws: string }; busy: boolean }; move: (to: 'ws' | 'wt' | 'auto') => void; /* keep the game on the transport it is on (no move) */ pin?: (to: 'ws' | 'wt') => void };
const CHOICES: ['ws' | 'wt', string][] = [['ws', 'WebSocket'], ['wt', 'WebTransport']];
function Conn({ lines, choice }: { lines: () => ConnLine[]; choice?: ConnChoice }) {
  /* (the ping and frames move: read again each second while it's open) */
  const [, redraw] = useState(0);
  useEffect(() => {
    const t = setInterval(() => redraw((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="joiner-sec net-conn" aria-label="Connection" data-testid="net-conn">
      <h4>Connection</h4>
      {lines().map(([k, v, id]) => (
        <div key={k} className="net-conn-row" data-testid={id}><span>{k}</span><b>{v}</b></div>
      ))}
      {choice && (() => {
        const c = choice.can();
        if (!c.wt && !c.ws && c.why.ws === c.why.wt) return null;
        return (
          <div className={`net-conn-pick${c.auto ? ' three' : ''}`} role="group" aria-label="Switch connection" data-testid="net-conn-pick">
            {/* (Auto, where the automatic rule runs: pressed until a choice by hand pins the game; pressing it lets the rule move the game again) */}
            {c.auto && <button type="button" className={`btn small${c.pin === 'auto' ? ' on' : ''}`} aria-pressed={c.pin === 'auto'} data-testid="net-conn-pick-auto" onClick={() => c.pin !== 'auto' && choice.move('auto')}>Auto</button>}
            {CHOICES.map(([to, name]) => {
              /* (pressed: the pin; with no automatic rule, the transport in use. A pinned choice that is not the one in use can be asked again) */
              const on = (c.auto ? c.pin : c.now) === to && c.now === to, off = !on && (c.now === to ? false : !c[to] || c.busy);
              return (
                <button key={to} type="button" className={`btn small${on ? ' on' : ''}`} aria-pressed={on} disabled={off} data-testid={`net-conn-pick-${to}`} onClick={() => { /* (read now, not at the last redraw: one a second, so a press just after a move saw the old transport and pinned instead of moving: conn-move-room-e2e) */ const f = choice.can(); if (!((f.auto ? f.pin : f.now) === to && f.now === to)) (f.now === to ? choice.pin?.(to) : choice.move(to)); }}>
                  {name}{!on && !c[to] && c.why[to] ? <small> {c.why[to]}</small> : null}
                </button>
              );
            })}
          </div>
        );
      })()}
    </section>
  );
}

export function NetServer({ conn, here, choice }: { conn?: () => ConnLine[]; here?: string; choice?: ConnChoice }) {
  const [open, setOpen] = useState(false);
  const staff = undefined;
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  /* the readout itself opens it too (it's the corner's, beside this button) */
  useEffect(() => {
    const corner = btn.current?.parentElement;
    if (!corner) return;
    const click = (e: MouseEvent) => {
      const t = e.target as Element;
      if (t.closest('.netstat') && !t.closest('.lag-toasts')) setOpen((o) => !o);
    };
    corner.addEventListener('click', click);
    return () => corner.removeEventListener('click', click);
  }, []);
  useEffect(() => {
    if (!open) return;
    /* under the corner's row, right edges lined up */
    const place = () => {
      const r = (btn.current?.closest('.hud-corner') ?? btn.current)?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(380, innerWidth - 24), top = r.bottom + 6;
      const n = { left: Math.max(12, Math.min(innerWidth - w - 12, r.right - w)), top, maxHeight: Math.max(160, innerHeight - top - 12) };
      setAt((o) => (o && o.left === n.left && o.top === n.top && o.maxHeight === n.maxHeight ? o : n));
    };
    const anchor = btn.current?.closest('.hud-corner') ?? btn.current;
    place();
    const unwatch = anchor ? observeMove(anchor, place) : null;
    const out = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!t?.closest?.('.net-pop') && !btn.current?.contains(t) && !t?.closest?.('.hud-corner .netstat')) setOpen(false);
    };
    /* (before the game's own Esc: the menu and the scoreboard stay shut) */
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    addEventListener('pointerdown', out, true);
    addEventListener('keydown', key, true);
    return () => {
      unwatch?.();
      removeEventListener('pointerdown', out, true);
      removeEventListener('keydown', key, true);
    };
  }, [open]);

  return (
    <>
      <button ref={btn} type="button" className={`icon-btn net-server${open ? ' on' : ''}`} data-testid="net-server" aria-haspopup="dialog" aria-expanded={open} title="Connection" aria-label="Connection" onClick={() => setOpen((o) => !o)}>
        <IconChevron size={14} className={open ? 'up' : ''} />
      </button>
      {open && at && createPortal(
        <div className="joiner net-pop" role="dialog" aria-label="Connection" data-testid="net-server-sheet" style={at}>
          {conn && <Conn lines={conn} choice={choice} />}
          
        </div>,
        document.body,
      )}
    </>
  );
}
