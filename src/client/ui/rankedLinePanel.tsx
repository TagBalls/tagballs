import { useEffect, useState } from 'react';
import { t } from '../../i18n/t/game';
import { leaveRanked } from '../lib/rankedLine';
import type { RkView } from '../lib/rankedRules';
import { GAME_PATH, panelWords } from '../lib/rankedPanelRules';
import { countText, useRankedSummary } from './rankedSummary';
import type { RankedStatus } from '../../shared/ranked';

const noFocus = (e: React.PointerEvent) => e.preventDefault();

export function RankedLinePanel({ v, rk, path }: { v: Extract<RkView, { k: 'line' }>; rk: RankedStatus | null; path: string }) {
  const sum = useRankedSummary(15_000, true, rk);
  const [, tick] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, []);
  const w = panelWords({ inLine: sum ? countText(sum) : null, n: v.n, waited: v.waited, hint: null });
  /* (a game's page, or a game drawn on this one: the dev local game; one query a second) */
  const game = GAME_PATH.test(path) || !!document.querySelector('.play:not(.rv) > .hud-top');
  const leave = (
    <button type="button" className="btn ghost sm rk-lp-leave" onPointerDown={noFocus} onClick={() => void leaveRanked()} data-testid="rk-lp-leave">
      {t('game.rankedLine.leave')}
    </button>
  );
  if (game) {
    return (
      <div className="rk-lp rk-lp-line" role="status" aria-label={t('game.rankedLine.title')} data-testid="rk-lp" data-at="game">
        <span className="rk-dot live" />
        <b className="rk-lp-t">{t('game.rankedDock.title')}</b>
        <span className="rk-lp-n" data-testid="rk-lp-count">{w.count}</span>
        <span className="rk-lp-time" data-testid="rk-lp-time">{w.time}</span>
        {leave}
      </div>
    );
  }
  return (
    <div className="rk-lp" role="status" aria-label={t('game.rankedLine.title')} data-testid="rk-lp" data-at="page">
      <div className="rk-lp-row">
        <span className="rk-dot live" />
        <b className="rk-lp-t">{t('game.rankedLine.title')}</b>
        <span className="rk-lp-time" data-testid="rk-lp-time">{w.time}</span>
      </div>
      <div className="rk-lp-row">
        <span className="rk-lp-n" data-testid="rk-lp-count">{w.count}</span>
        {leave}
      </div>
      {w.hint && <span className="rk-lp-hint" data-testid="rk-lp-hint">{w.hint}</span>}
    </div>
  );
}
