const OTHERS_INTERP_LIVE = 0;

const g = globalThis as { __TB_OTHERS_INTERP?: number; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_OTHERS_INTERP;
export const OTHERS_INTERP = g.__TB_OTHERS_INTERP ?? (env !== undefined && env !== '' && Number.isFinite(Number(env)) ? Number(env) : OTHERS_INTERP_LIVE);
