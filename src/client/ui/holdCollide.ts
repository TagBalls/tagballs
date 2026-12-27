/* Infection's Hold to turn counts only while enemies pass through each other. The rules sheet (rules.tsx) sends a host's On or Teammates pass
   through picked with it as Map default, the mode's own Off, and says so in one line. Null: nothing to change. */
import { ruleValue, type Rules } from '../../shared/rules';

export function holdCollideFix(next: Rules, mode?: string): Rules | null {
  if (ruleValue(next, 'infectHold') <= 0 || (mode && mode !== 'infect') || (next.collide !== 1 && next.collide !== 3)) return null;
  const out = { ...next };
  delete out.collide;
  return out;
}
