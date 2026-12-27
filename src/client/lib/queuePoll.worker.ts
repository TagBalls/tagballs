/* The ranked line's poll timer and fetch for a hidden tab (lib/queuePoll.ts): a dedicated worker's timers are not
   held back like a hidden page's. { t: 'wait', id, delay }: after delay, { t: 'due', id }; { t: 'get', id, url,
   headers }: the fetch (same origin, cookies as the page's), then { t: 'got', id, ok, status, data, date }. A newer
   wait replaces the one pending. A fetch gives up after 20 s (answered as failed). Nothing runs between requests. */
export {};
const ctx = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null };
let timer: ReturnType<typeof setTimeout> | undefined;
ctx.onmessage = (e) => {
  const m = e.data as { t?: string; id?: number; delay?: number; url?: string; headers?: Record<string, string> } | null;
  if (!m || typeof m.id !== 'number') return;
  const id = m.id;
  if (m.t === 'wait') {
    clearTimeout(timer);
    timer = setTimeout(() => ctx.postMessage({ t: 'due', id }), Math.max(0, Number(m.delay) || 0));
  } else if (m.t === 'get' && typeof m.url === 'string' && m.url.startsWith('/')) {
    const ac = new AbortController();
    const cap = setTimeout(() => ac.abort(), 20_000);
    fetch(m.url, { headers: m.headers ?? {}, credentials: 'same-origin', signal: ac.signal })
      .then(async (r) => ctx.postMessage({ t: 'got', id, ok: r.ok, status: r.status, date: r.headers.get('date'), data: await r.json().catch(() => null) }))
      .catch(() => ctx.postMessage({ t: 'got', id, ok: false, status: 0, date: null, data: null }))
      .finally(() => clearTimeout(cap));
  }
};
