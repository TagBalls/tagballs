/* The game's drawing code (render.ts and all its art) is a big file. Site pages that only draw a map thumbnail or a
   ball (Home, Maps, profiles, player cards) fetch it after the page shows instead of before; the game pages import
   it directly. render.ts applies the pack and Map deco settings itself when it loads. */
import { useEffect, useState } from 'react';


type RenderMod = typeof import('./render');
let bare: RenderMod | null = null;
let bareLoading: Promise<RenderMod> | null = null;
let loading: Promise<RenderMod> | null = null;
let mod: RenderMod | null = null;

export function loadRender(withLooks = true): Promise<RenderMod> {
  const r = (bareLoading ??= import('./render').then((m) => (bare = m), (e) => {
    bareLoading = null;
    throw e;
  }));
  if (!withLooks) return r;
  return (loading ??= Promise.all([r, undefined]).then(([m]) => (mod = m), (e) => {
    loading = null;
    throw e;
  }));
}

/* the drawing code if it's here already (with the looks' art unless `withLooks` is false), or null */
export const renderNow = (withLooks = true) => (withLooks ? mod : bare);

/* in a component: null until the drawing code is here, then the module (the component draws again); with `on` false
   (a picture not near the screen yet) it isn't asked for until `on` is true */
export function useRender(withLooks = true, on = true): RenderMod | null {
  const [m, setM] = useState(() => renderNow(withLooks));
  useEffect(() => {
    if (m || !on) return;
    let live = true;
    loadRender(withLooks).then((r) => live && setM(r), () => {});
    return () => {
      live = false;
    };
  }, [m, on]);
  return m;
}
