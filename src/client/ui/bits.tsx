import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { linkClick } from '../lib/router';
import { prefetchData, prefetchRoute } from '../lib/lazyPage';
import { useSettings } from '../lib/settings';
import { afterFirstFrame } from '../lib/afterFrame';
import { flairMoves, flairRest } from '../../shared/flairRest';

let FLAIRS: typeof import('../../shared/flairs').FLAIR_BY_ID | null = null;
let flairsAsked = false;
const flairSubs = new Set<() => void>();
const loadFlairs = () => {
  if (flairsAsked) return;
  flairsAsked = true;
  afterFirstFrame(() => void import('../../shared/flairs').then((m) => {
    FLAIRS = m.FLAIR_BY_ID;
    flairSubs.forEach((f) => f());
  }));
};
const onFlairs = (f: () => void) => {
  flairSubs.add(f);
  return () => void flairSubs.delete(f);
};
/* a moving flair with no drawn still: its rest frame (shared/flairRest.ts), made once */
const rests = new Map<string, string>();
const restOf = (svg: string) => {
  if (!flairMoves(svg)) return svg;
  let r = rests.get(svg);
  if (r === undefined) rests.set(svg, (r = flairRest(svg)));
  return r;
};
export function Flair({ id, size = 16, title, still, hover }: { id: string | null | undefined; size?: number; title?: string; still?: boolean; hover?: string }) {
  const all = useSyncExternalStore(onFlairs, () => FLAIRS);
  if (id && !all) loadFlairs();
  /* animated flairs hold still with Fewer effects or Low quality (prefers-reduced-motion is in the SVG itself) */
  const st = useSettings();
  const ref = useRef<HTMLImageElement>(null);
  const [hot, setHot] = useState(false);
  const ready = !!all;
  useEffect(() => {
    const host = hover ? ref.current?.closest(hover) : null;
    if (!host) return;
    const on = () => setHot(true), off = () => setHot(false);
    host.addEventListener('pointerenter', on);
    host.addEventListener('pointerleave', off);
    return () => (host.removeEventListener('pointerenter', on), host.removeEventListener('pointerleave', off));
  }, [hover, ready]);
  if (id && !all) return <span className="flair" style={{ display: 'inline-block', width: size, height: size }} aria-hidden data-pv-wait="" />;
  const f = id && all ? all[id] : null;
  if (!f) return null;
  const svg = still || (hover && !hot) || st.reduceEffects || st.quality === 'low' ? f.still ?? restOf(f.svg) : f.svg;
  return (
    <img
      ref={ref}
      className="flair"
      width={size}
      height={size}
      alt={f.name}
      title={title ?? f.name}
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
    />
  );
}

/* An in-site link (no page reload). Other attributes (aria-label, data-tip, target, rel) pass through. Resting the
   pointer on it (or touching it) fetches the page's code, and for some pages their data, ahead of the click (lib/lazyPage.ts). */
const prefetch = (e: React.SyntheticEvent<HTMLAnchorElement>) => {
  const to = e.currentTarget.getAttribute('href') ?? '';
  prefetchRoute(to);
  prefetchData(to);
};
export function Link({ to, children, onClick, onNav, ...rest }: { to: string; children?: React.ReactNode; onNav?: () => void } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <a
      href={to}
      onClick={(e) => {
        onClick?.(e);
        if (linkClick(e)) onNav?.();
      }}
      onPointerEnter={prefetch}
      onTouchStart={prefetch}
      onFocus={prefetch}
      {...rest}
    >
      {children}
    </a>
  );
}

/* A card or row that opens a page but holds buttons of its own (a games row's Join, a thread's actions): a link laid
   over the whole card, under its buttons (styles.css .has-row-link). A plain click works as before; Cmd, middle click
   and the context menu's "Open in new tab" now open that page in a new tab. The card keeps its own keyboard handling
   (focus, Enter), so the link stays out of the tab order unless `focusable`. Give the card the has-row-link class. */
export function RowLink({ to, label, focusable, onClick, onNav }: { to: string; label?: string; focusable?: boolean; onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void; onNav?: () => void }) {
  return <Link to={to} className="row-link" data-row-link="" tabIndex={focusable ? undefined : -1} aria-hidden={focusable ? undefined : true} aria-label={focusable ? label : undefined} onClick={onClick} onNav={onNav} />;
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="logo" style={{ fontSize: size }}>
      <svg width={size * 1.5} height={size} viewBox="0 0 42 28" aria-hidden>
        <circle cx="12" cy="15" r="10" fill="#ff4d6d" />
        <circle cx="30" cy="13" r="10" fill="#3fa7ff" />
        <circle cx="9" cy="11" r="3" fill="#fff" opacity=".35" />
        <circle cx="27" cy="9" r="3" fill="#fff" opacity=".35" />
      </svg>
      <span>TagBalls</span>
    </span>
  );
}

export function fmtDuration(ticks: number) {
  const s = Math.max(0, Math.round(ticks / 60));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

