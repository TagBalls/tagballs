import { ruleOn, type Rules } from './rules';

/* may a ball pop itself in this game */
export const selfPopOn = (isPrivate: boolean, rules: Rules | undefined) => isPrivate && ruleOn(rules, 'selfPop');
