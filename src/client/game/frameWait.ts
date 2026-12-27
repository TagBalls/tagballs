import { useEffect, useRef, useState } from 'react';

export function useFrameWait<C extends { map: unknown }>(c: C | null, need: (c: C) => boolean, ready: () => boolean, load: () => Promise<unknown>): boolean {
  const done = useRef(false);
  const [, bump] = useState(0);
  const [over, setOver] = useState(false);
  const wait = !done.current && !over && !!c?.map && !ready() && need(c);
  if (c?.map && !wait) done.current = true;
  useEffect(() => {
    if (!wait) return;
    let live = true;
    load().then(() => live && bump((n) => n + 1), () => live && setOver(true));
    const t = setTimeout(() => setOver(true), 8000);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [wait]); // eslint-disable-line react-hooks/exhaustive-deps
  return wait;
}
