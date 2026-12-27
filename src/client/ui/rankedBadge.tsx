import { useEffect } from 'react';
import { t } from '../../i18n/t/game';
import { useRanked } from '../lib/rankedLine';
import { rkView } from '../lib/rankedRules';
import './rankedDock.css';
import './ratedBadge.css';

/* the room's state says ranked (dev builds: a browser test marks a local game ranked with globalThis.__TB_RANKED_GAME,
   scripts/ranked-ui-e2e.mjs) */
export const isRankedGame = (st: { ranked?: boolean } | null | undefined) =>
  !!st?.ranked || (!!import.meta.env?.DEV && (globalThis as { __TB_RANKED_GAME?: boolean }).__TB_RANKED_GAME === true);

export function RankedCountQuiet() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('rk-quiet');
    return () => root.classList.remove('rk-quiet');
  }, []);
  return null;
}

/* (the rated badge's gold pill, ui/ratedBadge.css .ranked-badge.on, so both read the same; not a button: nothing to open) */
export function RankedMatchBadge({ end }: { end?: boolean }) {
  return (
    <span className={`ranked-badge on rk-badge${end ? ' end' : ''}`} data-testid={end ? 'rk-badge-end' : 'rk-badge'}>
      <span className="rk-pill">
        <svg width={11} height={11} viewBox="0 0 24 24" aria-hidden><path d="M12 3.2l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z" fill="currentColor" /></svg>
        {t('game.rankedBadge.label')}
      </span>
    </span>
  );
}

/* someone is joining your side: shown until they are in the room */
export function RankedJoining() {
  const v = rkView(useRanked(), Date.now());
  if (v.k !== 'play' || !v.join) return null;
  return <div className="empty-tip rk-joining" role="status" data-testid="rk-joining">{t('game.rankedBadge.joining')}</div>;
}

/* the forfeit vote of a ranked game (Play.tsx ConcedeTip): the question, the count and the button */
export const forfeitAsk = (n: number, need: number) => t('game.rankedBadge.forfeitCount', { n, need });
export const forfeitOffer = () => t('game.rankedBadge.forfeitOffer');
export const forfeitButton = () => t('game.rankedBadge.forfeit');
