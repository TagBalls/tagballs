import { createContext, Fragment, useContext, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { plainClick } from '../lib/navClick';
import { IconChevronDown } from './icons';
import './sideNav.css';

export interface SideLink {
  id: string;
  label: string;
  href: string;
  icon?: ReactNode;
  /* how many there are, beside it (left out or 0: none shown) */
  n?: number;
  cls?: string;
  testid?: string;
  /* a small caption over it in a fold group's list (the Store's Browse: Looks, Effects, Name, More) */
  head?: string;
}
export interface SideGroup {
  id: string;
  label: string;
  icon: ReactNode;
  links: SideLink[];
  /* a group that opens to its links (else its links are listed flat) */
  fold?: boolean;
  /* a line after it */
  sep?: boolean;
  /* a class on a fold group's own link (e.g. a mark that something inside is new) */
  cls?: string;
}

export function SideBar({ name, label, open, onToggle, current, children }: { name: string; label: string; open: boolean; onToggle: () => void; current: ReactNode; children: ReactNode }) {
  return (
    <>
      <button type="button" className="btn sm store-nav-toggle" aria-expanded={open} aria-controls={`${name}-nav`} data-testid={`${name}-nav-toggle`} onClick={onToggle}>
        {current}<IconChevronDown size={14} />
      </button>
      <nav className="store-side" id={`${name}-nav`} aria-label={label} data-testid={`${name}-nav`}>{children}</nav>
    </>
  );
}

export function SideNav({ name, groups, cur, onPick, isOpen, onFold }: { name: string; groups: SideGroup[]; cur: string | null; onPick: (id: string) => void; isOpen: (g: SideGroup) => boolean; onFold: (g: SideGroup) => void }) {
  const go = (id: string) => (e: ReactMouseEvent) => {
    if (!plainClick(e)) return;
    e.preventDefault();
    onPick(id);
  };
  const link = (l: SideLink, label = l.label, icon = l.icon) => (
    <a key={l.id} href={l.href} className={`store-nav-link${cur === l.id ? ' on' : ''}${l.cls ? ` ${l.cls}` : ''}`} aria-current={cur === l.id ? 'page' : undefined} data-testid={l.testid} onClick={go(l.id)}>
      {icon}<span className="store-nav-l">{label}</span>{!!l.n && l.n > 0 && <span className="store-nav-n">{l.n.toLocaleString('en-US')}</span>}
    </a>
  );
  return (
    <>
      {groups.map((g) => {
        const inG = cur !== null && g.links.some((l) => l.id === cur);
        const body = !g.fold || g.links.length < 2 ? (
          g.links.map((l) => link(l))
        ) : (
          <div key={g.id} className={`store-nav-g${inG ? ' in' : ''}`}>
            <div className="store-nav-head">
              <a href={g.links[0].href} className={`store-nav-link${g.cls ? ` ${g.cls}` : ''}`} data-testid={`${name}-group-${g.id}`} onClick={go(g.links[0].id)}>
                {g.icon}<span className="store-nav-l">{g.label}</span>
              </a>
              <button type="button" className="store-nav-fold" aria-expanded={isOpen(g)} aria-controls={`${name}-nav-${g.id}`} aria-label={g.label} onClick={() => onFold(g)}>
                <IconChevronDown size={14} />
              </button>
            </div>
            {isOpen(g) && <div className="store-nav-kids" id={`${name}-nav-${g.id}`}>{g.links.map((l) => (l.head ? <Fragment key={l.id}><span className="store-nav-cap">{l.head}</span>{link(l, l.label, null)}</Fragment> : link(l, l.label, null)))}</div>}
          </div>
        );
        return <Fragment key={g.id}>{body}{g.sep && <hr className="store-nav-sep" />}</Fragment>;
      })}
    </>
  );
}

export const FindSlot = createContext<HTMLElement | null>(null);
export function PageFind({ children }: { children: ReactNode }) {
  const slot = useContext(FindSlot);
  return slot ? createPortal(children, slot) : null;
}
