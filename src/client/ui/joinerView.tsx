import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { goBack } from '../lib/router';
import { waitClock } from '../lib/playCounts';
import { liveNotice, useUpdateState } from '../lib/updateNotice';
import { bannerText } from '../../shared/updateNotice';
import type { JoinerOut, JoinerPrimary, JoinerQ } from '../lib/joinerPage';
import { Link, Logo } from './bits';
import '../pages/joiner.css';

const JoinerGames = lazy(() => import('./joinerGames'));

const PRIMARY: Record<JoinerPrimary, (q: JoinerQ, o: JoinerOut) => string> = {
  retry: (q, o) => (o.state === 'cancelled' ? (q === 'ranked' ? 'Find a match' : 'Find a game') : 'Retry'),
  game: () => 'Back to game',
  signin: () => 'Sign in',
  casual: () => 'Play casual',
  bots: () => 'Play with bots',
};
const WAITING = new Set(['joining', 'queued', 'found', 'starting']);

/* games: the live games under the card (Casual's wait; `onNewTab`: a row opened in a new tab, rows: fixed rows for the
   dev fixture). cont: the game page's part of the screen (no fade in: it continues the joiner page's). children: under
   the card's lines (the game page's Backup Server time, game/joinWait.tsx) */
interface JoinerGamesOpt {
  onNewTab?: () => void;
  /* the game page's card: a row loads its game as a fresh page (the game page is mounted already), never the game it
     is joining (`skip`) */
  hard?: boolean;
  skip?: string | null;
  rows?: import('../pages/Games').Row[];
}
export function JoinerView({ q, what, o, onAct, notice: forced, now: fixedNow, games, cont, onOut, children }: { q: JoinerQ; what: string; o: JoinerOut; onAct: (p: JoinerPrimary) => void; notice?: string | null; now?: number; games?: JoinerGamesOpt | null; cont?: boolean; onOut?: () => void; children?: ReactNode }) {
  const [mounted] = useState(() => Date.now());
  const [tick, setTick] = useState(() => Date.now());
  const waiting = WAITING.has(o.state);
  useEffect(() => {
    if (!waiting || fixedNow) return;
    const iv = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [waiting, !!fixedNow]);
  const now = fixedNow ?? tick;
  const u = useUpdateState();
  const n = liveNotice(u, now);
  const notice = forced !== undefined ? forced : n ? bannerText(n, now) : null;
  /* (the time waited: World's join time once it answers, the press before that) */
  const since = o.since ?? (o.state === 'joining' ? mounted : undefined);
  const out = onOut ?? (() => goBack('/games'));
  const list: ReactNode = games && waiting ? (
    <Suspense fallback={null}>
      <JoinerGames onNewTab={games.onNewTab} rows={games.rows} hard={games.hard} skip={games.skip} />
    </Suspense>
  ) : null;
  return (
    /* (ranked's ready check: the ranked corner's card sits in the middle of the page and says it all, so the page's own
       card steps out of its way (hidden, its words kept in the page) */
    <div className={`jn jn-${o.state}${q === 'ranked' && o.state === 'found' ? ' jn-behind' : ''}${cont ? ' jn-cont' : ''}${list ? ' jn-has-games' : ''}`} data-testid="joiner" data-q={q} data-state={o.state}>
      <header className="jn-top">
        <Link to="/games" className="jn-logo" aria-label="TagBalls"><Logo size={24} /></Link>
      </header>
      <main className="jn-main" id="main" tabIndex={-1}>
        <div className="jn-card" role={o.state === 'failed' ? 'alert' : 'status'} aria-live="polite">
          {o.state === 'failed' ? (
            <span className="jn-mark jn-x" aria-hidden>!</span>
          ) : waiting ? (
            <span className="lw-orbit jn-orbit" aria-hidden>
              <i className="lw-ball lw-red" />
              <i className="lw-ball lw-blue" />
            </span>
          ) : (
            <span className="jn-mark jn-still" aria-hidden />
          )}
          <p className="jn-what" data-testid="joiner-what">{what}</p>
          <h1 className="jn-head" data-testid="joiner-head" key={o.head}>{o.head}</h1>
          {o.err && <p className="jn-err" data-testid="joiner-err">{o.err}</p>}
          {o.lines.map((l, i) => <p key={i} className="jn-line" data-testid="joiner-line">{l}</p>)}
          {children}
          {/* (Casual's game found has no clock: the game page's card goes on from it; ranked's Starting keeps it) */}
          {since !== undefined && waiting && o.state !== 'found' && !(q === 'casual' && o.state === 'starting') && <p className="jn-clock" data-testid="joiner-clock" aria-label="Time waited">{waitClock(now - since)}</p>}
          {/* (a ready check of this page's own goes here; today the ranked corner's card shows over the page) */}
          {q === 'ranked' && o.state === 'found' && <div className="jn-check" data-testid="joiner-check" />}
          {/* (whether this game counts for your stats: Casual's own switch goes in this slot, the stats worker's
              <StatsSwitch place="play" /> from ui/statsQuick.tsx once that patch is on main; Ranked always counts) */}
          {q === 'casual' && (o.state === 'joining' || o.state === 'queued') && <div className="jn-slot" data-testid="joiner-stats-slot" />}
          {q === 'ranked' && (o.state === 'joining' || o.state === 'queued') && <p className="jn-small" data-testid="joiner-counts">Ranked games always count.</p>}
          <div className="jn-acts">
            {o.primary && <button type="button" className="btn primary" data-testid={`joiner-${o.primary}`} onClick={() => onAct(o.primary!)}>{PRIMARY[o.primary](q, o)}</button>}
            <button type="button" className={`btn${o.primary ? ' ghost' : ''}`} data-testid="joiner-out" onClick={out}>{o.out === 'cancel' ? 'Cancel' : 'Back'}</button>
          </div>
        </div>
        {list}
        {notice && <p className="jn-note" data-testid="joiner-update">{notice}</p>}
      </main>
    </div>
  );
}
