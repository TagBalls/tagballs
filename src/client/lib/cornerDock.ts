
/* said on window when the row moved, for what sits beside it without reading the variables */
const DOCK_MOVED = 'tb:dock-moved';

const BTN = 44;
const GAP = 10;
/* what a row may never sit on, on a game page or in the editor */
const BLOCKERS = '.hud-top > *, .watch-bar, .tbe-status, .tbe-rail, .rv-bar';

/* what the row may not sit on, on the site's pages: a control (a button, a link, a field: its whole box when it is a
   control's size, else its text) or a line of text; never the dock's own parts or what opens from them */
const CONTROL = 'button, a[href], input, select, textarea, [role=button]';
const OWN = '.pw-pop, .ld-ball, .ld-card, .ld-cancel, .site-pop, .stoasts, .dn-toast';
const sitePage = () => !busyPage() && !document.querySelector('.pw-game');
/* drawn as a button: a fill, a picture or a border */
function boxy(e: Element): boolean {
  const cs = getComputedStyle(e);
  const seen = (c: string) => !/^(transparent|rgba\(.*,\s*0\))$/.test(c);
  return seen(cs.backgroundColor) || cs.backgroundImage !== 'none' || (parseFloat(cs.borderTopWidth) > 0 && seen(cs.borderTopColor)) || e.tagName === 'INPUT' || e.tagName === 'SELECT' || e.tagName === 'TEXTAREA';
}
/* the page's text and controls a row at `bottom` would cover (`text` false: its controls only): x0 to x1 are the row's
   ends */
function contentAt(x0: number, x1: number, bottom: number, H: number, text = true): DOMRect[] {
  const out: DOMRect[] = [];
  const seen = new Set<Element>(), small = new Set<Element>();
  const pad = GAP / 2;
  /* (the row's parts are drawn up to 12 px left of its worked-out end: the friends button on a phone) */
  const l = x0 - pad - 16, r = x1 + pad, t = H - bottom - BTN - pad, b = H - bottom + pad;
  const over = (q: DOMRect) => q.width > 1 && q.height > 1 && q.left < r && q.right > l && q.top < b && q.bottom > t;
  const range = document.createRange();
  /* (a point every 11 px: a text line is 14 px or more, a control 24) */
  const xs: number[] = [], ys: number[] = [];
  for (let x = l; x < r; x += 11) xs.push(x);
  for (let y = t; y < b; y += 11) ys.push(y);
  xs.push(r - 1);
  ys.push(b - 1);
  for (const x of xs) for (const y of ys) {
    if (x < 0 || y < 0 || y >= H) continue;
    for (const e of document.elementsFromPoint(x, y)) {
      if (seen.has(e)) continue;
      seen.add(e);
      if (e.closest(OWN)) continue;
      /* (a button's size and look, a fill or a border: its whole box, once; a plain link, or a card that is a link,
         counts by its text) */
      const c = e.closest(CONTROL);
      if (c && small.has(c)) continue;
      if (c) {
        const q = c.getBoundingClientRect();
        if (q.height <= 64 && over(q) && boxy(c)) {
          small.add(c);
          out.push(q);
          continue;
        }
      }
      if (!text) continue;
      for (const n of e.childNodes) {
        if (n.nodeType !== 3 || !n.textContent?.trim()) continue;
        range.selectNodeContents(n);
        for (const q of range.getClientRects()) if (over(q)) out.push(q);
      }
    }
  }
  return out;
}

let started = false;
let last = '';
let timer: ReturnType<typeof setInterval> | null = null;
let probe: HTMLElement | null = null;

/* the safe areas as px (env() can't be read from script directly) */
function safe(): { r: number; b: number } {
  if (!probe || !probe.isConnected) {
    probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;width:0;height:0;padding-right:env(safe-area-inset-right,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
    document.body.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  return { r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0 };
}
const shown = (e: Element) => {
  const r = e.getBoundingClientRect();
  return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden';
};

/* the row worked out now; written only when it changed */
export function placeDock() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const W = root.clientWidth, H = innerHeight;
  const s = safe();
  const tab = parseFloat(getComputedStyle(root).getPropertyValue('--tabbar-h')) || 0;
  const right = Math.max(16, s.r + 8);
  const base = Math.max(12, s.b + 8) + tab;
  const chat = [...document.querySelectorAll('[data-testid=pw-bubble]')].some(shown);
  const look = root.classList.contains('dock-look');
  const lookRight = chat ? right + BTN + GAP : right;
  const rowLeft = (look ? lookRight + BTN : chat ? right + BTN : right) + GAP;
  /* the game's full screen button (30 px and a gap) sits left of the row: part of what may not be covered */
  const game = !!document.querySelector('.pw-game .pw-fs');
  const left = W - rowLeft - (game ? 36 : 0);
  let bottom = base;
  /* (the end screen covers the HUD and keeps the row's band free itself) */
  const ending = [...document.querySelectorAll('.end-screen')].some(shown);
  /* (lowest first, so a bar above a bar it was lifted over counts too: the editor's status bar over its phone tool bar) */
  const under = ending ? [] : [...document.querySelectorAll(BLOCKERS)]
    .filter((e) => !e.closest('.pw-pop, .ld-card, [hidden], .game-keep.away') && shown(e))
    .map((e) => e.getBoundingClientRect())
    /* (bars only: a tall column, the editor's rail on a desktop, is beside the row, never under it) */
    .filter((r) => r.right > left && r.left < W - right && r.height < H * 0.4)
    .sort((a, b) => b.bottom - a.bottom);
  for (const r of under) {
    /* low enough that the row where it is now would touch it */
    if (H - r.bottom > bottom + BTN + GAP) continue;
    bottom = Math.max(bottom, Math.ceil(H - r.top + GAP));
  }
  const rest = bottom;
  /* the page's text or a control under the row: the row goes just above it (and above the next, if that put it on one);
     where the page is text all the way up, above its controls at least (a narrow window's Store: a card's buttons) */
  if (sitePage() && (chat || look)) {
    const from = bottom;
    /* (over text it goes up 200 px at most, so it stays a corner's row; over a control, up to the screen's lower half) */
    const lift = (text: boolean): number | null => {
      let at = from;
      const most = from + (text ? Math.min(200, H * 0.45) : H * 0.45);
      for (let k = 0; k < 12; k++) {
        const hit = contentAt(W - rowLeft + GAP, W - right, at, H, text);
        if (!hit.length) return at;
        at = Math.max(at + 1, ...hit.map((r) => Math.ceil(H - r.top + GAP)));
        if (at > most) return null;
      }
      return null;
    };
    bottom = lift(true) ?? lift(false) ?? from;
  }
  const key = `${right}|${bottom}|${rest}|${lookRight}|${rowLeft}|${chat ? 1 : 0}${look ? 1 : 0}`;
  if (key === last) return;
  last = key;
  const v = root.style;
  v.setProperty('--dock-btn', `${BTN}px`);
  v.setProperty('--dock-gap', `${GAP}px`);
  v.setProperty('--dock-right', `${right}px`);
  v.setProperty('--dock-bottom', `${bottom}px`);
  v.setProperty('--dock-look-right', `${lookRight}px`);
  v.setProperty('--dock-look-bottom', `${bottom}px`);
  v.setProperty('--dock-game-right', `${rowLeft}px`);
  v.setProperty('--dock-above', `${bottom + BTN + GAP}px`);
  v.setProperty('--dock-rest-above', `${rest + BTN + GAP}px`);
  root.classList.toggle('dock-lifted', bottom > base);
  dispatchEvent(new Event(DOCK_MOVED));
}

/* something in the corner came or went (the chat button mounting, full screen): place it again soon */
let soon = 0;
export function pokeDock() {
  if (typeof requestAnimationFrame === 'undefined' || soon) return;
  soon = requestAnimationFrame(() => {
    soon = 0;
    placeDock();
  });
}

/* the pages with things at the bottom the row must keep clear of (the others: the page's own text and controls);
   checked once a second while the tab is visible */
const busyPage = () => /^\/(play|watch|sandbox|editor|tutorial)(\/|$)|^\/(g|h|r|hc|clips)\/|^\/replays\/[^/]+$/.test(location.pathname);
function follow() {
  const want = !document.hidden;
  if (want && !timer) timer = setInterval(placeDock, 1000);
  else if (!want && timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function startCornerDock(onNav: (f: () => void) => void) {
  if (started || typeof window === 'undefined') return;
  started = true;
  placeDock();
  addEventListener('resize', pokeDock);
  /* a site page scrolled: place the row once the scroll stops */
  let still = 0;
  addEventListener('scroll', () => {
    if (!sitePage()) return;
    clearTimeout(still);
    still = window.setTimeout(placeDock, 140);
  }, { passive: true, capture: true });
  document.addEventListener('fullscreenchange', pokeDock);
  document.addEventListener('visibilitychange', follow);
  /* html classes: dock-look (the circle), the phone tab bar's, full screen's */
  new MutationObserver(pokeDock).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  onNav(() => {
    pokeDock();
    follow();
  });
  follow();
}
