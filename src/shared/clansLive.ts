const CLANS_LIVE = true;
const g = globalThis as { __TB_CLANS?: boolean; process?: { env?: Record<string, string | undefined> } };
export const CLANS_ON: boolean = g.__TB_CLANS ?? (g.process?.env?.TB_CLANS === '1' ? true : g.process?.env?.TB_CLANS === '0' ? false : CLANS_LIVE);
