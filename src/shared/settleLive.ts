const g = globalThis as { __TB_SETTLE?: { PAST_STRICT?: boolean; STILL_CATCH?: number; PAST_NEAR?: number }; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env ?? {};
const PAST_STRICT_LIVE = true;
export const PAST_STRICT = g.__TB_SETTLE?.PAST_STRICT ?? (env.TB_PAST_STRICT === '1' ? true : env.TB_PAST_STRICT === '0' ? false : PAST_STRICT_LIVE);
/* (a 200th of a tile: a fifth of a pixel at full zoom) */
const STILL_CATCH_LIVE = 0.005;
export const STILL_CATCH = g.__TB_SETTLE?.STILL_CATCH ?? (env.TB_STILL_CATCH !== undefined && env.TB_STILL_CATCH !== '' ? Number(env.TB_STILL_CATCH) : STILL_CATCH_LIVE);
const PAST_NEAR_LIVE = 3;
export const PAST_NEAR = g.__TB_SETTLE?.PAST_NEAR ?? (env.TB_PAST_NEAR !== undefined && env.TB_PAST_NEAR !== '' ? Number(env.TB_PAST_NEAR) : PAST_NEAR_LIVE);
/* (ticks: never more than half a tick of spare asked for) */
export const PAST_NEAR_MAX = 0.5;
/* (ticks: a clock that has jumped less than this lately is steady, and the rule stands aside: a steady room over a
   1 ms ± 0.6 link reads up to 0.03, the audit's late4 room up to 0.07, the live traces 0.13 to 0.45) */
export const PAST_NEAR_MIN = 0.05;
/* (ms: Instant takes the rule only under this round trip, a game in this tab or a server next door; Classic and Light
   at any) */
export const PAST_NEAR_INSTANT_RTT = 3;
/* (ticks: the most the rule holds on top of the lead it started from, until the trim has taken that off again) */
export const PAST_NEAR_STEPS = Number(env.TB_PAST_NEAR_STEPS ?? 2);
