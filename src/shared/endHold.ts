import type { Phase } from './protocol';

/* at: the tick the field stops; finale: the game ended on a cap, and its slow motion plays */
type EndHold = { at: number; finale?: 1 };

/* is the field held still at this tick */
export const endHeld = (phase: Phase, hold: EndHold | null | undefined, tick: number) => phase === 'ended' && !!hold && tick >= hold.at;
