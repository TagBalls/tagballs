import { guestId } from '../ui/online';
import { COOKIELESS_LIVE } from '../../shared/privacyLive';

const KEY = 'tagballs.hello';

export function sayHello() {
  if (!COOKIELESS_LIVE) {
    const day = String(Math.floor(Date.now() / 86_400_000));
    try {
      if (localStorage.getItem(KEY) === day) return;
      localStorage.setItem(KEY, day);
    } catch {
      /* no storage: the server's rate limit keeps this to a few a day */
    }
  }
  void fetch('/api/hello', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...(COOKIELESS_LIVE ? {} : { gid: guestId() }), auto: navigator.webdriver ? 1 : 0 }),
    credentials: 'same-origin',
    keepalive: true,
  })
    /* (its answer read to the end: an unread one never finishes, and a test waiting for the network to go quiet
       waited forever) */
    .then((r) => r.arrayBuffer())
    .catch(() => {});
}
