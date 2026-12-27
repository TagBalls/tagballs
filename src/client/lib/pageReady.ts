import { useSyncExternalStore } from 'react';
import { GAME_READY_LIVE } from '../../shared/loadingLive';
import { isDevGame } from '../dev/devGame';

const READY_LATEST_MS = 4000;
/* A game's own page (shared/loadingLive.ts GAME_READY_LIVE): ready at its first frame with the map (Play marks it), at
   the latest after 12 s, so the layers, the service worker's install and idle prefetching don't share the line with the
   game's code and its first messages (on a cold Quick Play they came at 4 s, while the game was still loading). */
const GAME_PATH = /^\/(play|watch|sandbox|tutorial)$|^\/(g|h)\//;
const gameFirst = GAME_READY_LIVE && typeof location !== 'undefined' && (GAME_PATH.test(location.pathname) || isDevGame(location.pathname));
let ready = false;
const subs = new Set<() => void>();

export function markPageReady() {
  if (ready) return;
  ready = true;
  subs.forEach((f) => f());
  subs.clear();
}
setTimeout(markPageReady, gameFirst ? 12_000 : READY_LATEST_MS);
/* the game drew its first frame (pages/Play.tsx); elsewhere the page's own mark counts */
export const markGameReady = () => gameFirst && markPageReady();

export const whenPageReady = () => new Promise<void>((res) => (ready ? res() : subs.add(res)));
export function usePageReady() {
  return useSyncExternalStore(
    (cb) => {
      if (ready) return () => {};
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => ready,
  );
}
