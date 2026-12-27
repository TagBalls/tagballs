const DRAFT_LINKS_LIVE = true;

/* Tests switch it on for themselves: globalThis.__TB_DLINKS = true before the first import (the browser: an init
   script), or TB_DLINKS=1 for a Node server. Never set in production. */
const g = globalThis as { __TB_DLINKS?: boolean; process?: { env?: Record<string, string | undefined> } };
export const DRAFT_LINKS_ON = DRAFT_LINKS_LIVE || g.__TB_DLINKS === true || g.process?.env?.TB_DLINKS === '1';
