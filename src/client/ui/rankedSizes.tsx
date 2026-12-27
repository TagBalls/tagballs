import { t } from '../../i18n/t/game';
import { RANKED, rankedSizesOf, takesOne, takesTeam } from '../../shared/ranked';
import { RANKED_FAIR_LIVE } from '../../shared/rankedFair';
import { rankedSizes, setRankedSizes, useRanked } from '../lib/rankedLine';
import { rkView, type RkSummaryView } from '../lib/rankedRules';
import './rankedSizes.css';

export function RankedSizesPick() {
  const s = useRanked();
  const sz = rankedSizes(s);
  const team = takesTeam(sz), one = takesOne(sz);
  return (
    <fieldset className="rk-sizes" data-testid="rk-sizes" data-sz={sz} disabled={s.busy}>
      <legend>{t('game.rankedPanel.sizes')}</legend>
      <label>
        <input type="checkbox" data-testid="rk-size-team" checked={team} disabled={team && !one} onChange={(e) => void setRankedSizes(rankedSizesOf(e.target.checked, one))} />
        {RANKED_FAIR_LIVE ? t('game.rankedPanel.sizeTeamFair') : t('game.rankedPanel.sizeTeam')}
      </label>
      <label>
        <input type="checkbox" data-testid="rk-size-one" checked={one} disabled={one && !team} onChange={(e) => void setRankedSizes(rankedSizesOf(team, e.target.checked))} />
        {t('game.rankedPanel.sizeOne')}
      </label>
    </fieldset>
  );
}

/* (sum: the summary as this player sees it; shown only in line, team games only, nothing forming, a minute in) */
export function RankedAddOne({ sum }: { sum: RkSummaryView | null }) {
  const s = useRanked();
  const v = rkView(s, Date.now());
  if (v.k !== 'line' || rankedSizes(s) !== 'team' || !sum || sum.k === 'form' || sum.k === 'fill' || sum.k === 'seat' || v.waited < RANKED.openAfterMs / 1000) return null;
  return (
    <button type="button" className="rk-add1" data-testid="rk-add-one" disabled={s.busy} onClick={() => void setRankedSizes('both')}>
      {t('game.rankedPanel.addOne')}
    </button>
  );
}
