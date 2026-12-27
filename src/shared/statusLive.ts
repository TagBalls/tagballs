export const STATUS_LIVE = true;
export const STATUS_ALERTS_LIVE = true;
export const STATUS_PAGE_URL = 'https://status.tagballs.example/';

/* the production site's address (shared/seoCore.ts SITE_URL; not imported, seoCore imports this file) */
const PRODUCTION = 'https://tagballs.example';
/* the status page has moved to its own host for a page or request at `origin`: the switch is on and this is the
   production site. Staging and local dev keep the in-site page, which reads their own checker (the status page
   watches production only). */
export const statusMoved = (origin: string, on: boolean = false) => on && origin === PRODUCTION;
/* the same for the page this script runs in (false outside a browser) */
export const statusMovedHere = () => {
  const here = (globalThis as unknown as { location?: { origin?: string } }).location?.origin;
  return here !== undefined && statusMoved(here);
};
/* the old address, with or without its trailing slash */
export const isStatusPath = (path: string) => path === '/status' || path === '/status/';
