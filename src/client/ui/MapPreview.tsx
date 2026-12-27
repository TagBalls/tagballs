import { useEffect, useRef, useState } from 'react';
import type { MapDef } from '../../shared/map';
import { loadRender, renderNow } from '../game/renderLoad';
import { getSettings } from '../lib/settings';

/* `keep`: pictures already drawn, kept by map, size and pack, so a page that shows the same maps again (the Maps page's
   places, Back from a map) copies each one instead of drawing it again. Bounded by pixels (about 24 MB), oldest out. */
const kept = new Map<string, HTMLCanvasElement>();
let keptPx = 0;
const KEPT_PX = 6e6;
const keepKey = (def: MapDef, w: number, h: number, cover?: { w: number; h: number }) =>
  `${def.id}|${(def as { updated?: number }).updated ?? ''}|${def.tiles.length}x${def.tiles[0]?.length ?? 0}|${cover ? 'c' : 'f'}|${w}x${h}|${getSettings().pack}`;
function keepCopy(key: string, c: HTMLCanvasElement) {
  const copy = document.createElement('canvas');
  copy.width = c.width;
  copy.height = c.height;
  copy.getContext('2d')?.drawImage(c, 0, 0);
  kept.set(key, copy);
  keptPx += c.width * c.height;
  for (const [k, v] of kept) {
    if (keptPx <= KEPT_PX) break;
    kept.delete(k);
    keptPx -= v.width * v.height;
  }
}

type Draw = typeof import('./mapPreviewDraw');
let drawMod: Draw | null = null;
let drawLoading: Promise<Draw> | null = null;
/* the drawing code (ui/mapPreviewDraw.ts and the game's, game/renderLoad.ts), asked for by the first preview that nears
   the screen: until then a page of map cards loads none of it (perf #8) */
function loadDraw(): Promise<[typeof import('../game/render'), Draw]> {
  const d = (drawLoading ??= import('./mapPreviewDraw').then((m) => (drawMod = m), (e) => {
    drawLoading = null;
    throw e;
  }));
  return Promise.all([loadRender(false), d]);
}

/* A crisp thumbnail of a map, drawn with the game's own static layer code. `eager` draws it straight away (a page with
 only a few previews, like /daily), not when it nears the screen. */
/* `cover`: fill a w x h box, framed on the map's busiest part near its start (lib/mapCover.ts), instead of fitting
   the whole map in maxW x maxH (Home's map cards) */
export function MapPreview({ def, maxW = 320, maxH = 180, eager = false, cover, keep = false }: { def: MapDef; maxW?: number; maxH?: number; eager?: boolean; cover?: { w: number; h: number }; keep?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  /* drawn when it first comes near the screen: a page of map cards draws only the ones you see */
  const [seen, setSeen] = useState(eager || typeof IntersectionObserver === 'undefined');
  /* the drawing code, once a preview was seen (a map draws no looks) */
  const [mods, setMods] = useState(() => (renderNow(false) && drawMod ? ([renderNow(false)!, drawMod] as const) : null));
  useEffect(() => {
    const c = ref.current;
    if (!c || seen) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '300px' });
    io.observe(c);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen || mods) return;
    let live = true;
    loadDraw().then((m) => live && setMods(m), () => {});
    return () => void (live = false);
  }, [seen, mods]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    /* sized from the rows alone (as parseMap does), so the page doesn't shift when the drawing arrives */
    const mh = def.tiles.length, mw = Math.max(1, ...def.tiles.map((row) => row.length));
    if (!mh) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let px = 0;
    if (cover) {
      c.width = Math.round(cover.w * dpr);
      c.height = Math.round(cover.h * dpr);
      c.style.width = `${cover.w}px`;
      c.style.height = `${cover.h}px`;
    } else {
      px = Math.max(1, Math.floor(Math.min(maxW / mw, maxH / mh) * dpr));
      c.width = mw * px;
      c.height = mh * px;
      c.style.width = `${(mw * px) / dpr}px`;
      c.style.height = `${(mh * px) / dpr}px`;
    }
    const key = keep ? keepKey(def, c.width, c.height, cover) : '';
    const was = key ? kept.get(key) : undefined;
    if (was) {
      /* (kept: copied at once, no drawing code needed) */
      kept.delete(key);
      kept.set(key, was);
      c.getContext('2d')?.drawImage(was, 0, 0);
      return;
    }
    if (!mods || !seen) return;
    mods[1].drawPreview(mods[0], c, def, dpr, px, cover);
    if (key) keepCopy(key, c);
  }, [def, maxW, maxH, mods, seen, cover?.w, cover?.h, keep]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} className="map-preview" />;
}
