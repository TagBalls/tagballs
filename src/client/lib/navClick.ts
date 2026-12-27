
interface ClickLike {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/* a click the page may take for itself: the main button, no modifier keys, nobody took it yet */
export function plainClick(e: ClickLike) {
  return !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/* The in-app address a click on this link goes to, or null when the browser should have it. */
export function inAppTarget(e: ClickLike, a: { href: string; target?: string; download?: boolean }, origin: string): string | null {
  if (!plainClick(e)) return null;
  if (a.target && a.target !== '_self') return null;
  if (a.download) return null;
  let url: URL;
  try {
    url = new URL(a.href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  return url.pathname + url.search + url.hash;
}

/* the address the generic page tabs (ui/pageTabs.tsx) give each tab: `tab` set, or left out for the first */
export function tabHref(search: string, path: string, id: string, first: string, drop: readonly string[] = []) {
  const q = new URLSearchParams(search);
  if (id === first) q.delete('tab');
  else q.set('tab', id);
  for (const k of drop) q.delete(k);
  const s = q.toString();
  return `${path}${s ? `?${s}` : ''}`;
}
