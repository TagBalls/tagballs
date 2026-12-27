/* A value that follows another once it has stopped changing for `delay` ms and `busy()` is false (a stroke still
   going waits). Delay 0 follows at once. The editor runs its whole-map checks (problems, quality) on a big map's
   settled copy, so painting doesn't redo them for every cell. */
import { useEffect, useState } from 'react';

/* maps bigger than this (cells, per layer) settle; smaller ones check at once, as they always have */
export const SETTLE_CELLS = 3000;

export function useSettled<T>(value: T, delay: number, busy?: () => boolean): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (delay <= 0 || Object.is(value, settled)) return;
    let t = 0;
    const tick = () => {
      if (busy?.()) t = window.setTimeout(tick, delay);
      else setSettled(() => value);
    };
    t = window.setTimeout(tick, delay);
    return () => clearTimeout(t);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [value, delay]);
  return delay > 0 ? settled : value;
}
