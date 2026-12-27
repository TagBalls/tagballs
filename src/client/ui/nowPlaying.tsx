import { useEffect, useLayoutEffect, useState } from 'react';
import { useSettings } from '../lib/settings';
import { musicTrack, onMusicTrack } from '../game/music';
import type { MusicTrack } from '../../shared/musicTracks';
import './musicPicks.css';

const SHOW_MS = 4000;
const GAP = 8;

type At = { top?: number; bottom: number | 'auto' } | null | undefined;

/* where it goes: undefined (the stylesheet's place), a top or a bottom in px, or null (none: a game on a small window) */
function place(): At {
  if (!document.documentElement.classList.contains('pw-page')) return undefined;
  if (innerWidth <= 640 || innerHeight <= 560) return null;
  const r = document.querySelector('.play .hud-top')?.getBoundingClientRect();
  if (!r || !r.height) return undefined;
  if (r.top < innerHeight / 2) return { top: Math.round(r.bottom + GAP), bottom: 'auto' };
  /* (and above what stacks over the score there: a spectator's watching bar, a ranked card) */
  let top = r.top;
  for (const e of document.querySelectorAll('.play .watch-bar, .rk-card')) {
    const b = e.getBoundingClientRect();
    if (b.height && b.top > innerHeight / 2 && b.left < innerWidth / 2 && b.right > innerWidth / 2) top = Math.min(top, b.top);
  }
  return { bottom: Math.round(innerHeight - top + GAP) };
}

export function NowPlaying() {
  const s = useSettings();
  const [t, setT] = useState<{ t: MusicTrack; n: number } | null>(null);
  const [at, setAt] = useState<At>(undefined);
  useEffect(() => {
    let n = 0;
    let timer = 0;
    const show = (x: MusicTrack | null) => {
      clearTimeout(timer);
      if (!x) return setT(null);
      setT({ t: x, n: ++n });
      timer = window.setTimeout(() => setT(null), SHOW_MS);
    };
    show(musicTrack());
    const off = onMusicTrack(show);
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);
  /* placed as it shows and while it shows (a resize, the score's stack growing) */
  useLayoutEffect(() => {
    if (!t) return;
    const again = () => setAt((o) => { const x = place(); return JSON.stringify(x) === JSON.stringify(o) ? o : x; });
    again();
    const iv = window.setInterval(again, 250);
    addEventListener('resize', again);
    return () => {
      clearInterval(iv);
      removeEventListener('resize', again);
    };
  }, [t?.n]);
  if (!t || s.reduceEffects || at === null) return null;
  return (
    <div key={t.n} className="now-playing" data-testid="now-playing" aria-live="polite" style={at ?? undefined}>
      <b>{t.t.title}</b> <span>{t.t.artist} · {t.t.genre}</span>
    </div>
  );
}
