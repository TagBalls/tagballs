import { useEffect } from 'react';
import { backToGame, dismissReturn, stayHere, useReturnBanner, useStartsIn } from '../lib/gameReturn';
import { IconPlay } from './icons';
import './gameReturn.css';

const AFTER_KICKOFF_MS = 4000;

export function GameReturnBanner() {
  const shown = useReturnBanner();
  const t = useStartsIn(!!shown);
  const started = !!t && t.phase !== 'countdown';
  const warn = !!shown?.switchAt;
  useEffect(() => {
    if (!shown || !started || warn) return;
    const id = setTimeout(dismissReturn, AFTER_KICKOFF_MS);
    return () => clearTimeout(id);
  }, [shown?.at, started, warn]);
  if (!shown || !t) return null;
  const text = started ? (warn ? 'Your game started · taking you there' : 'Your game started') : `Game starting in ${t.secs}${warn ? ' · taking you there' : ''}`;
  return (
    <div className={`grb-bar${warn ? ' warn' : ''}`} role="status" data-testid="game-return" data-warn={warn ? '1' : undefined}>
      <span className="grb-dot" aria-hidden />
      <span className="grb-text" data-testid="game-return-text">{text}</span>
      <button type="button" className="btn sm primary grb-go" data-testid="game-return-go" onClick={backToGame}>
        <IconPlay size={14} />
        {warn ? 'Go now' : 'Back to game'}
      </button>
      {warn && (
        <button type="button" className="btn sm grb-stay" data-testid="game-return-stay" onClick={stayHere}>
          Stay here
        </button>
      )}
      <button type="button" className="grb-x" aria-label={warn ? 'Stay here' : 'Close'} data-testid="game-return-x" onClick={warn ? stayHere : dismissReturn}>
        <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
  );
}
