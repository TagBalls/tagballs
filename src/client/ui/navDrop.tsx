import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MenuId } from '../lib/navMenus';

type Mod = typeof import('./navMenuList');
let mod: Mod | null = null;
let loading: Promise<Mod> | null = null;
const subs = new Set<() => void>();
/* the rows' file: on the first hover or focus in the bar, or once the page has settled */
function loadMenus() {
  return (loading ??= import('./navMenuList').then((m) => {
    mod = m;
    subs.forEach((f) => f());
    return m;
  }));
}
if (typeof window !== 'undefined' && import.meta.env?.PROD) {
  const idle = (f: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(f, { timeout: 8000 }) : setTimeout(f, 2000));
  addEventListener('load', () => setTimeout(() => idle(() => void loadMenus().catch(() => {})), 4000), { once: true });
}
/* the rows component once its file is here (null until then; the menu opens as soon as it comes) */
export function useMenuRows(want: boolean): Mod['MenuRows'] | null {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  useEffect(() => {
    if (want && !mod) void loadMenus().catch(() => {});
  }, [want]);
  return mod?.MenuRows ?? null;
}

/* the arrows, Home and End over a menu's rows; Esc is the caller's */
export function moveIn(list: HTMLElement | null, e: React.KeyboardEvent): boolean {
  const l = [...(list?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const at = l.indexOf(document.activeElement as HTMLElement);
  const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? l.length - 1 : null;
  if (to === null || !l.length) return false;
  e.preventDefault();
  l[(to + l.length) % l.length].focus();
  return true;
}

export function NavDrop({ id, path, label, children }: { id: MenuId; path: string; label: string; children: (open: boolean) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /* focus the first row once drawn (opened by the keyboard) */
  const focusFirst = useRef(false);
  /* the last press on the label was a touch */
  const touch = useRef(false);
  const Rows = useMenuRows(open);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('pointerdown', out);
    return () => removeEventListener('pointerdown', out);
  }, [open]);
  useEffect(() => {
    if (open && Rows && focusFirst.current) {
      focusFirst.current = false;
      list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }
  }, [open, Rows]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (v: boolean, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(v), ms);
  };
  const label0 = () => box.current?.querySelector<HTMLElement>('.nav-item');
  return (
    <div
      ref={box}
      className={`nav-drop${open ? ' open' : ''}`}
      data-testid={`nav-drop-${id}`}
      onPointerEnter={(e) => {
        void loadMenus().catch(() => {});
        if (e.pointerType === 'mouse') later(true, 140);
      }}
      onPointerLeave={(e) => e.pointerType === 'mouse' && later(false, 220)}
      onPointerDownCapture={(e) => (touch.current = e.pointerType !== 'mouse')}
      onClickCapture={(e) => {
        /* a tap on the label opens the menu first; with it open, the tap follows the link */
        if (!touch.current || open || !(e.target as Element).closest?.('.nav-item')) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
      }}
      onFocus={() => void loadMenus().catch(() => {})}
      onBlur={(e) => !box.current?.contains(e.relatedTarget as Node) && setOpen(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          label0()?.focus();
          return;
        }
        if (!open && e.key === 'ArrowDown' && document.activeElement === label0()) {
          e.preventDefault();
          clearTimeout(timer.current);
          focusFirst.current = true;
          setOpen(true);
          return;
        }
        if (open) moveIn(list.current, e);
      }}
    >
      {children(open)}
      {open && Rows && (
        <div className="nav-menu nav-more-menu nav-drop-menu" role="menu" aria-label={label} ref={list} data-testid={`nav-drop-${id}-menu`}>
          <Rows id={id} path={path} pick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
