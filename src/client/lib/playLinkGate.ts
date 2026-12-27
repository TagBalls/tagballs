/* The part of a play link every page loads (lib/playLink.ts is the rest, fetched only when the address carries one):
   the check, the line's state, and the wait a game's code keeps until the link's test settings are set
   (lib/lazyPage.ts, App.tsx's early socket). An address without link parameters costs this file and nothing else. */
export const TEST_KEYS = ['net', 'conn', 'far', 'quality', 'ping', 'jitter', 'loss'] as const;
export const WHERE_KEYS = ['region', 'mode', 'map', 'bots', 'size'] as const;
/* any test parameter, or a where parameter on /play */
export function hasPlayLink(path: string, search: string) {
  const q = new URLSearchParams(search);
  return TEST_KEYS.some((k) => q.has(k)) || (path === '/play' && WHERE_KEYS.some((k) => q.has(k)));
}

/* the line's state (ui/playLinkLine.tsx draws it) */
type LinkState = { label: string; notes: string[]; open: boolean };
let state: LinkState = { label: '', notes: [], open: false };
const subs = new Set<() => void>();
export const setLink = (s: Partial<LinkState>) => {
  state = { ...state, ...s };
  subs.forEach((f) => f());
};
export const linkState = () => state;
export function subscribeLink(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
/* a line from elsewhere about this link (pages/BotGame.tsx: the map was not found) */
export const linkNote = (line: string) => setLink({ notes: [...state.notes, line], open: true });

/* the line (its file carries lib/playLink.ts) */
export const loadLinkLine = () => import('../ui/playLinkLine').then((m) => m.PlayLinkLine);
/* the page's first address only, as this file first runs (lazyPage.ts imports it, so before any page's code): its
   link read and applied once lib/playLink.ts is in; null when the address has none. A failed fetch (or a throw): the page
   goes on with the saved settings, as with no link */
const ready =
  typeof location !== 'undefined' && hasPlayLink(location.pathname, location.search)
    ? loadLinkLine()
        .then(() => import('./playLink'))
        .then((m) => m.applyPlayLink())
        .catch(() => null)
    : null;
export const linkReady = () => ready;
