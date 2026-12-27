import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { fullCount } from '../../shared/compactCount';
import { pageButtons, pageOf, parsePage, type PageInfo } from '../../shared/paging';
import { onNavigate, pushInPage } from '../lib/router';
import './pager.css';

interface PageOpts {
  /* the query parameter ('page'); false keeps the page out of the URL (dropdowns, popovers) */
  param?: string | false;
  /* anything the list's filters or sort make: when it changes, back to page 1 */
  reset?: string;
  /* scrolled into view on a page change when it's above the screen (the list's top) */
  anchor?: RefObject<HTMLElement | null>;
}

const readPage = (param: string) => parsePage(new URLSearchParams(location.search).get(param));
const urlWith = (param: string, n: number) => {
  const q = new URLSearchParams(location.search);
  if (n > 1) q.set(param, String(n));
  else q.delete(param);
  const s = q.toString();
  return `${location.pathname}${s ? `?${s}` : ''}${location.hash}`;
};

export function usePage(opts: PageOpts = {}): [number, (n: number) => void] {
  const param = opts.param === false ? null : opts.param ?? 'page';
  const [page, set] = useState(() => (param ? readPage(param) : 1));
  useEffect(() => {
    if (!param) return;
    return onNavigate(() => set(readPage(param)));
  }, [param]);
  /* a new filter or sort: page 1 (replacing the URL, not a new history entry) */
  const was = useRef(opts.reset);
  useEffect(() => {
    if (was.current === opts.reset) return;
    was.current = opts.reset;
    set(1);
    if (param && readPage(param) !== 1) history.replaceState(history.state, '', urlWith(param, 1));
  }, [opts.reset, param]);
  const anchor = opts.anchor;
  const setPage = (n: number) => {
    const to = Math.max(1, Math.floor(n));
    set(to);
    /* (pushInPage keeps this page's scroll for Back) */
    if (param && readPage(param) !== to) pushInPage(urlWith(param, to));
    const el = anchor?.current;
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  };
  return [page, setPage];
}

/* One page of a list that's already loaded: the items to show, the page facts and the setter. */
export function usePaged<T>(items: readonly T[] | null | undefined, per: number, opts: PageOpts = {}) {
  const [page, setPage] = usePage(opts);
  const list = items ?? [];
  const info = pageOf(list.length, page, per);
  return { shown: list.slice(info.from, info.to), info, setPage };
}

/* a phone (the pager's slots shrink to five there: shared/paging.ts pageButtons) */
const PHONE = '(max-width: 640px)';
const subPhone = (f: () => void) => {
  if (typeof matchMedia === 'undefined') return () => {};
  const m = matchMedia(PHONE);
  m.addEventListener('change', f);
  return () => m.removeEventListener('change', f);
};
const isPhone = () => typeof matchMedia !== 'undefined' && matchMedia(PHONE).matches;
const Chevron = ({ back }: { back?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={back ? 'M14.5 6 8.5 12l6 6' : 'M9.5 6l6 6-6 6'} />
  </svg>
);

export function Pager({ info, onPage, label = 'Pages', className, testId, time }: { info: PageInfo; onPage: (n: number) => void; label?: string; className?: string; testId?: string; time?: boolean }) {
  const nav = useRef<HTMLElement>(null);
  /* the "…" showing the page box (its index in the row; -1: none) and what's typed in it */
  const [box, setBox] = useState(-1);
  const [draft, setDraft] = useState('');
  const phone = useSyncExternalStore(subPhone, isPhone, () => false);
  if (info.pages <= 1) return null;
  const go = (n: number, refocus = false) => {
    if (n < 1 || n > info.pages || n === info.page) return;
    onPage(n);
    /* keyboard: keep focus on the pager's current page so ← → keep going */
    if (refocus) requestAnimationFrame(() => nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus());
  };
  /* Enter in the page box: that page, held to 1..last; nothing typed does nothing */
  const jump = () => {
    const n = draft ? Number(draft) : NaN;
    setBox(-1);
    if (Number.isFinite(n)) go(Math.min(info.pages, Math.max(1, Math.floor(n))), true);
  };
  const nums = pageButtons(info.page, info.pages, phone ? 5 : 7);
  const digits = String(info.pages).length;
  const prevName = time ? 'Newer page' : 'Previous page', nextName = time ? 'Older page' : 'Next page';
  return (
    <nav
      ref={nav}
      className={`pager${className ? ` ${className}` : ''}`}
      aria-label={label}
      data-testid={testId}
      style={{ '--pager-digits': digits } as CSSProperties}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.target instanceof HTMLInputElement) return;
        if (e.key === 'ArrowLeft') (e.preventDefault(), go(info.page - 1, true));
        else if (e.key === 'ArrowRight') (e.preventDefault(), go(info.page + 1, true));
      }}
    >
      <button type="button" className="pager-btn pager-prev" disabled={info.page <= 1} onClick={() => go(info.page - 1)} aria-label={prevName} title={time ? 'Newer' : 'Previous'}><Chevron back /></button>
      {nums.map((n, i) => (n !== 'gap' ? (
        <button type="button" key={n} className={`pager-btn pager-num${n === info.page ? ' on' : ''}`} aria-current={n === info.page ? 'page' : undefined} aria-label={`Page ${n}`} onClick={() => go(n)}>{n}</button>
      ) : box === i ? (
        <input
          key={`g${i}`} className="pager-jump" type="text" inputMode="numeric" enterKeyHint="go" autoComplete="off" autoFocus maxLength={digits}
          aria-label={`Page, 1 to ${fullCount(info.pages)}`} placeholder="#" value={draft}
          onChange={(e) => setDraft(e.currentTarget.value.replace(/\D/g, ''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.preventDefault(), jump());
            else if (e.key === 'Escape') (e.preventDefault(), setBox(-1));
          }}
          onBlur={() => setBox(-1)}
        />
      ) : (
        <button type="button" key={`g${i}`} className="pager-btn pager-gap" aria-label="Go to a page" title="Go to a page" onClick={() => (setDraft(''), setBox(i))}>…</button>
      )))}
      <button type="button" className="pager-btn pager-next" disabled={info.page >= info.pages} onClick={() => go(info.page + 1)} aria-label={nextName} title={time ? 'Older' : 'Next'}><Chevron /></button>
    </nav>
  );
}

/* A loaded list rendered a page at a time, with its pager after it: for lists inside a page that has early returns or
   several lists. `render` draws one item (keyed by `keyOf`). */
export function PagedList<T>({ items, per, render, keyOf, param, reset, label, className, testId }: {
  items: readonly T[]; per: number; render: (item: T, index: number) => ReactNode; keyOf: (item: T) => string | number;
  param?: string | false; reset?: string; label?: string; className?: string; testId?: string;
}) {
  const paged = usePaged(items, per, { param, reset });
  return (
    <>
      {paged.shown.map((it, k) => <Fragment key={keyOf(it)}>{render(it, paged.info.from + k)}</Fragment>)}
      <Pager info={paged.info} onPage={paged.setPage} label={label} className={className} testId={testId} />
    </>
  );
}
