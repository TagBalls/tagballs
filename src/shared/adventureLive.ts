export const ADVENTURE_LIVE = true;

/* a server's override: an own property of globalThis set to true (never an inherited one), and never where there is a
   document (a page never turns itself on this way) */
const serverFlag = (k: string) => !(globalThis as { document?: unknown }).document && Object.hasOwn(globalThis, k) && (globalThis as Record<string, unknown>)[k] === true;

export function adventureOn(): boolean {
  /* (a server's or a test's own off: never from a page) */
  if (!(globalThis as { document?: unknown }).document && Object.hasOwn(globalThis, '__TB_ADVENTURE') && (globalThis as Record<string, unknown>).__TB_ADVENTURE === false) return false;
  if (ADVENTURE_LIVE) return true;
  if (serverFlag('__TB_ADVENTURE')) return true;
  try {
    if (typeof process !== 'undefined' && process.env?.TB_ADVENTURE === '1') return true;
  } catch {
    /* (no process here) */
  }
  try {
    const env = (import.meta as { env?: { DEV?: boolean } }).env;
    const ls = (globalThis as { localStorage?: { getItem(k: string): string | null } }).localStorage;
    return !!env?.DEV && !!ls && ls.getItem('tb:adventure') === '1';
  } catch {
    return false;
  }
}

