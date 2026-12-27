import { useEffect, useState } from 'react';
import { t } from '../../i18n/t/game';
import { restNowRanked, useRanked } from '../lib/rankedLine';
import { clock, rkView } from '../lib/rankedRules';

const noFocus = (e: React.PointerEvent) => e.preventDefault();

export function RankedRest() {
  const s = useRanked();
  const [, tick] = useState(0);
  const v = rkView(s, Date.now());
  const rest = v.k === 'line' ? v.rest : 0;
  useEffect(() => {
    if (rest <= 0) return;
    const iv = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, [rest > 0]);
  if (rest <= 0) return null;
  return (
    <div className="rk-chip" data-testid="rk-rest">
      <b>{t('game.rankedDock.rest')}</b>
      <span className="rk-time" data-testid="rk-rest-time">{clock(rest)}</span>
      <button type="button" className="btn sm" disabled={s.busy} onPointerDown={noFocus} onClick={() => void restNowRanked()} data-testid="rk-rest-now">{t('game.rankedDock.restNow')}</button>
    </div>
  );
}
