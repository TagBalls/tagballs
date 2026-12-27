import { flagMarksLive } from './flagMarksLive';
import { ruleOn, type Rules } from './rules';

/* the game's rules (missing in public games) and whether this screen is watching (a spectator, or a replay) */
export const flagMarksOn = (rules: Rules | undefined, watching: boolean): boolean => !flagMarksLive() || watching || ruleOn(rules, 'flagMarks');
