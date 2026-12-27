/* The slur list: slurs and the worst abuse only, kept short on purpose. Shared so the server refuses it in names,
   titles, bios and other public text (server/wordfilter.ts), and the browser masks it in chat when the viewer's
   "Hide slurs" setting is on (shared/profanity.ts maskText). Matching rules: shared/wordNorm.ts. */
import { matcher, type WordList } from './wordNorm';

/* Example words. Put your own list here. */
const SLURS: WordList = { words: ['badword'], inside: [], allow: [], phrases: [] };

export const slurs = matcher(SLURS);

/* true when the text holds a slur */
export const blockedText = (text: string): boolean => slurs.test(text);
