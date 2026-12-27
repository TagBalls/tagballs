const HOSTED_DEFAULT_LIVE = true;

/* Tests switch it for themselves: globalThis.__TB_HOSTED_DEFAULT = false (or true) before the first import (the browser:
   an init script). Never set in production. */
const g = globalThis as { __TB_HOSTED_DEFAULT?: boolean };
export const HOSTED_DEFAULT_ON = g.__TB_HOSTED_DEFAULT === undefined ? HOSTED_DEFAULT_LIVE : g.__TB_HOSTED_DEFAULT;
