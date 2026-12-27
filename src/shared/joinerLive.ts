const JOINER_LIVE = true;
const g = globalThis as { __TB_JOINER?: boolean };
export const JOINER_ON = g.__TB_JOINER === undefined ? JOINER_LIVE : g.__TB_JOINER;

const JOINER2_LIVE = true;
const g2 = globalThis as { __TB_JOINER2?: boolean | string };
export const JOINER2_ON = g2.__TB_JOINER2 === undefined ? JOINER2_LIVE : g2.__TB_JOINER2 === true || g2.__TB_JOINER2 === '1' || g2.__TB_JOINER2 === 'true';
/* the next game no sooner than this after a joiner game's end, unless Next game (JR.floorMs; here so the page's line,
   in every page's first load, needs nothing else of the rules) */
export const JR_FLOOR_MS = 10_000;
const JOINER_SOLO_FAST_LIVE = true;
export const ALONE_LINE = 'Only you so far. Vote bots on or wait.';
const g3 = globalThis as { __TB_JOINER_SOLO_FAST?: boolean | string };
export const JOINER_SOLO_FAST_ON = g3.__TB_JOINER_SOLO_FAST === undefined ? JOINER_SOLO_FAST_LIVE : g3.__TB_JOINER_SOLO_FAST === true || g3.__TB_JOINER_SOLO_FAST === '1' || g3.__TB_JOINER_SOLO_FAST === 'true';
const JOINER_SITOUT_CAP_LIVE = true;
const g4 = globalThis as { __TB_JOINER_SITOUT_CAP?: boolean | string };
export const JOINER_SITOUT_CAP_ON = g4.__TB_JOINER_SITOUT_CAP === undefined ? JOINER_SITOUT_CAP_LIVE : g4.__TB_JOINER_SITOUT_CAP === true || g4.__TB_JOINER_SITOUT_CAP === '1' || g4.__TB_JOINER_SITOUT_CAP === 'true';
