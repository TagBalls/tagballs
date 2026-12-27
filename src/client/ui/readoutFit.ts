
const FIT_STEPS = 4;
/* the Menu button's spot as the top left keeps it from this row: its 64 px, 8 px each side, 12 px between the two sides
   and the top left's own 12 px margin (playWindow.css .hud-tl: 100% - 116px - --hud-tr-w, the row's 12 px margin in it) */
const MENU_SPOT = 104;
/* with the top left not beside the row (phones, narrow windows: under it), the Menu button's spot from the game's left
   edge: its 64 px and 8 px each side (ui/playFrame.tsx places it there) */
const EDGE_SPOT = 80;
/* the most steps the readout takes to keep the top left's first row on one line */
const ONE_ROW_STEPS = 2;

const cut = (ns: HTMLElement) => {
  if (ns.scrollWidth > ns.clientWidth + 0.5) return true;
  for (const e of ns.querySelectorAll<HTMLElement>('.nreg')) if (e.scrollWidth > e.clientWidth + 0.5) return true;
  return false;
};

/* the two rooms (above), or null where the row isn't in a game's box */
function rooms(ns: HTMLElement): { oneRow: number; least: number } | null {
  const row = ns.parentElement, play = ns.closest<HTMLElement>('.play');
  if (!row || !play) return null;
  const P = play.getBoundingClientRect(), R = row.getBoundingClientRect();
  if (P.width < 1 || R.height < 1) return null;
  let wide = P.left, line = P.left, spot = EDGE_SPOT;
  const tl = play.querySelector(':scope > .hud-tl');
  const top = tl?.querySelector<HTMLElement>(':scope > .hud-tl-top');
  const T = tl?.getBoundingClientRect();
  /* (the top left beside the row, on its line: its own left plus its widest item, or plus all its items in a line) */
  if (T && top && T.top < R.bottom && T.top + 30 > R.top) {
    const ws = [...top.children].map((e) => e.getBoundingClientRect().width).filter((w) => w > 0);
    const gap = parseFloat(getComputedStyle(top).columnGap) || 0;
    wide = T.left + Math.max(0, ...ws);
    line = T.left + ws.reduce((a, w) => a + w, 0) + gap * Math.max(0, ws.length - 1);
    spot = MENU_SPOT;
  }
  const room = (left: number) => Math.max(0, Math.floor(R.right - left - spot));
  return { oneRow: room(line), least: room(wide) };
}

const setRoom = (play: HTMLElement, px: number) => {
  const v = `${px}px`;
  if (play.style.getPropertyValue('--hud-row-room') !== v) play.style.setProperty('--hud-row-room', v);
};

/* the first step that fits the room as it is now; one layout read a step, at most FIT_STEPS + 1 */
function steps(ns: HTMLElement, most = FIT_STEPS) {
  let step = 0;
  ns.dataset.fit = '0';
  while (step < most && cut(ns)) ns.dataset.fit = String(++step);
  return !cut(ns);
}

const lastFit = new WeakMap<HTMLElement, { key: string; fit: string | undefined }>();

/* the room and the step: the top left kept on one line if the readout fits that within ONE_ROW_STEPS, else the least
   room and every step it needs */
function fitNow(ns: HTMLElement) {
  if (!ns.isConnected) return;
  const r = rooms(ns), play = ns.closest<HTMLElement>('.play');
  /* (the same words in the same rooms, the fonts and the window as they were: the same step; the numbers sit in
     slots at least 3 wide (game.css .nnum), so a new ping or frame rate is the same words up to 3 digits) */
  const key = `${(ns.textContent ?? '').replace(/\d+/g, (d) => (d.length > 3 ? d.replace(/\d/g, '#') : '#'))}|${r?.oneRow}|${r?.least}|${innerWidth}|${typeof document.fonts === 'undefined' ? '' : document.fonts.status}`;
  const was = lastFit.get(ns);
  if (was && was.key === key && was.fit === ns.dataset.fit) return;
  fitRooms(ns, r, play);
  lastFit.set(ns, { key, fit: ns.dataset.fit });
}

function fitRooms(ns: HTMLElement, r: ReturnType<typeof rooms>, play: HTMLElement | null) {
  if (r && play) {
    setRoom(play, r.oneRow);
    if (steps(ns, ONE_ROW_STEPS)) return;
    setRoom(play, r.least);
  }
  steps(ns);
}

/* measure readout `ns` again in the next frame's own pass after the browser's layout, before it's drawn (its watcher's
   size observer's first answer for the game's box observed again), so its reads force no layout; unwatched, at once */
const refits = new WeakMap<HTMLElement, () => void>();
export function fitSoon(ns: HTMLElement) {
  const again = refits.get(ns);
  if (again) again();
  else fitNow(ns);
}

export function watchFit(ns: HTMLElement): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const ro = new ResizeObserver(() => fitNow(ns));
  const row = ns.parentElement;
  const play = ns.closest('.play');
  const seen = new Set<Element>();
  /* (the game's box; the row's parts, the readout too: its own parts coming and going, and a step that fits gives the
     same size again, so it settles at once; the top left's first row and its items. The room never changes by CSS
     alone: a step chosen in a smaller room is measured again whenever the room grows) */
  const observe = () => {
    const tlTop = play?.querySelector(':scope > .hud-tl > .hud-tl-top');
    const want = [play ?? document.documentElement, ...(row ? [...row.children] : [ns]), ...(tlTop ? [tlTop, ...tlTop.children] : [])];
    for (const e of want) if (!seen.has(e)) {
      seen.add(e);
      ro.observe(e);
    }
    for (const e of seen) if (!want.includes(e)) {
      ro.unobserve(e);
      seen.delete(e);
    }
  };
  observe();
  const box = play ?? document.documentElement;
  const again = () => {
    ro.unobserve(box);
    ro.observe(box);
  };
  refits.set(ns, again);
  const mo = new MutationObserver(() => {
    observe();
    again();
  });
  if (row) mo.observe(row, { childList: true });
  mo.observe(ns, { childList: true });
  const tlTop = play?.querySelector(':scope > .hud-tl > .hud-tl-top');
  if (tlTop) mo.observe(tlTop, { childList: true });
  return () => {
    refits.delete(ns);
    ro.disconnect();
    mo.disconnect();
  };
}
