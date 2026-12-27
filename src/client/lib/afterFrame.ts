const onGamePage = () => /^\/(play|sandbox|watch|g\/|h\/)/.test(location.pathname);
const waiting = () => (onGamePage() ? !document.querySelector('canvas.game-canvas') : false) || !!document.querySelector('[data-testid=load-wait]');
export function afterFirstFrame(fn: () => void) {
  if (!waiting()) return fn();
  const t0 = performance.now();
  const poll = () => (waiting() && performance.now() - t0 < 15_000 ? void setTimeout(poll, 40) : fn());
  setTimeout(poll, 40);
}
