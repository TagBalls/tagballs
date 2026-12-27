/* The swear list: common English swears and sexual terms, separate from the slur list (shared/slurs.ts). Nothing is
   refused for these; the viewer's browser masks them as **** while "Hide swearing" is on (the default), in chat,
   whispers, names shown in games, walls and comments. Matching rules: shared/wordNorm.ts. */
import { matcher, maskSpans, type WordList } from './wordNorm';
import { slurs } from './slurs';
import { linkSpans, ownLink } from './chatRules';

/* Example words. Put your own list here. */
const PROFANITY: WordList = { words: ['rudeword'], inside: [], allow: [], phrases: [] };

const swears = matcher(PROFANITY);

/* the text as a viewer sees it: slurs and swears each masked as ****, and links shown as [link], for each setting
   that's on (links to the game's own site stay: chatRules.ts ownLink) */
export function maskText(text: string, o: { slurs: boolean; swears: boolean; links?: boolean }): string {
  if (!text || (!o.slurs && !o.swears && !o.links)) return text;
  const spans: ([number, number] | [number, number, string])[] = [
    ...(o.links ? linkSpans(text).filter(([s, e]) => !ownLink(text.slice(s, e))).map(([s, e]) => [s, e, '[link]'] as [number, number, string]) : []),
    ...(o.slurs ? slurs.spans(text) : []),
    ...(o.swears ? swears.spans(text) : []),
  ];
  return maskSpans(text, spans);
}
