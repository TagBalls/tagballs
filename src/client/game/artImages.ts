/* Photos in map art (shared/mapImages.ts): the pictures, loaded once per page and shared by every renderer (the game,
 the editor, 3D floors, map cards). A picture is asked about before it loads: one small batched call
 (GET /api/map-images?ids=) says which are still up, so a picture staff removed is skipped even when the browser
 still holds its file (the files themselves are cached for a year). Every change bumps `artImageVersion`, which the
 art renderer keys its layer pictures on, and tells the subscribers (the editor redraws). */
import { imgUrl, isImgId } from '../../shared/mapImages';

type Entry = { state: 'ask' | 'load' | 'ok' | 'gone'; img: HTMLImageElement | null };
const cache = new Map<string, Entry>();
const subs = new Set<() => void>();
let version = 0;
let asking: Set<string> | null = null;

export const artImageVersion = () => version;
export function onArtImages(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
function tell() {
  version++;
  for (const f of subs) f();
}

function load(id: string, e: Entry, src = imgUrl(id)) {
  if (typeof Image === 'undefined') return;
  e.state = 'load';
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    e.img = img;
    e.state = 'ok';
    tell();
  };
  img.onerror = () => {
    e.state = 'gone';
    tell();
  };
  img.src = src;
}

async function askBatch(ids: string[]) {
  let live: Set<string> | null = null;
  try {
    const r = await fetch(`/api/map-images?ids=${ids.join(',')}`, { credentials: 'same-origin' });
    if (r.ok) live = new Set(((await r.json()) as { live?: string[] }).live ?? []);
  } catch {
    /* offline or the server didn't answer: try the files themselves (the browser may hold them) */
  }
  for (const id of ids) {
    const e = cache.get(id);
    if (!e || e.state !== 'ask') continue;
    if (live && !live.has(id)) {
      e.state = 'gone';
      continue;
    }
    load(id, e);
  }
  if (live) tell();
}

/* the picture when it's ready; otherwise null, and it starts loading (the subscribers hear when it's in) */
export function artImage(id: string | undefined): HTMLImageElement | null {
  if (!id || !isImgId(id)) return null;
  const e = cache.get(id);
  if (e) return e.state === 'ok' ? e.img : null;
  if (typeof Image === 'undefined' || typeof fetch === 'undefined') return null;
  cache.set(id, { state: 'ask', img: null });
  if (!asking) {
    asking = new Set();
    queueMicrotask(() => {
      const list = [...asking!];
      asking = null;
      for (let i = 0; i < list.length; i += 40) void askBatch(list.slice(i, i + 40));
    });
  }
  asking.add(id);
  return null;
}
/* removed by staff (or failed to load) */
export const artImageGone = (id: string | undefined) => !!id && cache.get(id)?.state === 'gone';

/* a picture just uploaded: shown at once from the local file, no fetch */
export function primeArtImage(id: string, src: string) {
  if (!isImgId(id) || typeof Image === 'undefined') return;
  const e: Entry = { state: 'load', img: null };
  cache.set(id, e);
  load(id, e, src);
}

/* every one of these loaded (or found gone), at most `ms` (a picture export) */
export function loadArtImages(ids: string[], ms = 6000): Promise<void> {
  const want = ids.filter(isImgId);
  for (const id of want) artImage(id);
  const done = () => want.every((id) => cache.get(id)?.state === 'ok' || cache.get(id)?.state === 'gone');
  if (done()) return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(() => { off(); ok(); }, ms);
    const off = onArtImages(() => {
      if (!done()) return;
      clearTimeout(t);
      off();
      ok();
    });
  });
}
