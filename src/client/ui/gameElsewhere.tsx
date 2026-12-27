import { useState } from 'react';
import { t } from '../../i18n/t/game';
import { findGameTab } from '../lib/gameTabFind';

/* (`other`: the room kept closing this seat soon after it was taken, another device holds it: no tab to find;
   game/seatTabs.ts) */
export function GameElsewhere({ onPlayHere, other = false }: { onPlayHere: () => void; other?: boolean }) {
  const [state, setState] = useState<'idle' | 'looking' | 'found' | 'gone'>('idle');
  const find = async () => {
    setState('looking');
    setState((await findGameTab()) ? 'found' : 'gone');
  };
  return (
    <div className="banner small err game-elsewhere" data-testid="game-elsewhere" data-state={state}>
      <span>{state === 'gone' ? t('game.gameElsewhere.gone') : state === 'found' ? t('game.gameElsewhere.found') : other ? t('game.gameElsewhere.other') : t('game.gameElsewhere.tab')}</span>
      {!other && state !== 'gone' && (
        <button type="button" className="btn sm" data-testid="game-elsewhere-find" disabled={state === 'looking'} onClick={() => void find()}>{t('game.gameElsewhere.find')}</button>
      )}
      <button type="button" className="btn sm" data-testid="game-elsewhere-here" onClick={onPlayHere}>{t('game.gameElsewhere.here')}</button>
    </div>
  );
}
