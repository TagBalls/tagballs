const MAP_PIN_LIVE = true;

/* Tests and local screenshots switch it on for themselves: globalThis.__TB_MAPPIN = true before the first import (the
   browser: an init script), or TB_MAPPIN=1 for a Node server. Never set in production. */
const g = globalThis as { __TB_MAPPIN?: boolean; process?: { env?: Record<string, string | undefined> } };
export const MAP_PIN_ON = MAP_PIN_LIVE || g.__TB_MAPPIN === true || g.process?.env?.TB_MAPPIN === '1';
