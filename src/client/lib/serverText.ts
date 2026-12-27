/* A server line in the page's language: rooms and World send { text, c, p } (or msg
   for errors), the code and its values beside the English (src/i18n/server.ts). A code this page knows is shown
   translated; anything else, and every line in English, shows the text the server sent. */
import { getLang, hasKey, translate, type Params } from '../../i18n/core';

/* (the server lines' English and translations load only off English: lib/i18n.ts; until then a line shows as sent) */

export function serverText(m: { text?: string; msg?: string; c?: unknown; p?: unknown }): string {
  const sent = m.text ?? m.msg ?? '';
  if (getLang() === 'en' || typeof m.c !== 'string') return sent;
  const key = `server.${m.c}`;
  if (!hasKey(key)) return sent;
  const p = m.p && typeof m.p === 'object' && !Array.isArray(m.p) ? (m.p as Params) : undefined;
  return translate(key, p);
}
