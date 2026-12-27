import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DISCORD_URL } from '../lib/api';
import { Link } from './bits';
import { useMe } from '../lib/me';
import { openFeedback } from '../lib/feedback';
import { FEEDBACK_LIVE } from '../../shared/feedbackLive';
import { STATUS_LIVE, STATUS_PAGE_URL, statusMovedHere } from '../../shared/statusLive';
import { onNavigate } from '../lib/router';
import { rankedOn } from '../lib/rankedOn';
import { HANGOUTS_LIVE } from '../../shared/hangoutsLive';
import { IconChat, IconClock, IconCup, IconDiscord, IconEye, IconFlag, IconGear, IconShield, IconSpark, IconTrophy, IconUpload, IconUsers } from './icons';
import './navMore.css';
import { PLAYER_LEAGUES_ON } from '../../shared/playerLeaguesLive';

const IconDots = () => (
  <svg width={17} height={17} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <circle cx="5" cy="12" r="2" />
    <circle cx="12" cy="12" r="2" />
    <circle cx="19" cy="12" r="2" />
  </svg>
);
const svg16 = (d: ReactNode) => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
interface Item {
  to: string;
  label: string;
  icon: ReactNode;
  guest?: true;
}
/* (the How to play page leads with the tutorial; the URL stays /learn) */
const HELP: Item[] = [
  { to: '/learn', label: 'How to play', icon: <IconFlag size={16} /> },
  { to: '/how', label: 'How it works', icon: svg16(<><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01" /></>) },
  /* (the in-site page until the status page's own host answers, and on staging and local dev: shared/statusLive.ts
     statusMoved) */
  ...(STATUS_LIVE && !statusMovedHere() ? [{ to: '/status', label: 'Status', icon: <IconClock size={16} /> }] : []),
  { to: '/replays/open', label: 'Open replay file', icon: <IconUpload size={16} /> },
  { to: '/settings', label: 'Settings', icon: <IconGear size={16} />, guest: true },
];
if (typeof window !== 'undefined') {
  const note = () => {
    const p = location.pathname, s = location.search;
    
  };
  note();
  onNavigate(note);
}

const PHONE: Item[] = [
  ...(rankedOn() ? [{ to: '/ranked', label: 'Ranked', icon: <IconShield size={16} /> }] : []),
  ...(HANGOUTS_LIVE ? [{ to: '/hangouts', label: 'Hangouts', icon: <IconUsers size={16} /> }] : []),
  { to: '/games', label: 'Games', icon: <IconEye size={16} /> },
  { to: '/groups', label: 'Groups', icon: <IconUsers size={16} /> },
  { to: '/minis', label: 'Mini-games', icon: <IconSpark size={16} /> },
  { to: '/daily', label: 'Daily lap', icon: <IconClock size={16} /> },
  /* (Leagues in Cups' place once on: shared/playerLeaguesLive.ts) */
  ...(PLAYER_LEAGUES_ON ? [{ to: '/leagues', label: 'Leagues', icon: <IconCup size={16} /> }] : []),
];
const PHONE_TOP: Item[] = [
  { to: '/social', label: 'Social', icon: <IconUsers size={16} /> },
  { to: '/leaders', label: 'Leaderboards', icon: <IconTrophy size={16} /> },
  { to: '/editor', label: 'Map editor', icon: svg16(<path d="M14 4l6 6-9 9H5v-6zM12 6l6 6" />) },
];

/* phones: the Store's own tabs right under it, small, so a kind is two taps as it was from the old Collect rows (on a
   phone the Store's panel is a drawer: More, Store, drawer, tab would be four). A tab that is off opens Featured
   (pages/Store.tsx). The Store follows a click on its links itself when already open. */

const onPath = (path: string, to: string) => path === to || (to !== '/' && path.startsWith(`${to}/`));

/* variant 'bar': a top bar item; 'tab': the phone tab bar's tab (the menu opens upward) */
export function NavMore({ path, fresh, variant = 'bar' }: { path: string; fresh?: ReactNode; variant?: 'bar' | 'tab' }) {
  const [open, setOpen] = useState(false);
  /* signed in: what the account menu has stays out of here */
  const me = useMe();
  /* (How to play is the Play menu's on the top bar, lib/navMenus.ts; the phone's menu keeps it) */
  const help = HELP.filter((it) => (!it.guest || !me) && (variant === 'tab' || it.to !== '/learn'));
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    /* the first item takes focus, so the arrows work at once */
    requestAnimationFrame(() => items()[0]?.focus());
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  /* a page change closes it */
  useEffect(() => setOpen(false), [path]);
  const shut = () => setOpen(false);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
      return;
    }
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : null;
    if (to === null || !list.length) return;
    e.preventDefault();
    list[(to + list.length) % list.length].focus();
  };
  const row = (it: Item) => (
    <Link key={it.to} to={it.to} role="menuitem" className={onPath(path, it.to) ? 'on' : ''} onClick={shut}>
      {it.icon}
      <span>{it.label}</span>
    </Link>
  );
  const here = [...help, ...(variant === 'tab' ? [...PHONE, ...PHONE_TOP] : [])].some((it) => onPath(path, it.to));
  return (
    <div className={`nav-more nm-${variant}${open ? ' open' : ''}`} ref={box}>
      <button
        ref={btn}
        type="button"
        className={variant === 'bar' ? `nav-item nav-more-btn${here ? ' on' : ''}` : `tab nav-more-tab${here ? ' on' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More"
        data-tip={variant === 'bar' ? 'More' : undefined}
        data-testid={variant === 'bar' ? 'nav-more' : 'tab-more'}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {variant === 'bar' ? <IconDots /> : <span className="tab-ico"><IconDots /></span>}
        <span className={variant === 'tab' ? 'tab-label' : undefined}>More</span>
        { }
      </button>
      {open && (
        <div className="nav-menu nav-more-menu" role="menu" aria-label="More" ref={menu} onKeyDown={keys} data-testid="nav-more-menu">
          {variant === 'tab' && (
            <>
              {PHONE.map(row)}
              <hr />
              {PHONE_TOP.map(row)}
              <hr />
            </>
          )}
          {help.map(row)}
          {FEEDBACK_LIVE && (
            <button type="button" role="menuitem" data-testid="nav-more-feedback" onClick={() => { setOpen(false); void openFeedback(); }}>
              <IconChat size={16} />
              <span>Feedback</span>
            </button>
          )}
          <a role="menuitem" href={DISCORD_URL} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
            <IconDiscord size={16} />
            <span>Discord</span>
          </a>
          {statusMovedHere() && (
            <a role="menuitem" href={STATUS_PAGE_URL} rel="noopener" onClick={() => setOpen(false)}>
              <IconClock size={16} />
              <span>Status</span>
            </a>
          )}
        </div>
      )}
    </div>
  );
}
