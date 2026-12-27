/* Dialogs and the keyboard (a11y), for every modal dialog on the site at once (role="dialog" or "alertdialog" with
   aria-modal="true"; 28 of them, most with no focus handling of their own):
   - when one opens, focus moves into it: the dialog itself (made focusable), so a screen reader names it and Enter
     can't press a Buy button by accident; a control it focused itself (autoFocus) stays;
   - Tab and Shift+Tab go round its controls and never behind it;
   - when it closes, focus goes back to what had it (the button that opened it).
   A dialog that already does this (ui/confirmUi.tsx) is left as it is: focus is inside it already. Started once from
   lib/a11yApply.ts. Watching the page's elements costs nothing a frame: the canvas never adds any. */

const FOCUSABLE = ['a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])', 'textarea:not([disabled])', 'summary', '[tabindex]', '[contenteditable="true"]'].map((x) => `${x}:not([tabindex="-1"])`).join(', ');
const MODAL = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';

/* the controls Tab can reach inside `box`, in order (hidden ones left out) */
function tabbables(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[inert]') && (el.offsetParent !== null || el.getClientRects().length > 0));
}

/* Tab from the last control goes to the first, Shift+Tab from the first to the last, and focus outside comes back in;
   true when it moved focus */
function trapTab(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>, box: HTMLElement): boolean {
  if (e.key !== 'Tab') return false;
  const els = tabbables(box);
  const at = document.activeElement;
  if (!els.length) {
    e.preventDefault();
    box.focus();
    return true;
  }
  const first = els[0], last = els[els.length - 1];
  if (e.shiftKey && (at === first || at === box || !box.contains(at))) {
    e.preventDefault();
    last.focus();
    return true;
  }
  if (!e.shiftKey && (at === last || !box.contains(at))) {
    e.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

interface Open {
  el: HTMLElement;
  before: HTMLElement | null;
}
const open: Open[] = [];
/* the last element focused outside every dialog: what a dialog gives focus back to (a dialog that focuses its own box
   as it mounts has already taken focus by the time it is seen) */
let lastOutside: HTMLElement | null = null;
/* Shift was held for the Tab that moved focus (focusin below sends it to the far end) */
let backwards = false;

function opened(el: HTMLElement) {
  if (open.some((o) => o.el === el)) return;
  const a = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  const before = a && !el.contains(a) ? a : lastOutside && !el.contains(lastOutside) ? lastOutside : null;
  open.push({ el, before });
  /* (after React's own effects: an autoFocus or a dialog's own focus call wins) */
  queueMicrotask(() => {
    if (!el.isConnected || el.contains(document.activeElement) || !el.getClientRects().length) return;
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
  });
}

function closed(o: Open) {
  open.splice(open.indexOf(o), 1);
  const a = document.activeElement;
  if (o.before?.isConnected && (!a || a === document.body || !a.isConnected)) o.before.focus({ preventScroll: true });
}

let started = false;
export function startDialogFocus() {
  if (started || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  started = true;
  const scan = (n: Node) => {
    if (n.nodeType !== 1) return;
    const el = n as HTMLElement;
    if (el.matches(MODAL)) opened(el);
    else el.querySelectorAll<HTMLElement>(MODAL).forEach(opened);
  };
  new MutationObserver((list) => {
    for (const m of list) {
      m.addedNodes.forEach(scan);
      if (m.type === 'attributes' && m.target.nodeType === 1 && (m.target as HTMLElement).matches(MODAL)) opened(m.target as HTMLElement);
    }
    if (open.length) for (const o of [...open]) if (!o.el.isConnected || !o.el.matches(MODAL)) closed(o);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal'] });
  document.querySelectorAll<HTMLElement>(MODAL).forEach(opened);
  const topOpen = () => {
    const top = open[open.length - 1];
    /* (a dialog hidden by its page's CSS traps nothing) */
    return top?.el.isConnected && top.el.getClientRects().length ? top.el : null;
  };
  /* (on the window, capturing, and added before any page code: a component's own key handler can't swallow it first) */
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    backwards = e.shiftKey;
    const top = topOpen();
    if (!top || trapTab(e, top) || e.defaultPrevented) return;
    /* (and if the browser's own Tab still left it, out to the address bar or the page, back in at the far end) */
    setTimeout(() => {
      if (topOpen() !== top || top.contains(document.activeElement)) return;
      const els = tabbables(top);
      (els.length ? els[e.shiftKey ? els.length - 1 : 0] : top).focus({ preventScroll: true });
    }, 0);
  }, true);
  /* focus that still gets out (a control the list above missed, a click behind) comes back in, at the end it was
     heading for */
  document.addEventListener('focusin', (e) => {
    const t = e.target as HTMLElement | null;
    const top = topOpen();
    if (!top) {
      if (t && t !== document.body && !t.closest(MODAL)) lastOutside = t;
      return;
    }
    if (!t || top.contains(t) || t.closest(MODAL)) return;
    const els = tabbables(top);
    (els.length ? els[backwards ? els.length - 1 : 0] : top).focus({ preventScroll: true });
  });
}
