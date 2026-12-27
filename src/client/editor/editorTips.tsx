import { useEffect, useRef } from 'react';

const DELAY = 300;
/* after a tip hides, the next one within this long shows without the wait */
const WARM = 700;
/* controls along the left (the tool rails): the tip goes to their right */
const SIDE = '.tbe-rail, .cad-rail, .tbe-live-rail';
/* menus and lists of items: beside the whole menu, so the tip never hides the next items */
const MENU = '[role=menu], .tbe-ctx';
/* controls with their own hover card (the quality badge's breakdown): no tip on top of it */
const OWN_CARD = '.mq-wrap';
const OPEN_BAR_MENU = '.tbe-menu-box [role=menu]';
/* controls whose tip also shows on keyboard focus: the side panel's tabs, most of them only an icon */
const KEY_TIPS = '.tbe-tabs [role=tab]';
const coversMenu = (el: Element) => { const open = document.querySelector(OPEN_BAR_MENU); return !!open && !open.contains(el); };

/* the control a pointer is over that has an explanation, inside the editor */
function tipTarget(t: EventTarget | null): HTMLElement | null {
  if (!(t instanceof Element)) return null;
  const el = t.closest<HTMLElement>('[data-tip], [title]');
  if (!el || !el.closest('.tbe, .tbe-tips-scope') || el.closest(OWN_CARD) || coversMenu(el)) return null;
  /* (a title: moved to data-tip, so the browser's own tooltip stays away) */
  const ti = el.getAttribute('title');
  if (ti) {
    if (!el.dataset.tip) el.dataset.tip = ti;
    el.removeAttribute('title');
  }
  return el.dataset.tip?.trim() ? el : null;
}

export function EditorTips() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0, cur: HTMLElement | null = null, lastHide = 0;
    const hide = () => {
      clearTimeout(timer);
      timer = 0;
      const box = ref.current;
      if (box && !box.hidden) { box.hidden = true; lastHide = performance.now(); }
      cur = null;
    };
    const show = (el: HTMLElement, focused = false) => {
      const box = ref.current;
      if (!box || !el.isConnected || !(focused || el.matches(':hover')) || coversMenu(el)) return;
      box.textContent = el.dataset.tip ?? '';
      box.hidden = false;
      box.style.left = '0px';
      box.style.top = '0px';
      const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
      const W = innerWidth, H = innerHeight, g = 8;
      let x: number, y: number;
      const menu = el.closest<HTMLElement>(MENU)?.getBoundingClientRect();
      if (menu) {
        x = menu.right + g + b.width < W - 4 ? menu.right + g : menu.left - g - b.width;
        y = r.top + r.height / 2 - b.height / 2;
      } else if (el.closest(SIDE) && r.right + g + b.width < W - 4) {
        x = r.right + g;
        y = r.top + r.height / 2 - b.height / 2;
      } else {
        x = r.left + r.width / 2 - b.width / 2;
        y = r.bottom + g + b.height <= H - 4 ? r.bottom + g : r.top - g - b.height;
      }
      box.style.left = `${Math.round(Math.max(4, Math.min(W - b.width - 4, x)))}px`;
      box.style.top = `${Math.round(Math.max(4, Math.min(H - b.height - 4, y)))}px`;
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = tipTarget(e.target);
      if (el === cur) return;
      hide();
      if (!el) return;
      cur = el;
      const warm = performance.now() - lastHide < WARM;
      timer = window.setTimeout(() => show(el), warm ? 0 : DELAY);
    };
    const out = (e: PointerEvent) => {
      if (!cur) return;
      const to = e.relatedTarget as Node | null;
      if (to && cur.contains(to)) return;
      hide();
    };
    /* a press, a key, a scroll or the wheel: the tip goes (the control may move or change) */
    const gone = () => { if (cur || !ref.current?.hidden) { hide(); lastHide = 0; } };
    /* keyboard focus on a side panel tab: its tip at once (and gone when focus leaves) */
    const focusIn = (e: FocusEvent) => {
      const el = e.target instanceof HTMLElement && e.target.matches(KEY_TIPS) && e.target.matches(':focus-visible') ? tipTarget(e.target) : null;
      if (!el) return;
      hide();
      cur = el;
      show(el, true);
    };
    const focusOut = (e: FocusEvent) => { if (cur && e.target === cur) hide(); };
    document.addEventListener('focusin', focusIn, true);
    document.addEventListener('focusout', focusOut, true);
    document.addEventListener('pointerover', over, true);
    document.addEventListener('pointerout', out, true);
    document.addEventListener('pointerdown', gone, true);
    document.addEventListener('keydown', gone, true);
    document.addEventListener('scroll', gone, true);
    document.addEventListener('wheel', gone, { capture: true, passive: true });
    return () => {
      hide();
      document.removeEventListener('focusin', focusIn, true);
      document.removeEventListener('focusout', focusOut, true);
      document.removeEventListener('pointerover', over, true);
      document.removeEventListener('pointerout', out, true);
      document.removeEventListener('pointerdown', gone, true);
      document.removeEventListener('keydown', gone, true);
      document.removeEventListener('scroll', gone, true);
      document.removeEventListener('wheel', gone, true);
    };
  }, []);
  return <div ref={ref} className="tbe-tip" role="tooltip" data-testid="editor-tip" hidden />;
}
