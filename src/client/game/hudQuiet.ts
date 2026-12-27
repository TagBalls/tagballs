const HUD_QUIET_MS = 3000;
/* how near the top of the game (and the bottom-right corner) the pointer wakes them, px */
const HUD_WAKE_TOP = 140;
const HUD_WAKE_CORNER = 150;

let timer: ReturnType<typeof setTimeout> | undefined;
let on = false;
let leftQuietAt = 0;
const quiet = (v: boolean) => {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('hud-quiet', v);
};
/* back to full, and quiet again after the wait */
export function hudWake() {
  if (!on) return;
  quiet(false);
  clearTimeout(timer);
  timer = setTimeout(() => quiet(true), HUD_QUIET_MS);
}
/* the pointer at (x, y) over the game area `r`: near the top strip or the bottom-right corner, or on a HUD control */
function nearHud(x: number, y: number, r: { left: number; top: number; right: number; bottom: number }, onControl: boolean) {
  if (onControl) return true;
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
  return y - r.top < HUD_WAKE_TOP || (r.right - x < HUD_WAKE_CORNER && r.bottom - y < HUD_WAKE_CORNER);
}
/* on while a game is shown with the setting on; returns the stop */
export function startHudQuiet(area: () => HTMLElement | null): () => void {
  on = true;
  /* (the HUD faded in the game just left, a moment ago: this one starts faded, not back at full) */
  if (performance.now() - leftQuietAt < 15_000) {
    quiet(true);
    clearTimeout(timer);
  } else hudWake();
  const move = (e: PointerEvent) => {
    const el = area();
    if (!el) return;
    const t = e.target as HTMLElement | null;
    const onControl = !!t?.closest?.('.hud-tl, .hud-tr, .pw-fs, .pw-peek, .qbadge-wrap');
    if (nearHud(e.clientX, e.clientY, el.getBoundingClientRect(), onControl)) hudWake();
  };
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerdown', move, { passive: true });
  return () => {
    leftQuietAt = typeof document !== 'undefined' && document.documentElement.classList.contains('hud-quiet') ? performance.now() : 0;
    on = false;
    clearTimeout(timer);
    quiet(false);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerdown', move);
  };
}
