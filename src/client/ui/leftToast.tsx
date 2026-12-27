import { useEffect, useState } from 'react';
import { clearLeft, LEFT_TOAST_MS, useLeftGame } from '../lib/gameKeep';
import { navigate, useLocation } from '../lib/router';
import { isGamePath } from '../lib/social';

const rankedHeldFor = (room: string) => {
  try {
    const v = JSON.parse(localStorage.getItem('tb:rankedSeat') ?? 'null') as { room?: string; until?: number } | null;
    return !!v && v.room === room && (v.until ?? 0) > Date.now();
  } catch {
    return false;
  }
};

export function LeftToast() {
  const left = useLeftGame();
  const path = useLocation();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!left) return;
    const t = setTimeout(() => {
      clearLeft();
      tick((n) => n + 1);
    }, Math.max(0, left.at + LEFT_TOAST_MS - Date.now()));
    return () => clearTimeout(t);
  }, [left]);
  /* (the live region stays on the page, empty, so a screen reader is already listening: a11y) */
  if (!left || Date.now() - left.at > LEFT_TOAST_MS || isGamePath(path) || rankedHeldFor(left.room)) return <div className="stoasts" aria-live="polite" />;
  return (
    <div className="stoasts" aria-live="polite">
      <div className="stoast left-toast" data-testid="left-toast">
        <span>You left the game</span>
        <button type="button" className="btn sm" data-testid="left-rejoin" onClick={() => { const to = left.href; clearLeft(); navigate(to); }}>Rejoin</button>
      </div>
    </div>
  );
}
