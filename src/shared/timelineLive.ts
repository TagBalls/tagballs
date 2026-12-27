const TIMELINE_LIVE = true;
/* slew: the drawn moment's rate toward disp; catch: once over far ticks off; ahead: ticks it may run ahead of disp;
   ring: stepped positions kept; others: every ball drawn at that moment from its own history, not only yours (off: a
   ball nudged within a step, a layer change on lab-layers, is drawn as a 12 t/s lurch for two frames where the old path
   blended it, and the feel gate read two oth.kink rows worse; it also made other balls' error p99 0.5 to 1.4 px smaller
   and kept touches drawn together, scripts/others-smooth-test.ts TRACE=cf) */
export const TIMELINE = { slew: 0.01, catch: 0.03, far: 3, ahead: 1, ring: 32, others: false } as const;

/* Tests switch it for themselves: globalThis.__TB_TIMELINE = true or false before the first import, or TB_TIMELINE=1 or
   0 for a Node process (a client's `smoothTimeline` can be set too). */
const g = globalThis as { __TB_TIMELINE?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_TIMELINE;
export const TIMELINE_ON = g.__TB_TIMELINE ?? (env === '1' ? true : env === '0' ? false : TIMELINE_LIVE);

const TIMELINE_BIG_LIVE = true;
export const TIMELINE_BIG: boolean = (globalThis as { __TB_BIG_SMOOTH?: boolean }).__TB_BIG_SMOOTH ?? TIMELINE_BIG_LIVE;
