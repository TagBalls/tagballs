const BIG_ROOMS_LIVE = true;

/* Tests and local runs pick for themselves: globalThis.__TB_BIGROOMS = true (or false) before the first import, or
   TB_BIGROOMS=1 (or 0) for a Node process. Never set in production. */
const g = globalThis as { __TB_BIGROOMS?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_BIGROOMS;
const BIG_ROOMS_ON = g.__TB_BIGROOMS ?? (env === '1' ? true : env === '0' ? false : BIG_ROOMS_LIVE);

/* the most a side a custom game may have: 16 with two teams, 12 with three or four (and 12 for all with the switch off) */
const CUSTOM_TEAM_MAX = 16;
const MULTI_TEAM_MAX = 12;
export const customTeamMax = (teams = 2) => (BIG_ROOMS_ON && teams <= 2 ? CUSTOM_TEAM_MAX : MULTI_TEAM_MAX);
