export function observeMove(el: Element, moved: () => void): () => void {
  let io: IntersectionObserver | null = null;
  let ro: ResizeObserver | null = null;
  let retry = 0;
  let stopped = false;
  const html = document.documentElement;
  const off = () => {
    clearTimeout(retry);
    io?.disconnect();
    io = null;
  };
  const arm = (skip = false, threshold = 1) => {
    off();
    if (stopped) return;
    const r = el.getBoundingClientRect();
    if (!skip) moved();
    if (!r.width || !r.height) {
      /* (not drawn: look again in a moment; never per frame) */
      retry = window.setTimeout(() => arm(), 500);
      return;
    }
    const t = Math.floor(r.top), rt = Math.floor(html.clientWidth - r.right), b = Math.floor(html.clientHeight - r.bottom), l = Math.floor(r.left);
    let first = true;
    const seen: IntersectionObserverCallback = (entries) => {
      const ratio = entries[entries.length - 1]?.intersectionRatio ?? 0;
      if (ratio !== threshold) {
        if (!first) return arm();
        /* (the first answer: rounding can leave a sliver out; arm on what is in, or, off screen, try again soon) */
        if (!ratio) retry = window.setTimeout(() => arm(false, 1e-7), 1000);
        else arm(false, ratio);
        return;
      }
      if (ratio === 1) {
        const n = el.getBoundingClientRect();
        if (n.left !== r.left || n.top !== r.top || n.width !== r.width || n.height !== r.height) return arm();
      }
      first = false;
    };
    io = new IntersectionObserver(seen, { rootMargin: `${-t}px ${-rt}px ${-b}px ${-l}px`, threshold: Math.max(0, Math.min(1, threshold)) || 1 });
    io.observe(el);
  };
  arm(true);
  /* (a window resize changes the root box itself: set it again) */
  const resized = () => arm();
  addEventListener('resize', resized);
  if (typeof ResizeObserver === 'function') {
    let firstSize = true;
    ro = new ResizeObserver(() => {
      if (firstSize) { firstSize = false; return; }
      arm();
    });
    ro.observe(el);
  }
  return () => {
    stopped = true;
    off();
    removeEventListener('resize', resized);
    ro?.disconnect();
    ro = null;
  };
}
