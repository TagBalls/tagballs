import { isMeta } from '../game/heldKeys';

const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'image']);

/* a text field: typing there is the field's */
export function editable(el: unknown): boolean {
  const h = el as { tagName?: unknown; isContentEditable?: boolean; type?: unknown } | null;
  if (!h || typeof h.tagName !== 'string') return false;
  if (h.isContentEditable) return true;
  const tag = h.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return tag === 'INPUT' && !NOT_TEXT.has(String(h.type || 'text').toLowerCase());
}

/* a text field has the focus now */
export const typingNow = () => typeof document !== 'undefined' && editable(document.activeElement);

interface GameKeyEv {
  type: string;
  code: string;
  target: unknown;
  metaKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/* the key is typed, not played */
export const typingKey = (e: GameKeyEv) => !!e.isComposing || e.keyCode === 229 || editable(e.target) || typingNow();

/* the key is not the game's (above). metaBound: Cmd is one of the player's keys */
export function gameKeyOff(e: GameKeyEv, metaBound = false): boolean {
  if (typingKey(e)) return true;
  return e.type === 'keydown' && !!e.metaKey && !metaBound && !isMeta(e.code);
}
