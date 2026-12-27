/* What the viewer sees of other people's words: slurs and swearing masked as **** and links shown as [link] while
   "Hide slurs", "Hide swearing" and "Hide links" are on (Hide slurs is, to start; Settings > Display > Chat, and the
   Chat filters button in each chat: ui/chatFilters.tsx). Nothing is
   ever a clickable link, either way. The original text is kept everywhere, so turning
   a setting off shows it again at once. Lists and matching: shared/slurs.ts, shared/profanity.ts. */
import { maskText } from '../../shared/profanity';
import { getSettings, useSettings, type Settings } from './settings';

type Opts = { slurs: boolean; swears: boolean; links: boolean };
const optsOf = (s: Settings): Opts => ({ slurs: s.hideSlurs !== false, swears: s.hideSwearing !== false, links: s.hideLinks === true });

/* the same few names are drawn every frame: remember the masked ones */
const cache = new Map<string, string>();
function masked(text: string, o: Opts) {
  if (!text || (!o.slurs && !o.swears && !o.links)) return text;
  const k = `${o.slurs ? 1 : 0}${o.swears ? 1 : 0}${o.links ? 1 : 0}${text}`;
  let v = cache.get(k);
  if (v === undefined) {
    if (cache.size > 4000) cache.clear();
    v = maskText(text, o);
    cache.set(k, v);
  }
  return v;
}

/* outside React (the canvas, game messages): the settings right now. `name`: a player's name, where links aren't
   masked (names may hold dots: "Mr.Me") */
const nameOpts = (o: Opts): Opts => ({ slurs: o.slurs, swears: false, links: false });
export const cleanText = (text: string, name = false) => {
  const o = optsOf(getSettings());
  return masked(text, name ? nameOpts(o) : o);
};

/* in React: re-renders when a setting changes */
function useCleanText() {
  const o = optsOf(useSettings());
  return (text: string, name = false) => masked(text, name ? nameOpts(o) : o);
}

/* <Clean text={m.text} /> for a line of someone else's text; <Clean name text={p.name} /> for a name */
export function Clean({ text, name }: { text: string; name?: boolean }) {
  return useCleanText()(text, !!name);
}
