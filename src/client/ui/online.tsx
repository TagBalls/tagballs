/* Who's online: the live count on the Home page, the list it opens, and the guest presence ping. Counts come from
 /api/online (server: src/server/social.ts) and are never padded. */
import { useEffect, useRef, useState, type FocusEvent as RFocusEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react';
import type { LiveKind } from './livePop';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { isGamePath, presenceParams } from '../lib/social';
import type { OnlineData } from '../../shared/social';
import { Link } from './bits';
import { fmtCount, fullCount } from '../../shared/compactCount';
import { useFriends } from '../lib/social';
import { IconFlag, IconUser, IconUsers } from './icons';
import './chat.css';
import { lazyPart } from './lazyPart';
import { guestId, peekGuestId } from '../lib/guestId';
import { pulseAt, usePulse } from '../lib/pulse';
import { useShownGames } from '../lib/shownGames';

/* a random id for this browser (lib/guestId.ts), so a guest counts once however many pages they open */
export { guestId, peekGuestId };

/* /api/online. Guests send their id (and whether they're on a game page, where the room counts them instead). */
export function fetchOnline(signedIn: boolean, list = false) {
  const q = new URLSearchParams();
  if (!signedIn) {
    q.set('g', peekGuestId());
    if (isGamePath()) q.set('game', '1');
  }
  if (list) q.set('list', '1');
  /* the same question asked twice within 2 s shares one answer: on load the top bar, the home line and the guest
     presence ping all ask at once */
  const url = `/online?${presenceParams(q)}`;
  const hit = onlineAsked.get(url);
  if (hit && Date.now() - hit.at < 2000) return hit.p;
  const p = api<OnlineData>(url);
  onlineAsked.set(url, { at: Date.now(), p });
  p.catch(() => onlineAsked.delete(url));
  return p;
}
const onlineAsked = new Map<string, { at: number; p: Promise<OnlineData> }>();

/* Guests used to be marked online by a ping of their own; the combined poll (lib/pulse.ts) marks everyone now, guests
   by their browser id. Kept so App's layout doesn't change. */
export function PresencePing() {
  return null;
}

/* The online numbers (the home line and the top bar both read them): from the combined poll, which brings them every
   15 s while the tab is visible and every minute otherwise. */
function useOnline(signedIn: boolean | undefined): OnlineData | null {
  const d = usePulse<OnlineData>('online');
  return signedIn === undefined ? null : d ?? null;
}

export function NavOnline() {
  const me = useMe();
  const d = useOnline(me === undefined ? undefined : !!me);
  const friends = useFriends();
  const [open, setOpen] = useState(false);
  const pop = useLivePop();
  /* games: the Games list's own count while this tab has a recent list (the same rule, lib/shownGames.ts, so they
     never disagree), else the server's (social.ts onlineNow: the games the list would show) */
  const listed = useShownGames<{ id: string }>();
  if (!d) return null;
  const f = me ? (friends?.friends ?? []).filter((x) => x.presence.state !== 'offline').length : 0;
  const g = listed && Date.now() - pulseAt('rooms') < 20_000 ? listed.length : d.inGames > 0 ? d.games ?? 1 : 0;
  const words = [`${fullCount(d.online)} online`, f ? plural(f, 'friend', 'friends') : '', g ? `${plural(g, 'game', 'games')} going` : ''].filter(Boolean).join(', ');
  return (
    <>
      <span className="nav-online-wrap" data-testid="nav-online" aria-label={words}>
        <button type="button" className="nav-online-part" {...pop.part('people')} onClick={(e) => pop.tap(e, 'people') && setOpen(true)} aria-haspopup="dialog" aria-label={`${fullCount(d.online)} online: see who`}>
          <span className="live-dot" />
          <IconUser size={14} />
          {/* compact from 1,000 (1.1k, shared/compactCount.ts); the exact number in its name and its hover card */}
          <b className="nav-online-n" data-testid="nav-online-n">{fmtCount(d.online)}</b>
        </button>
        {f > 0 && (
          <Link to="/friends" className="nav-online-part nav-online-friends" data-testid="nav-online-friends" {...pop.part('friends')} onClickCapture={(e) => void pop.tap(e, 'friends')} aria-label={`${plural(f, 'friend', 'friends')} online`}>
            <IconUsers size={14} />
            <b>{fmtCount(f)}</b>
          </Link>
        )}
        {g > 0 && (
          <Link to="/games" className="nav-online-part nav-online-games" data-testid="nav-online-games" {...pop.part('games')} onClickCapture={(e) => void pop.tap(e, 'games')} aria-label={`${plural(g, 'game', 'games')} going: spectate one`}>
            <IconFlag size={14} />
            <b>{fmtCount(g)}</b>
          </Link>
        )}
      </span>
      {pop.at && <LivePop kind={pop.at.kind} anchor={pop.at.el} d={d} signedIn={!!me} onEnter={pop.keep} onLeave={pop.leave} />}
      {open && <OnlineList signedIn={!!me} onClose={() => setOpen(false)} />}
    </>
  );
}

/* Each part of the chip opens its card (ui/livePop.tsx) on hover or keyboard focus, and closes on leaving it (with a
   moment to reach the card), Esc or a click elsewhere. A tap on a touch screen opens it; a second tap on the same part
   goes where the part goes. */
function useLivePop() {
  const [at, setAt] = useState<{ kind: LiveKind; el: HTMLElement } | null>(null);
  const shut = useRef<ReturnType<typeof setTimeout>>();
  const touched = useRef(false);
  const swap = useRef<ReturnType<typeof setTimeout>>();
  const keep = () => clearTimeout(shut.current);
  const leave = () => {
    keep();
    shut.current = setTimeout(() => setAt(null), 180);
  };
  const show = (kind: LiveKind, el: HTMLElement) => {
    keep();
    setAt((a) => (a?.kind === kind && a.el === el ? a : { kind, el }));
  };
  useEffect(() => {
    if (!at) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null);
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && !t.closest('.live-pop, .nav-online-wrap')) setAt(null);
    };
    window.addEventListener('keydown', esc);
    window.addEventListener('pointerdown', away);
    return () => {
      window.removeEventListener('keydown', esc);
      window.removeEventListener('pointerdown', away);
    };
  }, [at]);
  useEffect(() => () => (clearTimeout(shut.current), clearTimeout(swap.current)), []);
  const part = (kind: LiveKind) => ({
    onPointerDown: (e: RPointerEvent) => void (touched.current = e.pointerType === 'touch'),
    /* (with another part's card open, a moment's pause first: passing over a part on the way to the card keeps it) */
    onPointerEnter: (e: RPointerEvent<HTMLElement>) => {
      if (e.pointerType === 'touch') return;
      const el = e.currentTarget;
      clearTimeout(swap.current);
      if (at && at.kind !== kind) swap.current = setTimeout(() => show(kind, el), 160);
      else show(kind, el);
    },
    onPointerLeave: (e: RPointerEvent) => {
      if (e.pointerType === 'touch') return;
      clearTimeout(swap.current);
      leave();
    },
    onFocus: (e: RFocusEvent<HTMLElement>) => e.currentTarget.matches(':focus-visible') && show(kind, e.currentTarget),
    onBlur: (e: RFocusEvent) => !(e.relatedTarget as Element | null)?.closest('.live-pop') && leave(),
    'aria-describedby': at?.kind === kind ? `live-pop-${kind}` : undefined,
  });
  /* a click: true when it should go on (the mouse, or a touch screen's second tap); a first tap opens the card */
  const tap = (e: RMouseEvent<HTMLElement>, kind: LiveKind) => {
    const t = touched.current;
    touched.current = false;
    if (t && at?.kind !== kind) {
      e.preventDefault();
      e.stopPropagation();
      show(kind, e.currentTarget);
      return false;
    }
    setAt(null);
    return true;
  };
  return { at, part, tap, keep, leave };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/* "14 online, 6 in 2 games"; just "3 online" while nobody is playing */
export const onlineLine = (d: { online: number; inGames: number; games?: number }) =>
  `${d.online.toLocaleString()} online${d.inGames ? `, ${d.inGames.toLocaleString()} in ${plural(d.games ?? 1, 'game', 'games')}` : ''}`;

/* each part's card (livePop.tsx), loaded the first time one opens */
const LivePop = lazyPart(() => import('./livePop').then((m) => m.LivePop));

const OnlineList = lazyPart(() => import('./onlineList').then((m) => m.OnlineList));
