const COMMUNITY_HOME_LIVE = true;
const g = globalThis as { __TB_COMMUNITY_HOME?: boolean; process?: { env?: Record<string, string | undefined> } };
export const COMMUNITY_HOME_ON: boolean = g.__TB_COMMUNITY_HOME ?? (g.process?.env?.TB_COMMUNITY_HOME === '1' ? true : g.process?.env?.TB_COMMUNITY_HOME === '0' ? false : COMMUNITY_HOME_LIVE);
