/* global VERSION, SHELL, PRECACHE, LAZY */
const PREFIX = 'tb-';
const SHELL_CACHE = `${PREFIX}shell-${VERSION}`;
const MEDIA_CACHE = `${PREFIX}media-v1`;
const API_CACHE = `${PREFIX}api-v1`;
/* music and texture packs kept once played: about 40 files (a track is ~1 MB) */
const MEDIA_MAX = 40;
/* public answers kept for offline (same for everyone: no player data) */
const PUBLIC_API = new Set(['/api/map-overrides']);
const NAV_TIMEOUT_MS = 4000;
/* (an older template's build had no LAZY) */
const GROUPS = typeof LAZY === 'undefined' ? {} : LAZY;
const LAZY_FILES = new Set(Object.values(GROUPS).flat());
const groupMark = (name) => `/__tb/group/${name}`;

/* hashed files never change: the HTTP cache's copy (the page's own download) will do; anything else is checked */
const fetchKeep = async (url) => {
  const r = await fetch(url, { cache: url.startsWith('/assets/') ? 'default' : 'no-cache', credentials: 'omit' });
  return notPage(url, r) ? r : fetch(url, { cache: 'reload', credentials: 'omit' });
};
/* false for the page (text/html) answering a file's address: the assets platform's fallback did that for a file that
   wasn't there yet, and the browser kept it under the file's name */
function notPage(path, r) {
  return !r || /\.html?$/.test(path) || !/^text\/html/i.test(r.headers.get('content-type') || '');
}
/* a kept copy, unless it is the page under a file's name (then it goes) */
async function keptFile(cache, path) {
  const hit = await cache.match(path);
  if (!hit || !notPage(path, hit)) {
    if (hit) await cache.delete(path);
    return null;
  }
  return hit;
}
async function keptAnywhere(path) {
  for (const k of await caches.keys()) {
    const hit = await keptFile(await caches.open(k), path);
    if (hit) return hit;
  }
  return null;
}
const missing = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
/* (GROUP_PAUSE: the group being fetched stops) */
let pausedAt = 0;

/* a group's files into this build's cache (the same hashed file from an older cache is copied), then its marker */
async function cacheGroup(name) {
  const urls = GROUPS[name];
  if (!urls) return false;
  const cache = await caches.open(SHELL_CACHE);
  if (await cache.match(groupMark(name))) return true;
  const started = Date.now();
  const todo = [];
  for (const url of urls) {
    if (await keptFile(cache, url)) continue;
    const old = url.startsWith('/assets/') ? await keptAnywhere(url) : null;
    if (old) await cache.put(url, old);
    else todo.push(url);
  }
  /* a few at a time; one failure (or a pause) stops them all */
  let i = 0;
  let stop = false;
  const one = async () => {
    while (!stop && i < todo.length) {
      if (name === 'offline' && pausedAt >= started) stop = true;
      if (stop) throw new Error('stopped');
      const url = todo[i++];
      const r = await fetchKeep(url).catch(() => null);
      if (!r?.ok || !notPage(url, r)) {
        stop = true;
        throw new Error(`group ${url}: ${r?.status}`);
      }
      await cache.put(url, r);
    }
  };
  await Promise.all([one(), one(), one(), one()]);
  await cache.put(groupMark(name), new Response('1'));
  return true;
}

self.addEventListener('install', (event) => {
  /* takes over once installed (above: a page that failed to start never asks) */
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      /* the files a previous build already has (hashed names: same name, same bytes) are copied, not downloaded */
      const old = (await caches.keys()).filter((k) => k.startsWith(`${PREFIX}shell-`) && k !== SHELL_CACHE);
      const todo = [];
      for (const url of PRECACHE) {
        let hit = null;
        if (url.startsWith('/assets/')) for (const k of old) if ((hit = await keptFile(await caches.open(k), url))) break;
        if (hit) await cache.put(url, hit);
        else todo.push(url);
      }
      /* a few at a time; one failure fails the install (the browser tries again on a later load) */
      const N = 6;
      for (let i = 0; i < todo.length; i += N) {
        await Promise.all(
          todo.slice(i, i + N).map(async (url) => {
            const r = await fetchKeep(url);
            if (!r.ok || !notPage(url, r)) throw new Error(`precache ${url}: ${r.status}`);
            await cache.put(url, r);
          }),
        );
      }
      /* the groups this device had in an older build (best effort: a failure never fails the install) */
      for (const name of Object.keys(GROUPS)) {
        if (name === 'offline') continue;
        let had = false;
        for (const k of old) if ((had = !!(await (await caches.open(k)).match(groupMark(name))))) break;
        if (had) await cacheGroup(name).catch(() => {});
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      /* the build before this one stays a while: tabs still on it find its page files here (asset() looks in every
         cache), so taking over never leaves them without code. Older ones go. (caches.keys() is in creation order.) */
      const older = (await caches.keys()).filter((k) => k.startsWith(`${PREFIX}shell-`) && k !== SHELL_CACHE);
      for (const k of older.slice(0, -1)) await caches.delete(k);
      await self.clients.claim();
      /* the page kept under a file's name in the build kept for open tabs goes too */
      for (const k of older.slice(-1)) {
        const c = await caches.open(k);
        for (const req of await c.keys()) {
          const p = new URL(req.url).pathname;
          if (p.startsWith('/assets/')) await keptFile(c, p);
        }
      }
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data === 'VERSION') event.source?.postMessage({ version: VERSION });
  const d = event.data;
  if (d && d.t === 'GROUP_PAUSE') pausedAt = Date.now();
  if (d && d.t === 'CACHE_GROUP' && typeof d.group === 'string') {
    const reply = (ok) => (event.ports?.[0] ?? event.source)?.postMessage({ t: 'GROUP', group: d.group, ok });
    event.waitUntil(cacheGroup(d.group).then(reply, () => reply(false)));
  }
});

const shellResponse = () => new Response(SHELL, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-tb-offline': VERSION } });

async function page(req) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), NAV_TIMEOUT_MS);
  try {
    const r = await fetch(req, { signal: ctl.signal });
    clearTimeout(timer);
    /* a server error (maintenance answers itself; a 5xx with no page) still gets the game */
    return r.status >= 500 ? shellResponse() : r;
  } catch {
    clearTimeout(timer);
    return shellResponse();
  }
}

async function asset(event, url) {
  const mine = await caches.open(SHELL_CACHE);
  const hit = (await keptFile(mine, url.pathname)) ?? (await keptAnywhere(url.pathname));
  if (hit) return hit;
  let r = await fetch(event.request);
  /* the page for a file (kept by the HTTP cache from a deploy's first seconds): past the HTTP cache, once */
  if (!notPage(url.pathname, r)) {
    r = await fetch(event.request, { cache: 'reload' });
    if (!notPage(url.pathname, r)) return missing();
  }
  /* kept in the background: the page gets the file as it streams in, not once it's stored (a game page's 150 files
     each waited for their own put before) */
  if (r.ok && r.type === 'basic') event.waitUntil(mine.put(url.pathname, r.clone()).catch(() => {}));
  return r;
}

async function trim(cache, max) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

/* kept once fetched: answer from the cache and refresh it in the background */
async function media(event, url) {
  const cache = await caches.open(MEDIA_CACHE);
  const hit = await cache.match(url.pathname);
  const fresh = fetch(event.request)
    .then(async (r) => {
      /* whole files only (a 206 range answer for audio isn't kept) */
      if (r.status === 200 && r.type === 'basic' && notPage(url.pathname, r)) {
        await cache.put(url.pathname, r.clone());
        await trim(cache, MEDIA_MAX);
      }
      return r;
    })
    .catch(() => null);
  if (hit) {
    event.waitUntil(fresh);
    return hit;
  }
  return (await fresh) ?? new Response('', { status: 504 });
}

async function precached(url) {
  return (await keptFile(await caches.open(SHELL_CACHE), url.pathname)) ?? fetch(url.pathname);
}

async function publicApi(req, url) {
  const cache = await caches.open(API_CACHE);
  try {
    const r = await fetch(req, { credentials: 'omit' });
    if (r.ok) await cache.put(url.pathname, r.clone());
    return r;
  } catch {
    return (await cache.match(url.pathname)) ?? new Response(JSON.stringify({ error: 'Offline.' }), { status: 503, headers: { 'content-type': 'application/json' } });
  }
}

const PRE = new Set(PRECACHE);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (p === '/ws' || p.startsWith('/ws/') || p.startsWith('/relay/') || p === '/sw.js' || p === '/healthz') return;
  if (p.startsWith('/api/')) {
    if (PUBLIC_API.has(p) && !url.search) event.respondWith(publicApi(req, url));
    return;
  }
  if (req.mode === 'navigate') return event.respondWith(page(req));
  if (p.startsWith('/assets/')) return event.respondWith(asset(event, url));
  if (p.startsWith('/music/') || p.startsWith('/packs/')) return event.respondWith(media(event, url));
  if (PRE.has(p) && !url.search) return event.respondWith(precached(url));
  if (LAZY_FILES.has(p) && !url.search) return event.respondWith(lazy(req, url));
});

/* a group's file outside /assets (the starter bot, offline's sounds and images): this build's copy once the group is
   kept, else the network, else an older build's copy (offline after an update, before the group is in again) */
async function lazy(req, url) {
  const hit = await keptFile(await caches.open(SHELL_CACHE), url.pathname);
  if (hit) return hit;
  try {
    return await fetch(req);
  } catch (e) {
    const old = await keptAnywhere(url.pathname);
    if (old) return old;
    throw e;
  }
}

/* Web Push (server/reminders.ts, webpush.ts): a reminder from the server, { title, body, url, tag }. Shown even with
   every tab closed; a click focuses an open TagBalls tab (and takes it to the link) or opens one. */
self.addEventListener('push', (event) => {
  let m = {};
  try {
    m = event.data ? event.data.json() : {};
  } catch {
    m = { body: event.data ? event.data.text() : '' };
  }
  const url = typeof m.url === 'string' && /^\/(?!\/)/.test(m.url) ? m.url : '/';
  event.waitUntil(self.registration.showNotification(m.title || 'TagBalls', { body: m.body || '', tag: m.tag || undefined, icon: '/icons/icon-192.png', badge: '/favicon.svg', data: { url } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = tabs.find((c) => new URL(c.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        /* (not into a game: the link waits until they leave it) */
        if (!/^\/(play|watch)$|^\/(g|h)\//.test(new URL(tab.url).pathname)) await tab.navigate(url).catch(() => {});
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
