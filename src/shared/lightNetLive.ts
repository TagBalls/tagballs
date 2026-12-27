const LIGHT_NET_LIVE = true;

/* Tests switch it for themselves: globalThis.__TB_LIGHT_NET = true or false before the first import, or
   TB_LIGHT_NET=1 or 0 for a Node process. */
const g = globalThis as { __TB_LIGHT_NET?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_LIGHT_NET;
export const LIGHT_NET_ON = g.__TB_LIGHT_NET ?? (env === '1' ? true : env === '0' ? false : LIGHT_NET_LIVE);

const envI = g.process?.env?.TB_LIGHT_IMPULSE;
export const LIGHT_IMPULSE_AT_ONCE = (g as { __TB_LIGHT_IMPULSE?: boolean }).__TB_LIGHT_IMPULSE ?? (envI === '1' ? true : envI === '0' ? false : true);

const envW = g.process?.env?.TB_LIGHT_WALL;
export const LIGHT_WALL_CONTACT = (g as { __TB_LIGHT_WALL?: boolean }).__TB_LIGHT_WALL ?? (envW === '1' ? true : envW === '0' ? false : true);

const envB = g.process?.env?.TB_LIGHT_BIG;
export const LIGHT_BIG_CONTACT = (g as { __TB_LIGHT_BIG?: boolean }).__TB_LIGHT_BIG ?? (envB === '1' ? true : envB === '0' ? false : true);
