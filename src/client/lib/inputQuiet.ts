let last = typeof performance === 'undefined' ? 0 : performance.now();
const subs = new Set<() => void>();
function bump() {
  const now = performance.now();
  const quiet = now - last;
  last = now;
  if (quiet > 1000) for (const f of subs) f();
}
if (typeof window !== 'undefined') {
  for (const k of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart'] as const) window.addEventListener(k, bump, { passive: true, capture: true });
}
export const quietFor = () => performance.now() - last;
export function onInput(f: () => void): () => void {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}
/* a looping illustration rests after this long with no input, and while off screen or in a hidden tab */
export const DEMO_REST_MS = 10_000;
