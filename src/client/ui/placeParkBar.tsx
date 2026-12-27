/* Back to <place> under the top bar while a Hangout place is still held behind you (lib/placePark.ts) and this page is
   not a game: you left the game you went to from it, and your ball still idles there. Back goes to that copy and takes
   the ball over; the x leaves the place. Not while a game is kept away (its own banner, ui/gameReturnBanner.tsx). The
   park ends by itself after PARK_MAX_MS, or when the room lets the place go (checked every few seconds here). */
import { useEffect, useSyncExternalStore } from 'react';
import { dropParked, onParked, parkedNow, parkedPlace } from '../lib/placePark';
import { gameAway, onGameAway } from '../lib/gameKeep';
import { navigate, useLocation } from '../lib/router';
import { isGamePath } from '../lib/social';
import { IconPlay } from './icons';
import './gameReturn.css';

const CHECK_MS = 3000;

export function PlaceParkBar() {
  const path = useLocation();
  const p = useSyncExternalStore(onParked, parkedNow);
  const away = useSyncExternalStore(onGameAway, gameAway);
  /* (a parked client the room closed, a kick or an idle-out, is let go by parkedPlace) */
  useEffect(() => {
    if (!p) return;
    const t = setInterval(() => parkedPlace(), CHECK_MS);
    return () => clearInterval(t);
  }, [p]);
  if (!p || away || isGamePath(path)) return null;
  const name = p.place.name || 'Hangout';
  return (
    <div className="grb-bar" role="status" data-testid="place-park">
      <span className="grb-dot" aria-hidden />
      <button type="button" className="btn sm primary grb-go" data-testid="place-park-back" onClick={() => navigate(p.href)}>
        <IconPlay size={14} />
        {`Back to ${name}`}
      </button>
      <button type="button" className="grb-x" aria-label={`Leave ${name}`} data-testid="place-park-x" onClick={dropParked}>
        <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
  );
}
