import { t } from '../../i18n/t/game';

/* the name for this many caps in one game, or '' (0, 1, 7 and up) */
export function capName(caps: number): string {
  switch (caps) {
    case 2: return t('game.capNames.brace');
    case 3: return t('game.capNames.hatty');
    case 4: return t('game.capNames.haul');
    case 5: return t('game.capNames.glut');
    case 6: return t('game.capNames.doubleHatTrick');
    default: return '';
  }
}

/* the center callout's words: the name in capitals (HATTY) */
export const capCallout = (caps: number) => capName(caps).toLocaleUpperCase();

/* modes whose cap stat counts something else (rounds, survivals, laps): no cap names there */
const NOT_CAPS = ['race', 'trails', 'infect', 'hang', 'knock'];
export const capsAreCaps = (mode: string | undefined) => !NOT_CAPS.includes(mode ?? '');
