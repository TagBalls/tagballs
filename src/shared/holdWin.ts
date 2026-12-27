import { ruleValue, type Rules } from './rules';

type HoldWin = 'off' | 'longest' | 'half';

/* the rule a game plays by: the custom rule, else the map's */
export function holdWinOf(rules: Rules | undefined, map: { holdWin?: number } | null | undefined): HoldWin {
  const v = Math.round(ruleValue(rules, 'holdWin') || 0);
  if (v === 1) return 'off';
  if (v === 2) return 'longest';
  if (v === 3) return 'half';
  return map?.holdWin === 2 ? 'half' : map?.holdWin === 1 ? 'longest' : 'off';
}

