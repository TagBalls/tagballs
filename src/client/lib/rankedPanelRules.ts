/* The ranked line panel's rules (ui/rankedLinePanel.tsx; RANKED_PANEL_LIVE), pure so they test without a page. */
import { t } from '../../i18n/t/game';
import { clock } from './rankedRules';

/* shown: the switch on, in the line (not a check, a game, out or a lock), and no Ready card up (the card takes over) */
export const panelShown = (on: boolean, k: string, card: boolean): boolean => on && k === 'line' && !card;
/* a game's own page: the panel is one line there */
export const GAME_PATH = /^\/(play|watch|sandbox|tutorial)$|^\/(g|h|course)\//;
/* the words: the count (World's summary for your game where you play, the Ranked button's number; else the line's
   own count), the time waited, the alerts hint */
export function panelWords(o: { inLine: string | null; n: number; waited: number; hint: string | null }) {
  return { count: o.inLine ?? t('game.rankedDock.inLine', { n: o.n }), time: clock(o.waited), hint: o.hint };
}
