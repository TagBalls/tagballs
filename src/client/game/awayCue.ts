const AWAY_CUE_GAP_MS = 10_000;

type Doc = Pick<Document, 'hidden' | 'title' | 'addEventListener' | 'removeEventListener'>;
type Win = Pick<Window, 'addEventListener' | 'removeEventListener'>;
interface AwayCueDeps {
  play: () => void;
  /* all game sound off (the game's mute or volume 0) */
  muted: () => boolean;
  now: () => number;
  doc?: () => Doc | null;
  win?: () => Win | null;
}

export function makeAwayCue(d: AwayCueDeps) {
  let last = -Infinity;
  let back: (() => void) | null = null;
  const doc = d.doc ?? (() => (typeof document !== 'undefined' ? document : null));
  const win = d.win ?? (() => (typeof window !== 'undefined' ? window : null));
  function flip(title: string) {
    const D = doc();
    if (!D || !D.hidden || back) return;
    const W = win();
    const real = D.title;
    D.title = title;
    const seen = () => {
      if (D.hidden) return;
      D.removeEventListener('visibilitychange', seen);
      W?.removeEventListener('focus', seen);
      if (D.title === title) D.title = real;
      back = null;
    };
    D.addEventListener('visibilitychange', seen);
    W?.addEventListener('focus', seen);
    back = seen;
  }
  return {
    show(title: string) {
      const t = d.now();
      const fresh = t - last >= AWAY_CUE_GAP_MS;
      last = t;
      if (fresh && !d.muted()) {
        try {
          d.play();
        } catch {
          /* no audio */
        }
      }
      flip(title);
    },
  };
}
