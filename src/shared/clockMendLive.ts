const CLOCK_MEND_LIVE = true;

/* Tests switch it with globalThis.__TB_CLOCKMEND (true or false) before the first import, or TB_CLOCKMEND=1/0. */
const g = globalThis as { __TB_CLOCKMEND?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_CLOCKMEND;
export const CLOCK_MEND_ON = g.__TB_CLOCKMEND ?? (env === '1' ? true : env === '0' ? false : CLOCK_MEND_LIVE);
