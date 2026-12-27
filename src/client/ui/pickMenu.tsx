import { useEffect, useId, useRef, useState } from 'react';
import './pickMenu.css';

type PickOption<T extends string> = readonly [T, string];

const Caret = () => (
  <svg className="pick-menu-caret" width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg>
);

/* the open list, its focus and the keys */
function useList<T extends string>(options: readonly PickOption<T>[], value: T | null, onPick: (v: T) => void) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const show = () => {
    setHi(Math.max(0, options.findIndex(([k]) => k === value)));
    setOpen(true);
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };
  /* (focus follows the highlighted option, so a screen reader reads it) */
  useEffect(() => {
    if (open) list.current?.querySelectorAll<HTMLElement>('[role=option]')[hi]?.focus();
  }, [open, hi]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);
  const onButtonKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      show();
    }
  };
  const onListKey = (e: React.KeyboardEvent) => {
    const n = options.length;
    if (e.key === 'ArrowDown') setHi((h) => (h + 1) % n);
    else if (e.key === 'ArrowUp') setHi((h) => (h - 1 + n) % n);
    else if (e.key === 'Home') setHi(0);
    else if (e.key === 'End') setHi(n - 1);
    else if (e.key === 'Enter' || e.key === ' ') {
      onPick(options[hi][0]);
      close();
    } else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') return setOpen(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const menu = open && (
    <div className="nav-menu pick-menu-list" role="listbox" id={id} ref={list} onKeyDown={onListKey}>
      {options.map(([k, label], i) => (
        <button key={k} type="button" role="option" aria-selected={k === value} tabIndex={i === hi ? 0 : -1} className="pick-menu-opt" onMouseEnter={() => setHi(i)} onClick={() => { onPick(k); close(); }}>
          <span>{label}</span>
          {k === value && <svg className="pick-menu-tick" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}
        </button>
      ))}
    </div>
  );
  const buttonProps = {
    ref: btn, type: 'button' as const, 'aria-haspopup': 'listbox' as const, 'aria-expanded': open, 'aria-controls': open ? id : undefined,
    onClick: () => (open ? close(false) : show()), onKeyDown: onButtonKey,
  };
  return { box, menu, buttonProps, open };
}

/* a control of its own: "Label  Value ⌄" */
export function PickMenu<T extends string>({ label, value, options, onPick, testid, align = 'right' }: {
  label: string; value: T; options: readonly PickOption<T>[]; onPick: (v: T) => void; testid?: string; align?: 'left' | 'right';
}) {
  const l = useList(options, value, onPick);
  const shown = options.find(([k]) => k === value)?.[1] ?? '';
  return (
    <span className={`pick-menu${align === 'left' ? ' to-left' : ''}`} ref={l.box}>
      <button className="pick-menu-btn" data-testid={testid} aria-label={`${label}: ${shown}`} {...l.buttonProps}>
        <span className="pick-menu-k">{label}</span>
        <span className="pick-menu-v">{shown}</span>
        <Caret />
      </button>
      {l.menu}
    </span>
  );
}

