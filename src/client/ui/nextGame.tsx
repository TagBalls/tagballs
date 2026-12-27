import { useEffect, useState } from 'react';
import { useFrameGame } from '../lib/playWindow';
import { nextStart, type NextStart } from '../lib/nextStart';
import { countTitle, titleBase } from '../lib/tabTitle';

function useTicker(game: ReturnType<typeof useFrameGame>) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!game) return;
    let had = !!nextStart(game);
    const go = () => {
      const has = !!nextStart(game);
      if (has || had) bump((n) => n + 1);
      had = has;
    };
    const t = setInterval(go, 250);
    const seen = () => bump((n) => n + 1);
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [game]);
}

function useNextStart(): NextStart | null {
  const game = useFrameGame();
  useTicker(game);
  return nextStart(game);
}

/* only whether there's a count, for a part that mustn't draw four times a second (ui/playFrame.tsx) */
export function useBetweenGames(): boolean {
  const game = useFrameGame();
  const [on, setOn] = useState(() => !!nextStart(game));
  useEffect(() => {
    if (!game) {
      setOn(false);
      return;
    }
    const check = () => setOn(!!nextStart(game));
    check();
    const t = setInterval(check, 250);
    return () => clearInterval(t);
  }, [game]);
  return on;
}

/* The tab's title between games: "Next 0:22 · <the page's title>", then "Starts 0:08 · ..."; in the last 5 seconds it
   flashes, swapping each second with "*** STARTS 0:05 ***". The page's own title comes back once the game starts
   or the game is gone. Mounted once, beside the kept game (App.tsx). */
export function NextTitle() {
  const n = useNextStart();
  const on = !!n;
  /* (by the second, not the clock: a background tab's timers run once a second, and it still flashes there) */
  const loud = !!n && n.secs <= 5 && n.secs % 2 === 1;
  const text = n ? countTitle(n.label, n.clock, loud) : '';
  useEffect(() => {
    if (!on) return;
    return () => {
      document.title = titleBase(document.title);
    };
  }, [on]);
  useEffect(() => {
    if (!text) return;
    const base = titleBase(document.title);
    document.title = loud ? text : `${text} · ${base}`;
  }, [text]);
  return null;
}

/* beside Back to your game: the time to the next game, between games */
export function KeptNext() {
  const n = useNextStart();
  if (!n) return null;
  return (
    <span className={`kept-next${n.secs <= 5 ? ' soon' : ''}`} data-testid="kept-next" aria-label={`${n.label === 'Starts' ? 'Starts in' : 'Next game in'} ${n.secs} seconds`}>
      {n.clock}
    </span>
  );
}
