/* Chat bubbles (client game/chatBubbles.ts): a chat line also shows over its sender's ball for a few seconds. Shared so
   the editor, the rules list and the tests read the same rule as the game.

 When they show, first match wins:
   1. the custom game's rule (host, rules.ts 'chatBubbles'): On or Off;
   2. the map's own setting (MapDef.chatBubbles): on or off;
   3. the mode: on in Hangout, off elsewhere. */
import type { MapDef } from './map';
import { ruleValue, type Rules } from './rules';

/* the mode's own default: on in Hangout */
export const chatBubblesByMode = (def: Pick<MapDef, 'mode'> | null | undefined): boolean => def?.mode === 'hang';

export function chatBubblesOn(rules: Rules | undefined, def: Pick<MapDef, 'mode' | 'chatBubbles'> | null | undefined): boolean {
  const r = ruleValue(rules, 'chatBubbles');
  if (r === 1) return true;
  if (r === 2) return false;
  if (typeof def?.chatBubbles === 'boolean') return def.chatBubbles;
  return chatBubblesByMode(def);
}

export const cleanChatBubbles = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

/* how long a line stays up: 3 s plus 0.4 s a word, at most 8 s */
export const bubbleMs = (text: string) => Math.min(8000, 3000 + 400 * text.trim().split(/\s+/).filter(Boolean).length);
/* lines at once over one ball (an older one fades out fast when a new one would go past this) */
export const BUBBLE_STACK = 3;
