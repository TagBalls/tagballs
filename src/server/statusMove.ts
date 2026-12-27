/* /status and /status/ once the status page has its own host (shared/statusLive.ts STATUS_SITE_LIVE, statusMoved:
   production only; staging and local dev keep the in-site page). A 302 with no-store, not a 301: a browser keeps a
   301 with no expiry, so after the switch is turned back off and the status Worker deleted it
   would keep going to a host that no longer answers. GET and HEAD only; the query is dropped. null: not moved, the
   request goes on as before. `on` is the switch, a parameter so scripts/seo-test.ts runs the on path. */
import { STATUS_PAGE_URL, isStatusPath, statusMoved } from '../shared/statusLive';

export function statusMove(url: URL, method: string, on: boolean = false): Response | null {
  if (!isStatusPath(url.pathname) || (method !== 'GET' && method !== 'HEAD') || !statusMoved(url.origin, on)) return null;
  return new Response(null, { status: 302, headers: { location: STATUS_PAGE_URL, 'cache-control': 'no-store' } });
}
