import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKey } from 'react';
import { createPortal } from 'react-dom';
import { useClickAway } from '../lib/clickAway';
import { setSettings, useSettings, type Settings } from '../lib/settings';
import { IconShield } from './icons';
import './chatFilters.css';

type Key = 'hideSlurs' | 'hideSwearing' | 'hideLinks';
const ROWS: { key: Key; label: string }[] = [
  { key: 'hideSlurs', label: 'Hide slurs' },
  { key: 'hideSwearing', label: 'Hide swearing' },
  { key: 'hideLinks', label: 'Hide links' },
];
/* as lib/cleanText.ts reads them: slurs and swearing on unless turned off, links off unless turned on */
const filterOn = (s: Settings, k: Key) => (k === 'hideLinks' ? s.hideLinks === true : s[k] !== false);

export function ChatFilters({ className = 'cf-btn', onShut }: { className?: string; onShut?: () => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const shut = (refocus: boolean) => {
    setOpen(false);
    if (onShut) onShut();
    else if (refocus) btn.current?.focus();
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`${className}${open ? ' on' : ''}`}
        data-testid="chat-filters"
        data-chat-filters=""
        aria-label="Chat filters"
        title="Chat filters"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? shut(true) : setOpen(true))}
      >
        <IconShield size={16} />
      </button>
      {open && <FilterMenu anchor={btn} onShut={shut} />}
    </>
  );
}

function FilterMenu({ anchor, onShut }: { anchor: React.RefObject<HTMLButtonElement>; onShut: (refocus: boolean) => void }) {
  const s = useSettings();
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const a = anchor.current, m = box.current;
    if (!a || !m) return;
    const r = a.getBoundingClientRect();
    const w = m.offsetWidth, h = m.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, innerWidth - 8 - w));
    /* up from a button in the lower half (the chat boxes sit low), down from one higher; the other way when there's no room */
    const roomUp = r.top - 4 - h >= 8, roomDown = r.bottom + 4 + h <= innerHeight - 8;
    const up = roomUp && (r.top + r.height / 2 > innerHeight / 2 || !roomDown);
    setAt({ left, top: up ? r.top - 4 - h : Math.min(r.bottom + 4, Math.max(8, innerHeight - 8 - h)) });
    (m.querySelector('[role=menuitemcheckbox]') as HTMLElement | null)?.focus({ preventScroll: true });
  }, [anchor]);
  /* (a click elsewhere in the chat closes it too: only cards, dialogs and toasts don't count) */
  useClickAway(true, () => [box.current, anchor.current], () => onShut(false), '[role="alertdialog"], .pcard, .toast, .toasts');
  useEffect(() => {
    /* Esc closes the menu only, before the chat or the game sees it */
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onShut(true);
    };
    const resize = () => onShut(false);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', resize);
    };
  }, [onShut]);
  const move = (e: ReactKey) => {
    /* (the game's and the chat's own keys never see a key pressed in here) */
    e.stopPropagation();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitemcheckbox]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = e.key === 'ArrowDown' ? (i + 1) % items.length : e.key === 'ArrowUp' ? (i - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
    if (e.key === 'Tab') {
      e.preventDefault();
      onShut(true);
      return;
    }
    if (go < 0) return;
    e.preventDefault();
    items[go]?.focus();
  };
  return createPortal(
    <div ref={box} className="nav-menu cf-pop" role="menu" aria-label="Chat filters" data-testid="chat-filters-menu" data-chat-filters="" style={at ?? { left: -9999, top: 0 }} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={move}>
      {ROWS.map(({ key, label }) => {
        const on = filterOn(s, key);
        return (
          <button key={key} type="button" role="menuitemcheckbox" aria-checked={on} data-testid={`chat-filter-${key}`} onClick={() => setSettings({ [key]: !on })}>
            {label}
            <i className="cf-sw" aria-hidden />
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
