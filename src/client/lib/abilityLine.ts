import type { AbCfg, AbKind } from '../../shared/abilitySets';
import { arrowFxOf, arrowHpOf } from '../../shared/arrowAim';
import { keyLabel } from './settings';

const VERB: Record<AbKind, string> = { grapple: 'grapple', heavy: 'heavy', thrusters: 'thrusters', arrows: 'hold to draw, let go to shoot' };

export function abilityParts(cfg: AbCfg, keys: Record<string, string[]>, keyAim = false, pointerAim = false): { kind?: AbKind; text: string }[] {
  const k = (a: string) => keyLabel(keys[a]?.[0] ?? '').replace(/^(Shift|Control|Alt|Meta)(Left|Right)$/, '$1') || '?';
  const parts: { kind?: AbKind; text: string }[] = [];
  for (const kind of cfg.kinds) {
    if (kind === 'thrusters') parts.push({ kind, text: `${k('left')} ${k('right')} thrusters, ${k('up')} both` });
    else if (kind === 'grapple') parts.push({ kind, text: `${k(cfg.slot[kind] === 32 ? 'ability1' : cfg.slot[kind] === 2048 ? 'ability3' : 'ability2')} grapple, ${pointerAim ? 'aim with mouse' : 'click aims with mouse'}` });
    else parts.push({ kind, text: `${k(cfg.slot[kind] === 32 ? 'ability1' : cfg.slot[kind] === 2048 ? 'ability3' : 'ability2')} ${cfg.meter && kind === 'heavy' ? 'heavy (meter)' : kind === 'arrows' && keyAim && !cfg.kinds.includes('thrusters') ? 'draw, move keys aim, let go to shoot' : VERB[kind]}` });
  }
  if (cfg.kinds.includes('arrows')) {
    const fx = arrowFxOf(cfg);
    if (fx === 'pop') parts.push({ text: 'hits pop' });
    else if (fx === 'damage') parts.push({ text: `${arrowHpOf(cfg)} hit points` });
  }
  return parts;
}
