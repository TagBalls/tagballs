const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const BUNDLE_EVERY_LIVE = 2;
export const BUNDLE_EVERY = Math.max(1, Math.min(4, Number(env.TB_BUNDLE_EVERY) || BUNDLE_EVERY_LIVE));
const SNAP_ASK_LIVE: 'auto' | 2 | 0 = 0;
export const SNAP_ASK: 'auto' | 2 | 0 = env.TB_SNAP_ASK === 'auto' ? 'auto' : env.TB_SNAP_ASK === '2' ? 2 : env.TB_SNAP_ASK === '0' ? 0 : SNAP_ASK_LIVE;
const PING_SLOW_LIVE = true;
export const PING_SLOW = env.TB_PING_SLOW === '1' ? true : env.TB_PING_SLOW === '0' ? false : PING_SLOW_LIVE;
const STATS_DIFF_LIVE = true;
export const STATS_DIFF = env.TB_STATS_DIFF === '1' ? true : env.TB_STATS_DIFF === '0' ? false : STATS_DIFF_LIVE;
/* SB_DEMAND (rooms with `sb-demand`, session.rs View.sbe): the page says `sb: 1` and its scoreboard rate `se` in its wire
   hello, and `{ t: 'sb', e }` when the rate changes (only to a room whose answer said `sb: 1`): 1 (every second) while
   a scoreboard or the ranked "Play m:ss more to count" line is up, 10 while the match recorder records, else 0 (never).
   The room sends at once when the rate rises and at the end. A room without it, or a page without it, keeps every
   second. TB_SB_DEMAND=1|0 (also the room's own switch: 0 answers no page's `sb`). */
const SB_DEMAND_LIVE = true;
export const SB_DEMAND = env.TB_SB_DEMAND === '1' ? true : env.TB_SB_DEMAND === '0' ? false : SB_DEMAND_LIVE;
/* WIRE5 (shared/wire.ts SAME, PRED2): a page that says `w5: 1` gets field-coded frames predicted as the physics runs a
   plain floor (the damping as the physics applies it, the keys' push only under top speed) and, when every ball is in
   the base's order, without the per-ball index. Lossless; old pages keep wire 4. TB_WIRE5=1|0. */
const WIRE5_LIVE = true;
export const WIRE5 = env.TB_WIRE5 === '1' ? true : env.TB_WIRE5 === '0' ? false : WIRE5_LIVE;
/* WIRE6 (shared/wire.ts W6, BIN_SNAP_S; with WIRE5 only): a page that says `w6: 1` gets frames predicted with the
   physics' own float32 steps, a bitmap of the balls that changed, the header and the blocks after the balls only when
   they changed; on a WebSocket (`sh: 1`) the deltas carry a 7-byte head instead of 11. Lossless; a room that doesn't
   know it (no `wire-6` in its features) ignores both and keeps wire 5 (every frame says how it is coded). A wire-6
   frame the page cannot read turns it off for that page: the hello again without it, so a wire-5 key frame
   (client.ts wire6Fallback). WIRE6_PAGE_LIVE is the page's switch and the way back; the rooms code it for whoever
   asks. TB_WIRE6=1|0. */
const WIRE6_PAGE_LIVE = true;
/* (`window.__TB_WIRE6 = true | false` before the page loads: a test's page, scripts/wire6-page-e2e.mjs) */
const over6 = (globalThis as { __TB_WIRE6?: boolean }).__TB_WIRE6;
export const WIRE6 = WIRE5 && (typeof over6 === 'boolean' ? over6 : env.TB_WIRE6 === '1' ? true : env.TB_WIRE6 === '0' ? false : WIRE6_PAGE_LIVE);
const WIRE7_PAGE_LIVE = true;
/* (`window.__TB_WIRE7 = true | false` before the page loads: a test's page) */
const over7 = (globalThis as { __TB_WIRE7?: boolean }).__TB_WIRE7;
export const WIRE7 = WIRE6 && (typeof over7 === 'boolean' ? over7 : env.TB_WIRE7 === '1' ? true : env.TB_WIRE7 === '0' ? false : WIRE7_PAGE_LIVE);
const HEAD2_PAGE_LIVE = true;
/* (`window.__TB_HEAD2 = true | false` before the page loads: a test's page) */
const overH2 = (globalThis as { __TB_HEAD2?: boolean }).__TB_HEAD2;
export const HEAD2 = WIRE6 && (typeof overH2 === 'boolean' ? overH2 : env.TB_HEAD2 === '1' ? true : env.TB_HEAD2 === '0' ? false : HEAD2_PAGE_LIVE);
const SECS_PAGE_LIVE = true;
/* (`window.__TB_SECS_PAGE = true | false` before the page loads: a test's page) */
const overSp = (globalThis as { __TB_SECS_PAGE?: boolean }).__TB_SECS_PAGE;
export const SECS_PAGE = STATS_DIFF && (typeof overSp === 'boolean' ? overSp : env.TB_SECS_PAGE === '1' ? true : env.TB_SECS_PAGE === '0' ? false : SECS_PAGE_LIVE);
/* PLAYERS_DIFF (shared/playersWire.ts): a page that says `pd: 1` gets the players list as the changes since the last
   one ({ t: 'pd' }) instead of the whole list each time anything in it changes (someone typing, idle, a join); the
   page puts the list back together before anything reads it, so everything after sees { t: 'players' } as before.
   Rooms that don't know it send the list whole. TB_PLAYERS_DIFF=1|0. */
const PLAYERS_DIFF_LIVE = true;
export const PLAYERS_DIFF = env.TB_PLAYERS_DIFF === '1' ? true : env.TB_PLAYERS_DIFF === '0' ? false : PLAYERS_DIFF_LIVE;
