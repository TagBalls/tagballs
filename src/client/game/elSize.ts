const sizes = new WeakMap<Element, { w: number; h: number }>();
let ro: ResizeObserver | null | undefined;

function observer() {
  if (ro === undefined) {
    ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((list) => {
        for (const e of list) {
          const s = sizes.get(e.target);
          if (s) {
            s.w = e.target.clientWidth;
            s.h = e.target.clientHeight;
          }
        }
      })
      : null;
  }
  return ro;
}

export function elSize(el: Element): { readonly w: number; readonly h: number } {
  let s = sizes.get(el);
  if (s) return s;
  s = { w: el.clientWidth, h: el.clientHeight };
  const o = observer();
  if (!o) return s;
  sizes.set(el, s);
  o.observe(el);
  return s;
}
