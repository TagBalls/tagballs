import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject, type UIEvent } from 'react';
import { atBottom } from './stickLogic';

export function useChatStick<T extends HTMLElement = HTMLDivElement>(last: unknown, opts: { reset?: unknown; ext?: RefObject<T | null> } = {}) {
  const [el, setEl] = useState<T | null>(null);
  const stuck = useRef(true);
  const [fresh, setFresh] = useState(0);
  const ext = opts.ext as { current: T | null } | undefined;
  const ref = useCallback((node: T | null) => {
    setEl(node);
    if (ext) ext.current = node;
  }, [ext]);
  const pin = useCallback(() => {
    if (el) el.scrollTop = el.scrollHeight;
  }, [el]);
  /* a new conversation: stuck again */
  useLayoutEffect(() => {
    stuck.current = true;
    setFresh(0);
    pin();
  }, [opts.reset, el]);
  /* a new line: down to it, or (scrolled up) the chip */
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (stuck.current) pin();
    else setFresh((n) => n + 1);
  }, [last]);
  /* the box or a line changing size, lines coming and going: stuck, pinned again */
  useEffect(() => {
    if (!el) return;
    const again = () => {
      if (stuck.current) el.scrollTop = el.scrollHeight;
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(again) : null;
    const watch = () => {
      if (!ro) return;
      ro.disconnect();
      ro.observe(el);
      for (const c of el.children) ro.observe(c);
    };
    watch();
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => {
      watch();
      again();
    }) : null;
    mo?.observe(el, { childList: true });
    return () => {
      ro?.disconnect();
      mo?.disconnect();
    };
  }, [el]);
  const onScroll = useCallback((e: UIEvent<HTMLElement>) => {
    const t = e.currentTarget;
    const at = atBottom(t.scrollHeight, t.scrollTop, t.clientHeight);
    stuck.current = at;
    if (at) setFresh(0);
  }, []);
  /* down to the newest, stuck again (after you send a line, or the chip) */
  const down = useCallback(() => {
    stuck.current = true;
    setFresh(0);
    pin();
  }, [pin]);
  const chip = fresh > 0
    ? createElement('button', { type: 'button', className: 'chat-new', 'data-testid': 'chat-new', onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(), onClick: down },
      'New messages',
      createElement('svg', { width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, createElement('path', { d: 'M12 5v14M6 13l6 6 6-6' })))
    : null;
  return { ref, onScroll, chip, down, stuck: () => stuck.current };
}
