/* The music control and the now-playing line as they sit on every page: stubs that load the real ones (ui/musicPicks.tsx,
   ui/nowPlaying.tsx, with the track record) only when the control opens or the first track plays, never on a page's
   first load (scripts/route-budget-test.mjs: the entry). */
import { Suspense, lazy, useEffect, useState } from 'react';
import { musicTrack, onMusicTrack } from '../game/music';

const Picks = lazy(() => import('./musicPicks').then((m) => ({ default: m.MusicPicks })));
const Now = lazy(() => import('./nowPlaying').then((m) => ({ default: m.NowPlaying })));

export const LazyMusicPicks = (p: { tid?: string; part?: 'now' | 'picks' }) => <Suspense fallback={null}><Picks {...p} /></Suspense>;

export function LazyNowPlaying() {
  const [on, setOn] = useState(() => !!musicTrack());
  useEffect(() => (on ? undefined : onMusicTrack((t) => t && setOn(true))), [on]);
  return on ? <Suspense fallback={null}><Now /></Suspense> : null;
}
