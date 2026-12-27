/* Keeps the tab title, description and canonical address in step with the page (words in shared/seo.ts). The first
   page load already has them from the Worker, map names and all, so only later moves inside the app change them. */
import { useEffect } from 'react';
import type { MapDef } from '../../shared/map';
import { DEFAULT_DESCRIPTION, SITE_NAME, SITE_URL, coreMeta, isArticlePath, isSeoPage, mapMeta, page, safeDecode, type PageMeta } from '../../shared/seoCore';

/* the page the Worker wrote the head for, until the first move */
let firstPath: string | null = isSeoPage(location.pathname) ? location.pathname : null;
let lastTitle: string | null = null;

function setMeta(sel: string, make: () => HTMLElement, attr: string, value: string | null) {
  let el = document.head.querySelector<HTMLElement>(sel);
  if (value === null) return void el?.remove();
  if (!el) document.head.appendChild((el = make()));
  el.setAttribute(attr, value);
}
const meta = (key: 'name' | 'property', id: string) => () => {
  const m = document.createElement('meta');
  m.setAttribute(key, id);
  return m;
};

function apply(m: PageMeta) {
  document.title = lastTitle = m.title;
  const url = `${SITE_URL}${m.path}`;
  setMeta('meta[name="description"]', meta('name', 'description'), 'content', m.description);
  setMeta('link[rel="canonical"]', () => Object.assign(document.createElement('link'), { rel: 'canonical' }), 'href', url);
  setMeta('meta[property="og:title"]', meta('property', 'og:title'), 'content', m.title);
  setMeta('meta[property="og:description"]', meta('property', 'og:description'), 'content', m.description);
  setMeta('meta[property="og:url"]', meta('property', 'og:url'), 'content', url);
  setMeta('meta[name="robots"]', meta('name', 'robots'), 'content', m.noindex ? 'noindex' : null);
}

export function usePageMeta(path: string) {
  useEffect(() => {
    /* the Worker wrote this page's head already; the app's 404 wrote its own (usePageMissing, which runs first) */
    if (path === firstPath || path === missingPath) return;
    if (firstPath !== null) firstPath = null;
    if (isArticlePath(path)) {
      void import('../../shared/seo').then(({ staticMeta }) => location.pathname === path && apply(staticMeta(path)));
      return;
    }
    /* game screens keep their own title ("Game found"), and otherwise just say TagBalls */
    const m = coreMeta(path);
    if (m.title === SITE_NAME && lastTitle !== null && document.title !== lastTitle) return;
    /* a built-in map has its name here; a published one gets it from MapPage (mapLoaded) */
    if (path.startsWith('/map/')) {
      void import('../../shared/maps').then(({ BUILTIN_BY_ID }) => {
        if (location.pathname !== path) return;
        const def = BUILTIN_BY_ID[safeDecode(path.slice(5))];
        apply(def ? mapMeta(infoOf(def)) : m);
      });
      return;
    }
    apply(m);
  }, [path]);
}

const infoOf = (def: MapDef) => ({ id: def.id, name: def.name, author: def.author, mode: def.mode, gravity: !!def.gravity, description: def.description, plays: 0 });

/* MapPage calls this once it has the map, so a published map's tab shows its name */
export function mapLoaded(def: MapDef) {
  const path = location.pathname;
  if (path === firstPath || !path.startsWith('/map/')) return;
  void import('../../shared/maps').then(({ BUILTIN_BY_ID }) => {
    if (location.pathname !== path || BUILTIN_BY_ID[safeDecode(path.slice(5))]) return;
    apply({ ...mapMeta(infoOf(def)), path });
  });
}

/* The app's 404 page ("Off the map", App.tsx): its title, and noindex so search drops the address (the Worker answers
   a 404 only for the pages it serves) */
let missingPath: string | null = null;
export function usePageMissing() {
  useEffect(() => {
    missingPath = location.pathname;
    apply({ title: page('Page not found'), description: DEFAULT_DESCRIPTION, path: location.pathname, noindex: true });
    return () => void (missingPath = null);
  }, []);
}
