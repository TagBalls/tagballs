/* Crisp pops and flags (client.ts predictOthersEvents, crispSure), measured with scripts/others-smooth-test.ts EVENTS=1
   and scripts/fast-tag-test.ts. Other balls' tags, flag grabs and caps
   are shown the moment prediction has them (sure ones only; put back if the server says no), and a fast head-on hit
   pops at the touch further past the snapshot, so a boost into an enemy on Instant no longer shows a bounce first. */
const CRISP_EVENTS_LIVE = true;

/* Tests switch it for themselves: globalThis.__TB_CRISP = true or false before the first import, or TB_CRISP=1 or 0 for
   a Node process. */
const g = globalThis as { __TB_CRISP?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_CRISP;
export const CRISP_EVENTS_ON = g.__TB_CRISP ?? (env === '1' ? true : env === '0' ? false : CRISP_EVENTS_LIVE);
