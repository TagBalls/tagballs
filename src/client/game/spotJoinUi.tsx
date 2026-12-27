/* Join when a spot opens on screen (game/spotJoinLive.ts): the box in the spectator bar, and the count with its one
   Cancel at the top of the game. Leaving the count alone means joining. */
import { useMemo, useSyncExternalStore } from 'react';
import type { GameClient } from './client';
import { spotJoinFor, type SpotJoinLive } from './spotJoinLive';
import { t } from '../../i18n/t/game';

function useSpot(sj: SpotJoinLive) {
  const sub = useMemo(() => (l: () => void) => sj.subscribe(l), [sj]);
  useSyncExternalStore(sub, () => sj.ver);
  return sj.view();
}

export function SpotJoinToggle({ client }: { client: GameClient }) {
  const sj = spotJoinFor(client);
  const v = useSpot(sj);
  const on = v.state !== 'off';
  const label =
    v.state === 'counting' ? t('game.spotJoin.joiningIn', { n: v.secs })
    : v.state === 'joining' ? t('game.spotJoin.starting')
    : !on ? t('game.spotJoin.label')
    : v.note === 'taken' ? t('game.spotJoin.taken')
    : v.note === 'refused' ? t('game.spotJoin.refused')
    : v.ranked ? t('game.spotJoin.nextGame')
    : t('game.spotJoin.waiting');
  return (
    <label className={`watch-queue${on ? ' on' : ''}${v.note ? ' note' : ''}`} data-testid="join-queue" data-state={v.state} data-note={v.note ?? undefined}>
      <input type="checkbox" checked={on} onChange={(e) => (e.target.checked ? sj.on() : sj.off())} />
      <span>{label}</span>
    </label>
  );
}

export function SpotCountdown({ client }: { client: GameClient }) {
  const sj = spotJoinFor(client);
  const v = useSpot(sj);
  if (v.state !== 'counting' && v.state !== 'joining') return null;
  return (
    <div className="spot-count" role="status" aria-live="assertive" data-testid="spot-count">
      <span className="spot-count-k">{t('game.spotJoin.starting')}</span>
      <b className="spot-count-n">{v.state === 'counting' ? v.secs : ''}</b>
      {v.state === 'counting' && (
        <button className="btn sm" data-testid="spot-cancel" onClick={() => sj.off()}>
          {t('game.spotJoin.cancel')}
        </button>
      )}
    </div>
  );
}
