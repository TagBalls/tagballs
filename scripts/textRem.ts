/* Text size (Settings > Accessibility, client/lib/textSize.ts): the stylesheets are written in px, and px text ignores
   the browser's own font size and any setting of ours. This Vite step rewrites, as each stylesheet is built, every
   font size and px line height into rem (16 px = 1 rem), so the page looks the same at the browser's default and grows
   with <html>'s font size: the browser's setting, times the Text size setting. Only text: boxes, gaps, borders and
   media queries keep their px. The sources stay in px (1,900 declarations; every other worker's CSS keeps working).
   Covered: font-size, line-height, the size and line height in the font shorthand, and the --fs-* type scale tokens.
   scripts/text-rem-test.ts. */
import type { Plugin } from 'vite';

const rem = (px: string) => {
  const v = Number(px) / 16;
  return `${Number(v.toFixed(5))}rem`;
};
const PX = /(-?\d*\.?\d+)px\b/g;

/* one stylesheet's text, px font sizes as rem */
export function textRem(css: string): string {
  /* (declarations only: a property, a colon, a value up to ; or }; comments and selectors untouched) */
  return css.replace(/(^|[{;\s])((?:font-size|line-height|font|--fs-[\w-]+)\s*:\s*)([^;{}]*)/g, (all, pre: string, prop: string, value: string) => {
    if (/^font\s*:/.test(prop) && !PX.test(value)) return all;
    PX.lastIndex = 0;
    /* (font shorthand: only lengths before the family, the size and size/line-height) */
    if (/^font\s*:/.test(prop)) {
      const fam = value.search(/var\(|["'a-zA-Z_-]+\s*,|\b(?:system-ui|sans-serif|serif|monospace|inherit)\b/);
      const head = fam >= 0 ? value.slice(0, fam) : value, tail = fam >= 0 ? value.slice(fam) : '';
      return pre + prop + head.replace(PX, (_m, n: string) => rem(n)) + tail;
    }
    return pre + prop + value.replace(PX, (_m, n: string) => rem(n));
  });
}

export function textRemPlugin(): Plugin {
  return {
    name: 'tagballs-text-rem',
    enforce: 'pre',
    transform(code, id) {
      if (!/\.css(\?|$)/.test(id) || !/[\\/]src[\\/]client[\\/]/.test(id)) return null;
      const out = textRem(code);
      return out === code ? null : { code: out, map: null };
    },
  };
}
