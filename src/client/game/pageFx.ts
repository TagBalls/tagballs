const PAGEFX_HOLD_MS = 20_000;

/* null: nothing to change; 0: change now; over 0: wait this long, then ask again */
function pageFxWait(changed: boolean, lastAt: number, now: number, hold = PAGEFX_HOLD_MS): number | null {
  if (!changed) return null;
  const left = lastAt + hold - now;
  return left > 0 ? left : 0;
}

let shown = { fx: false, blur: false };
let want = shown;
let lastAt = -1e9;
let timer: ReturnType<typeof setTimeout> | undefined;
const same = (a: typeof shown, b: typeof shown) => a.fx === b.fx && a.blur === b.blur;

function decide(now: number, force = false) {
  clearTimeout(timer);
  timer = undefined;
  const w = pageFxWait(!same(want, shown), force ? -1e9 : lastAt, now);
  if (w === null) return;
  if (w > 0) {
    timer = setTimeout(() => decide(performance.now()), w);
    return;
  }
  shown = want;
  lastAt = now;
  if (typeof document === 'undefined') return;
  document.body.classList.toggle('fx-off', shown.fx);
  document.body.classList.toggle('blur-off', shown.blur);
}

/* (force: a quality picked by hand, shown at once) */
export function setPageFx(fx: boolean, blur: boolean, now = performance.now(), force = false) {
  if (fx === want.fx && blur === want.blur && !timer && same(want, shown)) return;
  want = { fx, blur };
  decide(now, force);
}

/* the game's page let go: effects back on at once (a page change, not a flip in a game); the hold's clock is kept */
export function resetPageFx() {
  clearTimeout(timer);
  timer = undefined;
  shown = want = { fx: false, blur: false };
  if (typeof document !== 'undefined') document.body.classList.remove('fx-off', 'blur-off');
}
