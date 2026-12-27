const GROUP_NOM_LIVE = true;

/* Tests and local screenshots switch it on for themselves: globalThis.__TB_GROUPNOM = true before the first import (the
   browser: an init script), or TB_GROUPNOM=1 for a Node server. Never set in production. */
const g = globalThis as { __TB_GROUPNOM?: boolean; process?: { env?: Record<string, string | undefined> } };
export const GROUP_NOM_ON = GROUP_NOM_LIVE || g.__TB_GROUPNOM === true || g.process?.env?.TB_GROUPNOM === '1';
