const OVERHANG = 2;

/* the drawn content's left and right, from the item's box edges (px) */
function inkInsets(el: HTMLElement): { l: number; r: number } | null {
  const box = el.getBoundingClientRect();
  if (!box.width) return null;
  let l = Infinity, r = -Infinity;
  for (const svg of el.querySelectorAll('svg')) {
    if (!svg.getBoundingClientRect().width) continue;
    const b = svg.getBBox(), m = svg.getScreenCTM();
    if (!m) continue;
    const sw = parseFloat(getComputedStyle(svg).strokeWidth) || 0;
    l = Math.min(l, (b.x - sw / 2) * m.a + m.e);
    r = Math.max(r, (b.x + b.width + sw / 2) * m.a + m.e);
  }
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const t = range.getBoundingClientRect();
    if (!t.width) continue;
    l = Math.min(l, t.left);
    r = Math.max(r, t.right);
  }
  return Number.isFinite(l) && Number.isFinite(r) ? { l: l - box.left, r: box.right - r } : null;
}

/* sets the insets on the bar's active items (the page link or More); call after each render and on a resize */
export function evenUnderline(bar: HTMLElement | null) {
  if (!bar) return;
  for (const el of bar.querySelectorAll<HTMLElement>('.nav-item')) {
    if (!el.classList.contains('on')) {
      el.style.removeProperty('--ul-l');
      el.style.removeProperty('--ul-r');
      continue;
    }
    const ink = inkInsets(el);
    if (!ink) continue;
    el.style.setProperty('--ul-l', `${Math.round((ink.l - OVERHANG) * 4) / 4}px`);
    el.style.setProperty('--ul-r', `${Math.round((ink.r - OVERHANG) * 4) / 4}px`);
  }
}
