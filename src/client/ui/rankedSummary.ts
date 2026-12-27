import { t } from '../../i18n/t/game';
import { clock, rkNear, rkSummary, type RkSummaryView } from '../lib/rankedRules';
import type { RankedStatus } from '../../shared/ranked';
import { usePulse, usePulseNeed } from '../lib/pulse';
import { keptPings } from '../lib/regionPing';
import type { WaitView } from '../../shared/waiting';
import type { RankedFamily, RankedSizes } from '../../shared/ranked';
import { summaryOfGame } from '../lib/rankedGames';
/* a ranked game's name as players see it */
export const rankedGameName = (g: RankedFamily) => (g === 'egg' ? t('game.rankedPanel.gameEgg') : g === 'duel' ? t('game.rankedPanel.gameDuel') : t('game.rankedPanel.gameCapture'));

/* (Match sizes, `rk`: your line status; in line, World's numbers for your own choice; out of line, the team games
   view everyone sees. game: Eggball's or Duel's from the poll's rsg, lib/rankedGames.ts, which have no size choice;
   Capture's by default, as before; sizes: Capture's numbers for these sizes instead, the game choice's own chip) */
export function useRankedSummary(every: number, on = true, rk?: RankedStatus | null, game: RankedFamily = 'capture', sizes?: RankedSizes): RkSummaryView | null {
  usePulseNeed(on ? { lists: ['wait'], every } : null);
  const rs = summaryOfGame(usePulse<WaitView>('wait'), game);
  return on && rs ? rkSummary(rs, rkNear(rs, keptPings()), game !== 'capture' ? 'team' : sizes ?? (rk?.s === 'line' ? rk.sz ?? 'team' : 'team')) : null;
}
export function summaryText(v: RkSummaryView): string {
  switch (v.k) {
    case 'seat': return t('game.rankedPanel.stSeat');
    case 'form': return v.bots ? t('game.rankedPanel.stFormingBots') : t('game.rankedPanel.stForming', { n: v.size });
    case 'fill': return t('game.rankedPanel.stFill', { t: clock(v.s) });
    case 'wait': return v.s < 60 ? t('game.rankedPanel.stWaitS', { n: v.s }) : t('game.rankedPanel.stWaitMin', { n: Math.round(v.s / 60) });
    case 'active': return t('game.rankedPanel.stActive');
    /* (an older World: what the 1 v 1 still needs, said for which match, never a bare "1 more needed") */
    case 'need': return t('game.rankedPanel.stMore', { n: v.n, s: 1 });
    case 'quiet': return t('game.rankedPanel.stQuiet');
  }
}
/* how many are in line where you would be matched ("3 in line", "nobody in line"); null when World does not say */
export const countText = (v: RkSummaryView): string | null => (typeof v.inLine !== 'number' ? null : v.of ? t('game.rankedPanel.stOf', { n: v.inLine, of: v.of }) : t('game.rankedPanel.stCount', { n: v.inLine }));
/* how many more the next bigger match needs ("1 more for a 2 v 2"); null at 4 v 4, a bot's seat open, or not said */
export const moreText = (v: RkSummaryView): string | null => (v.more && v.next ? t('game.rankedPanel.stMore', { n: v.more, s: v.next }) : null);
/* in line yourself: you counted and said so ("just you in line", "you and 2 others in line"); World's count with you
   not in it yet (the poll's answer from before you joined) is still just you, and what it needs is left out until the
   next answer: never a number made up */
export const youText = (v: RkSummaryView): string | null => (typeof v.inLine === 'number' ? t('game.rankedPanel.stYou', { n: Math.max(0, v.inLine - 1) }) : null);
/* the status, the count and what the next match needs on one line (Play's button, the joiner's ranked row) */
export const statusLine = (v: RkSummaryView): string => [summaryText(v), countText(v), moreText(v)].filter(Boolean).join(' · ');
