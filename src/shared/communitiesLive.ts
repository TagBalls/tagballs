const COMMUNITIES_LIVE = true;
const g = globalThis as { __TB_COMMUNITIES?: boolean; process?: { env?: Record<string, string | undefined> } };
export const COMMUNITIES_ON: boolean = g.__TB_COMMUNITIES ?? (g.process?.env?.TB_COMMUNITIES === '1' ? true : g.process?.env?.TB_COMMUNITIES === '0' ? false : COMMUNITIES_LIVE);
