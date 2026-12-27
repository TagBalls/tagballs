const MAP_PU_LIVE = true;

/* Tests and local screenshots switch it on for themselves: globalThis.__TB_MAPPU = true before the first import (the
   browser: an init script), or TB_MAPPU=1 for a Node server. Never set in production. */
const g = globalThis as { __TB_MAPPU?: boolean; process?: { env?: Record<string, string | undefined> } };
export const MAP_PU_ON = MAP_PU_LIVE || g.__TB_MAPPU === true || g.process?.env?.TB_MAPPU === '1';
