import { JOINER2_ON } from './joinerLive';

const JOINER_PAGE_LIVE = true;
export const JOINER_PATH = '/play/join';

const g = globalThis as { __TB_JOINER_PAGE?: boolean | string; localStorage?: { getItem(k: string): string | null } };
const kept = (): string | null => {
  try {
    return g.localStorage?.getItem('tb:joinerPage') ?? null;
  } catch {
    return null;
  }
};
const forced = g.__TB_JOINER_PAGE ?? kept();
const JOINER_PAGE_ON = forced === undefined || forced === null ? JOINER_PAGE_LIVE : forced === true || forced === '1' || forced === 'true';
/* the page is on: its switch, and the Casual joiner it is built on */
export const joinerPageOn = () => JOINER_PAGE_ON && JOINER2_ON;
export type JoinerQ = 'casual' | 'ranked';
export const joinerHref = (q: JoinerQ) => `${JOINER_PATH}?q=${q}`;

/* The joiner page's mount key (App.tsx): the address's search while the address is the joiner page's, and that same
   key once the address has moved on. App can draw once more with the old path after the address changed (the path
   is state, the address is read live): keyed by the new address's search the page was mounted afresh on its way into
   the found game, and that fresh page started a second search. */
export function joinerKeyOf(pathname: string, search: string, last: string): string {
  return pathname === JOINER_PATH ? search : last;
}
