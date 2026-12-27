const HANGOUTS_DEFAULT = true;
const g = globalThis as { __TB_HANGOUTS?: boolean; process?: { env?: Record<string, string | undefined> } };
export const HANGOUTS_LIVE: boolean = g.__TB_HANGOUTS ?? (g.process?.env?.TB_HANGOUTS === '1' ? true : g.process?.env?.TB_HANGOUTS === '0' ? false : HANGOUTS_DEFAULT);
