const WAKE_LIVE = true;
/* (hiddenGap: a tab hidden that long starts over only if the browser let its game go this long (ms) without a step) */
export const WAKE = { gap: 1000, hidden: 1000, hiddenGap: 250 } as const;

/* Tests switch it for themselves: globalThis.__TB_WAKE = true or false before the first import, or TB_WAKE=1 or 0 for a
   Node process (a client's `wakeResync` can be set too). */
const g = globalThis as { __TB_WAKE?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_WAKE;
export const WAKE_ON = g.__TB_WAKE ?? (env === '1' ? true : env === '0' ? false : WAKE_LIVE);
