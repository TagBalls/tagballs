type ChunkFix = 'reload' | 'error';

function chunkFix(o: { mine: string | null; live: string | null; reloadedTo: string | null; offline: boolean }): ChunkFix {
  if (o.offline || !o.mine || !o.live || o.live === o.mine || o.reloadedTo === o.live) return 'error';
  return 'reload';
}

/* the entry file a page names (null when it names none) */
const entryOf = (html: string): string | null => /\/assets\/index-[\w-]+\.js/.exec(html)?.[0] ?? null;

/* the file a failed import names (Chrome and Firefox put its address in the message; Safari doesn't) */
const failedFile = (e: unknown): string | null => /\/assets\/[\w.-]+\.(?:m?js|css)/.exec(String((e as { message?: unknown })?.message ?? e ?? ''))?.[0] ?? null;

export const RELOAD_KEY = 'tb:chunk-reload';

/* the site's build and the failed file asked for again; then the decision */
export async function decideChunkFix(e: unknown, mine: string | null): Promise<{ fix: ChunkFix; live: string | null }> {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const file = failedFile(e);
  if (file && !offline) await fetch(file, { cache: 'reload', credentials: 'same-origin' }).then((r) => r.arrayBuffer(), () => null).catch(() => null);
  let live: string | null = null;
  if (!offline) {
    try {
      const r = await fetch('/', { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(8000) });
      if (r.ok) live = entryOf(await r.text());
    } catch {}
  }
  let reloadedTo: string | null = null;
  try {
    reloadedTo = sessionStorage.getItem(RELOAD_KEY);
  } catch {}
  return { fix: chunkFix({ mine, live, reloadedTo, offline }), live };
}
