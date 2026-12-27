import { useEffect, useRef, useState } from 'react';
import { canEndGame } from '../lib/group';
import { IconOut } from './icons';
import { moveIn, useMenuRows } from './navDrop';
import { endKept, leavingGame, useGameKeep } from '../lib/gameKeep';
import { useFrameGame } from '../lib/playWindow';
import { isGamePath } from '../lib/social';
import { navigate } from '../lib/router';
import { leaveGame } from '../lib/returnTo';
import { plainClick } from '../lib/navClick';
import { IconPlay } from './icons';
import { TICK_RATE } from '../../shared/constants';
import { nextStart, type NextGameView } from '../lib/nextStart';
import { useSettings } from '../lib/settings';

const clock = (ticks: number) => {
  const s = Math.max(0, Math.ceil(ticks / TICK_RATE));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/* Leave game was just picked: the page it leaves for has its own top bar, whose Play menu then sits under the pointer.
   Hovering doesn't open its menu until the pointer has left it once, for a few seconds (a leave dropped the menu over
   Home; a leave by keyboard mustn't spoil a later hover). */
let leftUnder = 0;

export function NavPlay({ path, prefetch }: { path: string; prefetch?: () => void }) {
  const keep = useGameKeep();
  const game = useFrameGame();
  /* (the Play button's tip names the game it plays: Settings playMode, kept by lib/playLine.ts) */
  useSettings();
  const [, tick] = useState(0);
  const here = isGamePath(path);
  const inGame = !!game && !!game.room && !game.closed && !!keep.href;
  /* the button's state: Back with a game behind this page, else Play; on a game's page (always, connected or not) it
     reads Play and its menu starts with Leave game */
  const mode: 'here' | 'back' | 'play' = here ? 'here' : inGame ? 'back' : 'play';
  /* the score and clock, twice a second (never with the game's frames) */
  useEffect(() => {
    if (!inGame) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [inGame]);
  const b = mode === 'back' && game ? navBadge(game) : { text: '', starting: false };
  const badge = b.text;
  const pulse = b.starting;
  const [menu, setMenu] = useState(false);
  const hover = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /* (the rows' file, loaded on the first hover or press, or once the page has settled: ui/navDrop.tsx) */
  const Rows = useMenuRows(menu);
  /* opened by a press: the first row takes focus once drawn */
  const focusFirst = useRef(false);
  useEffect(() => {
    if (menu && Rows && focusFirst.current) {
      focusFirst.current = false;
      items()[0]?.focus();
    }
  }, [menu, Rows]);
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setMenu(false);
    /* Esc closes it wherever the focus is */
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setMenu(false);
      byHover.current = false;
      caret.current?.focus();
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc, true);
    };
  }, [menu]);
  /* opened by hovering (a click on the caret then keeps it open instead of shutting it) */
  const byHover = useRef(false);
  /* after a click on Play itself, hovering doesn't open the menu over the page it opened until the pointer leaves */
  const clicked = useRef(false);
  const later = (v: boolean, ms: number) => {
    clearTimeout(hover.current);
    if (v && clicked.current) return;
    hover.current = setTimeout(() => {
      byHover.current = v;
      setMenu(v);
    }, ms);
  };
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setMenu(false);
      caret.current?.focus();
      return;
    }
    moveIn(list.current, e);
  };
  /* the first row takes focus (once the rows' file is here, if it isn't yet) */
  const focus0 = () => requestAnimationFrame(() => (Rows ? items()[0]?.focus() : (focusFirst.current = true)));
  const endable = inGame && game && canEndGame(game);
  const item = (key: string, icon: React.ReactNode, label: string, onClick: () => void, cls = '') => (
    <button key={key} type="button" role="menuitem" className={cls || undefined} data-testid={`play-menu-${key}`} onClick={onClick}>{icon}<span>{label}</span></button>
  );
  /* Leave game on the game's page: the router asks a seated player in a live game first (pages/Play.tsx's guard,
     App.tsx LeaveConfirm: a ranked game's lock warning, a leave that counts as a loss) */
  const leave = () => {
    setMenu(false);
    leftUnder = Date.now();
    leavingGame();
    leaveGame('/');
  };
  const press = () => {
    if (mode === 'back') return navigate(keep.href);
    /* (the Casual joiner, JOINER2_LIVE, too: the Play page, whose Casual card is the joiner's entry, ui/playCards.tsx) */
    /* (on the Play page already: its first press, Casual, takes the focus, as when the page opens from here) */
    if (location.pathname + location.search === '/games') return void document.querySelector<HTMLElement>('[data-testid=games-play-now]')?.focus({ preventScroll: true });
    navigate('/games');
  };
  const label = mode === 'back' ? 'Back to game' : 'Play';
  const tip = mode === 'back' ? 'Back to your game' : 'Play: games and groups';
  return (
    <span className="nav-play-slot">
    <div
      className={`nav-playbox${menu ? ' open' : ''}${mode === 'back' ? ' live' : ''}`}
      ref={box}
      data-state={mode}
      onPointerEnter={(e) => e.pointerType === 'mouse' && mode !== 'here' && Date.now() - leftUnder > 3000 && later(true, 160)}
      onPointerLeave={(e) => {
        clicked.current = false;
        leftUnder = 0;
        if (e.pointerType === 'mouse' && (byHover.current || !menu)) later(false, 260);
      }}
    >
      <a
        href={mode === 'back' ? keep.href : '/games'}
        className="nav-playgo"
        data-testid="nav-play"
        data-tip={tip}
        aria-label={mode === 'back' ? `Back to game, ${badge}` : tip}
        onPointerEnter={prefetch}
        onFocus={prefetch}
        onClick={(e) => {
          if (mode !== 'back' && !plainClick(e)) return;
          e.preventDefault();
          clicked.current = true;
          clearTimeout(hover.current);
          setMenu(false);
          press();
        }}
      >
        <IconPlay size={16} />
        <span className="nav-play-label">
          <span className="nav-play-word">{label}</span>
        </span>
        {mode === 'back' && badge && (
          <b className={`nav-ingame${pulse ? ' pulse' : ''}`} data-testid="nav-ingame">
            <i aria-hidden />
            {badge}
          </b>
        )}
      </a>
      { }
      <button
          ref={caret}
          type="button"
          className="nav-play-caret"
          data-testid="nav-play-menu"
          aria-haspopup="menu"
          aria-expanded={menu}
          aria-label="More ways to play"
          onClick={() => {
            clearTimeout(hover.current);
            const opening = !menu || byHover.current;
            if (menu && byHover.current) byHover.current = false;
            else setMenu((m) => !m);
            if (opening) focus0();
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setMenu(true);
              focus0();
            }
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
        </button>
      {menu && (
        <div className="nav-menu nav-more-menu nav-play-menu" role="menu" aria-label="Play" ref={list} onKeyDown={keys} data-testid="nav-play-list">
          {mode === 'here' && (
            <>
              {item('leave', <IconOut size={16} />, 'Leave game', leave)}
              <hr />
            </>
          )}
          {mode === 'back' && (
            <>
              {/* (from another page the kept game ends and you stay where you are; the seat goes at once) */}
              {item('leave', <IconOut size={16} />, 'Leave game', () => { setMenu(false); endKept(); })}
              {endable && item('end', <IconX16 />, game!.state.phase === 'countdown' ? 'Cancel start' : 'End game', () => { setMenu(false); game!.send({ t: 'endGame' }); })}
              <hr />
            </>
          )}
          { }
          {Rows && <Rows id="play" path={path} pick={() => setMenu(false)} />}
        </div>
      )}
    </div>
    </span>
  );
}

const IconX16 = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
);
function navBadge(game: NextGameView & { state: { score?: [number, number] }; players: Map<number, { bot?: boolean; spare?: boolean }>; you: number }): { text: string; starting: boolean } {
  const st = game.state;
  const next = nextStart(game);
  if (next) return { text: `${next.label} ${next.clock}`, starting: next.label === 'Starts' || next.secs <= 5 };
  const left = st.phaseEnds ? st.phaseEnds - game.serverTickNow(performance.now()) : 0;
  const score = `${st.score?.[0] ?? 0}–${st.score?.[1] ?? 0}`;
  if (st.phase === 'countdown') return { text: 'Starting', starting: true };
  if (st.phase === 'playing' || st.phase === 'overtime') return { text: `${score}${left > 0 ? ` · ${clock(left)}` : st.phase === 'overtime' ? ' · OT' : ''}`, starting: false };
  const alone = ![...game.players.entries()].some(([id, p]) => id !== game.you && !p.bot && !p.spare);
  if (st.phase === 'ended') return { text: score, starting: false };
  if (left > 0) return { text: `Starts ${clock(left)}`, starting: left <= 5 * TICK_RATE };
  return { text: alone ? 'Waiting' : 'Lobby', starting: false };
}
