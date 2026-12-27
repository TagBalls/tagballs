import { useSyncExternalStore } from 'react';

const KEY = 'tb:fullScreen';
let want = (() => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();
/* a leave we asked for (leaving the game pages): the choice stays */
let ours = false;
/* in full screen for the replay viewer: not the game's choice, so leaving it keeps that */
let loose = false;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const save = (v: boolean) => {
  want = v;
  try {
    if (v) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* not kept; fine for this visit */
  }
};

export const fullScreenOk = () => typeof document !== 'undefined' && !!document.fullscreenEnabled;
export const isFullScreen = () => typeof document !== 'undefined' && !!document.fullscreenElement;

function enter() {
  if (!fullScreenOk() || isFullScreen()) return;
  void document.documentElement.requestFullscreen?.().catch(() => {});
}

/* the control: in or out, remembered (keep = false: the replay viewer's, not remembered) */
export function toggleFullScreen(keep = true) {
  if (isFullScreen()) {
    if (keep && !loose) save(false);
    else ours = true;
    void document.exitFullscreen?.().catch(() => {});
  } else {
    if (keep) save(true);
    else loose = true;
    enter();
  }
  tell();
}

/* back on a game page with full screen chosen: in on the first click or key there (null: not on one) */
export function armFullScreen(on: boolean) {
  if (!on || !want || isFullScreen() || !fullScreenOk()) return () => {};
  const go = () => {
    off();
    if (want) enter();
  };
  const off = () => {
    window.removeEventListener('pointerdown', go, true);
    window.removeEventListener('keydown', go, true);
  };
  window.addEventListener('pointerdown', go, true);
  window.addEventListener('keydown', go, true);
  return off;
}

/* off the game pages: out of full screen, the choice kept */
export function leaveFullScreen() {
  if (!isFullScreen()) return;
  ours = true;
  void document.exitFullscreen?.().catch(() => {});
}

if (typeof document !== 'undefined') {
  document.addEventListener('fullscreenchange', () => {
    /* left by Esc (or the browser): not wanted any more (the replay viewer's full screen was never wanted) */
    if (!isFullScreen() && !ours && !loose) save(false);
    if (!isFullScreen()) ours = loose = false;
    tell();
  });
}

export function useFullScreen() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    isFullScreen,
  );
}
