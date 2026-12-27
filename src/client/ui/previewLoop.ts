
import { createElement } from 'react';

type RenderMod = typeof import('../game/render');
let mod: RenderMod | null = null;
let loading: Promise<RenderMod> | null = null;
/* when the art arrived (performance.now()): a slot's wait for its pictures is capped from then */
let artAt = 0;
/* the drawing code without the looks' art (a ball in a built-in look: ui/avatar.tsx), or null */
let bare: RenderMod | null = null;
let bareLoading: Promise<RenderMod> | null = null;
export const artBare = () => mod ?? bare;
export function loadArtBare() {
  return (bareLoading ??= import('../game/render').then((m) => (bare = m), (e) => {
    bareLoading = null;
    throw e;
  }));
}

/* return false when nothing could be drawn yet (the art isn't loaded): the canvas is tried again first */
type PreviewDraw = (g: CanvasRenderingContext2D, t: number, dt: number, w: number, h: number) => boolean | void;

interface Entry {
  c: HTMLCanvasElement;
  /* made at the first drawing, in the loop: getContext reads the canvas's style, so making it as a card mounts would
     work out the style of every new card right there */
  g: CanvasRenderingContext2D | null;
  /* a kept still to put up at the first chance */
  shown?: HTMLCanvasElement;
  draw: { current: PreviewDraw };
  key?: string;
  /* seconds simulated before the still is taken */
  poster: number;
  visible: boolean;
  /* under the pointer: animates */
  hot: boolean;
  /* not in a card (the loadout, the buy dialog, pickers): animates for a moment after it comes on screen (LIVE_MS),
     and while hovered; in the buy dialog, all the time it's open */
  live: boolean;
  liveUntil: number;
  drawn: boolean;
  last: number;
  w: number;
  h: number;
  /* the ResizeObserver has answered (a canvas of no size then has nothing to draw: it doesn't hold its slot) */
  sized: boolean;
  /* the PreviewSlot it's in */
  slotEl: Element | null;
  /* swapping in (a new look on a canvas already showing one): drawn here, put up with the others (see swaps) */
  out: HTMLCanvasElement | null;
}

/* A look's slot (PreviewSlot): `display: contents`, hidden until shown; `box` (its parent) is what's watched. */
interface Slot {
  el: HTMLElement;
  box: Element;
  up: boolean;
  visible: boolean;
  /* the IntersectionObserver has answered */
  known: boolean;
}

/* milliseconds of still drawing per frame, beyond the animated ones; at least one still draws each frame */
const BUDGET = 5;
/* and never more than this many per frame */
const MAX_PER_FRAME = 8;
/* the simulated frames before a still: this many a second */
const POSTER_FPS = 20;
/* while the page scrolls: only pictures that just came into view, one a frame, so scrolling keeps its frame rate */
const SCROLL_BUDGET = 2;
const SCROLL_MAX = 1;
let lastScroll = -1e9;
/* the last time cards mounted (a tab, a filter, a page): drawing ahead waits until the page has been quiet a moment */
let lastMount = -1e9;
const QUIET = 400;
if (typeof window !== 'undefined') window.addEventListener('scroll', () => (lastScroll = performance.now()), { passive: true, capture: true });
const entries = new Map<Element, Entry>();
const visible = new Set<Entry>();
/* previews by the slot they're in */
const bySlot = new Map<Element, Set<Entry>>();
/* every slot, the ones not shown yet, the ones on screen (or within the margin) */
const slots = new Map<Element, Slot>();
const hidden = new Set<Slot>();
const onScreen = new Set<Slot>();
/* mounted since the last frame: its kept still goes up then; slots likewise */
const fresh = new Set<Entry>();
const freshSlots = new Set<Slot>();
/* milliseconds of still drawing per frame while slots on screen wait for their pictures (nothing on screen changes
   meanwhile), and how many at most */
const HOLD_BUDGET = 12;
const HOLD_MAX = 40;
/* how long slots on screen wait for each other once the art is in: then the ready ones show */
const HOLD_CAP = 1500;
let holdFrom = 0;
/* previews swapping to a new look on a canvas already showing one (the store's Red and Blue): the old picture stays up
   until every one on screen has its new one, then they all change in one frame; `leaving` holds, until the next frame,
   the entry a canvas just dropped, so the one that replaces it can tell */
const swaps = new Set<Entry>();
const leaving = new Map<HTMLCanvasElement, Entry>();
let swapFrom = 0;
const swapReady = (e: Entry) => !!e.shown || e.drawn || (e.sized && (!e.w || !e.h));
/* the new look up, from its kept still or what it drew off to the side (one with nothing to draw, of no size, keeps the
   old picture and draws on its own canvas from then on) */
function swapIn(e: Entry) {
  const src = e.shown ?? (e.drawn ? e.out : null);
  e.out = null;
  e.g = null;
  e.shown = undefined;
  swaps.delete(e);
  if (src?.width) putUp(e, src);
}

/* keys of mounted previews: their stills stay in the cache */
const mounted = new Map<string, number>();
let raf = 0;

/* finished stills by key, least recently used dropped first, so a card that comes back has its picture at once */
const cache = new Map<string, HTMLCanvasElement>();
const CACHE_MAX = 600;
function remember(e: Entry) {
  if (!e.key || !e.drawn || !(e.out ?? e.c).width) return;
  let k = cache.get(e.key);
  if (k) cache.delete(e.key);
  else {
    /* (the least recently used still whose card isn't mounted) */
    if (cache.size >= CACHE_MAX) for (const old of cache.keys()) if (!mounted.has(old)) { cache.delete(old); break; }
    k = document.createElement('canvas');
  }
  cache.set(e.key, k);
  const from = e.out ?? e.c;
  k.width = from.width;
  k.height = from.height;
  k.getContext('2d')!.drawImage(from, 0, 0);
}
/* the still for this key and size, if one was kept */
const dpr = () => Math.min(2, window.devicePixelRatio || 1);

/* a slot whose pictures are all in: its canvases drawn (one of no size has nothing to draw), nothing inside marked
   data-pv-wait, its images loaded */
function ready(s: Slot) {
  for (const e of bySlot.get(s.el) ?? []) if (e.shown || !(e.drawn || (e.sized && (!e.w || !e.h)))) return false;
  if (s.el.querySelector('[data-pv-wait]')) return false;
  for (const img of s.el.getElementsByTagName('img')) if (!img.complete) return false;
  return true;
}
function reveal(s: Slot) {
  s.up = true;
  s.el.dataset.up = '1';
  hidden.delete(s);
}
const holding = () => {
  for (const s of onScreen) if (!s.up) return true;
  return false;
};
/* a preview on screen still drawing its new look */
const swapWaiting = () => {
  for (const e of swaps) if (e.visible && !swapReady(e)) return true;
  return false;
};

/* the size of a laid-out preview canvas by its class: a card skipped by content-visibility has no size of its own,
   and its still is drawn ahead at this one (every card's preview of a class has the same size) */
const sizeByClass = new Map<string, [number, number]>();
const sizeOf = (e: Entry): [number, number] => (e.w && e.h ? [e.w, e.h] : sizeByClass.get(e.c.className) ?? [0, 0]);

/* a mounted preview off screen with its still still to draw (or a kept one to put up) */
const ahead = () => {
  /* (one with no size, e.g. in a closed panel, can't be drawn: it doesn't keep the loop awake) */
  for (const e of entries.values()) if (!e.visible && sizeOf(e)[0] && (e.shown || !e.drawn)) return true;
  return false;
};
function wake() {
  if (!raf && (fresh.size || freshSlots.size || visible.size || hidden.size || swaps.size || ahead()) && typeof requestAnimationFrame !== 'undefined') raf = requestAnimationFrame(frame);
}

/* one frame of a preview at time `now` (ms) */
const ctx = (e: Entry) => (e.g ??= (e.out ?? e.c).getContext('2d')!);
/* a kept still onto its canvas */
function putUp(e: Entry, k: HTMLCanvasElement) {
  const g = ctx(e);
  if (e.c.width !== k.width || e.c.height !== k.height) {
    e.c.width = k.width;
    e.c.height = k.height;
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, k.width, k.height);
  g.drawImage(k, 0, 0);
}

function drawAt(e: Entry, now: number, dt: number, W: number, H: number, k: number) {
  const g = ctx(e);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  g.setTransform(k, 0, 0, k, 0, 0);
  try {
    return e.draw.current(g, now / 1000, dt, e.w, e.h) !== false;
  } catch (err) {
    /* one broken preview mustn't stop the others: it keeps what it has and isn't tried again */
    console.error(err);
    e.hot = e.live = false;
    e.drawn = true;
    return true;
  }
}

/* `still`: its first picture, after `poster` seconds simulated (the effect at its moment) */
function paint(e: Entry, now: number, still = false) {
  if (!e.w || !e.h) return;
  const k = dpr();
  const W = Math.round(e.w * k), H = Math.round(e.h * k);
  /* (swapping in: off to the side) */
  const c = e.out ?? e.c;
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  if (still && e.poster > 0) {
    const step = 1000 / POSTER_FPS;
    for (let at = now - e.poster * 1000; at < now - 1; at += step) if (!drawAt(e, at, step / 1000, W, H, k) || e.drawn) break;
    /* (it broke on the way) */
    if (e.drawn) return;
  }
  const ok = drawAt(e, now, still || !e.last ? 1 / POSTER_FPS : Math.min(0.05, (now - e.last) / 1000), W, H, k);
  e.last = now;
  if (ok && !e.drawn) {
    e.drawn = true;
    e.c.dataset.drawn = '1';
    remember(e);
  }
}

function frame(now: number) {
  raf = 0;
  leaving.clear();
  /* just mounted: kept stills go up now, and when every new slot then has its pictures (a tab or page seen before),
     they all show in this frame, before it paints, without waiting to learn where they are */
  for (const e of fresh) {
    if (e.shown && !e.out && entries.get(e.c) === e) {
      putUp(e, e.shown);
      e.shown = undefined;
    }
  }
  fresh.clear();
  if (freshSlots.size) {
    const list = [...freshSlots].filter((s) => !s.up && slots.get(s.el) === s);
    freshSlots.clear();
    if (list.every(ready)) for (const s of list) reveal(s);
  }
  if (!visible.size && !hidden.size && !swaps.size && !ahead()) return;
  const t0 = performance.now();
  const scrolling = t0 - lastScroll < 150;
  /* slots on screen waiting for their pictures: nothing there changes until they're all in, so draw more a frame */
  const hold = !scrolling && (holding() || swapWaiting());
  const budget = scrolling ? SCROLL_BUDGET : hold ? HOLD_BUDGET : BUDGET, cap = scrolling ? SCROLL_MAX : hold ? HOLD_MAX : MAX_PER_FRAME;
  /* `more`: work for the next frame; `later`: work that waits for the page to be still (no frames until then) */
  let more = false, later = false, n = 0;
  for (const e of visible) {
    if (e.shown && !e.out) {
      putUp(e, e.shown);
      e.shown = undefined;
    }
    /* under the pointer (not while scrolling) or outside a card: every frame */
    if ((e.hot && !scrolling) || (e.live && now < e.liveUntil)) {
      paint(e, now);
      more = true;
    } else if (e.hot && e.drawn) {
      /* (held still while the page scrolls: look again once it's still) */
      later = true;
    } else if (!e.drawn) {
      /* a still still to draw: inside the budget, at least one a frame */
      if (n && (performance.now() - t0 > budget || n >= cap)) {
        more = true;
        continue;
      }
      paint(e, now, true);
      n++;
      if (!e.drawn) more = true;
    }
  }
  /* then stills of the mounted cards off screen, while the page is still (no scroll, nothing mounted for a moment) and
     there's budget left */
  if (!scrolling && t0 - lastMount > QUIET) {
    for (const e of entries.values()) {
      if (e.visible) continue;
      /* (skipped by content-visibility: drawn at its class's size, which it has once laid out) */
      if (!e.w || !e.h) [e.w, e.h] = sizeOf(e);
      if (!e.w || !e.h) continue;
      /* (a kept still goes up at once: no drawing; swapping in, below) */
      if (e.shown && !e.out) {
        putUp(e, e.shown);
        e.shown = undefined;
        continue;
      }
      if (e.drawn || e.shown) continue;
      /* (inside the budget only: nobody is waiting for these) */
      if (performance.now() - t0 > budget || n >= cap) {
        more = true;
        break;
      }
      paint(e, now, true);
      n++;
      if (!e.drawn) more = true;
    }
  } else if (ahead()) later = true;
  /* (quiet a moment after mounting: look again then) */
  if (!more && t0 - lastMount <= QUIET && ahead()) later = true;
  /* new looks on canvases already showing one: those on screen all in the same frame, once each one's is ready (or
     HOLD_CAP after the swap began and the art is in, the ready ones); those off screen as soon as they're ready */
  if (swaps.size) {
    const wait = swapWaiting();
    const late = wait && (mod || !loading) && t0 - Math.max(swapFrom, artAt) > HOLD_CAP;
    for (const e of [...swaps]) if (swapReady(e) && (!wait || late || !e.visible)) swapIn(e);
    if (swaps.size) more = true;
    else swapFrom = 0;
  }
  /* the slots on screen not shown yet: all in the same frame, once each one's pictures are in; HOLD_CAP after the art
     arrived (or with no art coming), the ready ones anyway */
  let waiting = 0, all = true;
  for (const s of onScreen) if (!s.up) (waiting++, ready(s) || (all = false));
  if (!waiting) holdFrom = 0;
  else if (all) {
    for (const s of [...onScreen]) if (!s.up) reveal(s);
    holdFrom = 0;
  } else {
    holdFrom ||= t0;
    if ((mod || !loading) && t0 - Math.max(holdFrom, artAt) > HOLD_CAP) for (const s of [...onScreen]) if (!s.up && ready(s)) reveal(s);
    more = true;
  }
  /* slots known to be off screen show as soon as they're ready (nobody sees it happen) */
  for (const s of [...hidden]) if (s.known && !s.visible && ready(s)) reveal(s);
  /* asleep until something changes (a card scrolls in, the pointer arrives, the art loads, a size changes); work that
     waits for a still page wakes the loop once it is, not a frame at a time while it scrolls (perf #7: the loop ran
     every frame of a scroll for stills it would not draw until the scroll stopped) */
  if (more) raf = requestAnimationFrame(frame);
  else if (later) wakeWhenStill();
}
let stillTimer = 0;
function wakeWhenStill() {
  if (stillTimer) return;
  const due = Math.max(lastScroll + 150, lastMount + QUIET) - performance.now();
  stillTimer = window.setTimeout(() => {
    stillTimer = 0;
    wake();
  }, Math.max(0, due) + 10);
}

