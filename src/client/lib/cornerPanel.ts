type CornerPanel = 'chat' | 'look';
const EVENT = 'tb-corner-panel';
export function cornerOpened(who: CornerPanel) {
  window.dispatchEvent(new CustomEvent<CornerPanel>(EVENT, { detail: who }));
}
/* open the joiner's panel (lib/playLine.ts: Capture picked while already looking), on `path` once the page is there */
const ASK = 'tb-look-panel';
/* (asked before the joiner's panel has loaded, its code is lazy: kept a few seconds for it to take as it mounts) */
let heard = 0;
let early: { path: string; at: number } | null = null;
export const askLookPanel = (path: string) => {
  early = heard ? null : { path, at: Date.now() };
  window.dispatchEvent(new CustomEvent<string>(ASK, { detail: path }));
};
export function onLookPanelAsked(f: (path: string) => void) {
  const h = (e: Event) => f((e as CustomEvent<string>).detail);
  window.addEventListener(ASK, h);
  heard++;
  return () => {
    window.removeEventListener(ASK, h);
    heard--;
  };
}
/* an ask that came before anyone listened, for this page and recent: taken once */
export function takeEarlyLookAsk(path: string) {
  const e = early;
  early = null;
  return !!e && e.path === path && Date.now() - e.at < 5000;
}
/* f runs when another corner panel opens; returns the unsubscribe */
export function onCornerOpened(who: CornerPanel, f: () => void) {
  const h = (e: Event) => (e as CustomEvent<CornerPanel>).detail !== who && f();
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
