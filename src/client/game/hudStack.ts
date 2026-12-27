
interface Box { l: number; r: number; t: number; b: number }
const GAP = 8;

const watching = new Map<HTMLElement, () => void>();

/* the score's stack's ref (React calls it with the element, then null when it goes): the layout runs on its .play */
export function hudStackRef(el: HTMLDivElement | null) {
  for (const [e, stop] of watching) {
    if (e === el || e.isConnected) continue;
    stop();
    watching.delete(e);
  }
  const play = el?.parentElement;
  if (!el || !play || watching.has(el) || typeof ResizeObserver === 'undefined') return;
  watching.set(el, watch(play, el));
}

function watch(play: HTMLElement, stack: HTMLElement) {
  const vars = new Map<string, string>();
  const setVar = (k: string, v: string) => {
    if (vars.get(k) === v) return;
    vars.set(k, v);
    play.style.setProperty(k, v);
  };
  let stackTop = '';
  const ro = new ResizeObserver(() => now());
  const seen = new Set<Element>();
  /* (what it watches: the corners' rows, the stack, the middle's pieces; new ones as they come) */
  const observe = () => {
    for (const e of play.querySelectorAll(':scope > .hud-tl, .hud-tl-top, .hud-tl-row, :scope > .hud-tr, .hud-corner, :scope > .ability-hud, :scope > .mini-card, .mini-card')) {
      if (!seen.has(e)) {
        seen.add(e);
        ro.observe(e);
      }
    }
    for (const e of seen) if (!e.isConnected) {
      ro.unobserve(e);
      seen.delete(e);
    }
  };
  const again = () => {
    ro.unobserve(play);
    ro.observe(play);
  };
  const now = () => layout();
  const layout = () => {
    if (!play.isConnected) return;
    const P = play.getBoundingClientRect();
    if (P.width < 1) return;
    const rel = (r: DOMRect): Box => ({ l: r.left - P.left, r: r.right - P.left, t: r.top - P.top, b: r.bottom - P.top });
    const lift = (e: Element) => {
      let y = 0;
      for (let n: Element | null = e; n && n !== play; n = n.parentElement) {
        const t = getComputedStyle(n).translate;
        if (t && t !== 'none') y += parseFloat(t.split(' ')[1] ?? '0') || 0;
      }
      return y;
    };
    const boxes = (q: string) => [...play.querySelectorAll(q)].flatMap((e) => {
      const r = e.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return [];
      const b = rel(r), y = lift(e);
      return [{ ...b, t: b.t - y, b: b.b - y }];
    });
    const stackH = stack.offsetHeight;
    setVar('--hud-stack-h', `${stackH}px`);
    let trLeft = P.right;
    for (const e of play.querySelectorAll(':scope > .hud-tr > :not(.hud-auto-note)')) {
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) trLeft = Math.min(trLeft, r.left);
    }
    setVar('--hud-tr-w', `${Math.max(0, Math.round(P.right - trLeft))}px`);
    /* the rows down the two sides at the top */
    const sides = boxes(':scope > .hud-tl .hud-tl-top > *, :scope > .hud-tl .hud-tl-row > *, :scope > .hud-tl > .vl-hud, :scope > .hud-tr > :not(.hud-auto-note)');
    /* the first spot from `y` down where a box `w` wide in the middle and `h` tall meets none of `others` */
    const place = (w: number, h: number, y: number, others: Box[]) => {
      const l = (P.width - w) / 2, r = l + w;
      for (let i = 0; i < 12; i++) {
        const hit = others.filter((s) => s.l < r - 1 && l < s.r - 1 && s.t < y + h - 1 && y < s.b - 1);
        if (!hit.length) break;
        y = Math.max(...hit.map((s) => s.b)) + GAP;
      }
      return y;
    };
    let lane = 0;
    const low = play.classList.contains('score-low');
    const placed: Box[] = [];
    if (!low) {
      const y = place(stack.offsetWidth, stackH, 12, sides);
      const v = `${Math.round(y)}px`;
      if (stackTop !== v) stack.style.top = stackTop = v;
      const l = (P.width - stack.offsetWidth) / 2;
      placed.push({ l, r: l + stack.offsetWidth, t: y, b: y + stackH });
      lane = y + stackH;
      setVar('--hud-stack-b', `${Math.round(lane)}px`);
    } else {
      if (stackTop) stack.style.top = stackTop = '';
      setVar('--hud-stack-b', '0px');
    }
    const ab = play.querySelector<HTMLElement>(':scope > .ability-hud');
    if (ab && ab.offsetWidth > 0) {
      const y = place(ab.offsetWidth, ab.offsetHeight, 58, [...sides, ...placed]);
      setVar('--hud-ab-y', `${Math.round(y)}px`);
      lane = Math.max(lane, y + ab.offsetHeight);
    }
    /* the toasts hang under the lowest of them (their own spot when that's lower) */
    const toasts = play.querySelector<HTMLElement>(':scope > .toasts');
    /* (on phones they hang from the bottom: nothing to push) */
    if (toasts && !matchMedia('(max-width: 640px)').matches) {
      const push = parseFloat(vars.get('--hud-toast-push') ?? '0') || 0;
      const natural = toasts.getBoundingClientRect().top - P.top - push;
      setVar('--hud-toast-push', `${Math.max(0, Math.round(lane + GAP - natural))}px`);
    }
    /* a mini-game's rule card: the mode's name and the rules toast go under it, in their order */
    const card = play.querySelector('.mini-card')?.getBoundingClientRect();
    const push = parseFloat(vars.get('--hud-card-push') ?? '0') || 0;
    let want = 0;
    if (card && card.width > 0) {
      const c = rel(card);
      for (const e of play.querySelectorAll<HTMLElement>(':scope > .mode-banner, :scope > .gr-toast')) {
        const r = rel(e.getBoundingClientRect());
        const t = r.t - push;
        if (r.l < c.r && c.l < r.r && t < c.b && c.t < t + (r.b - r.t)) want = Math.max(want, c.b + GAP - t);
      }
    }
    setVar('--hud-card-push', `${Math.round(want)}px`);
  };
  const mo = new MutationObserver(() => {
    observe();
    again();
  });
  mo.observe(play, { childList: true, attributes: true, attributeFilter: ['class'] });
  ro.observe(play);
  ro.observe(stack);
  /* (the first layout: the size observer's first answer, after the page's own layout) */
  observe();
  return () => {
    ro.disconnect();
    mo.disconnect();
    if (stackTop) stack.style.top = '';
  };
}
