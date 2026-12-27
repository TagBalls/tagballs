const flagHost = globalThis as { TAGBALLS_WORLD?: boolean; process?: { env?: Record<string, string | undefined> } };
export const WORLD_LIVE: boolean = flagHost.TAGBALLS_WORLD ?? flagHost.process?.env?.TAGBALLS_WORLD === '1';
