const PLAYER_LEAGUES_LIVE = true;
const g = globalThis as { __TB_PLAYER_LEAGUES?: boolean | string; process?: { env?: Record<string, string | undefined> } };
const flag = (v: unknown) => (v === true || v === '1' || v === 'true' ? true : v === false || v === '0' || v === 'false' ? false : undefined);
export const PLAYER_LEAGUES_ON: boolean = flag(g.__TB_PLAYER_LEAGUES) ?? flag(g.process?.env?.TB_PLAYER_LEAGUES) ?? PLAYER_LEAGUES_LIVE;
