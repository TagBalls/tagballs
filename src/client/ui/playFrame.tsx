import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ChatView } from './chatPanel';
import { barAutoOf, doorHopNow, useDoorHop, useFrameGame, useGameLive, useGameStage, useReplayHold } from '../lib/playWindow';
import type { GameClient } from '../game/client';
import { getSettings, useSettings, type Action } from '../lib/settings';
import { closeDock, isGamePath, useSocial } from '../lib/social';
import { useChatUnread } from '../lib/chatUnread';
import { onChatAim } from '../lib/editorChat';
import { dockKey, fc, type DockTab } from '../lib/chatDock';
import { startChatBubbles } from '../lib/chatBubbles';
import { cornerOpened, onCornerOpened } from '../lib/cornerPanel';
import { ChatStack, useChatStack } from './chatDock';
import { holdStill, liveFits, settleTitle, stillTitle, TITLE_STEPS, titleStep, titleWas, watchingGame } from '../lib/tabTitle';
import { useBetweenGames } from './nextGame';
import { IconChat } from './icons';
import { useMe } from '../lib/me';
import { useGroup } from '../lib/group';
import { useEditorChat } from '../lib/editorChat';
import { isTouch } from '../lib/device';
import { navigate } from '../lib/router';
import { gameAway, useGameKeep } from '../lib/gameKeep';
import { armFullScreen, fullScreenOk, leaveFullScreen, toggleFullScreen, useFullScreen } from '../lib/fullScreen';
import { pokeDock } from '../lib/cornerDock';
import './playWindow.css';
import { useClickAway } from '../lib/clickAway';
import { motionReduced } from '../lib/motion';

/* the chat panel's own small chunk (never the game's code), fetched on idle once the button shows */
const loadPanel = () => import('./chatPanel');
const ChatPanel = lazy(loadPanel);

/* (the frame's buttons never take focus, so the game's keys never press them) */
const noFocus = (e: { preventDefault(): void }) => e.preventDefault();
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');

/* the top bar pulled down in a game goes back up after this long with nothing of it in use */
const BAR_IDLE_MS = 4000;
/* a fresh entry into a game: the top bar stays down this long before it slides away (a movement key doesn't cut it) */
const BAR_ENTRY_MS = 3000;
/* the Menu button's first-game hint: fully shown with its name this long, once per browser */
const MENU_HINT_MS = 6000;
const MENU_HINT_KEY = 'tb:menuHint';
/* the keys that put a pulled-down top bar away at once: moving and acting in the game */
const PLAY_KEYS: Action[] = ['up', 'down', 'left', 'right', 'action', 'jump', 'boost', 'ability1', 'ability2', 'ability3', 'item', 'throw'];
/* the top bar's own pop-ups drawn outside it (the online list, the online chip's cards): open, the bar stays */
const BAR_POPS = '.ol-scrim, .live-pop';

/* nav: the site's top bar (App.tsx Nav) */
export function PlayFrame({ children, nav }: { children: ReactNode; nav?: ReactNode }) {
  const touch = isTouch();
  /* kept running behind another page (lib/gameKeep.ts): nothing of the frame's reaches the page */
  const { away } = useGameKeep();
  /* the top bar: shown unless a game is being played; the Menu button pulls it down then, and that ends when a game
     starts or ends */
  const stage = useGameStage();
  const [peek, setPeek] = useState(false);
  useEffect(() => setPeek(false), [stage]);
  /* the group's game lines are taken from the start of every game, phones too (lib/groupGameLines.ts; its own chunk,
     loaded on game pages only, so nothing is added to what every page loads first) */
  useEffect(() => void import('../lib/groupGameLines'), []);
  /* at a game's end the bar waits for the winning cap's slow motion and replay (lib/playWindow.ts holdBarForReplay),
     shown once it's done or skipped; with none, as soon as the end is seen. The end is read two frames after the stage
     says so, so the game page's frame loop has held the bar first (the stage is read twice a second, the loop every
     frame) */
  const replayHold = useReplayHold();
  const [endSeen, setEndSeen] = useState(false);
  useEffect(() => {
    if (stage !== 'end') return setEndSeen(false);
    let r = requestAnimationFrame(() => (r = requestAnimationFrame(() => setEndSeen(true))));
    return () => cancelAnimationFrame(r);
  }, [stage]);
  const barAuto = barAutoOf(stage, endSeen, replayHold);
  /* the entry wait: BAR_ENTRY_MS from the first time this frame sees a game connection (lib/playWindow.ts frameGame, a
     new GameClient per game page; its own reconnects and map changes keep it). Kept per connection, so a re-run of the
     effect (back from another page, a dev double run) waits only what's left. Ended with the pointer on the bar or a
     focus in it, it carries on as pulled down (peek), which goes back up as usual. */
  const client = useFrameGame();
  const [held, setHeld] = useState(false);
  const entry = useRef<{ c: GameClient | null; until: number }>({ c: null, until: 0 });
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const barInUse = () => {
    const n = bar.current;
    if (!n) return false;
    return n.matches(':hover') || !!root.current?.querySelector('.pw-peek:hover') || !!n.querySelector(':focus-visible, [aria-expanded="true"]') || !!document.querySelector(BAR_POPS);
  };
  useLayoutEffect(() => {
    if (!client) return;
    /* (through a world door, lib/playWindow.ts doorHop: no entry wait, the bar stays away) */
    if (entry.current.c !== client) entry.current = { c: client, until: performance.now() + (doorHopNow() ? 0 : BAR_ENTRY_MS) };
    const left = entry.current.until - performance.now();
    if (left <= 0) return setHeld(false);
    setHeld(true);
    const t = setTimeout(() => {
      setHeld(false);
      if (barInUse()) setPeek(true);
    }, left);
    return () => clearTimeout(t);
  }, [client]);
  const hop = useDoorHop();
  const barUp = hop ? peek : barAuto || peek || held;
  /* (phones keep the page with no top bar, as before) */
  const hasBar = !!nav && !touch;
  useEffect(() => {
    document.documentElement.classList.toggle('pw-page', !away);
    return () => document.documentElement.classList.remove('pw-page');
  }, [away]);
  /* the chat bubble takes a player card's Message, so the floating box (ui/social.tsx DmDock) stays away */
  useEffect(() => {
    document.documentElement.classList.toggle('pw-chat', !touch && !away);
    return () => document.documentElement.classList.remove('pw-chat');
  }, [touch, away]);
  const live = stage === 'live';
  /* (between games the tab's title counts to the next one instead: ui/nextGame.tsx NextTitle) */
  const between = useBetweenGames();
  /* (and on a game's end screen that waits for its host, when it has two scores to show: lib/tabTitle.ts liveTitle's
     Final; the end of a game that rolls into the next counts to it instead) */
  const ended = stage === 'end';
  const endTitle = ended && !!client && liveFits(client.room?.mode, client.state.teams, client.state.endless, client.room?.sandbox);
  useTitleScroll((live || endTitle) && !away && !between, client, ended);
  /* the Menu button's spot: the top middle of the page, or the nearest spot along the top edge clear of what sits there
     (the score when it's at the top, Settings scoreAtTop; the top left and top right rows on a narrow window), read once
     a second while the button shows and the bar is away (never in the frame loop), written only when it changes */
  const peekShows = hasBar && !barAuto;
  useEffect(() => {
    const el = root.current;
    if (!el || !peekShows) return;
    let was = '';
    const place = () => {
      if (el.querySelector('.pw-peek.open')) return;
      const lo = 0, hi = document.documentElement.clientWidth;
      const mid = (lo + hi) / 2, HALF = 32, GAP = 8;
      const busy = [...el.querySelectorAll('.play .hud-tl > *, .play .hud-tr > *, .play:not(.score-low) .hud-top')]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0 && r.top < 40 && r.bottom > 0);
      const clear = (x: number) => x - HALF >= lo && x + HALF <= hi && busy.every((r) => x + HALF + GAP <= r.left || x - HALF - GAP >= r.right);
      const spots = [mid, ...busy.flatMap((r) => [r.right + GAP + HALF, r.left - GAP - HALF])].filter(clear).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
      const dx = `${Math.round((spots[0] ?? mid) - mid)}px`;
      if (dx !== was) el.style.setProperty('--pw-peek-dx', (was = dx));
    };
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    const seen = new Set<Element>();
    const watch = () => {
      if (!ro) return;
      const now = new Set(el.querySelectorAll('.play .hud-tl > *, .play .hud-tr > *, .play .hud-tr .hud-corner > *, .play .hud-top'));
      for (const e of now) if (!seen.has(e)) { seen.add(e); ro.observe(e); }
      for (const e of seen) if (!now.has(e)) { seen.delete(e); ro.unobserve(e); }
    };
    const moved = (e: TransitionEvent) => { if (e.propertyName === 'translate') place(); };
    place();
    watch();
    const t = setInterval(() => { watch(); place(); }, 1000);
    window.addEventListener('resize', place);
    el.addEventListener('transitionend', moved);
    return () => {
      clearInterval(t);
      ro?.disconnect();
      window.removeEventListener('resize', place);
      el.removeEventListener('transitionend', moved);
    };
  }, [peekShows]);
  /* the Menu button's hint: in a player's first game since there was one layout, it stays fully shown with its name
     for MENU_HINT_MS, then fades like the HUD; stored per browser (no account, no nag): once */
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!peekShows || away) return;
    let seen = true;
    try {
      seen = localStorage.getItem(MENU_HINT_KEY) === '1';
      if (!seen) localStorage.setItem(MENU_HINT_KEY, '1');
    } catch {
      /* no storage: no hint, never a repeated one */
    }
    if (seen) return;
    setHint(true);
    const t = setTimeout(() => setHint(false), MENU_HINT_MS);
    return () => {
      clearTimeout(t);
      setHint(false);
    };
  }, [peekShows, away]);
  /* the top bar pulled down in a game goes back up by itself: after BAR_IDLE_MS with the pointer off it (and off the
     Menu button), no keyboard focus in it and none of its menus, panels or pop-ups open; at once on a key that moves or
     acts in the game (not while typing) or a click in the game. Checked four times a second only while it's pulled
     down, never in the frame loop. (Before: it stayed down until the Menu button was pressed again or the game ended.)
     Not in the lobby, warmup or on the end screen, where the bar is shown by itself (barAuto). */
  useEffect(() => {
    if (!peek || barAuto || !hasBar) return;
    let used = performance.now();
    const t = setInterval(() => {
      if (barInUse()) used = performance.now();
      else if (performance.now() - used >= BAR_IDLE_MS) setPeek(false);
    }, 250);
    const key = (e: KeyboardEvent) => {
      if (typing(e.target) || gameAway()) return;
      const k = getSettings().keys;
      if (PLAY_KEYS.some((a) => k[a]?.includes(e.code))) setPeek(false);
    };
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest || t.closest(`.pw-nav, .pw-peek, ${BAR_POPS}`) || !t.closest('.play')) return;
      setPeek(false);
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    return () => {
      clearInterval(t);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', down, true);
    };
  }, [peek, barAuto, hasBar]);
  /* full screen (lib/fullScreen.ts): back in on the first click or key when it was chosen; out when the game goes behind
     another page or this page closes */
  const fs = useFullScreen();
  useEffect(() => armFullScreen(!away && !touch), [away, touch, fs]);
  /* full screen changed: the bottom-right dock's row again (lib/cornerDock.ts) */
  useEffect(() => {
    pokeDock();
    return pokeDock;
  }, [fs]);
  useEffect(() => {
    if (away) leaveFullScreen();
  }, [away]);
  useEffect(() => () => leaveFullScreen(), []);
  return (
    <div ref={root} className={`pw pw-game${hasBar ? ' pw-has-bar' : ''}${hasBar && barUp ? ' pw-bar' : ''}${hasBar && held ? ' pw-hold' : ''}`}>
      {/* (always in the page, so it slides in and out; hidden, nothing in it takes focus) */}
      {/* (.pw-hold: the entry wait holds the bar down; tests wait for it to end before reading the game's top rows) */}
      {hasBar && <div ref={bar} className={`pw-nav${barUp ? ' up' : ''}`} data-testid="pw-nav" aria-hidden={!barUp}>{nav}</div>}
      <div
        className="pw-window"
        /* a click on the game gives the keys back to it */
        onPointerDownCapture={() => {
          const a = document.activeElement;
          if (a instanceof HTMLElement && a.closest('.pw-pop')) a.blur();
        }}
      >
        {children}
        { }
        {hasBar && !barAuto && (
          <button type="button" className={`pw-peek${peek || held ? ' open' : ''}${hint ? ' hint' : ''}`} onMouseDown={noFocus} data-testid="pw-peek" data-tip="Menu" aria-label="Menu" aria-expanded={peek || held} onClick={(e) => { if (held) { setHeld(false); setPeek(false); } else setPeek((p) => !p); setHint(false); e.currentTarget.blur(); }}>
            <span className="pw-peek-pill">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={peek || held ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
              </svg>
            </span>
          </button>
        )}
        {/* (the game's sound and music: its top right row, left of the netcode badge, ui/muteButton.tsx GameSound) */}
        {!touch && fullScreenOk() && (
          <button
            type="button"
            className={`pw-fs${fs ? ' on' : ''}`} onMouseDown={noFocus}
            data-testid="pw-fs"
            onClick={(e) => {
              toggleFullScreen();
              e.currentTarget.blur();
            }}
            aria-label={fs ? 'Leave full screen' : 'Full screen'}
            aria-pressed={fs}
            title={fs ? 'Leave full screen (Esc)' : 'Full screen'}
          >
            <IconFull out={fs} />
          </button>
        )}
      </div>
      {!touch && <ChatBubble claim />}
    </div>
  );
}

const OPEN_KEY = 'tb:chatOpen';
const readOpen = () => {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
};
const reduced = () => motionReduced();
const SCROLLERS = '.pw-list, .pw-log, .thread-list';

function ChatBubble({ claim, site }: { claim: boolean; site?: boolean }) {
  const me = useMe();
  const grp = useGroup();
  const editing = !!useEditorChat();
  /* someone to talk to: an account (not under 13: server/privacy.ts), a group, an editing session */
  const usable = (!!me && !me.kid) || !!grp.code || editing;
  /* you set Invisible (the account's showOnline off: server/social.ts) */
  const invisible = useSettings().showOnline === false;
  const [open, setOpenState] = useState(readOpen);
  /* opened by a click on this page (not just remembered): a remembered open panel never opens over a match */
  const [openedHere, setOpenedHere] = useState(false);
  const setOpen = (o: boolean) => {
    setOpenState(o);
    if (o) setOpenedHere(true);
    try {
      localStorage.setItem(OPEN_KEY, o ? '1' : '0');
    } catch {
      /* not kept; fine for this visit */
    }
  };
  /* (the game's own button while its page is kept behind another: hidden, never open; the page's button has the chat) */
  const keptAway = useGameKeep().away;
  /* (during a match on the game page the bubbles fold away, and the panel stays shut unless opened here) */
  const playing = useGameLive() && !site;
  const isOpen = open && usable && (!!site || !keptAway) && (!playing || openedHere);
  /* (back to the game page: open or shut as the page's button left it) */
  useEffect(() => {
    if (!site && !keptAway) setOpenState(readOpen());
  }, [keptAway]);
  const [view, setView] = useState<ChatView>({ kind: 'list' });
  const { dock } = useSocial();
  useEffect(() => {
    if (!dock || !claim) return;
    setView({ kind: 'dm', name: dock });
    setOpen(true);
    closeDock();
  }, [dock, claim]);
  const u = useChatUnread();
  /* (not the game's whispers: those are the game's chat) */
  const unread = u.dm + u.group + u.editor + fc.n;
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLButtonElement>(null);
  /* opened on a channel from elsewhere (a player card's Message, Enter in the editor: lib/editorChat.ts openChatOn) */
  useEffect(() => onChatAim((a) => {
    /* (the game's bubble while its page is behind another: the page's own bubble takes it) */
    if (!site && gameAway()) return;
    if (a && a.kind !== 'game') setView(a);
    setOpen(true);
    /* the cursor in its box once the panel is in (it may still be loading) */
    let tries = 0;
    const focus = () => {
      const box = panel.current?.querySelector<HTMLElement>('[data-pw-input], .thread-compose textarea');
      if (box) box.focus();
      else if (++tries < 20) setTimeout(focus, 50);
    };
    setTimeout(focus, 0);
  }), []);
  /* the panel in the page (once opened) and its fade: shown, then `in` on the next frame; out, then hidden */
  const [mounted, setMounted] = useState(isOpen);
  const [shown, setShown] = useState(isOpen);
  const [fadeIn, setFadeIn] = useState(isOpen);
  const scrolls = useRef(new Map<Element, number>());
  useEffect(() => {
    if (isOpen) {
      void loadPanel();
      setMounted(true);
      setShown(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setFadeIn(true)));
      return () => cancelAnimationFrame(r);
    }
    setFadeIn(false);
    /* (where each list was scrolled, put back when it shows again: hidden lists lose it) */
    scrolls.current = new Map([...(panel.current?.querySelectorAll(SCROLLERS) ?? [])].map((el) => [el, el.scrollTop]));
    const a = document.activeElement;
    if (a instanceof HTMLElement && panel.current?.contains(a)) a.blur();
    const t = setTimeout(() => setShown(false), reduced() ? 0 : 160);
    return () => clearTimeout(t);
  }, [isOpen]);
  useLayoutEffect(() => {
    if (!shown) return;
    for (const [el, top] of scrolls.current) if (el.isConnected) el.scrollTop = top;
    const pinned = (b: HTMLElement) => {
      for (let e: HTMLElement | null = b; e && e !== document.body; e = e.parentElement) {
        const p = getComputedStyle(e).position;
        if (p === 'fixed' || p === 'sticky') return true;
      }
      return false;
    };
    const fit = () => {
      const el = panel.current;
      if (!el) return;
      el.style.removeProperty('--cp-lift');
      const r = el.getBoundingClientRect();
      let lift = 0;
      for (const b of document.querySelectorAll<HTMLElement>('.btn.primary, .end-chat form, .end-chat .qc-end-wrap')) {
        if (b.closest('.pw-pop, [inert], [hidden]') || b.closest('.game-keep.away')) continue;
        const q = b.getBoundingClientRect();
        const small = b.matches('.btn.primary') && (q.width < 60 || q.height < 24);
        if (small || q.width === 0 || q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom) continue;
        const endChat = b.matches('.end-chat form, .end-chat .qc-end-wrap');
        if ((!endChat && q.top < (r.top + r.bottom) / 2) || !(b.matches('.lb-start') || pinned(b))) continue;
        const need = Math.ceil(r.bottom - q.top + 8);
        /* (the quick chat row only while that still leaves enough of the panel: else the typing box's lift alone) */
        if (b.matches('.qc-end-wrap') && innerHeight - 140 - need < 240) continue;
        lift = Math.max(lift, need);
      }
      /* (only while enough of the panel is left to chat in) */
      if (lift && innerHeight - 140 - lift >= 240) el.style.setProperty('--cp-lift', `${lift}px`);
    };
    fit();
    window.addEventListener('resize', fit);
    const t = setInterval(fit, 1000);
    return () => {
      window.removeEventListener('resize', fit);
      clearInterval(t);
    };
  }, [shown]);
  /* fetched on idle once the button shows, so the first open draws at once */
  useEffect(() => {
    if (!usable) return;
    const idle = 'requestIdleCallback' in window;
    const t = idle ? requestIdleCallback(() => void loadPanel()) : window.setTimeout(() => void loadPanel(), 1500);
    return () => (idle ? cancelIdleCallback(t) : clearTimeout(t));
  }, [usable]);
  /* closes on a click outside it (not on a player card or a dialog it opened) and on Esc outside a game in play
     (lib/clickAway.ts, the joiner's panel's too) */
  useClickAway(isOpen, () => [root.current], () => setOpen(false));
  /* active chats (lib/chatDock.ts): this account's, kept in this browser; new ones as messages come (lib/chatBubbles.ts) */
  useEffect(() => startChatBubbles(), []);
  /* the bottom-right dock places its row by whether this button shows (lib/cornerDock.ts) */
  useEffect(() => {
    pokeDock();
    return pokeDock;
  }, [usable]);
  /* one corner panel at a time: the joiner's opening shuts this one, this one opening says so */
  useEffect(() => onCornerOpened('chat', () => setOpen(false)), []);
  useEffect(() => {
    if (isOpen) cornerOpened('chat');
  }, [isOpen]);
  const openKey = isOpen && view.kind !== 'list' ? dockKey(view) : null;
  const st = useChatStack(openKey, playing);
  const stack = (site || !keptAway) && (st.shown.length > 0 || st.folded > 0);
  /* signed out (a guest, "Some Ball"): the same button, and a click says to sign in (GuestChatBubble); accounts under 13
     and a page still asking who you are: nothing */
  if (!usable) return me === null && (site || !keptAway) ? <GuestChatBubble /> : null;
  const close = () => setOpen(false);
  /* a bubble: its chat in the panel; the open one's folds the panel (the bubble stays) */
  const pick = (t: DockTab) => {
    if (openKey === t.key) return close();
    if (t.aim.kind !== 'game') setView(t.aim);
    setOpen(true);
  };
  return (
    <div ref={root} className={`pw-pop${isOpen ? ' open' : ''}${stack ? ' has-stack' : ''}`}>
      {mounted && (
        <div
          ref={panel}
          className={`pw-pop-panel cp${fadeIn ? ' in' : ''}`}
          hidden={!shown}
          data-testid="pw-pop-panel"
          role="dialog"
          aria-label="Chat"
          aria-hidden={!isOpen}
          /* (React 18 has no inert prop: the attribute itself) */
          {...(isOpen ? {} : { inert: '' })}
          onKeyDownCapture={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            e.preventDefault();
            close();
            /* (keyboard, on a site page: back to the bubble that opened it, not lost on the page; a11y) */
            if (site) setTimeout(() => bubble.current?.focus(), 0);
          }}
          onMouseDown={(e) => {
            /* buttons don't take focus, so the game's keys (Space, Enter) never press them */
            if ((e.target as HTMLElement).closest('button, a, [role="button"]')) e.preventDefault();
          }}
        >
          <Suspense fallback={<PanelLoading onClose={close} />}>
            <ChatPanel shown={isOpen} view={view} setView={setView} onMin={close} />
          </Suspense>
        </div>
      )}
      {/* (the game's corner while its page is behind another: the page's own corner has them) */}
      {stack && <ChatStack st={st} openKey={openKey} onPick={pick} onMore={() => { setView({ kind: 'list' }); setOpen(true); }} />}
      <button
        type="button"
        ref={bubble}
        className={`pw-bubble${unread ? '' : ' quiet'}`} onMouseDown={noFocus}
        data-testid="pw-bubble"
        onClick={(e) => {
          /* (from the keyboard, Enter or Space: detail 0) */
          const kb = e.detail === 0 && site;
          if (isOpen && view.kind === 'list') setOpen(false);
          else {
            setView({ kind: 'list' });
            setOpen(true);
            /* (keyboard: into the panel, so Tab goes through the chats; a11y) */
            if (kb) {
              let tries = 0;
              const into = () => {
                const p = panel.current;
                if (p && !p.hidden && !p.hasAttribute('inert')) {
                  if (!p.hasAttribute('tabindex')) p.tabIndex = -1;
                  p.focus();
                } else if (++tries < 20) setTimeout(into, 50);
              };
              setTimeout(into, 0);
            }
          }
          if (!kb) e.currentTarget.blur();
        }}
        aria-label={isOpen && view.kind === 'list' ? 'Close chat' : unread ? `Chat, ${unread} unread` : 'Chat'}
        aria-expanded={isOpen}
        title="Chat"
      >
        <IconChat size={20} />
        {unread > 0 && <span className="count-badge" data-testid="pw-bubble-unread">{unread > 99 ? '99+' : unread}</span>}
        {/* (Invisible on: said here too, so it's never a hidden state) */}
        {!!me && !me.kid && invisible && <span className="pdot p-invisible" role="img" aria-label="You're invisible" title="You're invisible" data-testid="pw-invisible" />}
      </button>
    </div>
  );
}

/* the panel's frame while its code comes in (rare: it's fetched on idle): the same head, so nothing jumps */
function PanelLoading({ onClose }: { onClose: () => void }) {
  return (
    <header className="cp-head">
      <b className="cp-title list">Chat</b>
      <button type="button" className="cp-ico" onClick={onClose} aria-label="Minimize" title="Minimize">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden><path d="M6 17h12" /></svg>
      </button>
    </header>
  );
}

/* corners out (full screen) or in (leave it) */
const IconFull = ({ out }: { out: boolean }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={out ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'} />
  </svg>
);
function useTitleScroll(live: boolean, client: GameClient | null, ended: boolean) {
  const c = useRef(client);
  c.current = client;
  const end = useRef(ended);
  end.current = ended;
  useEffect(() => {
    if (!live) return;
    /* (the page's own title, without the count to the next game) */
    const was = titleWas(document.title);
    const watch = () => watchingGame(c.current?.me, location.pathname, location.search);
    /* (still: the game's live line when it has one, lib/tabTitle.ts liveTitle, put up by the clock's update) */
    const still = () => {
      holdStill(c.current, watch);
      document.title = stillTitle(watch(), c.current);
    };
    let i = 0;
    let t: ReturnType<typeof setInterval> | undefined;
    const settled = () => {
      still();
      /* (only the game's own titles change, so another title put up meanwhile stays: game/spotJoinLive.ts's count) */
      t = setInterval(() => settleTitle(watch(), c.current), 1000);
    };
    if (end.current) settled();
    else {
      document.title = titleStep(0, watch());
      t = setInterval(() => {
        /* (the game over: the roll stops there and the still title shows its Final) */
        i = end.current ? TITLE_STEPS : i + 1;
        if (i < TITLE_STEPS) return void (document.title = titleStep(i, watch()));
        clearInterval(t);
        settled();
      }, 400);
    }
    return () => {
      clearInterval(t);
      holdStill(null);
      document.title = was;
    };
  }, [live]);
}

function GuestChatBubble() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  /* (closes on a click outside and on Esc, as the chat and looking panels: lib/clickAway.ts) */
  useClickAway(open, () => [root.current], () => {
    /* (keyboard: focus in the panel goes back to the bubble, not lost on the page; a11y) */
    const back = !!root.current?.querySelector('.pw-guest')?.contains(document.activeElement);
    setOpen(false);
    if (back) setTimeout(() => root.current?.querySelector<HTMLElement>('.pw-bubble')?.focus(), 0);
  });
  const signIn = `/account?next=${encodeURIComponent(location.pathname + location.search)}`;
  const inGame = isGamePath();
  return (
    <div ref={root} className={`pw-pop${open ? ' open' : ''}`}>
      {open && (
        <div className="pw-pop-panel pw-guest in" role="dialog" aria-label="Chat" data-testid="pw-guest">
          <p>Sign in to chat with friends</p>
          {inGame ? (
            <a className="btn primary sm" href={signIn} target="_blank" rel="noopener" data-testid="pw-guest-signin" onClick={() => setOpen(false)}>Sign in</a>
          ) : (
            <button type="button" className="btn primary sm" data-testid="pw-guest-signin" onClick={() => { setOpen(false); navigate(signIn); }}>Sign in</button>
          )}
        </div>
      )}
      <button
        type="button"
        className="pw-bubble quiet" onMouseDown={noFocus}
        data-testid="pw-bubble"
        onClick={(e) => {
          setOpen((o) => !o);
          /* (from the keyboard, Enter or Space: focus stays, and moves to Sign in once it shows; a11y) */
          if (e.detail !== 0) e.currentTarget.blur();
          else if (!open) setTimeout(() => root.current?.querySelector<HTMLElement>('[data-testid="pw-guest-signin"]')?.focus(), 0);
        }}
        aria-label="Chat"
        aria-expanded={open}
        title="Chat"
      >
        <IconChat size={20} />
      </button>
    </div>
  );
}

export function SiteChatBubble() {
  const me = useMe();
  /* (whose bubbles: followed from the first page on, so a sign-out clears them even with no chat button) */
  useEffect(() => startChatBubbles(), []);
  const touch = isTouch();
  /* (a guest has the button too, which only says to sign in: GuestChatBubble) */
  const shows = me !== undefined && !me?.kid && !touch;
  useEffect(() => {
    if (!shows) return;
    document.documentElement.classList.add('site-bubble');
    return () => document.documentElement.classList.remove('site-bubble');
  }, [shows]);
  /* (accounts under 13 have no site chat: server/privacy.ts) */
  if (!shows) return null;
  return (
    <div className="pw site-pop">
      <ChatBubble claim={false} site />
    </div>
  );
}
